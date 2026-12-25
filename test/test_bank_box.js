// Les cartes des opérations de la banque (lib/bank-box.js, lib/bank-app.js, /api/bank-cards) : une opération, une carte ;
// jamais deux fois dans Mes Dépenses (double appui, réponse perdue, envoi tardif) ; rien qui cite une opération sur le
// disque en clair ni dans le journal ; sans banque reliée, rien ne change. Fausse banque, faux Mes Dépenses, achats inventés.
// L'écran : test_bank_page.js.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'bank-box-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { mailItem } = require(repo + '/lib/items');
const { Spending } = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { SpendBatch } = require(repo + '/lib/spend-batch');
const { BankBox } = require(repo + '/lib/bank-box');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let uid = 0;
const bill = (shop, amount, ago) => { uid++; return mailItem({ uid, messageId: `<k${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase()}.fr` }, subject: `Votre facture ${shop} FA-${1000 + uid}`, text: `Montant total TTC : ${String(amount).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString() }, { id: 'a1', label: 'boite' }); };
const spent = (id, desc, amount, ago) => ({ id, desc, note: '', amount, category: 'Loisirs', date: ymd(ago), myShare: null, sharedWith: '' });

let n = 0;
async function setup({ mails = [], ops = [], shops = [], expenses = [], events = [], bank = fakeBank(ops) } = {}) {
  const dir = path.join(base, 'b' + ++n);
  fs.mkdirSync(dir);
  const app = await fakeApp();
  app.db.shops = shops;
  app.db.expenses.push(...expenses);
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const items = new Map(mails.map((m) => [m.id, m]));
  const clock = { t: Date.now() };
  const now = () => clock.t;
  const boot = () => {
    const spending = new Spending({ items }, { dir, client, own: () => new Set(['moi@x.fr']), now });
    const box = new BankBox({ dir, bank, spending, client, events: () => events, now });
    spending.bank = box;
    return { spending, box };
  };
  const t = { dir, app, db: app.db, client, bank, clock, items, boot, ...boot(), stop: () => { app.server.close(); app.server.closeAllConnections(); } };
  return t;
}
const refused = (status, re) => (e) => { assert.strictEqual(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

// payée en entier pour quelqu'un d'autre : sans question, sauf s'il en reste une autre sur sa carte (quel mail va avec ?)
async function paidForOther() {
  const others = { to: 'Ana', list: 'Voyage', line: 'Cadeau' };
  for (const [mails, want] of [[[], []], [[bill('Velta', 31.42, 4), bill('Mirvo', 31.42, 4)], ['x']]]) {
    const t = await setup({ ops: [op('ZEPHYR', 31.42, ymd(4), { ref: 'x' })], mails });
    t.box.hintFor = () => ({ id: 't:a', kind: 'tricount', sure: true, name: 'Voyage', total: 31.42, myShare: 0, already: 0, part: 0, others });
    const l = await t.box.list();
    assert.deepStrictEqual([l.cards.map((c) => c.key), l.rows[0].state], [want, want.length ? 'new' : 'others']);
    if (want.length) assert.strictEqual(l.cards[0].bank.mail.maybe.length, 2);
    t.stop();
  }
}
// en cours : montrée, jamais envoyée, jamais comptée ; ce que la banque disait il y a trois jours n'est plus « en cours »
async function waits() {
  const t = await setup({ ops: [op('BAR DU COIN', 7.5, ymd(2))] });
  t.bank.lastRead = t.clock.t - 3600e3;
  const before = await t.box.list();
  assert.deepStrictEqual(before.waiting, []);
  t.bank.waits = [{ label: 'ACHAT CB EN COURS', amount: -4.2, on: null }, { label: 'ACHAT CB LUNOR 24.12.26 CARTE NUMERO 000', amount: -18, on: ymd(0) }, { label: 'VIREMENT DE M. ARNO VESTRI PIZZAS', amount: 14, on: ymd(1) }];
  const asked = t.db.asked;
  const l = await t.box.list();
  assert.deepStrictEqual(l.waiting, [
    { name: 'Opération de la banque', memo: '', amount: 4.2, income: false, date: null }, { name: 'Lunor', memo: '', amount: 18, income: false, date: ymd(0) }, { name: 'Virement d\'Arno Vestri', memo: 'Pizzas', amount: 14, income: true, date: ymd(1) },
  ]);
  assert.deepStrictEqual({ ...l, waiting: [] }, before, 'le reste ne bouge pas : ni carte, ni ligne, ni total');
  assert.strictEqual(t.db.asked, asked, 'rien ne part à Mes Dépenses');
  assert.deepStrictEqual((await t.box.list({ brief: true })).waiting, [], 'la pastille n\'en parle pas');
  // Mes Dépenses débranchée : le compte se lit quand même
  const off = t.client.status;
  t.client.status = () => ({ connected: false });
  assert.strictEqual((await t.box.list()).waiting.length, 3);
  t.client.status = off;
  const good = t.bank.waiting;
  t.bank.waiting = async () => { throw new Error('illisible'); };
  assert.deepStrictEqual(await t.box.list(), before, 'illisible : le compte se montre quand même');
  t.bank.waiting = good;
  t.clock.t += 2 * 864e5;
  assert.deepStrictEqual((await t.box.list()).waiting, [], 'lue il y a plus de deux jours');
  t.bank.lastRead = t.clock.t;
  t.bank.state = 'expired';
  assert.deepStrictEqual((await t.box.list()).waiting, [], 'accord fini : plus rien ne la mettrait à jour');
  t.stop();
}

async function firstTime() {
  // trois mois d'opérations, presque toutes déjà dans Mes Dépenses : une ligne, pas des centaines de cartes
  const ops = Array.from({ length: 230 }, (_, i) => op('LUNOR', 10 + i / 100, ymd(i % 90)));
  const t = await setup({ ops: [...ops, op('BAR DU COIN', 7.5, ymd(2))], shops: [{ word: 'lunor', name: 'Lunor', category: 'Loisirs' }], expenses: ops.map((o, i) => spent('e' + i, 'Lunor', -o.amount, i % 90)) });
  const l = await t.box.list();
  assert.ifError(l.error);
  assert.deepStrictEqual([l.connected, l.there, l.cards.length, l.likely.length, l.income.length, l.older], [true, 230, 1, 0, 0, 0]);
  assert.strictEqual(l.cards[0].merchant, 'Bar du Coin');
  assert.deepStrictEqual([l.cards[0].category, l.cards[0].guessed, l.cards[0].categoryWhy], ['Loisirs', true, 'd\'après le nom'], 'toujours choisie d\'avance, et dite devinée');
  assert.strictEqual(t.db.asked, 231);
  assert.deepStrictEqual(t.db.refs, {}, 'rien d\'écrit dans Mes Dépenses sans un clic');
  // les opérations ne repartent vers Mes Dépenses que s'il y a du nouveau : ni avec le temps, ni à chaque dessin
  const sent = () => t.db.seen.filter((x) => x.url === '/api/bank').length;
  const first = sent();
  for (let i = 0; i < 4; i++) { t.clock.t += 10 * 60e3; assert.strictEqual((await t.box.list()).cards.length, 1); }
  assert.strictEqual(sent(), first, 'rien de neuf : rien ne repart');
  t.bank.list.push(op('NOUVEAU', 3, ymd(1)));
  const both = await Promise.all([t.box.list(), t.box.list()]); // la liste et la pastille ensemble
  assert.deepStrictEqual(both.map((x) => x.cards.length), [2, 2]);
  assert.strictEqual(sent(), 2 * first, 'une nouvelle opération : une seule fois');
  t.db.expenses.push(spent('neuve', 'Nouveau', 3, 1));
  t.clock.t += 10 * 60e3;
  assert.strictEqual((await t.box.list()).likely.length, 1, 'une dépense ajoutée là-bas est vue');
  assert.strictEqual(sent(), 3 * first);
  // Mes Dépenses en échec : pas redemandé à chaque dessin, mais au clic oui
  t.db.bankFail = true;
  t.bank.list.push(op('ENCORE', 4, ymd(1)));
  for (let i = 0; i < 4; i++) assert((await t.box.list()).error);
  assert.strictEqual(sent(), 3 * first + 1);
  t.db.bankFail = false;
  assert.ifError((await t.box.list({ fresh: true })).error);
  // débranchée : plus une seule demande
  {
    const out = await setup({ ops: [op('SEULE', 5, ymd(1))] });
    out.client.disconnect();
    out.db.seen.length = 0;
    await out.box.list({ fresh: true });
    await out.box.list();
    assert.deepStrictEqual(out.db.seen, []);
    out.stop();
  }
  t.bank.list.length = 231;
  // retenues, même après un redémarrage
  const { box } = t.boot();
  assert.strictEqual((await box.list({ fresh: true })).there, 230);
  t.stop();
}

// « Relier à ma banque » : jamais sans clic, un seul clic pour toutes, une coupure se reprend sans rien refaire
async function linkMany() {
  const ops = Array.from({ length: 190 }, (_, i) => op('LUNOR', 10 + i / 100, ymd(i % 80)));
  const t = await setup({ ops, shops: [{ word: 'lunor', name: 'Lunor', category: 'Loisirs' }], expenses: ops.map((o, i) => spent('e' + i, 'Lunor', -o.amount, i % 80)) });
  const id = (n) => 'lien-' + String(n).padStart(20, '0');
  const pairs = (l) => l.link.sure.map((x) => ({ key: x.key, to: x.to.id }));
  let l = await t.box.list();
  assert.deepStrictEqual([l.there, l.loose, l.link.sure.length, l.link.doubt.length, l.linking, Object.keys(t.db.refs).length], [190, 190, 190, 0, undefined, 0]);
  const before = JSON.stringify(t.db.expenses);
  t.db.failAt = 61; // Mes Dépenses demande une pause au milieu
  const items = pairs(l);
  for (const box of [t.box]) {
    box.linkWaitMs = 0;
    await assert.rejects(box.linkSome({ id: 'x', items }), refused(400));
    await assert.rejects(box.linkSome({ id: id(1), items: [] }), refused(400));
    const [x, y] = await Promise.all([box.linkSome({ id: id(1), items }), box.linkSome({ id: id(1), items })]);
    assert.deepStrictEqual([x.total, y.total], [190, 190], 'double appui : un seul départ');
    await assert.rejects(box.linkSome({ id: id(2), items }), refused(409, /déjà en train/));
    await box.linked;
  }
  assert.strictEqual(Object.keys(t.db.refs).length, 60);
  l = await t.box.list();
  assert.deepStrictEqual([l.there, l.loose, l.linking.done, l.linking.left], [190, 130, 60, 130]);
  assert.match(l.linking.why, /pause/);
  // Cortex redémarré : le lot dit ce qui reste ; une dépense supprimée entre-temps est laissée
  const { box } = t.boot();
  box.linkWaitMs = 0;
  l = await box.list();
  assert.deepStrictEqual([l.loose, l.link.sure.length], [130, 130]);
  const gone = ops.find((o) => !t.db.refs[o.ref]);
  t.db.expenses.splice(t.db.expenses.findIndex((k) => k.amount === -gone.amount), 1);
  t.db.links = 0;
  await box.linkSome({ id: id(3), items: pairs(l) });
  await box.linked;
  assert.deepStrictEqual([t.db.links, Object.keys(t.db.refs).length], [129, 189], 'seulement ce qui restait');
  l = await box.list({ fresh: true });
  assert.deepStrictEqual([l.there, l.link.sure.length, l.linking.done, l.linking.left, l.linking.why, l.cards.length + l.likely.length], [190, 0, 129, 1, null, 0], 'supprimée dans l\'appli : pas reproposée');
  assert.strictEqual(JSON.stringify(t.db.expenses), JSON.stringify(JSON.parse(before).filter((k) => k.amount !== -gone.amount)), 'rien d\'ajouté, rien de changé');
  t.stop();
}

// deux cafés au même prix, un seul dans Mes Dépenses : le second est proposé, jamais pris pour le premier
async function twins() {
  const [a, b] = [op('LUNOR', 2.5, ymd(3)), op('LUNOR', 2.5, ymd(3))];
  const t = await setup({ ops: [a, b], shops: [{ word: 'lunor', name: 'Lunor', category: 'Loisirs' }], expenses: [spent('E1', 'Lunor', 2.5, 3)] });
  for (let i = 0; i < 3; i++) {
    const l = await t.box.list({ fresh: true });
    assert.deepStrictEqual([l.there, l.cards.length + l.likely.length], [1, 1], 'lecture ' + i);
  }
  // même si l'appli les confond (deux demandes) : une question, pas un silence
  const real = t.box.app.check.bind(t.box.app);
  t.box.app.check = async (ops) => new Map([...await real(ops)].map(([k, x]) => [k, { ...x, status: 'there', linked: false, id: 'E1', like: { id: 'E1', desc: 'Lunor', amount: 2.5, date: ymd(3), category: 'Loisirs' } }]));
  const l = await t.box.list({ fresh: true });
  assert.deepStrictEqual([l.there, l.likely.length], [1, 1]);
  t.stop();
}

// une dépense rangée garde son mail à portée
async function mailOfRow() {
  const t = await setup({ ops: [op('PAYPAL VELTA', 31.42, ymd(4), { ref: 'v' })], mails: [bill('Velta', 31.42, 5)] });
  await t.box.list();
  await t.box.send('v', { desc: 'Velta', category: 'Loisirs' });
  const [r] = (await t.box.list()).rows;
  assert.deepStrictEqual([r.state, Boolean(r.mail.id)], ['there', true]);
  assert.match(r.mail.subject, /^Votre facture Velta/);
  const { seenHtml } = require(repo + '/public/spend-account.js');
  assert(seenHtml(r).includes(`data-note="${r.mail.id.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`));
  t.stop();
}
async function mailAndDates() {
  const bar = op('LE COMPTOIR', 18, ymd(3));
  const shop = op('PAYPAL VELTA', 31.42, ymd(4));
  const debit = { ...op('TELEFIB', 9.99, null), label: 'PRELEVEMENT DE TELEFIB REF : AB12', bookedOn: ymd(5) };
  const at = (d, h) => new Date(`${d}T${h}:00:00`).toISOString();
  const t = await setup({
    ops: [bar, shop, debit], mails: [bill('Velta', 31.42, 5), bill('Mirvo', 55, 2), bill('Quivel', 66, 25)], shops: [{ word: 'comptoir', name: 'Le Comptoir', category: 'Loisirs', share: 2 }],
    events: [{ id: 'E1', title: 'Bar avec Zoé', start: at(ymd(5), 20), end: at(ymd(5), 23) }],
  });
  assert.strictEqual((await t.spending.list()).cards.length, 3, 'avant la première réponse de Mes Dépenses : les mails comme avant');
  const l = await t.box.list();
  const by = Object.fromEntries(l.cards.map((c) => [c.key, c]));
  assert.deepStrictEqual([by[bar.ref].date, by[bar.ref].bank.paidOn, by[bar.ref].bank.bookedOn], [ymd(3), ymd(3), bar.bookedOn]);
  assert.strictEqual(by[bar.ref].bank.agenda.near.title, 'Bar avec Zoé', 'l\'agenda dit un autre jour : une question, la carte reste');
  assert.deepStrictEqual([by[bar.ref].shared, by[bar.ref].suggest.part, by[bar.ref].decide], [false, 9, 'part'], 'la part est proposée, jamais appliquée seule');
  assert.deepStrictEqual([by[debit.ref].date, by[debit.ref].bank.paidOn, by[debit.ref].bank.agenda], [ymd(5), null, null], 'pas de vraie date : la date de la banque, et l\'agenda se tait');
  const { mail } = by[shop.ref].bank;
  assert.strictEqual(mail.sure?.merchant, 'Velta');
  assert.strictEqual(by[shop.ref].merchant, 'Velta', 'le nom du mail plutôt que celui du relevé');
  // la banque fait foi : le mail relié n'a plus sa carte, celui de deux jours attend, celui de 25 jours est d'avant la banque
  const m = await t.spending.list();
  assert.deepStrictEqual([m.cards.map((c) => c.merchant), m.waiting.map((c) => c.merchant)], [['Quivel'], ['Mirvo']]);
  assert.deepStrictEqual(m.offBank, [], 'avant la première opération lue : comme sans banque');
  // la période est lue, sans débit : la banque fait foi, il sort de la file et de la pastille, et reste consultable
  t.clock.t += 22 * 864e5;
  t.bank.list.push(op('ZEPHYR', 3.3, ymd(40)));
  let later = await t.spending.list();
  assert.deepStrictEqual([later.cards, later.likely, later.waiting, later.older], [[], [], [], 0]);
  assert.deepStrictEqual(later.offBank.map((c) => [c.merchant, c.amount, c.date]), [['Mirvo', 55, ymd(2)], ['Quivel', 66, ymd(25)]]);
  assert.ok(later.offBank.every((c) => c.key && c.mail));
  assert.deepStrictEqual(Object.keys(t.spending.state.mails), [], 'rien n\'est ignoré à sa place');
  // la banque n'a pas été relue depuis : on ne peut pas dire « pas sur ton compte »
  t.bank.lastRead = t.clock.t - 22 * 864e5;
  later = await t.spending.list();
  assert.deepStrictEqual([later.offBank.map((c) => c.merchant), later.waiting.map((c) => c.merchant)], [['Quivel'], ['Mirvo']]);
  t.bank.lastRead = null;
  // illisible un moment : rien ne revient dans la file
  t.bank.fail = 'La banque est verrouillée.';
  later = await t.spending.list();
  assert.deepStrictEqual([later.cards.length, later.offBank.length, later.waiting.length], [0, 0, 3]);
  t.bank.fail = null;
  // ajoutable au clic, même vieux de plus de deux mois
  t.clock.t += 60 * 864e5;
  const off = (await t.spending.list()).offBank.find((c) => c.merchant === 'Quivel');
  await t.box.propose(off.key);
  later = await t.spending.list();
  assert.deepStrictEqual([later.cards.map((c) => c.merchant), later.offBank.map((c) => c.merchant)], [['Quivel'], ['Mirvo']]);
  delete t.box.state.early[off.key];
  t.clock.t -= 82 * 864e5;
  // « Proposer maintenant »
  const w = (await t.spending.list()).waiting[0];
  await t.box.propose(w.key);
  assert((await t.spending.list()).cards.some((c) => c.key === w.key));
  // le mail retiré, puis choisi à la main, puis gardé après un redémarrage
  await t.box.setMail(shop.ref, { not: [mail.sure.key] });
  let card = (await t.box.list()).cards.find((c) => c.key === shop.ref);
  assert.deepStrictEqual([card.bank.mail.sure, card.bank.mail.maybe], [null, []]);
  const pick = await t.box.mailChoices(shop.ref);
  assert.strictEqual(pick[0].merchant, 'Velta');
  await t.box.setMail(shop.ref, { key: pick[0].key });
  card = (await t.boot().box.list()).cards.find((c) => c.key === shop.ref);
  assert.strictEqual(card.bank.mail.sure.by, 'user');
  await assert.rejects(t.box.setMail(shop.ref, { key: 'mail:rien' }), refused(404));
  t.stop();
}

// un virement se lit ; ce que Mes Dépenses sait déjà passe avant, et le rapprochement garde le texte brut
async function names() {
  const pay = { ref: 'v1', label: 'VIREMENT A MLE LINA DORVAL COURSES DU WEEK END', amount: -27.4, bookedOn: ymd(2), paidOn: null };
  const known = { ref: 'v2', label: 'VIREMENT A MR OSCAR VELIN LOYER', amount: -300, bookedOn: ymd(3), paidOn: null };
  const t = await setup({ ops: [pay, known, op('A B C D BREST', 2.1, ymd(4))], shops: [{ word: 'oscar', name: 'Loyer coloc', category: 'Autre' }] });
  const l = await t.box.list();
  const by = Object.fromEntries(l.cards.map((c) => [c.amount, c]));
  assert.deepStrictEqual([by[27.4].merchant, by[27.4].desc, by[27.4].bank.memo, by[27.4].bank.label], ['Virement à Lina Dorval', 'Virement à Lina Dorval', 'Courses du week end', pay.label]);
  assert.deepStrictEqual([by[300].merchant, by[300].bank.memo], ['Loyer coloc', 'Loyer']);
  assert.strictEqual(by[2.1].merchant, 'ABCD Brest');
  assert.strictEqual(t.box.nameFor('v1'), 'Virement à Lina Dorval');
  t.stop();
}

// ce qu'une carte sait avant la réponse : catégorie, « déjà là ou pas » et l'heure de lecture, montant entré et sorti
async function before() {
  const out = { ref: 'o1', label: 'VIREMENT A MLE LINA DORVAL', amount: -300, bookedOn: ymd(4), paidOn: null };
  const back = { ref: 'i1', label: 'VIREMENT DE MLE LINA DORVAL', amount: 300, bookedOn: ymd(4), paidOn: null };
  const t = await setup({ ops: [out, back, op('LE BISTROT', 18.4, ymd(3)), op('ZEPHYR', 25, ymd(2)), op('LUNOR', 9, ymd(1))], shops: [{ word: 'lunor', name: 'Lunor', category: 'Abonnements' }], expenses: [{ ...spent('E1', 'Zephyr', 25, 200), category: 'Transport' }] });
  t.db.categories.push({ id: 'c9', name: 'Virements internes', icon: '', budget: null });
  const l = await t.box.list();
  const by = Object.fromEntries([...l.cards, ...l.income].map((c) => [(c.income ? '+' : '') + c.amount, c]));
  assert.strictEqual(l.readAt, t.clock.t);
  const cat = (k) => [by[k].category, by[k].categoryFrom, by[k].guessed];
  assert.deepStrictEqual([cat('9'), cat('18.4'), cat('25'), cat('+300')], [['Abonnements', 'app', false], ['Alimentation', 'rule', true], ['Transport', 'past', true], ['Revenus', 'app', true]]);
  assert([...l.cards, ...l.income].every((c) => c.category), 'jamais « Choisir… »');
  assert.deepStrictEqual([by['18.4'].proof.count, by['18.4'].proof.text.replace(/\s/g, ' ')], [0, 'Aucune dépense de 18,40 € dans Mes Dépenses']);
  assert.deepStrictEqual([by['25'].proof.count, by['25'].proof.same[0].id, by['25'].maybe.length], [1, 'E1', 0], 'même montant il y a 200 jours : dit, sans en faire un doute');
  assert.deepStrictEqual([by['300'].bank.mirror.ref, by['+300'].bank.mirror.ref, by['300'].bank.mirror.income, by['9'].bank.mirror], ['i1', 'o1', true, null]);
  // Mes Dépenses ne répond plus : l'erreur, aucune conclusion
  t.app.server.closeAllConnections(); t.app.server.close();
  const down = await t.box.list({ fresh: true });
  assert(down.error && !down.cards.length && !down.readAt, JSON.stringify(down));
  t.stop();
}

// « On t'a déjà remboursé ? » : payé − reçu, et une rentrée ne compte jamais deux fois
async function received() {
  const v = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });
  const villa = v('v', 'VIREMENT A VILLA DES PINS SARL', -900, 2);
  const other = v('w', 'VIREMENT A SARL DUPIN', -400, 1);
  const ins = [v('a', 'VIREMENT DE MLE LINA DORVAL VILLA', 300, 20), v('b', 'VIREMENT DE MR OSCAR VELIN', 200, 15), v('c', 'VIREMENT DE CAF DU NORD', 150, 10), v('d', 'VIREMENT DE MR ANTON BRISE', 77, 9), v('z', 'VIREMENT DE SARL DUPIN', 5000, 9)];
  const t = await setup({ ops: [villa, other, ...ins], shops: [{ word: 'caf', name: 'CAF', category: 'Revenus' }], expenses: [{ ...spent('R1', 'CAF', 150, 10), category: 'Revenus' }, { ...spent('R2', 'Anniversaire', 77, 8), category: 'Revenus' }] });
  await t.box.list();
  await t.box.ignore('b');
  const inc = await t.box.incomes('v');
  assert.deepStrictEqual(inc.map((x) => [x.ref, x.state, x.free]).sort(), [['a', 'new', true], ['b', 'ignored', true], ['c', 'there', false], ['d', 'new', true]], 'plus que le montant payé : pas proposée');
  const sum = await t.box.share('v', { refs: ['a', 'b'], typed: '100,50' });
  assert.deepStrictEqual([sum.paid, sum.received, sum.share, sum.text.replace(/\s/g, ' ')], [900, 600.5, 299.5, '900,00 € payés − 600,50 € reçus = 299,50 € pour toi']);
  // refus : déjà notée, peut-être notée, trop, rien, illisible, une dépense
  await assert.rejects(t.box.share('v', { refs: ['c'] }), refused(409, /déjà notée.*deux fois/));
  await assert.rejects(t.box.share('v', { refs: ['d'] }), (e) => e.status === 409 && e.maybe[0].id === 'R2');
  assert.strictEqual((await t.box.share('v', { refs: ['d'], apart: ['R2'] })).share, 823);
  await assert.rejects(t.box.share('w', { refs: ['a', 'b'] }), refused(400, /plus que/));
  await assert.rejects(t.box.share('v', {}), refused(400, /Choisis/));
  await assert.rejects(t.box.share('v', { typed: '12.345' }), refused(400, /pas clair/));
  await assert.rejects(t.box.share('v', { refs: ['w'] }), refused(404));
  await assert.rejects(t.box.share('a', { typed: 5 }), refused(400));
  assert.deepStrictEqual((await t.box.share('v', { typed: 150 })).noted.map((x) => x.id), ['R1'], 'tapé, et une rentrée de ce montant est déjà notée : dit');
  const f = { desc: 'Villa', category: 'Loisirs', shared: true, myShare: 1 };
  await assert.rejects(t.box.send('v', { ...f, received: { typed: 150 } }), (e) => e.status === 409 && e.maybe[0].id === 'R1');
  // refusée net par l'appli : les rentrées redeviennent ce qu'elles étaient
  t.db.fail = 400;
  await assert.rejects(t.box.send('v', { ...f, received: { refs: ['a', 'b'] } }));
  assert.deepStrictEqual((await t.box.incomes('v')).filter((x) => x.free).map((x) => x.state).sort(), ['ignored', 'new', 'new']);
  // sans réponse : gardées, même après un redémarrage, et jamais proposées comme revenu pendant ce temps
  Object.assign(t.db, { fail: 'drop', dropAgain: 'drop' });
  await assert.rejects(t.box.send('v', { ...f, received: { refs: ['a', 'b'] } }), (e) => e.unsure);
  Object.assign(t, t.boot());
  assert(!(await t.box.list()).income.some((c) => c.key === 'a'));
  await assert.rejects(t.box.send('a', { desc: 'x', category: 'Revenus' }), refused(409, /réduit déjà ta part/));
  await assert.rejects(t.box.share('w', { refs: ['a'] }), refused(409, /autre dépense/));
  // réessayée avec une seule rentrée : l'autre redevient libre
  const r = await t.box.send('v', { ...f, received: { refs: ['a'] } });
  assert.deepStrictEqual([r.expense.amount, r.expense.myShare], [900, 600], 'la part vient du calcul, jamais de l\'écran');
  assert.deepStrictEqual((await t.box.incomes('w')).map((x) => [x.ref, x.state]).sort(), [['a', 'used'], ['b', 'used'], ['c', 'there'], ['d', 'new']].map((x) => (x[0] === 'b' ? ['b', 'new'] : x)));
  assert.strictEqual(t.db.expenses.filter((e) => e.desc === 'Villa').length, 1);
  assert((await t.box.list()).income.some((c) => c.key === 'b') && !(await t.box.list()).income.some((c) => c.key === 'a'));
  // l'essai d'avant était arrivé, avec d'autres rentrées : ce sont les siennes qui restent prises
  Object.assign(t.db, { fail: 'lost' });
  const call = t.client.call.bind(t.client);
  let cut = 0;
  t.client.call = async (m, p, b) => { if (b?.action === 'add' && ++cut > 1) throw Object.assign(new Error('coupé'), { status: 502 }); return call(m, p, b); };
  await assert.rejects(t.box.send('w', { desc: 'Dupin', category: 'Loisirs', received: { refs: ['b'] } }), (e) => e.unsure);
  t.client.call = call;
  const again = await t.box.send('w', { desc: 'Dupin', category: 'Loisirs', received: { refs: ['d'], apart: ['R2'] } });
  assert.deepStrictEqual([again.already, again.differs, again.expense.myShare], [true, true, 200]);
  const left = (await t.box.list()).income.map((c) => c.key);
  assert(!left.includes('b') && !left.includes('a'), left.join());
  t.stop();
}

