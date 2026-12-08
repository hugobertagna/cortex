// The deduction sees the sheets' content and analyses duplicates: an existing fact is not written again,
// a changed one replaces its line (journaled, undoable), never a second line on the same subject.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { mailItem } = require(repo + '/lib/items');
const { DEDUCE_SYSTEM, parseFacts, Deducer } = require(repo + '/lib/deduce');

const now = Date.parse('2026-12-02T12:00:00Z');
const day = 864e5;
const acct = { id: 'a1', label: 'gmail' };
let uid = 0;
// the trusted sender's mails are signed by its domain, as the user's mail server saw it (lib/deduce.js authenticated)
const signed = (address) => (/@ameli\.fr$/.test(address) ? 'mx.google.com; dkim=pass header.d=ameli.fr; dmarc=pass header.from=ameli.fr' : undefined);
const mail = (address, subject, ageDays) => mailItem({ uid: ++uid, date: new Date(now - ageDays * day).toISOString(), from: { name: 'X', address }, subject, text: 'Bonjour.', authResults: signed(address) }, acct);

function setup(items) {
  const root = fs.mkdtempSync(path.join(scratch, 'dd-'));
  const v = new Vault(root).scan();
  for (const it of items) v.items.set(it.id, it);
  const p = new Profile(v);
  p.create();
  p.addFact('Énergie', "Mon électricité est chez Fournisseur A, offre Base, environ 30 € par mois", { fiche: 'Maison' });
  p.addFact('Internet', 'Ma box internet est chez Opérateur B', { fiche: 'Maison' });
  p.addFact('Internet', 'Ma box internet coûte 20 € par mois', { fiche: 'Maison' });
  return { v, p, dir: fs.mkdtempSync(path.join(scratch, 'dddata-')) };
}
const read = (v, id) => v.read(id).content;

