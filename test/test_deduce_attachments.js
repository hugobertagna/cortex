// Facts drawn from the papers of the mails (lib/deduce.js): the attachments of a « ci-joint » are read, a relay's
// real sender is recognised for the triage (never for the trust), a forward is read once, a paper sent to oneself counts.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { mailItem } = require(repo + '/lib/items');
const { triage, isUseful, TRUSTED_SENDERS, Deducer } = require(repo + '/lib/deduce');

const now = Date.parse('2026-12-09T12:00:00Z');
const day = 864e5;
const acct = { id: 'a1', label: 'gmail' };
let uid = 0;
const pdf = (name) => ({ part: '2', name, type: 'application/pdf', size: 40000 });
const mail = (o) => mailItem({ uid: ++uid, date: new Date(now - (o.age ?? 1) * day).toISOString(), text: 'Bonjour.', to: [{ address: 'moi@gmail.com' }], ...o }, acct);

// the régie: a relay address, the real one only in the display name, the amount only in the PDF
const avis = mail({ from: { name: 'service.regie@groupe-csim.com', address: 'service.regie@2118653.brevosend.com' }, subject: 'Avis échéance décembre 2026', text: 'Madame, Vous trouverez ci joint un document vous concernant. Cordialement', att: [pdf('Avis echeance decembre 2026.pdf')], age: 12 });
const fwd = mail({ from: { name: 'Moi', address: 'moi@gmail.com' }, to: [{ address: 'maman@orange.fr' }], subject: 'Fwd: Avis échéance décembre 2026', text: '---------- Forwarded message ---------\nDe : service.regie@groupe-csim.com', att: [pdf('Avis echeance decembre 2026.pdf')], age: 10 });
// no administrative word anywhere, an empty body, a paper: kept (the paper says it)
const bare = mail({ from: { name: 'EDF', address: 'rh@edf.fr' }, subject: '', text: '', att: [pdf('scan0001.pdf')], age: 3 });
// a paper the user sent to themselves
const self = mail({ from: { name: 'Moi', address: 'moi@gmail.com' }, to: [{ address: 'moi@gmail.com' }], subject: 'à garder', text: 'Pour plus tard, avec un long texte. '.repeat(20), att: [pdf('papiers.pdf')], age: 4 });
// a long letter with a picture only: not a paper
const pic = mail({ from: { name: 'Ami', address: 'ami@gmail.com' }, subject: 'photos', text: 'Voici les photos de samedi. '.repeat(30), att: [{ part: '2', name: 'IMG_1.jpg', type: 'image/jpeg', size: 1 }], age: 2 });
const promo = mail({ from: { name: 'Shop', address: 'news@shop.fr' }, subject: '-30% ce week-end', text: '', att: [pdf('catalogue.pdf')], age: 2 });

assert.ok(isUseful(avis, TRUSTED_SENDERS) && isUseful(bare, TRUSTED_SENDERS) && isUseful(self, TRUSTED_SENDERS));
assert.ok(!isUseful(pic, TRUSTED_SENDERS) && !isUseful(promo, TRUSTED_SENDERS));
// the régie added by the user: its relay mails are kept by the name shown, even with a dull subject
const dull = mail({ from: { name: 'service.regie@groupe-csim.com', address: 'service.regie@2118653.brevosend.com' }, subject: 'Information', text: 'Lisez ceci. '.repeat(40), age: 6 });
assert.ok(!isUseful(dull, TRUSTED_SENDERS));
assert.ok(isUseful(dull, [...TRUSTED_SENDERS, 'groupe-csim.com']), 'the name shown helps the triage');
// a forward of a mail kept is left out, even once the original is read
const ids = (l) => l.map((i) => i.id);
assert.deepStrictEqual(ids(triage([avis, fwd, bare, self, pic, promo])), [bare.id, self.id, avis.id]);
assert.deepStrictEqual(ids(triage([avis, fwd], { seen: new Set([avis.id]) })), [], 'the forward of a mail read is not read');
// a forward alone (its original not synced): read
assert.deepStrictEqual(ids(triage([fwd])), [fwd.id]);

(async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'dedatt-'));
  const v = new Vault(root).scan();
  for (const it of [avis, fwd, bare, self]) v.items.set(it.id, it);
  const profile = new Profile(v);
  profile.create();
  const dir = fs.mkdtempSync(path.join(scratch, 'dedattdata-'));
  // the mails read before Cortex read attachments
  fs.writeFileSync(path.join(dir, 'deduce.json'), JSON.stringify({ enabled: true, seen: [avis.id, bare.id, self.id], trusted: [] }));
  const fetched = [];
  const prompts = [];
  const d = new Deducer(v, profile, {
    dir, now: () => now,
    attachmentText: async (it, att) => { fetched.push(att.name); if (att.name === 'scan0001.pdf') throw new Error('boîte injoignable'); return `AVIS D'ÉCHÉANCE\nLoyer : 548,00 €\nCharges : 77,00 €\nTotal : 625,00 €`; },
    complete: async ({ prompt }) => { prompts.push(prompt); return JSON.stringify([{ fact: 'Mon loyer est de 625 € charges comprises (548 € + 77 € de charges)', fiche: 'Logement', section: 'Loyer', source: avis.id, confidence: 'probable' }].filter((f) => prompt.includes(f.source))); },
  });
  const r = await d.run({ untilDone: true });
  // read again once, with their papers; the forward never
  assert.deepStrictEqual(fetched.sort(), ['Avis echeance decembre 2026.pdf', 'papiers.pdf', 'scan0001.pdf'].sort());
  assert.ok(prompts.join('\n').includes("--- pièce jointe « Avis echeance decembre 2026.pdf » ---\nAVIS D'ÉCHÉANCE"), 'the paper in the prompt');
  assert.ok(!prompts.join('\n').includes(fwd.id), 'the forward is not sent');
  assert.ok(prompts.join('\n').includes(bare.id), 'a paper not fetched: the mail alone');
  // the relay is no trusted sender: the rent is proposed, not written
  assert.strictEqual(r.suggested, 1);
  assert.ok(profile.suggestions.some((s) => /625 €/.test(s.fact)));
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'deduce.json'), 'utf8'));
  assert.strictEqual(st.attachments, true);
  assert.ok(st.seen.includes(avis.id));
  // done once: a second pass reads nothing again
  fetched.length = 0;
  await d.run({ untilDone: true });
  assert.deepStrictEqual(fetched, []);
  console.log('deduce attachments: OK');
})().catch((e) => { console.error(e); process.exit(1); });