// une rentrée déjà notée en « Remboursements reçus » : Mes Dépenses ne la compte pas dans le budget, donc elle peut réduire ta part ;
// en « Revenus », non. Une seule fois, et elle reste reliée à sa ligne de l'appli
async function refundsNoted() {
  const v = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });
  const ops = [v('v', 'VIREMENT A VILLA DES PINS SARL', -900, 2), v('w', 'VIREMENT A SARL DUPIN', -400, 1), v('a', 'VIREMENT DE MLE LINA DORVAL', 300, 20), v('b', 'VIREMENT DE MR OSCAR VELIN', 200, 15), v('d', 'VIREMENT DE MR ANTON BRISE', 77, 9)];
  const back = (id, desc, amount, ago, category = 'Remboursements reçus') => ({ ...spent(id, desc, amount, ago), category });
  const t = await setup({ ops, shops: [{ word: 'dorval', name: 'Dorval', category: 'Remboursements reçus' }, { word: 'velin', name: 'Velin', category: 'Revenus' }],
    expenses: [back('R1', 'Dorval', 300, 20), back('R2', 'Velin', 200, 15, 'Revenus'), back('R3', 'Anniversaire', 77, 8)] });
  t.db.categories.push({ id: 'rr', name: 'Remboursements reçus', icon: '', color: '#888', budget: null });
  await t.box.list({ fresh: true });
  const seen = async (ref) => Object.fromEntries((await t.box.incomes(ref)).map((x) => [x.ref, [x.state, x.free]]));
  assert.deepStrictEqual(await seen('v'), { a: ['there', true], b: ['there', false], d: ['new', true] });
  assert.deepStrictEqual([(await t.box.share('v', { refs: ['a'] })).share, (await t.box.share('v', { refs: ['a', 'd'] })).share], [600, 523], 'd ressemble à R3, un remboursement : rien à demander');
  await assert.rejects(t.box.share('v', { refs: ['a', 'b'] }), refused(409, /déjà notée.*deux fois.*« Remboursements reçus »/));
  assert.deepStrictEqual([(await t.box.share('v', { typed: 300 })).noted, (await t.box.share('v', { typed: 200 })).noted.map((x) => x.id)], [[], ['R2']]);
  const f = { desc: 'Villa', category: 'Loisirs', shared: true };
  // refusée net : elle redevient libre, et reste reliée
  t.db.fail = 400;
  await assert.rejects(t.box.send('v', { ...f, received: { refs: ['a'] } }));
  assert.deepStrictEqual([(await seen('w')).a, t.box.state.marks.a.id], [['there', true], 'R1']);
  t.db.fail = null;
  const r = await t.box.send('v', { ...f, received: { refs: ['a'] } });
  assert.deepStrictEqual([r.expense.amount, r.expense.myShare, t.db.expenses.filter((e) => e.id === 'R1').length], [900, 600, 1]);
  // jamais deux fois, même après un redémarrage
  Object.assign(t, t.boot());
  await t.box.list();
  assert.deepStrictEqual([(await seen('w')).a, t.box.spentAs('a')], [['used', false], 'R1']);
  await assert.rejects(t.box.share('w', { refs: ['a'] }), refused(409, /autre dépense/));
  // supprimée de l'appli et proposée de nouveau : elle réduit toujours la part, donc pas un revenu
  t.db.expenses = t.db.expenses.filter((e) => e.id !== 'R1');
  t.db.refs = Object.fromEntries(Object.entries(t.db.refs).filter(([, id]) => id !== 'R1'));
  await t.box.again('a');
  assert(!(await t.box.list({ fresh: true })).income.some((c) => c.key === 'a'));
  // rangée depuis en « Revenus » : regardé au moment de l'envoi
  t.db.expenses.find((e) => e.id === 'R3').category = 'Revenus';
  await assert.rejects(t.box.send('w', { ...f, desc: 'Dupin', received: { refs: ['d'] } }), (e) => e.status === 409 && e.maybe[0].id === 'R3');
  t.stop();
}

