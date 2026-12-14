// Facts about the user drawn from their mails: local triage first, then Claude on the useful mails only.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { mailItem } = require(repo + '/lib/items');
const { TRUSTED_SENDERS, senderDomain, mailDomain, isTrusted, triage, parseFacts, Deducer } = require(repo + '/lib/deduce');

const now = Date.parse('2026-12-02T12:00:00Z');
const day = 864e5;
const acct = { id: 'a1', label: 'gmail' };
let uid = 0;
// authResults: the Authentication-Results the user's mail server wrote, as the sync keeps it
const mail = (from, subject, ageDays, text = 'Bonjour.', authResults) => mailItem({ uid: ++uid, date: new Date(now - ageDays * day).toISOString(), from, subject, text, authResults }, acct);
const SIGNED_CAF = 'mx.google.com; dkim=pass header.i=@emailing.caf.fr header.s=s1 header.b=abc; spf=pass smtp.mailfrom=emailing.caf.fr; dmarc=pass (p=REJECT) header.from=emailing.caf.fr';

// ---------- who to trust ----------
assert.strictEqual(senderDomain('"CAF" <x@caf.fr.pirate.com>'), 'caf.fr.pirate.com');
assert.strictEqual(senderDomain('CAF <NePasRepondre@Emailing.CAF.fr>'), 'emailing.caf.fr');
assert.strictEqual(senderDomain('x@doctolib.fr'), 'doctolib.fr');
assert.strictEqual(senderDomain('sans adresse'), null);
assert.strictEqual(isTrusted('caf.fr.pirate.com', TRUSTED_SENDERS), false);
assert.strictEqual(isTrusted('pirate-caf.fr', TRUSTED_SENDERS), false);
assert.strictEqual(isTrusted('mail.caf.fr', TRUSTED_SENDERS), true);
assert.strictEqual(isTrusted('caf.fr', TRUSTED_SENDERS), true);
assert.strictEqual(isTrusted(null, TRUSTED_SENDERS), false);
for (const d of TRUSTED_SENDERS) assert.ok(!/csim|edf|cpe|chartreux/i.test(d), 'nothing personal in the default list');

// ---------- triage ----------
const caf = mail({ name: 'CAF', address: 'nepasrepondre@emailing.caf.fr' }, 'Votre aide personnelle au logement', 10, 'Votre APL est versée.', SIGNED_CAF);
const docto = mail({ name: 'Doctolib', address: 'no-reply@doctolib.fr' }, 'Votre rendez-vous est confirmé', 20, 'RDV chez le Dr Martin, ostéopathe.');
const bail = mail({ name: 'Régie', address: 'regie@agence-x.fr' }, 'Avis d\'échéance décembre', 5, 'Loyer du studio.');
const fake = mail({ name: 'CAF', address: 'x@caf.fr.pirate.com' }, 'Votre allocation', 3, 'Vous habitez à Paris.');
const promo = mail({ name: 'Boutique', address: 'news@shop.fr' }, '-25% sur tout, dernière chance', 2);
const promo2 = mail({ name: 'Boutique', address: 'hello@shop.fr' }, 'Votre commande : offre spéciale -50%', 2);
const seen = mail({ name: 'CAF', address: 'x@caf.fr' }, 'Attestation de paiement', 30);
const old = mail({ name: 'CAF', address: 'x@caf.fr' }, 'Attestation ancienne', 400);
const chat = mail({ name: 'Ami', address: 'ami@gmail.com' }, 'On se voit samedi ?', 1);
const all = [caf, docto, bail, fake, promo, promo2, seen, old, chat];
const kept = triage(all, { seen: new Set([seen.id]), since: now - 365 * day }).map((i) => i.id);
assert.deepStrictEqual(kept, [fake.id, bail.id, caf.id, docto.id], 'useful mails, newest first');

