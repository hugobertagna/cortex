// « Ajouter tout seul les paiements sûrs » (lib/auto-add.js) : seulement ce qui arrive après l'allumage, une seule fois quoi qu'il arrive (deux
// passages, deux Cortex, Cortex arrêté au milieu, réponse perdue), et « Annuler » qui dure. Faux Mes Dépenses, fausse banque, faux Tricount,
// achats inventés. La règle elle-même : test_sure_payment.js ; l'écran : test_auto_add_page.js.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { mailItem } = require(repo + '/lib/items');
const { Money } = require(repo + '/lib/money');
const { Spending } = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { BankBox } = require(repo + '/lib/bank-box');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { Groups } = require(repo + '/lib/groups');
const { SpendUndo } = require(repo + '/lib/spend-undo');
const { AutoAdd } = require(repo + '/lib/auto-add');
const { SpendSay } = require(repo + '/lib/spend-say');
const { SpendBin } = require(repo + '/lib/spend-bin');
const { shopId } = require(repo + '/lib/sure-payment');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { URL_OK, fake } = require('./fakes/tricount');

const NOW = new Date('2026-04-15T12:00:00').getTime();
const day = (ago) => { const d = new Date(NOW - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const refused = (status, re) => (e) => { assert.strictEqual(e.status, status, e.message); assert.match(e.message, re); return true; };
const pay = (ref, shop, amount, ago, more = {}) => op(shop, amount, day(ago), { ref, bookedOn: day(ago), ...more });

// « Tepal » noté trois fois par lui ; world() : puis le réglage allumé, puis un paiement neuf (ref « neuf », 14 €)
let n = 0;
const stops = [];
async function setup({ mails = [] } = {}) {
  const dir = path.join(scratch, 'auto-add-' + ++n);
  fs.mkdirSync(dir, { recursive: true });
  const app = await fakeApp();
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const clock = { t: NOW };
  const now = () => clock.t;
  const bank = fakeBank([pay('a', 'TEPAL', 12, 30), pay('c', 'TEPAL', 12.5, 25), pay('b', 'TEPAL', 18, 20)]);
  app.db.shops.push({ word: 'tepal', name: 'Tepal', category: 'Alimentation' });
  const items = new Map(mails.map((m) => [m.id, m]));
  const settings = {};
  // un Cortex ; un second sur les mêmes données, ou le même après un arrêt : start() encore
  const start = () => {
    const spending = new Spending({ items }, { dir, client, own: () => new Set(['moi@x.fr']), now });
    const money = new Money({ client, spending, onChange: () => c.left.push(1) });
    const box = new BankBox({ dir, bank, spending, client, now });
    spending.bank = box;
    const tricount = new Tricount({ dir, now, base: 'http://127.0.0.1:9' });
    const cards = new TricountCards({ dir, tricount, spending, client, now });
    const groups = new Groups({ dir, tricount, tricountCards: cards, spending, client, bank, bankBox: box, now });
    box.hintFor = (o) => groups.hintFor(o);
    const undoer = new SpendUndo({ money, boxes: { bank: box, mail: spending }, now });
    const told = [];
    const auto = new AutoAdd({ dir, settings: () => settings, setSetting: (k, v) => { settings[k] = v; }, bankBox: box, spending, money, undoer, tricount, groups, now, waitMs: 1e6, onChange: (x) => told.push(x) });
    const say = new SpendSay({ spending, undo: undoer, client, bankBox: box, bin: new SpendBin({ dir, now }), now: () => new Date(now()) });
    const c = { spending, money, box, tricount, groups, undoer, auto, told, left: [], stop: () => { auto.close(); money.close(); } };
    // une phrase à l'assistant : la réponse de Cortex, ou null si elle va au modèle
    c.say = async (text) => { const run = say.take('cvoix0001', text); return run && (!run.maybe || await run.maybe()) ? String(await run()).replace(/[\u00a0\u202f]/g, ' ') : null; };
    c.items = async () => (await auto._read()).items;
    c.card = async (ref) => { const l = await box.list({ fresh: true }); assert.ifError(l.error); return [...l.cards, ...l.likely].find((x) => x.key === ref) || null; };
    return c;
  };
  const t = { dir, app, db: app.db, client, clock, bank, settings, start, items, ...start() };
  t.adds = () => t.db.seen.filter((x) => x.method === 'POST' && x.url === '/api/bank').length;
  t.mine = () => t.db.expenses.filter((e) => ![12, 12.5, 18].includes(e.amount));
  stops.push(() => { t.stop(); app.server.close(); app.server.closeAllConnections(); });
  await t.box.list();
  await t.box.send('a', { desc: 'Tepal', category: 'Alimentation' });
  await t.box.send('b', { desc: 'Tepal', category: 'Alimentation' });
  await t.box.send('c', { desc: 'Tepal', category: 'Alimentation' });
  t.on = async (yes = true) => { await t.auto.set(yes); await t.auto.running; };
  return t;
}
const world = async ({ on = true, ...o } = {}) => { const t = await setup(o); if (on) await t.on(); t.bank.list.push(pay('neuf', 'TEPAL', 14, 0)); return t; };

async function plain() {
  const t = await world({ on: false });
  assert.strictEqual(await t.auto.tick(), 0);
  assert.deepStrictEqual([t.mine().length, (await t.auto.status()).on], [0, false], 'éteint par défaut : rien');
  await t.on();
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual(t.mine().length, 0, 'déjà là à l\'allumage : reste une question');
  assert(await t.card('neuf'));
  t.bank.list.push(pay('n2', 'TEPAL', 15.5, 0), pay('vieux', 'TEPAL', 16.2, 9), op('SALAIRE', -900, day(0), { ref: 'in' }), pay('n3', 'MIRVO', 8, 0));
  t.told.length = 0;
  assert.strictEqual(await t.auto.tick(), 1);
  const [e] = t.mine();
  assert.deepStrictEqual([t.mine().length, e.desc, e.amount, e.category, e.date, e.myShare, e.sharedWith], [1, 'Tepal', 15.5, 'Alimentation', day(0), null, ''], 'une dépense passée depuis longtemps, une rentrée et un magasin inconnu : non');
  assert.deepStrictEqual(t.told, [{ money: true }]);
  assert.strictEqual(t.box.state.marks.n2.auto, true);
  assert((await t.card('n3')) && (await t.card('vieux')));
  assert.strictEqual((await t.items()).n3.why, 'new');
  // le jour, son total, et rien d'écrit en clair
  const st = await t.auto.status();
  assert.deepStrictEqual(st.days.map((d) => [d.day, d.n, d.cents, d.items.map((i) => [i.key, i.name, i.amount, i.changed])]), [[day(0), 1, 1550, [['n2', 'Tepal', 15.5, false]]]]);
  const raw = fs.readFileSync(path.join(t.dir, 'auto-add.json'), 'utf8');
  assert.ok(!/[{"]|items/.test(raw), 'chiffré en entier');
  assert.ok(!/tepal|15[.,]5|Alimentation/i.test(JSON.stringify(await t.auto._read())), 'ni nom ni montant, même déchiffré');
  // une question reste une question, même si elle devient sûre
  await t.box.send('n3', { desc: 'Mirvo', category: 'Alimentation' });
  const before = t.adds();
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual(t.db.seen.filter((x) => x.method === 'POST' && x.url === '/api/expenses').length, 0);
  assert(t.adds() >= before && t.mine().length === 2);
}

// ce qui manque → la question ; et rien n'est envoyé
async function doubts() {
  const cases = {
    'une dépense qui ressemble': [(t) => { t.db.expenses.push({ id: 'Z', desc: 'Goûter', note: '', amount: 14, category: 'Loisirs', date: day(2), myShare: null, sharedWith: '' }); }, 'there'],
    'un mail d\'achat': [() => {}, 'mail', { mails: [mailItem({ uid: 1, messageId: '<k1@x>', to: [{ address: 'moi@x.fr' }], from: { name: 'Mirvo', address: 'facture@mirvo.fr' }, subject: 'Votre facture Mirvo FA-1001', text: 'Montant total TTC : 14 €', date: new Date(NOW - 864e5).toISOString() }, { id: 'a1', label: 'boite' })] }],
    'dans un groupe': [async (t) => { t.groups.state = null; const s = await t.groups._load(); s.groups.push({ id: 'g1', at: NOW, name: 'Voyage', start: null, end: null, people: [], costs: [], notes: [], lists: {}, who: {}, links: { 'b:a': { pay: 'x' } }, said: {}, spent: {}, ok: {}, paid: {} }); t.groups.sharedOps = async () => new Set(['a']); }, 'shared'],
    'part devinée par l\'appli': [(t) => { Object.assign(t.db.shops[0], { share: 0.5, with: 'Lina' }); }, 'shared'],
    'catégorie changée sur la ligne': [async (t) => { await t.box.setCategory('neuf', 'Loisirs'); }, 'picked'],
    'un montant inhabituel': [(t) => { t.bank.list.at(-1).amount = -60; }, 'amount'],
    'le même montant revenu': [(t) => { t.bank.list.push({ ref: 'ret', label: 'CREDIT TEPAL', amount: 14, bookedOn: day(0), paidOn: null }); }, /back|there|shared/],
    'un virement': [(t) => { t.bank.list.at(-1).label = 'VIREMENT A TEPAL'; }, 'card'],
  };
  for (const [name, [change, why, o]] of Object.entries(cases)) {
    const t = await world(o);
    await change(t);
    assert.strictEqual(await t.auto.tick(), 0, name);
    const it = (await t.items()).neuf;
    assert.strictEqual(it?.status, 'ask', name + ' : ' + JSON.stringify(it));
    if (why instanceof RegExp) assert.match(it.why, why, name); else assert.strictEqual(it.why, why, name);
    assert.strictEqual(Object.keys(t.db.refs).includes('neuf'), false, name);
    assert.strictEqual(await t.auto.tick(), 0);
  }
}

// ce qui ne se lit pas ne décide rien ; lu de nouveau, le paiement part
async function unread() {
  const cases = {
    'Mes Dépenses muette': [(t) => { t.db.down = true; t.spending.cache = null; t.spending.choices = null; }, (t) => { t.db.down = false; t.clock.t += 5 * 60e3; }],
    'une liste coupée': [async (t) => { await t.auto._update((s) => { s.count = 40; }); }, async (t) => { await t.auto._update((s) => { s.count = 2; }); }],
    'autre chose qu\'une liste': [(t) => { t.db.list = { oups: 1 }; t.spending.cache = null; }, (t) => { t.db.list = null; t.clock.t += 5 * 60e3; }],
    'banque verrouillée': [(t) => { t.bank.state = 'locked'; }, (t) => { t.bank.state = 'ok'; }],
    'groupes illisibles': [(t) => { t.was = t.groups.sharedOps; t.groups.sharedOps = async () => null; }, (t) => { t.groups.sharedOps = t.was; }],
  };
  for (const [name, [cut, back]] of Object.entries(cases)) {
    const t = await world();
    await cut(t);
    assert.strictEqual(await t.auto.tick(), 0, name);
    assert.strictEqual((await t.items()).neuf, undefined, name + ' : rien n\'est décidé');
    assert.strictEqual(t.mine().length, 0, name);
    await back(t);
    assert.strictEqual(await t.auto.tick(), 1, name + ' : puis ajouté');
  }
  // un fichier illisible n'est pas « rien » : tout s'arrête
  const t = await world();
  fs.writeFileSync(path.join(t.dir, 'auto-add.json'), 'illisible');
  await assert.rejects(t.auto.tick());
  assert.strictEqual(t.mine().length, 0);
  assert((await t.auto.status()).error);
}

async function once() {
  // deux passages ensemble, puis encore
  let t = await world();
  await Promise.all([t.auto.tick(), t.auto.tick()]);
  t.auto.again = false;
  await t.auto.tick();
  assert.deepStrictEqual([t.mine().length, Object.keys(t.db.refs).length], [1, 4]);
  // deux Cortex sur les mêmes données, ensemble
  t = await world();
  let two = t.start();
  await Promise.all([t.auto.tick(), two.auto.tick()]);
  assert.strictEqual(t.mine().length, 1, 'une seule dépense');
  two.stop();
  // le second a déjà envoyé, par un clic : la carte n'attend plus, rien d'autre ne part
  t = await world();
  two = t.start();
  await two.box.list();
  await two.box.send('neuf', { desc: 'Tepal du midi', category: 'Loisirs' });
  await t.auto.tick();
  assert.deepStrictEqual([t.mine().length, t.mine()[0].desc], [1, 'Tepal du midi']);
  assert.deepStrictEqual((await t.auto.status()).days, [], 'pas à annuler d\'ici : c\'est lui');
  two.stop();
  // il clique pendant que Cortex regarde : l'un des deux seulement
  t = await world();
  const r = await Promise.allSettled([t.auto.tick(), t.box.send('neuf', { desc: 'Tepal', category: 'Alimentation' })]);
  assert.strictEqual(t.mine().length, 1, JSON.stringify(r.map((x) => x.status)));
}

async function lost() {
  // écrite, réponse perdue : un seul appel, puis retrouvée
  let t = await world();
  t.db.fail = 'lost';
  let tries = 0;
  const add = t.box.app.add.bind(t.box.app);
  t.box.app.add = (...a) => { tries++; return add(...a); };
  assert.strictEqual(await t.auto.tick(), 0);
  assert.deepStrictEqual([tries, t.mine().length, (await t.items()).neuf.status], [1, 1, 'unsure'], 'jamais un second envoi à l\'aveugle');
  await t.auto.tick();
  assert.deepStrictEqual([tries, t.mine().length, (await t.items()).neuf.status], [1, 1, 'sent'], 'c\'était bien elle : elle s\'annule');
  await t.auto.undo('neuf');
  assert.strictEqual(t.mine().length, 0);
  // coupée avant d'être écrite : la carte redemande, et Cortex ne réessaie pas
  t = await world();
  t.db.fail = 'drop';
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.card('neuf')).retry, true, 'la carte revient');
  for (let i = 0; i < 3; i++) await t.auto.tick();
  assert.strictEqual(t.mine().length, 0, 'jamais renvoyée seule');
  await t.box.send('neuf', { desc: 'Tepal', category: 'Alimentation' }); // son clic à lui
  await t.auto.tick();
  assert.deepStrictEqual([t.mine().length, (await t.items()).neuf.status, (await t.auto.status()).days], [1, 'theirs', []]);
  // refusée net : une question
  for (const fail of [400, 429]) {
    t = await world();
    t.db.fail = fail;
    assert.strictEqual(await t.auto.tick(), 0);
    assert.deepStrictEqual([(await t.items()).neuf.status, t.mine().length], ['ask', 0], String(fail));
    await t.auto.tick();
    assert.strictEqual(t.mine().length, 0);
    assert((await t.card('neuf')) && !(await t.card('neuf')).retry);
  }
  // après une réponse perdue, un paiement du même montant attend aussi
  t = await world();
  t.bank.list.push(pay('n2', 'TEPAL', 14, 0, { paidOn: day(1) }));
  t.db.fail = 'drop';
  await t.auto.tick();
  await t.auto.tick();
  assert.strictEqual(t.mine().length, 0);
}

async function restart() {
  // Cortex arrêté juste avant l'envoi : écrit sur le disque, rien parti → la question
  let t = await world();
  await t.auto._item('neuf', { status: 'sending', seal: 'x', shop: 's' });
  t.stop();
  let c = t.start();
  await c.auto.tick();
  assert.deepStrictEqual([t.mine().length, (await c.items()).neuf.status], [0, 'ask']);
  assert(await c.card('neuf'));
  c.stop();
  // arrêté juste après : la dépense est là, une fois, et s'annule encore
  t = await world();
  await t.auto.tick();
  const sent = (await t.items()).neuf;
  await t.auto._item('neuf', { status: 'sending', seal: sent.seal, shop: sent.shop });
  t.stop();
  c = t.start();
  await c.auto.tick();
  assert.deepStrictEqual([t.mine().length, (await c.items()).neuf.status], [1, 'sent']);
  await c.auto.undo('neuf');
  assert.strictEqual(t.mine().length, 0);
  c.stop();
  // et l'allumage survit : pas une seconde photo du passé
  t = await world();
  t.stop();
  c = t.start();
  assert.strictEqual(await c.auto.tick(), 1);
  c.stop();
}

async function undo() {
  let t = await world();
  await t.auto.tick();
  t.clock.t += 3 * 864e5; // trois jours et un redémarrage plus tard
  t.stop();
  let c = t.start();
  assert.strictEqual((await c.auto.status()).days[0].items[0].changed, false);
  const both = await Promise.allSettled([c.auto.undo('neuf'), c.auto.undo('neuf')]);
  assert(both.some((x) => x.status === 'fulfilled'));
  assert.strictEqual(t.mine().length, 0, 'retirée de Mes Dépenses');
  assert.deepStrictEqual(await c.auto.undo('neuf'), { ok: true, already: true });
  assert.strictEqual((await c.card('neuf'))?.key, 'neuf', 'sa carte revient');
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(t.mine().length, 0, 'et ne se rajoute pas seule');
  // ce magasin est redemandé
  t.bank.list.push(pay('n2', 'TEPAL', 15, -3));
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual((await c.items()).n2.why, 'stopped');
  assert.ok((await c.auto._read()).stops[shopId(t.bank.list[0].label)]);
  await assert.rejects(c.auto.undo('n2'), refused(404, /tout seul/));
  await assert.rejects(c.auto.undo('constructor'), refused(404, /tout seul/));
  c.stop();

  // changée dans l'appli depuis : gardée, et dite
  for (const change of [{ note: 'avec Lina' }, { category: 'Loisirs' }, { amount: 13 }, { myShare: 7, sharedWith: 'Lina' }]) {
    t = await world();
    await t.auto.tick();
    Object.assign(t.db.expenses.find((e) => e.id === t.db.refs.neuf), change);
    t.spending.cache = null;
    assert.strictEqual((await t.auto.status()).days[0].items[0].changed, true, JSON.stringify(change));
    await assert.rejects(t.auto.undo('neuf'), refused(409, /changé/));
    assert.strictEqual(t.db.refs.neuf != null, true, 'toujours là');
    assert.deepStrictEqual((await t.auto._read()).stops, {}, 'rien n\'a été annulé');
  }
  // Mes Dépenses muette : rien n'est perdu, l'annulation se refait
  t = await world();
  await t.auto.tick();
  t.db.down = true;
  await assert.rejects(t.auto.undo('neuf'));
  t.db.down = false;
  assert.strictEqual((await t.items()).neuf.status, 'sent');
  await t.auto.undo('neuf');
  assert.strictEqual(t.mine().length, 0);
  // retirée par lui dans l'appli : comme une annulation
  t = await world();
  await t.auto.tick();
  t.db.expenses = t.db.expenses.filter((e) => e.id !== t.db.refs.neuf);
  delete t.db.refs.neuf;
  t.spending.cache = null;
  assert.deepStrictEqual((await t.auto.status()).days, []);
  t.bank.list.push(pay('n2', 'TEPAL', 15, 0));
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.items()).n2.why, 'stopped');
}

// « Supprime la dépense … », dit à l'assistant : la même dépense, vue des deux côtés
async function voice() {
  const lost = async (t) => { for (const id of [...t.money.leaving.keys()]) await t.money._flush(id); }; // les dix secondes sont passées
  const hand = async (t, ref, amount, ago) => { t.bank.list.push(pay(ref, 'TEPAL', amount, ago)); await t.box.list({ fresh: true }); await t.box.send(ref, { desc: 'Tepal', category: 'Alimentation' }); };
  let t = await world();
  await t.auto.tick();
  assert.match(await t.say('supprime la dépense Tepal de 14 €'), /^Je supprime Tepal, 14,00 €, .* \?/);
  assert.match(await t.say('oui'), /^Supprimée de Mes Dépenses : Tepal, 14,00 €/);
  // encore dix secondes pour changer d'avis : rien ne se décide chez aucun magasin
  t.bank.list.push(pay('n2', 'TEPAL', 15, 0));
  assert.strictEqual(await t.auto.tick(), 0, 'pas pendant que la dépense s\'en va');
  assert.strictEqual((await t.items()).n2, undefined, 'rien de décidé');
  assert.match(await t.say('annule'), /^Remise dans Mes Dépenses/);
  assert.strictEqual(await t.auto.tick(), 1, 'remise à temps : rien n\'a été annulé');
  assert.deepStrictEqual((await t.auto._read()).stops, {});

  // partie pour de bon : ce magasin est redemandé, et le reste
  t = await world();
  await t.auto.tick();
  await t.say('supprime la dépense Tepal de 14 €'); await t.say('oui'); await lost(t);
  assert.strictEqual(t.mine().length, 0);
  assert.ok(t.left.length, 'Mes Dépenses a changé : dit, l\'ajout automatique repasse');
  await t.auto.tick();
  assert.ok((await t.auto._read()).stops[shopId(t.bank.list[0].label)], 'comme « Annuler »');
  assert.deepStrictEqual((await t.auto.status()).days, [], 'plus à l\'écran');
  t.clock.t += 1000;
  await t.box.again('neuf'); // sa carte redemandée, puis remise à la main : l'arrêt tient
  await t.box.send('neuf', { desc: 'Tepal', category: 'Alimentation' });
  t.bank.list.push(pay('n2', 'TEPAL', 15, 0));
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.items()).n2.why, 'stopped');
  // trois notées par lui depuis : de nouveau seul
  t.clock.t += 1000;
  await hand(t, 'm1', 13, 8); await hand(t, 'm2', 16, 12);
  t.bank.list.push(pay('n3', 'TEPAL', 15.5, 0));
  assert.strictEqual(await t.auto.tick(), 1, JSON.stringify((await t.items()).n3));

  // une liste coupée n'est pas une dépense partie
  t = await world();
  await t.auto.tick();
  const all = t.db.expenses;
  t.db.expenses = all.slice(0, 1); t.spending.cache = null;
  await t.auto.tick();
  assert.deepStrictEqual((await t.auto._read()).stops, {});
  t.db.expenses = all;

  // annulée à l'écran : l'assistant ne la trouve plus. Et pendant les dix secondes, une seule des deux l'emporte
  t = await world();
  await t.auto.tick();
  await t.auto.undo('neuf');
  assert.match(await t.say('supprime la dépense Tepal de 14 €'), /^Je n'ai rien supprimé/);
  t = await world();
  await t.auto.tick();
  await t.say('supprime la dépense Tepal de 14 €'); await t.say('oui');
  await t.auto.undo('neuf');
  assert.deepStrictEqual([t.mine().length, t.money.leaving.size, (await t.card('neuf'))?.key], [0, 0, 'neuf'], 'partie une fois, sa carte revient');
  t.bank.list.push(pay('n2', 'TEPAL', 15, 0));
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.items()).n2.why, 'stopped');
  assert.match(await t.say('annule'), /^Remise dans Mes Dépenses/);
  assert.strictEqual(t.mine().length, 1, 'remise une fois');
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual(t.mine().length, 1, 'jamais en double');
}