// l'argent venu d'un autre de ses comptes, sa catégorie changée sur la ligne, ce que dit un groupe
async function inside() {
  const wire = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });
  const ops = [
    op('GITE DU LAC', 300, ymd(4), { ref: 'pay' }), wire('own', 'VIREMENT DE COMPTE BLEU', 300, 2), // débité deux jours après
    wire('out', 'VIREMENT A LIVRET BLEU', -80, 6), wire('in', 'VIREMENT DE LIVRET BLEU', 80, 6),
    op('LUNOR', 9, ymd(1), { ref: 'lunor' }), op('ORBAN', 80, ymd(8), { ref: 'grp' }),
    wire('to', 'VIREMENT A M. NOE INVENTE', -61, 9), wire('from', 'VIREMENT DE COMPTE VERT', 61, 9), op('MIRVO', 45, ymd(10), { ref: 'buy' }), wire('own2', 'VIREMENT DE LIVRET BLEU', 45, 10), wire('zoe', 'VIREMENT DE MME ZOE INVENTEE', 40, 5),
  ];
  const t = await setup({ ops, shops: [{ word: 'lunor', name: 'Lunor', category: 'Loisirs' }] });
  const card = async (k) => { const l = await t.box.list(); assert.ifError(l.error); return [...l.cards, ...l.likely, ...l.income].find((c) => c.key === k); };
  const row = async (k) => (await t.box.list()).rows.find((r) => r.ref === k);
  // sans la catégorie dans l'appli : mise de côté avec sa raison, rien ne part, et ça se reprend
  let c = await card('own');
  assert.deepStrictEqual([c.decide, c.inside, (await card('pay')).decide === 'mirror'], ['inside', null, false]);
  await t.box.ignore('own', 'inside');
  assert.deepStrictEqual([(await row('own')).state, (await row('own')).why, t.db.expenses.length], ['ignored', 'inside', 0]);
  assert.strictEqual((await t.box.list()).ignored[0].why, 'inside');
  assert((await card('pay')), 'le paiement reste à ajouter');
  await t.box.undoIgnore('own');
  assert.strictEqual((await row('own')).state, 'new');
  await t.box.ignore('own', 'n\'importe quoi');
  assert.strictEqual((await row('own')).why, undefined);
  await t.box.undoIgnore('own');
  // avec elle : notée dedans, et le paiement reste une vraie dépense
  t.db.categories.push({ id: 'c9', name: 'Virements internes', icon: '', budget: null });
  t.clock.t += 5 * 60e3;
  await t.box.list({ fresh: true });
  c = await card('own');
  assert.deepStrictEqual([c.decide, c.inside, c.category], ['inside', 'Virements internes', 'Revenus']);
  assert.strictEqual((await t.box.incomes('pay')).at(-1).ref, 'own', 'son propre argent : proposé en dernier comme remboursement');
  await t.box.send('own', { desc: 'Compte bleu', category: c.inside });
  await t.box.send('pay', { desc: 'Gîte', category: 'Loisirs' });
  assert.deepStrictEqual(t.db.expenses.map((e) => [e.amount, e.category]), [[300, 'Virements internes'], [300, 'Loisirs']]);

  // l'autre moitié : un virement vers un livret pose la même question, avant ou après la réponse sur la rentrée
  c = await card('out');
  assert.deepStrictEqual([c.decide, c.bank.saves, c.inside], ['inside', true, 'Virements internes']);
  await t.box.ignore('in', 'inside');
  assert.deepStrictEqual([(await row('in')).state, (await row('out')).state, (await card('out')).decide], ['ignored', 'new', 'inside']);
  await t.box.undoIgnore('in');
  // vers un autre de ses comptes, sans le mot livret : seulement après son « Oui » ; un achat du même prix reste une dépense
  assert.strictEqual((await card('to')).decide, 'category', 'avant sa réponse, rien ne le dit');
  await t.box.send('from', { desc: 'Compte vert', category: 'Virements internes' });
  c = await card('to');
  assert.deepStrictEqual([c.decide, c.bank.saves, c.bank.mirror.inside], ['inside', undefined, true]);
  await t.box.send('own2', { desc: 'Livret', category: 'Virements internes' });
  assert.notStrictEqual((await card('buy')).decide, 'inside', 'un vrai achat payé avec l\'épargne');
  // une catégorie à lui pour son épargne : rien à demander
  await t.box.setCategory('out', 'Loisirs');
  assert.strictEqual((await card('out')).decide, null, 'choisie par lui');
  await t.box.setCategory('out', 'Alimentation');
  delete t.box.state.cats.out;
  await t.box.send('out', { desc: 'Livret bleu', category: 'Virements internes' });
  assert.deepStrictEqual([t.db.expenses.at(-1).category, (await row('in')).state, (await card('in')).decide], ['Virements internes', 'new', 'inside']);

  // la catégorie changée sur la ligne : gardée, et partie avec elle
  await assert.rejects(t.box.setCategory('lunor', 'Inconnue'), refused(404));
  await assert.rejects(t.box.setCategory('lunor', 'Revenus'), refused(400));
  await assert.rejects(t.box.setCategory('zoe', 'Loisirs'), refused(400));
  await t.box.setCategory('lunor', 'Transport');
  c = await card('lunor');
  assert.deepStrictEqual([c.category, c.picked, c.guessed, c.decide], ['Transport', true, false, null]);
  await t.box.setCategory('in', 'Virements internes');
  assert.deepStrictEqual([(await card('in')).category, (await card('in')).decide], ['Virements internes', null], 'déjà répondu : plus de question');
  assert(!fs.readFileSync(path.join(t.dir, 'bank-cards.json'), 'utf8').includes('Transport'), 'chiffré');
  t.box = t.boot().box;
  assert.strictEqual((await card('lunor')).category, 'Transport', 'après un redémarrage aussi');
  await t.box.send('lunor', { desc: 'Lunor', category: 'Transport' });
  assert.deepStrictEqual(t.box.state.cats, { in: 'Virements internes' });

  // un groupe : la part redemandée juste avant, et prévenu après
  let part = 12.5;
  const joined = [];
  t.box.hintFor = async (o) => (o.ref === 'grp' ? { id: 'g', name: 'Lac', people: 4, total: 300, myShare: part, already: 0, why: 'x' } : null);
  t.box.joinGroup = async (id, o) => { joined.push([id, o.ref, o.amount]); throw new Error('cassé'); };
  c = await card('grp');
  assert.deepStrictEqual([c.hint.part, c.decide], [12.5, 'part']);
  part = 5;
  const f = { desc: 'Orban', category: 'Loisirs', shared: true, myShare: 12.5, sharedWith: 'Lac', hint: 'g' };
  await assert.rejects(t.box.send('grp', f), refused(409, /a changé/));
  await assert.rejects(t.box.send('grp', { ...f, hint: 'autre' }), refused(409));
  part = 0;
  await assert.rejects(t.box.send('grp', { ...f, myShare: 5 }), refused(409));
  assert.deepStrictEqual([joined, t.db.expenses.length], [[], 6], 'rien n\'est parti');
  await t.box.send('grp', { ...f, myShare: 0 });
  assert.deepStrictEqual([joined, t.db.expenses.at(-1).myShare, t.db.expenses.at(-1).sharedWith], [[['g', 'grp', 80]], 0, 'Lac']);
  await t.box.ignore('zoe', 'refund');
  assert.strictEqual((await row('zoe')).why, 'refund');
  t.stop();
}

