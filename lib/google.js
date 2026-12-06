// Google Drive through the Drive API, read only: the files shared with the user and, when asked, their own.
// Sign-in: OAuth 2.0 for desktop apps. The user's browser opens Google's page; Google sends the answer to
// a listener Cortex opens on 127.0.0.1 for that sign-in only (loopback redirect + PKCE). Cortex never sees
// the password. The client (id and secret of a « Desktop app ») belongs to the user's own Google Cloud
// project (guide in the Accounts window). The refresh token and the client secret are kept encrypted by
// lib/accounts.js. Nothing is ever written to the Drive: the only scope asked is drive.readonly.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { isStop } = require('./search');

// overridable for tests only
const LOGIN = () => process.env.CORTEX_GOOGLE_LOGIN || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = () => process.env.CORTEX_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const API = () => process.env.CORTEX_GOOGLE_API || 'https://www.googleapis.com/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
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
  if (j && j.web && !j.installed) throw new Error('Cet identifiant est de type « Application Web » : crée-le avec le type « Application de bureau ».');
  const c = (j && (j.installed || j)) || {};
  const clientId = String(c.client_id || c.clientId || '').trim();
  const clientSecret = String(c.client_secret || c.clientSecret || '').trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) || !clientSecret) throw new Error("Ce fichier ne contient pas d'identifiant Google (client_id et client_secret) : télécharge-le depuis la page « Clients » de ton projet.");
  return { clientId, clientSecret };
}

const RELOGIN = 'relogin'; // err.code when only a new sign-in on Google's page repairs it
const explain = (j) => {
  const e = String(j.error || '');
  const d = String(j.error_description || '');
  if (e === 'invalid_grant') return 'Connexion Google expirée ou révoquée : reconnecte le compte (fenêtre Comptes, bouton « Reconnecter »).';
  if (e === 'invalid_client' || e === 'unauthorized_client') return "Google refuse cet identifiant d'application : vérifie le fichier téléchargé depuis ton projet.";
  if (e === 'access_denied') return 'Connexion refusée sur la page Google.';
  return (d || e || 'Erreur Google').slice(0, 240);
};

async function postToken(body) {
  const res = await fetch(TOKEN(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(explain(j)), j.error === 'invalid_grant' ? { code: RELOGIN } : {});
  return j;
}

const PAGE = (title, text) => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Cortex</title><body style="font:16px system-ui;background:#16181d;color:#e6e6e6;display:grid;place-items:center;height:100vh;margin:0"><div style="max-width:420px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${text}</p></div></body></html>`;

// ---------- sign-in ----------
// -> { url, expiresAt, done: Promise<{ access_token, refresh_token, expires_in }> }
// The listener lives until Google answered, the user gave up (signal) or ten minutes went by.
function startLogin(client, { signal } = {}) {
  const { clientId, clientSecret } = client;
  const state = b64url(crypto.randomBytes(18));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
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
      const url = `${LOGIN()}?${form({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })}`;
      resolve({ url, expiresAt: Date.now() + LOGIN_MS, done });
    });
  });
}

// Google keeps the same refresh token: only a new access token comes back
const refresh = (client, refreshToken) => postToken({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.clientId, client_secret: client.clientSecret });

// ---------- Drive API ----------
// raw: the body as a Buffer (a file, an export) instead of JSON
async function api(token, url, { signal, raw = false } = {}) {
  const full = url.startsWith('http') ? url : API() + url;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(full, { headers: { Authorization: `Bearer ${token}`, Accept: raw ? '*/*' : 'application/json' }, signal: signal || AbortSignal.timeout(raw ? 120000 : 60000) });
    if (res.ok) return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
    const j = await res.json().catch(() => ({}));
    const reason = String(j.error?.errors?.[0]?.reason || j.error?.status || '');
    if (res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit/i.test(reason))) { // throttled: wait as asked
      await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000, 60000), signal);
      continue;
    }
    if (res.status === 401) throw Object.assign(new Error("Google refuse l'accès : reconnecte le compte (fenêtre Comptes, bouton « Reconnecter »)."), { code: RELOGIN });
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + ' ' + (j.error?.message || ''))) throw new Error("L'API Google Drive n'est pas activée dans ton projet Google (console Google Cloud → API et services).");
    if (res.status === 403 && /exportSizeLimitExceeded/i.test(reason)) throw new Error('Ce document est trop gros pour être lu par Google Drive (plus de 10 Mo de texte).');
    if (res.status === 403) throw new Error("Google ne donne pas accès à ce fichier (son propriétaire interdit peut-être le téléchargement).");
    if (res.status === 404) throw new Error('Fichier introuvable dans Google Drive.');
    throw new Error(`Google Drive ${res.status} : ${j.error?.message || res.statusText}`);
  }
  throw new Error('Google Drive surchargé, réessaie plus tard.');
}

const person = (p) => (p ? (p.displayName && p.emailAddress ? `${p.displayName} <${p.emailAddress}>` : p.emailAddress || p.displayName || '') : '');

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
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, crypto.randomBytes(8).toString('hex') + ext);
  try {
    fs.writeFileSync(tmp, buf);
    if (ext === '.pdf') {
      const { pages = [], error } = await require('./pdf').extractPages(tmp);
      if (error) throw new Error(error);
      const text = pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join('\n\n');
      return { text, note: pages.join('').trim() ? undefined : 'PDF scanné (images seulement) : pas de texte lisible.' };
    }
    const { text = '', error } = require('./docs').extractDoc(tmp);
    if (error) throw new Error(error);
    return { text };
  } finally { try { fs.unlinkSync(tmp); } catch { /* gone */ } }
}

module.exports = { parseClient, startLogin, refresh, me, listFiles, syncDrive, search, searchQuery, searchTerms, fileMeta, fileText, typeName, SCOPE, FOLDER, RELOGIN };
