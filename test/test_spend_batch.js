// « Envoyer plusieurs » : la liste à cocher des dépenses (lib/spend-batch.js, public/spend-batch.js, /api/spending/batch).
// Une par une, chacune relue dans Mes Dépenses juste avant ; coupure, réponse perdue, clé refusée, redémarrage, double clic,
// deux écrans, jumelles, dépense partie ou changée entre-temps : jamais deux fois, et chacune dite partie, laissée ou
// incertaine. Le bouton dit au centime ce qui part. Faux Mes Dépenses, faux Tricount, achats inventés. Les écrans :
// test_spend_batch_page.js.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'spend-batch-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { mailItem } = require(repo + '/lib/items');
const { Spending, HOLD_MS } = require(repo + '/lib/spending');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { SpendBatch } = require(repo + '/lib/spend-batch');
const List = require(repo + '/public/spend-batch.js');
const { fakeApp, WRITE, READ } = require('./fakes/mes-depenses');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let uid = 0;
const bill = (shop, amount, ago, more = {}) => { uid++; return mailItem({ uid, messageId: `<b${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase().replace(/[^a-z0-9]/g, '')}.fr` }, subject: `Votre facture ${shop} FA-${1000 + uid}`, text: amount == null ? 'Voir la pièce jointe.' : `Montant total TTC : ${String(amount).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString(), ...more }, { id: 'a1', label: 'boite' }); };
const spent = (id, desc, amount, ago, more = {}) => ({ id, desc, note: '', amount, category: 'Autre', date: ymd(ago), myShare: null, sharedWith: '', ...more });
const ID = (n) => 'lot-' + String(n).padStart(20, '0');

// ---------- ce que dit la liste ----------
function pure() {
  assert.deepStrictEqual(['12,5', '12.50', '0,1', '1 234,56', '12.345', '', '-3', '0', 'abc', 19.99, 0.1 + 0.2].map(List.cents), [1250, 1250, 10, 123456, null, null, null, 0, null, 1999, 30]);
  // au centime : 0,1 + 0,2 cent fois
  const many = Array.from({ length: 100 }, (_, i) => ({ cents: i % 2 ? 10 : 20 }));
  assert.strictEqual(List.buttonText(many), 'Envoyer 100 dépenses, 15,00 €'.replace(' €', '\u00a0€'));
  assert.strictEqual(List.buttonText([{ cents: 1205 }]), 'Envoyer 1 dépense, 12,05\u00a0€');
  const x = (key, amount, date, name = key) => ({ key, amount, date, name });
  const twins = List.twins([x('a', 20, '2026-12-01'), x('b', 20, '2026-12-10'), x('c', 20.01, '2026-12-01'), x('d', 9, '2026-11-20', 'Zola'), x('e', 9, '2026-12-08', 'Zola'), x('f', 9, '2026-10-20', 'Zola'), x('g', null, '2026-12-01')]);
  assert.deepStrictEqual([twins.get('a'), twins.get('b'), twins.has('c'), twins.get('d'), twins.has('f'), twins.has('g')], [['b'], ['a'], false, ['e'], false, false], 'même montant : 10 jours, 21 chez le même marchand');
  const card = (o) => ({ key: 'm:1', group: 'ready', name: 'Fnoc', date: ymd(3), card: { key: '1', merchant: 'Fnoc', desc: 'Fnoc', amount: 20, date: ymd(3), category: 'Loisirs', note: '', mails: ['M'], ...o } });
  const why = (o, edit) => { const r = List.row(card(o), edit); return [r.missing, r.look, r.sure]; };
  assert.deepStrictEqual(why({}), [null, null, true]);
  assert.deepStrictEqual(why({ unsure: true }), [null, 'montant à vérifier', false]);
  assert.deepStrictEqual(why({ unsure: true }, { amount: '20,00' }), [null, null, false], 'corrigée par lui : plus de doute, mais jamais cochée d\'avance');
  assert.deepStrictEqual(why({ amount: null, needsRead: true }), ['montant à taper', null, false]);
  assert.deepStrictEqual(why({ guessed: true, category: 'Autre' }), [null, 'catégorie à vérifier', false]);
  assert.deepStrictEqual([why({ decide: 'part' }), why({ decide: 'mirror' }), why({ decide: 'inside' })], [[null, 'un partage proposé, sur sa carte', false], [null, 'même montant rendu, sur sa carte', false], [null, 'peut-être un virement entre tes comptes, sur sa carte', false]], 'une question : jamais cochée d\'avance');
  assert.deepStrictEqual([why({ decide: 'inside', guessed: true })[1], why({ decide: 'part', guessed: true })[1]], ['peut-être un virement entre tes comptes, sur sa carte', 'un partage proposé, sur sa carte'], 'sa question passe avant la catégorie à vérifier');
  const pair = List.rows(['part', null].map((decide, n) => ({ ...card({ decide }), key: 'b:' + n })));
  assert.deepStrictEqual(pair.map((r) => r.look), ['un partage proposé, sur sa carte', 'même prix qu\'une autre'], 'et avant « même prix qu\'une autre »');
  assert.deepStrictEqual(why({ decide: 'part' }, { shared: true, myShare: '5' }), [null, null, true]);
  assert.deepStrictEqual(why({}, { shared: true, myShare: '' }), ['ta part à taper', null, false]);
  assert.deepStrictEqual(why({}, { shared: true, myShare: '25' }), ['ta part à taper', null, false], 'plus que le montant');
  // Tricount : sa part, jamais devinée ni reprise
  const tri = List.row(card({ from: 'tricount', shared: true, myShare: 10 }));
  assert.deepStrictEqual([tri.missing, tri.values.myShare], ['ta part à taper', '']);
  const owed = List.row(card({ from: 'tricount', owed: true }));
  assert.deepStrictEqual([owed.missing, owed.values.amount, owed.cents], ['ta part à taper', '', null]);
  assert.deepStrictEqual([List.row(card({ from: 'tricount', owed: true }), { amount: '7,5' }).missing, List.row(card({ from: 'tricount', owed: true }), { amount: '7,5' }).cents], [null, 750]);
  // une dépense peut-être déjà là garde sa carte
  const all = [card({}), { ...card({}), key: 'm:2', group: 'likely' }, { ...card({ taken: { id: 'z' } }), key: 'm:3' }, { ...card({}), key: 't:4', group: 'apart' }];
  assert.deepStrictEqual([List.offered(all).map((i) => i.key), List.keptAside(all)], [['m:1'], 3]);
  const st = (l) => ({ running: false, items: l.map(([status, why2]) => ({ status, why: why2, name: 'x' })) });
  assert.strictEqual(List.summary(st([['sent'], ['sent'], ['left', 'a']])), '2 envoyées, 1 laissée');
  assert.strictEqual(List.summary(st([['sent'], ['unsure', 'a'], ['left', 'a'], ['left', 'b']])), '1 envoyée, 1 incertaine, 2 laissées');
}

// ---------- l'envoi ----------
async function batches() {
  const app = await fakeApp();
  let n = 0;
  const make = async (mails, expenses = [], { tri = [] } = {}) => {
    const dir = path.join(base, 'lot' + n++);
    fs.mkdirSync(dir);
    app.db.expenses = expenses; app.db.fail = null; app.db.list = null; app.db.arrive = null; app.db.seen = [];
    const w = { dir, t: 0, events: [] };
    const boot = async () => {
      const client = new MesDepenses({ dir });
      if (!client.status().connected) await client.connect({ url: app.url, key: WRITE });
      w.s = new Spending({ items: new Map(mails.map((m) => [m.id, m])) }, { dir, client, own: () => new Set(['moi@x.fr']), now: () => Date.now() + w.t });
      const list = { id: 'T1', title: 'Annecy', me: 'moi', members: [{ uuid: 'moi', name: 'Moi' }, { uuid: 'paul', name: 'Paul' }] };
      w.tri = new TricountCards({ dir, settings: () => ({ tricountPart: { when: 'now' } }), /* sa part tout de suite ; d'office : test_part_tricount */ spending: w.s, client, tricount: { status: () => ({ lists: [list] }), entries: () => tri } });
      w.b = new SpendBatch({ dir, spending: w.s, tricountCards: w.tri, gapMs: 5, onChange: (e) => w.events.push(e) });
      app.db.seen = [];
    };
    w.boot = boot;
    await boot();
    // comme la page : ce qui est à l'écran, coché
    w.rows = async (edits = {}) => {
      const [a, t] = [await w.s.list({ all: true }), await w.tri.list({ all: true })];
      const items = List.offered(require(repo + '/public/spending-view').items({ mails: a, tri: t }));
      return List.rows(items, new Map(Object.entries(edits)));
    };
    w.go = async (rows, id = ID(n)) => { w.b.start({ id, ...List.order(rows) }); await w.b.done; return w.b.status(); };
    return w;
  };
  const told = (st) => st.items.map((i) => [i.name, i.status]);
  const posts = () => app.db.seen.filter((x) => x.method === 'POST').length;

  // tout va bien : une par une, dans l'ordre, sa note porte sa référence ; peu de demandes
  let w = await make([bill('Fnoc', 20, 5), bill('Zola', 7.05, 4), bill('Uberto', 12.1, 3)]);
  let rows = await w.rows({});
  assert.strictEqual(rows.length, 3);
  let st = await w.go(rows);
  assert.deepStrictEqual(told(st), [['Uberto', 'sent'], ['Zola', 'sent'], ['Fnoc', 'sent']]);
  assert.deepStrictEqual(app.db.expenses.map((e) => [e.desc, e.amount]), [['Uberto', 12.1], ['Zola', 7.05], ['Fnoc', 20]]);
  assert.ok(app.db.expenses.every((e) => /réf\. cortex [0-9a-f]{8}$/.test(e.note)));
  assert.strictEqual(st.cents, 3915);
  const gets = app.db.seen.filter((x) => x.method === 'GET').map((x) => x.url);
  assert.ok(gets.filter((u) => u === '/api/expenses').length <= 5 && gets.filter((u) => u === '/api/categories').length <= 2, 'relu avant chacune, les catégories une fois : ' + gets.join(' '));
  assert.strictEqual((await w.s.list({ fresh: true })).cards.length, 0);

  // double clic, réponse de Cortex perdue : le même envoi ; un autre écran pendant : refusé, puis tout est déjà traité
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4)]);
  rows = await w.rows();
  const one = { id: ID('d'), ...List.order(rows) };
  w.b.start(one); w.b.start(one);
  assert.throws(() => w.b.start({ ...one, id: ID('autre') }), (e) => e.status === 409 && /déjà en cours/.test(e.message));
  await w.b.done;
  w.b.start(one); await w.b.done;
  assert.strictEqual(app.db.expenses.length, 2);
  st = await w.go(rows, ID('ecran2'));
  assert.deepStrictEqual([told(st).map((x) => x[1]), app.db.expenses.length], [['left', 'left'], 2]);
  assert.match(st.items[0].why, /déjà/);

  // le nombre et le total du bouton, revérifiés
  w = await make([bill('Fnoc', 20, 5)]);
  const o = List.order(await w.rows());
  for (const bad of [{ cents: o.cents + 1 }, { count: 2 }, { items: [] }, { items: [o.items[0], o.items[0]], count: 2, cents: o.cents * 2 }, { id: 'x' }]) assert.throws(() => w.b.start({ id: ID('t'), ...o, ...bad }), (e) => e.status === 400, JSON.stringify(bad));
  assert.strictEqual(posts(), 0);

  // jumelles : pas toutes les deux sans qu'il l'ait vu ; vues, oui, même chez deux marchands
  for (const [a, b] of [['Fnoc', 'Fnoc'], ['Fnoc', 'Zola']]) {
    w = await make([bill(a, 20, 9), bill(b, 20, 2)]);
    rows = await w.rows();
    assert.ok(rows.every((r) => r.look === 'même prix qu\'une autre' && !r.sure));
    const blind = List.order(rows);
    for (const i of blind.items) i.twins = [];
    w.b.start({ id: ID('j'), ...blind }); await w.b.done;
    assert.deepStrictEqual([told(w.b.status()).map((x) => x[1]), app.db.expenses.length], [['sent', 'left'], 1], a + b);
    assert.match(w.b.status().items[1].why, /ressemble/);
    w = await make([bill(a, 20, 9), bill(b, 20, 2)]);
    st = await w.go(await w.rows());
    assert.deepStrictEqual(told(st).map((x) => x[1]), ['sent', 'sent'], a + b + ' : vues, cochées');
  }

  // déjà là, arrivée dans l'appli depuis que la liste est à l'écran : laissée, dite, les autres partent
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4), bill('Uberto', 12, 3)]);
  rows = await w.rows();
  app.db.expenses.push(spent('r', 'ZOLA CB', 7, 4));
  st = await w.go(rows);
  assert.deepStrictEqual(told(st), [['Uberto', 'sent'], ['Zola', 'left'], ['Fnoc', 'sent']]);
  assert.match(st.items[1].why, /ZOLA CB/);
  assert.strictEqual(app.db.expenses.length, 3);

  // changée ou partie entre-temps
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4), bill('Uberto', 12, 3)]);
  rows = await w.rows();
  const [f, z] = [...w.s.vault.items.values()];
  w.s.vault.items.set(f.id, { ...f, content: f.content.replace('20 €', '25 €') });
  w.s.vault.items.delete(z.id);
  st = await w.go(rows);
  assert.deepStrictEqual(told(st), [['Uberto', 'sent'], ['Zola', 'left'], ['Fnoc', 'left']]);
  assert.match(st.items[2].why, /a changé/);
  assert.strictEqual(app.db.expenses.length, 1);

  // réponse perdue après un envoi réussi : retrouvée par sa référence, on continue
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4)]);
  app.db.fail = 'lost';
  st = await w.go(await w.rows());
  assert.deepStrictEqual([told(st).map((x) => x[1]), app.db.expenses.length], [['sent', 'sent'], 2]);

  // coupure au milieu : incertaine, le reste n'est pas essayé et reste à envoyer ; elle arrive en retard : jamais deux fois
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4), bill('Uberto', 12, 3)]);
  rows = await w.rows();
  app.db.fail = 'late';
  st = await w.go(rows);
  assert.deepStrictEqual(told(st), [['Uberto', 'unsure'], ['Zola', 'left'], ['Fnoc', 'left']]);
  assert.strictEqual(posts(), 1);
  assert.match(st.stopped, /confirmé/);
  assert.ok(st.items[1].fields && !st.items[1].tried, 'pas essayée, avec ce qu\'il avait corrigé');
  st = await w.go(await w.rows(), ID('encore'));
  assert.deepStrictEqual(told(st), [['Uberto', 'unsure'], ['Zola', 'sent'], ['Fnoc', 'sent']], 'pas renvoyée avant une minute, les autres si');
  app.db.arrive();
  w.t += HOLD_MS + 1;
  await w.go(rows, ID('enfin'));
  assert.strictEqual(app.db.expenses.filter((e) => e.desc === 'Uberto').length, 1);
  await w.s.list({ fresh: true });
  assert.strictEqual((await w.s.list()).cards.length, 0);

  // incertaine, puis vue dans l'appli : le bilan le dit
  w = await make([bill('Fnoc', 20, 5)]);
  app.db.fail = 'late';
  st = await w.go(await w.rows());
  assert.strictEqual(st.items[0].status, 'unsure');
  app.db.arrive();
  await w.s.list({ fresh: true });
  assert.strictEqual(w.b.status().items[0].status, 'sent');

  // une carte seule, après une réponse perdue : elle ne repart pas à l'aveugle non plus
  w = await make([bill('Fnoc', 20, 5)]);
  app.db.fail = 'late';
  const c = (await w.s.list()).cards[0];
  await assert.rejects(w.s.send(c.key, c), (e) => e.unsure);
  await assert.rejects(w.s.send(c.key, c), (e) => e.unsure && e.status === 409);
  app.db.arrive();
  assert.strictEqual((await w.s.send(c.key, c)).already, true);
  assert.strictEqual(app.db.expenses.length, 1);

  // clé refusée, Mes Dépenses muet, liste illisible : on s'arrête à la première, sans rien envoyer
  for (const how of ['key', 'list', 'down']) {
    w = await make(Array.from({ length: 12 }, (_, i) => bill('Boutik' + 'abcdefghijkl'[i], 20 + i, 5)));
    rows = await w.rows();
    app.db.seen = [];
    if (how === 'key') w.s.client.conf.key = 'plain:' + Buffer.from('md_' + 'z'.repeat(43)).toString('base64');
    if (how === 'list') app.db.list = { erreur: 1 };
    if (how === 'down') w.s.client.conf.url = 'http://127.0.0.1:9';
    st = await w.go(rows);
    assert.ok(st.items.every((i) => i.status === 'left' && !i.tried) && st.stopped, how);
    assert.deepStrictEqual([posts(), app.db.expenses.length], [0, 0], how);
    assert.ok(app.db.seen.length <= 3, how + ' : ' + app.db.seen.length + ' demandes');
  }
  // une clé en lecture seule : refusée au premier envoi, rien d'incertain
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4)]);
  rows = await w.rows();
  w.s.client.conf.key = 'plain:' + Buffer.from(READ).toString('base64');
  st = await w.go(rows);
  assert.deepStrictEqual([told(st).map((x) => x[1]), posts()], [['left', 'left'], 1]);
  assert.match(st.stopped, /lecture seule/);
  // refusée par l'appli pour elle-même : laissée, les autres partent
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4)]);
  app.db.fail = 400;
  st = await w.go(await w.rows());
  assert.deepStrictEqual(told(st).map((x) => x[1]), ['left', 'sent']);

  // Cortex coupé au milieu d'une dépense : au redémarrage rien ne repart ; l'une est incertaine, les autres à envoyer
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4), bill('Uberto', 12, 3)]);
  rows = await w.rows();
  const real = w.s.client.call.bind(w.s.client);
  let cut;
  const during = new Promise((r) => { cut = r; });
  w.s.client.call = (m, p, body) => (m === 'POST' ? (cut(), new Promise(() => {})) : real(m, p, body));
  w.b.start({ id: ID('coupe'), ...List.order(rows) });
  await during;
  w.b.close();
  await w.boot();
  st = w.b.status();
  assert.deepStrictEqual([st.running, told(st), app.db.expenses.length], [false, [['Uberto', 'unsure'], ['Zola', 'left'], ['Fnoc', 'left']], 0]);
  await assert.rejects(w.s.send((await w.s.list()).cards.find((x) => x.merchant === 'Uberto').key, { ...(await w.s.list()).cards.find((x) => x.merchant === 'Uberto') }), (e) => e.unsure, 'même après un redémarrage');

  // « Arrêter » : celle en cours finit, le reste attend
  w = await make(Array.from({ length: 6 }, (_, i) => bill('Boutik' + 'abcdef'[i], 20 + i, 5)));
  w.b.gapMs = 60;
  w.b.start({ id: ID('stop'), ...List.order(await w.rows()) });
  while (!app.db.expenses.length) await new Promise((r) => setTimeout(r, 5));
  w.b.stop(); await w.b.done;
  st = w.b.status();
  assert.strictEqual(st.items.filter((i) => i.status === 'sent').length, app.db.expenses.length);
  assert.ok(app.db.expenses.length < 6 && st.items.filter((i) => i.status === 'left').length >= 4);
  w.b.seen();
  assert.strictEqual(w.b.status().items.length, 0);

  // une carte envoyée à la main, une autre rangée toute seule pendant l'envoi : pas une seconde fois
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4), bill('Uberto', 12, 3)]);
  rows = await w.rows();
  const cards = (await w.s.list()).cards;
  w.b.start({ id: ID('main'), ...List.order(rows) });
  const byHand = await w.s.send(cards.find((x) => x.merchant === 'Fnoc').key, cards.find((x) => x.merchant === 'Fnoc')).catch((e) => e);
  await require(repo + '/lib/spend-settle').settle({ spending: w.s, tricountCards: w.tri });
  await w.b.done;
  assert.ok(byHand.ok || byHand.status === 409);
  assert.strictEqual(app.db.expenses.length, 3);

  // Tricount : sa part tapée ; payée par un ami, « sans débit bancaire » et sa part seule
  const e = (uuid, desc, amount, payer, share, o = {}) => ({ key: 'T1:' + uuid, desc, amount, currency: 'EUR', payer, shares: { moi: share, paul: Math.round((amount - share) * 100) / 100 }, date: ymd(4), kind: 'expense', active: true, coherent: true, foreign: false, category: 'FOOD_AND_DRINK', ...o });
  w = await make([], [], { tri: [e('1', 'Courses', 40, 'moi', 20), e('2', 'Pizza', 30, 'paul', 10)] });
  rows = await w.rows();
  assert.ok(rows.length === 2 && rows.every((r) => r.missing === 'ta part à taper' && !r.sure));
  assert.strictEqual(List.order(rows).count, 0, 'sans sa part, rien ne part');
  rows = await w.rows({ 't:T1:1': { myShare: '15' }, 't:T1:2': { amount: '9,50' } });
  st = await w.go(rows);
  assert.deepStrictEqual(app.db.expenses.map((x) => [x.desc, x.amount, x.myShare, /sans débit bancaire/.test(x.note)]).sort(), [['Courses', 40, 15, false], ['Pizza', 9.5, null, true]]);
  assert.strictEqual(st.cents, 4950);

  // en écarter plusieurs, et tout remettre
  w = await make([bill('Fnoc', 20, 5), bill('Zola', 7, 4)], [], { tri: [e('1', 'Courses', 40, 'moi', 20)] });
  const keys = (await w.s.list()).cards.map((x) => x.key);
  assert.strictEqual(w.s.ignore(keys).ignored, 2);
  assert.strictEqual(w.tri.ignore(['T1:1', 'T1:nulle']).ignored, 1);
  w.s.undoIgnore(keys); w.tri.undoIgnore(['T1:1']);
  assert.strictEqual((await w.rows()).length, 3);
  app.server.closeAllConnections(); app.server.close();
}

(async () => {
  pure();
  await batches();
  console.log('envoyer plusieurs: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