// « Mon compte » : toutes les opérations gardées, chacune avec son état ; rien n'est conclu sans Mes Dépenses
async function account() {
  const day = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });
  const ops = [
    op('LUNOR', 9, ymd(1), { ref: 'new' }), op('ZEPHYR', 25, ymd(2), { ref: 'there' }), op('SORBO', 12, ymd(3), { ref: 'like' }), op('MIRVO', 6.5, ymd(4), { ref: 'ign' }),
    day('out', 'VIREMENT A LIVRET BLEU', -500, 5), day('in', 'VIREMENT DE LIVRET BLEU', 500, 5), day('pay', 'VIREMENT DE MME INVENTEE', 40, 6),
    op('QUIVEL', 4.4, ymd(7), { ref: 'twin1' }), op('QUIVEL', 4.4, ymd(10), { ref: 'twin2' }), op('ORBAN', 80, ymd(8), { ref: 'grp' }), op('VIEUX', 3, ymd(75), { ref: 'old' }), op('XQZW', 7, ymd(9), { ref: 'odd' }),
  ];
  const t = await setup({
    ops, shops: [{ word: 'zephyr', name: 'Zephyr', category: 'Transport' }, { word: 'lunor', name: 'Lunor', category: 'Loisirs' }],
    expenses: [{ ...spent('E1', 'Zephyr', 25, 2), category: 'Transport', myShare: 10, sharedWith: 'Zoé' }, spent('E2', 'Pizza', 12, 3)],
  });
  const asked = [];
  t.box.hintFor = async (o) => { asked.push(o); if (o.ref === 'in') throw new Error('cassé'); return o.ref === 'grp' ? { id: 7, name: 'Week-end', people: 4, total: 200, myShare: 50, already: 20, why: 'le même nom' } : null; };
  await t.box.list();
  await t.box.ignore('ign');
  let l = await t.box.list();
  assert.ifError(l.error);
  let by = Object.fromEntries(l.rows.map((r) => [r.ref, r]));
  const states = () => Object.fromEntries(l.rows.map((r) => [r.ref, r.state]));
  assert.deepStrictEqual(states(), { new: 'new', there: 'there', like: 'likely', ign: 'ignored', out: 'new', in: 'new', pay: 'new', twin1: 'new', twin2: 'new', grp: 'new', odd: 'new' });
  assert.deepStrictEqual([l.oldRows, l.rows.map((r) => r.date).join() === l.rows.map((r) => r.date).sort().reverse().join()], [1, true], 'les plus récentes d\'abord');
  assert.deepStrictEqual([by.there.name, by.there.category, by.there.expense.myShare, by.new.category], ['Zephyr', 'Transport', 10, 'Loisirs']);
  assert.deepStrictEqual([by.out.mirror.ref, by.in.mirror.ref, by.out.mirror.name, by.new.mirror], ['in', 'out', by.in.name, null]);
  // ce qui se décide sur la carte, ce qui s'ajoute d'un clic
  const cards = Object.fromEntries([...l.cards, ...l.likely, ...l.income].map((c) => [c.key, c]));
  assert.deepStrictEqual(['new', 'like', 'out', 'in', 'pay', 'twin1', 'twin2', 'grp', 'odd'].map((k) => cards[k].decide), [null, 'maybe', 'inside', 'inside', null, 'category', 'category', 'part', 'category']);
  // le groupe : demandé avec ce que la banque dit, seulement ce qui reste à compter, une panne n'enlève pas la carte
  assert.deepStrictEqual(asked.find((o) => o.ref === 'grp'), { ref: 'grp', name: 'Orban', memo: '', label: ops[9].label, amount: 80, income: false, date: ymd(8) });
  assert.deepStrictEqual([cards.grp.hint.id, cards.grp.hint.part, cards.grp.shared, cards.in.hint], ['7', 30, false, null]);
  assert(!(await t.box.list({ brief: true })).rows.length, 'la pastille : les cartes seulement');
  assert.deepStrictEqual([(await t.box.list({ all: true })).rows.length, (await t.box.list({ all: true })).oldRows], [12, 0]);
  // deux achats identiques à quelques jours : l'un ajouté, l'autre reste à ajouter
  await t.box.send('twin1', { desc: 'Quivel', category: 'Loisirs' });
  l = await t.box.list();
  by = Object.fromEntries(l.rows.map((r) => [r.ref, r]));
  assert.deepStrictEqual([by.twin1.state, by.twin1.category, by.twin2.state], ['there', 'Loisirs', 'new']);
  // une rentrée qui réduit une part : dite avec sa dépense
  await t.box.send('grp', { desc: 'Orban', category: 'Loisirs', received: { refs: ['pay'] } });
  l = await t.box.list();
  by = Object.fromEntries(l.rows.map((r) => [r.ref, r]));
  assert.deepStrictEqual([by.pay.state, by.pay.usedFor], ['used', 'Orban']);
  // supprimée dans l'appli : dite, reproposée au clic seulement, et jamais tant qu'elle y est
  await assert.rejects(t.box.again('twin1'), refused(409, /toujours/));
  await assert.rejects(t.box.again('ign'), refused(409));
  t.db.expenses.splice(t.db.expenses.findIndex((e) => e.desc === 'Quivel'), 1);
  delete t.db.refs.twin1; // la vraie appli : la référence part avec la dépense
  t.clock.t += 60e3;
  l = await t.box.list({ fresh: true });
  assert.deepStrictEqual([states().twin1, l.cards.some((c) => c.key === 'twin1')], ['gone', false]);
  await t.box.again('twin1');
  l = await t.box.list();
  assert.deepStrictEqual([states().twin1, l.cards.some((c) => c.key === 'twin1')], ['new', true]);
  // Mes Dépenses muette : « pas vérifié », jamais « à ajouter »
  t.app.server.closeAllConnections(); t.app.server.close();
  l = await t.box.list({ fresh: true });
  assert(l.error && !l.cards.length);
  assert.deepStrictEqual([states().new, states().like, states().there, states().ign, states().out], ['unchecked', 'unchecked', 'there', 'ignored', 'unchecked']);
  // banque verrouillée : dit, et aucune ligne
  t.bank.state = 'locked';
  l = await t.box.list();
  assert.deepStrictEqual([l.connected, l.shut, l.rows.length], [true, true, 0]);
  assert.match(l.bankError, /verrouillée/);
  t.stop();
}

