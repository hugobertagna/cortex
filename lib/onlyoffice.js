// The Excel / PowerPoint editor: ONLYOFFICE running entirely in the browser, as packaged by the project
// onlyoffice-web-comp (AGPL-3.0, a third party: not an official ONLYOFFICE build).
//
// It is big (several hundred MB) and written by others, so:
//   - it is not in the installer: the user asks for it once, and it is downloaded from one pinned commit;
//   - what lands on the disk is checked against a digest recorded here; anything else is thrown away;
//   - it is served on its OWN origin (another port of this PC) with a policy that forbids every network
//     access but its own files: it never sees Cortex's routes, the vault, the mails or the internet.
//     The Cortex page gives it the bytes of one file and takes them back (public/office-edit.js, editor/onlyoffice).
// Everything lives in the local data folder (~/.cortex/data/onlyoffice), never in the vault.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFileSoon } = require('./replace-file');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { extractZip } = require('./zip-extract');

const SOURCE = {
  name: 'onlyoffice-web-comp',
  repo: 'electroluxcode/onlyoffice-web-comp',
  commit: '99dbe255893b82fba46b82b337c571eb7d41f668',
  license: 'AGPL-3.0',
  version: '9.4.0-develop', // the folder of the editor inside the package, and in the URLs it asks for
  prefix: 'public/packages/onlyoffice/9.4.0-develop',
  downloadMb: 735, // what the archive weighs, about (GitHub does not announce its size)
  digest: 'sha256-ea303eb93a3322d9fcc1489ac925f5747f2b55b31767352540cb949299073f48', // of the files kept (treeDigest): set once from a verified install
  files: 5239, diskMb: 545,
};
SOURCE.url = `https://codeload.github.com/${SOURCE.repo}/zip/${SOURCE.commit}`;
SOURCE.page = `https://github.com/${SOURCE.repo}/tree/${SOURCE.commit}`;

// what Cortex does not need: the Word editor (Cortex has its own), the mobile and embedded variants, old browsers,
// the PDF and diagram engines, and the help in every language but French and English (430 MB for the spreadsheet alone)
function keep(rel) {
  if (/^web-apps\/apps\/documenteditor\//.test(rel)) return false;
  if (/^web-apps\/apps\/[^/]+\/(mobile|embed|forms)\//.test(rel)) return false;
  if (/^web-apps\/apps\/[^/]+\/main\/ie\//.test(rel)) return false;
  if (/^sdkjs\/(word|pdf|visio)\//.test(rel)) return false;
  const help = /^web-apps\/apps\/[^/]+\/main\/resources\/help\/([^/]+)\//.exec(rel);
  if (help && !['fr', 'en', 'images'].includes(help[1])) return false;
  if (/\.(map|md)$/i.test(rel)) return false;
  return true;
}

const dataDir = () => process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
const baseDir = () => path.join(dataDir(), 'onlyoffice');
// where the editor's files are; CORTEX_ONLYOFFICE_DIR: a folder that already holds them (development, tests)
const installDir = () => process.env.CORTEX_ONLYOFFICE_DIR || path.join(baseDir(), `${SOURCE.version}-${SOURCE.commit.slice(0, 10)}`);
const MARK = 'cortex-installed.json';

// asked for every file the editor loads: a yes is remembered until the files are removed
let installedAt = null;
function isInstalled() {
  const dir = installDir();
  if (installedAt === dir) return true;
  let ok = false;
  if (process.env.CORTEX_ONLYOFFICE_DIR) ok = fs.existsSync(path.join(dir, 'web-apps', 'apps', 'api', 'documents', 'api.js'));
  else { try { ok = JSON.parse(fs.readFileSync(path.join(dir, MARK), 'utf8')).digest === SOURCE.digest; } catch { ok = false; } }
  if (ok) installedAt = dir;
  return ok;
}

// one digest for a folder: the sha256 of "path\0sha256(file)\n" over its files, sorted by path
async function treeDigest(dir, { signal = null, onFile = null } = {}) {
  const files = [];
  const walk = async (d, rel) => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) await walk(path.join(d, e.name), r);
      else if (e.isFile() && r !== MARK) files.push(r);
      else if (!e.isFile()) throw new Error('Fichier inattendu : ' + r);
    }
  };
  await walk(dir, '');
  files.sort();
  const all = crypto.createHash('sha256');
  let n = 0;
  for (const r of files) {
    if (signal?.aborted) throw new Error('Annulé');
    const h = crypto.createHash('sha256');
    await new Promise((resolve, reject) => fs.createReadStream(path.join(dir, r)).on('data', (c) => h.update(c)).on('end', resolve).on('error', reject));
    all.update(r + '\0' + h.digest('hex') + '\n');
    if (onFile && ++n % 200 === 0) onFile(n, files.length);
  }
  return { digest: 'sha256-' + all.digest('hex'), files: files.length };
}

// GET to a file, following redirects to https hosts only; onBytes(received, total | 0)
function download(url, dest, { signal = null, onBytes = null, redirects = 4 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) return reject(new Error('Adresse de téléchargement refusée'));
    const req = (u.protocol === 'https:' ? https : http).get(u, { headers: { 'User-Agent': 'cortex-notes', Accept: 'application/zip' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return download(new URL(res.headers.location, u).href, dest, { signal, onBytes, redirects: redirects - 1 }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Téléchargement refusé (' + res.statusCode + ')')); }
      const total = Number(res.headers['content-length']) || 0;
      let got = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (c) => { got += c.length; if (onBytes) onBytes(got, total); });
      res.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => (total && got !== total ? reject(new Error('Téléchargement incomplet')) : resolve(got)));
      res.pipe(out);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('Le téléchargement ne répond plus')));
    if (signal) {
      if (signal.aborted) req.destroy(new Error('Annulé'));
      signal.addEventListener('abort', () => req.destroy(new Error('Annulé')), { once: true });
    }
  });
}

