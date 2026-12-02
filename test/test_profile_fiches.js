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

console.log('profile fiches: OK');