// 200 opérations à ranger et 3 000 dépenses : la liste ne se fait pas attendre
async function many() {
  const ops = Array.from({ length: 200 }, (_, i) => op(`MAGASIN ${'ABCDEFGHIJ'[i % 10]}${'KLMNOPQRST'[(i / 10) % 10 | 0]}`, 5 + i / 10, ymd(i % 59)));
  const t = await setup({ ops, expenses: Array.from({ length: 3000 }, (_, i) => spent('e' + i, `Achat ${i % 90}`, 1000 + i, i % 700)) });
  await t.box.list();
  const from = process.cpuUsage(); // the work done, not the clock: other programs on the PC made it slower, not Cortex
  const l = await t.box.list();
  const used = process.cpuUsage(from);
  const ms = Math.round((used.user + used.system) / 1000);
  assert.strictEqual(l.rows.length, 200);
  console.log(`  200 opérations, 3 000 dépenses : ${ms} ms`);
  assert(ms < 1500, ms + ' ms');
  t.stop();
}

async function sending() {
  const a = op('LE COMPTOIR', 18.4, ymd(3));
  const b = op('LUNOR', 31.42, ymd(4));
  const c = op('ZEPHYR', 12, ymd(6));
  const pay = { ref: 'in1', label: 'VIREMENT DE MME INVENTEE', amount: 40, bookedOn: ymd(1), paidOn: null };
  const t = await setup({ ops: [a, b, c, pay], mails: [bill('Lunor', 31.42, 4)], expenses: [spent('E9', 'Autre chose', 12, 7)] });
  const l = await t.box.list();
  assert.deepStrictEqual([l.cards.length, l.likely.map((x) => x.maybe[0].id), l.income.map((x) => [x.amount, x.category, x.allowed])], [2, ['E9'], [[40, 'Revenus', ['Revenus']]]]);
  assert(!l.cards[0].allowed.includes('Revenus'));
  // ce que la page envoie ne change ni le montant ni la date
  const f = { desc: 'Bar', category: 'Loisirs', amount: 1, date: '2020-01-01', shared: true, myShare: '9,20', sharedWith: 'Zoé' };
  const [x, y] = await Promise.allSettled([t.box.send(a.ref, f), t.box.send(a.ref, f)]);
  assert.deepStrictEqual([x.status, y.reason?.status], ['fulfilled', 409], 'double appui');
  const e = t.db.expenses.find((o) => o.desc === 'Bar');
  assert.deepStrictEqual([e.amount, e.date, e.myShare, e.category], [18.4, ymd(3), 9.2, 'Loisirs']);
  assert.strictEqual((await t.box.send(a.ref, f)).already, true, 'second appui plus tard');
  assert.strictEqual(t.db.expenses.filter((o) => o.desc === 'Bar').length, 1);
  // réponse perdue : elle est retrouvée, pas renvoyée ; son mail est réglé avec elle
  t.db.fail = 'lost';
  await t.box.send(b.ref, { desc: 'Lunor', category: 'Loisirs' });
  assert.strictEqual(t.db.expenses.filter((o) => o.desc === 'Lunor').length, 1);
  t.bank.state = 'unlinked';
  assert.strictEqual((await t.spending.list()).cards.length, 0, 'la banque débranchée, ce mail ne redevient pas une carte');
  t.bank.state = 'ok';
  // une qui ressemble : jamais sans que l'utilisateur l'ait vue et dite autre
  await assert.rejects(t.box.send(c.ref, { desc: 'Zephyr', category: 'Loisirs' }), (err) => err.status === 409 && err.maybe[0].id === 'E9');
  assert.strictEqual((await t.box.list()).likely.length, 1, 'refusée : elle attend toujours');
  await assert.rejects(t.box.same(c.ref, 'autre'), refused(409, /a changé/));
  t.db.fail = 'lost'; // relier : réponse perdue, refait sans risque
  await assert.rejects(t.box.same(c.ref, 'E9'));
  await t.box.same(c.ref, 'E9');
  assert.strictEqual(t.db.refs[c.ref], 'E9');
  // une rentrée d'argent : jamais dans une dépense, ni l'inverse
  await assert.rejects(t.box.send(pay.ref, { desc: 'x', category: 'Loisirs' }), refused(400, /rentrée/));
  await t.box.ignore(pay.ref);
  let after = await t.box.list();
  assert.deepStrictEqual([after.cards.length + after.likely.length + after.income.length, after.ignored.map((i) => i.key)], [0, [pay.ref]]);
  await assert.rejects(t.box.send(pay.ref, { desc: 'x', category: 'Revenus' }), refused(409));
  await t.box.undoIgnore(pay.ref);
  assert.strictEqual((await t.box.list()).income.length, 1);
  assert.strictEqual((await t.box.list({ fresh: true })).cards.length, 0, 'jamais reproposée');
  after = await t.boot().box.list();
  assert.strictEqual(after.cards.length + after.likely.length, 0, 'ni après un redémarrage');
  await assert.rejects(t.box.send('op-inconnue', f), refused(404));
  t.stop();
}