async function offOn() {
  const t = await world();
  await t.on(false);
  assert.strictEqual(await t.auto.tick(), 0);
  t.bank.list.push(pay('n2', 'TEPAL', 15, 0));
  await t.on();
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual(t.mine().length, 0, 'arrivés pendant qu\'il était éteint : des questions');
  t.bank.list.push(pay('n3', 'TEPAL', 16, 0));
  assert.strictEqual(await t.auto.tick(), 1);
  assert.strictEqual(t.mine()[0].amount, 16);
  // éteint pendant un passage : ce qui n'est pas parti ne part pas
  t.bank.list.push(pay('n4', 'TEPAL', 17, 0));
  const look = t.auto._look.bind(t.auto);
  t.auto._look = async (...a) => { const v = await look(...a); if (a[1]) await t.auto.set(false); return v; };
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual(t.mine().length, 1);
  // ce qui a été ajouté s'annule encore, éteint
  await t.auto.undo('n3');
  assert.strictEqual(t.mine().length, 0);
}

// un tricount pas encore relu : on attend, puis la question reste
async function tricounts() {
  const net = await fake();
  const t = await world();
  t.tricount.base = net.base;
  const l = await t.tricount.add(URL_OK);
  await t.tricount.choose(l.id, 'm-moi');
  t.bank.list.push(pay('n2', 'TEPAL', 15, -1));
  t.clock.t += 864e5;
  t.bank.list = t.bank.list.filter((o) => o.ref !== 'neuf');
  t.tricount.refreshDue = async () => {};
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.items()).n2, undefined, 'pas relu depuis ce paiement : on attend');
  t.clock.t += 4 * 864e5;
  assert.strictEqual(await t.auto.tick(), 0);
  assert.strictEqual((await t.items()).n2.why, 'tricount', 'toujours pas : une question');
  net.server.close();
  net.server.closeAllConnections?.();
}

async function past() {
  const t = await world();
  await t.box.list();
  const files = () => fs.readdirSync(t.dir).map((f) => [f, fs.statSync(path.join(t.dir, f)).mtimeMs]);
  await t.spending._remote();
  const [was, seen] = [files(), t.db.seen.length];
  const r = await t.auto.replay();
  assert.deepStrictEqual([files(), t.db.seen.length], [was, seen], 'rien d\'écrit, rien de demandé à Mes Dépenses');
  assert.deepStrictEqual(r.lines.map((x) => [x.ref, x.why, x.did.as]), [['a', 'new', 'added'], ['c', 'new', 'added'], ['b', 'new', 'added'], ['neuf', 'sure', 'open']]);
}

(async () => {
  const mk = new MasterKey({ dir: path.join(scratch, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  try {
    for (const f of [plain, doubts, unread, once, lost, restart, undo, voice, offOn, tricounts, past]) { await f(); console.log('  ' + f.name); }
  } finally { for (const s of stops) s(); }
  console.log('paiements sûrs ajoutés tout seuls : OK');
})().catch((e) => { console.error(e); process.exit(1); });