const rmrf = (p) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});

/**
 * Download, extract and check the editor. One at a time (install() while one runs returns the same promise).
 * onProgress({ step: 'download' | 'extract' | 'verify', done, total, percent }). Returns { files, digest }.
 * opts.url / opts.digest / opts.prefix: for the tests (a small archive from a local server).
 */
let running = null;
const state = { step: null, percent: 0, error: null };
function install(opts = {}) {
  if (running) return running.promise;
  const ctl = new AbortController();
  const job = { ctl, promise: null };
  running = job;
  job.promise = (async () => {
    const src = { ...SOURCE, ...opts.source };
    const dir = opts.dir || installDir();
    const tmp = dir + '.part';
    const zip = dir + '.zip.part';
    const report = (step, done, total) => {
      // the bar: the download is most of the wait
      const span = { download: [0, 70], extract: [70, 90], verify: [90, 100] }[step];
      const ratio = total ? Math.min(done / total, 1) : 0;
      Object.assign(state, { step, percent: Math.round(span[0] + (span[1] - span[0]) * ratio), error: null });
      opts.onProgress?.({ step, done, total, percent: state.percent });
    };
    try {
      await fs.promises.mkdir(path.dirname(dir), { recursive: true });
      await rmrf(tmp); await rmrf(zip);
      report('download', 0, 0);
      let last = 0;
      await download(src.url, zip, { signal: ctl.signal, onBytes: (got, total) => { const now = Date.now(); if (now - last > 400) { last = now; report('download', got, total || src.downloadMb * 1048576); } } });
      report('extract', 0, 1);
      // the archive of a commit holds one top folder ("<repo>-<commit>/"): found from its first entry
      const top = await topFolder(zip);
      const r = await extractZip(zip, tmp, { prefix: top + src.prefix, filter: opts.keep || keep, signal: ctl.signal, onProgress: (p) => report('extract', p.bytes, p.totalBytes) });
      if (!r.files) throw new Error("L'archive ne contient pas l'éditeur attendu");
      report('verify', 0, r.files);
      const seen = await treeDigest(tmp, { signal: ctl.signal, onFile: (n, total) => report('verify', n, total) });
      if (seen.digest !== src.digest) throw Object.assign(new Error("Les fichiers téléchargés ne sont pas ceux attendus : rien n'a été installé."), { digest: seen.digest, files: seen.files });
      installedAt = null;
      await rmrf(dir);
      await replaceFileSoon(tmp, dir);
      await fs.promises.writeFile(path.join(dir, MARK), JSON.stringify({ digest: seen.digest, files: seen.files, commit: src.commit, at: new Date().toISOString() }));
      Object.assign(state, { step: null, percent: 100, error: null });
      return seen;
    } catch (e) {
      await rmrf(tmp);
      Object.assign(state, { step: null, percent: 0, error: ctl.signal.aborted ? null : e.message });
      throw ctl.signal.aborted ? new Error('Annulé') : e;
    } finally {
      await rmrf(zip);
      if (running === job) running = null;
    }
  })();
  job.promise.catch(() => {}); // the caller of status() reads the error; no unhandled rejection
  return job.promise;
}
async function topFolder(zip) {
  const { listZip } = require('./zip-extract');
  const fh = await fs.promises.open(zip, 'r');
  try { const first = (await listZip(fh))[0]; const top = first ? first.name.split('/')[0] : ''; return top ? top + '/' : ''; } finally { await fh.close(); }
}
const cancel = () => { if (running) running.ctl.abort(); return Boolean(running); };
async function remove() {
  if (running) throw new Error("L'installation est en cours");
  if (process.env.CORTEX_ONLYOFFICE_DIR) throw new Error('Ce dossier est fourni de l\'extérieur : Cortex ne le supprime pas');
  installedAt = null;
  await rmrf(baseDir());
  return true;
}
const status = () => ({
  installed: isInstalled(), installing: Boolean(running), step: state.step, percent: running ? state.percent : 0, error: state.error,
  source: { name: SOURCE.name, page: SOURCE.page, license: SOURCE.license, version: SOURCE.version, downloadMb: SOURCE.downloadMb, diskMb: SOURCE.diskMb },
});

