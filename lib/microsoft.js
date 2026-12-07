// Outlook.com / Hotmail through Microsoft Graph: mail + calendars with one sign-in.
// Sign-in: OAuth 2.0 device code flow, public client (no secret in Cortex): Cortex shows a code,
// the user types it on Microsoft's page and signs in there; Cortex never sees the password.
// The app registration (client id) is the user's own (see the guide in the Accounts window).
// Tokens: the refresh token is kept DPAPI-encrypted by lib/accounts.js; Microsoft rotates it at
// every use, so the newest one is always saved back.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tidy } = require('./mail');

// overridable for tests only
const LOGIN = () => process.env.CORTEX_MS_LOGIN || 'https://login.microsoftonline.com/consumers';
const GRAPH = () => process.env.CORTEX_MS_GRAPH || 'https://graph.microsoft.com/v1.0';
const SCOPES = 'offline_access User.Read Mail.Read Calendars.Read'; // accounts signed in before Cortex could write
// every new sign-in: also send mails, save drafts, tidy the mailbox and write the calendar
const SCOPES_WRITE = 'offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite';
const MAX_ATTACH = 3 * 1024 * 1024; // one simple Graph attachment
const PAGE = 100;
const RELOGIN = 'relogin'; // err.code when only a new sign-in on Microsoft's page repairs it (same as lib/google.js)

const form = (o) => new URLSearchParams(o).toString();
const sleep = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); j(new Error('annulé')); }, { once: true }); });