// coupé : le même ajout est refait, jamais deux dépenses
async function lateAnswer() {
  const a = op('LE COMPTOIR', 18.4, ymd(3));
  const t = await setup({ ops: [a] });
  await t.box.list();
  const f = { desc: 'Bar', category: 'Loisirs' };
  Object.assign(t.db, { fail: 'drop', dropAgain: 'lost' }); // les deux essais sans réponse, le second écrit
  await assert.rejects(t.box.send(a.ref, f), (e) => e.unsure && e.status === 502);
  await assert.rejects(t.box.ignore(a.ref), refused(409), 'peut-être partie : elle ne s\'ignore pas');
  assert.strictEqual(t.db.expenses.length, 1);
  const { box } = t.boot(); // Cortex redémarré : il s'en souvient
  assert.strictEqual((await box.send(a.ref, f)).already, true);
  assert.strictEqual(t.db.expenses.length, 1);
  // jamais arrivée : elle part au clic suivant, une fois
  const b = op('ZEPHYR', 7, ymd(3));
  t.bank.list.push(b);
  Object.assign(t.db, { fail: 'drop', dropAgain: 'drop' });
  await assert.rejects(box.send(b.ref, f), (e) => e.unsure);
  assert.strictEqual(t.db.expenses.length, 1);
  await box.send(b.ref, f);
  assert.strictEqual(t.db.expenses.length, 2);
  // trop d'appels : dit, rien d'écrit, la carte reste
  const d = op('SORBO', 9, ymd(2));
  t.bank.list.push(d);
  t.db.fail = 429;
  await assert.rejects(box.send(d.ref, f), (e) => !e.unsure);
  await box.ignore(d.ref);
  // refusée net : la carte reste, sans attente
  const c = op('MIRVO', 8, ymd(2));
  t.bank.list.push(c);
  t.db.fail = 400;
  await assert.rejects(box.send(c.ref, f), refused(400));
  await box.send(c.ref, f);
  t.stop();
}

