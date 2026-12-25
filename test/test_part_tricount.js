// Ma part sans groupe (lib/groups.js hintFor, lib/bank-box.js, lib/tricount-cards.js) : un achat déjà noté dans un Tricount ne
// part pas au prix entier, un lien seulement probable est une question, l'argent rendu par un ami n'est pas un revenu, et une
// dépense dite « la même » mais comptée en entier se corrige au clic. Tout est inventé ; ni vraie banque, ni vrai Tricount.
process.env.TZ = 'Europe/Paris';
/* global document, window, innerWidth, pend, spendState -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');
const { URL_OK, eur, fake } = require('./fakes/tricount');
const { dataDir } = require(repo + '/lib/items');
const { Groups } = require(repo + '/lib/groups');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank } = require('./fakes/bank');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { Spending } = require(repo + '/lib/spending');
const { Money } = require(repo + '/lib/money');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { BankBox } = require(repo + '/lib/bank-box');
const { SpendLots } = require(repo + '/lib/spend-lots');
const { SpendBatch } = require(repo + '/lib/spend-batch');
const { readable, nameOf } = require(repo + '/lib/bank-cards');
const { settled } = require(repo + '/lib/payback');
const { shopKey } = require(repo + '/lib/subscriptions');
const View = require(repo + '/public/spending-view.js');
const { pending } = require(repo + '/lib/pending');
const Account = require(repo + '/public/spend-account.js');

const eq = assert.deepStrictEqual;
const op = (ref, label, amount, day) => ({ ref, label, amount, bookedOn: day, paidOn: day });
const spend = (id, desc, amount, date, o = {}) => ({ id, desc, note: '', amount, category: 'Loisirs', date, myShare: null, sharedWith: '', ...o });
const line = (uuid, desc, amount, date, shares, o = {}) => ({ uuid, desc, amount, date, shares, payer: 'moi', kind: 'expense', active: true, foreign: false, coherent: true, currency: 'EUR', local: null, category: '', ...o });
const REFUNDS = { id: 'rr', name: 'Remboursements reçus', icon: '', color: '#888', budget: null };

let n = 0;
async function world({ ops, entries = [], expenses = [], refunds = true, written = {}, shops = [], part = { when: 'now' } }) {
  const app = await fakeApp();
  if (refunds) app.db.categories.push({ ...REFUNDS });
  app.db.expenses = expenses;
  app.db.shops = shops;
  const dir = path.join(scratch, 'part-' + (++n));
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank(ops);
  const lists = [{ id: 'T1', title: 'La coloc', currency: 'EUR', me: 'moi', members: [{ uuid: 'moi', name: 'Testeur' }, { uuid: 'u0', name: 'Ana' }, { uuid: 'u1', name: 'Bilal' }], error: null, readAt: 1, entries: entries.map((e) => ({ ...e, key: 'T1:' + e.uuid })) }];
  const tricount = { status: () => ({ lists: lists.map(({ entries: e, ...l }) => ({ ...l, count: e.length })) }), entries: (id) => lists.find((l) => l.id === id).entries, refreshDue: async () => {} };
  const now = () => Date.parse('2026-12-23T10:00:00');
  const spending = new Spending({ items: new Map() }, { dir, client, now });
  const kept = { tricountPart: { ask: true, ...part } }; // d'office, une part réglée sans virement n'est pas demandée : essayé à part
  const cards = new TricountCards({ dir, tricount, spending, client, now, settings: () => kept, setSetting: (k, v) => { kept[k] = v; } });
  const box = new BankBox({ dir, bank, spending, client, now });
  const G = new Groups({ dir, tricount, tricountCards: cards, spending, client, bank, bankBox: box, now });
  G.written = async () => written;
  box.hintFor = (o) => G.hintFor(o);
  box.joinGroup = (id, o, how) => G.accept(id, o, how);
  box.leaveGroup = (o, did) => G.release(o, did);
  cards.paidParts = () => G.paidParts();
  cards.unseenBacks = () => G.unseenBacks();
  const read = () => { G.soon = null; return box.list({ fresh: true, all: true }); };
  const card = async (ref) => { const l = await read(); return [...l.cards, ...l.likely, ...l.income].find((c) => c.key === ref); };
  return { app, box, G, cards, spending, dir, now, money: new Money({ client, spending, now }), read, card, lists, close: () => app.server.close() };
}
const half = (v) => ({ moi: v / 2, u0: v / 2 });
const html = (c) => View.cardHtml(c, { categories: (c.allowed || []).map((name) => ({ name })), events: [], spent: {}, readAt: 1 }).replace(/&#39;/g, '\'').replace(/&nbsp;/g, ' ');

// ---------- un achat payé en entier pour quelqu'un d'autre : plus de question, mais le paiement se lit ----------
async function gift() {
  const ops = [op('velo', 'CB ATELIER DU CYCLE', -15, '2026-12-08'), op('fleurs', 'CB MARGUERITE', -24, '2026-12-12'), op('livre', 'CB LIBRAIRIE', -31, '2026-12-14'), op('taxi', 'CB TAXI', -18, '2026-12-15')];
  const entries = [
    line('a', 'Réparation', 15, '2026-12-08', { u0: 15 }), // le même jour, au centime
    line('b', 'Fleurs Marguerite', 24, '2026-12-10', { moi: 0, u0: 12, u1: 12 }), // deux jours avant, le même nom
    line('c', 'Cadeau', 31, '2026-12-11', { u0: 31 }), // seul le prix est pareil : pas sûr
    line('d', 'Taxi', 18, '2026-12-15', half(18)),
  ];
  const w = await world({ ops, entries });
  const keys = (l) => ['cards', 'likely', 'income'].flatMap((k) => l[k].map((c) => c.key)).sort();
  const row = (l, ref) => l.rows.find((r) => r.ref === ref);
  let l = await w.read();
  eq(keys(l), ['livre', 'taxi'], 'sûr : plus de question ; pas sûr, ou ma part dedans : la question reste');
  eq(['velo', 'fleurs', 'livre'].map((r) => [row(l, r).state, row(l, r).others]), [['others', { to: 'Ana', list: 'La coloc', line: 'Réparation' }], ['others', { to: 'Ana, Bilal', list: 'La coloc', line: 'Fleurs Marguerite' }], ['new', undefined]]);
  eq([row(l, 'velo').amount, row(l, 'velo').date], [15, '2026-12-08'], 'l\'argent sorti se lit toujours');
  const say = Account.seenHtml(row(l, 'velo')).replace(/&#39;/g, '\'');
  assert(/Payé pour Ana/.test(say) && /ta part est de 0\s€/.test(say) && /data-ac-do="again"/.test(say), say);
  assert(/Payé pour Ana/.test(Account.listHtml(l.rows, l).html));
  eq(Account.counts(l.rows), { add: 2, compare: 0, income: 0 });
  eq(w.app.db.expenses, [], 'rien n\'est parti');
  const calm = { all: () => [], list: () => [], waiting: () => [] };
  eq((await pending({ actions: calm, mailActions: calm, profile: calm, spending: w.spending, tricountCards: w.cards, bankBox: w.box })).bank, 2, 'la pastille non plus ne les compte pas');
  // l'ajouter quand même : sa carte revient et y reste, après un redémarrage aussi
  await w.box.again('velo');
  w.box.state = null;
  l = await w.read();
  eq([keys(l), row(l, 'velo').state], [['livre', 'taxi', 'velo'], 'new']);
  await assert.rejects(w.box.again('livre'), (e) => e.status === 409);
  await w.box.send('velo', { desc: 'Atelier', category: 'Loisirs' });
  eq(w.app.db.expenses.map((e) => e.amount), [15]);
  w.close();
  // elle ressemble à une dépense déjà notée, ou un envoi n'a pas eu de réponse : la question reste
  const x = await world({ ops: [ops[0]], entries: [entries[0]], expenses: [spend('E1', 'Atelier du cycle', 15, '2026-12-09')] });
  eq((await x.read()).likely.map((c) => c.key), ['velo']);
  x.close();
  const y = await world({ ops: [ops[0]], entries: [entries[0]] });
  await y.read();
  y.box.state.marks.velo = { status: 'unsure', at: 1 };
  eq(keys(await y.read()), ['velo']);
  y.close();
  // le Tricount est dans un groupe : pareil, sûr ou non
  const v = await world({ ops: ops.slice(0, 3), entries: entries.slice(0, 3) });
  const { id } = await v.G.create({ name: 'La coloc', people: ['Ana', 'Bilal'], lists: { T1: 'all' } });
  assert(id);
  eq(keys(await v.read()), ['livre']);
  v.close();
  // la ligne corrigée dans Tricount, avec une part à lui : la question revient toute seule
  const z = await world({ ops: [ops[0]], entries: [entries[0]] });
  eq(keys(await z.read()), []);
  z.lists[0].entries[0].shares = half(15);
  eq(keys(await z.read()), ['velo']);
  z.close();
}

// ---------- un achat déjà dans un Tricount, sans aucun groupe ----------
async function bought() {
  const w = await world({ ops: [op('film', 'PRLV SEPA CINEBOX', -14.6, '2026-12-05'), op('seul', 'ACHAT CB LIBRAIRIE', -9, '2026-12-06')], entries: [line('a', 'Cinebox', 14.6, '2026-12-05', half(14.6))] });
  const c = await w.card('film');
  assert(c.hint, 'la part est proposée sans groupe');
  eq([c.hint.kind, c.hint.sure, c.hint.name, c.hint.people, c.hint.total, c.hint.part, c.hint.already, c.decide], ['tricount', true, 'La coloc', 2, 14.6, 7.3, 0, 'part']);
  const h = html(c);
  assert(/Dans le Tricount « La coloc »/.test(h) && !/Pour le groupe/.test(h) && /data-sp-mypart="7.3"/.test(h), h);
  eq((await w.card('seul')).hint ?? null, null, 'pas dans le Tricount : rien');
  await w.box.send('film', { desc: 'Cinebox', category: 'Loisirs', shared: true, myShare: '7.3', sharedWith: 'La coloc', hint: c.hint.id });
  const [e] = w.app.db.expenses;
  eq([w.app.db.expenses.length, e.amount, e.myShare, e.sharedWith], [1, 14.6, 7.3, 'La coloc'], 'le prix débité, et ma part');
  const t = await w.cards.list({ fresh: true, all: true });
  eq([t.cards, t.likely, t.changes, w.cards.marks['T1:a'].remoteId], [[], [], [], String(e.id)], 'la carte de Tricount n\'est pas reproposée');
  w.close();
}

// ---------- la ligne que Cortex vient d'écrire : sûre, même si un autre paiement du même prix la dispute ----------
async function written() {
  const ops = [op('x', 'ACHAT CB ALPHA', -22, '2026-12-05'), op('y', 'ACHAT CB BETA', -22, '2026-12-06')];
  const entries = [line('a', 'Repas du midi', 22, '2026-12-06', half(22))];
  let w = await world({ ops, entries, written: { 'b:y': 'T1:a' } });
  eq([(await w.card('y')).hint?.part, (await w.card('y')).hint?.sure, (await w.card('x')).hint ?? null], [11, true, null]);
  w.close();
  // sans elle : deux paiements possibles, donc une question, jamais une part appliquée seule
  w = await world({ ops, entries });
  const c = await w.card('y');
  eq([c.hint.sure, c.hint.part, c.shared, c.myShare, c.decide], [false, 11, false, null, 'part']);
  const h = html(c);
  assert(/C'est « Repas du midi »/.test(h) && !/class="c-b main"[^>]*data-sp-mypart/.test(h), h);
  // « en entier » : rien n'est relié ; « ma part » : relié, et l'autre paiement n'est plus demandé
  await w.box.send('y', { desc: 'Repas', category: 'Loisirs', shared: true, myShare: '11', sharedWith: 'La coloc', hint: c.hint.id });
  eq([w.G.state.ties.yes, (await w.card('x')).hint ?? null], [{ 'b:y': ['t:T1:a'] }, null]);
  w.close();
}

// ---------- les lots (lib/spend-lots.js) : une part proposée n'est jamais cochée d'avance, ni envoyée au prix entier ----------
async function lots() {
  const ops = [op('film', 'PRLV SEPA CINEBOX', -14.6, '2026-12-05'), op('x', 'ACHAT CB ALPHA', -22, '2026-12-10'), op('y', 'ACHAT CB BETA', -22, '2026-12-17'), op('p', 'ACHAT CB GAMMA', -9, '2026-12-06'), op('q', 'ACHAT CB DELTA', -31, '2026-12-08')];
  const entries = [line('a', 'Cinebox', 14.6, '2026-12-05', half(14.6)), line('b', 'Repas du midi', 22, '2026-12-13', half(22))];
  const w = await world({ ops, entries });
  w.app.db.shops = ['Cinebox', 'Alpha', 'Beta', 'Gamma', 'Delta'].map((name) => ({ word: name.toLowerCase(), name, category: 'Loisirs' }));
  w.spending.rescan();
  const L = new SpendLots({ dir: w.dir, spending: w.spending, tricountCards: w.cards, bankBox: w.box, now: w.now });
  const batch = new SpendBatch({ dir: w.dir, spending: w.spending, tricountCards: w.cards, bankBox: w.box, gapMs: 1 });
  const view = async () => { w.G.soon = null; const v = await L.view({ fresh: true }); assert.ifError(v.error); return v; };
  const lot = (v, id) => (v.lots.find((l) => l.id === id)?.items || []).map((i) => i.key).sort();
  let v = await view();
  eq([(await w.card('film')).hint.sure, (await w.card('x')).hint?.sure, (await w.card('y')).hint?.sure], [true, false, false]);
  eq(lot(v, 'add').filter((k) => k[0] === 'b'), ['b:p', 'b:q'], 'ni la part sûre, ni la part à confirmer');
  eq(lot(v, 'known').concat(lot(v, 'link')), []);
  // cochée à la main, ou avant que la part soit connue : le serveur la laisse, et le dit
  const items = ['film', 'x', 'p'].map((key) => { const o = ops.find((z) => z.ref === key); return { key, from: 'bank', name: key, was: { amount: -o.amount, date: o.paidOn }, twins: [], fields: { desc: key, amount: String(-o.amount), date: o.paidOn, category: 'Loisirs', shared: false } }; });
  batch.start({ id: 'lot-aaaaaaaaaaaaaaaaaaaa', items, count: 3, cents: 4560 });
  await batch.done;
  eq(batch.status().items.map((i) => i.status), ['left', 'left', 'sent']);
  assert.match(batch.status().items[1].why, /partage/);
  eq(w.app.db.expenses.map((e) => e.amount), [9]);
  // le paiement et sa ligne de Tricount : un seul achat, compté à ma part
  v = await view();
  eq(lot(v, 'twice'), ['b:film']);
  await L.apply({ id: 'lot-bbbbbbbbbbbbbbbbbbbb', lot: 'twice', items: [{ key: 'b:film' }] });
  await w.cards.send('T1:a', { desc: 'Cinebox', amount: '14.6', date: '2026-12-05', category: 'Loisirs', shared: true, myShare: '7.3', sharedWith: 'La coloc' });
  v = await view();
  eq(w.app.db.expenses.map((e) => [e.amount, e.myShare]).pop(), [14.6, 7.3]);
  assert(!lot(v, 'add').includes('b:film'));
  eq(w.app.db.expenses.length, 2);
  w.close();
}

// ---------- « Envoyer plusieurs » : un virement entre ses comptes, coché quand même, attend sa réponse ----------
async function inside() {
  const w = await world({ ops: [op('out', 'VIREMENT VERS LIVRET A', -150, '2026-12-05'), op('p', 'ACHAT CB GAMMA', -9, '2026-12-06')], entries: [] });
  eq([(await w.card('out')).decide, (await w.card('p')).decide === 'inside'], ['inside', false]);
  const batch = new SpendBatch({ dir: w.dir, spending: w.spending, tricountCards: w.cards, bankBox: w.box, gapMs: 1 });
  const item = (key, amount, date, category) => ({ key, from: 'bank', name: key, was: { amount, date }, twins: [], fields: { desc: key, amount: String(amount), date, category } });
  batch.start({ id: 'lot-cccccccccccccccccccc', items: [item('out', 150, '2026-12-05', 'Autre'), item('p', 9, '2026-12-06', 'Loisirs')], count: 2, cents: 15900 });
  await batch.done;
  eq(batch.status().items.map((i) => i.status), ['left', 'sent']);
  assert.match(batch.status().items[0].why, /virement entre tes comptes.*sa carte te demande/);
  eq(w.app.db.expenses.map((e) => e.amount), [9], 'aucune fausse dépense');
  // sa catégorie choisie « Virements internes » : c'est sa réponse
  w.app.db.categories.push({ id: 'vi', name: 'Virements internes', icon: '', budget: null });
  batch.seen();
  batch.start({ id: 'lot-dddddddddddddddddddd', items: [item('out', 150, '2026-12-05', 'Virements internes')], count: 1, cents: 15000 });
  await batch.done;
  eq([batch.status().items[0].status, w.app.db.expenses.at(-1).category], ['sent', 'Virements internes']);
  w.close();
}

// ---------- « Oui, la même » : comptée au prix entier, dite, corrigée au clic ----------
async function same() {
  const entries = [line('a', 'Cinebox', 14.6, '2026-12-05', half(14.6)), line('b', 'Pizza', 30, '2026-12-07', half(30)), line('c', 'Taxi', 18, '2026-12-08', half(18))];
  const w = await world({ ops: [], entries, expenses: [spend('E1', 'Cinebox', 14.6, '2026-12-05', { note: 'à garder' }), spend('E2', 'Pizza', 30, '2026-12-07', { myShare: 15, sharedWith: 'La coloc' }), spend('E3', 'Taxi', 18, '2026-12-08'), spend('R', 'Virement de Ana', 9, '2026-12-09', { category: 'Revenus' })] });
  await w.cards.list({ fresh: true });
  eq((await w.cards.same('T1:a', 'E1')).whole, true);
  eq((await w.cards.same('T1:b', 'E2')).whole, false, 'déjà à ma part');
  await w.cards.same('T1:c', 'E3');
  const l = await w.cards.list({ fresh: true });
  eq(l.changes.map((c) => [c.key, c.whole.amount, c.whole.share]), [['T1:a', 14.6, 7.3]], 'Ana a rendu le taxi, noté en « Revenus » : juste aussi, donc pas proposé');
  const [it] = View.items({ tri: l }).filter((x) => x.change);
  assert.strictEqual(it.group, 'whole');
  const h = View.changeHtml(it.change);
  assert(/prix entier/.test(h) && /Corriger ma part/.test(h) && /Laisser/.test(h), h);
  eq(w.app.db.expenses.find((e) => e.id === 'E1').myShare, null, 'rien ne part sans le clic');
  await assert.rejects(w.cards.fix('T1:a', 'vieux', w.money), (e) => e.status === 409);
  await w.cards.fix('T1:a', it.change.whole.rev, w.money);
  const e1 = w.app.db.expenses.find((e) => e.id === 'E1');
  eq([e1.amount, e1.myShare, e1.sharedWith, e1.note], [14.6, 7.3, 'La coloc', 'à garder']);
  eq((await w.cards.list({ fresh: true })).changes, []);
  w.app.db.expenses.pop(); // sans ce revenu, le taxi est à corriger ; laissé : plus demandé
  eq((await w.cards.list({ fresh: true })).changes.map((c) => c.key), ['T1:c']);
  w.cards.keepWhole('T1:c');
  eq((await w.cards.list({ fresh: true })).changes, []);
  w.close();
}

// ---------- l'argent rendu par un ami, sans groupe ----------
async function friend() {
  const dinner = (o = {}) => spend('E1', 'Le grand repas', 52, '2026-12-04', { myShare: 26, sharedWith: 'Ana', ...o });
  let w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 26, '2026-12-10')], expenses: [dinner()] });
  let c = await w.card('r');
  eq([c.category, c.hint?.kind, c.hint?.sure, c.hint?.refund], ['Remboursements reçus', 'friend', true, { name: 'Ana', skip: false }]);
  assert.match(html(c), /Le grand repas/);
  assert.match(c.categoryWhy, /remboursement de Ana/);
  // un autre montant, une autre personne à côté : demandé
  w.close();
  w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 40, '2026-12-10'), op('z', 'VIREMENT DE ZOE MARTIN', 26, '2026-12-10'), op('s', 'VIREMENT SOCIETE DORVAL', 26, '2026-12-11')], expenses: [dinner()] });
  c = await w.card('r');
  eq([c.category, c.hint?.sure, c.hint?.refund], ['Revenus', false, { name: 'Ana', skip: true, to: 'Remboursements reçus' }]);
  const h = html(c);
  assert(/C'est le remboursement de Ana \?/.test(h) && /Oui, un remboursement/.test(h) && !/class="c-b main"/.test(h), h);
  eq([(await w.card('z')).hint ?? null, (await w.card('s')).hint ?? null], [null, null]);
  w.close();
  // déjà rendu une fois : le second virement du même montant est demandé
  w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 26, '2026-12-22')], expenses: [dinner(), spend('R1', 'Virement de Ana', 26, '2026-12-06', { category: 'Remboursements reçus' })] });
  eq((await w.card('r')).hint?.sure, false);
  w.close();
  // pas partagée, ou trop vieille : un revenu comme avant ; partagée sous le nom du Tricount : retrouvé par ses membres
  for (const [e, want] of [[dinner({ myShare: null }), null], [dinner({ date: '2026-06-01' }), null], [dinner({ sharedWith: 'La coloc', amount: 78 }), true]]) {
    w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 26, '2026-12-10')], expenses: [e], entries: [line('zz', 'Autre', 5, '2026-01-01', { moi: 5 })] });
    eq((await w.card('r')).hint?.sure ?? null, want);
    w.close();
  }
  // la ligne « remboursement » du Tricount
  w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 33, '2026-12-10')], entries: [line('b', 'Rendu', 33, '2026-12-10', { moi: 33 }, { kind: 'refund', payer: 'u0' })] });
  c = await w.card('r');
  eq([c.category, c.hint.kind, c.hint.sure], ['Remboursements reçus', 'tricount', true]);
  w.close();
}

// ---------- l'ami rend avant que la dépense soit ajoutée : jamais « Revenus » d'office ----------
async function early() {
  const third = (v) => ({ moi: v / 3, u0: v / 3, u1: v / 3 });
  const pub = (o = {}) => line('p', 'Taverne du Port', 75, '2026-12-08', third(75), o);
  const pay = op('p', 'ACHAT CB TAVERNE DU PORT', -75, '2026-12-08');
  const ana = (ref, amount, day, more = '') => op(ref, 'VIREMENT DE ANA DURAND' + more, amount, day);
  const say = (c) => [c.category, c.hint?.sure ?? null, c.hint?.refund?.name ?? null];
  const PROPOSED = ['Remboursements reçus', true, 'Ana'];
  const ASKED = ['Revenus', false, 'Ana'];
  const NOTHING = ['Revenus', null, null];
  const one = async (o, ref = 'r') => { const w = await world(o); const c = await w.card(ref); w.close(); return c; };

  // le virement d'abord, la dépense ensuite : seule sa part compte, rien deux fois
  let w = await world({ ops: [ana('r', 25, '2026-12-10'), pay], entries: [pub()] });
  let c = await w.card('r');
  eq([say(c), c.decide, c.hint.name, c.hint.total, c.hint.myShare], [PROPOSED, 'part', 'Taverne du Port', 75, 25]);
  assert.match(html(c), /Pour « Taverne du Port »/);
  await w.box.send('r', { ...c, hint: c.hint.id });
  const p = await w.card('p');
  eq([p.hint.part, p.hint.sure], [25, true]);
  await w.box.send('p', { ...p, hint: p.hint.id, shared: true, myShare: 25, sharedWith: p.hint.name });
  eq(w.app.db.expenses.map((e) => [e.category === 'Remboursements reçus', e.amount, e.myShare]), [[true, 25, null], [false, 75, 25]]);
  const month = await w.money.month('2026-12');
  eq([month.income, month.spent], [0, 25], JSON.stringify(month));
  w.close();
  // la dépense d'abord : la même réponse, une seule ligne
  const noted = (o) => spend('E1', 'Taverne du Port', 75, '2026-12-08', o);
  eq(say(await one({ ops: [ana('r', 25, '2026-12-10')], entries: [pub()], expenses: [noted({ myShare: 25, sharedWith: 'La coloc' })] })), PROPOSED);
  // des parts inégales : la sienne, pas la moyenne
  eq(say(await one({ ops: [ana('r', 30, '2026-12-10')], entries: [pub({ shares: { moi: 25, u0: 30, u1: 20 } })], expenses: [noted({ myShare: 25, sharedWith: 'La coloc' })] })), PROPOSED);

  // le doute : demandé
  const two = line('q', 'Quilles', 50, '2026-12-05', half(50));
  eq(say(await one({ ops: [ana('r', 25, '2026-12-10')], entries: [pub(), two] })), ASKED, 'deux lignes possibles');
  eq(say(await one({ ops: [ana('r', 25, '2026-12-10')], entries: [pub()], expenses: [noted()] })), ASKED, 'notée au prix entier');
  eq(say(await one({ ops: [ana('r', 25, '2026-12-10', ' VENTE VELO')], entries: [pub()] })), ASKED, 'le motif parle d\'autre chose');
  w = await world({ ops: [ana('r', 25, '2026-12-10'), ana('s', 25, '2026-12-14')], entries: [pub()] });
  eq([say(await w.card('r')), say(await w.card('s'))], [PROPOSED, ASKED], 'déjà rendue par le premier virement');
  // cochée quand même dans « Envoyer plusieurs » : elle attend sa carte
  eq([await w.box.asksPart('r'), await w.box.asksPart('s')], [false, true]);
  const lot = new SpendBatch({ dir: w.dir, spending: w.spending, tricountCards: w.cards, bankBox: w.box, gapMs: 1 });
  lot.start({ id: 'lot-eeeeeeeeeeeeeeeeeeee', items: [{ key: 's', from: 'bank', name: 's', was: { amount: 25, date: '2026-12-14' }, twins: [], fields: { desc: 's', amount: '25', date: '2026-12-14', category: 'Revenus' } }], count: 1, cents: 2500 });
  await lot.done;
  eq([lot.status().items[0].status, lot.status().items[0].why, w.app.db.expenses.length], ['left', 'c\'est peut-être de l\'argent rendu : sa carte te demande', 0]);
  w.close();

  // une vraie rentrée n'est pas prise
  for (const [label, amount, o] of [
    ['VIREMENT DE ANA DURAND', 24, {}], // autre montant
    ['VIREMENT DE SOCIETE DORVAL SALAIRE', 25, {}], ['VIREMENT DE ZOE MARTIN', 25, {}], // personne du Tricount
    ['REMISE CHEQUE ANA', 25, {}], // pas un virement
    ['VIREMENT DE ANA DURAND', 25, { payer: 'u1' }], ['VIREMENT DE ANA DURAND', 25, { date: '2026-06-01' }], ['VIREMENT DE ANA DURAND', 25, { active: false }],
    ['VIREMENT DE ANA DURAND', 25, { currency: 'USD', foreign: true }], ['VIREMENT DE ANA DURAND', 25, { shares: { moi: 50, u1: 25 } }], // pas payée par lui, vieille, retirée, étrangère, sans elle
  ]) eq(say(await one({ ops: [op('r', label, amount, '2026-12-10')], entries: [pub(o)] })), NOTHING, label + JSON.stringify(o));

  // un paiement encore à ajouter, dont Mes Dépenses propose le partage : pareil
  const shop = [{ word: 'cineroc', name: 'Cineroc', category: 'Loisirs', share: 2, with: 'Ana' }];
  const film = op('f', 'ACHAT CB CINEROC', -22, '2026-12-08');
  w = await world({ ops: [ana('r', 11, '2026-12-10'), film], shops: shop });
  eq((await w.card('f')).suggest, { part: 11, with: 'Ana' });
  c = await w.card('r');
  eq([say(c), c.hint.name], [PROPOSED, 'Cineroc']);
  await w.box.send('r', { ...c, hint: c.hint.id });
  eq(w.app.db.expenses.map((e) => e.category), ['Remboursements reçus']);
  w.close();
  eq(say(await one({ ops: [ana('r', 11, '2026-12-10'), film, op('g', 'ACHAT CB CINEROC', -22, '2026-12-09')], shops: shop })), ASKED);
  // le même paiement, vu aussi dans le Tricount : une seule ligne
  eq(say(await one({ ops: [ana('r', 11, '2026-12-10'), film], shops: shop, entries: [line('c', 'Cineroc', 22, '2026-12-08', half(22))] })), PROPOSED);
}

// ---------- son virement qui rembourse quelqu'un, noté dans un Tricount : dit, et jamais compté en plus de ses parts ----------
async function payback() {
  const TO_ANA = 'VIREMENT A ANA DURAND REMBOURSEMENT TRICOUNT';
  const back = (uuid, amount, date, to = 'u0') => line(uuid, 'Remboursement', amount, date, { [to]: amount }, { kind: 'refund', coherent: false }); // comme lib/tricount.js le lit
  const owed = (uuid, desc, mine, date, payer = 'u0') => line(uuid, desc, mine * 2, date, { moi: mine, [payer]: mine }, { payer });
  const pizza = owed('p', 'Pizza', 6, '2026-12-18');
  const taxi = owed('q', 'Taxi', 4, '2026-12-20');
  const partIn = (id, desc, v, date) => spend(id, desc, v, date);
  const same = (key, id) => ({ [key]: { status: 'same', at: 1, remoteId: id, desc: 'x', snap: null } });
  const base = { ops: [op('v', TO_ANA, -10, '2026-12-23')], entries: [pizza, taxi, back('r', 10, '2026-12-23')] };
  const start = async (o = {}, marks = {}) => { const w = await world({ ...base, ...o, expenses: [...(o.expenses || [])] }); Object.assign(w.cards.marks, marks); return w; };
  const say = (c) => [c.hint.out.advice, c.hint.sure, c.decide];
  const btn = (h) => [...h.matchAll(/<button type="button" class="([^"]*)"[^>]*(?:data-pile-act="settled"|data-main)[^>]*>([^<]*)</g)].map((m) => [m[2], /main/.test(m[1])]);
  const queue = async (w) => { const t = await w.cards.list({ fresh: true, all: true }); return [...t.cards, ...t.likely, ...t.apart].map((c) => c.key).sort(); };

  // ses deux parts sont déjà dans Mes Dépenses : « ne pas ajouter » d'abord
  const both = [partIn('E1', 'Pizza', 6, '2026-12-18'), partIn('E2', 'Taxi', 4, '2026-12-20')];
  const marks = { ...same('T1:p', 'E1'), ...same('T1:q', 'E2') };
  let w = await start({ expenses: both }, marks);
  let c = await w.card('v');
  eq(say(c), ['counted', true, 'part']);
  let h = html(c);
  assert.match(h, /Noté dans Tricount « La coloc », le 23 décembre : tu rembourses Ana\./);
  assert(/Pizza, 6\s€/.test(h) && /Taxi, 4\s€/.test(h) && /une seconde fois/.test(h), h);
  eq(btn(h), [['Déjà compté, ne pas ajouter', true], ['Ajouter quand même', false]]);
  assert(!/Pas encore dans tes dépenses/.test(h), 'rien qui dise le contraire');
  assert(!/déjà remboursé/.test(h) && !/data-tri-add/.test(h) && !/Les autres te remboursent/.test(h), h);
  eq(await w.box.asksPart('v'), 'out', '« Envoyer plusieurs » laisse sa carte');
  // rangée : rien n'est parti, la carte « remboursement » de Tricount ne redemande pas ; « Annuler » rend les deux
  eq(await queue(w), ['T1:r']);
  await w.box.ignore('v', 'settled');
  const row = (await w.read()).rows.find((r) => r.ref === 'v');
  eq([row.state, row.why, await queue(w), w.app.db.expenses.length], ['ignored', 'settled', [], 2]);
  await w.box.undoIgnore(['v']);
  eq([(await w.card('v')).hint.out.advice, await queue(w), w.G.state.ties.yes], ['counted', ['T1:r'], {}]);
  // l'ajouter quand même reste possible, une fois
  c = await w.card('v');
  await w.box.send('v', { ...c, hint: c.hint.id });
  eq([w.app.db.expenses.length, await queue(w)], [3, []]);
  w.close();

  // aucune part comptée, et son virement d'avant à Ana est dans Mes Dépenses : « Ajouter », puis ses parts ne sont plus proposées
  const before = { ops: [...base.ops, op('u', TO_ANA, -15, '2026-12-01')], entries: [owed('o', 'Courses', 15, '2026-11-28'), back('s', 15, '2026-12-01'), ...base.entries] };
  w = await start(before);
  await w.box.send('u', { ...(await w.card('u')), hint: null });
  c = await w.card('v');
  eq(say(c), ['add', true, 'part']);
  h = html(c);
  assert(/ne te seront plus proposées/.test(h) && /Pizza/.test(h) && !/Courses/.test(h), h);
  eq(btn(h), [['Ne pas l\'ajouter', false], ['Ajouter', true]]);
  assert((await queue(w)).includes('T1:p'));
  const sent = await w.box.send('v', { ...c, hint: c.hint.id });
  const rest = await queue(w);
  eq(rest.filter((k) => ['T1:p', 'T1:q', 'T1:r'].includes(k)), [], 'réglées par ce virement');
  eq(w.app.db.expenses.length, 2);
  // sa dépense retirée (« Annuler ») : elles reviennent
  w.app.db.expenses = w.app.db.expenses.filter((e) => e.id !== sent.expense.id);
  w.box.unsend('v', sent.expense.id);
  w.cards.uncount(sent.expense.id);
  eq((await queue(w)).filter((k) => ['T1:p', 'T1:q', 'T1:r'].includes(k)), ['T1:p', 'T1:q', 'T1:r']);
  w.close();

  // un virement noté avant : la part qu'il règle ne se propose plus comme une nouvelle dépense, et rien n'est rangé seul
  w = await start({ ops: [op('v', TO_ANA, -10, '2026-12-23')] });
  await w.box.send('v', { ...(await w.card('v')), hint: null });
  delete w.cards.marks['T1:p'];
  let t = await w.cards.list({ fresh: true, all: true });
  let p = t.apart.find((x) => x.key === 'T1:p');
  assert(p && !t.cards.some((x) => x.key === 'T1:p'), JSON.stringify(t.cards));
  assert.match(p.alert, /Ton remboursement à Ana .*le 23 décembre, est déjà dans tes dépenses/);
  assert.match(View.cardHtml(p, { categories: [], events: [], spent: {} }), /class="c-b main" data-skip>Ignorer/);
  w.close();

  // le doute : une question, aucune réponse en avant
  const ask = async (o, m, more) => {
    const x = await start(o, m);
    const card = await x.card('v');
    x.close();
    const page = html(card);
    eq([card.hint.out.advice, btn(page).map((b) => b[1])], ['ask', [false, false]], page);
    for (const re of [].concat(more)) assert.match(page, re);
    return card;
  };
  await ask({ expenses: [both[0]] }, same('T1:p', 'E1'), [/Déjà dans Mes Dépenses : « Pizza, 6\s€ »/, /Pas encore dans Mes Dépenses : « Taxi, 4\s€ »/, /pas les deux/]); // une part sur deux
  await ask({ expenses: both }, {}, /Peut-être déjà dans Mes Dépenses/); // tapées à la main
  await ask({}, {}, /Pas encore dans Mes Dépenses/); // aucune habitude
  await ask({ ops: [op('v', TO_ANA, -20, '2026-12-23')], entries: [pizza, taxi, back('r', 20, '2026-12-23')], expenses: both }, marks, [/Déjà dans Mes Dépenses/, /en compterait une partie deux fois/]); // 10 € de parts pour 20 € rendus : le reste n'est pas expliqué
  await ask({ entries: [back('r', 10, '2026-12-23')] }, {}, /ne trouve pas/); // rien à régler
  await ask({ entries: [pizza, owed('z', 'Musée', 9, '2026-12-19'), back('r', 10, '2026-12-23')], expenses: [] }, {}, /Pas encore/); // le compte ne tombe pas juste
  // un virement d'avant qu'il a laissé de côté n'est pas une habitude
  w = await start(before);
  await w.box.ignore('u');
  eq((await w.card('v')).hint.out.advice, 'ask');
  w.close();

  // un surnom dans Tricount : « peut-être », jusqu'à ce qu'il dise que c'est la bonne personne
  const nick = 'VIREMENT A ZOE MARTIN REMBOURSEMENT TRICOUNT';
  w = await start({ ops: [op('v', nick, -10, '2026-12-23')], expenses: both }, marks);
  c = await w.card('v');
  eq(say(c), ['ask', false, 'part']);
  h = html(c);
  assert.match(h, /Noté dans Tricount « La coloc », le 23 décembre : c'est ce remboursement à Ana \?/);
  assert(/data-bk-who>Oui, c'est bien Ana</.test(h) && /data-bk-who="no">Non</.test(h), h);
  eq(btn(h).map((b) => b[1]), [false, false]);
  await w.box.ignore('v', 'settled');
  eq([w.G.state.ties.yes, (await queue(w)).includes('T1:r')], [{}, true], 'laisser le virement ne dit pas que c\'est elle');
  await w.box.undoIgnore('v');
  await w.box.confirmWho('v');
  c = await w.card('v');
  eq(say(c), ['counted', true, 'part']);
  assert(!/data-bk-who/.test(html(c)));
  await w.box.ignore('v', 'settled');
  await w.box.undoIgnore('v');
  eq((await w.card('v')).hint.sure, true, 'sa réponse reste');
  w.close();

  // ajoutée alors que la situation a changé depuis l'écran : rien ne part
  w = await start();
  c = await w.card('v');
  Object.assign(w.cards.marks, same('T1:p', 'E1'), same('T1:q', 'E2'));
  w.app.db.expenses.push(...both);
  w.spending.cache = null;
  await assert.rejects(w.box.send('v', { ...c, hint: c.hint.id }), (e) => e.status === 409 && /rien n'est parti/i.test(e.message));
  eq(w.app.db.expenses.length, 2);
  w.close();

  // ce qu'un remboursement règle : seulement ce qui tombe juste, jamais ce qu'un remboursement d'avant a déjà réglé
  const list = (...entries) => ({ id: 'T1', me: 'moi', entries: entries.map((e) => ({ ...e, key: 'T1:' + e.uuid })) });
  const rule = (l, key = 'r', other = 'u0') => { const x = settled(l, ['t:T1:' + key], other); return [x.parts.map((y) => y.key.slice(3)), x.exact]; };
  const r = back('r', 10, '2026-12-23');
  eq(rule(list(pizza, taxi, r)), [['p', 'q'], true]);
  eq(rule(list(pizza, owed('q', 'Taxi', 4, '2026-12-20', 'u1'), r)), [['p', 'q'], true], 'il rend tout à une seule personne');
  eq(rule(list(owed('o', 'Courses', 15, '2026-11-28'), back('s', 15, '2026-12-01'), pizza, taxi, r)), [['p', 'q'], true]);
  eq(rule(list(owed('o', 'Courses', 10, '2026-11-28'), back('s', 10, '2026-12-01'), r))[1], false, 'déjà réglée une fois');
  eq(rule(list(pizza, owed('m', 'Musée', 8, '2026-12-19'), line('b', 'Bus', 8, '2026-12-20', half(8)), r))[1], false, 'ce qu\'Ana lui devait est déduit');
  eq(rule(list(pizza, owed('m', 'Musée', 10, '2026-12-19'), r)), [['m'], true], 'une seule part de ce montant');
  eq(rule(list(pizza, taxi, owed('z', 'Cinéma', 7, '2026-12-24'), r)), [['p', 'q'], true], 'ce qui vient après n\'en est pas');

  // pas un remboursement noté : la carte d'avant
  w = await start({ entries: [pizza] });
  c = await w.card('v');
  eq([c.hint?.out ?? null, /Tu l'ajoutes à tes dépenses/.test(html(c))], [null, true]);
  w.close();
}

// ---------- « ma part compte quand je rembourse », d'office : plus aucune question, son virement compte, et ce qui se règle sans virement est dit ----------
async function later() {
  const TO_ANA = 'VIREMENT A ANA DURAND REMBOURSEMENT TRICOUNT';
  const back = (uuid, amount, date, to = 'u0') => line(uuid, 'Remboursement', amount, date, { [to]: amount }, { kind: 'refund', coherent: false });
  const owed = (uuid, desc, mine, date, payer = 'u0', o = {}) => line(uuid, desc, mine * 2, date, { moi: mine, [payer]: mine }, { payer, ...o });
  const same = (key, id) => ({ [key]: { status: 'same', at: 1, remoteId: id, desc: 'x', snap: null } });
  const pizza = owed('p', 'Pizza', 6, '2026-12-18', 'u0', { category: 'FOOD_AND_DRINK' });
  const taxi = owed('q', 'Taxi', 4, '2026-12-20', 'u0', { category: 'TRANSPORT' });
  const entries = [pizza, taxi, back('r', 10, '2026-12-23')];
  const ops = [op('v', TO_ANA, -10, '2026-12-23')];
  const SINCE = { when: 'back', ask: true, since: '2026-12-01' };
  const list = async (w) => { w.G.soon = null; const t = await w.cards.list({ fresh: true, all: true }); return { ...t, keys: [...t.cards, ...t.likely, ...t.apart].map((c) => c.key).sort() }; };
  const lost = async (w) => (await list(w)).later.lost;
  const add = { desc: 'Ma part', date: '2026-12-21', category: 'Transport' };

  // d'office, sans aucun réglage gardé : rien à demander, tout reste à lire, rien n'est marqué ni envoyé
  let w = await world({ ops, entries: [...entries, line('s', 'Rendu', 5, '2026-12-19', { moi: 5 }, { kind: 'refund', payer: 'u0', coherent: false })], part: null });
  let t = await list(w);
  eq([t.keys, t.part, t.older, w.cards.marks, w.app.db.expenses.length], [[], 'back', 0, {}, 0]);
  eq([t.later.count, t.later.amount, t.later.lost, t.later.rows.map((x) => [x.name, x.amount, x.by, x.to, x.refund])], [2, 10, [], [['Remboursement', 10, undefined, 'Ana', true], ['Taxi', 4, 'Ana', undefined, false], ['Rendu', 5, 'Ana', undefined, true], ['Pizza', 6, 'Ana', undefined, false]]]);
  eq(w.cards.part().since, '2026-12-23', 'compte à partir de ce jour');
  w.close();

  // son virement est proposé une fois, avec la catégorie de ce qu'il règle ; « tout de suite » rend les cartes et leur texte
  w = await world({ ops, entries, part: null });
  let c = await w.card('v');
  eq([c.hint.out.advice, c.hint.sure, c.category, c.guessed, c.categoryWhy], ['add', true, 'Alimentation', true, 'il règle surtout « Pizza »']);
  assert.match(html(c), /Tu comptes ta part quand tu rembourses/);
  assert.throws(() => w.cards.setPart('jamais'), /illisible/);
  w.cards.setPart('now');
  t = await list(w);
  eq([t.keys, t.part, t.later, (await w.card('v')).hint.out.advice], [['T1:p', 'T1:q', 'T1:r'], 'now', null, 'ask']);
  assert.match(t.cards[0].alert, /comptée maintenant/);
  // le virement ajouté, puis il change d'avis : ses parts ne reviennent pas comme de nouvelles dépenses
  w.cards.setPart('back');
  c = await w.card('v');
  await w.box.send('v', { ...c, hint: c.hint.id });
  eq([w.app.db.expenses.length, w.app.db.expenses[0].category, await w.card('v')], [1, 'Alimentation', undefined]);
  w.cards.setPart('now');
  eq([w.app.db.expenses.length, (await list(w)).keys], [1, []]);
  w.close();

  // une part déjà ajoutée avant, puis remboursée : son virement ne se propose pas comme une dépense de plus
  const spent = (id, desc, v, day) => spend(id, desc, v, day);
  w = await world({ ops, entries, part: SINCE, expenses: [spent('E1', 'Pizza', 6, '2026-12-18'), spent('E2', 'Taxi', 4, '2026-12-20')] });
  Object.assign(w.cards.marks, same('T1:p', 'E1'), same('T1:q', 'E2'));
  eq([(await w.card('v')).hint.out.advice, await lost(w)], ['counted', []]);
  w.close();
  // une seule des deux : une question, jamais « Ajouter » d'avance
  w = await world({ ops, entries, part: SINCE, expenses: [spent('E1', 'Pizza', 6, '2026-12-18')] });
  Object.assign(w.cards.marks, same('T1:p', 'E1'));
  eq((await w.card('v')).hint.out.advice, 'ask');
  w.close();

  // compensée sans virement : il a payé les courses pour Ana. Comptée nulle part, donc dite, et ajoutée d'un clic
  const netted = [pizza, taxi, line('k', 'Courses', 20, '2026-12-21', half(20))];
  // d'office, rien ne le demande et rien n'est compté ; son réglage le demande, puis se tait de nouveau
  w = await world({ ops: [], entries: netted, part: { ...SINCE, ask: false } });
  t = await list(w);
  eq([t.partAsk, t.later.lost, t.later.asks, t.later.unread, t.later.rows.length > 0, w.app.db.expenses.length], [false, [], 0, false, true, 0]);
  await assert.rejects(w.cards.lost('T1', 10, add), /a changé/, 'pas demandée : rien à ajouter');
  assert.throws(() => w.cards.setAsk('oui'), /illisible/);
  w.cards.setAsk(true);
  eq([(await lost(w)).map((x) => x.amount), w.cards.part().when, w.cards.part().since], [[10], 'back', '2026-12-01']);
  w.cards.setPart('now');
  w.cards.setPart('back');
  eq(w.cards.part().ask, true, 'l\'autre choix ne l\'efface pas');
  w.cards.setAsk(false);
  eq(await lost(w), []);
  w.close();
  w = await world({ ops: [], entries: netted, part: SINCE });
  eq(await lost(w), [{ id: 'T1', title: 'La coloc', amount: 10, date: '2026-12-21', desc: 'Ma part, La coloc', category: 'Alimentation', unsure: false }]);
  await assert.rejects(w.cards.lost('T1', 3, add), /a changé/);
  await assert.rejects(w.cards.lost('T2', 10, add), /a changé/);
  await w.cards.lost('T1', 10, { ...add, amount: '999', noDebit: false });
  let [e] = w.app.db.expenses;
  eq([w.app.db.expenses.length, e.amount, e.category, /sans débit bancaire/.test(e.note)], [1, 10, 'Transport', true], 'le montant vient de Cortex, et la banque ne la cherche pas');
  t = (await list(w)).later;
  eq([t.lost, t.count, t.amount, t.rows.map((x) => x.done), w.cards.waiting().rows], [[], 0, 0, [true, true], []], 'ces parts n\'attendent plus rien');
  await assert.rejects(w.cards.lost('T1', 10, add), /a changé/, 'jamais deux fois');
  // un autre Cortex, qui ne le sait pas : la même référence, donc toujours une seule dépense
  w.cards.setSetting('tricountPart', SINCE);
  eq([(await w.cards.lost('T1', 10, add)).already, w.app.db.expenses.length], [true, 1]);
  // une nouvelle compensation se dit seule ; « Ne pas la compter » n'envoie rien
  w.lists[0].entries.push(owed('z', 'Glace', 3, '2026-12-22'), line('y', 'Pain', 6, '2026-12-22', half(6)));
  eq((await lost(w)).map((x) => x.amount), [3]);
  await w.cards.lost('T1', 3);
  eq([await lost(w), w.app.db.expenses.length], [[], 1]);
  // il change d'avis : ces parts reviennent, avec un avertissement, jamais prêtes à partir
  w.cards.setPart('now');
  t = await list(w);
  eq([t.cards.filter((x) => x.owed).length, t.apart.map((x) => x.apart)], [0, ['settled', 'settled', 'settled']]);
  w.close();
  // à moitié : 10 dus, 4 compensés, 6 encore dus ; l'assistant le dit
  w = await world({ ops: [], entries: [pizza, taxi, line('k', 'Pain', 8, '2026-12-21', half(8))], part: SINCE });
  eq([(await lost(w)).map((x) => x.amount), w.cards.waiting().owe], [[4], 6]);
  w.cards.setPart('now');
  eq(w.cards.waiting(), null);
  w.close();
  // il avait déjà ajouté ces parts lui-même : rien de perdu ; tapées à la main, sans lien : « peut-être », dit
  w = await world({ ops: [], entries: netted, part: SINCE, expenses: [spent('E1', 'Pizza', 6, '2026-12-18'), spent('E2', 'Taxi', 4, '2026-12-20')] });
  eq((await lost(w)).map((x) => x.unsure), [true]);
  Object.assign(w.cards.marks, same('T1:p', 'E1'), same('T1:q', 'E2'));
  eq(await lost(w), []);
  w.close();
  // une compensation d'avant le réglage n'est pas la sienne ; une devise étrangère : on ne sait pas, donc dit
  w = await world({ ops: [], entries: [owed('a', 'Vieux', 5, '2025-01-05'), line('b', 'Vieux aussi', 10, '2025-01-06', half(10))], part: SINCE });
  eq(await lost(w), []);
  w.lists[0].entries.push({ ...owed('d', 'Resto', 5, '2026-12-20'), foreign: true });
  eq([await lost(w), (await list(w)).later.unread, w.cards.waiting().owe], [[], true, null]);
  w.close();

  // rendu en espèces : aucun virement sur le compte, donc dit au même endroit, après une semaine, et jamais une carte
  const cash = [owed('m', 'Marché', 7, '2026-12-05'), back('n', 7, '2026-12-08')];
  w = await world({ ops: [], entries: cash, part: SINCE });
  eq([(await list(w)).keys, (await lost(w)).map((x) => [x.id, x.who, x.amount, x.date])], [[], [['T1:n', 'Ana', 7, '2026-12-08']]]);
  // la banque illisible en ce moment : rien n'est affirmé
  const real = w.cards.unseenBacks;
  w.cards.unseenBacks = async () => null;
  eq(await lost(w), []);
  w.cards.unseenBacks = real;
  await w.cards.lost('T1:n', 7, add);
  [e] = w.app.db.expenses;
  eq([e.amount, /sans débit bancaire/.test(e.note), await lost(w)], [7, true, []]);
  w.cards.setPart('now');
  t = await list(w);
  eq([t.cards, t.apart.map((x) => [x.key, x.apart])], [[], [['T1:m', 'settled']]], 'sa part ne se propose plus comme une dépense de plus');
  w.close();
  // pas dit : noté avant le réglage, depuis moins d'une semaine, déjà compté par ses parts, ou vu sur le compte
  for (const x of [{ part: { when: 'back', since: '2026-12-10' } }, { entries: [cash[0], back('n', 7, '2026-12-20')] }, { marks: same('T1:m', 'E1'), expenses: [spent('E1', 'Marché', 7, '2026-12-05')] }, { ops: [op('v', TO_ANA, -7, '2026-12-09')] }]) {
    w = await world({ ops: [], entries: cash, part: SINCE, ...x });
    Object.assign(w.cards.marks, x.marks);
    eq(await lost(w), []);
    w.close();
  }
}

// ---------- il a payé un achat pour tous, noté au prix entier : l'avance compte déjà ce qui se compense. Chaque cas : le total final de Mes Dépenses ----------
async function advance() {
  const SINCE = { when: 'back', ask: true, since: '2026-12-01' };
  const three = (mine, a, b) => ({ moi: mine, u0: a, u1: b });
  // il paie 60 (sa part 12, donc 48 d'avance) ; ses parts des achats des autres : 45 ; tout se compense. Sa vraie dépense : 57
  const mine = line('k', 'Kayak', 60, '2026-12-18', three(12, 24, 24));
  const others = [line('p', 'Repas', 75, '2026-12-19', three(25, 25, 25), { payer: 'u0' }), line('q', 'Gîte', 60, '2026-12-20', three(20, 20, 20), { payer: 'u1' })];
  const same = (key, id) => ({ [key]: { status: 'same', at: 1, remoteId: id, desc: 'x', snap: null } });
  const add = { desc: 'Ma part', date: '2026-12-21', category: 'Loisirs' };
  const whole = () => spend('K', 'Kayak', 60, '2026-12-18');
  const part = () => ({ ...whole(), myShare: 12 });
  const start = (o = {}) => world({ ops: [], entries: [mine, ...others], part: SINCE, ...o });
  const list = async (w) => { w.G.soon = null; return w.cards.list({ fresh: true, all: true }); };
  const lost = async (w) => (await list(w)).later.lost;
  const total = (w) => Math.round(w.app.db.expenses.reduce((n, x) => n + (x.category === 'Revenus' ? -1 : 1) * Number(x.myShare ?? x.amount), 0) * 100) / 100;
  const fix = (w, c) => w.cards.fix(c.key, c.whole.rev, w.money);

  // relié, au prix entier : rien à ajouter ; les deux gestes sont dits ensemble, et le total finit juste
  let w = await start({ expenses: [whole()] });
  Object.assign(w.cards.marks, same('T1:k', 'K'));
  let t = await list(w);
  eq([t.later.lost, total(w)], [[], 60]);
  await assert.rejects(w.cards.lost('T1', 45, add), /a changé/);
  let c = t.changes.find((x) => x.whole);
  eq([c.whole.share, c.whole.then], [12, 45]);
  assert.match(View.changeHtml(c).replace(/&nbsp;|\s/g, ' '), /te proposera d'ajouter 45,00 €/);
  await fix(w, c);
  eq([(await lost(w)).map((x) => [x.amount, Boolean(x.hold)]), total(w)], [[[45, false]], 12]);
  await w.cards.lost('T1', 45, add);
  eq([await lost(w), total(w)], [[], 57]);
  // l'inverse : remis au prix entier après avoir ajouté sa part. Dit, à un seul endroit, avec la correction
  Object.assign(w.app.db.expenses.find((x) => x.id === 'K'), { myShare: null });
  t = await list(w);
  eq([total(w), t.later.lost.map((x) => [x.over, x.amount, x.fix.key, x.fix.share]), t.changes.filter((x) => x.whole)], [105, [[true, 45, 'T1:k', 12]], []]);
  await assert.rejects(w.cards.lost('T1', 45, add), /a changé/, 'jamais une seconde fois');
  await assert.rejects(w.cards.lost('T1', 45), /a changé/);
  await w.cards.fix('T1:k', t.later.lost[0].fix.rev, w.money);
  eq([await lost(w), total(w)], [[], 57]);
  // sa part retirée de Mes Dépenses : plus rien n'est compté deux fois
  Object.assign(w.app.db.expenses.find((x) => x.id === 'K'), { myShare: null });
  w.app.db.expenses = w.app.db.expenses.filter((x) => x.id === 'K');
  eq([await lost(w), total(w)], [[], 60]);
  w.close();

  // envoyé par Cortex à sa part, puis remis au prix entier dans l'appli : la vraie dépense compte, pas la marque
  w = await start({ expenses: [part()] });
  Object.assign(w.cards.marks, { 'T1:k': { ...same('T1:k', 'K')['T1:k'], status: 'sent' } });
  eq((await lost(w)).map((x) => x.amount), [45]);
  const shownThen = w.app.db.expenses[0];
  Object.assign(shownThen, { myShare: null });
  await assert.rejects(w.cards.lost('T1', 45, add), /a changé/, 'Mes Dépenses est relu avant l\'ajout');
  eq(total(w), 60);
  w.close();

  // il ressemble seulement : pas d'« Ajouter » avant sa réponse
  w = await start({ expenses: [whole()] });
  t = await list(w);
  eq([t.likely.map((x) => x.key), t.later.lost.map((x) => [x.amount, x.hold])], [['T1:k'], [[45, { name: 'Kayak', amount: 60, date: '2026-12-18', card: true }]]]);
  await assert.rejects(w.cards.lost('T1', 45, add), /d'abord/);
  eq(total(w), 60);
  Object.assign(w.cards.marks, same('T1:k', 'K')); // « C'est la même »
  eq(await lost(w), []);
  w.close();
  // il ressemble à une dépense déjà à sa part : la réponse ne change rien, donc c'est sûr
  w = await start({ expenses: [part()] });
  eq((await lost(w)).map((x) => [x.amount, x.hold]), [[45, undefined]]);
  await w.cards.lost('T1', 45, add);
  eq(total(w), 57);
  w.close();
  // « Ne pas la compter » reste possible sans répondre
  w = await start({ expenses: [whole()] });
  await w.cards.lost('T1', 45);
  eq([await lost(w), total(w)], [[], 60]);
  w.close();

  // un achat entier ne couvre que son avance : 48 d'avance, 70 de parts, dont 22 compensées par un achat à sa part
  w = await start({ entries: [mine, ...others, line('g', 'Glaces', 50, '2026-12-21', { moi: 25, u0: 25 }, { payer: 'u0' }), line('h', 'Essence', 44, '2026-12-21', { moi: 22, u1: 22 })], expenses: [whole(), { ...spend('H', 'Essence', 44, '2026-12-21'), myShare: 22 }] });
  Object.assign(w.cards.marks, same('T1:k', 'K'), same('T1:h', 'H'));
  eq((await lost(w)).map((x) => x.amount), [22]);
  await assert.rejects(w.cards.lost('T1', 22, add), /ressemble/, 'une dépense de 22 est déjà là : montrée d\'abord');
  await w.cards.lost('T1', 22, { ...add, anyway: ['H'] });
  eq(total(w), 104, '12 + 22 + 70');
  w.close();

  // payé avant le réglage, compensé après : l'avance vaut toujours
  w = await start({ entries: [{ ...mine, date: '2026-08-02' }, ...others], expenses: [{ ...whole(), date: '2026-08-02' }] });
  Object.assign(w.cards.marks, same('T1:k', 'K'));
  eq([await lost(w), total(w)], [[], 60]);
  w.close();

  // une partie rendue par virement, notée en « Revenus » : elle a déjà réduit l'avance
  const rendu = (v) => line('r', 'Rendu', v, '2026-12-22', { moi: v }, { kind: 'refund', payer: 'u0', coherent: false });
  const income = (v) => spend('R', 'Virement de Ana', v, '2026-12-22', { category: 'Revenus' });
  w = await start({ entries: [mine, ...others, rendu(3)], expenses: [whole(), income(3)] });
  Object.assign(w.cards.marks, same('T1:k', 'K'));
  eq([await lost(w), total(w), w.cards.waiting().owe], [[], 57, 0]);
  w.close();
  w = await start({ entries: [mine, ...others, rendu(30)], expenses: [whole(), income(30)] });
  Object.assign(w.cards.marks, same('T1:k', 'K'));
  eq([await lost(w), total(w), w.cards.waiting().owe], [[], 30, 27], '30 puis son virement de 27 : 57');
  w.close();

  // l'assistant : réglé, donc plus « pas dans ses dépenses »
  w = await start({ expenses: [whole()] });
  eq(w.cards.waiting(), { owe: 0, rows: [] });
  w.close();
}

// ---------- un surnom dans Tricount, le vrai prénom sur le relevé : demandé, retenu pour cette personne, jamais relié sur un simple montant ----------
async function nickname() {
  const D = '2026-12-20';
  const LABEL = 'VIREMENT INSTANTANE A PAUL DURAND REMBOURSEMENT TRICOUNT TENNIS';
  const lists = (names, entries, o = {}) => [{ id: 'T1', title: 'Tennis', currency: 'EUR', me: 'moi', members: [{ uuid: 'moi', name: 'Testeur' }, ...names.map((name, i) => ({ uuid: 'u' + i, name }))], error: null, readAt: 1, entries: entries.map((e) => ({ ...e, key: 'T1:' + e.uuid })), ...o }];
  const back = (uuid, amount, date) => line(uuid, 'Remboursement', amount, date, { u0: amount }, { kind: 'refund', coherent: false });
  const court = line('c', 'Terrain', 20, '2026-12-15', { moi: 10, u0: 10 }, { payer: 'u0' });
  const at = async (o) => { const w = await world({ part: null, ...o }); w.lists.splice(0, w.lists.length, ...o.lists); w.G.soon = null; return w; };
  const say = (c) => [c.hint?.sure ?? null, c.hint?.out?.advice ?? null];
  const cases = {
    'un autre membre porte ce prénom': { lists: lists(['Zouz', 'Paul'], [court, back('r', 10, D)]), ops: [op('v', LABEL, -10, D)] },
    'un autre virement du même montant, plus tard, à son surnom': { lists: lists(['Zouz'], [court, back('r', 10, D)]), ops: [op('v', LABEL, -10, D), op('x', 'VIREMENT A ZOUZ', -10, '2026-12-23')] },
    'un libellé sans le mot virement': { lists: lists(['Zouz'], [court, back('r', 10, D)]), ops: [op('v', 'PAUL DURAND REMBOURSEMENT TRICOUNT TENNIS', -10, D)] },
  };
  for (const [name, o] of Object.entries(cases)) {
    const w = await at(o);
    const c = await w.card('v');
    eq(say(c), [false, 'ask'], name);
    const h = html(c);
    assert.match(h, /Noté dans Tricount « Tennis », le 20 décembre : c'est ce remboursement à Zouz \?/);
    assert.match(h, /Ajoute-le une fois : tes parts ne compteront pas en plus/);
    eq((await w.G._world()).ties.links.length, 0, `${name} : rien n'est relié tout seul`);
    await w.box.confirmWho('v');
    eq(say(await w.card('v')), [true, 'add'], name);
    eq(w.app.db.expenses.length, 0, 'répondre n\'envoie rien');
    w.close();
  }

  // « Oui » : le virement suivant à la même personne est reconnu, même quand le premier est sorti de la banque
  const two = lists(['Zouz', 'Paul'], [court, back('r', 10, D), line('d', 'Balles', 14, '2026-12-21', { moi: 7, u0: 7 }, { payer: 'u0' }), back('s', 7, '2026-12-22')]);
  let w = await at({ lists: two, ops: [op('v', LABEL, -10, D), op('n', 'VIREMENT A PAUL DURAND', -7, '2026-12-22')] });
  eq((await w.card('n')).hint, null, 'sans un mot de Tricount, un prénom d\'un autre membre ne se devine pas');
  await w.box.confirmWho('v');
  eq(say(await w.card('n')), [true, 'add']);
  assert(!JSON.stringify(w.G.state.ties.who).includes('Paul'), 'une empreinte, jamais un nom');
  delete w.G.state.ties.yes['b:v'];
  w.G.soon = null;
  eq(say(await w.card('n')), [true, 'add'], 'la réponse vaut pour la personne');
  // le lien défait dans Groupes : elle ne vaut plus
  await w.G.tied({ not: 'b:n' });
  eq(w.G.state.ties.who, {});
  w.close();

  // « Non » : plus demandé pour cette personne, et le virement reste une dépense comme une autre
  w = await at({ lists: two, ops: [op('v', LABEL, -10, D), op('n', LABEL, -7, '2026-12-22')] });
  await w.box.confirmWho('v', true);
  eq([(await w.card('v')).hint, (await w.card('n')).hint], [null, null]);
  w.close();

  // le même montant seul, un autre jour, ou un motif qui ne dit rien : pas cette question
  for (const [label, day] of [['VIREMENT A PAUL DURAND', D], [LABEL, '2026-12-28'], ['VIREMENT A PAUL DURAND CADEAU', D]]) {
    w = await at({ lists: lists(['Zouz', 'Paul'], [court, back('r', 10, D)]), ops: [op('v', label, -10, day)] });
    eq((await w.card('v')).hint, null, label);
    w.close();
  }

  // un Tricount d'essai avec la même ligne : celui que le motif nomme d'abord, « Non » passe à l'autre, jamais les deux
  const real = lists(['Zouz'], [court, back('r', 10, D)]);
  const trial = lists(['Zouz'], [], { id: 'T0', title: 'Essai', entries: [{ ...back('r', 10, D), key: 'T0:r' }] });
  w = await at({ lists: [...trial, ...real], ops: [op('v', LABEL, -10, D)] });
  let c = await w.card('v');
  eq([say(c), c.hint.name], [[false, 'ask'], 'Tennis']);
  await w.box.confirmWho('v', true);
  c = await w.card('v');
  eq([say(c)[0], c.hint.name], [false, 'Essai']);
  w.close();
}

// ---------- à la fois un virement entre ses comptes et un partage : une seule question, la plus sûre, sans réponse en avant ----------
async function both() {
  const quiet = (c, ask) => {
    const h = html(c);
    eq([h.match(/<h3 class="sp-q">([^<]*)</)[1], /class="c-b main"/.test(h)], [ask, false], h);
    eq((h.replace(/<details[\s\S]*<\/details>/, '').match(/ \?<\/(h3|b)>/g) || []).length, 1, 'une seule question : ' + h);
    return h;
  };
  const INSIDE = "C'est un virement entre tes comptes ?";
  const meal = spend('E1', 'Le grand repas', 52, '2026-12-04', { myShare: 26, sharedWith: 'Ana' });
  // la rentrée d'Ana, sa part exacte, et le même montant parti le même jour
  let w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 26, '2026-12-10'), op('o', 'ACHAT CB LIBRAIRIE', -26, '2026-12-10')], expenses: [meal] });
  let c = await w.card('r');
  eq([c.decide, c.category, c.hint.sure, c.hint.refund.to], ['part', 'Revenus', false, 'Remboursements reçus'], 'rien de choisi d\'avance');
  assert(/C'est un virement entre mes comptes/.test(quiet(c, "C'est le remboursement de Ana ?")), 'l\'autre réponse reste possible, dans « Détails »');
  eq((await w.card('o')).decide === 'inside', false, 'l\'achat reste une dépense');
  w.close();
  // une ligne « rendu » du Tricount que deux rentrées se disputent : le virement interne d'abord
  w = await world({ ops: [op('r', 'VIREMENT RECU', 33, '2026-12-10'), op('s', 'VIREMENT RECU BIS', 33, '2026-12-11'), op('o', 'VIREMENT EMIS', -33, '2026-12-10')], entries: [line('b', 'Rendu', 33, '2026-12-10', { moi: 33 }, { kind: 'refund', payer: 'u0' })] });
  c = await w.card('r');
  eq([c.decide, c.hint.kind, c.hint.sure], ['inside', 'tricount', false]);
  quiet(c, INSIDE);
  w.close();
  // un virement vers son livret, au prix exact d'une ligne du Tricount : pas une dépense d'office, et sa part reste proposée
  w = await world({ ops: [op('v', 'VIREMENT VERS LIVRET A', -44, '2026-12-05')], entries: [line('a', 'Courses', 44, '2026-12-05', half(44))] });
  c = await w.card('v');
  eq([c.decide, c.hint.part, c.hint.sure], ['inside', 22, false]);
  const h = quiet(c, INSIDE);
  assert(/Non, l'ajouter en entier/.test(h) && /data-sp-mypart="22"/.test(h) && /Peut-être « Courses » du Tricount/.test(h), h);
  w.close();
  // un achat annulé par le marchand le jour même, noté dans le Tricount
  w = await world({ ops: [op('a', 'ACHAT CB LIBRAIRIE', -18, '2026-12-05'), op('b', 'REMBOURSEMENT CB LIBRAIRIE', 18, '2026-12-05')], entries: [line('a', 'Librairie', 18, '2026-12-05', half(18))] });
  c = await w.card('a');
  eq([c.decide, c.hint.part], ['mirror', 9]);
  quiet(c, 'Cet achat a été annulé ?');
  w.close();
  // seul, chacun garde sa réponse proposée
  w = await world({ ops: [op('r', 'VIREMENT DE ANA DURAND', 26, '2026-12-10'), op('v', 'VIREMENT VERS LIVRET A', -44, '2026-12-05')], expenses: [meal] });
  eq([(await w.card('r')).category, (await w.card('v')).decide, /class="c-b main"/.test(html(await w.card('v')))], ['Remboursements reçus', 'inside', true]);
  w.close();
}

// ---------- la catégorie des groupes, et « Prlv » ----------
async function rest() {
  const w = await world({ ops: [op('d', 'ACHAT CB RESTAURANT DU PORT', -80, '2026-12-05')] });
  let g = await w.G.create({ name: 'Voile', people: ['Ana'], total: '80' });
  g = await w.G.link(g.id, { ref: 'd', cost: g.costs[0].id });
  const card = await w.card('d');
  eq([g.budget.todo[0].date, g.category, (await w.G.one(g.id)).category], ['2026-12-05', card.category, card.category], 'la même que dans Mon compte');
  await w.box.setCategory('d', 'Loisirs');
  eq((await w.G.one(g.id)).category, 'Loisirs', 'changée sur sa ligne : ici aussi');
  w.close();
  eq([readable('PRLV SEPA CINEBOX').name, readable('PRELEVEMENT CINEBOX').name, nameOf('PRLV CINEBOX')], ['Cinebox', 'Cinebox', 'Cinebox']);
  eq(shopKey(readable('PRLV SEPA CINEBOX').name), 'cinebox', 'deux prélèvements ne sont pas un même marchand');
}

// ---------- même prix seul, défaire « la même », payé pour un autre, avance pour deux ----------

async function price() {
  const text = (h) => h.replace(/&nbsp;|\s/g, ' ');
  const main = (h) => (/<button[^>]*class="c-b main"[^>]*>([^<]*)/.exec(h) || [])[1] ?? null;
  const entries = [line('a', 'Réparation vélo', 15, '2026-12-08', { moi: 5, u0: 10 }), line('b', 'Concert Zénith', 40, '2026-12-08', half(40)), line('c', 'Taxi', 18, '2026-12-08', half(18))];
  const w = await world({ ops: [], entries, expenses: [spend('E1', 'Billet de train', 15, '2026-12-12'), spend('E2', 'Zenith', 40, '2026-12-11'), spend('E3', 'Trajet', 18, '2026-12-08')] });
  const l = await w.cards.list({ fresh: true });
  const of = (k) => l.likely.find((c) => c.key === 'T1:' + k);
  eq(['a', 'b', 'c'].map((k) => Boolean(of(k).maybe[0].priceOnly)), [true, false, false], 'un mot commun ou le même jour : comme avant');
  eq(of('a').maybe[0].why, ['seul le prix est pareil', '4 jours d\'écart']);
  let h = text(html(of('a')));
  eq(main(h), null, 'ni « Oui » ni « Non » en avant');
  assert(/Au même prix dans Mes Dépenses/.test(h) && !/<b>Déjà dans Mes Dépenses/.test(h) && /seul le prix est pareil/.test(h) && /data-sp-same="E1"/.test(h), h);
  h = text(html(of('b')));
  eq(main(h), 'Oui, la même');
  assert(/<b>Déjà dans Mes Dépenses/.test(h), h);
  // il la dit quand même la même : la correction montre les deux noms, n'est pas en avant, et le lien se défait là
  eq((await w.cards.same('T1:a', 'E1')).whole, true);
  let c = (await w.cards.list({ fresh: true })).changes.find((x) => x.key === 'T1:a');
  eq([c.line, c.desc, c.whole.priceOnly], ['Réparation vélo', 'Billet de train', true]);
  h = text(View.changeHtml(c));
  assert(/« Réparation vélo »/.test(h) && />Billet de train</.test(h) && /data-pile-act="unsame"/.test(h) && main(h) === null && /Corriger ma part/.test(h), h);
  await w.cards.same('T1:b', 'E2');
  c = (await w.cards.list({ fresh: true })).changes.find((x) => x.key === 'T1:b');
  h = text(View.changeHtml(c));
  assert(/« Concert Zénith »/.test(h) && />Zenith</.test(h) && main(h) === 'Corriger ma part', h);
  w.close();

  // la même règle pour une opération de la banque, dont le lien ne se défait pas
  for (const [label, desc, date, want] of [['ACHAT CB VELOCITE', 'Billet de train', '2026-12-12', true], ['ACHAT CB VELOCITE', 'Velocite', '2026-12-10', false], ['ACHAT CB VELOCITE', 'Billet de train', '2026-12-08', false]]) {
    const b = await world({ ops: [op('v', label, -15, '2026-12-08')], expenses: [spend('E1', desc, 15, date)] });
    const l2 = await b.box.list({ fresh: true, all: true });
    const card = l2.likely.find((x) => x.key === 'v');
    if (card) { eq([Boolean(card.maybe[0].priceOnly), main(text(html(card)))], want ? [true, null] : [false, 'Oui, la même'], desc + date); if (want) assert.match(html(card), /Seul le prix est pareil/); } else assert(!want, 'pas de carte à comparer');
    b.close();
  }
}

// ---------- « Oui, la même » d'une carte Tricount se défait : tout de suite, et plus tard ----------
async function unsame() {
  const entries = [line('a', 'Réparation vélo', 15, '2026-12-08', { u0: 15 }), line('b', 'Pizza', 30, '2026-12-08', half(30)), line('c', 'Taxi', 18, '2026-12-08', half(18))];
  const w = await world({ ops: [], entries, expenses: [spend('E1', 'Billet de train', 15, '2026-12-12'), spend('E2', 'Pizza', 30, '2026-12-08'), spend('E3', 'Taxi', 18, '2026-12-08')] });
  const list = () => w.cards.list({ fresh: true });
  await w.cards.same('T1:a', 'E1');
  await w.cards.same('T1:b', 'E2');
  let l = await list();
  eq(l.linked.map((x) => [x.key, x.name, x.to?.desc]), [['T1:a', 'Réparation vélo', 'Billet de train'], ['T1:b', 'Pizza', 'Pizza']]);
  eq([l.changes.map((c) => c.key).sort(), l.likely.map((c) => c.key)], [['T1:a', 'T1:b'], ['T1:c']]);
  eq(await w.cards.unsame('T1:b'), { ok: true, left: null });
  l = await list();
  eq([l.linked.map((x) => x.key), l.changes.map((c) => c.key), l.likely.map((c) => c.key).sort()], [['T1:a'], ['T1:a'], ['T1:b', 'T1:c']], 'sa carte revient, plus de « Corriger ma part »');
  await assert.rejects(w.cards.unsame('T1:b'), (e) => e.status === 409);
  // sa part avait été corrigée : la dépense n'est pas touchée, et c'est dit
  await w.cards.fix('T1:a', l.changes[0].whole.rev, w.money);
  const before = JSON.stringify(w.app.db.expenses);
  eq(await w.cards.unsame('T1:a'), { ok: true, left: { desc: 'Billet de train', share: 0 } });
  eq(JSON.stringify(w.app.db.expenses), before, 'rien ne s\'écrit dans Mes Dépenses');
  // une dépense supprimée depuis : le lien se voit encore, et se défait
  await w.cards.same('T1:c', 'E3');
  w.app.db.expenses = w.app.db.expenses.filter((e) => e.id !== 'E3');
  eq((await list()).linked.map((x) => [x.key, x.to]), [['T1:c', null]]);
  eq(await w.cards.unsame('T1:c'), { ok: true, left: null });
  eq((await list()).cards.map((c) => c.key), ['T1:c']);
  // envoyée, ajoutée au Tricount par Cortex, ou reliée depuis la carte de la banque : rien à défaire ici
  const m = (o) => ({ status: 'same', at: Date.parse('2026-12-20'), remoteId: 'E2', desc: 'x', snap: null, ...o });
  for (const o of [{ status: 'sent' }, { status: 'ignored' }, { written: true }, { bank: true }]) {
    w.cards.marks = { 'T1:b': m(o) };
    eq((await list()).linked, []);
    await assert.rejects(w.cards.unsame('T1:b'), (e) => e.status === 409);
    assert(w.cards.marks['T1:b']);
  }
  w.cards.marks = {};
  w.cards.counted('T1:b', 'E2');
  eq([w.cards.marks['T1:b'].bank, (await list()).linked], [true, []]);
  w.close();
}

// ---------- payé en entier pour quelqu'un d'autre : rangé, lisible, sans question ----------
async function others() {
  const entries = [line('a', 'Réparation vélo', 15, '2026-12-08', { u0: 15 }), line('b', 'Cadeau', 24, '2026-12-08', { moi: 0, u0: 12, u1: 12 }), line('c', 'Taxi', 18, '2026-12-08', half(18))];
  const keys = (l) => ['cards', 'likely', 'apart'].flatMap((k) => l[k].map((c) => c.key));
  for (const part of [{ when: 'now' }, { when: 'back', since: '2026-12-01' }]) {
    // rien qui y ressemble, ou seulement au même prix : pas de carte, et la ligne se lit
    let w = await world({ ops: [], entries, part, expenses: [spend('E1', 'Billet de train', 15, '2026-12-12')] });
    let l = await w.cards.list({ fresh: true });
    eq([keys(l), l.others], [['T1:c'], [{ key: 'T1:a', name: 'Réparation vélo', title: 'La coloc', date: '2026-12-08', amount: 15, to: 'Ana' }, { key: 'T1:b', name: 'Cadeau', title: 'La coloc', date: '2026-12-08', amount: 24, to: 'Ana, Bilal' }]]);
    w.close();
    // notée au prix entier sous son nom : elle compte à tort, donc la question reste utile ; déjà à 0 : plus rien à demander
    for (const [myShare, want] of [[null, ['T1:a', 'T1:c']], [0, ['T1:c']]]) {
      w = await world({ ops: [], entries, part, expenses: [spend('E1', 'Réparation du vélo', 15, '2026-12-09', { myShare })] });
      l = await w.cards.list({ fresh: true });
      eq(keys(l).sort(), want);
      w.close();
    }
  }
  // compensé par une part à lui : jamais « réponds d'abord » pour une carte qui n'existe pas
  const w = await world({ ops: [], part: { when: 'back', since: '2026-12-01' }, entries: [line('a', 'Réparation vélo', 15, '2026-12-08', { u0: 15 }), line('d', 'Repas', 30, '2026-12-10', half(30), { payer: 'u0' })], expenses: [spend('E1', 'Billet de train', 15, '2026-12-12')] });
  eq((await w.cards.list({ fresh: true })).later.lost.map((x) => [x.amount, x.hold]), [[15, undefined]]);
  w.close();
}

// ---------- il a avancé pour deux, et son virement à l'ami compte déjà les deux parts ----------
async function ahead() {
  // la coloc : Ana a payé le repas (sa part 10) et les courses (12,13) ; il lui rend 22,13, mais son virement est de 32,13.
  // À deux : il a noté 20 pour lui et Zoé, sa part 10
  const T1 = [line('m', 'Repas', 40, '2026-12-05', { moi: 10, u0: 20, u1: 10 }, { payer: 'u0' }), line('n', 'Courses', 24.26, '2026-12-06', half(24.26), { payer: 'u0' }), line('r', 'Rendu', 22.13, '2026-12-10', { u0: 22.13 }, { kind: 'refund' })];
  const two = (o = {}) => ({ id: 'T2', title: 'À deux', currency: 'EUR', me: 'moi', members: [{ uuid: 'moi', name: 'Testeur' }, { uuid: 'z', name: 'Zoé' }], error: null, readAt: 1, entries: [{ ...line('p', 'Resto', 20, '2026-12-05', { moi: 10, z: 10 }), key: 'T2:p', ...o }] });
  const start = async ({ expenses, entries = T1, pair = [two()], ops = [] }) => { const w = await world({ ops, entries, expenses }); w.lists.push(...pair); return w; };
  const back = (o = {}) => spend('V', 'Virement à Ana Durand', 32.13, '2026-12-11', o);
  const cardOf = async (w) => { w.G.soon = null; const l = await w.cards.list({ fresh: true }); return [...l.cards, ...l.likely, ...l.apart].find((c) => c.key === 'T2:p'); };
  let w = await start({ expenses: [back()] });
  let c = await cardOf(w);
  eq(c.apart, 'advance');
  assert.match(c.alert.replace(/\s/g, ' '), /Peut-être déjà dans ton virement à Ana du 11 décembre \(32,13 €\).*dépasse de 10,00 €/);
  const h = html(c);
  assert(!/class="c-b main"/.test(h) && /data-skip/.test(h) && /data-main/.test(h), h);
  w.close();
  // le nom n'est que sur le relevé
  w = await start({ expenses: [back({ desc: 'Remboursement' })], ops: [op('v', 'VIREMENT A ANA DURAND', -32.13, '2026-12-11')] });
  await w.box._load();
  w.box.state.marks.v = { status: 'sent', at: 1, id: 'V' };
  eq((await cardOf(w)).apart, 'advance');
  w.close();
  // un seul de ces points manque : la carte habituelle
  const no = {
    'un centime d\'écart': { expenses: [back({ amount: 32.14 })] },
    'le virement n\'est pas noté': { expenses: [] },
    'noté en remboursement reçu': { expenses: [back({ category: 'Remboursements reçus' })] },
    'à quelqu\'un d\'autre': { expenses: [back({ desc: 'Virement à Bilal' })] },
    'un mois après': { expenses: [back({ date: '2027-01-15' })] },
    'pas la même part': { expenses: [back({ amount: 31.13 })], pair: [two({ amount: 18, shares: { moi: 9, z: 9 } })] },
    'un autre jour': { expenses: [back()], pair: [two({ date: '2026-12-01' })] },
    'deux avances possibles': { expenses: [back()], pair: [{ ...two(), entries: [...two().entries, { ...line('q', 'Bar', 20, '2026-12-05', { moi: 10, z: 10 }), key: 'T2:q' }] }] },
    'deux virements possibles': { expenses: [back(), { ...back(), id: 'V2', date: '2026-12-12' }] },
  };
  for (const [what, o] of Object.entries(no)) { w = await start(o); c = await cardOf(w); eq(c?.apart ?? null, null, what); assert(c, what); w.close(); }
}

// ---------- à l'écran, PC et téléphone : ma part d'un clic, la question, la part corrigée ----------
async function screen() {
  let pw;
  let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('ma part, écrans : sautés (pas de Chromium)');
    return;
  }
  const tri = await fake();
  const base = fs.mkdtempSync(path.join(scratch, 'part-ecran-'));
  process.env.CORTEX_DATA_DIR = path.join(base, 'data');
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const today = ymd();
  const add = (uuid, desc, amount, mine) => {
    const e = JSON.parse(JSON.stringify(tri.st.registry.all_registry_entry.find((x) => x.RegistryEntry.uuid === 'e-pizza')));
    Object.assign(e.RegistryEntry, { uuid, description: desc, amount: eur(`-${amount}`) });
    e.RegistryEntry.allocations.forEach((a, i) => { a.amount = eur(`-${i ? (amount - mine).toFixed(2) : mine}`); });
    tri.st.registry.all_registry_entry.push(e);
  };
  tri.st.registry.all_registry_entry = tri.st.registry.all_registry_entry.filter((x) => x.RegistryEntry.uuid === 'e-pizza');
  add('e-cine', 'Cinebox', '14.60', '7.30');
  for (const e of tri.st.registry.all_registry_entry) e.RegistryEntry.date = `${today} 12:00:00.000000`;
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir);
  const app = await fakeApp();
  app.db.categories.push({ ...REFUNDS });
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank([]);
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const errors = [];
  try {
    const { id } = await srv.tricountCards.tricount.add(URL_OK, { click: true });
    srv.tricountCards.tricount.choose(id, 'm-moi');
    for (const phone of [false, true]) {
      app.db.expenses = [spend('E1', 'Le grand repas', 52, today, { myShare: 26, sharedWith: 'Zoé' }), spend('E2', 'Soirée film', 14.6, today)];
      app.db.refs = {};
      bank.list = [op('p', phone ? 'ACHAT CB LA FABBRICA' : 'ACHAT CB PIZZA', -20, today), op('z', 'VIREMENT DE ZOE MARTIN', 40, today)];
      srv.bankBox.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {} };
      srv.tricountCards.marks = {};
      srv.spending.rescan();
      await srv.spending.list({ fresh: true });
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }), colorScheme: phone ? 'light' : 'dark', reducedMotion: 'reduce' });
      await browserTrust(ctx, srv);
      const m = await ctx.newPage();
      m.setDefaultTimeout(15000);
      m.on('pageerror', (e) => errors.push(e.message));
      await m.goto(srv.url + (phone ? '/m.html' : ''), { waitUntil: 'load' });
      if (phone) await m.click('[data-pend]'); else await m.click('#actSpend');
      await m.waitForSelector('#spPile .c-card'); // un lot passe avant les cartes
      const go = async (key) => {
        await m.waitForFunction(([k, tel]) => { const p = tel ? pend.piles.spend : spendState.pile; if (p.busy()) return false; p.go(k); return p.key() === k; }, [key, phone], { polling: 100 });
      };
      const card = m.locator('#spPile .sp-card');
      const shot = async (name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `part-${phone ? 'tel' : 'pc'}-${name}.png`) }); };
      const calm = async (what) => assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${what} : rien ne déborde`);
      // déjà dans le Tricount : ma part, d'un clic
      // même nom que la ligne du Tricount : rangés ensemble dans un lot, mais sa ligne de « Mon compte » ouvre encore sa carte
      if (phone) await go('b:p'); else await m.click('#spList [data-k="b:p"]');
      await card.filter({ hasText: 'Dans le Tricount' }).waitFor();
      eq(await card.locator('[data-tri-add]').count(), 0, 'déjà dans un Tricount : pas de seconde ligne');
      await shot('tricount');
      await calm('tricount');
      await card.locator('[data-sp-mypart]').click();
      await until(() => app.db.expenses.length === 3);
      eq([app.db.expenses[2].amount, app.db.expenses[2].myShare], [20, 10]);
      if (!phone) await m.click('#spSeen [data-ac-do=back]'); // choisie sur sa ligne : l'écran y est resté
      // l'argent de Zoé : pas la moitié du repas, donc une question ; « Oui » le note en remboursement
      await go('b:z');
      await card.filter({ hasText: 'C\'est le remboursement de Zoé' }).waitFor();
      await shot('question');
      await calm('question');
      await card.locator('[data-pile-act="refund"]').click();
      await until(() => app.db.expenses.length === 4);
      eq([app.db.expenses[3].amount, app.db.expenses[3].category], [40, 'Remboursements reçus']);
      // « Oui, la même » : la carte suivante propose de corriger la part
      const cine = `t:${srv.tricountCards.purchases().find((x) => x.merchant === 'Cinebox').key}`;
      await go(cine);
      await card.locator('[data-pile-act="same"]').click();
      await until(() => Object.values(srv.tricountCards.marks).some((x) => x.desc === 'Cinebox' && x.status === 'same'));
      await go('c:' + cine.slice(2));
      await card.filter({ hasText: 'Comptée au prix entier' }).waitFor();
      await shot('part-a-corriger');
      await calm('part à corriger');
      eq(app.db.expenses[1].myShare, null);
      await card.locator('[data-sp-whole]').click();
      await until(() => app.db.expenses[1].myShare === 7.3);

      // son virement rend à Bob ses parts : d'habitude il le note, donc « Ajouter », et ses parts ne se proposent plus
      const ago = (d) => { const x = new Date(Date.now() - d * 864e5); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
      const [moi, bob] = ['m-moi', 'm-bob'].map((u) => tri.st.registry.memberships.find((x) => x.RegistryMembershipNonUser.uuid === u));
      const kept = JSON.parse(JSON.stringify(tri.st.registry.all_registry_entry));
      const put = (uuid, desc, mine, day, rend) => {
        const e = JSON.parse(JSON.stringify(kept[0]));
        const [a, z] = rend ? [eur('0'), eur(mine)] : [eur(`-${mine}`), eur(`-${mine}`)];
        Object.assign(e.RegistryEntry, { uuid, description: desc, date: `${day} 12:00:00.000000`, amount: eur(rend ? mine : `-${(mine * 2).toFixed(2)}`), membership_owned: rend ? moi : bob, type_transaction: rend ? 'BALANCE' : 'NORMAL' });
        const one = e.RegistryEntry.allocations[0];
        e.RegistryEntry.allocations = [[moi, a], [bob, z]].map(([who, v]) => ({ ...one, membership: who, amount: v, amount_local: v }));
        tri.st.registry.all_registry_entry.push(e);
      };
      tri.st.registry.all_registry_entry = [];
      put('v-courses', 'Courses', '12.00', ago(16)); put('v-rendu', 'Remboursement', '12.00', ago(15), true);
      put('v-gouter', 'Goûter', '6.00', ago(3)); put('v-bus', 'Bus', '4.00', ago(2)); put('v-rendu2', 'Remboursement', '10.00', today, true);
      await srv.tricountCards.tricount.refresh(id, { click: true });
      const stage = async (name, expenses, marks) => {
        app.db.expenses = expenses;
        app.db.refs = {};
        bank.list = [op('u', `VIREMENT A ${name} MARTIN REMBOURSEMENT TRICOUNT`, -12, ago(15)), op('v', `VIREMENT A ${name} MARTIN REMBOURSEMENT TRICOUNT`, -10, today)];
        srv.bankBox.state = { v: 1, ready: true, marks: { u: { status: 'sent', at: Date.now(), id: 'H' } }, links: {}, early: {}, cats: {}, apart: {} };
        srv.tricountCards.marks = marks;
        srv.groups.soon = null;
        srv.groups.state.ties = { yes: {}, no: {} };
        srv.spending.rescan();
        await srv.spending.list({ fresh: true });
        await m.reload({ waitUntil: 'load' });
        if (phone) await m.click('[data-pend]'); else await m.click('#actSpend');
        await m.waitForSelector('#spPile .c-card');
        await go('b:v');
        await card.filter({ hasText: /noté dans Tricount/i }).waitFor();
      };
      const was = spend('H', 'Virement à Bob', 12, ago(15));
      const noted = (key) => ({ status: 'same', at: 1, remoteId: key, desc: 'x', snap: null });
      const settledMarks = () => ['v-gouter', 'v-bus', 'v-rendu2'].filter((u) => Object.keys(srv.tricountCards.marks).some((k) => k.endsWith(':' + u)));
      await stage('BOB', [was], {});
      await shot('rembourse-ajouter');
      await calm('rembourser, ajouter');
      await card.locator('[data-main]').click();
      await until(() => app.db.expenses.length === 2);
      await until(() => settledMarks().length === 3);
      const undone = await m.evaluate(async () => (await fetch('/api/spending/undo', { method: 'POST', headers: { 'content-type': 'application/json', 'x-cortex': '1' }, body: JSON.stringify({ from: 'bank', key: 'v' }) })).status);
      eq([undone, app.db.expenses.length, settledMarks()], [200, 1, []], '« Annuler » rend ses parts');
      // un autre nom que dans Tricount : « peut-être », puis « Oui, c'est bien … ». Ses parts y sont déjà : « Déjà compté », et rien ne part
      const listId = Object.keys(srv.tricountCards.purchases().reduce((o, x) => ({ ...o, [x.key.split(':')[0]]: 1 }), {}))[0];
      await stage('ZOE', [was, spend('G', 'Goûter', 6, ago(3)), spend('B', 'Bus', 4, ago(2))], { [`${listId}:v-gouter`]: noted('G'), [`${listId}:v-bus`]: noted('B') });
      assert.match(await card.innerText(), /c'est ce remboursement à Bob .*\?/);
      eq(await card.locator('.sp-acts .main').count(), 0);
      await shot('rembourse-peut-etre');
      await calm('rembourser, peut-être');
      await card.locator('[data-bk-who]:not([data-bk-who="no"])').click();
      await card.locator('[data-pile-act="settled"].main').waitFor();
      eq(await m.evaluate(() => window.piege), undefined);
      await shot('rembourse-deja-compte');
      await calm('rembourser, déjà compté');
      await card.locator('[data-pile-act="settled"]').click();
      await until(() => srv.bankBox.state.marks.v?.why === 'settled');
      eq([app.db.expenses.length, settledMarks().length], [3, 3]);
      tri.st.registry.all_registry_entry = kept;
      await srv.tricountCards.tricount.refresh(id, { click: true });
      await ctx.close();
    }
    eq(errors, []);
  } finally {
    await chrome.close();
    srv.close();
    srv.server.closeAllConnections?.();
    tri.server.close();
    app.server.close();
  }
}
const until = async (ok) => { for (let i = 0; i < 150; i++) { if (ok()) return; await new Promise((r) => { setTimeout(r, 100); }); } assert(ok(), String(ok)); };
const ymd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const only = process.env.ONLY;
  for (const f of [gift, bought, written, lots, inside, same, friend, early, payback, later, advance, nickname, both, rest, price, unsame, others, ahead, screen]) if (!only || only === f.name) await f();
  console.log('ma part sans groupe : Tricount, question, prix entier corrigé, ami qui rend OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