// ---------- what Claude answers ----------
assert.strictEqual(parseFacts('pas du json', [caf.id]), null);
assert.strictEqual(parseFacts('', [caf.id]), null);
assert.deepStrictEqual(parseFacts(`Voici : [{"fact":"x","fiche":"A","section":"S","source":"autre","confidence":"sûr"}]`, [caf.id]), [], 'a source outside the batch is ignored');
const pf = parseFacts(`[{"fact":"Touche l'APL","fiche":"Logement","section":"Aides","source":${JSON.stringify(caf.id)},"confidence":"sûr"},{"fact":"","source":${JSON.stringify(caf.id)}},{"fact":"y","source":${JSON.stringify(caf.id)},"confidence":"bizarre"}]`, [caf.id]);
assert.deepStrictEqual(pf, [
  { fact: 'Touche l\'APL', fiche: 'Logement', section: 'Aides', source: caf.id, confidence: 'sûr', replaces: null },
  { fact: 'y', fiche: null, section: 'À retenir', source: caf.id, confidence: 'probable', replaces: null },
]);

// ---------- the deduction ----------
function setup(items) {
  const root = fs.mkdtempSync(path.join(scratch, 'ded-'));
  const v = new Vault(root).scan();
  for (const it of items) v.items.set(it.id, it);
  const profile = new Profile(v);
  profile.create();
  return { v, profile, dir: fs.mkdtempSync(path.join(scratch, 'dedata-')) };
}

