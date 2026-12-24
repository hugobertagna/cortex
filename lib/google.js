// Google Drive through the Drive API, read only: the files shared with the user and, when asked, their own.
// Sign-in: OAuth 2.0 for desktop apps. The user's browser opens Google's page; Google sends the answer to
// a listener Cortex opens on 127.0.0.1 for that sign-in only (loopback redirect + PKCE). Cortex never sees
// the password. The client (id and secret of a « Desktop app ») belongs to the user's own Google Cloud
// project (guide in the Accounts window). The refresh token and the client secret are kept encrypted by
// lib/accounts.js. Nothing is ever written to the Drive: the only scope asked is drive.readonly.
//
// Google Calendar, a sign-in of its own (other scopes, never mixed with the Drive's): the events of the
// user's calendars are read through the Calendar API, and one event is created, changed or deleted when
// the user validates a card of the assistant (lib/actions.js). Nothing else is ever written.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { isStop } = require('./search');
const { netFetch } = require('./net');

// overridable for tests only
const LOGIN = () => process.env.CORTEX_GOOGLE_LOGIN || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = () => process.env.CORTEX_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const API = () => process.env.CORTEX_GOOGLE_API || 'https://www.googleapis.com/drive/v3';
const CALENDAR_API = () => process.env.CORTEX_GOOGLE_CALENDAR || 'https://www.googleapis.com/calendar/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
// the events of the user's calendars (read, and written at their click) and the list of those calendars
const SCOPE_CALENDAR = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly';
// the mailbox, read and written over IMAP / SMTP with the token (XOAUTH2) instead of an app password; and who signed in
const SCOPE_MAIL = 'https://mail.google.com/';
const SCOPE_EMAIL = 'https://www.googleapis.com/auth/userinfo.email';
const USERINFO = () => process.env.CORTEX_GOOGLE_USERINFO || 'https://www.googleapis.com/oauth2/v3/userinfo';
// the rights of one sign-in: each part asked for ('mail', 'calendar', 'drive'), and who signed in
const scopeFor = (parts) => [...(parts.includes('drive') ? [SCOPE] : []), ...(parts.includes('calendar') ? [SCOPE_CALENDAR] : []), ...(parts.includes('mail') ? [SCOPE_MAIL, SCOPE_EMAIL] : [])].join(' ');
const LOGIN_MS = 10 * 60 * 1000;
const MAX_FILES = 5000; // per account
const MAX_FOLDERS = 400; // shared folders walked
const MAX_DEPTH = 6;
const MAX_READ = 25 * 1024 * 1024; // a file downloaded to read its text
const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
const FIELDS = 'id,name,mimeType,modifiedTime,size,webViewLink,ownedByMe,parents,owners(displayName,emailAddress),sharingUser(displayName,emailAddress)';

const form = (o) => new URLSearchParams(o).toString();
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sleep = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); j(new Error('annulé')); }, { once: true }); });

// ---------- the client: the JSON file downloaded from the Google Cloud console ----------
function parseClient(text) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error("Ce fichier n'est pas celui que Google fait télécharger (JSON illisible)."); }
  // « Application Web » : la connexion depuis le téléphone, Google renvoyant au serveur (startLogin redirectUri)
  const kind = j && j.web && !j.installed ? 'web' : 'desktop';
  const c = (j && (j.installed || j.web || j)) || {};
  const clientId = String(c.client_id || c.clientId || '').trim();
  const clientSecret = String(c.client_secret || c.clientSecret || '').trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) || !clientSecret) throw new Error("Ce fichier ne contient pas d'identifiant Google (client_id et client_secret) : télécharge-le depuis la page « Clients » de ton projet.");
  return { clientId, clientSecret, kind, redirectUris: kind === 'web' ? [].concat(c.redirect_uris || []) : undefined };
}

