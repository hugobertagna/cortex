// The interview can correct the profile: replace or delete one line, journaled and undoable.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { Interviews } = require(repo + '/lib/interview');

const root = fs.mkdtempSync(path.join(scratch, 'pe-'));
const v = new Vault(root).scan();
const p = new Profile(v);
p.create();
p.addFact('Internet', 'Ma box internet est chez Sosh ou Orange (à vérifier)', { fiche: 'Maison' });
p.addFact('Internet', 'Mon opérateur mobile est un opérateur virtuel', { fiche: 'Maison', source: 'Mail/x/1' });
p.addFact('Banque', 'Ma banque est la Banque A', { fiche: 'Argent' });
p.addFact('Banque', 'Mon épargne est à la Banque A', { fiche: 'Argent' });
const read = (id) => v.read(id).content;

// replace one line: the old text found whatever the case, accents or the source suffix
const r = p.editFact({ fiche: 'maison', old: 'box internet est chez sosh ou orange', fact: 'Ma box internet est chez Sosh', origin: 'entretien' });
assert.strictEqual(r.status, 'remplacé');
assert.ok(r.journalId);
assert.match(read('Moi/Maison'), /- Ma box internet est chez Sosh\n/);
assert.ok(!/Sosh ou Orange/.test(read('Moi/Maison')));
assert.match(read('Moi/Maison'), /opérateur virtuel \(source : \[\[Mail\/x\/1\]\]\)/, 'other lines untouched');
assert.strictEqual(p.journal[0].kind, 'modifié');

// delete one line (no new text)
const d = p.editFact({ fiche: 'Maison', old: 'opérateur mobile', fact: '', origin: 'entretien' });
assert.strictEqual(d.status, 'supprimé');
assert.ok(!/opérateur virtuel/.test(read('Moi/Maison')));

// ambiguous or missing: nothing written, a clear message for the model
const amb = p.editFact({ fiche: 'Argent', old: 'Banque A', fact: 'x', origin: 'entretien' });
assert.strictEqual(amb.status, 'ambigu');
assert.strictEqual(amb.lines.length, 2);
assert.strictEqual(p.editFact({ fiche: 'Argent', old: 'introuvable', fact: 'x', origin: 'entretien' }).status, 'introuvable');
assert.strictEqual(p.editFact({ fiche: 'Argent', old: 'B', fact: 'x', origin: 'entretien' }).status, 'introuvable', 'too short to be sure');
assert.strictEqual(p.editFact({ fiche: 'Inconnue', old: 'Banque A', fact: 'x', origin: 'entretien' }).status, 'introuvable');
assert.match(read('Moi/Argent'), /Ma banque est la Banque A\n- Mon épargne est à la Banque A/);
// a heading can never be edited or created
assert.strictEqual(p.editFact({ fiche: 'Argent', old: '## Banque', fact: 'x', origin: 'entretien' }).status, 'introuvable');
p.editFact({ fiche: 'Argent', old: 'Ma banque est', fact: 'Ma banque\n## Piège', origin: 'entretien' });
assert.ok(!/^## Piège/m.test(read('Moi/Argent')));

// undo: a replacement comes back, a deletion comes back at its place
assert.deepStrictEqual(p.undo(d.journalId), { removed: true });
assert.match(read('Moi/Maison'), /- Ma box internet est chez Sosh\n- Mon opérateur mobile est un opérateur virtuel \(source/);
p.undo(r.journalId);
assert.match(read('Moi/Maison'), /Sosh ou Orange \(à vérifier\)/);
assert.ok(!/- Ma box internet est chez Sosh\n/.test(read('Moi/Maison')));

// only an interview may edit
const iv = new Interviews(p);
assert.strictEqual(iv.edit('c1', { fiche: 'Maison', old: 'Sosh ou Orange', fact: 'Sosh' }).status, 403);
iv.start('c1');
const okE = iv.edit('c1', { fiche: 'Maison', old: 'Sosh ou Orange', fact: 'Ma box est chez Sosh' });
assert.strictEqual(okE.status, 200);
assert.strictEqual(okE.body.status, 'remplacé');
assert.strictEqual(iv.edit('c1', { fiche: '  ', old: 'a', fact: 'b' }).status, 400);

// the Claude engine: edit_profile only in the interview
const { buildArgs } = require(repo + '/lib/ai-claude');
const arg = (args, flag) => args[args.indexOf(flag) + 1];
const vv = { root: scratch, mounts: [] };
assert.ok(arg(buildArgs({ vault: vv, chatId: 'c', mode: 'interview' }), '--allowedTools').split(',').includes('mcp__cortex__edit_profile'));
assert.ok(arg(buildArgs({ vault: vv, chatId: 'c' }), '--disallowedTools').split(',').includes('mcp__cortex__edit_profile'));
assert.match(arg(buildArgs({ vault: vv, chatId: 'c', mode: 'interview' }), '--system-prompt'), /edit_profile/);

console.log('profile edit: OK');

// undo of an added fact removes that exact line, never a longer one that starts the same way
{
  const root2 = fs.mkdtempSync(path.join(scratch, 'pe2-'));
  const v2 = new Vault(root2).scan();
  const p2 = new Profile(v2);
  p2.create();
  const w = p2.writeFact({ fiche: 'Animaux', section: 'Maison', fact: "J'ai un chat", origin: 'entretien' });
  p2.addFact('Maison', "J'ai un chat et un chien", { fiche: 'Animaux' });
  // the user deleted the short line by hand
  v2.write('Moi/Animaux', v2.read('Moi/Animaux').content.replace("- J'ai un chat\n", ''), { force: true });
  assert.deepStrictEqual(p2.undo(w.journalId), { removed: false });
  assert.match(v2.read('Moi/Animaux').content, /J'ai un chat et un chien/);
  console.log('profile undo exact: OK');
}
