// Le côté PC des relais (voir lib/relay.js pour le serveur) : ce que l'appli Windows envoie au Cortex du serveur.
// Sans Electron : `call` (la requête vers le serveur, avec le jeton de relais du PC) et `run` (le script Outlook)
// sont donnés par l'appelant, donc tout se teste contre un serveur d'essai.
//  - la copie du OneDrive d'un organisme : la liste des fichiers (noms, tailles, dates : rien n'est lu), puis
//    seulement ceux que le serveur demande, par morceaux. Un fichier « en ligne uniquement » n'est jamais ouvert :
//    ses attributs sont regardés avant, et s'ils ne se lisent pas, rien n'est envoyé.
//  - les mails d'Outlook : les lots que lib/win/outlook-relay.ps1 a écrits, et les mails que Cortex a écrits, envoyés
//    un par un ; ceux qu'Outlook a pris sont notés dans sent.json, pour ne jamais partir deux fois.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');
const { winNameProblem } = require('./names');

const CHUNK = 8 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const MAX_FILES = 200000;
const MAX_LOT = 4 * 1024 * 1024; // le serveur refuse un lot de plus de 5 Mo
const ADDRESS = /^[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/;
const JOB = /^[0-9][0-9a-zA-Z-]{3,80}\.json$/;
// ce que OneDrive et Office posent à côté des fichiers : jamais copié
const SKIP = (name) => /^~\$/.test(name) || /\.tmp$/i.test(name) || /^desktop\.ini$/i.test(name) || name === '.849C9593-D756-4E56-8D6E-42412F2A707B';
const UNREACHABLE = 'serveur injoignable (réessayé au prochain passage)';
const short = (s, n = 200) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

/** Ce que ce PC peut relayer : les OneDrive d'un organisme (jamais le personnel ni un autre cloud), Outlook classique. */
function detect({ roots = require('./machine').cloudRoots(), outlookInstalled = false } = {}) {
  const onedrive = Object.entries(roots || {}).filter(([k]) => /^onedrive:.+/.test(k)).map(([k, p]) => ({ org: k.slice('onedrive:'.length), path: p }));
  return { onedrive, outlook: Boolean(outlookInstalled) };
}

/**
 * Les fichiers d'un dossier : { rel (avec /), size, mtime }. Rien n'est ouvert. Un lien ou une jonction n'est ni suivi
 * ni listé. Un dossier illisible arrête tout : une liste incomplète ferait supprimer sur le serveur ce qui manque.
 */
async function listFiles(root, { stat = fs.promises.lstat } = {}) {
  const out = [];
  const walk = async (dir, rel) => {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink() || SKIP(e.name) || winNameProblem(e.name)) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { await walk(path.join(dir, e.name), r); continue; }
      if (!e.isFile()) continue;
      let st;
      try { st = await stat(path.join(dir, e.name)); } catch (err) { if (err.code === 'ENOENT') continue; throw err; } // parti entre-temps
      if (st.isSymbolicLink() || !st.isFile()) continue;
      out.push({ rel: r, size: st.size, mtime: Math.floor(st.mtimeMs) });
      if (out.length > MAX_FILES) throw new Error(`plus de ${MAX_FILES} fichiers`);
    }
  };
  await walk(root, '');
  return out;
}

/**
 * Les fichiers « en ligne uniquement » de cette liste (attributs Windows) ; une erreur plutôt qu'un doute. Un fichier
 * dont les attributs ne se lisent pas en fait partie (jamais ouvert), et reste nommé dans `unreadable`.
 */
async function cloudOnlyOf(files) {
  const out = new Set(); out.unreadable = new Set();
  if (process.platform !== 'win32') return out;
  const { checkBatch } = require('./cloud');
  for (let i = 0; i < files.length; i += 2000) {
    const { flagged, streamed, unreadable } = await checkBatch(files.slice(i, i + 2000), { strict: true });
    for (const f of [...flagged, ...streamed, ...unreadable]) out.add(f);
    for (const f of unreadable) if (fs.existsSync(f)) out.unreadable.add(f); // parti entre-temps : rien à dire
  }
  return out;
}

const readPiece = (open, file, start, length) => new Promise((ok, ko) => {
  if (!length) return ok(Buffer.alloc(0));
  const parts = [];
  open(file, { start, end: start + length - 1 }).on('data', (d) => parts.push(d)).on('error', ko).on('end', () => ok(Buffer.concat(parts)));
});