// the sheets' full content, for the deduction (no frontmatter)
{
  const { p } = setup([]);
  const t = p.fichesText();
  assert.match(t, /Moi\/Maison/);
  assert.match(t, /## Énergie\n- Mon électricité est chez Fournisseur A/);
  assert.ok(!/^type: profil/m.test(t), 'no frontmatter');
  assert.ok(p.fichesText(50).length <= 80, 'bounded');
}

// the instructions ask Claude to analyse duplicates
assert.match(DEDUCE_SYSTEM, /replaces/);
assert.match(DEDUCE_SYSTEM, /doublon/i);
assert.match(DEDUCE_SYSTEM, /un seul fait par sujet/i);

// parseFacts keeps what the fact replaces
{
  const m = mail('x@ameli.fr', 'Facture', 1);
  const [f] = parseFacts(JSON.stringify([{ fact: 'n', fiche: 'Maison', section: 'Énergie', source: m.id, confidence: 'sûr', replaces: ' Fournisseur A ' }]), [m.id]);
  assert.strictEqual(f.replaces, 'Fournisseur A');
  const [g] = parseFacts(JSON.stringify([{ fact: 'n', source: m.id }]), [m.id]);
  assert.strictEqual(g.replaces, null);
}

// editFact can cite its source
{
  const { v, p } = setup([]);
  const r = p.editFact({ fiche: 'Maison', old: 'Opérateur B', fact: 'Ma box internet est chez Opérateur C', source: 'Mail/x/9', origin: 'deduction' });
  assert.strictEqual(r.status, 'remplacé');
  assert.match(read(v, 'Moi/Maison'), /- Ma box internet est chez Opérateur C \(source : \[\[Mail\/x\/9\]\]\)/);
}

(async () => {
  const sure = mail('x@ameli.fr', 'Votre facture de décembre', 1);
  const sure2 = mail('y@ameli.fr', 'Confirmation de votre contrat', 2);
  const sure3 = mail('z@ameli.fr', 'Attestation', 3);
  const other = mail('contact@fournisseur-a.fr', 'Votre facture mensuelle', 4);
  const other2 = mail('contact@operateur-b.fr', 'Votre facture box', 5);
  const { v, p, dir } = setup([sure, sure2, sure3, other, other2]);
  let prompt = '';
  const facts = [
    // a changed fact from a trusted sender: its line is replaced
    { fact: 'Mon électricité est chez Fournisseur A, offre Eco Base, environ 32 € par mois', fiche: 'Maison', section: 'Énergie', source: sure.id, confidence: 'sûr', replaces: 'Fournisseur A, offre Base' },
    // replaces a line that does not exist: written as a new fact
    { fact: 'Ma mutuelle est la Mutuelle Z', fiche: 'Maison', section: 'Santé', source: sure2.id, confidence: 'sûr', replaces: 'mutuelle Y' },
    // ambiguous: two lines match, nothing is written, it becomes a proposal
    { fact: 'Ma box internet est chez Opérateur C', fiche: 'Maison', section: 'Internet', source: sure3.id, confidence: 'sûr', replaces: 'box internet' },
    // a probable correction: a proposal that remembers what it replaces
    { fact: 'Ma box internet coûte 25 € par mois', fiche: 'Maison', section: 'Internet', source: other2.id, confidence: 'probable', replaces: 'coûte 20 €' },
  ];
  const complete = async ({ prompt: pr }) => { prompt += pr; return JSON.stringify(facts.filter((f) => pr.includes(f.source))); };
  const d = new Deducer(v, p, { dir, complete, now: () => now });
  d.setEnabled(true);
  const res = await d.run();

  // Claude saw the sheets' lines, not only their titles
  assert.match(prompt, /- Ma box internet coûte 20 € par mois/);

  const sheet = read(v, 'Moi/Maison');
  assert.match(sheet, /- Mon électricité est chez Fournisseur A, offre Eco Base, environ 32 € par mois \(source : \[\[/);
  assert.strictEqual((sheet.match(/Fournisseur A/g) || []).length, 1, 'replaced, not added');
  assert.match(sheet, /## Santé\n- Ma mutuelle est la Mutuelle Z/);
  assert.match(sheet, /Opérateur B/);
  assert.ok(!/Opérateur C/.test(sheet), 'ambiguous: not written');
  assert.match(sheet, /coûte 20 €/, 'probable: not written');
  assert.strictEqual(res.written, 2);
  assert.strictEqual(res.suggested, 2);

  const mod = p.journal.find((e) => e.kind === 'modifié');
  assert.ok(mod && mod.origin === 'deduction' && /Fournisseur A, offre Base/.test(mod.before));

  // accepting the probable correction replaces the line too
  const sug = p.suggestions.find((s) => /25 €/.test(s.fact));
  assert.strictEqual(sug.replaces, 'coûte 20 €');
  p.accept(sug.id);
  const after = read(v, 'Moi/Maison');
  assert.match(after, /coûte 25 €/);
  assert.ok(!/coûte 20 €/.test(after), 'the old price is gone');
  // the ambiguous one, accepted: added (the user chose it), nothing lost
  const amb = p.suggestions.find((s) => /Opérateur C/.test(s.fact));
  assert.ok(amb, 'ambiguous replacement proposed');
  p.accept(amb.id);
  assert.match(read(v, 'Moi/Maison'), /Opérateur B[\s\S]*Opérateur C|Opérateur C[\s\S]*Opérateur B/);

  // undo puts the old line back
  p.undo(mod.id);
  assert.match(read(v, 'Moi/Maison'), /offre Base, environ 30 €/);

  console.log('deduce doublons: OK');
})().catch((e) => { console.error(e); process.exit(1); });

// a "[" before the JSON array (a note, a link) does not hide the facts
{
  const m = mailItem({ uid: 999, date: new Date(now).toISOString(), from: { name: 'X', address: 'x@ameli.fr' }, subject: 'S', text: 'B' }, acct);
  const r = parseFacts(`Voici [mes faits] : [{"fact":"A","source":${JSON.stringify(m.id)}}] [fin]`, [m.id]);
  assert.strictEqual(r && r.length, 1);
  assert.strictEqual(parseFacts('rien [ici]', [m.id]), null);
}
