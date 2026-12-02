// The profile: a summary (Moi) + detailed sheets (Moi/<theme>) the assistant reads when it needs them.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile, ficheId } = require(repo + '/lib/profile');

const root = fs.mkdtempSync(path.join(scratch, 'pf-'));
const v = new Vault(root).scan();
const p = new Profile(v);
p.create();

// sheet names always stay under Moi/
assert.strictEqual(ficheId('Santé'), 'Moi/Santé');
assert.strictEqual(ficheId('Moi/Loisirs'), 'Moi/Loisirs');
assert.strictEqual(ficheId('../Notes/x'), 'Moi/Notesx');
assert.strictEqual(ficheId('Moi/../../a'), 'Moi/a');
assert.strictEqual(ficheId('C:\\x'), 'Moi/Cx');
assert.strictEqual(ficheId('  '), null);
assert.strictEqual(ficheId('..'), null);
assert.strictEqual(ficheId(null), null);

// a fact into a sheet: free section, sheet created, source linked
const r = p.addFact('Ostéo', 'Ostéopathe à Nantes', { fiche: 'Santé', source: 'Mail/gmail/2026-01-02 RDV · 7' });
assert.deepStrictEqual(r, { added: true, section: 'Ostéo', target: 'Moi/Santé' });
const s = v.read('Moi/Santé').content;
assert.match(s, /^---\ntype: profil\ntags: \[profil\]\n---\n# Santé\n\nFiche détaillée de \[\[Moi\]\]\./);
assert.match(s, /## Ostéo\n- Ostéopathe à Nantes \(source : \[\[Mail\/gmail\/2026-01-02 RDV · 7\]\]\)/);
assert.strictEqual(p.addFact('Ostéo', 'ostéopathe à nantes', { fiche: 'Santé' }).added, false, 'duplicate in the sheet');
assert.strictEqual(p.addFact('Ostéo', 'Ostéopathe à Nantes').added, true, 'the summary is another note');
assert.strictEqual(p.addFact('Compétences', 'Go').target, 'Moi', 'no sheet: the summary, as before');
assert.throws(() => p.addFact('X', 'fait', { fiche: '  ' }), /fiche/i);

// the list of sheets, and what the assistant reads
p.addFact('Club', 'Basket au club du quartier', { fiche: 'Loisirs' });
assert.deepStrictEqual(p.fiches().map((f) => f.id), ['Moi/Loisirs', 'Moi/Santé']);
assert.strictEqual(p.fiches()[0].first, 'Fiche détaillée de [[Moi]].');
const t = p.promptText();
assert.match(t, /## Fiches détaillées \(lis-les avec read_note si besoin\)\n- \[\[Moi\/Loisirs\]\] : [^\n]*\n- \[\[Moi\/Santé\]\]/);

// proposals keep their sheet
p.suggest({ section: 'Repas', fact: 'Cuisine à l\'air fryer', fiche: 'Alimentation' });
const sg = p.suggestions.find((x) => /air fryer/.test(x.fact));
assert.strictEqual(sg.fiche, 'Moi/Alimentation');
p.accept(sg.id);
assert.match(v.read('Moi/Alimentation').content, /## Repas\n- Cuisine à l'air fryer/);

// sure facts written directly, with a journal; each one can be undone
const w = p.writeFact({ fiche: 'Logement', section: 'Adresse', fact: 'Studio à Rennes\n## Piège', source: 'Mail/x/1', origin: 'deduction' });
assert.strictEqual(w.added, true);
assert.ok(w.journalId);
const lg = v.read('Moi/Logement').content;
assert.ok(!/^## Piège/m.test(lg), 'a fact can never open a section');
assert.match(lg, /- Studio à Rennes ## Piège \(source : \[\[Mail\/x\/1\]\]\)/);
assert.strictEqual(p.journal[0].origin, 'deduction');
assert.strictEqual(p.journal[0].target, 'Moi/Logement');
assert.strictEqual(p.journal[0].source, 'Mail/x/1');
assert.strictEqual(p.writeFact({ fiche: 'Logement', section: 'Adresse', fact: 'Studio à Rennes ## Piège', origin: 'deduction' }).added, false, 'already there: nothing written');
assert.strictEqual(p.journal.length, 1);
const w2 = p.writeFact({ section: 'Projets en cours', fact: 'Assistant vocal sur iPhone', origin: 'entretien' });
assert.strictEqual(p.journal[0].id, w2.journalId, 'newest first');
assert.strictEqual(p.journal[0].target, 'Moi');
// the journal survives a restart (another Profile on the same vault)
assert.strictEqual(new Profile(v).journal.length, 2);
assert.deepStrictEqual(p.undo(w.journalId), { removed: true });
assert.ok(!/Studio à Rennes/.test(v.read('Moi/Logement').content));
assert.deepStrictEqual(p.journal.map((j) => j.id), [w2.journalId]);
assert.ok(v.history.list('Moi/Logement').length >= 2, 'undo is itself undoable');
assert.deepStrictEqual(p.undo('nope'), { removed: false });

console.log('profile fiches: OK');
