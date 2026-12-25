// Le service cortex-banque, ce qui se teste sans réseau : le coffre (scripts/vm/banque/coffre.js), le certificat et la
// lecture des opérations. Données inventées.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const dir = path.join(repo, 'scripts', 'vm', 'banque');
const { Coffre, KDF } = require(path.join(dir, 'coffre'));
const { createCertificate } = require(path.join(dir, 'certificat'));
const { readOperations, merge, paidOn } = require(path.join(dir, 'operations'));

const PASS = 'un mot de passe inventé';
const code = (c) => (e) => { assert.strictEqual(e.code, c, e.stack); return true; };

async function coffre() {
  const home = path.join(scratch, 'coffre');
  fs.mkdirSync(home, { recursive: true });
  const v = new Coffre({ dir: home });
  assert.strictEqual(v.exists, false);
  assert.strictEqual(v.unlocked, false);
  assert.throws(() => v.save({}), code('locked'));
  await assert.rejects(v.create('trop court', {}), code('password'));
  await v.create(PASS, { key: 'CLE-SECRETE', operations: ['ACHAT CB SECRET'] });
  await assert.rejects(v.create(PASS, {}), code('exists'), 'jamais écrasé');
  assert.strictEqual(v.content.key, 'CLE-SECRETE');
  v.save({ ...v.content, agreement: 'ACCORD-SECRET' });

  // sur le disque : rien de lisible, ni la clé du coffre
  const files = fs.readdirSync(home);
  assert.deepStrictEqual(files, ['coffre.json'], 'pas de fichier temporaire laissé');
  const raw = fs.readFileSync(path.join(home, 'coffre.json'), 'utf8');
  for (const s of ['CLE-SECRETE', 'ACCORD-SECRET', 'ACHAT', PASS, v._key.toString('hex'), v._key.toString('base64')]) assert(!raw.includes(s), s);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(home, 'coffre.json')).mode & 0o777, 0o600);
  assert.deepStrictEqual(KDF, require(path.join(repo, 'lib', 'share')).KDF, 'les réglages scrypt de lib/share.js');

  // un autre démarrage : verrouillé jusqu'au mot de passe
  const w = new Coffre({ dir: home });
  assert.strictEqual(w.exists, true);
  assert.strictEqual(w.unlocked, false);
  assert.strictEqual(w.content, null);
  await assert.rejects(w.unlock('un autre mot de passe'), code('password'));
  assert.strictEqual(w.unlocked, false);
  await w.unlock(PASS);
  assert.strictEqual(w.content.agreement, 'ACCORD-SECRET');

  // nouveau mot de passe : l'ancien est exigé, puis ne sert plus
  await assert.rejects(w.rewrap('mauvais mot de passe', 'le nouveau mot de passe'), code('password'));
  await assert.rejects(w.rewrap(PASS, 'court'), code('password'));
  await w.rewrap(PASS, 'le nouveau mot de passe');
  const x = new Coffre({ dir: home });
  await assert.rejects(x.unlock(PASS), code('password'));
  await x.unlock('le nouveau mot de passe');
  assert.strictEqual(x.content.key, 'CLE-SECRETE');
  // la clé du coffre change avec le mot de passe : une vieille copie du disque et l'ancien mot de passe n'ouvrent pas la suite
  {
    const h = path.join(scratch, 'vieille-copie'); fs.mkdirSync(h, { recursive: true });
    const now = new Coffre({ dir: h });
    await now.create(PASS, { n: 1 });
    const f = path.join(h, 'coffre.json');
    const copy = JSON.parse(fs.readFileSync(f, 'utf8'));
    await now.rewrap(PASS, 'le nouveau mot de passe');
    now.save({ n: 2 }); // ouvert : il continue avec la nouvelle clé
    const after = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...copy, content: after.content }));
    await assert.rejects(new Coffre({ dir: h }).unlock(PASS), code('damaged'));
    fs.writeFileSync(f, JSON.stringify(after));
    const y = new Coffre({ dir: h });
    await y.unlock('le nouveau mot de passe');
    assert.deepStrictEqual(y.content, { n: 2 });

    // le disque n'écrit qu'un bout à la fois (write(2) presque plein) : le fichier est entier quand même
    const real = fs.writeSync;
    fs.writeSync = (fd, data, at = 0, ...r) => (Buffer.isBuffer(data) ? real(fd, data, at, Math.min(50, data.length - at)) : real(fd, String(data).slice(0, 50), at, ...r));
    try { y.save({ n: 3, text: 'x'.repeat(2000) }); } finally { fs.writeSync = real; }
    const z = new Coffre({ dir: h });
    await z.unlock('le nouveau mot de passe');
    assert.strictEqual(z.content.n, 3);
    // plein pour de bon : l'erreur se dit, l'ancien fichier reste, rien ne traîne
    let left = 3;
    fs.writeSync = (fd, data, at) => { if (!left--) throw Object.assign(new Error('plein'), { code: 'ENOSPC' }); return real(fd, data, at, 50); };
    try { assert.throws(() => z.save({ n: 4 }), { code: 'ENOSPC' }); } finally { fs.writeSync = real; }
    assert.strictEqual(z.content.n, 3);
    assert(!fs.existsSync(f + '.tmp'));
    const t = new Coffre({ dir: h });
    await t.unlock('le nouveau mot de passe');
    assert.strictEqual(t.content.n, 3);
  }

  // un octet changé, un scrypt affaibli, deux boîtes échangées : refusés
  const j = JSON.parse(fs.readFileSync(path.join(home, 'coffre.json'), 'utf8'));
  const put = (o) => fs.writeFileSync(path.join(home, 'coffre.json'), JSON.stringify(o));
  const flip = Buffer.from(j.content, 'base64'); flip[40] ^= 1;
  put({ ...j, content: flip.toString('base64') });
  await assert.rejects(new Coffre({ dir: home }).unlock('le nouveau mot de passe'), code('damaged'));
  put({ ...j, kdf: { ...j.kdf, N: 1024 } });
  await assert.rejects(new Coffre({ dir: home }).unlock('le nouveau mot de passe'), code('damaged'));
  put({ ...j, content: j.key });
  await assert.rejects(new Coffre({ dir: home }).unlock('le nouveau mot de passe'), code('damaged'));
  fs.writeFileSync(path.join(home, 'coffre.json'), '{ abîmé');
  const broken = new Coffre({ dir: home });
  assert.strictEqual(broken.exists, true, 'abîmé, pas absent : jamais recréé par-dessus');
  await assert.rejects(broken.unlock('le nouveau mot de passe'), code('damaged'));
  await assert.rejects(broken.create(PASS, {}), code('exists'));
  broken.destroy();
  assert.strictEqual(broken.exists, false);
}