const RECHECK = 200; const RECHECK_BYTES = 200 * 1024 * 1024;
/** Un passage de la copie d'un OneDrive. Ne lève jamais : { ok, detail, files, bytes, skipped }, aussi dit au serveur. */
async function oneDrivePass({ call, id, org, root, isCloudOnly = cloudOnlyOf, open = fs.createReadStream, stat = fs.promises.lstat, chunk = CHUNK }) {
  const res = { ok: true, detail: '', files: 0, bytes: 0, skipped: 0 };
  const stop = (detail) => { res.ok = false; res.detail = short(detail); };
  try {
    let files;
    try { files = await listFiles(root, { stat }); } catch (e) { stop(`dossier OneDrive illisible sur ce PC (${e.code || e.message})`); files = null; }
    // un dossier vide : OneDrive déconnecté ou pas encore rempli, jamais une raison de tout supprimer sur le serveur
    if (files && !files.length) { stop('le dossier OneDrive de ce PC est vide : rien de changé sur le serveur'); files = null; }
    if (files) {
      const big = new Set(files.filter((f) => f.size > MAX_FILE).map((f) => f.rel));
      res.skipped = big.size;
      const plan = await call('POST', '/api/relay/onedrive/plan', { json: { id, org, files } });
      if (plan.status !== 200) stop((plan.json && plan.json.error) || `le serveur a refusé la liste (${plan.status})`);
      else {
        const by = new Map(files.map((f) => [f.rel, f]));
        const need = plan.json.need.filter((rel) => by.has(rel) && !big.has(rel));
        const abs = (rel) => path.join(root, ...rel.split('/'));
        let online;
        try { online = need.length ? await isCloudOnly(need.map(abs)) : new Set(); } catch (e) { stop(`attributs des fichiers illisibles, rien n'a été lu (${short(e.message, 80)})`); online = null; }
        const here = online ? need.filter((rel) => !online.has(abs(rel))) : []; // « en ligne uniquement » : jamais ouvert
        let left = 0; let bytes = 0; let freed = new Set();
        for (let i = 0; i < here.length; i++) {
          const rel = here[i]; const f = by.get(rel); const file = abs(rel);
          // un premier envoi dure des heures : OneDrive a pu libérer le fichier depuis, on regarde de nouveau juste avant
          if (!left || bytes > RECHECK_BYTES) { left = RECHECK; bytes = 0; freed = await isCloudOnly(here.slice(i, i + RECHECK).map(abs)).catch(() => null); }
          if (!freed) { stop("attributs des fichiers illisibles, la suite n'a pas été lue"); break; }
          left--; bytes += f.size;
          if (freed.has(file)) continue;
          const sent = await sendFile({ call, open, id, org, f, file, chunk });
          if (sent === true) { res.files++; res.bytes += f.size; } else if (sent) stop(sent);
        }
        const blind = online && online.unreadable ? online.unreadable.size : 0;
        if (blind && res.ok) res.detail = `${blind} fichier${blind > 1 ? 's' : ''} aux attributs illisibles (chemin trop long ?), non copié${blind > 1 ? 's' : ''}`;
        if (plan.json.held) stop(`${plan.json.held} fichiers ont disparu de ce PC d'un coup : gardés sur le serveur, à confirmer dans Réglages → Mes PC`);
      }
    }
  } catch { stop(UNREACHABLE); } // une requête n'a pas abouti : tout est repris au passage suivant
  try { await call('POST', '/api/relay/onedrive/done', { json: { id, org, ...res } }); } catch { /* dit au passage suivant */ }
  return res;
}

// un fichier, par morceaux : true (envoyé), null (changé ou parti pendant l'envoi : au passage suivant), ou l'erreur à dire
async function sendFile({ call, open, id, org, f, file, chunk }) {
  let offset = 0; let lost = 0;
  for (;;) {
    let piece;
    try { piece = await readPiece(open, file, offset, Math.min(chunk, f.size - offset)); } catch (e) { return e.code === 'ENOENT' ? null : `lecture impossible : ${short(e.code || e.message, 60)} (${short(f.rel, 80)})`; }
    let r;
    try { r = await call('PUT', '/api/relay/onedrive/file', { query: { id, org, rel: f.rel, size: f.size, mtime: f.mtime, offset }, body: piece }); } catch (e) {
      if (++lost > 3) throw e; // la réponse s'est perdue : le même morceau, et le serveur dit où il en est
      continue;
    }
    if (r.status === 409 && r.json && Number.isInteger(r.json.received) && r.json.received !== offset && r.json.received <= f.size) { offset = r.json.received; continue; }
    if (r.status === 400 || r.status === 413) return null; // changé pendant l'envoi, ou refusé : repris au passage suivant
    if (r.status !== 200) return (r.json && r.json.error) || `le serveur a refusé un fichier (${r.status})`;
    if (r.json.done) return true;
    if (!(r.json.received > offset)) return 'envoi interrompu';
    offset = r.json.received;
  }
}

const UNSURE = "le PC n'a pas pu dire si le mail est parti : regarde les éléments envoyés d'Outlook";
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

