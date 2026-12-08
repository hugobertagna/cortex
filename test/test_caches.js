// Caches live on each PC, not in the synced vault; the AI index files do not depend on the PC.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'cache-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_CLOUD_ROOTS = JSON.stringify({ onedrive: path.join(base, 'od') });
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const root = path.join(base, 'vault');
w(path.join(root, 'A.md'), '# A\n[[B]] #idor');
w(path.join(root, 'B.md'), '# B');
w(path.join(root, '_brain', 'pdf', 'abc.json'), '{"old":1}');
w(path.join(root, '_brain', 'semantic', 'index.json'), '{"v":2}');
w(path.join(base, 'od', 'Cours', 'C.md'), '# C\n[[A]]');
w(path.join(base, 'disk', 'D.md'), '# D\n[[A]] [[B]]');
const { Vault } = require(repo + '/lib/vault');
const { dataDir } = require(repo + '/lib/items');
const { Semantic } = require(repo + '/lib/semantic');
const { generateHubs } = require(repo + '/lib/hubs');
const { thisMachine } = require(repo + '/lib/machine');

fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', at: { cloud: 'onedrive', rel: 'Cours' } }, { name: '@Disk', at: { machine: thisMachine().id, path: path.join(base, 'disk') } }] })); require('./env').trustMounts(root);
const v = new Vault(root).scan();
// old caches moved out of the vault
v._loadPdf; new (require(repo + '/lib/pdf').PdfCache)(root, 'pdf');
assert.ok(!fs.existsSync(path.join(root, '_brain', 'pdf')), 'pdf cache left the vault');
assert.strictEqual(fs.readFileSync(path.join(dataDir(root), 'pdf', 'abc.json'), 'utf8'), '{"old":1}', 'and kept on this PC');
const sem = new Semantic(v);
assert.ok(!fs.existsSync(path.join(root, '_brain', 'semantic', 'index.json')));
assert.strictEqual(fs.readFileSync(path.join(sem.indexDir, 'index.json'), 'utf8'), '{"v":2}');
// AI index: the cloud source is in it, this PC's disk is not; rewritten only when it changes
assert.ok(v.notes.has('@Disk/D') && v.notes.has('@Cours/C'));
v.exportBrain();
const g = JSON.parse(fs.readFileSync(path.join(root, '_brain', 'graph.json'), 'utf8'));
assert.ok(g.notes.some((n) => n.id === '@Cours/C') && !g.notes.some((n) => n.id.startsWith('@Disk')));
assert.ok(!g.edges.some((e) => String(e.source).startsWith('@Disk')));
assert.ok(!g.notes.find((n) => n.id === 'A').backlinks.some((b) => b.startsWith('@Disk')));
assert.strictEqual(g.vault, 'vault');
const mt = fs.statSync(path.join(root, '_brain', 'graph.json')).mtimeMs;
const before = fs.readFileSync(path.join(root, '_brain', 'INDEX.md'), 'utf8');
setTimeout(() => {
  v.exportBrain();
  assert.strictEqual(fs.statSync(path.join(root, '_brain', 'graph.json')).mtimeMs, mt, 'unchanged: not rewritten');
  // the same vault seen from a PC without the disk gives the same files
  const other = new Vault(root);
  other.mounts = other.mounts.filter((m) => m.name !== '@Disk');
  other.scan(); other.exportBrain();
  assert.strictEqual(fs.statSync(path.join(root, '_brain', 'graph.json')).mtimeMs, mt, 'other PC: same content');
  assert.strictEqual(fs.readFileSync(path.join(root, '_brain', 'INDEX.md'), 'utf8'), before);
  // hubs: only shared sources, described without a PC path
  generateHubs(v);
  assert.ok(fs.existsSync(path.join(root, 'Hubs', '@Cours.md')) && !fs.existsSync(path.join(root, 'Hubs', '@Disk.md')));
  const idx = fs.readFileSync(path.join(root, 'Hubs', 'Index.md'), 'utf8');
  assert.match(idx, /OneDrive personnel › Cours/); assert.ok(!idx.includes(base), 'no PC path in shared notes');
  console.log('caches + shared index OK');
}, 50);