async function postToken(body) {
  const res = await fetch(`${LOGIN()}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, j };
}

const explain = (j) => {
  const d = String(j.error_description || j.error || '');
  if (/AADSTS700016|application.*not found/i.test(d)) return "ID d'application inconnu : vérifie l'« ID d'application (client) » copié depuis Entra.";
  if (/AADSTS7000218|client_assertion|client_secret/i.test(d)) return "Active « Autoriser les flux de clients publics » dans l'inscription (Authentification), puis réessaie.";
  if (/AADSTS50020|AADSTS500200|not supported for this application/i.test(d)) return "L'inscription doit accepter les « comptes Microsoft personnels » (types de comptes pris en charge).";
  if (/AADSTS65001|consent/i.test(d)) return "Autorisations refusées : accepte les autorisations demandées sur la page Microsoft.";
  if (j.error === 'invalid_grant') return 'Connexion Microsoft expirée ou révoquée : reconnecte le compte.';
  return d.split('\r\n')[0].slice(0, 240) || 'Erreur Microsoft';
};

// ---------- sign-in ----------
async function startDeviceLogin(clientId, { write = true } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(String(clientId || '').trim())) throw new Error("L'ID d'application (client) ressemble à 00000000-0000-0000-0000-000000000000");
  const res = await fetch(`${LOGIN()}/oauth2/v2.0/devicecode`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId.trim(), scope: write ? SCOPES_WRITE : SCOPES }), signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(explain(j));
  return { deviceCode: j.device_code, userCode: j.user_code, url: j.verification_uri, expiresAt: Date.now() + (j.expires_in || 900) * 1000, interval: Math.max(Number(j.interval) || 5, 1) };
}

// wait until the user has signed in on Microsoft's page (or gave up)
async function waitDeviceLogin(clientId, flow, signal) {
  let interval = flow.interval * 1000;
  while (Date.now() < flow.expiresAt) {
    await sleep(interval, signal);
    const { ok, j } = await postToken({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: flow.deviceCode });
    if (ok) return j;
    if (j.error === 'authorization_pending') continue;
    if (j.error === 'slow_down') { interval += 5000; continue; }
    if (j.error === 'expired_token') break;
    if (j.error === 'authorization_declined' || j.error === 'access_denied') throw new Error('Connexion refusée sur la page Microsoft.');
    throw new Error(explain(j));
  }
  throw new Error('Le code a expiré : recommence la connexion.');
}

async function refresh(clientId, refreshToken, { write = false } = {}) {
  const { ok, j } = await postToken({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, scope: write ? SCOPES_WRITE : SCOPES });
  // the access ended (password changed, rights withdrawn, 90 days unused): only a new sign-in repairs it
  if (!ok) throw Object.assign(new Error(explain(j)), j.error === 'invalid_grant' ? { code: RELOGIN } : {});
  return j; // { access_token, refresh_token (new), expires_in }
}

// ---------- Graph ----------
async function graph(token, url, { headers = {}, signal, method = 'GET', body } = {}) {
  const full = url.startsWith('http') ? url : GRAPH() + url;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(full, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined, signal: signal || AbortSignal.timeout(60000),
    });
    if (res.status === 429 || res.status === 503 || res.status === 504) { // throttled: wait as asked
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    const j = await res.json().catch(() => ({}));
    if (res.status === 401) throw Object.assign(new Error('Microsoft refuse l\'accès : reconnecte le compte.'), { code: RELOGIN });
    if (res.status === 403) throw new Error('Autorisation manquante : reconnecte le compte Outlook dans la fenêtre Comptes et accepte les autorisations demandées (mails et agenda).');
    if (!res.ok) throw new Error(`Microsoft Graph ${res.status} : ${j.error?.message || res.statusText}`);
    return j;
  }
  throw Object.assign(new Error('Microsoft Graph surchargé, réessaie plus tard.'), { code: 'busy' }); // passing: see _problem of lib/accounts.js
}

const me = (token) => graph(token, '/me?$select=displayName,mail,userPrincipalName');

// ---------- mail ----------
const uidOf = (id) => crypto.createHash('sha1').update(id).digest('hex').slice(0, 10);
const addr = (r) => (r?.emailAddress ? { name: r.emailAddress.name || '', address: r.emailAddress.address || '' } : null);
const SELECT = 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,categories,parentFolderId,internetMessageId';
const TEXT = { Prefer: 'outlook.body-content-type="text"' };

/**
 * Whole mailbox, newest first, resumable: { newest, oldest, complete } in <account>.state.json.
 * Junk and deleted items are left out.
 */
async function syncOutlookMail({ dir, acct, token, onBatch = () => {}, onProgress = () => {}, signal }) {
  const mailDir = path.join(dir, 'mail');
  fs.mkdirSync(mailDir, { recursive: true });
  const cacheFile = path.join(mailDir, acct.id + '.jsonl');
  const stateFile = path.join(mailDir, acct.id + '.state.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first sync */ }
  if (!fs.existsSync(cacheFile)) state = {};
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  const skip = new Set();
  for (const f of ['junkemail', 'deleteditems']) { try { skip.add((await graph(token, `/me/mailFolders/${f}?$select=id`, { signal })).id); } catch { /* folder missing */ } }
  let total = 0;
  try { total = (await graph(token, '/me/messages?$count=true&$top=1&$select=id', { headers: { ConsistencyLevel: 'eventual' }, signal }))['@odata.count'] || 0; } catch { /* count unsupported */ }
  const have = new Set();
  if (!state.complete) for (const line of (fs.existsSync(cacheFile) ? fs.readFileSync(cacheFile, 'utf8') : '').split('\n')) { const m = line.match(/"uid":"([0-9a-f]+)"/); if (m) have.add(m[1]); }
  const recent = new Set(state.recent || []); // uids at the "newest" edge (second-level timestamps)
  let added = 0;
  const run = async (filter, onPage) => {
    let url = `/me/messages?$select=${SELECT}&$orderby=receivedDateTime desc&$top=${PAGE}${filter ? '&$filter=' + encodeURIComponent(filter) : ''}`;
    while (url && !signal?.aborted) {
      const page = await graph(token, url, { headers: TEXT, signal });
      const recs = [];
      for (const m of page.value || []) {
        const uid = uidOf(m.id);
        if (skip.has(m.parentFolderId) || have.has(uid) || recent.has(uid)) continue;
        have.add(uid);
        recs.push({
          uid, date: m.receivedDateTime, from: addr(m.from), to: (m.toRecipients || []).map(addr).filter(Boolean), cc: (m.ccRecipients || []).map(addr).filter(Boolean),
          subject: m.subject || '', labels: m.categories || [], messageId: m.internetMessageId || null, text: tidy(m.body?.content || ''),
        });
      }
      if (recs.length) { fs.appendFileSync(cacheFile, recs.map((r) => JSON.stringify(r)).join('\n') + '\n'); added += recs.length; onBatch(recs); }
      onPage(page.value || []);
      onProgress({ done: added, total: Math.max(total - (state.cached || 0), added) });
      url = page['@odata.nextLink'] || null;
    }
  };
  // newest edge: the latest timestamp seen and the messages at it (Graph dates are to the second,
  // so the next "ge newest" query returns those again: they are skipped by uid)
  const edge = { at: state.newest || null, uids: recent };
  const track = (msgs) => {
    for (const m of msgs) {
      const t = m.receivedDateTime;
      if (!edge.at || t > edge.at) { edge.at = t; edge.uids = new Set([uidOf(m.id)]); }
      else if (t === edge.at) edge.uids.add(uidOf(m.id));
    }
  };
  // 1. what arrived since the last sync
  if (state.newest) await run(`receivedDateTime ge ${state.newest}`, track);
  // 2. the history, page after page (resumes where it stopped)
  if (!state.complete) {
    await run(state.oldest ? `receivedDateTime le ${state.oldest}` : null, (msgs) => {
      track(msgs);
      for (const m of msgs) if (!state.oldest || m.receivedDateTime < state.oldest) state.oldest = m.receivedDateTime;
      Object.assign(state, { newest: edge.at, recent: [...edge.uids] });
      save();
    });
    if (!signal?.aborted) state.complete = Date.now();
  }
  Object.assign(state, { newest: edge.at, recent: [...edge.uids] });
  state.cached = (state.cached || 0) + added;
  save();
  return { added };
}

// ---------- calendars ----------
async function outlookEvents({ token, range, signal }) {
  const cals = (await graph(token, '/me/calendars?$select=id,name', { signal })).value || [];
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const out = [];
  for (const cal of cals) {
    let url = `/me/calendars/${encodeURIComponent(cal.id)}/calendarView?startDateTime=${iso(range.from)}&endDateTime=${iso(range.to)}&$select=subject,start,end,isAllDay,location,bodyPreview,isCancelled,iCalUId,id,type&$top=500`;
    while (url) {
      let page;
      try { page = await graph(token, url, { headers: { Prefer: 'outlook.timezone="UTC"' }, signal }); } catch { break; } // a shared calendar we can't read
      for (const e of page.value || []) {
        if (e.isCancelled) continue;
        const allDay = Boolean(e.isAllDay);
        // all-day: the date itself, at local midnight (like an iCal VALUE=DATE); else UTC times
        const at = (t) => (allDay ? new Date(t.dateTime.slice(0, 10) + 'T00:00:00') : new Date(t.dateTime.replace(/\.\d+$/, '') + 'Z'));
        out.push({
          uid: e.iCalUId || e.id, start: at(e.start).toISOString(), end: e.end ? at(e.end).toISOString() : null, allDay,
          summary: e.subject || '', location: e.location?.displayName || '', description: e.bodyPreview || '', calendar: cal.name || 'Outlook',
          // one time of a series: its own id lets Cortex change this time only (Graph makes the exception)
          ...(e.type && e.type !== 'singleInstance' ? { recurring: true, ref: e.id } : {}),
        });
      }
      url = page['@odata.nextLink'] || null;
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- writing, always after the user's click on a card (lib/actions.js) ----------
const quoted = (s) => String(s).replace(/'/g, "''");
const rcpt = (list) => (list || []).map((address) => ({ emailAddress: { address } }));

// Cortex keeps the Internet Message-ID of a mail, Graph wants its own id
async function messageIdOf(token, internetMessageId, signal) {
  if (!internetMessageId) return null;
  const r = await graph(token, `/me/messages?$filter=${encodeURIComponent(`internetMessageId eq '${quoted(internetMessageId)}'`)}&$select=id&$top=1`, { signal });
  return r.value?.[0]?.id || null;
}

/**
 * A mail written in the mailbox's Drafts, then sent when `send` (else it stays a draft). An answer
 * is created from the mail it answers, so it lands in the same conversation with the original quoted.
 * msg: lib/actions.js outgoing()
 */
async function writeOutlookMail({ token, msg, send, readFile = fs.promises.readFile }) {
  const { to, cc, subject, body, reply, replyAll, files = [] } = msg;
  const big = files.find((f) => f.size > MAX_ATTACH);
  if (big) throw new Error(`« ${big.name} » dépasse 3 Mo : Cortex ne peut pas le joindre à un mail Outlook. Envoie-le depuis Outlook.`);
  const origId = reply ? await messageIdOf(token, reply.messageId) : null;
  let draft;
  if (origId) {
    draft = await graph(token, `/me/messages/${origId}/${replyAll ? 'createReplyAll' : 'createReply'}`, { method: 'POST', body: { comment: body } });
    await graph(token, `/me/messages/${draft.id}`, { method: 'PATCH', body: { subject, toRecipients: rcpt(to), ccRecipients: rcpt(cc) } });
  } else {
    draft = await graph(token, '/me/messages', { method: 'POST', body: { subject, body: { contentType: 'text', content: body }, toRecipients: rcpt(to), ccRecipients: rcpt(cc) } });
  }
  for (const f of files) {
    await graph(token, `/me/messages/${draft.id}/attachments`, { method: 'POST', body: { '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentBytes: (await readFile(f.path)).toString('base64') } });
  }
  if (send) await graph(token, `/me/messages/${draft.id}/send`, { method: 'POST' });
  return { box: 'Brouillons', threaded: Boolean(origId) };
}

// read, archive or move to "Deleted items" (never a permanent delete); a mail gone meanwhile is skipped
async function tidyOutlook({ token, op, messageIds, signal }) {
  const done = [];
  for (const mid of messageIds) {
    const id = await messageIdOf(token, mid, signal);
    if (!id) continue;
    if (op === 'read') await graph(token, `/me/messages/${id}`, { method: 'PATCH', body: { isRead: true }, signal });
    else await graph(token, `/me/messages/${id}/move`, { method: 'POST', body: { destinationId: op === 'archive' ? 'archive' : 'deleteditems' }, signal });
    done.push(mid);
  }
  return { done: done.length, messageIds: done };
}

const graphTime = (iso) => ({ dateTime: new Date(iso).toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' });
const eventFields = (ev) => ({
  ...(ev.title !== undefined ? { subject: ev.title } : {}),
  ...(ev.start ? { start: graphTime(ev.start) } : {}), ...(ev.end ? { end: graphTime(ev.end) } : {}),
  ...(ev.place !== undefined ? { location: { displayName: ev.place } } : {}),
  ...(ev.notes !== undefined ? { body: { contentType: 'text', content: ev.notes } } : {}),
});

async function createOutlookEvent({ token, ev }) {
  const r = await graph(token, '/me/events', { method: 'POST', body: eventFields(ev) });
  return { id: r.id };
}

// one event by its iCalendar UID; a recurring one is refused (this time, or the whole series?) unless
// `ref`, the id of the time the user sees (calendarView), says which one
async function eventIdOf(token, uid, ref) {
  if (ref) return ref;
  const r = await graph(token, `/me/events?$filter=${encodeURIComponent(`iCalUId eq '${quoted(uid)}'`)}&$select=id,type&$top=2`);
  const e = r.value?.[0];
  if (!e) throw new Error('Événement introuvable dans Outlook : il a peut-être déjà été supprimé.');
  if (e.type && e.type !== 'singleInstance') throw new Error(require('./actions').RECURRING);
  return e.id;
}
const gone = (e) => { throw /\b404\b/.test(e.message) ? new Error('Événement introuvable dans Outlook : relance la synchronisation de cet agenda.') : e; };
async function updateOutlookEvent({ token, uid, ref, changes }) {
  await graph(token, `/me/events/${encodeURIComponent(await eventIdOf(token, uid, ref))}`, { method: 'PATCH', body: eventFields(changes) }).catch(gone);
}
async function deleteOutlookEvent({ token, uid, ref }) { // an occurrence: only this time is cancelled
  await graph(token, `/me/events/${encodeURIComponent(await eventIdOf(token, uid, ref))}`, { method: 'DELETE' }).catch(gone);
}

module.exports = {
  startDeviceLogin, waitDeviceLogin, refresh, me, syncOutlookMail, outlookEvents, SCOPES, SCOPES_WRITE, RELOGIN,
  writeOutlookMail, tidyOutlook, createOutlookEvent, updateOutlookEvent, deleteOutlookEvent,
};
