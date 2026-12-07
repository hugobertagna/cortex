const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Vault } = require(require('./env').args[0] + '/lib/vault');

const root = fs.mkdtempSync(path.join(require('./env').args[1], 'hv-'));
const v = new Vault(root).scan();
v.write('A', 'v1');
assert.strictEqual(v.history.list('A').length, 0, 'new note: nothing to keep');
v.write('A', 'v2');
assert.strictEqual(v.history.list('A').length, 1, 'first overwrite keeps v1');
assert.strictEqual(v.history.get('A', v.history.list('A')[0].ts), 'v1');
v.write('A', 'v3');
assert.strictEqual(v.history.list('A').length, 1, 'autosave within 10 min is grouped');
v.write('A', 'v3');
assert.strictEqual(v.history.list('A').length, 1, 'same content: no version');
v.write('A', 'v4', { force: true, reason: 'ai' });
const l = v.history.list('A');
assert.strictEqual(l.length, 2, 'forced write keeps v3');
assert.strictEqual(v.history.get('A', l[0].ts), 'v3');
assert.strictEqual(l[0].reason, 'ai');
// rename keeps history, link rewrite is versioned
v.write('B', 'see [[A]]');
v.rename('A', 'C');
assert.strictEqual(v.history.list('C').length, 2, 'history follows rename');
assert.strictEqual(v.history.list('A').length, 0);
assert.strictEqual(v.history.list('B')[0].reason, 'links');
assert.strictEqual(fs.readFileSync(path.join(root, 'B.md'), 'utf8'), 'see [[C]]');
// prune
for (let i = 0; i < 105; i++) v.write('D', 'x' + i, { force: true });
assert.strictEqual(v.history.list('D').length, 100, 'keeps 100 versions');
assert.strictEqual(v.history.get('D', v.history.list('D')[0].ts), 'x103');
// a cap in bytes per file too (the history is synced): the oldest go, the newest 3 always stay
const H = require(require('./env').args[0] + '/lib/history');
const cap = H.LIMITS.BYTES_PER_FILE;
H.LIMITS.BYTES_PER_FILE = 10000;
for (let i = 0; i < 12; i++) v.write('E', String(i).repeat(1000) + '\n', { force: true }); // 11 versions of ~1 KB to 2 KB
const sizes = v.history.list('E').map((x) => x.size);
assert.ok(sizes.reduce((a, b) => a + b, 0) <= 10000, 'within the cap: ' + sizes.join(','));
assert.ok(sizes.length >= 3 && sizes.length < 11, sizes.join(','));
assert.strictEqual(v.history.get('E', v.history.list('E')[0].ts), '10'.repeat(1000) + '\n', 'the newest kept');
for (let i = 0; i < 5; i++) v.write('F', String(i).repeat(20000), { force: true }); // each one over the cap alone
assert.strictEqual(v.history.list('F').length, 3, 'the last 3 always stay');
// Word / PDF versions too
const docx = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
H.LIMITS.BYTES_PER_FILE = docx.length * 4 + 100;
for (let i = 0; i < 8; i++) v.history.snapshotFile('G.docx', path.join(root, 'G.docx'), { bytes: Buffer.concat([docx, Buffer.from('#' + i)]), mtimeMs: Date.now() + i * 2000 });
const g = v.history.list('G.docx');
assert.strictEqual(g.length, 4, 'binary versions: within the cap (' + g.length + ')');
assert.ok(g[0].size === docx.length + 2);
H.LIMITS.BYTES_PER_FILE = cap;
// bad ts never escapes the folder
assert.strictEqual(v.history.get('C', '../../B'), null);
// the vault scan ignores _brain
assert.ok(![...new Vault(root).scan().notes.keys()].some((id) => id.startsWith('_brain')));
console.log('history tests OK');
