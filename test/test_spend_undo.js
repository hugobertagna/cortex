// « Annuler » juste après « Ajouter » (lib/spend-undo.js) : la dépense que Cortex vient d'écrire repart de Mes Dépenses et sa
// carte revient, pour la banque, un mail et un Tricount. Jamais une autre dépense, jamais une déjà là, jamais une changée
// depuis, une seule fois, et rien ne repart en double après. Faux Mes Dépenses, fausse banque, faux Tricount.
// L'écran : test_account_page.js. La route refusée à l'assistant : test_routes.js.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { mailItem } = require(repo + '/lib/items');
const { Money } = require(repo + '/lib/money');
const { Spending } = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { BankBox } = require(repo + '/lib/bank-box');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { BankApp } = require(repo + '/lib/bank-app');
const { SpendUndo, KEEP_MS } = require(repo + '/lib/spend-undo');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { URL_OK, fake } = require('./fakes/tricount');

const day = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const refused = (status, re) => (e) => { assert.strictEqual(e.status, status, e.message); assert.match(e.message, re); return true; };

let n = 0;
async function setup({ ops = [], mails = [] } = {}) {
  const dir = path.join(scratch, 'undo-' + ++n);
  fs.mkdirSync(dir, { recursive: true });
  const app = await fakeApp();
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const clock = { t: Date.now() };
  const now = () => clock.t;
  const spending = new Spending({ items: new Map(mails.map((m) => [m.id, m])) }, { dir, client, own: () => new Set(['moi@x.fr']), now });
  const money = new Money({ client, spending });
  const bank = ops.length ? fakeBank(ops) : undefined;
  const box = new BankBox({ dir, bank, spending, client, now });
  if (bank) spending.bank = box;
  const undo = new SpendUndo({ money, boxes: { bank: box, mail: spending }, now });
  const deletes = () => app.db.seen.filter((x) => x.method === 'DELETE').length;
  return { dir, app, db: app.db, client, clock, now, spending, money, box, undo, deletes, stop: () => { money.close(); app.server.close(); app.server.closeAllConnections(); } };
}

