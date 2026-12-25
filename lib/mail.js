// Mail sync over IMAP (Gmail with an app password): the whole mailbox, newest first, text only.
// Attachments are never downloaded by the sync: only the text part of each message is fetched (BODYSTRUCTURE,
// then BODY[part] for a batch of messages that share the same part number); the attachments are only listed
// (name, type, size: « att » of a record), and one is fetched when the user or the assistant asks for it
// (fetchAttachment), kept in memory, never in the cache.
// Cache: <data>/mail/<account>.jsonl (one message per line, appended) + <account>.state.json, and
// <account>.att.json: the attachments of the mails cached before Cortex listed them (filled once, in the background).
'use strict';
const fs = require('fs');
const path = require('path');

const BATCH = 100;
const ATT_BATCH = 250; // messages whose attachments are listed at once (their structure only)
const ATT_PER_SYNC = 5000; // …and at most this many older mails per sync, until all of them are done
const MAX_ATT = 30; // attachments listed per mail
const MAX_ATTACHMENT = 30 * 1024 * 1024; // bytes of one attachment fetched (Gmail sends 25 Mo at most)
const SYSTEM_LABELS = { '\\Inbox': 'Boîte de réception', '\\Sent': 'Envoyés', '\\Starred': 'Suivis', '\\Important': 'Important', '\\Draft': 'Brouillons' };
const labelsOf = (labels) => [...(labels || [])].filter((l) => l !== '\\All').map((l) => SYSTEM_LABELS[l] || l.replace(/^\\/, ''));
const MAX_TEXT = 6000; // characters kept per message
// code 'auth': a new app password repairs it (« Changer le mot de passe » of the Accounts window)
// password: the app password, or { accessToken } for a mailbox connected on Google's page (XOAUTH2)
const imapAuth = (acct, password) => (password && typeof password === 'object' ? { user: acct.user, accessToken: password.accessToken } : { user: acct.user, pass: password });
const TOKEN_REFUSED = "Gmail refuse la connexion de Cortex à tes mails : reconnecte le compte (bouton « Reconnecter ») et laisse cochée la case des mails sur la page Google.";
const AUTH_REFUSED = "Identifiants refusés : vérifie l'adresse et le mot de passe d'application (pas ton mot de passe Google habituel). S'il marchait avant, il a peut-être été supprimé ou ton mot de passe Google a changé : crée-en un nouveau.";

