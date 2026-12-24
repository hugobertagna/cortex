// Les cartes de l'écran Argent rangées en lots (lib/spend-lots.js, « Relier » de lib/bank-box.js, routes /api/spending/lots) : un
// lot n'a que ce qui est certain ; jamais de doublon ; une réponse perdue, deux appareils, un arrêt au milieu ne rangent
// rien deux fois ; un lot s'annule. Faux Mes Dépenses, fausse banque, achats inventés. L'écran : test_spend_lots_page.js.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'spend-lots-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { mailItem } = require(repo + '/lib/items');
const { Spending, sideOf } = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountWrite } = require(repo + '/lib/tricount-write');
const { TricountAuto } = require(repo + '/lib/tricount-auto');
const { Money } = require(repo + '/lib/money');
const { MoneyAnswer } = require(repo + '/lib/money-answer');
const { BankBox } = require(repo + '/lib/bank-box');
const { SpendBatch } = require(repo + '/lib/spend-batch');
const { SpendLots, pairs } = require(repo + '/lib/spend-lots');
const Account = require(repo + '/public/spend-account');
const { bankPairs, settle } = require(repo + '/lib/spend-settle');
const { row } = require(repo + '/public/spend-batch');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const fakeTri = require('./fakes/tricount');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let uid = 0;
const bill = (shop, amount, ago) => { uid++; return mailItem({ uid, messageId: `<l${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase()}.fr` }, subject: `Votre facture ${shop} FA-${1000 + uid}`, text: `Montant total TTC : ${amount.toFixed(2).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString() }, { id: 'a1', label: 'boite' }); };
const spent = (id, desc, amount, ago, more = {}) => ({ id, desc, note: '', amount, category: 'Loisirs', date: ymd(ago), myShare: null, sharedWith: '', ...more });
const shared = (uuid, desc, amount, ago, more = {}) => ({ key: 'L:' + uuid, desc, date: ymd(ago), amount, currency: 'EUR', local: null, kind: 'expense', coherent: true, category: '', payer: 'me', shares: { me: amount / 2, bob: amount / 2 }, active: true, ...more });
const shop = (word, name) => ({ word, name, category: 'Loisirs' });
const ID = (n) => 'lot-' + String(n).padStart(20, '0');
const refused = (status, re) => (e) => { assert.strictEqual(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

let n = 0;
async function setup({ mails = [], ops = null, shops = [], expenses = [], tri = [], wait = 0, real = null } = {}) {
  const dir = path.join(base, 's' + ++n);
  fs.mkdirSync(dir);
  const app = await fakeApp();
  Object.assign(app.db, { shops, expenses: [...expenses] });
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  app.db.seen = []; // l'essai de la clé
  const items = new Map(mails.map((m) => [m.id, m]));
  const bank = fakeBank(ops || [], { connected: Boolean(ops) });
  const list = { id: 'L', title: 'Week-end', me: 'me', members: [{ uuid: 'me', name: 'Moi' }, { uuid: 'bob', name: 'Bob' }] };
  const tricount = real?.(dir) || { status: () => ({ lists: tri.length ? [list] : [] }), entries: () => tri };
  const t = { dir, app, db: app.db, bank, items, tri, off: 0, auto: false, changes: 0 };
  // un autre lancement, ou le même Cortex vu d'un autre appareil : les mêmes fichiers
  t.boot = () => {
    const now = () => Date.now() + t.off;
    const spending = new Spending({ items }, { dir, client, own: () => new Set(['moi@x.fr']), now });
    const cards = new TricountCards({ dir, tricount, spending, client, now });
    const box = new BankBox({ dir, bank, spending, client, now, linkWaitMs: wait });
    spending.bank = box;
    const lots = new SpendLots({ dir, spending, tricountCards: cards, bankBox: box, autoSort: { on: () => t.auto }, now, onChange: () => { t.changes++; } });
    return Object.assign(t, { spending, cards, box, lots });
  };
  t.boot();
  t.view = () => t.lots.view({ fresh: true });
  t.lot = async (id) => (await t.view()).lots.find((l) => l.id === id)?.items || [];
  t.take = async (id, run, only = () => true) => t.lots.apply({ id: ID(run), lot: id, items: (await t.lot(id)).filter(only).map((x) => ({ key: x.key, to: x.to?.id })) });
  t.posts = () => t.db.seen.filter((x) => x.method !== 'GET' && !x.url.startsWith('/api/bank')).length;
  t.stop = () => { t.box.close(); app.server.close(); app.server.closeAllConnections(); };
  return t;
}
const names = (list) => list.map((x) => x.name).sort();

// ---------- les règles, sans rien autour ----------
function rules() {
  const item = (key, name, amount, date) => ({ key, name, amount, date, card: { domain: '' } });
  const two = (a, b, more = []) => pairs([a, b], [a, b, ...more]).map(([x, y]) => [x.key, y.key]);
  const m = item('m:1', 'Zola Livres', 20, ymd(4));
  const t = item('t:1', 'Zola', 20, ymd(3));
  assert.deepStrictEqual([two(m, t), two(t, m)], [[['m:1', 't:1']], [['m:1', 't:1']]], 'la ligne de Tricount reste');
  assert.deepStrictEqual(two(m, item('b:1', 'Zola', 20, ymd(3))), [['m:1', 'b:1']]);
  assert.deepStrictEqual(two(item('b:1', 'Zola', 20, ymd(3)), t), [['b:1', 't:1']]);
  for (const [why, x] of Object.entries({ centime: item('t:1', 'Zola', 20.01, ymd(3)), 'quatre jours': item('t:1', 'Zola', 20, ymd(8)), 'un autre nom': item('t:1', 'Fnoc', 20, ymd(3)), 'la même source': item('m:2', 'Zola', 20, ymd(3)) })) assert.deepStrictEqual(two(m, x), [], why);
  assert.deepStrictEqual(two(m, t, [item('b:9', 'Fnoc', 20, ymd(12))]), [], 'un troisième achat au même prix : un doute');

  const pay = (ref, amount, ago) => ({ ref, amount: -amount, paidOn: ymd(ago) });
  const side = (id, amount, ago, desc = 'Zola') => ({ id, amount, date: ymd(ago), words: [desc.toLowerCase()], glued: desc.toLowerCase(), e: { desc } });
  const why = (ops, free, rivals = ops, name = '') => bankPairs(ops.map((o) => ({ op: o, id: free[0].id, name, facts: { words: ['zola'], glued: 'zola' } })), free, rivals, (o) => o.paidOn, (e, income) => !income).map((x) => x.why);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 3)]), [null]);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 6)]), [null], 'trois jours');
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 7)]), ['4 jours d\'écart']);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 3, 'Cadeau')]), ['le nom est différent']);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 3, 'Cadeau')], undefined, 'cadeau'), [null], 'le nom que Mes Dépenses a appris');
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 4), side('2', 20, 9)]), ['2 dépenses au même prix']);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20, 3)], [pay('a', 20, 3), pay('b', 20, 3)]), ['2 paiements au même prix']);
  assert.deepStrictEqual(why([pay('a', 20, 3)], [side('1', 20.01, 3)]), [], 'un centime de trop : pas la même');
  // plusieurs au même prix : le jour exact départage, si chacun est le seul de l'autre ce jour-là
  const days = (ops, free, more = []) => bankPairs(ops.map(([o, id]) => ({ op: o, id, name: '', facts: { words: ['zola'], glued: 'zola' } })), free, [...ops.map(([o]) => o), ...more], (o) => o.paidOn || o.bookedOn, (e, income) => !income).map((x) => x.why);
  const booked = (ref, amount, ago) => ({ ref, amount: -amount, bookedOn: ymd(ago), paidOn: null });
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1'], [pay('b', 20, 5), '2'], [pay('c', 20, 8), '3']], [side('1', 20, 3), side('2', 20, 5), side('3', 20, 8)]), [null, null, null]);
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1']], [side('1', 20, 3), side('2', 20, 4)], [pay('b', 20, 5)]), [null], 'les autres ne sont pas de ce jour');
  assert.deepStrictEqual(days([[pay('a', 20, 3), '2']], [side('1', 20, 3), side('2', 20, 4)]), ['2 dépenses au même prix'], 'Mes Dépenses en désigne une autre');
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1'], [pay('b', 20, 5), '2']], [side('1', 20, 3, 'Cadeau'), side('2', 20, 5)]), ['2 dépenses au même prix', null], 'un autre nom : un doute');
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1']], [side('1', 20, 3), side('2', 20, 3, 'Fnoc')]), ['2 dépenses au même prix'], 'deux dépenses ce jour-là');
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1']], [side('1', 20, 3), side('2', 20, 6)], [pay('b', 20, 3)]), ['2 dépenses au même prix'], 'deux paiements ce jour-là');
  assert.deepStrictEqual(days([[pay('a', 20, 3), '1'], [pay('b', 20, 3), '2']], [side('1', 20, 3), side('2', 20, 3)]), ['2 dépenses au même prix', '2 dépenses au même prix'], 'jumeaux : l\'un est peut-être partagé, un lien ne se défait pas');
  // la banque ne dit pas le jour du paiement, seulement celui où elle l'a inscrit : achetés les 4 et 3, inscrits les 3 et 2
  assert.deepStrictEqual(days([[booked('a', 20, 3), '2'], [booked('b', 20, 2), '1']], [side('1', 20, 4), side('2', 20, 3)]), ['2 dépenses au même prix', '2 dépenses au même prix'], 'décalés d\'un jour : « même jour » se trompe');
  assert.deepStrictEqual(days([[booked('a', 20, 3), '1'], [booked('b', 20, 5), '2']], [side('1', 20, 3), side('2', 20, 5)]), [null, null], 'chacun a le sien : rien n\'est décalé');
  assert.deepStrictEqual(days([[booked('a', 20, 3), '1']], [side('1', 20, 3), side('2', 20, 5, 'Fnoc')]), [null], 'l\'autre est d\'un autre marchand');
  assert.deepStrictEqual(days([[booked('a', 20, 3), '1']], [side('1', 20, 3)], [booked('b', 20, 2)]), ['2 paiements au même prix']);
  assert.deepStrictEqual(days([[booked('a', 20, 3), '1']], [side('1', 20, 3), side('2', 20, 2, 'Fnoc')], [booked('b', 20, 2)]), ['2 dépenses au même prix'], 'la dépense d\'un autre marchand n\'explique pas l\'autre paiement');
}

// ---------- déjà dans tes dépenses, à ajouter, trop vieux, les autres ----------
async function mails() {
  const t = await setup({
    mails: [bill('Fnoc', 49.99, 5), bill('Zola', 12, 4), bill('Lunor', 8.5, 6), bill('Brico', 30, 3), bill('Vieux', 77, 90), bill('Ancien', 78, 100), bill('Doublon', 15, 5), bill('Doublon', 15, 6)],
    expenses: [spent('r1', 'FNOC Lyon', 49.99, 4), spent('r2', 'Zola', 12, 4), spent('r3', 'Cadeau', 30, 3)],
  });
  let v = await t.view();
  assert.ifError(v.error);
  const by = Object.fromEntries(v.lots.map((l) => [l.id, names(l.items)]));
  assert.deepStrictEqual(by, { known: ['Fnoc', 'Zola'], old: ['Ancien', 'Vieux'] }, 'une seule prête : sa carte, pas un lot');
  assert.deepStrictEqual([v.doubt, v.count], [3, { spending: 3, tricount: 0, bank: 0, lots: 1 }], 'le trop vieux ne compte pas');
  assert.strictEqual(v.lots[0].items.find((x) => x.name === 'Fnoc').to.desc, 'FNOC Lyon');
  assert.deepStrictEqual(Object.values(v.hold).sort(), ['known', 'known', 'old', 'old']);

  // une ligne décochée reste ; le même numéro ne range pas deux fois
  const pick = (await t.lot('known')).filter((x) => x.name === 'Fnoc').map((x) => ({ key: x.key, to: x.to.id }));
  const [a, b] = await Promise.all([t.lots.apply({ id: ID(1), lot: 'known', items: pick }), t.lots.apply({ id: ID(1), lot: 'known', items: pick })]);
  assert.deepStrictEqual([a, b], [{ done: 1, left: 0 }, { done: 1, left: 0 }]);
  assert.deepStrictEqual(names(await t.lot('known')), ['Zola']);
  v = await t.view();
  assert.deepStrictEqual(v.runs.map((r) => [r.lot, names(r.items)]), [['known', ['Fnoc']]]);
  assert(!/fnoc|49/i.test(fs.readFileSync(path.join(t.dir, 'spend-lots.json'), 'utf8').replace(/"(at|id)":[^,]*/g, '')), 'ni nom ni montant');

  // annulé en entier, même après un redémarrage : comme avant
  t.boot();
  assert.deepStrictEqual(await t.lots.undo({ id: ID(1) }), { undone: 1 });
  assert.deepStrictEqual(names(await t.lot('known')), ['Fnoc', 'Zola']);
  await assert.rejects(t.lots.undo({ id: ID(1) }), refused(404));
  // annulée seule : c'en est une autre, elle garde sa carte
  await t.take('known', 2);
  const fnoc = (await t.view()).runs[0].items.find((x) => x.name === 'Fnoc');
  assert.deepStrictEqual(await t.lots.undo({ id: ID(2), key: fnoc.key }), { undone: 1 });
  v = await t.view();
  assert.deepStrictEqual([v.lots.find((l) => l.id === 'known'), v.doubt, names(v.runs[0].items)], [undefined, 4, ['Zola']]);

  // trop vieux : mis de côté, remis d'un coup, ou un seul
  assert.deepStrictEqual(await t.take('old', 3), { done: 2, left: 0 });
  assert.strictEqual((await t.lot('old')).length, 0);
  await t.lots.undo({ id: ID(3) });
  assert.strictEqual((await t.lot('old')).length, 2);
  await t.take('old', 4);
  await t.lots.undo({ id: ID(4), key: (await t.view()).runs.find((r) => r.id === ID(4)).items.find((x) => x.name === 'Vieux').key });
  v = await t.view();
  assert.deepStrictEqual([await t.lot('old'), v.doubt], [[], 5], 'une carte à part, plus jamais dans le lot');

  // ce qui n'est plus vrai reste, et c'est dit
  t.items.set('x', bill('Neuf', 21, 3)); t.items.set('y', bill('Autre', 22, 3));
  t.db.expenses.push(spent('r4', 'Neuf', 21, 3), spent('r5', 'Autre', 22, 3));
  const old = (await t.lot('known')).map((x) => ({ key: x.key, to: x.to.id }));
  assert.strictEqual(old.length, 2);
  t.db.expenses = t.db.expenses.filter((e) => e.id !== 'r4');
  assert.deepStrictEqual(await t.lots.apply({ id: ID(5), lot: 'known', items: old }), { done: 1, left: 1 }, 'supprimée entre l\'écran et le clic');
  // Mes Dépenses muette : rien n'est rangé
  t.db.down = true;
  v = await t.view();
  assert.deepStrictEqual([Boolean(v.error), v.lots, v.hold], [true, [], {}]);
  await assert.rejects(t.lots.apply({ id: ID(6), lot: 'old', items: [{ key: 'm:x' }] }), refused(502));
  t.db.down = false;
  for (const bad of [{ id: 'x', lot: 'old', items: [{ key: 'm:x' }] }, { id: ID(7), lot: 'add', items: [{ key: 'm:x' }] }, { id: ID(7), lot: 'old', items: [] }, { id: ID(7), lot: 'old', items: [{ key: 'z' }] }, { id: ID(7), lot: 'old', items: [{ key: 'm:x' }, { key: 'm:x' }] }]) await assert.rejects(t.lots.apply(bad), refused(400));
  assert.strictEqual(t.posts(), 0, 'rien n\'est jamais parti dans Mes Dépenses');
  t.stop();
}

// ---------- deux appareils à la fois ----------
async function devices() {
  const list = Array.from({ length: 12 }, (_, i) => ['Marque' + 'abcdefghijkl'[i], 20 + i]);
  const t = await setup({ mails: list.map(([s, a], i) => bill(s, a, 3 + i)), expenses: list.map(([s, a], i) => spent('d' + i, s, a, 3 + i)) });
  const items = (await t.lot('known')).map((x) => ({ key: x.key, to: x.to.id }));
  assert.strictEqual(items.length, 12);
  const [pc, phone] = await Promise.all([t.lots.apply({ id: ID(1), lot: 'known', items }), t.lots.apply({ id: ID(2), lot: 'known', items: items.slice(0, 5) })]);
  assert.deepStrictEqual([pc, phone], [{ done: 12, left: 0 }, { done: 0, left: 5 }], 'le second ne range rien de plus, et le dit');
  // annulé d'un appareil pendant que l'autre annule aussi
  const both = await Promise.all([t.lots.undo({ id: ID(1) }), t.lots.undo({ id: ID(1) }).catch((e) => e.status)]);
  assert.deepStrictEqual(both, [{ undone: 12 }, 404]);
  assert.strictEqual((await t.lot('known')).length, 12);
  // avec le tri tout seul, une carte remise n'est pas reprise
  t.auto = true;
  await t.take('known', 3);
  await t.lots.undo({ id: ID(3) });
  assert.deepStrictEqual([(await t.lot('known')).length, (await t.view()).doubt], [0, 12]);
  t.stop();
}

// ---------- le même achat vu deux fois ----------
async function twice() {
  const t = await setup({ mails: [bill('Zola', 44, 4), bill('Fnoc', 31, 5)], tri: [shared('1', 'Zola resto', 44, 3), shared('2', 'Cadeau', 31, 5)] });
  let v = await t.view();
  assert.deepStrictEqual(v.lots.map((l) => [l.id, names(l.items)]), [['twice', ['Zola']]], 'même montant mais un autre nom : un doute');
  assert.strictEqual(v.lots[0].items[0].to.desc, 'Zola resto');
  assert.deepStrictEqual([v.doubt, v.count.lots], [3, 1]);
  assert.deepStrictEqual(await t.take('twice', 1), { done: 1, left: 0 });
  assert.deepStrictEqual((await t.spending.list()).cards.map((c) => c.merchant), ['Fnoc'], 'celle de Tricount reste');
  assert.strictEqual((await t.cards.list()).cards.length, 2);
  await t.lots.undo({ id: ID(1) });
  assert.deepStrictEqual(names(await t.lot('twice')), ['Zola']);
  // celle qui reste est ajoutée : l'autre n'en refait pas une seconde
  await t.take('twice', 2);
  const zola = (await t.cards.list()).cards.find((c) => c.merchant === 'Zola resto');
  await t.cards.send(zola.key, { ...zola, amount: '44.00', myShare: '22.00' });
  assert.strictEqual(t.db.expenses.length, 1);
  v = await t.view();
  assert.deepStrictEqual([v.lots, v.typed.map((x) => x.merchant), v.doubt], [[], ['Zola'], 2], 'reconnue dans Mes Dépenses, et c\'est écrit');
  assert(!v.hold['m:' + v.typed[0].key]);
  // « Ce n'est pas la même » : elle redevient une carte
  await t.lots.apart(v.typed[0].key);
  v = await t.view();
  assert.deepStrictEqual([v.typed, v.doubt], [[], 3]);
  t.stop();

  // celle qui reste est ignorée : l'autre revient, l'achat n'est pas perdu
  const u = await setup({ mails: [bill('Zola', 44, 4)], tri: [shared('1', 'Zola', 44, 3)] });
  await u.take('twice', 1);
  assert.strictEqual((await u.view()).doubt, 1);
  u.cards.ignore(['L:1']);
  u.boot();
  v = await u.view();
  assert.deepStrictEqual([v.doubt, v.runs, (await u.spending.list()).cards.length], [1, [], 1]);
  u.stop();
}

// ---------- la ligne de banque d'un doublon dit à quoi elle est rattachée ----------
async function attached() {
  const t = await setup({ ops: [op('ZOLA', 44, ymd(3), { ref: 'z' })], tri: [shared('1', 'Zola <b>resto', 44, 3)] });
  const row = async () => (await t.box.list({ fresh: true })).rows.find((r) => r.ref === 'z');
  await t.take('twice', 1);
  let r = await row();
  assert.deepStrictEqual([r.state, r.why, r.twin], ['ignored', 'twice', 'Zola <b>resto']);
  assert.strictEqual(Account.subOf(r).text, 'Même achat que « Zola <b>resto », dans Tricount');
  const html = Account.seenHtml(r);
  assert.match(html, /Même achat que « Zola &lt;b&gt;resto », dans Tricount/);
  assert.match(html, /réponds sur la carte de Tricount/);
  assert(!/Ignorée|ne compte pas/.test(html), html);
  // remise à la main : une ligne comme les autres
  await t.box.undoIgnore(['z']);
  r = await row();
  assert.deepStrictEqual([r.state, r.twin], ['new', undefined]);
  // rangée, puis sa carte ajoutée : elle est dans les dépenses, plus « même achat »
  await t.take('twice', 2);
  const [card] = (await t.cards.list()).cards;
  await t.cards.send(card.key, { ...card, amount: '44.00', myShare: '22.00' });
  await t.view();
  assert.strictEqual((await row()).twin, undefined);
  t.stop();
}

// ---------- « Déjà dans tes dépenses », mais au prix entier : dit avant, et la part se corrige après ----------
async function whole() {
  const t = await setup({ expenses: [spent('r1', 'Zola', 50, 3), spent('r2', 'Fnoc', 30, 4, { myShare: 15 }), spent('r3', 'Lunor', 12, 5), spent('r4', 'Bob', 6, 4, { category: 'Revenus' })],
    tri: [shared('1', 'Zola', 50, 3), shared('2', 'Fnoc', 30, 4), shared('3', 'Lunor', 12, 5)] });
  const known = await t.lot('known');
  assert.deepStrictEqual(Object.fromEntries(known.map((x) => [x.name, x.share ?? null])), { Zola: 25, Fnoc: null, Lunor: null }, 'Lunor : Bob a rendu sa part, notée en « Revenus »');
  await t.take('known', 1);
  let { changes } = await t.cards.list({ fresh: true });
  assert.deepStrictEqual(changes.map((c) => [c.key, c.whole.amount, c.whole.share]), [['L:1', 50, 25]]);
  assert.strictEqual(t.posts(), 0, 'rien n\'est corrigé sans le clic');
  await t.lots.undo({ id: ID(1) });
  assert.deepStrictEqual((await t.cards.list({ fresh: true })).changes, [], 'annulé : sa carte est revenue, elle demandera elle-même');
  // rangée toute seule, sans clic : pas de question de plus
  t.spending.state.back = {};
  await settle({ spending: t.spending, tricountCards: t.cards });
  ({ changes } = await t.cards.list({ fresh: true }));
  assert.deepStrictEqual([t.cards.isSettled('L:1'), changes], [true, []]);
  t.stop();
}

// ---------- relier à la banque ----------
async function link() {
  const list = [['LUNOR', 10], ['ZOLA', 20], ['FNOC', 30], ['BRICO', 40]];
  const shops = [shop('lunor', 'Lunor'), shop('zola', 'Zola'), shop('fnoc', 'Fnoc'), shop('brico', 'Brico'), shop('cafe', 'Café Bleu')];
  const cafes = [op('CAFE BLEU', 2.5, ymd(6)), op('CAFE BLEU', 2.5, ymd(6))]; // deux débits identiques le même jour
  const far = op('LUNOR', 55, ymd(2));
  const ops = [...list.map(([s, a], i) => op(s, a, ymd(5 + i))), ...cafes, far, op('ZOLA', 1, ymd(80))];
  const t = await setup({
    ops, shops, wait: 60,
    expenses: [...list.map(([s, a], i) => spent('e' + i, s[0] + s.slice(1).toLowerCase(), a, 5 + i)), spent('k1', 'Café Bleu', 2.5, 6), spent('f', 'Lunor', 55, 8), spent('o1', 'Vacances', 500, 200, { bankDate: null }), spent('o2', 'Loyer', 501, 120, { note: 'sans débit bancaire' })],
  });
  let v = await t.view();
  assert.ifError(v.error);
  const lot = v.lots.find((l) => l.id === 'link').items;
  assert.deepStrictEqual(lot.map((x) => x.amount).sort((a, b) => a - b), [10, 20, 30, 40]);
  assert.deepStrictEqual(v.pairs.map((x) => [x.amount, x.why]).sort((a, b) => a[0] - b[0]), [[2.5, '2 paiements au même prix'], [55, '6 jours d\'écart']]);
  assert.deepStrictEqual(v.tooOld, { count: 1, since: ymd(80) }, 'jamais débitée sur la période lue ; « sans débit » n\'en est pas une');
  assert.deepStrictEqual([v.count.lots, v.count.bank], [1, 1], 'le second café garde sa carte');
  const second = (await t.box.list()).cards.find((c) => c.amount === 2.5);
  assert.deepStrictEqual([second.noted, row({ key: 'b:' + second.key, name: 'x', card: second }).sure], [true, false], 'jamais cochée d\'avance');
  const before = JSON.stringify(t.db.expenses);
  const items = lot.map((x) => ({ key: x.key, to: x.to.id }));

  // le même prix chaque semaine : un clic, chacun avec sa dépense du jour
  const weeks = [4, 11, 18, 25];
  const w = await setup({ wait: 0, shops, ops: weeks.map((n) => op('ZOLA', 7.5, ymd(n))), expenses: weeks.map((n) => spent('w' + n, 'Zola', 7.5, n)) });
  const weekly = await w.lot('link');
  assert.deepStrictEqual([weekly.length, (await w.view()).pairs], [4, []]);
  assert(weekly.every((x) => x.to.date === x.date));
  await w.lots.apply({ id: ID(9), lot: 'link', items: weekly.map((x) => ({ key: x.key, to: x.to.id })) });
  await w.box.linked;
  assert.deepStrictEqual([w.db.links, w.db.expenses.length], [4, 4]);
  w.stop();

  // « Annuler » avant le départ : rien n'est parti
  let r = await t.lots.apply({ id: ID(1), lot: 'link', items });
  assert(r.linking.waits > 0 && r.linking.total === 4);
  t.lots.stop();
  await t.box.linked;
  assert.deepStrictEqual([t.db.links, (await t.lot('link')).length], [0, 4]);
  // deux appareils : un seul départ ; le même numéro n'en fait qu'un
  const [x, y] = await Promise.all([t.lots.apply({ id: ID(2), lot: 'link', items: items.slice(0, 3) }), t.lots.apply({ id: ID(3), lot: 'link', items }).catch((e) => e.status)]);
  assert.deepStrictEqual([x.linking.total, y], [3, 409]);
  assert.strictEqual((await t.lots.apply({ id: ID(2), lot: 'link', items })).linking.total, 3);
  // la dépense de l'une change pendant l'attente ; la réponse d'une autre se perd au milieu
  t.db.expenses.find((e) => e.id === items[0].to).amount += 1;
  t.db.fail = 'lost';
  await t.box.linked;
  v = await t.view();
  assert.deepStrictEqual([v.linking.done, v.linking.left, Boolean(v.linking.why)], [2, 1, false], 'réponse perdue : redemandée une fois ; changée : laissée');
  assert.deepStrictEqual([t.db.links, names(await t.lot('link'))], [2, names(lot.slice(3))]);
  await t.lots.apply({ id: ID(4), lot: 'link', items: items.slice(1) });
  await t.box.linked;
  v = await t.view();
  assert.deepStrictEqual([v.linking.done, v.linking.left, t.db.links], [3, 0, 3], 'reprise sans rien refaire');
  assert.strictEqual(v.lots.find((l) => l.id === 'link'), undefined);
  t.db.expenses.find((e) => e.id === items[0].to).amount -= 1;
  assert.strictEqual(JSON.stringify(t.db.expenses), before, 'rien d\'ajouté, rien de changé, rien d\'effacé');
  assert.strictEqual(t.posts(), 0);

  // une paire douteuse, une à la fois : « C'est la même », ou « Ce n'est pas la même » (elle redevient une carte)
  const away = (await t.view()).pairs.find((p) => p.amount === 55);
  await t.lots.same({ id: ID(5), key: away.key, to: away.to.id });
  await t.box.linked;
  assert.strictEqual(t.db.refs[far.ref], 'f');
  const cafe = (await t.view()).pairs.find((p) => p.amount === 2.5);
  const cards = async () => (await t.box.list({ fresh: true })).cards.concat((await t.box.list()).likely).filter((c) => c.amount === 2.5).length;
  const had = await cards();
  await t.lots.apart(cafe.key);
  assert.strictEqual(await cards(), had + 1);
  await assert.rejects(t.lots.apart(cafe.key), refused(409));
  await assert.rejects(t.lots.apart('t:x'), refused(400));
  t.stop();
}

// Cortex arrêté pendant les dix secondes : rien n'est parti, rien ne repart seul ; « Envoyer plusieurs » aussi
async function stopped() {
  const a = op('LUNOR', 10, ymd(5));
  const t = await setup({ ops: [a], shops: [shop('lunor', 'Lunor')], expenses: [spent('e', 'Lunor', 10, 5)], wait: 5000 });
  const [x] = await t.lot('link');
  await t.lots.apply({ id: ID(1), lot: 'link', items: [{ key: x.key, to: x.to.id }] });
  t.box.close();
  await t.box.linked;
  t.boot();
  assert.deepStrictEqual([t.db.links, (await t.view()).linking, (await t.lot('link')).length], [0, null, 1]);
  t.stop();

  const u = await setup({ mails: [bill('Zola', 12, 4), bill('Fnoc', 13, 5)] });
  const make = () => new SpendBatch({ dir: u.dir, spending: u.spending, tricountCards: u.cards, gapMs: 1, delayMs: 5000 });
  const cards = (await u.spending.list()).cards.map((c) => ({ key: c.key, from: 'mail', name: c.merchant, was: { amount: c.amount, date: c.date }, twins: [], fields: { desc: c.desc, amount: c.amount.toFixed(2), date: c.date, category: 'Loisirs', note: '' } }));
  const batch = make();
  const st = batch.start({ id: ID(2), items: cards, count: 2, cents: 2500 });
  assert(st.waits > 4000 && st.running);
  batch.stop();
  await batch.done;
  assert.deepStrictEqual([batch.status().stopped, batch.status().items.map((i) => i.status), u.db.expenses.length], ['Annulé : rien n\'est parti.', ['left', 'left'], 0]);
  batch.start({ id: ID(3), items: cards, count: 2, cents: 2500 });
  batch.close();
  await batch.done;
  assert.deepStrictEqual([make().status().items.map((i) => i.status), u.db.expenses.length], [['left', 'left'], 0]);
  u.stop();
}

// ---------- le compteur, par les routes ----------
async function routes() {
  const app = await fakeApp();
  app.db.shops = [shop('lunor', 'Lunor'), shop('zola', 'Zola')];
  app.db.expenses = [spent('e', 'Lunor', 10, 5), spent('g', 'Zola', 20, 6)];
  const bank = fakeBank([op('LUNOR', 10, ymd(5)), op('ZOLA', 20, ymd(6)), op('SECRETBAR', 18.4, ymd(3))]);
  const logs = [];
  const real = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(real)) console[k] = (...x) => logs.push(x.join(' '));
  fs.mkdirSync(path.join(base, 'v'));
  const srv = await require(repo + '/server').startServer({ vaultDir: path.join(base, 'v'), port: 0, log: (x) => logs.push(String(x)), bank });
  try {
    const call = async (m, p, body) => { const r = await fetch(srv.url + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    assert.deepStrictEqual((await call('GET', '/api/spending/lots')).lots, []);
    await srv.spending.client.connect({ url: app.url, key: WRITE });
    srv.bankBox.linkWaitMs = 0;
    const v = await call('GET', '/api/spending/lots?fresh=1');
    assert.deepStrictEqual(v.lots.map((l) => [l.id, l.items.length]), [['link', 2]]);
    const p = await call('GET', '/api/pending');
    assert.deepStrictEqual([p.total, p.bank, p.lots], [2, 1, 1], 'une carte, et un lot');
    assert.strictEqual((await call('POST', '/api/spending/lots/apply', { id: ID(1), lot: 'link', items: v.lots[0].items.map((x) => ({ key: x.key, to: x.to.id })) })).status, 200);
    await srv.bankBox.linked;
    assert.strictEqual(app.db.links, 2);
    assert.strictEqual((await call('GET', '/api/pending')).total, 1);
    assert.strictEqual((await call('POST', '/api/spending/lots/undo', { id: 'rien' })).status, 404);
    assert.strictEqual((await call('POST', '/api/spending/lots/stop', {})).status, 200);
  } finally { Object.assign(console, real); srv.close(); srv.server.closeAllConnections?.(); app.server.close(); app.server.closeAllConnections(); }
  assert(!/secretbar|18[.,]4|lunor|zola/i.test(logs.join('\n')), logs.join('\n'));
}

// ---------- décochées : elles redeviennent des cartes, et leur lot ne les reprend plus, même après un redémarrage ----------
async function unticked() {
  const t = await setup({
    tri: [shared('1', 'Fnoc', 49.99, 5), shared('2', 'Zola', 12, 4), shared('3', 'Vieux', 77, 90), shared('4', 'Ancien', 78, 100)],
    ops: [op('LUNOR', 18.4, ymd(5)), op('TEPAL', 23.4, ymd(9))], shops: [shop('lunor', 'Lunor'), shop('tepal', 'Tepal')],
    expenses: [spent('r1', 'Fnoc', 49.99, 5, { myShare: 25 }), spent('r2', 'Zola', 12, 4), spent('l', 'Lunor', 18.4, 5), spent('t', 'Tepal', 23.4, 9), spent('vieille', 'Avant', 5, 100)],
  });
  await t.view();
  const split = async (lot, run, keep) => {
    const all = await t.lot(lot);
    assert.strictEqual(all.length, 2, lot);
    await t.lots.apply({ id: ID(run), lot, items: all.filter((x) => x.name === keep).map((x) => ({ key: x.key, to: x.to?.id })), no: all.filter((x) => x.name !== keep).map((x) => x.key) });
    await t.box.linked;
  };
  await split('known', 81, 'Fnoc');
  await split('old', 82, 'Vieux');
  await split('link', 83, 'Lunor');
  t.boot();
  const v = await t.view();
  assert.deepStrictEqual(v.lots, [], 'aucun lot ne les reprend');
  assert.strictEqual(v.doubt, 2, 'Zola et Ancien ont leur carte');
  assert.deepStrictEqual(v.pairs.map((x) => [x.name, x.why]), [['Tepal', 'tu l\'as décochée']]);
  assert.strictEqual(t.db.links, 1);
  assert.strictEqual(t.posts(), 0, 'rien n\'est parti');
  t.stop();
}

// ---------- un remboursement noté dans Mes Dépenses n'est jamais une dépense : ni rangé, ni relié à un paiement ----------
async function refunds() {
  const back = (id, desc, amount, ago, more = {}) => spent(id, desc, amount, ago, { category: 'Remboursements reçus', ...more });
  // un achat vu dans un mail ou dans Tricount, au même prix et au même nom qu'un remboursement noté, même tapé dans Cortex
  let t = await setup({
    mails: [bill('Fnoc', 49.99, 5), bill('Zola', 12, 4), bill('Brico', 30, 3)], tri: [shared('p', 'Pizzas', 41, 6)],
    expenses: [back('r1', 'Fnoc', 49.99, 4), back('r2', 'Pizzas', 41, 6), back('r3', 'Zola', 12, 4, { note: 'réf. cortex m0a1b2c3d' }), spent('i', 'Brico', 30, 3, { category: 'Virements internes' })],
  });
  let v = await t.view();
  assert.ifError(v.error);
  assert.deepStrictEqual([v.lots.filter((l) => l.id === 'known'), v.typed], [[], []]);
  assert.strictEqual(v.doubt, 4, 'chacun garde sa carte');
  assert.strictEqual(await settle({ spending: t.spending, tricountCards: t.cards }), 0, '« Trier tout seul » non plus');
  t.stop();

  // sur le compte : le paiement et l'argent rendu, même nom, même montant ; seule la rentrée va avec le remboursement
  const v1 = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });
  const pay = v1('pay', 'VIREMENT A MLE LINA DORVAL', -25, 6);
  t = await setup({ ops: [pay], shops: [shop('dorval', 'Dorval')], expenses: [back('R1', 'Dorval', 25, 5)] });
  t.db.categories.push({ id: 'rr', name: 'Remboursements reçus', icon: '', color: '#888', budget: null });
  v = await t.view();
  assert.deepStrictEqual([v.lots, v.pairs, v.doubt], [[], [], 1], 'le paiement seul : une question, même si l\'appli le croit déjà là');
  await t.lots.apply({ id: ID(91), lot: 'link', items: [{ key: 'b:pay', to: 'R1' }] }); // une vieille page, ou une demande forgée
  await t.box.linked;
  assert.deepStrictEqual([t.db.links, t.box.linkState().done], [0, 0]);
  t.bank.list = [pay, v1('got', 'VIREMENT DE MLE LINA DORVAL', 25, 5), v1('villa', 'VIREMENT A VILLA DES PINS', -90, 3)];
  t.boot();
  v = await t.view();
  assert.deepStrictEqual((await t.lot('link')).map((x) => [x.key, x.to.id, x.income]), [['b:got', 'R1', true]]);

  // cette rentrée réduit une part : reliée, elle la réduit toujours, et une seule fois
  assert.strictEqual((await t.box.send('villa', { desc: 'Villa', category: 'Loisirs', shared: true, received: { refs: ['got'] } })).expense.myShare, 65);
  await t.take('link', 92);
  await t.box.linked;
  assert.deepStrictEqual([t.db.refs.got, t.db.refs.pay, t.box.state.marks.got.for, t.box.state.marks.got.loose], ['R1', undefined, 'villa', undefined]);
  assert.strictEqual((await t.box.incomes('pay')).find((x) => x.ref === 'got').free, false);
  assert.strictEqual(t.db.expenses.length, 2);
  t.stop();
}

// ---------- la ligne que Cortex ajoute seul à un Tricount (lib/tricount-auto.js) : ni carte, ni lot avec son prélèvement ----------
async function automatic() {
  const { fake, URL_OK, entry, eur, MOI, BOB } = fakeTri;
  // le prélèvement du mois, il y a quelques jours, et ceux des deux mois d'avant
  const last = new Date(Date.now() - 2 * 864e5);
  const at = (back) => new Date(last.getFullYear(), last.getMonth() - back, Math.min(last.getDate(), 28), 12);
  const day = (d) => ymd((Date.now() - d) / 864e5);
  const debit = (back) => ({ ref: 'muz' + back, label: 'PRLV SEPA MUZIKO', amount: -11.99, bookedOn: day(at(back)), paidOn: null });
  const line = (id, back) => entry(id, { description: 'Muziko', date: day(at(back)) + ' 11:00:00.000000', category: 'ENTERTAINMENT', amount: eur('-11.99'), membership_owned: MOI, allocations: [[MOI, eur('-6.00')], [BOB, eur('-5.99')]] });
  for (const lose of [null, 'after']) { // la réponse de Tricount arrive, ou se perd
    const net = await fake();
    net.st.registry.all_registry_entry = [line('a', 2), line('b', 1)];
    const t = await setup({ ops: [debit(2), debit(1)], shops: [shop('muziko', 'Muziko')], real: (dir) => new Tricount({ dir, base: net.base }) });
    const { tricount } = t.cards;
    const l = await tricount.add(URL_OK);
    await tricount.choose(l.id, 'm-moi');
    const now = () => Date.now() + t.off;
    const write = new TricountWrite({ dir: t.dir, tricount, cards: t.cards, bankBox: t.box, spending: t.spending, now });
    const auto = new TricountAuto({ write, now });
    t.off = at(0) - 864e5 - Date.now(); // allumé la veille du prélèvement
    const [h] = (await auto.view()).habits;
    await auto.enable(h.key, h);
    t.off = 0;
    t.bank.list = [debit(2), debit(1), debit(0)];
    net.st.lose = lose;
    await auto.tick();
    net.st.lose = null;
    const added = net.st.registry.all_registry_entry.slice(2).map((x) => x.RegistryEntry);
    assert.deepStrictEqual(added.map((x) => x.date.slice(0, 10)), [day(at(0))], 'la ligne est bien dans le tricount');
    await tricount.refresh(l.id, { click: true });
    const mine = 't:' + l.id + ':' + added[0].uuid;
    const check = async (what) => {
      const v = await t.view();
      assert.ifError(v.error);
      const tri = await t.cards.list({ fresh: true, all: true });
      assert(![...tri.cards, ...tri.likely, ...(tri.changes || [])].some((c) => mine.endsWith(c.key)), what + ' : pas de carte');
      assert(!JSON.stringify([v.lots, v.pairs, v.hold, v.typed]).includes(added[0].uuid), what + ' : dans aucun lot');
      return v;
    };
    let v = await check('ajoutée');
    assert(!v.lots.filter((x) => x.id !== 'add').some((x) => x.items.some((i) => i.key === 'b:muz0')), 'son prélèvement n\'est rangé avec rien');
    assert((await t.box.list({ fresh: true })).cards.some((c) => c.key === 'muz0' || c.ref === 'muz0'), 'il reste à ajouter, une fois');
    t.boot(); // redémarré
    await check('après un redémarrage');
    await t.box.send('muz0', { desc: 'Muziko', category: 'Loisirs' });
    v = await check('le prélèvement envoyé');
    assert.strictEqual(t.db.expenses.length, 1, 'une seule dépense');
    t.stop();
    net.server.close();
    net.server.closeAllConnections();
  }
}

// ---------- read_my_money (lib/money-answer.js) : reliée ou rangée par un lot, une dépense compte une fois ----------
async function counted() {
  const t = await setup({
    ops: [op('LUNOR', 10, ymd(5)), op('ZOLA', 20, ymd(6)), op('FNOC', 30, ymd(4)), op('BRICO', 41, ymd(3))],
    shops: [shop('lunor', 'Lunor'), shop('zola', 'Zola'), shop('fnoc', 'Fnoc'), shop('brico', 'Brico')],
    tri: [shared('g', 'Fnoc', 30, 4), shared('c', 'Cinex', 12, 7)],
    expenses: [spent('e1', 'Lunor', 10, 5), spent('e2', 'Zola', 20, 6), spent('e3', 'Cinex', 12, 7)],
  });
  const money = new Money({ client: t.spending.client, spending: t.spending });
  const answer = new MoneyAnswer({ money, bankBox: t.box, groups: null, settings: () => ({ assistantMoney: true }), setSetting() {}, stillDue: (ref) => t.lots.stillDue(ref) });
  answer.on = () => true;
  const ask = async () => {
    answer.asked = []; answer.given = [];
    answer.begin('c', 'combien ?');
    const r = await answer.read('c', { about: 'spent', from: ymd(30), to: ymd(0) });
    const n = r.bank.not_added_yet;
    return [r.total, r.count, n.count, n.total].map((x) => String(x).replace(/\s/g, ' '));
  };
  const first = ['42,00 €', '3', '2', '71,00 €']; // Fnoc et Brico pas encore ajoutées
  assert.deepStrictEqual(await ask(), first);
  // « À relier », puis « Déjà dans tes dépenses » : rien ne change
  assert.strictEqual((await t.lot('link')).length, 2);
  await t.take('link', 1);
  await t.box.linked;
  assert.strictEqual(t.db.links, 2);
  assert.deepStrictEqual(await ask(), first, 'reliées');
  assert.deepStrictEqual(await t.take('known', 2), { done: 1, left: 0 });
  assert.deepStrictEqual(await ask(), first, 'rangée');
  // « Même achat vu deux fois » : le paiement est derrière la ligne de Tricount, qui attend encore
  assert.deepStrictEqual((await t.lot('twice')).map((x) => x.key[0]), ['b']);
  await t.take('twice', 3);
  assert.deepStrictEqual(await ask(), first, 'toujours pas dans les dépenses');
  // la ligne de Tricount est ajoutée : une dépense, avant et après la relecture des lots
  const g = (await t.cards.list()).cards.find((c) => c.merchant === 'Fnoc');
  await t.cards.send(g.key, { ...g, amount: '30.00', myShare: '15.00' });
  const last = ['57,00 €', '4', '1', '41,00 €'];
  assert.deepStrictEqual(await ask(), last, 'ajoutée');
  await t.view();
  assert.deepStrictEqual(await ask(), last, 'puis relue');
  // annuler un lot ne la fait pas compter deux fois
  await t.lots.undo({ id: ID(2) });
  assert.deepStrictEqual(await ask(), last, 'annulé');
  t.stop();
}

// ---------- l'assistant, même sans carte (lib/direct-run.js), n'a aucun chemin vers les lots ----------
function assistant() {
  const lib = fs.readdirSync(path.join(repo, 'lib')).filter((f) => /^(ai|direct|actions|brief|third-party)[\w-]*\.js$/.test(f));
  assert.ok(lib.includes('direct-run.js') && lib.includes('ai-claude.js') && lib.includes('actions.js'));
  for (const f of ['mcp.js', ...lib.map((x) => 'lib/' + x)]) assert(!/spending\/lots|bank-cards|spend-?lots|spend-?batch|bank-?box|linkSome/i.test(fs.readFileSync(path.join(repo, f), 'utf8')), f);
}

// ---------- un même marchand, une même catégorie, d'où que vienne la carte ----------
async function sameShop() {
  const past = [...Array.from({ length: 6 }, (_, i) => spent('p' + i, 'Petit' + i, 10, 40 + i, { category: 'Alimentation' })), ...Array.from({ length: 6 }, (_, i) => spent('g' + i, 'Grand' + i, 90, 40 + i, { category: 'Loisirs' }))];
  const t = await setup({
    expenses: past, shops: [{ word: 'muziko', name: 'Muziko', category: 'Abonnements' }],
    ops: [op('MUZIKO', 11.99, ymd(3), { ref: 'mz' }), op('ZEPHYR', 9, ymd(2), { ref: 'z1' }), op('ZEPHYR', 88, ymd(6), { ref: 'z2' }), op('LUNOR', 14, ymd(2), { ref: 'l1' })],
    tri: [shared('1', 'Muziko', 23.5, 20), shared('2', 'Zephyr', 95, 12), shared('3', 'Vakoda', 11, 5), shared('4', 'Vakoda', 97, 9)],
  });
  const all = async () => {
    const [b, c] = [await t.box.list(), await t.cards.list()];
    return Object.fromEntries([...b.cards, ...b.likely, ...c.cards, ...c.likely].map((x) => [x.key.replace('L:', 't'), x]));
  };
  let c = await all();
  // ce que Mes Dépenses sait de ce marchand vaut aussi pour sa carte de Tricount, avec sa raison
  assert.strictEqual(c.mz.category, 'Abonnements');
  assert.strictEqual(c.t1.category, 'Abonnements');
  assert.match(c.t1.categoryWhy, /comme « Muziko » sur ton compte/);
  // personne ne le connaît : la même devinée partout, petit ou gros montant, et toujours dite devinée
  assert.deepStrictEqual([c.z1.category, c.z2.category, c.t2.category, c.t3.category, c.t4.category], ['Alimentation', 'Alimentation', 'Alimentation', 'Alimentation', 'Alimentation']);
  assert.deepStrictEqual([c.z2.guessed, c.t2.guessed, c.t4.guessed], [true, true, true]);
  // sa dernière dépense de ce nom passe toujours avant
  t.db.expenses.push(spent('m1', 'Muziko', 11.99, 60, { category: 'Loisirs' }));
  t.spending.cache = null;
  c = await all();
  assert.deepStrictEqual([c.t1.category, /^comme « Muziko » le/.test(c.t1.categoryWhy)], ['Loisirs', true]);
  // la banque muette ou verrouillée : les cartes de Tricount restent, sans elle
  t.bank.fail = 'La banque est verrouillée.'; t.bank.state = 'locked';
  c = await all();
  assert.deepStrictEqual([c.t1.category, c.t2.category !== undefined], ['Loisirs', true]);
  t.stop();
}
async function sameShopByMail() {
  const t = await setup({ expenses: [], shops: [{ word: 'muziko', name: 'Muziko', category: 'Abonnements' }], ops: [op('MUZIKO', 11.99, ymd(9), { ref: 'mz' })], mails: [bill('Muziko', 7.5, 40)] });
  const [card] = (await t.spending.list({ all: true })).cards;
  const [mine] = (await t.box.list()).cards;
  assert.deepStrictEqual([card?.category, card?.guessed], ['Abonnements', mine.guessed], 'à relire ici si elle l\'est sur la carte de la banque');
  t.stop();
}

// beaucoup de vieux mails rangés d'un coup : la boîte n'est pas relue une fois par carte (24 décembre 2026 : 275 cartes figeaient tout Cortex)
async function manyOld() {
  const reads = async (count) => {
    const t = await setup({ mails: Array.from({ length: count }, (_, i) => bill('Boutik' + i, 10 + i, 100 + i)) });
    const cards = t.spending._cards.bind(t.spending);
    let n = 0;
    t.spending._cards = () => { n++; return cards(); };
    const cost = async (f) => { n = 0; const r = await f(); return [n, r]; };
    const [take, said] = await cost(() => t.take('old', 1));
    assert.strictEqual(said.done, count);
    const [view, seen] = await cost(() => t.view());
    assert.strictEqual(seen.runs[0].items.length, count);
    const [again] = await cost(() => t.lots.apply({ id: ID(1), lot: 'old', items: [{ key: 'm:x' }] }));
    const [undo, back] = await cost(() => t.lots.undo({ id: ID(1) }));
    assert.strictEqual(back.undone, count);
    assert.strictEqual((await t.lot('old')).length, count);
    t.stop();
    return { take, view, again, undo };
  };
  assert.deepStrictEqual(await reads(40), await reads(3), 'autant de lectures de la boîte pour 40 cartes que pour 3');
}

// les mêmes boucles ailleurs : la banque, la boîte, Tricount et le disque sont demandés autant de fois pour 30 cartes que pour 3
async function noLoops() {
  const count = async (n) => {
    const each = (f) => Array.from({ length: n }, (_, i) => f(i));
    const n1 = { box: 0, tri: 0, disk: 0 };
    const spy = (o, name, k) => { const real = o[name]; o[name] = (...a) => { n1[k]++; return real.apply(o, a); }; };
    const write = secrets.writePrivate;
    secrets.writePrivate = (...a) => { n1.disk++; return write(...a); };
    let t = await setup({
      mails: each((i) => bill('Boutik' + i, 10 + i, 5)), tri: each((i) => shared('t' + i, 'Gite' + i, 700 + i, 9)),
      expenses: [...each((i) => spent('r' + i, 'Boutik' + i, 10 + i, 5)), ...each((i) => spent('t' + i, 'Gite' + i, 700 + i, 9))],
    });
    spy(t.spending, '_cards', 'box'); spy(t.cards, '_all', 'tri');
    const cost = async (f) => { Object.assign(n1, { box: 0, tri: 0, disk: 0 }); const from = t.bank.reads; await f(); return [n1.box, n1.tri, n1.disk, t.bank.reads - from]; };
    const out = {};
    const known = (await t.lot('known')).map((x) => ({ key: x.key, to: x.to.id }));
    assert.strictEqual(known.length, 2 * n);
    out.ranger = await cost(() => t.lots.apply({ id: ID(1), lot: 'known', items: known }));
    assert.strictEqual(t.lots.state.runs[0].keys.length, 2 * n);
    out.regarder = await cost(() => t.view());
    out.annuler = await cost(() => t.lots.undo({ id: ID(1) }));
    assert.strictEqual((await t.lot('known')).length, 2 * n);
    out.garder = await cost(() => t.lots.apply({ id: ID(2), lot: 'known', items: known.slice(0, 1), no: known.slice(1).map((x) => x.key) }));
    assert.strictEqual((await t.lot('known')).length, 0, 'décochées : elles gardent leur carte');
    // n mails rangés derrière n paiements qui attendent encore
    t.stop();
    t = await setup({ mails: each((i) => bill('Boutik' + i, 10 + i, 5)), ops: each((i) => op('DUPIN', 300 + i, ymd(4), { ref: 'o' + i })) });
    await t.view();
    const mails = t.spending._cards().map((c) => c.key);
    t.spending.ignore(mails);
    mails.forEach((k, i) => { t.lots.state.behind['m:' + k] = 'b:o' + i; });
    spy(t.spending, '_cards', 'box'); spy(t.cards, '_all', 'tri');
    out.derriere = await cost(() => t.view());
    assert.strictEqual(Object.keys(t.lots.state.behind).length, n, 'leurs paiements attendent : elles restent de côté');
    out.ignorer = await cost(() => t.box.ignore(each((i) => 'o' + i)));
    await t.view();
    assert.strictEqual(Object.keys(t.lots.state.behind).length, 0, 'répondus : elles reviennent');
    secrets.writePrivate = write;
    t.stop();
    return out;
  };
  assert.deepStrictEqual(await count(30), await count(3));
}
// un tri illisible est dit : par la liste de Mes Dépenses (`told`), sinon par l'écran des lots
async function unread() {
  const t = await setup({ mails: [bill('Zola', 12, 4)], expenses: [spent('r', 'Zola', 12, 4)] });
  const list = t.spending.list.bind(t.spending);
  t.spending.list = async (o) => ({ ...await list(o), error: 'Mes Dépenses ne répond pas.' });
  let v = await t.view();
  assert.deepStrictEqual([v.ready, v.told, v.error], [false, true, 'Mes Dépenses ne répond pas.']);
  t.spending.list = list;
  t.box.list = async () => { throw new Error('illisible'); };
  v = await t.view();
  assert.deepStrictEqual([v.ready, v.told, v.error], [false, undefined, 'illisible']);
  t.stop();
}
// un mail n'est lu qu'une fois, mais relu s'il change ; pareil pour une dépense de l'appli
async function readAgain() {
  const m = bill('Zola', 12, 4);
  const t = await setup({ mails: [m], expenses: [spent('r', 'Autre', 99, 4)] });
  assert.strictEqual(t.spending._cards()[0].amount, 12);
  m.content = m.content.replace(/12/g, '13');
  assert.strictEqual(t.spending._cards()[0].amount, 13);
  const e = { id: 1, desc: 'Zola', note: '', amount: 5, date: ymd(1) };
  assert.strictEqual(sideOf(e), sideOf(e));
  e.amount = 6; e.note = 'réf. cortex 0123abcd';
  assert.deepStrictEqual([sideOf(e).amount, sideOf(e).ref], [6, '0123abcd']);
  t.stop();
}

(async () => {
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk); // sans PowerShell à chaque écriture
  for (const f of [rules, manyOld, noLoops, readAgain, unread, assistant, mails, refunds, automatic, counted, unticked, devices, twice, attached, whole, sameShop, sameShopByMail, link, stopped, routes]) { try { await f(); } catch (e) { e.message = f.name + ' : ' + e.message; throw e; } }
  console.log('lots OK');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