(async () => {
  const { v, profile, dir } = setup(all);
  let prompts = [];
  const answer = (ids) => JSON.stringify([
    { fact: 'Touche l\'APL de la CAF', fiche: 'Logement', section: 'Aides', source: caf.id, confidence: 'sûr' },
    { fact: 'Habite à Paris', fiche: 'Logement', section: 'Adresse', source: fake.id, confidence: 'sûr' },
  ].filter((f) => ids.includes(f.source)));
  const complete = async ({ prompt }) => { prompts.push(prompt); return answer([caf.id, fake.id].filter((id) => prompt.includes(id))); };

  // off by default: nothing leaves the PC
  const d = new Deducer(v, profile, { dir, complete, now: () => now });
  assert.strictEqual(d.status().enabled, false);
  assert.deepStrictEqual(await d.run(), { skipped: 'disabled', batches: 0, written: 0, suggested: 0 });
  assert.strictEqual(prompts.length, 0);

  d.setEnabled(true);
  // what there is to read, before anything: each mail counted once (promotions, personal, older, useful)
  assert.deepStrictEqual(d.overview(), {
    mails: 9, read: 0, older: 1, promos: 2, other: 1, dupes: 0, left: 5, monthsBack: 12,
    boxes: [{ account: 'gmail', mails: 9, read: 0, older: 1, promos: 2, other: 1, dupes: 0, left: 5 }],
  });
  const [a, b] = await Promise.all([d.run(), d.run()]);
  assert.strictEqual(b.skipped, 'running', 'one run at a time');
  assert.strictEqual(a.batches, 2, 'trusted senders and the others in separate batches');
  assert.strictEqual(a.written, 1, 'the CAF fact is written');
  assert.strictEqual(a.suggested, 1, 'the spoofed sender only gives a suggestion');
  assert.match(v.read('Moi/Logement').content, /Touche l'APL de la CAF \(source : /);
  assert.strictEqual(profile.journal[0].source, caf.id);
  assert.strictEqual(profile.journal[0].origin, 'deduction');
  assert.ok(profile.suggestions.some((s) => /Paris/.test(s.fact) && s.fiche === 'Moi/Logement'));
  // the prompt carries the instructions against injected orders, and no promotion
  assert.ok(!prompts[0].includes(promo.id));
  assert.ok(prompts[0].includes(docto.id));
  // state outside the vault; a second run finds nothing new
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'deduce.json'), 'utf8'));
  assert.ok(state.seen.includes(caf.id) && state.enabled === true && state.lastRun === now);
  assert.ok(!fs.existsSync(path.join(v.root, 'deduce.json')));
  // what the run did, for the page (« 3 mails lus, 1 fait ajouté… »)
  assert.deepStrictEqual(d.status().last, { read: state.seen.length, written: 1, suggested: 1, left: 0 });
  assert.strictEqual(d.status().seen, state.seen.length);
  prompts = [];
  assert.strictEqual((await d.run()).batches, 0);
  assert.strictEqual(prompts.length, 0);
  // nothing new: the run still says so (read 0), so that « Lancer maintenant » never looks like it did nothing
  assert.deepStrictEqual(d.status().last, { read: 0, written: 0, suggested: 0, left: 0 });
  assert.strictEqual(d.dueAfterSync(), false, 'ran less than an hour ago');
  // Cortex opened again: its first sync reads the mails that came while it was closed, even a few minutes later
  assert.strictEqual(new Deducer(v, profile, { dir, complete: async () => '[]', now: () => now }).dueAfterSync(), true, 'a new launch');
  // « tout l'historique »: the mail of 400 days ago is read too, and the choice is kept with this PC
  assert.strictEqual(d.status().monthsBack, 12);
  d.setAllHistory(true);
  assert.strictEqual(d.status().monthsBack, 0);
  prompts = [];
  await d.run();
  assert.ok(prompts.length === 1 && prompts[0].includes(old.id), 'the old mail is read');
  assert.strictEqual(d.status().last.read, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'deduce.json'), 'utf8')).allHistory, true);
  assert.strictEqual(new Deducer(v, profile, { dir, complete, now: () => now }).status().monthsBack, 0, 'kept after a restart');
  d.setAllHistory(false);

  // user's own trusted senders (their landlord) make its facts sure
  d.setTrusted(['https://www.Agence-X.fr', 'pas un site']);
  assert.deepStrictEqual(d.status().trusted, ['agence-x.fr']);
  // a webmail is never a trusted sender: anyone can write from gmail.com
  const { isWebmail } = require(repo + '/lib/deduce');
  for (const w of ['gmail.com', 'outlook.fr', 'hotmail.com', 'yahoo.fr', 'icloud.com', 'orange.fr', 'free.fr', 'laposte.net', 'proton.me']) assert.ok(isWebmail(w), w);
  assert.ok(!isWebmail('agence-x.fr'));
  assert.deepStrictEqual(d.setTrusted(['agence-x.fr', 'Gmail.com', 'outlook.com']), ['agence-x.fr']);
  assert.deepStrictEqual(d.status().trusted, ['agence-x.fr']);

  // a batch whose answer is not JSON is not marked seen: retried next time
  const s2 = setup([caf]);
  const d2 = new Deducer(s2.v, s2.profile, { dir: s2.dir, complete: async () => 'désolé', now: () => now });
  d2.setEnabled(true);
  await d2.run();
  assert.ok(d2.status().error);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(s2.dir, 'deduce.json'), 'utf8')).seen, []);
  // Claude unreachable: same, no crash
  const d2b = new Deducer(s2.v, s2.profile, { dir: s2.dir, complete: async () => { throw new Error('Connexion Claude requise'); }, now: () => now });
  await d2b.run();
  assert.match(d2b.status().error, /Connexion Claude requise/);

  // caps: 45 kept mails, batchSize 10, maxBatches 3 -> exactly 3 calls; stop() after the 1st -> 1 call
  const many = Array.from({ length: 45 }, (_, i) => mail({ name: 'CAF', address: 'x@caf.fr' }, `Attestation n°${i}`, i + 1));
  const s3 = setup(many);
  let calls = 0;
  let t3 = now;
  const d3 = new Deducer(s3.v, s3.profile, { dir: s3.dir, batchSize: 10, maxBatches: 3, complete: async () => { calls++; return '[]'; }, now: () => t3 });
  d3.setEnabled(true);
  assert.strictEqual(d3.dueAfterSync(), true, 'enabled, idle, never ran');
  await d3.run();
  assert.strictEqual(calls, 3);
  // 15 mails left to read: the next run comes after an hour, not a day (a PC left on reads a long history)
  assert.strictEqual(d3.status().last.left, 15);
  t3 = now + 30 * 60e3;
  assert.strictEqual(d3.dueAfterSync(), false, 'not within the hour');
  t3 = now + 61 * 60e3;
  assert.strictEqual(d3.dueAfterSync(), true, 'an hour later');
  t3 = now;
  const o3 = d3.overview();
  assert.deepStrictEqual([o3.mails, o3.read, o3.left], [45, 30, 15]);
  assert.strictEqual(d3.readMails().total, 30);
  const r3 = d3.readMails(5).mails;
  assert.strictEqual(r3.length, 5);
  assert.ok(r3[0].date > r3[4].date && r3[0].subject && r3[0].account === 'gmail', 'newest first, with subject and mailbox');
  // the user's click (« Lancer maintenant »): every mail left in one go, past the cap of the passes after a sync
  calls = 0;
  await d3.run({ untilDone: true });
  assert.strictEqual(calls, 2, '15 mails left, batches of 10');
  assert.strictEqual(d3.status().last.left, 0);
  assert.deepStrictEqual([d3.overview().read, d3.overview().left], [45, 0]);
  const s4 = setup(many);
  calls = 0;
  const d4 = new Deducer(s4.v, s4.profile, { dir: s4.dir, batchSize: 10, maxBatches: 3, complete: async () => { calls++; d4.stop(); return '[]'; }, now: () => now });
  d4.setEnabled(true);
  await d4.run();
  assert.strictEqual(calls, 1);
  assert.strictEqual(d4.status().running, false);

  // review C1: a display name that looks like an address never makes a sender trusted
  const spoof = mail({ name: '<a@caf.fr>', address: 'evil@pirate.com' }, 'Votre allocation', 1, 'Vous habitez à Lyon.');
  assert.strictEqual(spoof.mail.fromAddress, 'evil@pirate.com');
  assert.strictEqual(mailDomain(spoof), 'pirate.com');
  assert.strictEqual(mailDomain(caf), 'emailing.caf.fr');
  const s5 = setup([spoof]);
  const d5 = new Deducer(s5.v, s5.profile, { dir: s5.dir, complete: async () => JSON.stringify([{ fact: 'J\'habite à Lyon', fiche: 'Logement', section: 'Adresse', source: spoof.id, confidence: 'sûr' }]), now: () => now });
  d5.setEnabled(true);
  const r5 = await d5.run();
  assert.strictEqual(r5.written, 0, 'spoofed display name: not written');
  assert.strictEqual(r5.suggested, 1);

  // a trusted sender's address is not a proof: without the mail's own authentication (dmarc or dkim pass for its
  // domain, as the user's mail server saw it), a sure fact is only a proposal, and never replaces a line by itself
  const { authenticated } = require(repo + '/lib/deduce');
  assert.strictEqual(authenticated(caf), true);
  const unsigned = mail({ name: 'CAF', address: 'x@caf.fr' }, 'Votre allocation logement', 1, 'Vous habitez à Lyon.');
  assert.strictEqual(authenticated(unsigned), false, 'nothing kept by the sync: not proved');
  for (const ar of [
    'mx.google.com; dkim=fail header.i=@caf.fr; dmarc=fail header.from=caf.fr',
    'mx.google.com; dkim=pass header.i=@pirate.com; dmarc=pass header.from=pirate.com', // signed, but by someone else
    'mx.google.com; dkim=pass header.d=fr', // a « parent » that is not a domain
    'mx.google.com; spf=pass smtp.mailfrom=caf.fr', // SPF alone proves nothing about the From line
  ]) assert.strictEqual(authenticated(mail({ name: 'CAF', address: 'x@caf.fr' }, 'Allocation', 1, 'x', ar)), false, ar);
  assert.strictEqual(authenticated(mail({ name: 'CAF', address: 'x@mail.caf.fr' }, 'Allocation', 1, 'x', 'mx; dkim=pass header.d=caf.fr')), true, 'signed by the parent domain');
  const sU = setup([unsigned]);
  sU.profile.writeFact({ fiche: 'Logement', section: 'Adresse', fact: 'J\'habite à Paris', source: 'moi', origin: 'interview' });
  const dU = new Deducer(sU.v, sU.profile, { dir: sU.dir, complete: async () => JSON.stringify([
    { fact: 'J\'habite à Lyon', fiche: 'Logement', section: 'Adresse', source: unsigned.id, confidence: 'sûr', replaces: 'habite à Paris' },
    { fact: 'Je touche l\'APL', fiche: 'Logement', section: 'Aides', source: unsigned.id, confidence: 'sûr' },
  ]), now: () => now });
  dU.setEnabled(true);
  const rU = await dU.run();
  assert.deepStrictEqual([rU.written, rU.suggested], [0, 2], 'not proved: two proposals');
  assert.match(sU.v.read('Moi/Logement').content, /J'habite à Paris/, 'the line is not replaced without a click');
  assert.ok(!/Lyon|APL/.test(sU.v.read('Moi/Logement').content));
  assert.ok(sU.profile.suggestions.some((x) => /Lyon/.test(x.fact) && /Paris/.test(x.replaces || '')), 'the correction waits for the user\'s click');

  // review I1: trusted and untrusted mails never share a batch, so a mail cannot borrow a trusted id
  const s6 = setup([caf, docto, bail, fake]);
  const seenPrompts = [];
  const d6 = new Deducer(s6.v, s6.profile, { dir: s6.dir, complete: async ({ prompt }) => { seenPrompts.push(prompt); return '[]'; }, now: () => now });
  d6.setEnabled(true);
  await d6.run();
  assert.strictEqual(seenPrompts.length, 2);
  for (const pr of seenPrompts) {
    const hasTrusted = pr.includes(caf.id) || pr.includes(docto.id);
    const hasOther = pr.includes(bail.id) || pr.includes(fake.id);
    assert.ok(!(hasTrusted && hasOther), 'one kind of sender per batch');
  }

  // review I4: Claude unreachable -> stop at once, and try again next sync (lastRun not moved)
  const s7 = setup(many);
  let c7 = 0;
  const d7 = new Deducer(s7.v, s7.profile, { dir: s7.dir, batchSize: 10, maxBatches: 3, complete: async () => { c7++; throw new Error('Connexion Claude requise'); }, now: () => now });
  d7.setEnabled(true);
  await d7.run();
  assert.strictEqual(c7, 1, 'no point calling again');
  assert.strictEqual(d7.status().lastRun, 0);
  assert.strictEqual(d7.dueAfterSync(), true);

  // the appointments of a batch go to onActions: sure as Claude says, whoever sent the mail; an onActions that
  // throws does not stop the pass (the mails stay read)
  const trip = mail({ name: 'Copain', address: 'ami@exemple.fr' }, 'Confirmation de ton billet', 1);
  const s8 = setup([trip]);
  const got = [];
  const d8 = new Deducer(s8.v, s8.profile, { dir: s8.dir, now: () => now,
    complete: async () => JSON.stringify([{ type: 'event', title: 'Train', start: new Date(now + 3 * day).toISOString(), source: trip.id, confidence: 'sûr' },
      { type: 'task', text: 'Imprimer le billet', due: null, source: trip.id, confidence: 'probable' }]),
    onActions: async (acts, batch) => { got.push(...acts.map((a) => [a.type, a.sure, batch.length])); throw new Error('agenda en panne'); } });
  d8.setEnabled(true);
  await d8.run();
  assert.deepStrictEqual(got, [['event', true, 1], ['task', false, 1]]);
  assert.ok(d8.state.seen.includes(trip.id));

  console.log('deduce: OK');
})().catch((e) => { console.error(e); process.exit(1); });