async function fromTheBank() {
  const t = await setup({ ops: [op('VELTA', 12, day(2), { ref: 'v' }), op('ORLINE', 7.8, day(1), { ref: 'o' }), op('VIR JEAN', -5, day(1), { ref: 'in' })] });
  const add = async (ref, more = {}) => {
    const r = t.undo.keep('bank', ref, await t.box.send(ref, { desc: ref, category: 'Loisirs', ...more }));
    await t.undo.added.get(r.undo)?.print; // relue avant que l'essai ne la change
    return r;
  };
  const keys = async () => (await t.box.list()).cards.map((c) => c.key).sort();
  await t.box.list();
  const r = await add('v');
  assert(r.undo && r.expense.id);
  assert.deepStrictEqual(await keys(), ['o']);
  await t.undo.undo(r.undo);
  assert.deepStrictEqual([t.db.expenses.length, t.deletes(), t.money.leaving.size, t.money.trouble], [0, 1, 0, null], 'partie tout de suite, sans attente');
  assert.deepStrictEqual(await keys(), ['o', 'v'], 'sa carte est revenue');
  await assert.rejects(t.undo.undo(r.undo), refused(404, /Trop tard/), 'une seule fois');
  // ajoutée de nouveau : une seule dépense
  const again = await add('v');
  assert(again.undo && !again.already);
  assert.strictEqual(t.db.expenses.length, 1);

  // changée dans l'appli depuis : on n'y touche pas
  t.db.expenses[0].amount = 99;
  await assert.rejects(t.undo.undo(again.undo), refused(409, /a changé/));
  assert.deepStrictEqual([t.db.expenses.length, t.deletes()], [1, 1]);
  t.db.expenses[0].amount = 12;
  // sa note, son événement, sa photo : à lui aussi, même si le nom et le montant n'ont pas bougé
  for (const [k, v] of [['note', 'avec Zoé'], ['eventId', 'ev1'], ['hasPhoto', true], ['sharedWith', 'Zoé']]) {
    const was = t.db.expenses[0][k];
    t.db.expenses[0][k] = k === 'note' ? `${v} · ${was}` : v;
    await assert.rejects(t.undo.undo(again.undo), refused(409, /a changé/), k);
    t.db.expenses[0][k] = was;
  }
  assert.deepStrictEqual([t.db.expenses.length, t.deletes()], [1, 1]);
  // Mes Dépenses en panne : dit, rien de perdu, et un nouvel essai marche
  t.db.failEdit = 500;
  await assert.rejects(t.undo.undo(again.undo), refused(502, /n'a pas été supprimée/));
  assert.deepStrictEqual([t.db.expenses.length, t.money.trouble], [1, null]);
  assert.deepStrictEqual(await keys(), ['o'], 'toujours dans les dépenses : pas de carte');
  t.db.failEdit = 'lost'; // supprimée, mais la réponse se perd
  await t.undo.undo(again.undo);
  assert.strictEqual(t.db.expenses.length, 0);
  assert.deepStrictEqual(await keys(), ['o', 'v']);

  // deux appuis : une suppression
  const twice = await add('o');
  const before = t.deletes();
  const two = await Promise.allSettled([t.undo.undo(twice.undo), t.undo.undo(twice.undo)]);
  assert.deepStrictEqual(two.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  assert.strictEqual(t.deletes(), before + 1);

  // trop tard, ou déjà là avant : pas d'« Annuler »
  const late = await add('o');
  t.clock.t += KEEP_MS + 1000;
  await assert.rejects(t.undo.undo(late.undo), refused(404, /onglet « Dépenses »/));
  // l'appli a relié une dépense d'avant au lieu d'en écrire une : jamais d'« Annuler », elle n'est pas de Cortex
  const old = new BankApp({ call: async () => ({ outcome: 'linked', expense: { id: 'x', desc: 'Loyer', amount: 9, date: day(3) } }) });
  const tied = await old.add({ ref: 'q' }, {});
  assert.strictEqual(tied.linked, true);
  assert.strictEqual(t.undo.keep('bank', 'q', { ok: true, ...tied }).undo, undefined);
  // pas relue juste après l'ajout : rien n'est retiré à l'aveugle
  const read = t.money._current;
  t.money._current = async () => { throw new Error('coupé'); };
  const blind = t.undo.keep('bank', 'o', { ok: true, expense: { id: t.db.expenses[0].id } });
  await new Promise((r) => { setImmediate(r); });
  t.money._current = read;
  await assert.rejects(t.undo.undo(blind.undo), refused(409, /pas pu relire/));
  assert.strictEqual(t.undo.keep('bank', 'o', { ok: true, already: true, expense: { id: 'x' } }).undo, undefined);
  for (const bad of [undefined, '', 'x', {}, '__proto__']) await assert.rejects(t.undo.undo(bad), refused(404, /Trop tard/));
  assert.strictEqual(t.db.expenses.length, 1);
  t.stop();
}

// l'argent reçu compté dans la part redevient une rentrée
async function withMoneyBack() {
  const t = await setup({ ops: [op('VELTA', 12, day(2), { ref: 'v' }), op('VIR JEAN', -5, day(1), { ref: 'in' })] });
  await t.box.list();
  const r = t.undo.keep('bank', 'v', await t.box.send('v', { desc: 'Velta', category: 'Loisirs', received: { refs: ['in'] } }));
  assert.strictEqual(r.expense.myShare, 7);
  assert.strictEqual((await t.box.list()).income.length, 0);
  await t.undo.undo(r.undo);
  assert.deepStrictEqual((await t.box.list()).income.map((c) => c.key), ['in']);
  t.stop();
}

async function fromAMail() {
  const mail = mailItem({ uid: 1, messageId: '<u1@x>', to: [{ address: 'moi@x.fr' }], from: { name: 'Velta', address: 'facture@velta.fr' }, subject: 'Votre facture Velta', date: new Date(Date.now() - 2 * 864e5), text: 'Merci pour votre achat.\nTotal payé : 12,00 €' }, { account: 'moi', accountName: 'Moi' });
  const t = await setup({ mails: [mail] });
  const card = (await t.spending.list()).cards[0];
  assert(card, 'une carte de mail');
  const fields = { desc: 'Velta', amount: '12', date: card.date, category: 'Loisirs' };
  const r = t.undo.keep('mail', card.key, await t.spending.send(card.key, fields));
  assert.strictEqual((await t.spending.list()).cards.length, 0);
  await t.undo.undo(r.undo);
  assert.strictEqual(t.db.expenses.length, 0);
  assert.deepStrictEqual((await t.spending.list()).cards.map((c) => c.key), [card.key]);
  await t.spending.send(card.key, fields);
  assert.strictEqual(t.db.expenses.length, 1);
  t.stop();
}

async function fromTricount() {
  const t = await setup();
  const tri = await fake();
  const now = () => Date.parse('2026-12-23T10:00:00Z');
  const tricount = new Tricount({ dir: t.dir, base: tri.base, now });
  const cards = new TricountCards({ dir: t.dir, tricount, spending: t.spending, client: t.client, now });
  t.undo.boxes.tricount = cards;
  const { id } = await tricount.add(URL_OK, { click: true });
  tricount.choose(id, 'm-moi');
  const pizza = (await cards.list()).cards.find((c) => c.desc === 'Pizza');
  const send = async () => t.undo.keep('tricount', pizza.key, await cards.send(pizza.key, { ...pizza, category: 'Loisirs' }));
  const has = async () => (await cards.list()).cards.some((c) => c.key === pizza.key);
  const r = await send();
  assert(r.undo && !(await has()));
  await t.undo.undo(r.undo);
  assert.strictEqual(t.db.expenses.length, 0);
  assert(await has());
  const again = await send(); // sans le souvenir de l'envoi d'avant, qui la dirait déjà partie
  assert(!again.already);
  assert.strictEqual(t.db.expenses.length, 1);
  // la ligne comptée par un ajout depuis la banque (lib/groups.js) : retirée avec lui, la ligne attend de nouveau
  await t.undo.undo(again.undo);
  for (const written of [false, true]) {
    if (written) cards.tie(pizza.key, { desc: 'Pizza' });
    const key = 'w' + written;
    t.undo.boxes.other = { unsend: async () => {} };
    const e = await t.client.call('POST', '/api/expenses', { desc: 'Pizza', amount: 30, category: 'Loisirs', date: day(1) });
    const r2 = t.undo.keep('other', key, { ok: true, expense: { id: e.id } });
    cards.counted(pizza.key, e.id);
    assert.strictEqual(cards.marks[pizza.key].remoteId, String(e.id));
    await t.undo.undo(r2.undo);
    assert.strictEqual(await has(), !written);
    assert.strictEqual(cards.marks[pizza.key]?.remoteId ?? null, null);
  }
  tri.server?.close();
  t.stop();
}

// la réponse s'est perdue, puis la dépense est retrouvée : c'est bien ce clic qui l'a écrite, donc « Annuler » est là.
// Trouvée là sans qu'on sache qui l'a écrite : jamais
async function afterACut() {
  const mail = mailItem({ uid: 1, messageId: '<u1@x>', to: [{ address: 'moi@x.fr' }], from: { name: 'Velta', address: 'facture@velta.fr' }, subject: 'Votre facture Velta', date: new Date(Date.now() - 2 * 864e5), text: 'Merci pour votre achat.\nTotal payé : 12,00 €' }, { account: 'moi', accountName: 'Moi' });
  const t = await setup({ ops: ['a', 'b', 'c', 'd', 'e'].map((ref, i) => op('ORLINE', 7 + i, day(1 + i), { ref })) });
  const f = (ref) => ({ desc: 'Orline ' + ref, category: 'Loisirs' });
  const send = async (ref, more) => t.undo.keep('bank', ref, await t.box.send(ref, { ...f(ref), ...more }));
  const n = () => t.db.expenses.length;
  await t.box.list();
  // entre Cortex et Mes Dépenses : écrite, réponse perdue, retrouvée par le second appel du même clic
  t.db.fail = 'lost';
  const a = await send('a');
  assert.deepStrictEqual([a.already, Boolean(a.undo), n()], [true, true, 1]);
  await t.undo.undo(a.undo);
  assert.strictEqual(n(), 0);
  // deux appels sans réponse, puis un nouveau clic
  t.db.fail = 'lost';
  const real = t.client.call.bind(t.client);
  let cut = 0;
  t.client.call = async (m, p, b) => { const r = await real(m, p, b).catch((e) => { throw e; }); if (p === '/api/bank' && b.action === 'add' && cut-- > 0) throw Object.assign(new Error('coupé'), { status: 502 }); return r; };
  t.db.fail = null; cut = 2;
  await assert.rejects(t.box.send('b', f('b')), (e) => e.unsure === true);
  const b = await send('b');
  assert.deepStrictEqual([b.already, Boolean(b.undo), n()], [true, true, 1]);
  // entre l'écran et Cortex : le second appui rend le même « Annuler », un seul pour la dépense
  const twice = await send('b');
  assert.deepStrictEqual([twice.already, twice.undo, n()], [true, b.undo, 1]);
  assert.strictEqual(t.undo.tokenOf('bank', 'b'), b.undo);
  await t.undo.undo(twice.undo);
  assert.deepStrictEqual([n(), t.undo.tokenOf('bank', 'b')], [0, null]);
  // déjà là avant ce clic (un autre Cortex) : rien à annuler d'ici
  t.db.expenses.push({ id: 'autre', desc: 'Orline c', note: '', amount: 9, category: 'Loisirs', date: day(3), myShare: null, sharedWith: '', eventId: null });
  t.db.refs.c = 'autre';
  t.spending.cache = null;
  cut = 1;
  const c = await send('c');
  assert.deepStrictEqual([c.already, c.undo], [true, undefined], 'elle y était avant');
  // Cortex redémarré entre les deux clics : plus de preuve, pas d'« Annuler »
  cut = 2;
  await assert.rejects(t.box.send('d', f('d')), (e) => e.unsure === true);
  t.box.tried.clear();
  assert.strictEqual((await send('d')).undo, undefined);
  // arrivée au premier essai, puis la carte dit autre chose : ce n'est plus ce qu'il voit, pas d'« Annuler »
  cut = 2;
  await assert.rejects(t.box.send('e', f('e')), (e) => e.unsure === true);
  assert.strictEqual((await send('e', { desc: 'Autre nom' })).undo, undefined);
  t.stop();

  // un mail, puis une ligne de Tricount : arrivée après coup, retrouvée par sa référence au nouvel essai
  const { HOLD_MS } = require(repo + '/lib/spending');
  const m = await setup({ mails: [mail] });
  const card = (await m.spending.list()).cards[0];
  const fields = { desc: 'Velta', amount: '12', date: card.date, category: 'Loisirs' };
  m.db.fail = 'late';
  await assert.rejects(m.spending.send(card.key, fields), (e) => e.unsure === true);
  m.db.arrive();
  m.clock.t += HOLD_MS + 1;
  const r = m.undo.keep('mail', card.key, await m.spending.send(card.key, fields));
  assert.deepStrictEqual([r.already, Boolean(r.undo), m.db.expenses.length], [true, true, 1]);
  await m.undo.undo(r.undo);
  assert.deepStrictEqual([m.db.expenses.length, (await m.spending.list({ fresh: true })).cards.length], [0, 1]);
  const id = 'a'.repeat(32);
  m.db.fail = 'late';
  await assert.rejects(m.spending.add(id, fields), (e) => e.unsure === true);
  m.db.arrive();
  m.clock.t += HOLD_MS + 1;
  const typed = await m.spending.add(id, fields);
  assert.deepStrictEqual([typed.already, typed.mine], [true, true]);
  const later = await m.spending.add(id, fields);
  assert.deepStrictEqual([later.already, later.mine], [true, undefined], 'un second appui rend l\'« Annuler » déjà donné, jamais un nouveau');
  m.stop();
}

(async () => {
  await fromTheBank();
  await afterACut();
  await withMoneyBack();
  await fromAMail();
  await fromTricount();
  console.log('« Annuler » après « Ajouter » : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
