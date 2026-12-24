// Nested sources (C:\ and the OneDrive inside it, like VS Code roots): each file in the deepest one, no duplicates.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'nest-'));
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const disk = path.join(base, 'C');
const od = path.join(disk, 'Users', 'alex', 'OneDrive');
const vaultDir = path.join(od, 'Documents', 'Cortex Vault');
w(path.join(vaultDir, 'Accueil.md'), '# Accueil');
w(path.join(disk, 'xampp', 'notes.md'), '# xampp');
w(path.join(disk, 'Users', 'alex', 'GNS3', 'lab.md'), '# lab');
w(path.join(od, 'Cours', 'Réseau.md'), '# Réseau');
w(path.join(od, 'Documents', 'CV.md'), '# CV');
let port; // given by the system, read in its first line: a fixed one may belong to another test run
require('./env').trustDataDir(path.join(base, 'data')); // its secret (lib/local-auth.js), sent by fetch()
const env = { ...process.env, CORTEX_DATA_DIR: path.join(base, 'data'), CORTEX_CLOUD_ROOTS: JSON.stringify({ onedrive: od }) };
const proc = spawn(process.execPath, [path.join(repo, 'server.js'), '--vault', vaultDir, '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
proc.stdout.on('data', (d) => { out += d; });
proc.stderr.on('data', (d) => { out += d; });
const api = async (u, opt = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}${u}`, { method: opt.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
};
(async () => {
  for (let i = 0; ; i++) {
    port = out.match(/Cortex prêt → http:\/\/localhost:(\d+)/)?.[1];
    if (port) { try { await api('/api/info'); break; } catch { /* not yet */ } }
    assert.ok(i < 600, 'server did not start:\n' + out);
    await new Promise((r) => setTimeout(r, 100));
  }
  await api('/api/mounts', { method: 'POST', body: { path: disk, label: 'Windows-SSD (C:)' } });
  // the OneDrive inside C: can be plugged too (before: "déjà inclus")
  const r = await api('/api/mounts', { method: 'POST', body: { path: od, label: 'OneDrive personnel' } });
  assert.ok(r.notes >= 2, 'OneDrive notes: ' + r.notes);
  const { notes, spaces } = await api('/api/notes');
  const ids = notes.map((n) => n.id);
  const c = spaces.find((s) => s.label === 'Windows-SSD (C:)');
  const o = spaces.find((s) => s.label === 'OneDrive personnel');
  assert.ok(ids.includes(`${o.name}/Cours/Réseau`) && ids.includes(`${o.name}/Documents/CV`), ids.join(', '));
  assert.ok(ids.includes(`${c.name}/xampp/notes`) && ids.includes(`${c.name}/Users/alex/GNS3/lab`));
  assert.ok(!ids.some((id) => id.startsWith(c.name + '/Users/alex/OneDrive')), 'no OneDrive note twice under C:');
  assert.ok(ids.includes('Accueil') && !ids.some((id) => id.includes('Cortex Vault')), 'vault notes stay in "Mes notes"');
  assert.deepStrictEqual(o.inside, { name: c.name, rel: 'Users/alex/OneDrive' }, 'shortcut place in C:');
  assert.strictEqual(c.kind, 'disk'.replace('disk', /^[A-Za-z]:[\\/]?$/.test(disk) ? 'disk' : 'folder'));
  assert.strictEqual(o.kind, 'cloud');
  // unplugging OneDrive: its notes go back under C:
  await api('/api/mounts?name=' + encodeURIComponent(o.name), { method: 'DELETE' });
  const ids2 = (await api('/api/notes')).notes.map((n) => n.id);
  assert.ok(ids2.includes(`${c.name}/Users/alex/OneDrive/Cours/Réseau`));
  // the same folder twice: still refused
  await assert.rejects(api('/api/mounts', { method: 'POST', body: { path: disk } }), /déjà branché/);
  proc.kill();
  console.log('nested sources OK');
})().catch((e) => { proc.kill(); console.error(e); process.exit(1); });
