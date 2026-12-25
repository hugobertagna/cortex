// The installed application starts some programs apart, from the files put beside its archive (app.asar.unpacked): mcp.js,
// the assistant's tools, and the threads that read PDFs, recognize text and search by meaning. What such a program loads must
// be beside the archive too: a file left inside is « Cannot find module », and the program stops as it starts. Everything
// they load is followed to the end, packages included, and compared with build.asarUnpack of package.json.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createRequire, builtinModules } = require('module');
const [repo, scratch] = require('./env').args;

const rel = (f) => path.relative(repo, f).replace(/\\/g, '/');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const build = JSON.parse(read('package.json')).build;

// the patterns used there: a file, folder/** (everything below), folder/*.js (that folder only)
const escaped = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const matcher = (patterns) => {
  const all = patterns.map((p) => {
    assert(!/[{}!?[\]]/.test(p) && !/\*\*(?!$)/.test(p), `asarUnpack « ${p} » : un motif que cet essai ne sait pas lire`);
    return new RegExp('^' + p.split('**').map((s) => s.split('*').map(escaped).join('[^/]*')).join('.*') + '$');
  });
  return (f) => all.some((re) => re.test(f));
};

// read as it is, comments included: taking them out by hand once hid a real require (« mail/*.jsonl » opens a comment)
const code = (f) => fs.readFileSync(f, 'utf8');
const LOAD = /(?:\brequire(?:\.resolve)?\(\s*|\bimport\(\s*|\b(?:import|export)\b[^'"`;()]*?\bfrom\s*|\bimport\s*)(['"])([^'"\n]+)\1/g;

// every file reached from entry → who loads it first; `lost`: what one of our own files asks for and which does not exist
function loads(entry) {
  const from = new Map([[path.join(repo, entry), null]]);
  const lost = [];
  for (const f of from.keys()) {
    if (!/\.[cm]?js$/.test(f)) continue;
    const near = createRequire(f);
    for (const [, , id] of code(f).matchAll(LOAD)) {
      if (id.startsWith('node:') || builtinModules.includes(id)) continue;
      if (NEVER.some((n) => n.by === rel(f) && n.id === id)) continue;
      let to;
      try { to = near.resolve(id); } catch { // in a package: an optional dependency, not installed
        if (!rel(f).startsWith('node_modules/')) lost.push(`${id} (${rel(f)})`);
        continue;
      }
      if (path.isAbsolute(to) && !from.has(to)) from.set(to, f);
    }
  }
  return { from, lost };
}
const chain = (from, f) => { const out = []; for (let x = f; x; x = from.get(x)) out.unshift(rel(x)); return out.join(' → '); };
// reachable in the code, never loaded by these programs: said one by one, with why
const NEVER = [
  { by: 'lib/mail.js', id: 'imapflow' }, // the default of what reads a mailbox, called by lib/accounts.js only (not theirs: checked below)
  { by: 'node_modules/sharp/dist/sharp.cjs', id: '@img/sharp-wasm32/sharp.node' }, // sharp's last resort, when its Windows build is not there
];
const APART = ['mcp.js', 'lib/pdf-worker.js', 'lib/ocr-worker.js', 'lib/ocr-tess-worker.js', 'lib/semantic-worker.js'];

// ---------- no other program is started apart without being in the list ----------
const own = ['server.js', 'mcp.js', ...['lib', 'lib/routes', 'electron'].flatMap((d) => fs.readdirSync(path.join(repo, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`))];
assert.deepStrictEqual(own.filter((f) => /\bnew Worker\(/.test(code(path.join(repo, f)))).sort(), ['lib/ocr.js', 'lib/pdf.js', 'lib/semantic.js'],
  'un nouveau fil : son fichier va dans APART, son lanceur ici');
assert.deepStrictEqual(own.filter((f) => /-worker\.js$/.test(f)).sort(), APART.filter((f) => f !== 'mcp.js').sort(), 'chaque fil est dans APART');
assert.deepStrictEqual(own.filter((f) => /'app\.asar\.unpacked/.test(code(path.join(repo, f)))).sort(),
  ['electron/main.js', 'lib/ai-claude.js', 'lib/ocr-tess-worker.js', 'lib/ocr.js', 'lib/pdf.js', 'lib/semantic.js'], "qui se sert des fichiers sortis de l'archive : relire APART");

// ---------- the walk itself: a file left in the archive is seen, at any depth ----------
const beside = matcher(build.asarUnpack);
const without = (gone) => matcher(build.asarUnpack.filter((p) => p !== gone));
const inside = (entry, isBeside) => { const { from } = loads(entry); return [...from.keys()].filter((f) => !isBeside(rel(f))).map((f) => chain(from, f)); };
assert(matcher(['public/*.js'])('public/errors.js') && !matcher(['public/*.js'])('public/app/core.js') && !matcher(['lib/**'])('library/a.js'), 'lecture des motifs');
assert(inside('mcp.js', without('public/*.js')).some((c) => c.endsWith('→ public/errors.js')), 'le trou de la 1.11.0 serait vu');
assert(inside('lib/ocr-tess-worker.js', without('node_modules/bmp-js/**')).length, "celui d'une bibliothèque de bibliothèque aussi");

// ---------- everything each program loads is beside the archive ----------
for (const entry of APART) {
  const { from, lost } = loads(entry);
  assert.deepStrictEqual(lost, [], `${entry} : fichier introuvable`);
  assert(!from.has(path.join(repo, 'lib/accounts.js')), `${entry} lit maintenant les boîtes mail : revoir NEVER`);
  assert.deepStrictEqual(inside(entry, beside), [], `${entry} : ces fichiers restent dans l'archive, à ajouter à build.asarUnpack de package.json`);
}

// ---------- and mcp.js starts with nothing of ours but these files, away from the repository ----------
(async () => {
  const app = path.join(scratch, 'unpacked', 'app');
  const notes = path.join(scratch, 'unpacked', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  for (const f of loads('mcp.js').from.keys()) {
    const to = path.join(app, rel(f));
    if (rel(f).startsWith('node_modules/') || !beside(rel(f))) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f, to);
  }
  const p = spawn(process.execPath, [path.join(app, 'mcp.js'), '--vault', notes], { env: { ...process.env, CORTEX_DATA_DIR: path.join(scratch, 'unpacked', 'data'), CORTEX_API_URL: '' } });
  let out = ''; let err = '';
  p.stderr.on('data', (d) => { err += d; });
  const tools = new Promise((resolve, reject) => {
    p.on('error', reject);
    p.on('exit', (c) => reject(new Error(`mcp.js s'est arrêté (${c}) : ${err.slice(0, 600)}`)));
    p.stdout.on('data', (d) => {
      out += d;
      for (const line of out.split('\n').slice(0, -1)) { const m = JSON.parse(line); if (m.id === 2) resolve(m.result.tools.map((t) => t.name)); }
    });
  });
  for (const m of [{ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'essai', version: '1' } } }, { id: 2, method: 'tools/list' }]) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  try {
    const names = await tools;
    for (const n of ['search_notes', 'read_note', 'my_day', 'add_task', 'prepare_action']) assert(names.includes(n), `outil ${n}`);
  } finally { p.removeAllListeners('exit'); p.kill(); }
  console.log('unpacked : OK');
})().catch((e) => { console.error(e); process.exit(1); });
