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
const { tidy, fileName, MAX_ATT, MAX_ATTACHMENT } = require('./mail');

// overridable for tests only
const LOGIN = () => process.env.CORTEX_MS_LOGIN || 'https://login.microsoftonline.com/consumers';
const GRAPH = () => process.env.CORTEX_MS_GRAPH || 'https://graph.microsoft.com/v1.0';
const SCOPES = 'offline_access User.Read Mail.Read Calendars.Read'; // accounts signed in before Cortex could write
// every new sign-in: also send mails, save drafts, tidy the mailbox and write the calendar
const SCOPES_WRITE = 'offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite';
const MAX_ATTACH = 3 * 1024 * 1024; // one simple Graph attachment
const PAGE = 100;
const ATT_PER_SYNC = 1000; // older mails whose attachments are listed per sync (a Graph call each), until all are done
const { netFetch } = require('./net');
const RELOGIN = 'relogin'; // err.code when only a new sign-in on Microsoft's page repairs it (same as lib/google.js)

const form = (o) => new URLSearchParams(o).toString();
const sleep = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); j(new Error('annulé')); }, { once: true }); });

async function postToken(body) {
  const res = await netFetch(`${LOGIN()}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), signal: AbortSignal.timeout(30000) });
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
  const res = await netFetch(`${LOGIN()}/oauth2/v2.0/devicecode`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId.trim(), scope: write ? SCOPES_WRITE : SCOPES }), signal: AbortSignal.timeout(30000) });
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
    const res = await netFetch(full, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined, signal: signal || AbortSignal.timeout(60000),
    });
    if (res.status === 429 || res.status === 503 || res.status === 504) { // throttled: wait as asked
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) failed(res, j);
    return j;
  }
  throw Object.assign(new Error('Microsoft Graph surchargé, réessaie plus tard.'), { code: 'busy' }); // passing: see _problem of lib/accounts.js
}
function failed(res, j) {
  if (res.status === 401) throw Object.assign(new Error('Microsoft refuse l\'accès : reconnecte le compte.'), { code: RELOGIN });
  if (res.status === 403) throw new Error('Autorisation manquante : reconnecte le compte Outlook dans Réglages → Mails et agendas et accepte les autorisations demandées (mails et agenda).');
  throw Object.assign(new Error(`Microsoft Graph ${res.status} : ${j.error?.message || res.statusText}`), { status: res.status });
}

// the raw bytes at a Graph address (an attachment's $value), never more than max: read as they come, stopped beyond
async function graphBytes(token, url, { max, signal } = {}) {
  const big = () => new Error(`Pièce jointe trop grosse pour être lue par Cortex (plus de ${Math.round(max / 1048576)} Mo) : ouvre-la dans ta boîte mail.`);
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await netFetch(GRAPH() + url, { headers: { Authorization: `Bearer ${token}` }, signal: signal || AbortSignal.timeout(180000) });
    if (res.status === 429 || res.status === 503 || res.status === 504) {
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    if (!res.ok) failed(res, await res.json().catch(() => ({})));
    if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel().catch(() => {}); throw big(); }
    const parts = [];
    let size = 0;
    for await (const chunk of res.body || []) { // leaving the loop (throw) cancels the download
      size += chunk.length;
      if (size > max) throw big();
      parts.push(Buffer.from(chunk));
    }
    return Buffer.concat(parts);
  }
  throw Object.assign(new Error('Microsoft Graph surchargé, réessaie plus tard.'), { code: 'busy' });
}

const me = (token) => graph(token, '/me?$select=displayName,mail,userPrincipalName');

// ---------- mail ----------
const uidOf = (id) => crypto.createHash('sha1').update(id).digest('hex').slice(0, 10);
const addr = (r) => (r?.emailAddress ? { name: r.emailAddress.name || '', address: r.emailAddress.address || '' } : null);
const SELECT = 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,categories,parentFolderId,internetMessageId,hasAttachments';
const TEXT = { Prefer: 'outlook.body-content-type="text"' };
const quoted = (s) => String(s).replace(/'/g, "''");

// ---------- attachments: listed by the sync (never their content), one fetched when asked ----------
const ATT_SELECT = 'id,name,contentType,size,isInline'; // what is asked of an attachment: never contentBytes (the file itself)
/**
 * The attachments of a message as Graph lists them -> [{ part, name, type, size }] (part: Graph's id of the attachment),
 * like lib/mail.js attachmentsOf for Gmail: the files only (fileAttachment), not a mail or an event attached
 * (itemAttachment) nor a cloud link (referenceAttachment), never an inline one (isInline: a logo, a signature, a file
 * shown inside the mail). One rule for every mail: Graph's hasAttachments, which says which mails are listed at all,
 * does not count the inline ones either (a mail whose files are all inline has none for Cortex, whatever they are).
 */
function attachmentsOfGraph(list) {
  const out = [];
  for (const x of list || []) {
    if (out.length >= MAX_ATT) break;
    if (!x?.id || (x['@odata.type'] && x['@odata.type'] !== '#microsoft.graph.fileAttachment')) continue;
    if (x.isInline) continue;
    const type = String(x.contentType || '').toLowerCase();
    out.push({ part: String(x.id), name: fileName(x.name || '', type), type, size: Number(x.size) || 0 });
  }
  return out;
}
const listAttachments = async (token, msgId, signal) => (await graph(token, `/me/messages/${encodeURIComponent(msgId)}/attachments?$select=${ATT_SELECT}`, { signal })).value || [];

// the folders the sync leaves out (junk, deleted items): their ids in this mailbox
async function skippedFolders(token, signal) {
  const skip = new Set();
  for (const f of ['junkemail', 'deleteditems']) { try { skip.add((await graph(token, `/me/mailFolders/${f}?$select=id`, { signal })).id); } catch (e) { if (signal?.aborted || e.code === RELOGIN) throw e; /* folder missing */ } }
  return skip;
}
const sameTime = (a, b) => Boolean(a && b) && Date.parse(a) === Date.parse(b);
const NO_MID = "Cortex ne peut pas retrouver ce mail chez Microsoft (il n'a pas d'identifiant de message) : ouvre la pièce jointe dans ta boîte Outlook.";
const GONE = "Ce mail n'est plus dans ta boîte Outlook (supprimé ou mis dans les indésirables depuis la synchronisation) : ouvre-le dans ta boîte mail si tu l'y retrouves.";

/**
 * Graph's id of a cached mail now: it changes when the mail changes folder (archived, moved by a rule), so the mail is
 * found again by its Internet Message-ID. Anyone who knows that Message-ID (any other recipient of the mail) can send a
 * mail carrying it: a copy in the junk or deleted items is never taken (the sync leaves them out), a copy elsewhere
 * only by its own id or, moved, by the time the mail arrived (kept by a move); two that could be it -> refused.
 * date: the mail's receivedDateTime as cached. null: not in the mailbox any more.
 */
async function currentMessage(token, { uid, messageId, date }, signal, skip) {
  if (!messageId) throw new Error(NO_MID);
  skip = skip || await skippedFolders(token, signal);
  const r = await graph(token, `/me/messages?$filter=${encodeURIComponent(`internetMessageId eq '${quoted(messageId)}'`)}&$select=id,parentFolderId,receivedDateTime&$top=10`, { signal });
  const copies = (r.value || []).filter((m) => m.id && !skip.has(m.parentFolderId));
  const same = copies.find((m) => uidOf(m.id) === uid);
  if (same) return same.id;
  const moved = copies.filter((m) => sameTime(m.receivedDateTime, date));
  if (moved.length > 1) throw new Error('Plusieurs mails de ta boîte Outlook portent le même identifiant que celui-ci : Cortex ne sait pas lequel est le bon. Ouvre la pièce jointe dans ta boîte mail.');
  return moved[0]?.id || null;
}

/**
 * One attachment of a cached mail, fetched now: its bytes. att: as the sync listed it. It is checked against what the
 * mail holds now (its name; found by its name in a mail moved since, whose attachments have new ids): never another file.
 */
async function fetchOutlookAttachment({ token, uid, messageId, date, att, max = MAX_ATTACHMENT, signal }) {
  const tooBig = (n) => new Error(`Pièce jointe trop grosse pour être lue par Cortex (${Math.round(n / 1048576)} Mo) : ouvre-la dans ta boîte mail.`);
  const notThere = () => new Error("Cette pièce jointe n'est plus dans le mail (renommée ou retirée) : ouvre le mail dans ta boîte Outlook.");
  if (Number(att.size) > max) throw tooBig(Number(att.size));
  const id = await currentMessage(token, { uid, messageId, date }, signal);
  if (!id) throw new Error(GONE);
  const now = attachmentsOfGraph(await listAttachments(token, id, signal));
  const same = now.filter((x) => x.name === att.name);
  const found = now.find((x) => x.part === att.part) || same.find((x) => x.size === Number(att.size)) || same[0];
  if (!found || found.name !== att.name) throw notThere();
  if (found.size > max * 1.05) throw tooBig(found.size); // Graph's size counts a little more than the file
  try {
    return await graphBytes(token, `/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(found.part)}/$value`, { max, signal });
  } catch (e) {
    if (e.status === 404) throw notThere();
    throw e;
  }
}

/**
 * Whole mailbox, newest first, resumable: { newest, oldest, complete } in <account>.state.json.
 * Junk and deleted items are left out.
 */
async function syncOutlookMail({ dir, acct, token, onBatch = () => {}, onProgress = () => {}, signal, attPerSync = ATT_PER_SYNC }) {
  const mailDir = path.join(dir, 'mail');
  fs.mkdirSync(mailDir, { recursive: true });
  const cacheFile = path.join(mailDir, acct.id + '.jsonl');
  const stateFile = path.join(mailDir, acct.id + '.state.json');
  const attFile = path.join(mailDir, acct.id + '.att.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first sync */ }
  if (!fs.existsSync(cacheFile)) { state = {}; try { fs.unlinkSync(attFile); } catch { /* none */ } }
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  const skip = await skippedFolders(token, signal);
  let total = 0;
  try { total = (await graph(token, '/me/messages?$count=true&$top=1&$select=id', { headers: { ConsistencyLevel: 'eventual' }, signal }))['@odata.count'] || 0; } catch { /* count unsupported */ }
  const have = new Set();
  if (!state.complete) for (const line of (fs.existsSync(cacheFile) ? fs.readFileSync(cacheFile, 'utf8') : '').split('\n')) { const m = line.match(/"uid":"([0-9a-f]+)"/); if (m) have.add(m[1]); }
  const recent = new Set(state.recent || []); // uids at the "newest" edge (second-level timestamps)
  let added = 0;
  // a mail's attachments, listed (names, types, sizes: never the files) for the mails that have some. One that cannot
  // be listed now is cached without « att »: the listing of the older mails goes back to it, from the top (a listing
  // half done would go on below it, never back up to a newer mail; those already listed are skipped)
  const attOf = async (m) => {
    if (!m.hasAttachments) return [];
    try { return attachmentsOfGraph(await listAttachments(token, m.id, signal)); } catch (e) {
      if (signal?.aborted || e.code === RELOGIN) throw e;
      state.attDone = 0;
      delete state.attBelow; delete state.attPass;
      return undefined;
    }
  };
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
          subject: m.subject || '', labels: m.categories || [], messageId: m.internetMessageId || null, text: tidy(m.body?.content || ''), att: await attOf(m),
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
  // the mails cached before Cortex listed attachments: a part per sync; a failure here never fails the sync
  if (!signal?.aborted && !state.attDone) {
    try { await listOlderOutlookAttachments({ token, cacheFile, attFile, state, save, onBatch, signal, skip, perSync: attPerSync }); } catch (e) { if (e.code === RELOGIN) throw e; }
  }
  return { added };
}

// The attachments of the mails cached before Cortex listed them (records without « att »), like lib/mail.js
// listOlderAttachments: Graph names the mails that have attachments, newest first; a cached one (by its id, or, when it
// changed folder, by its Internet Message-ID and the time it arrived, never a copy in the junk or deleted items: see
// currentMessage) gets its list, ATT_PER_SYNC at most per sync, in <account>.att.json (read with the cache by
// lib/items.js) and to onBatch. state.attBelow: the date where the next sync goes on. A mail whose list fails is
// passed over, the listing goes on below it, then makes another pass from the top for the mails left behind
// (state.attFails, state.attPass: ATT_TRIES passes at most, the next failure of a new mail starts them again); Graph
// busy or out of reach: the next sync goes on from that mail.
const ATT_TRIES = 3;
async function listOlderOutlookAttachments({ token, cacheFile, attFile, state, save, onBatch, signal, skip = new Set(), perSync = ATT_PER_SYNC }) {
  let side = {};
  try { side = JSON.parse(fs.readFileSync(attFile, 'utf8')) || {}; } catch { /* none yet */ }
  const byUid = new Map(); const byMid = new Map();
  let oldest = null;
  for (const line of fs.readFileSync(cacheFile, 'utf8').split('\n')) {
    if (!line) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (Array.isArray(r.att) || Array.isArray(side[r.uid])) continue;
    byUid.set(r.uid, r);
    if (r.messageId) byMid.set(r.messageId, r);
    if (!oldest || r.date < oldest) oldest = r.date;
  }
  const fails = state.attFails || {};
  const finish = () => { state.attDone = Date.now(); delete state.attBelow; delete state.attFails; delete state.attPass; save(); };
  if (!byUid.size) return finish();
  let listed = 0;
  const from = state.attBelow ? `receivedDateTime le ${state.attBelow}` : 'receivedDateTime ge 1900-01-01T00:00:00Z'; // $orderby's property first
  let url = `/me/messages?$select=id,receivedDateTime,internetMessageId,parentFolderId&$orderby=receivedDateTime desc&$top=${PAGE}&$filter=${encodeURIComponent(from + ' and hasAttachments eq true')}`;
  while (url) {
    if (signal?.aborted) return;
    const page = await graph(token, url, { signal });
    const changed = [];
    // what this page did is kept before going on, or stopping (the next sync then goes on from `at`)
    const keep = (at) => {
      fs.writeFileSync(attFile, JSON.stringify(side));
      if (at) state.attBelow = at;
      state.attFails = fails;
      save();
      if (changed.length) onBatch(changed);
    };
    url = page['@odata.nextLink'] || null;
    for (const m of page.value || []) {
      if (oldest && m.receivedDateTime < oldest) { url = null; break; } // older than every mail left: nothing more to find
      if (skip.has(m.parentFolderId)) continue; // a copy in the junk or deleted items: never taken for the cached mail
      const byId = byUid.get(uidOf(m.id));
      const moved = !byId && m.internetMessageId && byMid.get(m.internetMessageId);
      const r = byId || (moved && sameTime(moved.date, m.receivedDateTime) ? moved : null);
      if (!r || Array.isArray(side[r.uid])) continue;
      if (listed >= perSync) return keep(m.receivedDateTime); // enough for this sync: the next one goes on from this mail
      listed++;
      let att;
      try { att = attachmentsOfGraph(await listAttachments(token, m.id, signal)); } catch (e) {
        if (signal?.aborted || e.code === RELOGIN) { keep(); throw e; }
        if (e.code === 'busy' || !e.status) { keep(m.receivedDateTime); throw e; } // passing: the next sync goes on from here
        fails[r.uid] = 1; // passed over: tried again by the next pass
        continue;
      }
      delete fails[r.uid];
      side[r.uid] = att; // [] too: looked at, never asked again
      if (att.length) changed.push({ ...r, att });
    }
    keep();
  }
  state.attPass = (state.attPass || 0) + 1;
  if (!Object.keys(fails).length || state.attPass >= ATT_TRIES) return finish(); // a mail still failing then: given up until a new failure
  delete state.attBelow; // mails left behind: the next sync makes another pass, from the top
  save();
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
    await graph(token, `/me/messages/${draft.id}/attachments`, { method: 'POST', body: { '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentBytes: (f.content || await readFile(f.path)).toString('base64') } });
  }
  if (send) {
    await graph(token, `/me/messages/${draft.id}/send`, { method: 'POST' }).catch((e) => {
      // refused: it stayed. No answer, a failure of the service, or a draft no longer there when asked again: it may
      // have left all the same (lib/once.js send)
      const stayed = (e.status >= 400 && e.status < 500 && e.status !== 404) || e.code === RELOGIN || /^Autorisation manquante/.test(e.message);
      throw stayed ? e : Object.assign(e, { unsure: true });
    });
  }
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

const p2 = (n) => String(n).padStart(2, '0');
// a whole day: its date at midnight, whatever the time zone (Graph wants 00:00 with isAllDay)
const graphTime = (iso, allDay) => { const d = new Date(iso); return { dateTime: allDay ? `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T00:00:00` : d.toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' }; };
const eventFields = (ev) => ({
  ...(ev.title !== undefined ? { subject: ev.title } : {}),
  ...(ev.start ? { start: graphTime(ev.start, ev.allDay) } : {}), ...(ev.end ? { end: graphTime(ev.end, ev.allDay) } : {}), ...(ev.allDay !== undefined ? { isAllDay: Boolean(ev.allDay) } : {}),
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
// an event as Outlook has it now, and as it was given back (see calDavPeek and calDavRestore of lib/calendar.js)
const OWN = ['subject', 'body', 'start', 'end', 'isAllDay', 'location'];
const own = (e) => Object.fromEntries(OWN.map((k) => [k, e[k] ?? null]));
const outlookPrint = (e) => crypto.createHash('sha256').update(JSON.stringify([own(e), (e.attendees || []).map((x) => x.emailAddress?.address), e.isCancelled || false])).digest('hex');
const outlookGet = async (token, uid, ref) => graph(token, `/me/events/${encodeURIComponent(await eventIdOf(token, uid, ref))}`).catch(gone);
async function peekOutlookEvent({ token, uid, ref }) {
  const e = await outlookGet(token, uid, ref);
  const at = (t) => (t ? (e.isAllDay ? new Date(t.dateTime.slice(0, 10) + 'T00:00:00') : new Date(t.dateTime.replace(/\.\d+$/, '') + 'Z')).toISOString() : null);
  return { title: e.subject || '', start: at(e.start), end: at(e.end), allDay: Boolean(e.isAllDay), place: e.location?.displayName || '', guests: Boolean(e.attendees?.length), recurring: Boolean(e.type && e.type !== 'singleInstance'), print: outlookPrint(e), raw: own(e) };
}
async function restoreOutlookEvent({ token, uid, ref, print, before }) {
  const cur = await outlookGet(token, uid, ref);
  if (outlookPrint(cur) !== print) throw require('./calendar').CHANGED();
  const url = `/me/events/${encodeURIComponent(cur.id)}`;
  if (before === null) return void await graph(token, url, { method: 'DELETE' }).catch(gone);
  const body = Object.fromEntries(OWN.filter((k) => JSON.stringify(cur[k] ?? null) !== JSON.stringify(before[k])).map((k) => [k, before[k]])); // only what was changed
  if (body.isAllDay !== undefined || body.start || body.end) Object.assign(body, { isAllDay: before.isAllDay, start: before.start, end: before.end });
  await graph(token, url, { method: 'PATCH', body }).catch(gone);
}
async function deleteOutlookEvent({ token, uid, ref }) { // an occurrence: only this time is cancelled
  await graph(token, `/me/events/${encodeURIComponent(await eventIdOf(token, uid, ref))}`, { method: 'DELETE' }).catch(gone);
}

module.exports = {
  startDeviceLogin, waitDeviceLogin, refresh, me, syncOutlookMail, outlookEvents, SCOPES, SCOPES_WRITE, RELOGIN,
  writeOutlookMail, tidyOutlook, createOutlookEvent, updateOutlookEvent, deleteOutlookEvent, peekOutlookEvent, restoreOutlookEvent,
  fetchOutlookAttachment, attachmentsOfGraph, uidOf, graph, ATT_PER_SYNC, MAX_ATTACH,
};