async function certificat() {
  const now = new Date('2026-01-10T12:00:00Z');
  const c = await createCertificate(now);
  const x = new crypto.X509Certificate(c.certificate);
  assert(x.checkPrivateKey(crypto.createPrivateKey(c.key)), 'la clé est celle du certificat');
  assert(x.verify(x.publicKey), 'signé par elle-même');
  assert.strictEqual(x.publicKey.asymmetricKeyDetails.modulusLength, 4096);
  assert.strictEqual(new Date(x.validTo).toISOString(), c.until.toISOString());
  assert.strictEqual(c.until.toISOString(), '2027-01-10T12:00:00.000Z');
  assert(!/PRIVATE/.test(c.certificate));
  assert(!/@|\.ts\.net/.test(x.subject), 'rien de personnel : il part chez Enable Banking');
}

const tx = (o = {}) => ({ entry_reference: 'R1', status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '12.50', currency: 'EUR' }, booking_date: '2026-01-21', remittance_information: ['ACHAT CB CAFE INVENTE 19.01.26'], ...o });

function operations() {
  const { operations: list, waiting, skipped } = readOperations([
    tx(),
    tx({ entry_reference: 'R2', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '50', currency: 'EUR' }, remittance_information: ['VIREMENT DE', 'PERSONNE INVENTEE'] }),
    tx({ entry_reference: 'R3', status: 'PDNG' }), // en attente : à part, jamais parmi les opérations
    tx({ entry_reference: 'R4', status: 'HOLD' }),
    tx({ entry_reference: 'R5', remittance_information: ['ACHAT CB EN COURS'] }), // en attente, écrit dans le libellé
    tx({ entry_reference: 'R6', status: 'CNCL' }),
    tx({ entry_reference: 'R7', transaction_amount: { amount: '3.00', currency: 'USD' } }),
    tx({ entry_reference: 'R8', transaction_amount: { amount: '-3.00', currency: 'EUR' } }),
    tx({ entry_reference: 'R9', credit_debit_indicator: 'AUTRE' }),
    tx({ entry_reference: 'R10', booking_date: '1970-01-01', value_date: null }),
    tx({ entry_reference: 'R11', booking_date: null, value_date: '2026-01-20', remittance_information: [], creditor: { name: 'MARCHAND\u0000 INVENTE' } }),
    null, 'texte',
  ]);
  assert.deepStrictEqual(list, [
    { ref: 'R1', label: 'ACHAT CB CAFE INVENTE 19.01.26', amount: -12.5, bookedOn: '2026-01-21', paidOn: '2026-01-19' },
    { ref: 'R2', label: 'VIREMENT DE PERSONNE INVENTEE', amount: 50, bookedOn: '2026-01-21', paidOn: null },
    { ref: 'R11', label: 'MARCHAND INVENTE', amount: -12.5, bookedOn: '2026-01-20', paidOn: null },
  ]);
  assert.strictEqual(skipped, 6, 'illisibles : comptées, pas tues');
  assert.deepStrictEqual(waiting, [
    { label: 'ACHAT CB EN COURS', amount: -12.5, on: '2026-01-21' }, { label: 'ACHAT CB CAFE INVENTE 19.01.26', amount: -12.5, on: '2026-01-19' }, { label: 'ACHAT CB CAFE INVENTE 19.01.26', amount: -12.5, on: '2026-01-19' },
  ], 'en cours : à part, sans référence (elle peut changer) ; annulée : jetée');

  // en cours : rien n'y est sûr, pas même une date ; deux achats pareils restent deux, une ligne reçue deux fois compte une fois
  {
    const wait = (...l) => readOperations(l).waiting;
    const w = (o) => tx({ status: 'PDNG', booking_date: null, ...o });
    const bare = { remittance_information: ['ACHAT CB CAFE INVENTE'] };
    assert.deepStrictEqual(wait(w({ ...bare, entry_reference: null })), [{ label: 'ACHAT CB CAFE INVENTE', amount: -12.5, on: null }], 'aucune date : dit, pas deviné');
    assert.strictEqual(wait(w({ ...bare, transaction_date: '2026-01-20', booking_date: '2026-01-22' }))[0].on, '2026-01-20', 'le jour de l\'achat, pas celui prévu par la banque');
    assert.strictEqual(readOperations([w({})], '2026-01-20').waiting[0].on, '2026-01-19', 'la date écrite dans le libellé');
    assert.strictEqual(readOperations([w({})], '2026-01-18').waiting[0].on, null, 'pas encore arrivée : pas une date d\'achat');
    assert.strictEqual(wait(w({ entry_reference: null }), w({ entry_reference: null })).length, 2);
    assert.strictEqual(wait(w({ entry_reference: 'A' }), w({ entry_reference: 'B' })).length, 2);
    assert.strictEqual(wait(w({ entry_reference: 'A' }), w({ entry_reference: 'A' })).length, 1, 'deux pages qui se recouvrent');
    // la banque donne à la fois l'attente et le débit : le débit seul ; un autre montant sous la même référence reste
    assert.deepStrictEqual(wait(w({ entry_reference: 'A' }), tx({ entry_reference: 'A' })), []);
    assert.strictEqual(wait(w({ entry_reference: 'A' }), tx({ entry_reference: 'A', transaction_amount: { amount: '9.00', currency: 'EUR' } })).length, 1);
    for (const status of ['CNCL', 'RJCT', 'SCHD', 'OTHR', 'INFO', undefined, 'pdng']) assert.deepStrictEqual(wait(w({ status })), [], String(status));
    // illisible : pas montrée, et une lecture ne rate pas à cause d'elle
    for (const o of [{ transaction_amount: { amount: '3.00', currency: 'USD' } }, { transaction_amount: { amount: '0.00', currency: 'EUR' } }, { transaction_amount: null }, { credit_debit_indicator: null }]) assert.deepStrictEqual(readOperations([w(o)]), { operations: [], waiting: [], skipped: 0 });
    const secret = wait(w({ remittance_information: ['VIREMENT VERS FR7630006000011234567890189 LOYER'] }))[0].label;
    assert.strictEqual(secret, 'VIREMENT VERS [IBAN masqué] LOYER');
  }

  // la date du paiement : une vraie date, proche de celle de la banque, sinon rien
  assert.strictEqual(paidOn('ACHAT CB X 30.12.25', '2026-01-02'), '2025-12-30');
  assert.strictEqual(paidOn('ACHAT CB X 19.01.26 CARTE 12.34.56', '2026-01-21'), '2026-01-19');
  assert.strictEqual(paidOn('ACHAT CB X 31.02.26', '2026-03-02'), null);
  assert.strictEqual(paidOn('ACHAT CB X 19.01.24', '2026-01-21'), null, 'sans rapport');
  assert.strictEqual(paidOn('ACHAT CB X 25.01.26', '2026-01-21'), null, "payée après la date de la banque : ce n'est pas elle");
  assert.strictEqual(paidOn('VIREMENT REF 119.01.261', '2026-01-21'), null);

  // réunir deux lectures qui se recouvrent : chaque opération une fois, la référence gardée
  let kept = merge([], list, { since: '2025-01-01' });
  assert.strictEqual(kept.length, 3);
  assert.strictEqual(kept[0].bookedOn, '2026-01-21');
  kept = merge(kept, list, { since: '2025-01-01' });
  assert.strictEqual(kept.length, 3);
  // sans référence : deux cafés pareils le même jour restent deux, et se retrouvent à la lecture suivante
  const twins = () => readOperations([tx({ entry_reference: null }), tx({ entry_reference: undefined })]).operations;
  let two = merge([], twins(), { since: '2025-01-01' });
  assert.strictEqual(two.length, 2);
  assert.notStrictEqual(two[0].ref, two[1].ref);
  const refs = two.map((o) => o.ref);
  two = merge(two, twins(), { since: '2025-01-01' });
  assert.deepStrictEqual(two.map((o) => o.ref), refs);
  // une même référence pour deux montants : deux opérations, et la première garde sa référence
  const clash = readOperations([tx({ transaction_amount: { amount: '99.00', currency: 'EUR' } })]).operations;
  const three = merge(kept, clash, { since: '2025-01-01' });
  assert.strictEqual(three.length, 4);
  assert.strictEqual(three.find((o) => o.ref === 'R1').amount, -12.5);
  assert.strictEqual(merge(three, clash, { since: '2025-01-01' }).length, 4);
  // un IBAN (inventé, clé juste) n'est jamais gardé, ni rendu : masqué, toujours pareil ; un nom, un numéro restent
  {
    const iban = (country, bban) => { const n = [...`${bban}${country}00`].map((c) => parseInt(c, 36)).join(''); return country + String(98n - BigInt(n) % 97n).padStart(2, '0') + bban; };
    const good = iban('FR', '9999999999ESSAI00000001');
    const de = iban('DE', '999999990000000001');
    assert.strictEqual(good.length, 27); assert.strictEqual(de.length, 22);
    const four = (x) => x.replace(/(.{4})/g, '$1 ').trim();
    const one = (o) => readOperations([{ status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '5.00', currency: 'EUR' }, booking_date: '2026-01-20', ...o }]).operations[0];
    for (const x of [good, four(good), good.toLowerCase(), 'REF' + good, de, four(de)]) {
      const o = one({ entry_reference: 'R-' + x, remittance_information: [`VIREMENT ${x} POUR PERSONNE INVENTEE`] });
      const all = JSON.stringify(o).replace(/[\s.-]/g, '').toUpperCase();
      assert(!all.includes(good) && !all.includes(de), x);
      assert.match(o.label, /^VIREMENT (REF)?\[IBAN masqué\] POUR PERSONNE INVENTEE$/);
      assert.match(o.ref, /^masque-[0-9a-f]{16}$/);
      assert.deepStrictEqual(one({ entry_reference: 'R-' + x, remittance_information: [`VIREMENT ${x} POUR PERSONNE INVENTEE`] }), o, 'stable');
    }
    // points, tirets, collé au mot IBAN, suivi ou précédé d'une date : masqué, et la date reste
    for (const [x, want] of [
      [four(good).replace(/ /g, '.'), 'VIR [IBAN masqué] X'], [four(de).replace(/ /g, '-'), 'VIR [IBAN masqué] X'], ['IBAN' + good, 'VIR IBAN[IBAN masqué] X'], ['IBAN' + four(good), 'VIR IBAN[IBAN masqué] X'],
      ['IBAN: ' + good.slice(0, 2) + ' ' + good.slice(2), 'VIR IBAN: [IBAN masqué] X'], [four(good) + ' 13.01.26', 'VIR [IBAN masqué] 13.01.26 X'], ['13.01.26 ' + four(de), 'VIR 13.01.26 [IBAN masqué] X'],
    ]) assert.strictEqual(one({ remittance_information: [`VIR ${x} X`] }).label, want);
    // un achat ordinaire n'est jamais pris pour un IBAN : toutes les dates d'une année, des enseignes qui finissent par le
    // code d'un pays ou qui en sont un, plusieurs numéros de carte. Libellé et date de paiement gardés
    {
      const shops = ['BOULANGERIE', 'PHARMACIE', 'BOUCHERIE', 'CHEZ MARIE', 'LIBRAIRIE', 'GRANDE', 'MONDE', 'PIZZAS ES', 'TERRASSE', 'KIRSCH', 'ACHAT', 'PETIT', 'CAFE DE', 'BAR IT', 'SNACK CH', 'LA FR', 'BAR LE GB'];
      const cards = ['CARTE NUMERO 123', 'CARTE NUMERO 987', 'CARTE NUMERO 4567 PARIS 75011', '1234 5678 9012 3456', ''];
      let bad = null;
      let seen = 0;
      for (let d = 0; d < 365; d++) {
        const iso = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
        const [y, m, j] = iso.slice(2).split('-');
        const bookedOn = new Date(Date.parse(iso) + 2 * 864e5).toISOString().slice(0, 10);
        for (const shop of shops) for (const card of cards) for (const sep of ['.', '/', '-']) {
          const label = `ACHAT CB ${shop} ${j}${sep}${m}${sep}${y} ${card}`.trim();
          const o = one({ booking_date: bookedOn, entry_reference: 'R', remittance_information: [label] });
          seen++;
          if (!bad && (o.label !== label || o.paidOn !== iso)) bad = [label, o.label, o.paidOn];
        }
      }
      assert.strictEqual(bad, null, `${seen} libellés`);
    }
    // coupé en deux lignes, ou à la limite de la longueur gardée
    assert.strictEqual(one({ remittance_information: ['VIR ' + good.slice(0, 12), good.slice(12) + ' X'] }).label, 'VIR [IBAN masqué] X');
    assert(!one({ remittance_information: ['x'.repeat(285) + ' ' + good] }).label.includes(good.slice(0, 10)));
    assert.notStrictEqual(one({ entry_reference: good }).ref, one({ entry_reference: de }).ref);
    // une clé fausse, une date, un numéro de commande : rien ne change
    for (const x of [good.slice(0, -1) + '2', 'ACHAT CB LIBRAIRIE EXEMPLE 19.01.26', 'PRLV FR12ABC COMMANDE 4567']) { const o = one({ entry_reference: x, remittance_information: [x] }); assert.deepStrictEqual([o.label, o.ref], [x, x]); }
  }
  // un libellé précisé plus tard : la même opération, mise à jour
  const relabel = readOperations([tx({ remittance_information: ['ACHAT CB CAFE INVENTE PARIS 19.01.26'] })]).operations;
  const four = merge(kept, relabel, { since: '2025-01-01' });
  assert.strictEqual(four.length, 3);
  assert.match(four.find((o) => o.ref === 'R1').label, /PARIS/);
  // dans une même lecture : la même ligne reçue deux fois compte une fois, un autre libellé fait une autre opération
  const pages = readOperations([tx(), tx(), tx({ remittance_information: ['ACHAT CB AUTRE INVENTE 19.01.26'] })]).operations;
  assert.strictEqual(pages.length, 2);
  assert.notStrictEqual(pages[0].ref, pages[1].ref);
  // les vieilles s'effacent
  assert.deepStrictEqual(merge(kept, [], { since: '2026-01-21' }).map((o) => o.ref).sort(), ['R1', 'R2']);
}

(async () => {
  await coffre();
  await certificat();
  operations();
  console.log('bank_vault (coffre, certificat, opérations) OK');
})().catch((e) => { console.error(e); process.exit(1); });