const RELOGIN = 'relogin'; // err.code when only a new sign-in on Google's page repairs it
const explain = (j) => {
  const e = String(j.error || '');
  const d = String(j.error_description || '');
  if (e === 'invalid_grant') return 'Connexion Google expirée ou révoquée : reconnecte le compte (Réglages → Mails et agendas, bouton « Reconnecter »).';
  if (e === 'invalid_client' || e === 'unauthorized_client') return "Google refuse cet identifiant d'application : vérifie le fichier téléchargé depuis ton projet.";
  if (e === 'access_denied') return 'Connexion refusée sur la page Google.';
  return (d || e || 'Erreur Google').slice(0, 240);
};

async function postToken(body) {
  const res = await netFetch(TOKEN(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(explain(j)), j.error === 'invalid_grant' ? { code: RELOGIN } : {});
  return j;
}

const PAGE = (title, text) => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Cortex</title><body style="font:16px system-ui;background:#16181d;color:#e6e6e6;display:grid;place-items:center;height:100vh;margin:0"><div style="max-width:420px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${text}</p></div></body></html>`;

// ---------- sign-in ----------
// -> { url, expiresAt, done: Promise<{ access_token, refresh_token, expires_in }> }
// The listener lives until Google answered, the user gave up (signal) or ten minutes went by.
// redirectUri (mode serveur, connexion depuis le téléphone) : Google renvoie au serveur lui-même
// (https://<serveur>/oauth/google, déclaré dans un identifiant « Application Web ») ; webCallback y répond
const webFlows = new Map(); // state -> { finish, clientId, clientSecret, redirectUri, verifier }
function startLogin(client, { signal, scope = SCOPE, redirectUri = null } = {}) {
  const { clientId, clientSecret } = client;
  const state = b64url(crypto.randomBytes(18));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  if (redirectUri) {
    let settle;
    const done = new Promise((res, rej) => { settle = { res, rej }; });
    done.catch(() => {});
    const finish = (err, tok) => { clearTimeout(timer); webFlows.delete(state); if (err) settle.rej(err); else settle.res(tok); };
    const timer = setTimeout(() => finish(new Error('La connexion a expiré : recommence.')), LOGIN_MS);
    timer.unref?.();
    signal?.addEventListener('abort', () => finish(new Error('annulé')), { once: true });
    webFlows.set(state, { finish, clientId, clientSecret, redirectUri, verifier });
    const url = `${LOGIN()}?${form({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })}`;
    return Promise.resolve({ url, expiresAt: Date.now() + LOGIN_MS, done });
  }
  return new Promise((resolve, reject) => {
    let settle;
    const done = new Promise((res, rej) => { settle = { res, rej }; });
    done.catch(() => {}); // the caller may look at it later
    let redirect = '';
    let timer = null;
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, redirect);
      const say = (code, title, text) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(PAGE(title, text)); };
      if (u.pathname !== '/' || (!u.searchParams.has('code') && !u.searchParams.has('error'))) return say(404, 'Cortex', 'Rien à voir ici.');
      if (u.searchParams.get('state') !== state) return say(400, 'Connexion refusée', "Cette réponse ne vient pas de la connexion en cours.");
      const err = u.searchParams.get('error');
      if (err) { say(200, 'Connexion annulée', 'Tu peux fermer cet onglet et revenir dans Cortex.'); return finish(new Error(explain({ error: err }))); }
      postToken({ grant_type: 'authorization_code', code: u.searchParams.get('code'), client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, code_verifier: verifier })
        .then((tok) => {
          if (!tok.refresh_token) throw new Error("Google n'a pas donné d'accès durable : recommence la connexion.");
          say(200, 'Connexion réussie', 'Tu peux fermer cet onglet et revenir dans Cortex.');
          finish(null, tok);
        })
        .catch((e) => { say(200, 'Connexion impossible', 'Reviens dans Cortex pour voir pourquoi.'); finish(e); });
    });
    const finish = (err, tok) => {
      clearTimeout(timer);
      srv.close();
      srv.closeAllConnections?.();
      if (err) settle.rej(err); else settle.res(tok);
    };
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${srv.address().port}`;
      timer = setTimeout(() => finish(new Error('La connexion a expiré : recommence.')), LOGIN_MS);
      timer.unref?.();
      signal?.addEventListener('abort', () => finish(new Error('annulé')), { once: true });
      const url = `${LOGIN()}?${form({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })}`;
      resolve({ url, expiresAt: Date.now() + LOGIN_MS, done });
    });
  });
}

// the answer of Google to the server (GET /oauth/google?state&code), reached without a Cortex session (the browser
// does not send it on a return from Google): only a state of a sign-in in progress is accepted, once, and the code
// is useless without its PKCE verifier. -> { status, title, text } for the page shown
async function webCallback(params) {
  const flow = webFlows.get(String(params.get('state') || ''));
  if (!flow) return { status: 400, title: 'Connexion refusée', text: "Cette réponse ne vient pas d'une connexion en cours (elle a peut-être expiré) : recommence depuis Cortex." };
  const err = params.get('error');
  if (err) { flow.finish(new Error(explain({ error: err }))); return { status: 200, title: 'Connexion annulée', text: 'Tu peux revenir dans Cortex.' }; }
  webFlows.delete(String(params.get('state'))); // une seule fois
  try {
    const tok = await postToken({ grant_type: 'authorization_code', code: params.get('code'), client_id: flow.clientId, client_secret: flow.clientSecret, redirect_uri: flow.redirectUri, code_verifier: flow.verifier });
    if (!tok.refresh_token) throw new Error("Google n'a pas donné d'accès durable : recommence la connexion.");
    flow.finish(null, tok);
    return { status: 200, title: 'Connexion réussie', text: 'Tu peux revenir dans Cortex : le compte apparaît dans quelques secondes.' };
  } catch (e) { flow.finish(e); return { status: 200, title: 'Connexion impossible', text: 'Reviens dans Cortex pour voir pourquoi.' }; }
}

// Google keeps the same refresh token: only a new access token comes back
const refresh = (client, refreshToken) => postToken({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.clientId, client_secret: client.clientSecret });

// ---------- Drive API ----------
// raw: the body as a Buffer (a file, an export) instead of JSON
async function api(token, url, { signal, raw = false } = {}) {
  const full = url.startsWith('http') ? url : API() + url;
  for (let attempt = 0; attempt < 6; attempt++) {
    let res;
    try {
      res = await fetch(full, { headers: { Authorization: `Bearer ${token}`, Accept: raw ? '*/*' : 'application/json' }, signal: signal || AbortSignal.timeout(raw ? 120000 : 60000) });
    } catch (e) {
      // one slow or cut answer among the hundreds of a Drive walk: tried again, instead of failing the whole sync
      if (signal?.aborted || attempt === 5 || !(e.name === 'TimeoutError' || e.name === 'TypeError')) throw e;
      await sleep(Math.min(2 ** attempt * 1000, 30000), signal);
      continue;
    }
    if (res.ok) return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
    const j = await res.json().catch(() => ({}));
    const reason = String(j.error?.errors?.[0]?.reason || j.error?.status || '');
    if (res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit/i.test(reason))) { // throttled: wait as asked
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    if (res.status === 401) throw Object.assign(new Error("Google refuse l'accès : reconnecte le compte (Réglages → Mails et agendas, bouton « Reconnecter »)."), { code: RELOGIN });
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + ' ' + (j.error?.message || ''))) throw new Error("L'API Google Drive n'est pas activée dans ton projet Google (console Google Cloud → API et services).");
    if (res.status === 403 && /exportSizeLimitExceeded/i.test(reason)) throw new Error('Ce document est trop gros pour être lu par Google Drive (plus de 10 Mo de texte).');
    if (res.status === 403) throw new Error("Google ne donne pas accès à ce fichier (son propriétaire interdit peut-être le téléchargement).");
    if (res.status === 404) throw new Error('Fichier introuvable dans Google Drive.');
    throw new Error(`Google Drive ${res.status} : ${j.error?.message || res.statusText}`);
  }
  throw Object.assign(new Error('Google Drive surchargé, réessaie plus tard.'), { code: 'busy' }); // passing: see _problem of lib/accounts.js
}

const person = (p) => (p ? (p.displayName && p.emailAddress ? `${p.displayName} <${p.emailAddress}>` : p.emailAddress || p.displayName || '') : '');

// the address of who signed in (the « userinfo.email » right, asked with the mails)
async function email(token) {
  const j = await api(token, USERINFO());
  return j.email || '';
}

async function me(token) {
  const j = await api(token, '/about?fields=' + encodeURIComponent('user(displayName,emailAddress)'));
  return { name: j.user?.displayName || '', email: j.user?.emailAddress || '' };
}

// every file matching a Drive query (https://developers.google.com/drive/api/guides/search-files), newest first
async function listFiles(token, q, { max = MAX_FILES, signal } = {}) {
  const out = [];
  let pageToken = '';
  do {
    const qs = form({ q, fields: `nextPageToken,files(${FIELDS})`, pageSize: String(Math.min(200, max)), orderBy: 'modifiedTime desc', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(pageToken ? { pageToken } : {}) });
    const j = await api(token, '/files?' + qs, { signal });
    out.push(...(j.files || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

const TYPE_NAMES = {
  'application/vnd.google-apps.document': 'Google Docs', 'application/vnd.google-apps.spreadsheet': 'Google Sheets', 'application/vnd.google-apps.presentation': 'Google Slides',
  'application/vnd.google-apps.form': 'Google Forms', 'application/vnd.google-apps.drawing': 'Google Dessins', 'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
};
const typeName = (mime) => TYPE_NAMES[mime] || (/^image\//.test(mime) ? 'Image' : /^video\//.test(mime) ? 'Vidéo' : /^audio\//.test(mime) ? 'Audio' : /^text\//.test(mime) ? 'Texte' : 'Fichier');

// what Cortex keeps of a file: never its content
const record = (f, { folder = '', shared }) => ({
  id: f.id, name: f.name || '(sans nom)', mime: f.mimeType || '', type: typeName(f.mimeType || ''), modified: f.modifiedTime || null, size: f.size ? Number(f.size) : null,
  link: f.webViewLink || '', owner: person(f.owners?.[0]), sharedBy: person(f.sharingUser), folder, shared,
});

// The files shared with the user, with what the shared folders hold; mine: also the user's own files.
// Names, dates, owners and links only: no file is opened.
async function syncDrive({ token, mine = false, onProgress = () => {}, signal }) {
  const files = new Map();
  const put = (f, ctx) => { if (f.mimeType !== FOLDER && f.mimeType !== SHORTCUT && !files.has(f.id) && files.size < MAX_FILES) files.set(f.id, record(f, ctx)); };
  const tick = () => onProgress({ done: files.size, total: 0 });
  // 1. what was shared with the user, then inside the shared folders
  const top = await listFiles(token, 'sharedWithMe = true and trashed = false', { signal });
  const queue = [];
  for (const f of top) { if (f.mimeType === FOLDER) queue.push({ id: f.id, folder: f.name, depth: 1 }); else put(f, { shared: true }); }
  tick();
  let walked = 0;
  const seen = new Set(queue.map((x) => x.id));
  while (queue.length && walked < MAX_FOLDERS && files.size < MAX_FILES) {
    const dir = queue.shift();
    walked++;
    for (const f of await listFiles(token, `'${dir.id}' in parents and trashed = false`, { max: MAX_FILES - files.size, signal })) {
      if (f.mimeType === FOLDER) { if (dir.depth < MAX_DEPTH && !seen.has(f.id)) { seen.add(f.id); queue.push({ id: f.id, folder: `${dir.folder}/${f.name}`, depth: dir.depth + 1 }); } } else put(f, { folder: dir.folder, shared: true });
    }
    tick();
  }
  const truncated = queue.length > 0 || files.size >= MAX_FILES;
  // 2. the user's own files, each with its folder
  if (mine && files.size < MAX_FILES) {
    const own = await listFiles(token, "'me' in owners and trashed = false", { max: MAX_FILES - files.size, signal });
    const dirs = new Map(own.filter((f) => f.mimeType === FOLDER).map((f) => [f.id, f]));
    const folderOf = (f) => { const parts = []; let p = dirs.get(f.parents?.[0]); for (let i = 0; p && i < 20; i++) { parts.unshift(p.name); p = dirs.get(p.parents?.[0]); } return parts.join('/'); };
    for (const f of own) put(f, { folder: folderOf(f), shared: false });
    tick();
  }
  return { files: [...files.values()], truncated };
}

// words typed by the user -> a Drive query on names and contents (Google searches inside the files itself)
// "une phrase exacte" stays one term; « le », « de », « mon »… say nothing about a file and are left out
function searchTerms(words) {
  const all = [];
  for (const m of String(words || '').matchAll(/"([^"]*)"?|(\S+)/g)) {
    const phrase = m[1] !== undefined;
    const t = String(phrase ? m[1] : m[2]).replace(/^(?:[ldjmtsnc]|qu)['’]/i, '').replace(/[\\'’"]/g, ' ').replace(/\s+/g, ' ').trim();
    if (t) all.push({ t, phrase: phrase && t.includes(' ') });
  }
  const useful = all.filter((x) => x.phrase || !isStop(x.t));
  return (useful.length ? useful : all).slice(0, 8);
}
// any: one of the words is enough (the second try, when too few files hold them all)
function searchQuery(words, { any = false } = {}) {
  const terms = searchTerms(words);
  if (!terms.length) throw new Error('Que faut-il chercher dans Google Drive ?');
  const each = terms.map((x) => `fullText contains '${x.phrase ? `"${x.t}"` : x.t}'`);
  return (any && each.length > 1 ? `(${each.join(' or ')})` : each.join(' and ')) + ` and trashed = false and mimeType != '${FOLDER}'`;
}
// Files holding every word first; when they do not fill the list, files holding only some of them follow, marked « partial ».
async function search(token, words, { limit = 20, signal } = {}) {
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const ask = async (q) => {
    const qs = form({ q, fields: `files(${FIELDS})`, pageSize: String(max), supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
    return (await api(token, '/files?' + qs, { signal })).files || []; // a full-text query cannot be sorted: Google ranks it
  };
  const out = (await ask(searchQuery(words))).map((f) => record(f, { shared: f.ownedByMe === false }));
  if (out.length < max && searchTerms(words).length > 1) {
    const seen = new Set(out.map((r) => r.id));
    let more = [];
    try { more = await ask(searchQuery(words, { any: true })); } catch (e) { if (e.code === RELOGIN || !out.length) throw e; }
    for (const f of more) {
      if (out.length >= max) break;
      if (!seen.has(f.id)) out.push({ ...record(f, { shared: f.ownedByMe === false }), partial: true });
    }
  }
  return out;
}

// ---------- the text of one file, when asked ----------
const EXPORTS = { 'application/vnd.google-apps.document': 'text/plain', 'application/vnd.google-apps.presentation': 'text/plain', 'application/vnd.google-apps.spreadsheet': 'text/csv' };
const EXT_OF = {
  'application/pdf': '.pdf', 'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods', 'application/vnd.oasis.opendocument.presentation': '.odp',
};
const NO_TEXT = "Ce type de fichier n'a pas de texte lisible par Cortex (image, vidéo, archive…) : ouvre-le dans Google Drive.";

const fileMeta = (token, id, { signal } = {}) => api(token, `/files/${encodeURIComponent(id)}?${form({ fields: FIELDS, supportsAllDrives: 'true' })}`, { signal });

// -> { text, note? }. tmpDir: where a PDF or an Office file stays for the time its text is extracted (never in the notes folder).
async function fileText(token, f, { tmpDir, signal } = {}) {
  const mime = f.mimeType || f.mime || '';
  const id = encodeURIComponent(f.id);
  if (EXPORTS[mime]) {
    const buf = await api(token, `/files/${id}/export?${form({ mimeType: EXPORTS[mime] })}`, { raw: true, signal });
    return { text: buf.toString('utf8').replace(/^﻿/, ''), note: mime.endsWith('spreadsheet') ? 'Tableur Google : seule la première feuille est lue.' : undefined };
  }
  if (/^application\/vnd\.google-apps\./.test(mime)) return { text: '', note: NO_TEXT };
  const ext = EXT_OF[mime] || (/\.(pdf|docx|xlsx|pptx|odt|ods|odp|csv)$/i.exec(f.name || '') || [''])[0].toLowerCase();
  const plain = /^text\//.test(mime) || mime === 'application/json' || /\.(md|txt|json|csv)$/i.test(f.name || '');
  if (!ext && !plain) return { text: '', note: NO_TEXT };
  if (Number(f.size) > MAX_READ) return { text: '', note: `Fichier trop gros pour être lu ici (${Math.round(Number(f.size) / 1048576)} Mo) : ouvre-le dans Google Drive.` };
  const buf = await api(token, `/files/${id}?${form({ alt: 'media', supportsAllDrives: 'true' })}`, { raw: true, signal });
  if (!ext || ext === '.csv') return { text: buf.toString('utf8').replace(/^﻿/, '') };
  return require('./docs').bufferText(buf, ext, { tmpDir });
}

// ---------- Google Calendar ----------
const CAL_OFF = "L'API Google Calendar n'est pas activée dans ton projet Google : ouvre la console Google Cloud → API et services → Bibliothèque → « Google Calendar API » → Activer, puis reconnecte le compte.";
const CAL_SCOPE = "Google n'a pas donné à Cortex le droit de lire et de modifier ton agenda : reconnecte le compte (bouton « Reconnecter ») et laisse cochées les cases de l'agenda sur la page Google.";

// body: sent as JSON. A write is never sent twice after a server error (it may have been done).
async function calApi(token, url, { method = 'GET', body, headers = {}, signal } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await netFetch(CALENDAR_API() + url, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined, signal: signal || AbortSignal.timeout(60000),
    });
    if (res.status === 204) return {};
    if (res.ok) return res.json().catch(() => ({}));
    const j = await res.json().catch(() => ({}));
    const reason = String(j.error?.errors?.[0]?.reason || j.error?.status || '');
    const text = reason + ' ' + (j.error?.message || '');
    if (res.status === 429 || (res.status === 403 && /rateLimit/i.test(reason)) || (res.status >= 500 && method === 'GET')) { // throttled: wait as asked
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    if (res.status === 401) throw Object.assign(new Error("Google refuse l'accès : reconnecte le compte (Réglages → Mails et agendas, bouton « Reconnecter »)."), { code: RELOGIN });
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(text)) throw new Error(CAL_OFF);
    if (res.status === 403 && /insufficient|SCOPE/i.test(text)) throw Object.assign(new Error(CAL_SCOPE), { code: RELOGIN });
    if (res.status === 403) throw new Error("Google refuse : cet agenda est en lecture seule pour toi (agenda partagé ou abonnement).");
    if (res.status === 412) throw require('./calendar').CHANGED();
    if (res.status === 404 || res.status === 410) throw new Error('Événement introuvable dans Google Agenda : il a peut-être déjà été supprimé.');
    throw new Error(`Google Agenda ${res.status} : ${j.error?.message || res.statusText}`);
  }
  throw Object.assign(new Error('Google Agenda surchargé, réessaie plus tard.'), { code: 'busy' });
}

// the user's calendars -> [{ id, name, primary, write }] (the primary one's id is their address)
async function calendars(token, { signal } = {}) {
  const out = [];
  let page = '';
  do {
    const j = await calApi(token, '/users/me/calendarList?' + form({ maxResults: '250', ...(page ? { pageToken: page } : {}) }), { signal });
    for (const c of j.items || []) {
      if (c.deleted || c.hidden) continue;
      out.push({ id: c.id, name: String(c.summaryOverride || c.summary || c.id).slice(0, 80), primary: Boolean(c.primary), write: c.accessRole === 'owner' || c.accessRole === 'writer', ...(c.accessRole === 'freeBusyReader' ? { busyOnly: true } : {}) });
    }
    page = j.nextPageToken || '';
  } while (page && out.length < 500);
  return out;
}

// what the notes of the app know of an event: { uid, start, end, allDay, summary, location, description, calendar, recurring }
// uid is « eventId@calendarId »: what it takes to change that event later (an event id never holds an @)
const calUid = (calendarId, eventId) => `${eventId}@${calendarId}`;
function splitUid(uid) {
  const s = String(uid || '');
  const i = s.indexOf('@');
  if (i < 1 || i === s.length - 1) throw new Error('Événement Google inconnu : relance la synchronisation de cet agenda, puis redemande.');
  return { eventId: s.slice(0, i), calendarId: s.slice(i + 1) };
}

// Every calendar of the user, inside the window. A recurring event comes as its occurrences (singleEvents).
// A calendar that cannot be read (removed meanwhile) is skipped. -> { events, calendars, user }
async function syncCalendar({ token, range, signal }) {
  const cals = await calendars(token, { signal });
  const events = [];
  for (const cal of cals) {
    let page = '';
    let n = 0;
    try {
      do {
        const qs = form({ singleEvents: 'true', orderBy: 'startTime', maxResults: '2500', timeMin: range.from.toISOString(), timeMax: range.to.toISOString(), ...(page ? { pageToken: page } : {}) });
        const j = await calApi(token, `/calendars/${encodeURIComponent(cal.id)}/events?${qs}`, { signal });
        for (const e of j.items || []) {
          if (e.status === 'cancelled' || !e.start) continue;
          const allDay = Boolean(e.start.date);
          // all-day: the date itself at local midnight (like an iCal VALUE=DATE); else the instant Google gives
          const at = (t) => (t ? new Date(allDay ? t.date + 'T00:00:00' : t.dateTime) : null);
          const s = at(e.start);
          if (!s || Number.isNaN(s.getTime())) continue;
          const end = at(e.end);
          events.push({
            uid: calUid(cal.id, e.id), start: s.toISOString(), end: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null, allDay,
            summary: e.summary || '', location: e.location || '', description: String(e.description || '').slice(0, 4000), calendar: cal.name, recurring: Boolean(e.recurringEventId),
          });
          n++;
        }
        page = j.nextPageToken || '';
      } while (page && n < 20000);
    } catch (e) {
      if (e.code === RELOGIN || cal.primary) throw e; // the sign-in itself, or the user's own calendar: said on the account
      cal.unread = true; // kept with the calendars: an iCal link of it is not hidden behind an empty connection
    }
  }
  return { events, calendars: cals, user: (cals.find((c) => c.primary) || {}).id || '' };
}

// ev / changes: { title, start, end, place, notes } as lib/actions.js gives them (ISO dates).
// was: the start or end the event has now; its time zone is kept, and a date alone (all-day) gives way to the time.
const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const calTime = (iso, was, allDay) => (allDay ? { date: localDay(iso) } : { dateTime: new Date(iso).toISOString(), ...(was && was.timeZone ? { timeZone: was.timeZone } : {}) });
const calFields = (ev, cur = {}) => ({
  ...(ev.title !== undefined ? { summary: ev.title } : {}),
  ...(ev.start ? { start: calTime(ev.start, cur.start, ev.allDay) } : {}),
  ...(ev.end ? { end: calTime(ev.end, cur.end, ev.allDay) } : {}),
  ...(ev.place !== undefined ? { location: ev.place } : {}),
  ...(ev.notes !== undefined ? { description: ev.notes } : {}),
});
async function createEvent({ token, calendarId = 'primary', ev }) {
  const r = await calApi(token, `/calendars/${encodeURIComponent(calendarId)}/events`, { method: 'POST', body: calFields(ev) });
  return { id: r.id };
}
// The event as Google has it now, with the changes, given back whole: the guests, the reminders and the rest stay as they are.
async function updateEvent({ token, uid, changes, expect = null }) {
  const { eventId, calendarId } = splitUid(uid);
  const url = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const cur = await calApi(token, url);
  if (cur.status === 'cancelled') throw new Error('Événement introuvable dans Google Agenda : il a peut-être déjà été supprimé.');
  if (expect && calPrint(cur) !== expect) throw require('./calendar').CHANGED();
  await calApi(token, url, { method: 'PUT', body: { ...cur, ...calFields(changes, cur) } });
}
// what the event holds, without what Google writes by itself (see icsPrint of lib/calendar.js)
const calPrint = (e) => {
  const { etag, updated, sequence, created, htmlLink, iCalUID, kind, status, creator, organizer, eventType, ...own } = e; // eslint-disable-line no-unused-vars
  return crypto.createHash('sha256').update(JSON.stringify(Object.keys(own).sort().map((k) => [k, own[k]]))).digest('hex');
};
const calUrl = (uid) => { const { eventId, calendarId } = splitUid(uid); return `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`; };
const calGet = async (token, uid) => {
  const e = await calApi(token, calUrl(uid));
  if (e.status === 'cancelled') throw new Error('Événement introuvable dans Google Agenda : il a peut-être déjà été supprimé.');
  return e;
};
/** An event as Google has it now (see calDavPeek of lib/calendar.js). */
async function peekEvent({ token, uid }) {
  const e = await calGet(token, uid);
  const allDay = Boolean(e.start?.date);
  const at = (t) => (t ? new Date(allDay ? t.date + 'T00:00:00' : t.dateTime).toISOString() : null);
  return { title: e.summary || '', start: at(e.start), end: at(e.end), allDay, place: e.location || '', guests: Boolean(e.attendees?.length), recurring: Boolean(e.recurringEventId || e.recurrence), print: calPrint(e), raw: e };
}
/** The event as it was (before: the raw of peekEvent), or gone (null); only while it is still as `print` says. */
async function restoreEvent({ token, uid, print, before }) {
  const cur = await calGet(token, uid);
  if (calPrint(cur) !== print) throw require('./calendar').CHANGED();
  const headers = cur.etag ? { 'If-Match': cur.etag } : {};
  if (before === null) return void await calApi(token, calUrl(uid), { method: 'DELETE', headers });
  const { etag, ...whole } = before; // eslint-disable-line no-unused-vars
  await calApi(token, calUrl(uid), { method: 'PUT', headers, body: { ...whole, ...(cur.sequence !== undefined ? { sequence: cur.sequence } : {}) } }); // Google refuses an older sequence
}
// Google keeps a deleted event 30 days in the bin of the calendar
async function deleteEvent({ token, uid }) {
  const { eventId, calendarId } = splitUid(uid);
  await calApi(token, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
}

module.exports = {
  parseClient, startLogin, webCallback, PAGE, refresh, me, listFiles, syncDrive, search, searchQuery, searchTerms, fileMeta, fileText, typeName, SCOPE, FOLDER, RELOGIN,
  SCOPE_CALENDAR, SCOPE_MAIL, SCOPE_EMAIL, scopeFor, email, calendars, syncCalendar, createEvent, updateEvent, deleteEvent, peekEvent, restoreEvent, splitUid,
};
