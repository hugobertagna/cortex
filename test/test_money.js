// L'onglet « Dépenses » de l'écran Argent, côté serveur (lib/money.js, /api/money/*) : le mois et ses budgets, la
// recherche, une dépense modifiée sans rien perdre (note, référence, lien de banque, photo), changée ailleurs, une
// réponse perdue, une clé refusée ou en lecture seule, l'appli injoignable, une suppression annulée ou partie.
// Sur un faux Mes Dépenses (test/fakes/mes-depenses.js), avec des dépenses inventées.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const { fakeApp, WRITE, READ } = require('./fakes/mes-depenses');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { Spending } = require(repo + '/lib/spending');
const { Money, splitNote, joinNote } = require(repo + '/lib/money');

const REF = 'réf. cortex m0a1b2c3d';
const exp = (id, desc, amount, date, more = {}) => ({ id, desc, note: '', amount, category: 'Alimentation', date, myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null, ...more });
const world = () => [
  exp('a', 'Marché', 20.1, '2031-05-04'),
  exp('b', 'Pizzas', 45, '2031-05-04', { category: 'Loisirs', myShare: 15, sharedWith: 'Zoé', eventId: 'ev1', note: `anniversaire · ${REF}`, hasPhoto: true, bankDate: '2031-05-06' }),
  exp('c', 'Bus', 2.2, '2031-05-01', { category: 'Transport' }),
  exp('d', 'Bourse', 100, '2031-05-02', { category: 'Revenus' }),
  exp('e', 'Zoé rembourse', 30, '2031-05-07', { category: 'Remboursements reçus' }),
  exp('f', 'Vers le livret', 50, '2031-05-03', { category: 'Virements internes' }),
  exp('g', 'Café crème', 2.2, '2031-04-30', { note: 'en terrasse' }),
];
async function setup({ undoMs = 40, key = WRITE } = {}) {
  const app = await fakeApp();
  const db = app.db;
  db.categories.push({ id: 'c7', name: 'Remboursements reçus', icon: '', budget: null }, { id: 'c8', name: 'Virements internes', icon: '', budget: null });
  db.expenses = world();
  const dir = fs.mkdtempSync(path.join(scratch, 'money-'));
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  if (key !== WRITE) { client.conf.key = await require(repo + '/lib/secrets').protect(key); }
  const clock = { t: Date.parse('2031-05-08T12:00:00') };
  const spending = new Spending({ items: new Map() }, { dir, client, now: () => clock.t });
  const told = [];
  const money = new Money({ client, spending, undoMs, now: () => clock.t, onChange: () => told.push(1) });
  const of = (id) => db.expenses.find((e) => e.id === id);
  const row = async (id) => (await money.list({ month: String(of(id).date).slice(0, 7), fresh: true })).rows.find((x) => x.id === id);
  const sent = (method) => db.seen.filter((x) => x.method === method && x.url.startsWith('/api/expenses')).length;
  db.seen.length = 0;
  return { app, db, dir, client, clock, spending, money, told, of, row, sent };
}
const no = (p) => p.then(() => assert.fail('devait être refusé'), (e) => e);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const cases = {
  'le mois : ta part, les budgets, sans revenus ni virements': async ({ money }) => {
    const m = await money.month('2031-05');
    assert.deepStrictEqual([m.month, m.spent, m.income], ['2031-05', 37.3, 100]);
    assert.deepStrictEqual(m.budget, { planned: 250, spent: 35.1, names: ['Alimentation', 'Loisirs'] }, 'sans Transport, qui n\'a pas de budget');
    assert.deepStrictEqual(m.categories.map((c) => [c.name, c.spent, c.budget]), [['Alimentation', 20.1, 200], ['Loisirs', 15, 50], ['Transport', 2.2, null]]);
    assert.ok(m.at > 0);
    const empty = await money.month('2031-06');
    assert.deepStrictEqual([empty.spent, empty.count, empty.budget.planned, empty.budget.spent], [0, 0, 250, 0]);
    for (const bad of ['2031-13', '2031', '../x', '2031-05-04']) assert.strictEqual((await no(money.month(bad))).status, 400);
    assert.strictEqual((await money.month()).month, '2031-05', 'sans mois : celui d\'aujourd\'hui');
  },
  'la liste : par jour, cherchée par nom ou montant dans tous les mois, par catégorie': async ({ money }) => {
    const ids = async (o) => (await money.list({ month: '2031-05', ...o })).rows.map((x) => x.id).join('');
    assert.strictEqual(await ids({}), 'eabfdc');
    assert.strictEqual(await ids({ month: '2031-07' }), '');
    assert.strictEqual(await ids({ q: 'cafe' }), 'g', 'sans accent, un autre mois');
    assert.strictEqual(await ids({ q: '2,20' }), 'cg');
    assert.strictEqual(await ids({ q: '45' }), 'b');
    assert.strictEqual(await ids({ q: '20' }), 'a', 'sans les centimes');
    assert.strictEqual(await ids({ q: '15' }), 'b', 'ta part');
    assert.strictEqual(await ids({ q: 'zoé vacances' }), 'b', 'avec qui, et l\'événement');
    assert.strictEqual(await ids({ category: 'Alimentation' }), 'a');
    assert.strictEqual(await ids({ q: '2,2', category: 'Transport' }), 'c');
    assert.strictEqual(await ids({ q: 'cortex' }), '', 'la référence ne se cherche pas');
    const b = (await money.list({ month: '2031-05' })).rows.find((x) => x.id === 'b');
    assert.deepStrictEqual([b.note, b.bankDate, b.hasPhoto, b.kind], ['anniversaire', '2031-05-06', true, 'spend']);
    assert.ok(!JSON.stringify(b).includes('réf.'));
  },
  'rien n\'est gardé sur le disque': async ({ money, dir }) => {
    await money.list({ month: '2031-05' });
    for (const f of fs.readdirSync(dir)) assert.ok(!/Pizzas|Marché/.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
  },
  'une modification n\'envoie que ce qui change et garde tout le reste': async ({ money, db, of, row, sent }) => {
    db.refs['banque-1'] = 'b';
    db.photos.b = 'data:image/png;base64,AAAA';
    const before = { ...of('b') };
    const r = await money.edit('b', { base: (await row('b')).rev, set: { category: 'Autre' } });
    assert.deepStrictEqual(of('b'), { ...before, category: 'Autre' });
    assert.deepStrictEqual([db.refs['banque-1'], db.photos.b, r.expense.category, r.expense.hasPhoto, r.expense.bankDate], ['b', 'data:image/png;base64,AAAA', 'Autre', true, '2031-05-06']);
    assert.strictEqual(sent('PUT'), 1);
    await money.edit('b', { base: r.expense.rev, set: { note: 'chez Zoé' } });
    assert.strictEqual(of('b').note, `chez Zoé · ${REF}`);
    await money.edit('b', { base: (await row('b')).rev, set: { note: '' } });
    assert.strictEqual(of('b').note, REF, 'la note vidée garde sa référence');
    await money.edit('b', { base: (await row('b')).rev, set: { desc: 'Pizzas du soir', amount: '48,60', date: '2031-05-05', myShare: '16,2', sharedWith: 'Zoé et Tom', eventId: null } });
    const e = of('b');
    assert.deepStrictEqual([e.desc, e.amount, e.date, e.myShare, e.sharedWith, e.eventId, e.note], ['Pizzas du soir', 48.6, '2031-05-05', 16.2, 'Zoé et Tom', null, REF]);
    await money.edit('b', { base: (await row('b')).rev, set: { myShare: null } });
    assert.deepStrictEqual([of('b').myShare, of('b').sharedWith], [null, '']);
  },
  'les mots de la note que l\'appli relit ne se perdent jamais': async ({ money, of, row }) => {
    const all = `cadeau - en cours à la banque · sans débit bancaire · ${REF}`;
    assert.deepStrictEqual(splitNote(all), { text: 'cadeau', marks: ['en cours à la banque', 'sans débit bancaire', REF] });
    assert.deepStrictEqual(splitNote('a - b'), { text: 'a - b', marks: [] });
    of('a').note = all;
    await money.edit('a', { base: (await row('a')).rev, set: { note: 'cadeau de Tom\ndeux lignes' } });
    for (const w of ['cadeau de Tom\ndeux lignes', 'en cours à la banque', 'sans débit bancaire', REF]) assert.ok(of('a').note.includes(w), w);
    assert.strictEqual((await row('a')).noDebit, true);
    const room = (await row('a')).noteRoom;
    await money.edit('a', { base: (await row('a')).rev, set: { note: 'x'.repeat(room) } });
    assert.ok(of('a').note.length <= 280 && of('a').note.endsWith(REF));
    assert.match((await no(money.edit('a', { base: (await row('a')).rev, set: { note: 'x'.repeat(281) } }))).message, /trop longue/);
    assert.throws(() => joinNote('x'.repeat(270), [REF]), /trop longue/);
    // une autre écriture ne retouche pas une note, même mal ponctuée
    of('c').note = `  ${REF} · fin`;
    await money.edit('c', { base: (await row('c')).rev, set: { amount: '2,30' } });
    assert.strictEqual(of('c').note, `  ${REF} · fin`);
  },
  'ce qui est mal tapé ne part pas': async ({ money, row, sent }) => {
    const { rev } = await row('b');
    for (const [set, said] of [
      [{ amount: '1.234,50' }, /Montant/], [{ amount: '0' }, /Montant/], [{ desc: '  ' }, /nom/], [{ date: '2031-02-30' }, /Date/], [{ category: 'Inventée' }, /catégorie/],
      [{ myShare: 'dix' }, /part/], [{ myShare: '46' }, /part dépasse/], [{ amount: '10' }, /part dépasse/], [{ eventId: 'ev9' }, /événement/], [{ category: 'Revenus' }, /banque/],
    ]) { const e = await no(money.edit('b', { base: rev, set })); assert.ok(e.status === 400 && said.test(e.message), JSON.stringify(set) + ' ' + e.message); }
    for (const set of [null, [], 'x']) assert.strictEqual((await no(money.edit('b', { base: rev, set }))).status, 400);
    assert.strictEqual(sent('PUT'), 0);
  },
  'une dépense sans nom, ou d\'une catégorie disparue, se modifie quand même': async ({ money, of, row }) => {
    Object.assign(of('a'), { desc: '' });
    await money.edit('a', { base: (await row('a')).rev, set: { amount: '21' } });
    assert.deepStrictEqual([of('a').desc, of('a').amount], ['', 21]);
  },
  'changée ailleurs entre-temps : rien n\'est écrit, les deux versions sont là': async ({ money, of, row, sent }) => {
    const { rev } = await row('a');
    of('a').amount = 25;
    const e = await no(money.edit('a', { base: rev, set: { desc: 'Marché du port' } }));
    assert.deepStrictEqual([e.status, e.current.amount, sent('PUT')], [409, 25, 0]);
    await money.edit('a', { base: e.current.rev, set: { desc: 'Marché du port' } }); // « Garder mes changements »
    assert.deepStrictEqual([of('a').desc, of('a').amount], ['Marché du port', 25], 'l\'autre changement reste');
    const gone = await row('c');
    of('c').id = 'z';
    assert.strictEqual((await no(money.edit('c', { base: gone.rev, set: { desc: 'x' } }))).status, 404);
  },
  'la banque la relie pendant qu\'elle est ouverte : ce n\'est pas un conflit': async ({ money, of, row }) => {
    of('a').note = 'légumes · en cours à la banque';
    const { rev } = await row('a');
    Object.assign(of('a'), { note: 'légumes', bankDate: '2031-05-06' });
    await money.edit('a', { base: rev, set: { category: 'Autre' } });
    assert.deepStrictEqual([of('a').note, of('a').category, of('a').bankDate], ['légumes', 'Autre', '2031-05-06']);
  },
  'réponse perdue après une modification : relue, dite faite': async ({ money, db, of, row, sent }) => {
    const { rev } = await row('a');
    db.failEdit = 'lost';
    assert.strictEqual((await money.edit('a', { base: rev, set: { amount: '30' } })).expense.amount, 30);
    db.failEdit = 'drop';
    const e = await no(money.edit('a', { base: (await row('a')).rev, set: { amount: '31' } }));
    assert.ok(e.unsure && of('a').amount === 30, e.message);
    const n = sent('PUT');
    of('a').amount = 31; // arrivée quand même
    await money.edit('a', { base: rev, set: { amount: '31' } }); // le même geste refait
    assert.deepStrictEqual([sent('PUT'), db.expenses.length], [n, 7]);
  },
  'ajout, réponse perdue : une seule dépense': async ({ spending, money, db }) => {
    const id = 'e'.repeat(32);
    const f = { desc: 'Roman', amount: '12', date: '2031-05-08', category: 'Autre' };
    db.fail = 'lost';
    await spending.add(id, f);
    await spending.add(id, f);
    assert.strictEqual((await money.list({ month: '2031-05', q: 'roman' })).rows.length, 1);
  },
  'supprimer attend, s\'annule, puis part': async ({ money, db, of, row, sent, told }) => {
    db.refs.op = 'b';
    const b = await row('b');
    assert.deepStrictEqual(await money.remove('b', { base: b.rev }), { ok: true, undo: 40 });
    assert.ok(!(await money.list({ month: '2031-05' })).rows.some((x) => x.id === 'b') && (await money.month('2031-05')).spent === 22.3, 'cachée tout de suite');
    assert.strictEqual((await no(money.edit('b', { base: b.rev, set: { desc: 'x' } }))).status, 409);
    money.undo('b');
    await wait(80);
    assert.ok(of('b').hasPhoto && db.refs.op === 'b' && sent('DELETE') === 0, 'annulée : intacte');
    await money.remove('b', { base: b.rev });
    await money.remove('b', { base: b.rev }); // double clic
    await wait(120);
    assert.deepStrictEqual([of('b'), sent('DELETE'), told.length], [undefined, 1, 1]);
    assert.strictEqual((await no(Promise.resolve().then(() => money.undo('b')))).status, 409);
    assert.deepStrictEqual(await money.remove('b', { base: b.rev }), { ok: true, undo: 0 });
  },
  'supprimer une dépense changée ailleurs : refusé, avant comme pendant l\'attente': async ({ money, of, row, sent }) => {
    const { rev } = await row('a');
    of('a').amount = 99;
    assert.strictEqual((await no(money.remove('a', { base: rev }))).current.amount, 99);
    await money.remove('c', { base: (await row('c')).rev });
    of('c').desc = 'Bus de nuit';
    await wait(120);
    const l = await money.list({ month: '2031-05' });
    assert.ok(/Bus.*n'a pas été supprimée/.test(l.trouble) && l.rows.some((x) => x.id === 'c'), l.trouble);
    assert.strictEqual(sent('DELETE'), 0);
    money.seen();
    assert.strictEqual((await money.list({ month: '2031-05' })).trouble, undefined);
  },
  'suppression dont la réponse se perd, ou qui échoue': async ({ money, db, of, row }) => {
    db.failEdit = 'lost';
    await money.remove('a', { base: (await row('a')).rev });
    await wait(120);
    assert.deepStrictEqual([of('a'), (await money.list({ month: '2031-05' })).trouble], [undefined, undefined]);
    db.failEdit = 500;
    await money.remove('c', { base: (await row('c')).rev });
    await wait(120);
    const l = await money.list({ month: '2031-05' });
    assert.ok(of('c') && l.trouble && l.rows.some((x) => x.id === 'c'));
  },
  'Cortex fermé pendant l\'attente : la dépense est encore là': async ({ money, row, of, sent }) => {
    await money.remove('a', { base: (await row('a')).rev });
    money.close();
    await wait(80);
    assert.ok(of('a') && sent('DELETE') === 0);
  },
  'comparer au mois d\'avant, à la même date ; six mois ; trier, filtrer, compter': async ({ money, db }) => {
    db.expenses.push(exp('h', 'Avril tôt', 10, '2031-04-05'), exp('i', 'Avril tard', 7, '2031-04-20'), exp('j', 'Mars', 5, '2031-03-02'), exp('k', 'Prévu', 9, '2031-05-20'));
    const m = await money.month('2031-05'); // le 8 mai
    assert.deepStrictEqual(m.before, { month: '2031-04', spent: 10, here: 37.3, until: 8 }, 'au 8 : ni la fin d\'avril, ni ce qui est daté plus tard en mai');
    assert.deepStrictEqual(m.history.map((x) => [x.month, x.spent]), [['2030-12', 0], ['2031-01', 0], ['2031-02', 0], ['2031-03', 5], ['2031-04', 19.2], ['2031-05', 46.3]]);
    assert.deepStrictEqual((await money.month('2031-04')).before, { month: '2031-03', spent: 5, here: 19.2 }, 'un mois fini se compare en entier');
    assert.strictEqual((await money.month('2031-02')).history.at(-1).month, '2031-05', 'les derniers mois restent les mêmes');
    assert.strictEqual((await money.month('2030-02')).history.at(-1).month, '2030-04', 'plus loin : autour du mois montré');
    assert.strictEqual((await money.month('2031-03')).before, null, 'rien avant : pas de comparaison');
    const ids = async (o) => { const l = await money.list({ month: '2031-05', ...o }); return [l.rows.map((x) => x.id).join(''), l.total]; };
    assert.deepStrictEqual(await ids({ sort: 'amount', category: 'Alimentation' }), ['ak', 29.1]);
    assert.strictEqual((await ids({ sort: 'name' }))[0][0], 'd');
    assert.deepStrictEqual(await ids({ only: 'shared' }), ['b', 15]);
    assert.deepStrictEqual(await ids({ only: 'photo' }), ['b', 15]);
    assert.deepStrictEqual(await ids({ only: 'income' }), ['ed', 0]);
    assert.deepStrictEqual((await money.list({ month: '2031-01', event: 'ev1' })).rows.map((x) => x.id), ['b'], 'un événement se voit dans tous les mois');
  },
  'export : tout ce qui est montré, lisible par un tableur, sans formule ni référence': async ({ money, db }) => {
    db.expenses.push(exp('x', '=SOMME(A1)', 3, '2031-05-08', { note: 'dit "oui" ; non' }));
    const { csv, name, count } = await money.csv({ month: '2031-05' });
    assert.deepStrictEqual([name, count], ['Dépenses 2031-05.csv', 7]);
    const lines = csv.split('\r\n');
    assert.strictEqual(lines[0], '\ufeffDate;Nom;Catégorie;Montant;Ma part;Avec qui;Événement;Note');
    assert.strictEqual(lines[1], '08/05/2031;\'=SOMME(A1);Alimentation;-3,00;-3,00;;;"dit ""oui"" ; non"');
    assert.ok(lines.includes('04/05/2031;Pizzas;Loisirs;-45,00;-15,00;Zoé;Vacances Lyon;anniversaire') && lines.includes('02/05/2031;Bourse;Revenus;100,00;100,00;;;'), csv);
  },
  'catégories : créer, budget, renommer ; jamais deux fois, jamais par-dessus': async ({ money, db, of }) => {
    const cat = async (n) => (await money.list({ month: '2031-05', fresh: true })).categories.find((c) => c.name === n);
    db.failEdit = 'lost';
    await money.category({ name: ' Sport ', icon: '🏀', budget: '30,50' });
    await money.category({ name: 'Sport', icon: '🏀', budget: '30,5' }); // refait : rien de plus
    assert.deepStrictEqual(db.categories.filter((c) => c.name === 'Sport').map((c) => [c.icon, c.budget]), [['🏀', 30.5]]);
    assert.strictEqual((await no(money.category({ name: 'sport' }))).status, 409);
    const l = await cat('Loisirs');
    assert.strictEqual(l.used, 1);
    await money.category({ id: l.id, base: l.rev, name: 'Sorties', budget: '' });
    const c = db.categories.find((x) => x.id === l.id);
    assert.deepStrictEqual([c.name, c.icon, c.color, c.budget, of('b').category], ['Sorties', '🎮', '#a0a', null, 'Sorties'], 'icône et couleur gardées, dépenses suivies');
    assert.strictEqual((await no(money.category({ id: l.id, base: l.rev, name: 'Jeux', budget: '' }))).status, 409, 'changée depuis');
    const s = await cat('Sorties');
    assert.strictEqual((await no(money.category({ id: s.id, base: s.rev, name: 'Sorties', budget: 'abc' }))).status, 400, 'jamais un budget effacé pour une faute de frappe');
    const a = await cat('Autre');
    assert.ok(a.fixed);
    assert.strictEqual((await no(money.category({ id: a.id, base: a.rev, name: 'Divers', budget: '' }))).status, 400);
    await money.category({ id: a.id, base: a.rev, name: 'Autre', budget: '12' });
    assert.strictEqual(db.categories.find((x) => x.id === a.id).budget, 12);
    db.failEdit = 'drop';
    assert.ok((await no(money.category({ name: 'Musée' }))).unsure);
  },
  'événements : créer, renommer': async ({ money, db }) => {
    db.failEdit = 'lost';
    const e = await money.event({ name: 'Ski' });
    assert.deepStrictEqual(await money.event({ name: 'Ski' }), e);
    assert.strictEqual(db.events.length, 2);
    await money.event({ id: e.id, name: 'Ski à dix' });
    assert.deepStrictEqual(db.events.map((x) => x.name), ['Vacances Lyon', 'Ski à dix']);
    assert.strictEqual((await no(money.event({ name: 'vacances lyon' }))).status, 409);
    assert.strictEqual((await no(money.event({ id: 'zz', name: 'x' }))).status, 404);
  },
  'préparer le mois : revenus, épargne, charges ; repris ensuite, jamais écrasé': async ({ money, db }) => {
    db.today = '2031-05-08';
    let p = await money.plan('2031-05');
    assert.deepStrictEqual([p.source, p.income, p.remaining.month], ['aucun', null, null]);
    const set = { month: '2031-05', base: p.rev, income: '300', savings: '50,50', charges: [{ name: 'Bus', amount: '2', day: '1', category: 'Transport' }, { name: 'Loyer', amount: '100', day: '31', category: '' }] };
    const puts = () => db.seen.filter((x) => x.method === 'PUT' && x.url.startsWith('/api/kakeibo')).length;
    db.failEdit = 'lost';
    p = await money.setPlan(set);
    await money.setPlan(set); // le même geste refait : rien de plus
    assert.deepStrictEqual([p.source, p.income, p.savings, p.pending, p.charges.map((c) => [c.name, c.paid, c.actual]), puts()], ['mois', 300, 50.5, 100, [['Bus', true, 2.2], ['Loyer', false, null]], 1]);
    assert.strictEqual(p.remaining.month.left, 112.2, 'la charge passée compte pour son vrai prix, jamais deux fois');
    const june = await money.plan('2031-06');
    assert.deepStrictEqual([june.source, june.from, june.charges.length], ['reprise', '2031-05', 2]);
    // réglé ailleurs depuis : dit, rien d'écrit ; la charge ajoutée là-bas n'est pas perdue
    db.plans['2031-05'].charges.push({ id: 'z', name: 'Forfait', amount: 9, day: 3, category: null });
    const e = await no(money.setPlan({ ...set, base: p.rev, income: '400' }));
    assert.deepStrictEqual([e.status, e.current.charges.length, puts(), db.plans['2031-05'].income], [409, 3, 1, 300]);
    const say = async (o) => (await no(money.setPlan({ ...set, base: e.current.rev, ...o }))).message;
    assert.match(await say({ income: 'beaucoup' }), /Revenus attendus/);
    assert.match(await say({ charges: [{ name: 'Loyer', amount: '', day: 5 }] }), /Loyer.*montant/);
    assert.match(await say({ charges: [{ name: 'Loyer', amount: '5', day: '32' }] }), /jour/);
    assert.strictEqual((await money.setPlan({ ...set, base: e.current.rev, income: '', savings: '0', charges: [] })).income, null);
    db.failEdit = 'drop';
    assert.ok((await no(money.setPlan({ ...set, base: (await money.plan('2031-05')).rev }))).unsure);
    db.noKakeibo = true;
    assert.deepStrictEqual(await money.plan('2031-05'), { month: '2031-05', old: true, phase: 'en_cours' }, 'une appli sans kakeibo : rien ne se montre');
  },
  'photo du ticket : ajoutée sans métadonnées, retirée ; pas une image : refusée': async ({ money, db, of }) => {
    const jpg = await require('sharp')({ create: { width: 40, height: 30, channels: 3, background: '#c33' } }).withExif({ IFD0: { Copyright: 'secret' } }).jpeg().toBuffer();
    await money.setPhoto('a', jpg);
    assert.ok(of('a').hasPhoto && db.photos.a.startsWith('data:image/jpeg;base64,'));
    assert.ok(!Buffer.from(db.photos.a.split(',')[1], 'base64').includes('secret'));
    assert.strictEqual((await no(money.setPhoto('a', Buffer.from('<svg onload=x>')))).status, 415);
    assert.strictEqual((await no(money.setPhoto('zz', jpg))).status, 404);
    await money.setPhoto('a', null);
    assert.deepStrictEqual([of('a').hasPhoto, db.photos.a], [false, undefined]);
  },
  'l\'appli injoignable : la dernière liste avec son heure, aucune écriture': async ({ money, db, clock, spending, row }) => {
    const { rev } = await row('a');
    db.down = true;
    clock.t += 5 * 60e3;
    const l = await money.list({ month: '2031-05' });
    assert.ok(l.rows.length === 6 && /injoignable/.test(l.error) && l.at < clock.t, l.error);
    assert.match((await no(money.edit('a', { base: rev, set: { desc: 'x' } }))).message, /injoignable/);
    assert.match((await no(money.remove('a', { base: rev }))).message, /injoignable/);
    clock.t += 20 * 60e3;
    const old = await money.list({ month: '2031-05' });
    assert.ok(!old.rows && old.error, 'trop vieille : plus montrée');
    db.down = false;
    spending.cache = null;
    assert.strictEqual((await money.list({ month: '2031-05' })).rows.length, 6);
  },
  'une réponse qui n\'est pas une liste n\'est pas une liste vide': async ({ money, db }) => {
    db.list = { error: 'x' };
    const l = await money.list({ month: '2031-05' });
    assert.ok(l.error && !l.rows);
  },
  'une photo est une image et rien d\'autre': async ({ money, db }) => {
    db.photos.b = 'data:image/png;base64,iVBORw0KGgo=';
    assert.strictEqual((await money.photo('b')).data, db.photos.b);
    db.photos.b = 'data:image/svg+xml;base64,AAAA';
    assert.strictEqual((await no(money.photo('b'))).status, 415);
    assert.ok(await no(money.photo('rien')));
  },
};
const keys = {
  'clé en lecture seule : la liste se lit, rien ne s\'écrit': async () => {
    const x = await setup({ key: READ });
    const { rev } = await x.row('a');
    assert.strictEqual((await no(x.money.edit('a', { base: rev, set: { desc: 'x' } }))).code, 'readonly');
    const l = await x.money.list({ month: '2031-05' });
    assert.ok(l.readonly === true && l.rows.length === 6);
    assert.match((await no(x.money.remove('a', { base: rev }))).message, /lecture seule/);
    x.app.server.close();
  },
  'clé refusée, puis débranchée': async () => {
    const x = await setup();
    await x.money.list({ month: '2031-05' });
    x.client.conf.key = await require(repo + '/lib/secrets').protect('md_' + 'z'.repeat(43));
    const l = await x.money.list({ month: '2031-05', fresh: true });
    assert.ok(!l.rows && l.code === 'auth' && /clé/.test(l.error) && l.account.errorCode === 'auth');
    x.client.disconnect();
    assert.deepStrictEqual((await x.money.list({ month: '2031-05' })).account.connected, false);
    assert.strictEqual(await x.money.month('2031-05'), null, 'pas de colonne du mois, pas une erreur');
    x.app.server.close();
  },
  'par HTTP : les codes, et rien à l\'assistant': async () => {
    const app = await fakeApp();
    app.db.expenses = world();
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'money-notes-'));
    const { dataDir } = require(repo + '/lib/items');
    await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
    const ask = async (p, body, headers = {}) => { const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...headers }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const l = await ask('/api/money/expenses?month=2031-05');
    const a = l.body.rows.find((x) => x.id === 'a');
    assert.strictEqual((await ask('/api/money/month?month=2031-05')).body.spent, 37.3);
    app.db.expenses[0].amount = 21;
    const c = await ask('/api/money/edit', { id: 'a', base: a.rev, set: { desc: 'x' } });
    assert.deepStrictEqual([c.status, c.body.current.amount], [409, 21]);
    assert.strictEqual((await ask('/api/money/edit', { id: 'a', base: c.body.current.rev, set: { desc: 'x' } })).status, 200);
    assert.strictEqual((await ask('/api/money/edit', { id: 'rien', base: 'x', set: { desc: 'x' } })).status, 404);
    assert.strictEqual((await ask('/api/money/expenses', null, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.strictEqual((await ask('/api/money/remove', { id: 'a', base: 'x' }, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.strictEqual(app.db.expenses.length, 7);
    await srv.close();
    app.server.close();
  },
};

(async () => {
  for (const [name, run] of Object.entries(cases)) {
    const x = await setup();
    try { await run(x); } catch (e) { e.message = `${name} : ${e.message}`; throw e; } finally { x.money.close(); x.app.server.close(); }
  }
  for (const [name, run] of Object.entries(keys)) try { await run(); } catch (e) { e.message = `${name} : ${e.message}`; throw e; }
  console.log(`argent, dépenses : ${Object.keys(cases).length + Object.keys(keys).length} cas OK`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