// ---------- the editor's own origin ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.bin': 'application/octet-stream', '.docx': 'application/octet-stream', '.xlsx': 'application/octet-stream', '.pptx': 'application/octet-stream',
};
// Nothing but its own files: no fetch, socket, image, script, font or frame from elsewhere, no form sent, no WebRTC.
// 'unsafe-eval' and blob: are what the editor and its WebAssembly converter need to run at all.
const policy = (ancestors) => [
  "default-src 'self' blob: data:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "font-src 'self' blob: data:", "media-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "worker-src 'self' blob:", "frame-src 'self' blob:", "child-src 'self' blob:",
  "form-action 'none'", "base-uri 'self'", "object-src 'none'", "webrtc 'block'",
  // the host page is framed by Cortex, and frames the editor itself ('self')
  `frame-ancestors 'self' ${ancestors.join(' ')}`.trim(),
].join('; ');

const HOST_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Éditeur</title>
<style>
  html, body { margin: 0; height: 100%; background: #0d0d0f; color: #b8b8c2; font: 13.5px Inter, system-ui, "Segoe UI", sans-serif; overflow: hidden; }
  .onlyoffice-container { position: absolute; inset: 0; }
  #oo, .onlyoffice-container iframe[name="frameEditor"] { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  iframe[data-onlyoffice-preload] { position: absolute; width: 0; height: 0; border: 0; visibility: hidden; }
  #status { position: absolute; inset: 0; display: grid; place-items: center; background: #0d0d0f; z-index: 2; }
  #status[hidden] { display: none; }
</style>
</head>
<body>
<div class="onlyoffice-container" data-onlyoffice-container-id="oo"><div id="oo"></div></div>
<div id="status" role="status">Préparation de l'éditeur…</div>
<script type="module" src="/oo-host.js"></script>
</body>
</html>`;
const LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#c9c3ff"/></svg>';

/**
 * Start the editor's server on 127.0.0.1 (a free port). allowedParents: the origins of the Cortex page, the only
 * ones allowed to frame it. built: the folder of oo-host.js and oo-x2t-worker.js. Returns { url, port, close, hits }.
 */
function startEditorServer({ allowedParents = [], built = path.join(__dirname, '..', 'public', 'vendor-built'), port = 0, log = null } = {}) {
  const csp = policy(allowedParents);
  const head = (type, extra = {}) => ({
    'Content-Type': type, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-DNS-Prefetch-Control': 'off', 'Cache-Control': 'no-cache', ...extra,
  });
  const misses = []; // files the editor asked for and that are not installed (kept short, for the tests and the logs)
  const server = http.createServer((req, res) => {
    const end = (code, body = '', type = 'text/plain; charset=utf-8', extra = {}) => { res.writeHead(code, head(type, extra)); res.end(req.method === 'HEAD' ? undefined : body); };
    // only this PC, by its address: a page elsewhere that points a name at 127.0.0.1 is refused
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${server.address().port}`) return end(403, 'Refusé');
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, 'GET seulement');
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return end(400, 'Adresse invalide'); }
    if (p === '/host.html') return end(200, HOST_HTML, MIME['.html']);
    if (p === '/oo-logo.svg') return end(200, LOGO_SVG, MIME['.svg']);
    let file = null;
    if (p === '/oo-host.js' || p === '/oo-x2t-worker.js') file = path.join(built, p.slice(1));
    else {
      const pre = `/packages/onlyoffice/${SOURCE.version}/`;
      if (p.startsWith(pre) && isInstalled()) {
        const root = path.resolve(installDir());
        const full = path.resolve(root, p.slice(pre.length));
        if (full.startsWith(root + path.sep) && path.basename(full) !== MARK) file = full;
      }
    }
    if (!file) return end(404, 'Introuvable');
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { if (misses.length < 200) misses.push(p); log?.('onlyoffice 404 ' + p); return end(404, 'Introuvable'); }
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      // always asked again (304 when unchanged): a copy kept by the browser would keep the policy it came with,
      // and that policy names the Cortex page allowed to frame this origin
      const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, head(type, { ETag: etag })); return res.end(); }
      res.writeHead(200, head(type, { 'Content-Length': st.size, ETag: etag }));
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const at = server.address().port;
      resolve({ server, port: at, url: `http://127.0.0.1:${at}`, misses, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }) });
    });
  });
}

// Where a frame of the Cortex window may be sent: this PC only (Cortex itself, the editor on its port), and what the
// browser shows by itself (about:, blob:, data:, its PDF viewer). Never the internet: nothing leaves in an address.
// The pages of Cortex say the same with frame-src (server.js); the desktop app checks it again (electron/main.js).
function localFrameUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (!/^(https?|wss?|ftp):$/.test(u.protocol)) return true;
  return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
}

module.exports = { SOURCE, keep, installDir, isInstalled, treeDigest, install, cancel, remove, status, startEditorServer, policy, download, localFrameUrl };
