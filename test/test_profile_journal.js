// The profile journal on several PCs: each PC writes only its own file (no OneDrive conflict copies),
// every PC sees and can undo every entry.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');

const root = fs.mkdtempSync(path.join(scratch, 'pj-'));
// an older Cortex wrote one shared file: still read
fs.mkdirSync(path.join(root, '_brain'), { recursive: true });
fs.writeFileSync(path.join(root, '_brain', 'profile-journal.json'), JSON.stringify([{ id: 'old1', at: 1, target: 'Moi/Vieux', section: 'S', fact: 'Ancien fait', origin: 'entretien' }]));

const v = new Vault(root).scan();
const a = new Profile(v, { machineId: 'pcA' });
const b = new Profile(v, { machineId: 'pcB' });
a.create();
const wa = a.writeFact({ fiche: 'Maison', section: 'S', fact: 'Fait du PC A', origin: 'entretien' });
const wb = b.writeFact({ fiche: 'Maison', section: 'S', fact: 'Fait du PC B', origin: 'deduction' });

const dir = path.join(root, '_brain', 'profile-journal');
assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['pcA.json', 'pcB.json'], 'one file per PC');
const ids = (p) => p.journal.map((e) => e.id);
assert.deepStrictEqual(ids(a), [wb.journalId, wa.journalId, 'old1'], 'all PCs, newest first');
assert.deepStrictEqual(ids(b), ids(a));

// B undoes A's entry: the line goes, A's file is not touched
const before = fs.readFileSync(path.join(dir, 'pcA.json'), 'utf8');
assert.deepStrictEqual(b.undo(wa.journalId), { removed: true });
assert.ok(!/Fait du PC A/.test(v.read('Moi/Maison').content));
assert.strictEqual(fs.readFileSync(path.join(dir, 'pcA.json'), 'utf8'), before, "another PC's file is never rewritten");
assert.deepStrictEqual(ids(a), [wb.journalId, 'old1'], 'gone for every PC');

// the legacy entry can be undone too, without rewriting the legacy file
const legacy = fs.readFileSync(path.join(root, '_brain', 'profile-journal.json'), 'utf8');
a.undo('old1');
assert.deepStrictEqual(ids(b), [wb.journalId]);
assert.strictEqual(fs.readFileSync(path.join(root, '_brain', 'profile-journal.json'), 'utf8'), legacy);

// a damaged file from another PC does not break the journal
fs.writeFileSync(path.join(dir, 'pcC.json'), '{pas du json');
assert.deepStrictEqual(ids(a), [wb.journalId]);

console.log('profile journal: OK');
