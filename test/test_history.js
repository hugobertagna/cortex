const fs = require('fs');
const path = require('path');
const os = require('os');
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
// bad ts never escapes the folder
assert.strictEqual(v.history.get('C', '../../B'), null);
// the vault scan ignores _brain
assert.ok(![...new Vault(root).scan().notes.keys()].some((id) => id.startsWith('_brain')));
console.log('history tests OK');
