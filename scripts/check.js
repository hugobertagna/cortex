#!/usr/bin/env node
// What CI checks on every pull request: every JS file parses, and the server starts on an empty vault
// and answers its main routes. Usage: npm run check
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const files = [];
// not Cortex's own code: dependencies, built bundles, the vendored ONLYOFFICE editor, and hidden folders
// (.git, .claude and its worktrees: other copies of the repo)
const SKIP = new Set(['node_modules', 'dist', 'vault', path.join('public', 'vendor-built'), path.join('editor', 'onlyoffice')]);
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.name.startsWith('.') || SKIP.has(e.name) || SKIP.has(path.relative(ROOT, full))) continue;
    if (e.isDirectory()) walk(full); else if (e.name.endsWith('.js')) files.push(full);
  }
};
walk(ROOT);
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
console.log(`syntaxe OK (${files.length} fichiers)`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-check-'));
const vault = path.join(tmp, 'vault');
fs.mkdirSync(vault);
fs.writeFileSync(path.join(vault, 'Accueil.md'), '# Accueil\n[[Projet]] #test');
fs.writeFileSync(path.join(vault, 'Projet.md'), '# Projet\nUne note de test.');
const port = 4700 + Math.floor(Math.random() * 200);
const env = { ...process.env, CORTEX_DATA_DIR: path.join(tmp, 'data'), CORTEX_MODELS_DIR: path.join(tmp, 'models') };
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--vault', vault, '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
srv.stdout.on('data', (d) => { log += d; });
srv.stderr.on('data', (d) => { log += d; });
// the secret of this launch (lib/local-auth.js), in the local data of the server started here
const secret = () => { try { return fs.readFileSync(path.join(env.CORTEX_DATA_DIR, 'local-auth', port + '.token'), 'utf8').trim(); } catch { return ''; } };
const get = async (u) => { const r = await fetch(`http://127.0.0.1:${port}${u}`, { headers: { 'X-Cortex-Token': secret() } }); if (!r.ok) throw new Error(`${u} → ${r.status}`); return r.json(); };

(async () => {
  let up = false;
  for (let i = 0; i < 300 && !up; i++) { try { await get('/api/info'); up = true; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  if (!up) throw new Error('le serveur ne démarre pas');
  // without the secret of this launch: refused (another account or program of this PC)
  if ((await fetch(`http://127.0.0.1:${port}/api/info`)).status !== 401) throw new Error('/api/info répond sans le secret local');
  let notes = [];
  for (let i = 0; i < 25; i++) { // the server answers before the first scan is over: give it 5 s
    ({ notes } = await get('/api/notes'));
    if (notes.some((n) => n.id === 'Projet')) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!notes.some((n) => n.id === 'Projet')) throw new Error('notes absentes');
  const hits = await get('/api/search?q=projet');
  if (!hits.some((h) => h.id === 'Projet')) throw new Error('recherche vide');
  await get('/api/graph');
  await get('/api/mounts');
  await get('/api/machines');
  await get('/api/conflicts');
  // the Word editor bundle is built by `npm run build:editor` (postinstall); without it the editor cannot open
  // and the drawing editor's (Excalidraw), with a font of its own (never fetched from the internet)
  for (const f of ['docx-editor.js', 'docx-editor.css', 'excalidraw/draw-editor.js', 'excalidraw/draw-editor.css']) {
    const r = await fetch(`http://127.0.0.1:${port}/vendor/${f}`);
    if (!r.ok) throw new Error(`/vendor/${f} → ${r.status} (npm run build:editor)`);
  }
  console.log('serveur OK (démarrage, secret local, notes, recherche, graphe, sources, éditeurs Word et schémas)');
})().then(() => 0, (e) => { console.error('ÉCHEC :', e.message, '\n' + log); return 1; }).then((code) => {
  // let the server process end before this one does (Windows aborts on a pipe still closing)
  process.exitCode = code;
  srv.stdout.destroy();
  srv.stderr.destroy();
  srv.kill();
});