async function troubles() {
  const a = op('LE COMPTOIR', 18.4, ymd(3));
  // Mes Dépenses trop ancienne : dit simplement, et les mails restent comme avant
  const t = await setup({ ops: [a], mails: [bill('Mirvo', 55, 2)] });
  t.db.bank = false;
  const l = await t.box.list();
  assert.deepStrictEqual([l.old, l.cards.length], [true, 0]);
  assert.match(l.error, /trop ancienne/);
  assert.strictEqual((await t.spending.list()).cards.length, 1);
  await assert.rejects(t.box.send(a.ref, { desc: 'x', category: 'Loisirs' }), refused(409, /trop ancienne/));
  // une réponse à moitié n'est pas « rien de déjà là »
  t.db.bank = true;
  t.db.bankFail = true;
  assert((await t.box.list()).error);
  t.db.bankFail = false;
  assert((await t.box.list()).error, 'un échec se redemande au clic, ou après deux minutes');
  t.clock.t += 3 * 60e3;
  assert.strictEqual((await t.box.list()).cards.length, 1);
  // la banque : muette, verrouillée, accord fini, débranchée
  t.bank.state = 'down'; t.bank.error = { message: 'Le service de la banque ne répond pas.' };
  assert.match((await t.box.list()).bankError, /ne répond pas/);
  assert.strictEqual((await t.spending.list()).waiting.length, 1, 'une panne ne fait pas revenir les mails');
  t.bank.state = 'expired'; t.bank.error = null;
  assert.match((await t.box.list()).bankError, /Relie-la de nouveau dans Réglages, « Banque »/);
  assert.strictEqual((await t.spending.list()).cards.length, 1, 'plus de lecture : le mail n\'attend pas pour rien');
  t.bank.state = 'ok'; t.bank.fail = 'Écris ton mot de passe Cortex.';
  assert.match((await t.box.list()).error, /mot de passe/);
  t.bank.fail = null;
  // verrouillée (le serveur a redémarré) : encore reliée, dit une fois, et les mails ne reviennent pas
  t.bank.state = 'locked'; t.bank.fail = 'La banque est verrouillée.';
  const shut = await t.box.list();
  assert.deepStrictEqual([shut.connected, shut.cards.length, shut.error], [true, 0, undefined]);
  assert.match(shut.bankError, /verrouillée/);
  assert.strictEqual((await t.spending.list()).waiting.length, 1);
  t.bank.fail = null;
  for (const s of ['absent', 'new', 'unlinked']) {
    t.bank.state = s;
    assert.deepStrictEqual(await t.box.list(), { connected: false, cards: [], likely: [], income: [], ignored: [], there: 0, older: 0 }, s);
    assert(!('waiting' in await t.spending.list()));
  }
  t.stop();
}