// ---------- decoding ----------
function decodeQP(buf) {
  const s = buf.toString('latin1').replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(s.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}
function decodePart(buf, encoding, charset) {
  const enc = String(encoding || '').toLowerCase();
  let bytes = buf;
  if (enc === 'base64') bytes = Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  else if (enc === 'quoted-printable') bytes = decodeQP(buf);
  let cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  if (cs === 'us-ascii' || cs === 'ascii') cs = 'utf-8';
  try { return new TextDecoder(cs).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
const ENT = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", euro: '€', pound: '£', cent: '¢', yen: '¥',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', hellip: '…',
  mdash: '—', ndash: '–', minus: '−', times: '×', divide: '÷', plusmn: '±', deg: '°', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', iexcl: '¡', iquest: '¿', shy: '', zwnj: '', zwj: '',
  oelig: 'œ', OElig: 'Œ', aelig: 'æ', AElig: 'Æ', szlig: 'ß', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
};
// &eacute; &Ucirc; &ccedil; ... : letter + accent, composed
const ACCENT = { acute: '́', grave: '̀', circ: '̂', uml: '̈', cedil: '̧', tilde: '̃', ring: '̊' };
const entity = (m, d, h, n) => {
  if (d || h) { const c = d ? Number(d) : parseInt(h, 16); return c >= 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; } // « &#99999999; »: as written
  if (ENT[n] !== undefined) return ENT[n];
  if (ENT[n.toLowerCase()] !== undefined) return ENT[n.toLowerCase()];
  const a = n.match(/^([a-zA-Z])(acute|grave|circ|uml|cedil|tilde|ring)$/);
  return a ? (a[1] + ACCENT[a[2]]).normalize('NFC') : m;
};
// The text of an HTML body, in one pass over its tags (anyone can send a mail: no pattern that goes back over the rest
// of the text for each « < » or « <!-- », 400 KB of them took 67 s before). Only the first max characters are read:
// a mail keeps MAX_TEXT of them anyway.
//   <head>, <style>, <script>, <title> and comments dropped; <br> and the end of a block -> a new line; <li> -> « - »;
//   a link without text -> its address; every other tag removed; entities decoded.
const MAX_HTML = 1024 * 1024;
const DROP = new Set(['head', 'style', 'script', 'title']);
const BLOCK_END = /^<\/(?:p|div|tr|li|h[1-6]|table|blockquote)>$/i;
function htmlToText(html, { max = MAX_HTML } = {}) {
  const s = String(html).slice(0, max);
  const low = s.toLowerCase();
  const noClose = new Set(); // the closing tags (and « --> ») found nowhere after a point: not searched again
  const closeOf = (needle, from) => {
    if (noClose.has(needle)) return -1;
    const at = low.indexOf(needle, from);
    if (at < 0) noClose.add(needle);
    return at;
  };
  let out = '';
  let link = null; // an open <a href="http…">: { href, start } (start: where its text begins in out)
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out += s.slice(i); break; }
    out += s.slice(i, lt);
    if (low.startsWith('<!--', lt)) {
      const end = closeOf('-->', lt + 4);
      if (end >= 0) { out += ' '; i = end + 3; continue; }
    }
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) { out += s.slice(lt); break; } // a « < » that opens no tag: text
    if (gt === lt + 1) { out += '<>'; i = gt + 1; continue; }
    const tag = s.slice(lt, gt + 1);
    i = gt + 1;
    const name = (/^<([a-z][a-z0-9]*)/i.exec(tag) || [])[1]?.toLowerCase();
    if (name && DROP.has(name)) {
      const end = closeOf('</' + name + '>', i);
      if (end >= 0) { out += ' '; i = end + name.length + 3; continue; }
    }
    if (/^<br\s*\/?>$/i.test(tag)) out += '\n';
    else if (BLOCK_END.test(tag)) out += '\n';
    else if (name === 'li') out += '- ';
    else if (name === 'a') {
      const href = link ? null : [...tag.matchAll(/href="(https?:[^"]+)"/gi)].pop()?.[1]; // a link inside a link: the outer one
      if (href) link = { href, start: out.length };
    } else if (link && /^<\/a>$/i.test(tag)) {
      if (!/\S/.test(out.slice(link.start))) out = out.slice(0, link.start) + link.href; // a picture as the link: its address
      link = null;
    }
  }
  return out.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, entity);
}
function tidy(text) {
  return String(text)
    .replace(/\r/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

// the part holding the readable text: text/plain first, else text/html; never an attachment
function textPart(node) {
  const found = { plain: null, html: null };
  const walk = (n) => {
    if (!n) return;
    const type = String(n.type || '').toLowerCase();
    if (n.childNodes?.length) { n.childNodes.forEach(walk); return; }
    if (String(n.disposition || '').toLowerCase() === 'attachment') return;
    const info = { part: n.part || '1', encoding: n.encoding, charset: n.parameters?.charset, html: type === 'text/html', size: n.size || 0 };
    if (type === 'text/plain' && !found.plain) found.plain = info;
    else if (type === 'text/html' && !found.html) found.html = info;
  };
  walk(node);
  return found.plain || found.html;
}

// ---------- attachments ----------
// « =?UTF-8?B?…?= » words of a header (when the IMAP library left them), and « UTF-8''Convocation%20… » (RFC 2231)
function decodeWords(s) {
  let v = String(s || '');
  const r2231 = /^(utf-8|us-ascii|iso-8859-\d{1,2}|windows-125\d)'[\w-]*'(.*)$/i.exec(v);
  if (r2231) return decodePart(Buffer.from(r2231[2].replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'), '', r2231[1]);
  v = v.replace(/(\?=)\s+(=\?)/g, '$1$2');
  return v.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (m, cs, enc, txt) => {
    try { return /b/i.test(enc) ? decodePart(Buffer.from(txt, 'latin1'), 'base64', cs) : decodePart(Buffer.from(txt.replace(/_/g, ' '), 'latin1'), 'quoted-printable', cs); } catch { return m; }
  });
}
// a name that can be a file name on any PC: no folder, no character or name Windows refuses, not hidden, not too long
function fileName(raw, type) {
  let n = decodeWords(raw).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  if (!n) n = 'pièce jointe' + (require('./docs').MIME_EXT[type] || '');
  if (n.length > 150) { const e = (/\.[A-Za-z0-9]{1,6}$/.exec(n) || [''])[0]; n = n.slice(0, 150 - e.length).trim() + e; }
  // no device name of Windows (« CON.pdf »), no invisible mark that turns the name around (U+202E)
  return require('./names').winSafeName(n, { fallback: 'pièce jointe' + (require('./docs').MIME_EXT[type] || ''), max: 150 });
}
/**
 * The attachments of a message, from its structure: [{ part, name, type, size }] (size in bytes, decoded).
 * Not the text read as the mail's body, nor an image shown inside it (a logo, a signature: inline, with an id).
 * A forwarded mail (message/rfc822) is one attachment, not opened.
 */
function attachmentsOf(node) {
  const body = textPart(node);
  const out = [];
  const walk = (n) => {
    if (!n || out.length >= MAX_ATT) return;
    const type = String(n.type || '').toLowerCase();
    if (type !== 'message/rfc822' && n.childNodes?.length) { n.childNodes.forEach(walk); return; }
    if (type.startsWith('multipart/')) return;
    const part = n.part || '1';
    if (body && part === body.part) return;
    const disp = String(n.disposition || '').toLowerCase();
    const raw = n.dispositionParameters?.filename || n.parameters?.name || '';
    if (disp !== 'attachment') {
      if (!raw && type !== 'message/rfc822') return; // another version of the body (its html), without a name
      if (n.id && type.startsWith('image/')) return; // shown inside the mail
    }
    const name = fileName(raw || (type === 'message/rfc822' ? (n.envelope?.subject || 'mail') + '.eml' : ''), type);
    const size = Number(n.size) || 0;
    out.push({ part, name, type, size: String(n.encoding || '').toLowerCase() === 'base64' ? Math.round(size * 0.74) : size });
  };
  walk(node);
  return out;
}
// the node of the structure holding that part (a leaf, or a forwarded mail as a whole)
function partNode(n, part) {
  if (!n) return null;
  if ((n.part || '1') === part && (!n.childNodes?.length || String(n.type).toLowerCase() === 'message/rfc822')) return n;
  for (const c of n.childNodes || []) { const f = partNode(c, part); if (f) return f; }
  return null;
}
function decodeBinary(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQP(buf);
  return buf;
}

async function connect({ acct, password, ImapFlow }) {
  const client = new ImapFlow({
    host: acct.host || 'imap.gmail.com', port: acct.port || 993, secure: acct.secure !== false, // secure: false only for local tests
    auth: imapAuth(acct, password), logger: false, emitLogs: false,
    connectionTimeout: 30000, greetingTimeout: 20000, socketTimeout: 120000,
  });
  client.on('error', () => { /* reported by the awaited calls */ });
  try {
    await client.connect();
  } catch (e) {
    const auth = /auth|credentials|login|invalid/i.test(String(e.responseText || e.message));
    if (auth) throw Object.assign(new Error(typeof password === 'object' ? TOKEN_REFUSED : AUTH_REFUSED), { code: 'auth' });
    throw new Error('Connexion impossible au serveur de mails : ' + e.message);
  }
  return client;
}
const readJson = (file, empty) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return empty; } };

/**
 * One attachment of one message, fetched now: its bytes, decoded. att: as the sync listed it ({ part, name, type, size }).
 * The message is found again by its uid in the mailbox the sync reads, and the part checked against what the sync
 * saw: a mailbox renumbered since gives an error, never another file.
 */
async function fetchAttachment({ dir, acct, password, uid, att, ImapFlow = require('imapflow').ImapFlow, max = MAX_ATTACHMENT }) {
  const state = readJson(path.join(dir, 'mail', acct.id + '.state.json'), {});
  if (!state.box) throw new Error("Ce compte n'a pas encore été synchronisé.");
  if (Number(att.size) > max) throw new Error(`Pièce jointe trop grosse pour être lue par Cortex (${Math.round(Number(att.size) / 1048576)} Mo) : ouvre-la dans ta boîte mail.`);
  const client = await connect({ acct, password, ImapFlow });
  try {
    const lock = await client.getMailboxLock(state.box);
    try {
      if (String(client.mailbox.uidValidity) !== String(state.uidValidity)) throw new Error('Ta boîte mail a été renumérotée depuis la dernière synchronisation : attends la fin de la prochaine (Réglages → Mails et agendas), puis réessaie.');
      let found = null;
      for await (const m of client.fetch(String(uid), { uid: true, bodyStructure: true }, { uid: true })) found = m;
      if (!found) throw new Error("Ce mail n'est plus dans ta boîte (supprimé depuis la synchronisation).");
      const node = partNode(found.bodyStructure, att.part);
      const now = attachmentsOf(found.bodyStructure).find((x) => x.part === att.part);
      if (!node || !now || now.name !== att.name) throw new Error("Cette pièce jointe n'est plus dans le mail : relance la synchronisation du compte.");
      if (Number(node.size) > max * 1.4) throw new Error(`Pièce jointe trop grosse pour être lue par Cortex (${Math.round(Number(node.size) * 0.74 / 1048576)} Mo) : ouvre-la dans ta boîte mail.`);
      let raw = null;
      for await (const m of client.fetch(String(uid), { uid: true, bodyParts: [att.part] }, { uid: true })) raw = m.bodyParts?.get(att.part) || m.bodyParts?.get(att.part.toLowerCase()) || raw;
      if (!raw) throw new Error("Le serveur de mails n'a pas envoyé la pièce jointe : réessaie.");
      return decodeBinary(raw, node.encoding);
    } finally { lock.release(); }
  } finally {
    try { await client.logout(); } catch { client.close(); }
  }
}

// ---------- sync ----------
/**
 * Fetch the messages of the account that are not in the cache yet.
 * opts: { dir, acct, password, ImapFlow (injectable), onProgress({done, total}), onBatch(records) , signal }
 */
// after(client): what the synchronization does before it leaves, still connected (lib/mail-rules.js); it never throws
async function syncMail({ dir, acct, password, ImapFlow = require('imapflow').ImapFlow, onProgress = () => {}, onBatch = () => {}, after = null, signal }) {
  const mailDir = path.join(dir, 'mail');
  fs.mkdirSync(mailDir, { recursive: true });
  const cacheFile = path.join(mailDir, acct.id + '.jsonl');
  const stateFile = path.join(mailDir, acct.id + '.state.json');
  const attFile = path.join(mailDir, acct.id + '.att.json');
  let state = readJson(stateFile, {});

  const client = await connect({ acct, password, ImapFlow });
  let added = 0;
  try {
    const boxes = await client.list();
    const all = boxes.find((b) => b.specialUse === '\\All'); // Gmail "All Mail": every message once
    const box = all ? all.path : 'INBOX';
    const lock = await client.getMailboxLock(box);
    try {
      const uidValidity = String(client.mailbox.uidValidity);
      if (state.box !== box || state.uidValidity !== uidValidity) { // new mailbox or renumbered: start over
        state = { box, uidValidity, complete: 0 };
        fs.writeFileSync(cacheFile, '');
        try { fs.unlinkSync(attFile); } catch { /* none */ }
      }
      const have = new Set();
      let uids;
      if (state.complete && state.maxUid) {
        // mailbox already fully synced: only what came after (no need to re-read the whole cache)
        uids = ((await client.search({ uid: `${state.maxUid + 1}:*` }, { uid: true })) || []).filter((u) => u > state.maxUid);
      } else {
        // first sync, or an interrupted one: whatever is not in the cache yet
        for (const line of fs.readFileSync(cacheFile, 'utf8').split('\n')) { const m = line.match(/"uid":(\d+)/); if (m) have.add(Number(m[1])); }
        uids = (await client.search({ all: true }, { uid: true })) || [];
      }
      const todo = uids.filter((u) => !have.has(u)).sort((a, b) => b - a); // newest first
      const top = uids.reduce((m, u) => Math.max(m, u), state.maxUid || 0);
      const total = todo.length;
      onProgress({ done: 0, total, cached: have.size });
      for (let i = 0; i < todo.length; i += BATCH) {
        if (signal?.aborted) break;
        const batch = todo.slice(i, i + BATCH);
        const metas = [];
        for await (const msg of client.fetch(batch, { uid: true, envelope: true, internalDate: true, bodyStructure: true, labels: true }, { uid: true })) metas.push(msg);
        metas.sort((a, b) => b.uid - a.uid); // the server answers in its own order: keep newest first
        // one BODY[part] fetch per part number shared by several messages
        const byPart = new Map();
        for (const m of metas) {
          const tp = textPart(m.bodyStructure);
          m._tp = tp;
          if (tp && tp.size < 5e6) { if (!byPart.has(tp.part)) byPart.set(tp.part, []); byPart.get(tp.part).push(m.uid); }
        }
        const bodies = new Map();
        for (const [part, list] of byPart) {
          for await (const msg of client.fetch(list, { uid: true, bodyParts: [part] }, { uid: true })) {
            const buf = msg.bodyParts?.get(part) || msg.bodyParts?.get(part.toLowerCase());
            if (buf) bodies.set(msg.uid, buf);
          }
        }
        const records = metas.map((m) => {
          const tp = m._tp;
          let text = '';
          if (tp && bodies.has(m.uid)) {
            const raw = decodePart(bodies.get(m.uid), tp.encoding, tp.charset);
            text = tidy(tp.html ? htmlToText(raw) : raw);
          }
          const env = m.envelope || {};
          return {
            uid: m.uid, date: (env.date || m.internalDate || new Date(0)).toISOString?.() || String(env.date),
            from: (env.from || [])[0] || null, to: env.to || [], cc: env.cc || [], subject: env.subject || '',
            labels: labelsOf(m.labels),
            messageId: env.messageId || null, text, att: attachmentsOf(m.bodyStructure),
          };
        });
        fs.appendFileSync(cacheFile, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
        added += records.length;
        onBatch(records);
        onProgress({ done: Math.min(i + BATCH, total), total, cached: have.size + added });
      }
      if (!signal?.aborted) { state.complete = Date.now(); state.maxUid = top; }
      fs.writeFileSync(stateFile, JSON.stringify(state));
      // the mails cached before Cortex listed attachments: their structure only, newest first, a part per sync.
      // A failure here never fails the sync: the next one goes on.
      if (!signal?.aborted && !state.attDone) {
        try { await listOlderAttachments({ client, cacheFile, attFile, stateFile, state, onBatch, signal }); } catch { /* next sync */ }
      }
      if (!signal?.aborted && after && all) await after(client);
    } finally {
      lock.release();
    }
  } finally {
    try { await client.logout(); } catch { client.close(); }
  }
  return { added };
}

// The attachments of the mails cached before Cortex listed them (records without « att »): their structure is
// asked for, newest first, ATT_PER_SYNC at most per sync; what they hold goes to <account>.att.json (read with the
// cache by lib/items.js) and to onBatch, so that they show at once. state.attBelow: where the next sync goes on.
async function listOlderAttachments({ client, cacheFile, attFile, stateFile, state, onBatch, signal }) {
  const side = readJson(attFile, {});
  const below = Number(state.attBelow) || Infinity;
  const old = [];
  for (const line of fs.readFileSync(cacheFile, 'utf8').split('\n')) {
    if (!line) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (!Array.isArray(r.att) && r.uid < below) old.push(r);
  }
  old.sort((a, b) => b.uid - a.uid);
  const todo = old.slice(0, ATT_PER_SYNC);
  for (let i = 0; i < todo.length; i += ATT_BATCH) {
    if (signal?.aborted) return;
    const batch = todo.slice(i, i + ATT_BATCH);
    const byUid = new Map(batch.map((r) => [r.uid, r]));
    const changed = [];
    for await (const m of client.fetch(batch.map((r) => r.uid), { uid: true, bodyStructure: true }, { uid: true })) {
      const r = byUid.get(m.uid);
      const att = r ? attachmentsOf(m.bodyStructure) : [];
      if (att.length) { side[m.uid] = att; changed.push({ ...r, att }); }
    }
    fs.writeFileSync(attFile, JSON.stringify(side));
    state.attBelow = batch[batch.length - 1].uid;
    fs.writeFileSync(stateFile, JSON.stringify(state));
    if (changed.length) onBatch(changed);
  }
  if (old.length <= ATT_PER_SYNC) { state.attDone = Date.now(); fs.writeFileSync(stateFile, JSON.stringify(state)); }
}

// quick check of the credentials when an account is added (connect, log in, log out)
async function testMail({ acct, password, ImapFlow = require('imapflow').ImapFlow }) {
  const client = await connect({ acct, password, ImapFlow });
  try { await client.logout(); } catch { client.close(); }
}

module.exports = { labelsOf, imapAuth, connect, syncMail, testMail, fetchAttachment, attachmentsOf, decodeWords, fileName, textPart, decodePart, htmlToText, tidy, MAX_ATTACHMENT, MAX_ATT };
