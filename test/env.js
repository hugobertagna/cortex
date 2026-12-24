// Shared by the test files: where the repo is, a temp folder, and the fake IMAP server.
// A test runs alone with `node test/test_search.js`, or all together with `npm test`.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

// Node 18 has no global Web Crypto (imapflow needs it); the app itself runs on Electron's Node 22
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;

const repo = path.resolve(__dirname, '..');
const scratch = process.env.CORTEX_TEST_TMP || fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-test-'));
fs.mkdirSync(scratch, { recursive: true });
// never touch the real ~/.cortex of the machine running the tests
if (!process.env.CORTEX_DATA_DIR) process.env.CORTEX_DATA_DIR = path.join(scratch, 'data');

// a server started by a test answers only with the secret of its launch (lib/local-auth.js): fetch() sends it to
// every 127.0.0.1 / localhost address whose port has its file in CORTEX_DATA_DIR, as mcp.js does (startServer also
// gives it: srv.token). A server.js spawned with another CORTEX_DATA_DIR: trustDataDir(that folder). rawFetch: without
// the secret, to check what is refused.
const localAuth = require(path.join(repo, 'lib', 'local-auth'));
const rawFetch = globalThis.fetch;
const dataDirs = new Set();
const trustDataDir = (dir) => dataDirs.add(dir);
const tokenFor = (u) => {
  const m = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)\//.exec(u);
  if (!m) return null;
  for (const dir of [process.env.CORTEX_DATA_DIR, ...dataDirs]) {
    try { return fs.readFileSync(path.join(dir, 'local-auth', m[1] + '.token'), 'utf8').trim(); } catch { /* not this one */ }
  }
  return null;
};
globalThis.fetch = localAuth.authFetch(rawFetch, tokenFor);
// a browser context of Playwright opening a test server: its cookie, as the application sets it (electron/main.js)
const browserTrust = (ctx, srv) => ctx.addCookies(['127.0.0.1', 'localhost'].map((host) => ({
  name: localAuth.cookieName(srv.port), value: srv.token, url: `http://${host}:${srv.port}`, httpOnly: true, sameSite: 'Strict',
})));

// the search-by-meaning model (~280 MB, downloaded once): shared with the app's own cache
const modelsDir = process.env.CORTEX_MODELS_DIR || path.join(os.homedir(), '.cortex', 'models');

// fake Gmail: hoodiecrow-imap, installed on first use in test/.deps (kept out of package.json: it
// is old and only needed here). Several suites may need it at the same moment (npm test -- --jobs=3): each installs it
// apart, and the first one ready gives its folder the name in one go. Never a half-installed one, nor two npm in one folder.
function installOnce(deps, install) {
  if (fs.existsSync(path.join(deps, 'node_modules'))) return;
  console.error('(installation du faux serveur IMAP pour les tests : test/.deps)');
  const mine = path.join(deps, 'en-cours-' + process.pid);
  fs.mkdirSync(mine, { recursive: true });
  try {
    install(mine);
    try { fs.renameSync(path.join(mine, 'node_modules'), path.join(deps, 'node_modules')); } catch (e) { if (!fs.existsSync(path.join(deps, 'node_modules'))) throw e; }
  } finally { fs.rmSync(mine, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
function hoodiecrow() {
  const deps = path.join(__dirname, '.deps');
  installOnce(deps, (cwd) => execSync('npm install --no-save --no-audit --no-fund --prefix . hoodiecrow-imap@3.3.1', { cwd, stdio: 'ignore' }));
  return require(path.join(deps, 'node_modules', 'hoodiecrow-imap'));
}

// the page's own scripts, in the order public/index.html loads them (read from it, never a list kept here):
// [{ src: '/app/core.js', file: 'public/app/core.js', text, module }]. prefix: only the addresses that start with it,
// '/app/' = the scripts of the page itself (public/app/, what public/app.js used to be). Not the /vendor/ ones.
// module: a <script type="module"> (run after the others, with its own scope). page: 'm.html' for the phone's page.
function pageScripts(prefix = '/', page = 'index.html') {
  const html = fs.readFileSync(path.join(repo, 'public', page), 'utf8');
  const list = [...html.matchAll(/<script\b([^>]*)\ssrc="(\/[^"]+\.m?js)"/g)].map((m) => ({ src: m[2], module: /\btype="module"/.test(m[1]) }))
    .filter(({ src }) => src.startsWith(prefix) && !src.startsWith('/vendor/'))
    .map(({ src, module }) => ({ src, file: 'public' + src, text: fs.readFileSync(path.join(repo, 'public', ...src.slice(1).split('/')), 'utf8').replace(/\r\n/g, '\n'), module }));
  if (!list.length) throw new Error(`aucun script ${prefix}… dans public/${page}`);
  return list;
}
// their text, one after the other in that order
const pageText = (prefix) => pageScripts(prefix).map((s) => s.text).join('\n');
// the phone's own scripts (public/m/, what public/m.js used to be), the same way
const phoneText = () => pageScripts('/m/', 'm.html').map((s) => s.text).join('\n');

// the styles a page loads from public/css/, one after the other in its order: the text that public/style.css used to be
// (page: 'm.html' for the phone's)
function cssText(page = 'index.html') {
  const html = fs.readFileSync(path.join(repo, 'public', page), 'utf8');
  const files = [...html.matchAll(/<link rel="stylesheet" href="\/(css\/[\w-]+\.css)">/g)].map((m) => m[1]);
  if (!files.length) throw new Error(`aucune feuille /css/… dans public/${page}`);
  return files.map((f) => fs.readFileSync(path.join(repo, 'public', ...f.split('/')), 'utf8').replace(/\r\n/g, '\n')).join('\n');
}

// the server's code: server.js, then its route modules in the order lib/routes/index.js asks them (read from it):
// [{ file: 'lib/routes/notes.js', text }]
function serverScripts() {
  const read = (rel) => fs.readFileSync(path.join(repo, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  const index = read('lib/routes/index.js');
  const mods = [...index.matchAll(/require\('\.\/([\w-]+)'\)/g)].map((m) => `lib/routes/${m[1]}.js`);
  if (!mods.length) throw new Error('aucune route dans lib/routes/index.js');
  return ['server.js', ...mods].map((file) => ({ file, text: read(file) }));
}
const serverText = () => serverScripts().map((s) => s.text).join('\n');

// a .cortex.json written by a test stands for folders this PC's user plugged in: confirmed in the data of this PC
// (lib/machine.js), as « Dossiers branchés » would. dataDir: the CORTEX_DATA_DIR of the server the test starts.
function trustMounts(vaultDir, dataDir = process.env.CORTEX_DATA_DIR) {
  const before = process.env.CORTEX_DATA_DIR;
  process.env.CORTEX_DATA_DIR = dataDir;
  try {
    const machine = require(path.join(repo, 'lib', 'machine'));
    const cfg = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8'));
    const me = machine.thisMachine().id;
    const pairs = (cfg.mounts || []).map((m) => [m.name, !m.at ? m.path : m.at.machine === me ? m.at.path : null]).filter(([, p]) => p).map(([n, p]) => [n, path.resolve(p)]);
    machine.confirmMounts(vaultDir, pairs);
  } finally { process.env.CORTEX_DATA_DIR = before; }
}

module.exports = { args: [repo, scratch], repo, scratch, modelsDir, hoodiecrow, installOnce, pageScripts, pageText, phoneText, cssText, serverScripts, serverText, rawFetch, trustDataDir, tokenFor, browserTrust, trustMounts };