/**
 * Un passage des mails d'Outlook : les nouveaux mails vers le serveur, puis les mails écrits par Cortex envoyés par
 * Outlook. `run(mode, only)` lance le script (Probe, Read, Send) → { code, out } ; code 3 = Outlook fermé.
 * Ne lève jamais : { ok, detail, read (lots envoyés), sent, addresses }.
 */
async function outlookPass({ call, id, run, dir, only = [] }) {
  const res = { ok: true, detail: '', read: 0, sent: 0, addresses: [] };
  const stop = (detail) => { res.ok = false; if (!res.detail) res.detail = short(detail); };
  const finish = async () => { try { await call('POST', '/api/relay/outlook/done', { json: { id, ok: res.ok, detail: res.detail } }); } catch { /* dit au passage suivant */ } return res; };
  const closed = () => { res.ok = true; res.detail = 'Outlook fermé'; return finish(); };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = await run('Probe', only);
    if (probe.code === 3) return closed();
    let seen = null;
    try { seen = JSON.parse(String(probe.out).trim().split(/\r?\n/).pop()); } catch { /* pas une réponse */ }
    if (probe.code !== 0 || !seen) { stop(`le script Outlook a échoué (${short(probe.out, 80) || 'code ' + probe.code})`); return finish(); }
    res.addresses = [].concat(seen.addresses || []).map((a) => String(a).toLowerCase()).filter((a) => ADDRESS.test(a));

    // 1. les nouveaux mails : lus par le script, envoyés lot par lot, effacés du PC une fois reçus
    const read = await run('Read', only);
    if (read.code === 3) return closed();
    if (read.code !== 0) stop(`lecture d'Outlook interrompue (${short(read.out, 80) || 'code ' + read.code})`);
    let unread = [];
    try { unread = [].concat(JSON.parse(String(read.out).trim().split(/\r?\n/).pop()).unread || []).map(String).filter((a) => ADDRESS.test(a)); } catch { /* un script qui ne dit rien */ }
    if (unread.length) stop(`Outlook n'ouvre pas la boîte ${unread.join(', ')} : ouvre-la dans Outlook, puis réessaie`);
    const out = path.join(dir, 'out');
    for (const address of fs.existsSync(out) ? fs.readdirSync(out) : []) {
      if (!ADDRESS.test(address)) continue;
      for (const name of fs.readdirSync(path.join(out, address)).filter((f) => /^[0-9A-Za-z][0-9A-Za-z._-]{0,90}\.jsonl$/.test(f)).sort()) {
        const file = path.join(out, address, name);
        let n = 0; let all = true;
        // le nom du lot sur le serveur porte ce PC : deux PC qui lisent la même boîte à la même milliseconde ne se cachent rien
        for (const lines of lots(fs.readFileSync(file, 'utf8'))) {
          const r = await call('POST', '/api/relay/mail', { json: { id, address: address.toLowerCase(), name: `${id}-${n ? name.replace(/\.jsonl$/, `-${n}.jsonl`) : name}`, lines } });
          n++;
          if (r.status !== 200) { all = false; stop((r.json && r.json.error) || `le serveur a refusé un lot de mails (${r.status})`); break; }
        }
        if (all) { fs.rmSync(file); res.read++; }
      }
    }

    // 2. ce que Cortex a écrit : un mail à la fois, noté envoyé dès qu'Outlook l'a pris
    const sentFile = path.join(dir, 'sent.json');
    const sent = [].concat(readJson(sentFile, [])).filter((x) => typeof x === 'string');
    const take = await call('POST', '/api/relay/outbox/take', { json: { id, addresses: res.addresses } });
    if (take.status !== 200) { stop((take.json && take.json.error) || `le serveur a refusé (${take.status})`); return finish(); }
    // noté d'un coup (jamais un fichier à moitié écrit) ; impossible à noter : la réponse du script reste, et suffit
    const note = () => { try { fs.writeFileSync(sentFile + '.tmp', JSON.stringify(sent.slice(-500))); replaceFile(sentFile + '.tmp', sentFile); return true; } catch { return false; } };
    // un passage interrompu : ce qu'Outlook a pris est noté ; un mail lancé sans réponse est un doute, jamais renvoyé seul
    const box = path.join(dir, 'outbox');
    const doubt = new Set(); let found = false;
    for (const f of fs.existsSync(box) ? fs.readdirSync(box) : []) {
      if (!JOB.test(f)) continue;
      const old = readJson(path.join(box, f.replace(/\.json$/, '.result.json')), null);
      if (old && old.ok === true) { if (!sent.includes(f)) { sent.push(f); found = true; } } else if (!old) doubt.add(f);
    }
    const clear = () => fs.rmSync(box, { recursive: true, force: true });
    let kept = found && !note(); // des envois que seules leurs réponses prouvent encore
    if (!kept && !doubt.size) clear();
    for (const m of take.json.mails || []) {
      if (!m || typeof m.name !== 'string' || !JOB.test(m.name)) continue;
      const confirm = async (ok, detail) => {
        const r = await call('POST', '/api/relay/outbox/done', { json: { id, name: m.name, ok, detail } });
        if (r.status !== 200) stop((r.json && r.json.error) || `le serveur a refusé (${r.status})`);
      };
      if (sent.includes(m.name)) { await confirm(true, ''); continue; } // déjà parti : seule la confirmation manquait
      if (doubt.has(m.name)) { stop(`un mail écrit par Cortex n'est peut-être pas parti : ${UNSURE}`); await confirm(false, UNSURE); continue; }
      if (kept) { stop('impossible de noter les mails envoyés sur ce PC : les suivants attendent'); break; }
      clear();
      fs.mkdirSync(box, { recursive: true });
      fs.writeFileSync(path.join(box, m.name), JSON.stringify(m.job));
      const r = await run('Send', only);
      const result = readJson(path.join(box, m.name.replace(/\.json$/, '.result.json')), null);
      if (result && result.ok === true) {
        sent.push(m.name);
        if (note()) clear(); else kept = true;
        res.sent++;
        await confirm(true, '');
      } else if (!result && r.code === 3) { clear(); return closed(); } // Outlook fermé entre-temps : le mail reste à ce PC
      else {
        // Outlook a refusé, ou le script s'est arrêté sans rien dire : jamais renvoyé seul, l'utilisateur décide
        const why = result ? short(result.detail) || 'Outlook a refusé le mail' : UNSURE;
        stop(`un mail écrit par Cortex n'est pas parti : ${why}`);
        await confirm(false, why);
        clear();
      }
    }
    if (!kept) clear();
  } catch (e) { res.ok = false; res.detail = /ENOENT|EACCES|EPERM|EBUSY/.test(String(e.code)) ? short(`fichiers d'Outlook illisibles sur ce PC (${e.code})`) : UNREACHABLE; }
  return finish();
}

