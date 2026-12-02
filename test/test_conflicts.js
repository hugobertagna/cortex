// OneDrive conflict copies: found, kept, merged; nothing lost.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'cf-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const root = path.join(base, 'vault');
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
w(path.join(root, 'Projets', 'Robot.md'), '# Robot\nMoteur\nA ajouté sur le portable');
w(path.join(root, 'Projets', 'Robot-PC-FIXE.md'), '# Robot\nMoteur\nB ajouté sur le fixe');
w(path.join(root, 'Courses.md'), '# Courses\nlait');
w(path.join(root, 'Courses-DESKTOP-AB12CD3-2.md'), '# Courses\nlait\npain'); // a PC that never ran Cortex
w(path.join(root, 'Projet-API.md'), '# pas un conflit'); w(path.join(root, 'Projet.md'), '# Projet');
w(path.join(root, 'Journal-PC-FIXE.md'), '# seul : pas un conflit');
const { Vault } = require(repo + '/lib/vault');
const { findConflicts, resolveConflict, mergeDraft } = require(repo + '/lib/conflicts');
const v = new Vault(root).scan();

let list = findConflicts(v, ['PC-FIXE']);
assert.deepStrictEqual(list.map((c) => [c.id, c.original, c.machine]), [
  ['Courses-DESKTOP-AB12CD3-2', 'Courses', 'DESKTOP-AB12CD3'],
  ['Projets/Robot-PC-FIXE', 'Projets/Robot', 'PC-FIXE'],
]);
// merge draft: A, then what only B has
assert.strictEqual(mergeDraft('# Robot\nMoteur\nA', '# Robot\nMoteur\nB'), '# Robot\nMoteur\nA\n\nB\n');
// keep the copy: the original's old text goes to history, the copy to .trash
resolveConflict(v, list, { id: 'Courses-DESKTOP-AB12CD3-2', keep: 'copy' });
assert.strictEqual(fs.readFileSync(path.join(root, 'Courses.md'), 'utf8'), '# Courses\nlait\npain');
assert.ok(!fs.existsSync(path.join(root, 'Courses-DESKTOP-AB12CD3-2.md')));
assert.ok(fs.readdirSync(path.join(root, '.trash')).some((f) => f.includes('_Courses-DESKTOP')), 'copy in the trash');
assert.ok(v.history.list('Courses').length >= 1, 'old text of the original in its history');
// merge
list = findConflicts(v, ['PC-FIXE']);
resolveConflict(v, list, { id: 'Projets/Robot-PC-FIXE', keep: 'merged', content: '# Robot\nMoteur\nA\nB' });
assert.strictEqual(fs.readFileSync(path.join(root, 'Projets', 'Robot.md'), 'utf8'), '# Robot\nMoteur\nA\nB');
assert.strictEqual(findConflicts(v, ['PC-FIXE']).length, 0);
const hist = v.history.list('Projets/Robot');
assert.ok(hist.length >= 1, 'the replaced version is in the history');
assert.throws(() => resolveConflict(v, [], { id: 'x', keep: 'copy' }), /introuvable/);
console.log('conflicts OK');
