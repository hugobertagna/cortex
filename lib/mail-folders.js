// The two mailboxes whose folders Cortex fills: Gmail (a label, by IMAP) and Outlook (a folder, by Graph). Each « door »
// is opened by a synchronization that is already connected (lib/accounts.js sync) and says the same things to
// lib/mail-rules.js: folders(), look(), file(), restore(). Nothing here deletes a mail nor marks it as read.
//   refs: [{ uid, messageId, date }] ; bits: what Cortex did to a mail, so what « Tout remettre » undoes
'use strict';
const { graph, uidOf } = require('./microsoft');
const { labelsOf } = require('./mail');
const { readHeaders } = require('./mail-senders');

const OUT = 1; // taken out of the inbox
const IN = 2; // put in the folder
const HEADERS = ['authentication-results', 'in-reply-to', 'references', 'list-id', 'precedence', 'auto-submitted'];
const refused = (e, what) => Object.assign(new Error(e?.responseText ? `${what} : ${String(e.responseText).slice(0, 200)}` : e?.message || what), { code: e?.code });

function gmailDoor(client) {
  // a STORE the server refuses only answers « false »: said, never taken for done
  const store = async (fn, uids, labels, what) => {
    if (!uids.length) return;
    if (!await client[fn](uids, labels, { uid: true, useLabels: true }).catch((e) => { throw refused(e, what); })) throw new Error(what + '.');
  };
  return {
    batch: 200,
    perSync: Infinity,
    archived: true, // the sender's archived mails get the label too, as a Gmail filter does
    ours: /^\s*mx\.google\.com\s*;/i,
    async folders() {
      const list = await client.list({ statusQuery: { messages: true, unseen: true } });
      // a label of the user's named « Archives » is taken for a special one by its name alone: it is theirs
      return list.filter((b) => !(b.specialUse && b.specialUseSource === 'extension') && b.path.toUpperCase() !== 'INBOX' && !b.flags?.has('\\Noselect') && !/^\[(gmail|google mail|imap)\]/i.test(b.path))
        .map((b) => ({ name: b.path, total: b.status?.messages ?? null, unseen: b.status?.unseen ?? null }));
    },
    async make(name) {
      const r = await client.mailboxCreate(name).catch((e) => { throw refused(e, `Gmail refuse de créer « ${name} »`); });
      if (!r) throw new Error(`Gmail refuse de créer « ${name} ».`);
    },
    // uid -> { inbox, here, labels, headers }; a mail that is no longer there is absent
    async look(refs, name, { headers = true } = {}) {
      const out = new Map();
      if (!refs.length) return out;
      for await (const m of client.fetch(refs.map((r) => r.uid), { uid: true, labels: true, ...(headers ? { headers: HEADERS } : {}) }, { uid: true })) {
        const labels = [...(m.labels || [])];
        out.set(m.uid, { inbox: labels.includes('\\Inbox'), here: labels.includes(name), labels: labelsOf(labels), headers: readHeaders(m.headers) });
      }
      return out;
    },
    // the labels of the whole mailbox: what was changed in Gmail since the mails were read
    async truth() {
      const out = new Map();
      for await (const m of client.fetch('1:*', { uid: true, labels: true }, { uid: true })) out.set(m.uid, labelsOf(m.labels));
      return out;
    },
    // the label first: stopped between the two, the mail is still in the inbox
    async file(list, name) {
      await store('messageFlagsAdd', list.filter((x) => x.bits & IN).map((x) => x.uid), [name], `Gmail refuse de ranger dans « ${name} »`);
      await store('messageFlagsRemove', list.filter((x) => x.bits & OUT).map((x) => x.uid), ['\\Inbox'], 'Gmail refuse de sortir ces mails de la boîte de réception');
    },
    async restore(list, name) {
      await store('messageFlagsAdd', list.filter((x) => x.bits & OUT).map((x) => x.uid), ['\\Inbox'], 'Gmail refuse de remettre ces mails dans la boîte de réception');
      await store('messageFlagsRemove', list.filter((x) => x.bits & IN).map((x) => x.uid), [name], `Gmail refuse de retirer ces mails de « ${name} »`);
    },
  };
}

// Outlook: a mail is in one folder only, and its id changes when it moves: found again by its Message-ID, in the inbox,
// at the same second (someone else may send a mail with the same Message-ID)
function outlookDoor(token, { known = () => {} } = {}) {
  let dirs = null; // folder name (lower case) -> { id, name, total, unseen }
  let inbox = null;
  const where = new Map(); // uid -> Graph id, from look()
  const load = async () => {
    dirs = new Map();
    for (let url = '/me/mailFolders?$top=100&$select=id,displayName,totalItemCount,unreadItemCount'; url;) {
      const page = await graph(token, url);
      for (const f of page.value || []) dirs.set(f.displayName.toLowerCase(), { id: f.id, name: f.displayName, total: f.totalItemCount ?? null, unseen: f.unreadItemCount ?? null });
      url = page['@odata.nextLink'] || null;
    }
    inbox = (await graph(token, '/me/mailFolders/inbox?$select=id')).id;
  };
  const move = async (list, to) => {
    for (const x of list) {
      const r = await graph(token, `/me/messages/${encodeURIComponent(where.get(x.uid))}/move`, { method: 'POST', body: { destinationId: to } });
      if (r?.id) known(uidOf(r.id), r.receivedDateTime); // its new id is not a new mail
    }
  };
  return {
    batch: 20,
    perSync: 100, // a request or two per mail
    archived: false, // elsewhere than in the inbox: the user put it there
    ours: /^\s*(?:[a-z0-9.-]+\s*;\s*)?(?:spf|dkim|dmarc|compauth)\s*=/i,
    async folders() { await load(); return [...dirs.values()].filter((f) => f.id !== inbox).map(({ name, total, unseen }) => ({ name, total, unseen })); },
    async make(name) { const f = await graph(token, '/me/mailFolders', { method: 'POST', body: { displayName: name } }); dirs.set(name.toLowerCase(), { id: f.id, name, total: 0, unseen: 0 }); },
    async look(refs, name, { headers = true } = {}) {
      const dir = dirs.get(name.toLowerCase())?.id;
      const out = new Map();
      for (const r of refs) {
        if (!r.messageId) continue;
        const q = encodeURIComponent(`internetMessageId eq '${String(r.messageId).replace(/'/g, "''")}'`);
        const found = ((await graph(token, `/me/messages?$filter=${q}&$select=id,parentFolderId,receivedDateTime&$top=10`)).value || [])
          .filter((m) => Date.parse(m.receivedDateTime) === Date.parse(r.date) && [inbox, dir].includes(m.parentFolderId));
        if (found.length !== 1) continue; // gone, tidied elsewhere, or two of them: left alone
        const [m] = found;
        where.set(r.uid, m.id);
        const h = {};
        if (headers) for (const x of (await graph(token, `/me/messages/${encodeURIComponent(m.id)}?$select=internetMessageHeaders`)).internetMessageHeaders || []) (h[String(x.name).toLowerCase()] ||= []).push(String(x.value));
        out.set(r.uid, { inbox: m.parentFolderId === inbox, here: m.parentFolderId === dir, labels: null, headers: h });
      }
      return out;
    },
    file: (list, name) => move(list, dirs.get(name.toLowerCase()).id),
    restore: (list) => move(list, inbox),
  };
}

module.exports = { gmailDoor, outlookDoor, OUT, IN };