// « Envoyer plusieurs » avec la banque
async function batch() {
  const [a, b, c] = [op('SECRETBAR', 18.4, ymd(3)), op('SECRETSHOP', 1234.56, ymd(4)), op('SECRETFILM', 12, ymd(6))];
  const t = await setup({ ops: [a, b, c] });
  await t.box.list();
  const make = (box, spending) => new SpendBatch({ dir: t.dir, spending, tricountCards: { shown() { throw new Error('non'); } }, bankBox: box, gapMs: 1 });
  const lot = make(t.box, t.spending);
  const item = (o, amount = Math.abs(o.amount)) => ({ key: o.ref, from: 'bank', name: 'Secret ' + o.ref, was: { amount, date: o.paidOn }, twins: [], fields: { desc: 'Secret ' + o.ref, amount, date: o.paidOn, category: 'Loisirs' } });
  const items = [item(a), item(b), item(c, 13)];
  const total = items.reduce((s, i) => s + Math.round(i.fields.amount * 100), 0);
  lot.start({ id: 'lot-' + '1'.padStart(20, '0'), items, count: 3, cents: total });
  await lot.done;
  const s = lot.status();
  assert.deepStrictEqual(s.items.map((i) => i.status), ['sent', 'sent', 'left'], JSON.stringify(s));
  assert.match(s.items[2].why, /changé/);
  assert.strictEqual(t.db.expenses.length, 2);
  // sur le disque : ni nom, ni montant ; après un redémarrage, le résultat se lit encore
  const raw = fs.readFileSync(path.join(t.dir, 'spend-batch.json'), 'utf8');
  assert(!/secret|1234|123456|1840/i.test(raw), raw);
  const next = t.boot();
  await next.box.list();
  const again = make(next.box, next.spending).status();
  assert.deepStrictEqual(again.items.map((i) => i.status), ['sent', 'sent', 'left']);
  assert.strictEqual(again.items[2].name, 'Secretfilm');
  // rien d'une opération en clair dans les données locales
  for (const f of fs.readdirSync(t.dir)) assert(!/secretbar|secretshop|secretfilm|1234[.,]56/i.test(fs.readFileSync(path.join(t.dir, f), 'latin1')), f);
  const box = fs.readFileSync(path.join(t.dir, 'bank-cards.json'), 'utf8');
  assert(box.startsWith('mk1:'), 'chiffré');
  t.stop();
}

// la même dépense vue par la banque et par un Tricount : la raison dite à l'écran cite l'opération, jamais sur le disque
async function batchReasons() {
  const a = op('SECRETBAR', 1234.56, ymd(3));
  const t = await setup({ ops: [a] });
  await t.box.list();
  const date = a.paidOn;
  const maybe = [{ id: 'z', desc: 'Secretbar', amount: 1234.56 }];
  const tricountCards = { shown: () => ({ amount: 1234.56, date }), send: async () => { throw Object.assign(new Error('Elle y est peut-être déjà.'), { status: 409, maybe }); }, wasSent: () => false };
  const make = (more = {}) => new SpendBatch({ dir: t.dir, spending: t.spending, tricountCards, bankBox: t.box, gapMs: 1, ...more });
  const raw = () => fs.readFileSync(path.join(t.dir, 'spend-batch.json'), 'utf8');
  const item = (from, key, twins) => ({ key, from, name: from === 'bank' ? 'Secretbar' : 'Sortie', was: { amount: 1234.56, date }, twins, fields: { desc: from === 'bank' ? 'Secretbar' : 'Sortie', amount: 1234.56, date, category: 'Loisirs' } });
  // pas vue à l'écran : laissée, avec sa raison
  let lot = make();
  lot.start({ id: 'lot-' + '2'.padStart(20, '0'), items: [item('bank', a.ref, []), item('tricount', 'T1:1', [])], count: 2, cents: 246912 });
  await lot.done;
  assert.deepStrictEqual(lot.status().items.map((i) => i.status), ['sent', 'left'], JSON.stringify(lot.status()));
  assert.match(lot.status().items[1].why, /Secretbar.*1\D?234,56.*vient de partir/);
  assert(!/secret/i.test(raw()), raw());
  assert.match(make().status().items[1].why, /^elle ressemble à une autre, qui vient de partir$/, 'après un redémarrage, la raison sans le nom');
  // vue et cochée, mais Mes Dépenses l'a déjà : même règle
  lot = make();
  lot.start({ id: 'lot-' + '3'.padStart(20, '0'), items: [item('tricount', 'T1:2', [])], count: 1, cents: 123456 });
  await lot.done;
  assert.match(lot.status().items[0].why, /Secretbar.*déjà dans Mes Dépenses/);
  assert(!/secret/i.test(raw()), raw());
  assert.match(make().status().items[0].why, /^elle ressemble à une dépense déjà dans Mes Dépenses/);
  t.stop();
}

// par les routes, sur un vrai Cortex : la banque donnée au démarrage, rien dans le journal
async function routes() {
  const a = op('SECRETBAR', 18.4, ymd(3));
  const app = await fakeApp();
  const bank = fakeBank([a, op('SECRETFILM', 12, ymd(4))]);
  const logs = [];
  const real = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(real)) console[k] = (...x) => logs.push(x.join(' '));
  fs.mkdirSync(path.join(base, 'v'));
  const srv = await require(repo + '/server').startServer({ vaultDir: path.join(base, 'v'), port: 0, log: (x) => logs.push(String(x)), bank });
  try {
    const call = async (m, p, body) => { const r = await fetch(srv.url + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    assert.strictEqual((await call('GET', '/api/bank-cards')).account.connected, false, 'Mes Dépenses pas branché');
    await srv.spending.client.connect({ url: app.url, key: WRITE });
    const l = await call('GET', '/api/bank-cards');
    assert.strictEqual(l.cards.length, 2);
    assert.strictEqual((await call('GET', '/api/pending')).bank, 2);
    Object.assign(app.db, { fail: 'drop', dropAgain: 500 });
    assert.strictEqual((await call('POST', '/api/bank-cards/send', { key: a.ref, desc: 'SECRETBAR', category: 'Rien' })).status, 400);
    assert((await call('POST', '/api/bank-cards/send', { key: a.ref, desc: 'SECRETBAR', category: 'Loisirs' })).status >= 500);
    assert.strictEqual((await call('POST', '/api/bank-cards/ignore', { keys: l.cards.map((c) => c.key) })).status, 409);
    assert.strictEqual((await call('GET', '/api/bank-cards/mails?key=' + a.ref)).mails.length, 0);
    bank.state = 'absent';
    assert.strictEqual((await call('GET', '/api/bank-cards')).connected, false);
    assert.strictEqual((await call('GET', '/api/pending')).bank, 0);
  } finally { Object.assign(console, real); srv.close(); srv.server.closeAllConnections?.(); app.server.close(); app.server.closeAllConnections(); }
  assert(!/secretbar|secretfilm|18[.,]4/i.test(logs.join('\n')), logs.join('\n'));
}

(async () => {
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk); // sans PowerShell à chaque écriture
  for (const f of [waits, paidForOther, firstTime, linkMany, twins, mailOfRow, mailAndDates, names, before, received, refundsNoted, account, inside, many, sending, lateAnswer, troubles, batch, batchReasons, routes]) { try { await f(); } catch (e) { e.message = f.name + ' : ' + e.message; throw e; } }
  console.log('cartes de la banque OK');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