// un fichier de lignes JSON en lots de 4 Mo au plus, jamais une ligne coupée
function* lots(text) {
  let lot = ''; let size = 0;
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    const n = Buffer.byteLength(line) + 1;
    if (size && size + n > MAX_LOT) { yield lot; lot = ''; size = 0; }
    lot += line + '\n'; size += n;
  }
  if (size) yield lot;
}

/**
 * Le lanceur du script Outlook : copié dans `dir` à chaque fois (dans l'appli installée il est dans une archive que
 * PowerShell ne lit pas), lancé par le chemin complet de PowerShell, fenêtre cachée.
 */
function outlookRunner({ dir, script = path.join(__dirname, 'win', 'outlook-relay.ps1'), execFile = require('child_process').execFile }) {
  return (mode, only = []) => new Promise((resolve) => {
    fs.mkdirSync(dir, { recursive: true });
    const copy = path.join(dir, 'outlook-relay.ps1');
    fs.writeFileSync(copy, fs.readFileSync(script));
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', copy, '-Mode', mode, '-Base', dir];
    const list = [].concat(only || []).filter((a) => ADDRESS.test(a));
    if (list.length) args.push('-Only', list.join(','));
    execFile(require('./win-tools').POWERSHELL, args, { windowsHide: true, timeout: 10 * 60e3, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || '') }));
  });
}

/**
 * La requête d'un PC vers le serveur : son jeton de relais, jamais un cookie ni une redirection suivie. https seulement.
 * `onRefused` : le serveur ne veut plus de ce jeton (401), l'appli coupe alors les copies.
 */
function makeCall({ base, token, fetch: send = fetch, onRefused = () => {}, timeout = 5 * 60e3 }) {
  if (!/^https:\/\//.test(String(base))) throw new Error('Le serveur des copies doit être en https');
  return async (method, p, { query, json, body } = {}) => {
    const r = await send(base + p + (query ? '?' + new URLSearchParams(query) : ''), {
      method, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeout), // sans réponse : au passage suivant
      headers: { Authorization: 'Bearer ' + token, 'X-Cortex': '1', ...(json ? { 'Content-Type': 'application/json' } : body ? { 'Content-Type': 'application/octet-stream' } : {}) },
      body: json ? JSON.stringify(json) : body,
    });
    if (r.status === 401) onRefused();
    let out = null;
    try { out = await r.json(); } catch { /* pas de JSON */ }
    return { status: r.status, json: out };
  };
}

module.exports = { makeCall, detect, listFiles, cloudOnlyOf, oneDrivePass, outlookPass, outlookRunner, lots, CHUNK, MAX_FILE };
