// Les opérations de la banque croisées avec les mails et l'agenda (lib/bank-cards.js) : la logique seule, sans serveur.
// Opérations, marchands et montants inventés.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo] } = require('./env');
const { op } = require('./fakes/bank');
const { readOperations, nameOf, readable, match, choices, mailState, agenda, WAIT_DAYS } = require(repo + '/lib/bank-cards');

let k = 0;
const buy = (merchant, amount, date, more = {}) => ({ key: `mail:${++k}`, merchant, domain: `${merchant.toLowerCase().replace(/[^a-z]/g, '')}.fr`, amount, date, paid: null, order: null, cancelled: false, unsure: false, mails: [`m${k}`], marks: [`m${k}`], ...more });
const one = (o, mails, opts) => { const r = match([].concat(o), mails, opts); return r.of.get([].concat(o)[0].ref); };

// ---------- la liste de la banque ----------
{
  const ok = op('LUNOR', 12.5, '2026-01-19');
  const { ops, bad } = readOperations([ok, { ...ok }, { ...ok, ref: '' }, { ...ok, ref: 'x', amount: 'douze' }, { ...ok, ref: 'y', bookedOn: '2026-02-31' }, { ...ok, ref: 'z', amount: 0 }, null]);
  assert.deepStrictEqual([ops.length, bad], [1, 5], 'la même référence deux fois : une opération ; l\'illisible est compté, pas deviné');
  assert.throws(() => readOperations({}), /illisible/);
  // une date de paiement impossible n'est pas gardée
  assert.strictEqual(readOperations([{ ...ok, paidOn: '2026-03-01' }]).ops[0].paidOn, null, 'payée après son débit');
  assert.strictEqual(readOperations([{ ...ok, paidOn: '2024-01-19' }]).ops[0].paidOn, null, 'deux ans avant');
  assert.strictEqual(readOperations([{ ...ok, paidOn: null }]).ops[0].paidOn, null);
}
assert.strictEqual(nameOf('ACHAT CB LE COMPTOIR 19.01.26 CARTE NUMERO 123'), 'Le Comptoir');
assert.strictEqual(nameOf('PRELEVEMENT DE TELEFIB REF : AB12 9'), 'Telefib');
assert.strictEqual(nameOf(''), 'Opération de la banque');

// ---------- un nom qui se lit : à l'écran seulement, le rapprochement garde le texte brut ----------
{
  const is = (label, name, memo = '') => { const r = readable(label); assert.deepStrictEqual([r.name, r.memo], [name, memo], label); };
  is('VIREMENT INSTANTANE A MLE LINA DORVAL COURSES DU WEEK END', 'Virement à Lina Dorval', 'Courses du week end');
  is('VIREMENT DE MR OSCAR DE LA PLAINE LOYER', 'Virement d\'Oscar de la Plaine', 'Loyer');
  is('VIREMENT WERO A LINA DORVAL', 'Virement à Lina Dorval');
  is('VIREMENT DE LINA', 'Virement de Lina');
  is('VIREMENT SEPA DE MONSIEUR OSCAR VELIN MOTIF : PIZZA 12/10', 'Virement d\'Oscar Velin', 'Pizza 12/10');
  // une société n'a pas de prénom : son nom reste entier
  is('VIREMENT DE SARL DUPIN ET FILS', 'Virement de SARL Dupin et Fils');
  is('VIREMENT DE CAISSE DES ECOLES', 'Virement de Caisse des Ecoles');
  is('VIREMENT DE CAF DU NORD', 'Virement de CAF du Nord');
  // un sigle écrit lettre par lettre
  is('ACHAT CB A B C D BREST 19.01.26 CARTE NUMERO 123', 'ABCD Brest');
  is('PRELEVEMENT DE M A V O REF : AB12', 'MAVO');
  is('ACHAT CB LE COMPTOIR 19.01.26 CARTE NUMERO 123', 'Le Comptoir');
  is('', 'Opération de la banque');
  // le croisement ne lit que le texte brut
  assert(one(op('A B C D BREST', 23.47, '2026-01-19'), [buy('Abcd', 23.47, '2026-01-19')]).sure);
}

// ---------- relié tout seul ----------
{
  const r = one(op('LUNOR PARIS', 23.4, '2026-01-19'), [buy('Lunor', 23.4, '2026-01-19'), buy('Lunor', 23.41, '2026-01-19'), buy('Mirvo', 50, '2026-01-19')]);
  assert.strictEqual(r.sure?.amount, 23.4);
  assert.deepStrictEqual(r.why, ['même montant', 'même marchand', 'même jour']);
  assert.deepStrictEqual(r.maybe, []);
}
// débité à l'expédition : 12 jours après la commande ; 22 jours, c'est peut-être un autre achat
assert(one(op('LUNOR', 23.4, '2026-01-31'), [buy('Lunor', 23.4, '2026-01-19')]).sure);
assert(!one(op('LUNOR', 23.4, '2026-02-10'), [buy('Lunor', 23.4, '2026-01-19')]).sure);
assert(one(op('AMZN MKTP FR', 23.4, '2026-01-20'), [buy('Amazon', 23.4, '2026-01-19')]).sure, 'AMZN, c\'est Amazon');
assert(one(op('PAYPAL', 12, '2026-01-20'), [buy('Boutique Sorbo', 12, '2026-01-19', { paid: 'PayPal' })]).sure, 'par PayPal, sans autre marchand nommé');
{
  const r = one(op('PAYPAL VELTA', 12, '2026-01-20'), [buy('Boutique Sorbo', 12, '2026-01-19', { paid: 'PayPal' })]);
  assert(!r.sure && r.maybe.length === 1, 'PayPal, mais un autre marchand : demandé');
}
// le jour seul : un montant rare suffit, un prix courant non quand le libellé nomme un autre marchand
assert(one(op('SARL DUPIN', 23.47, '2026-01-19'), [buy('Quivel', 23.47, '2026-01-19')]).sure);
{
  const r = one(op('SARL DUPIN', 9.99, '2026-01-19'), [buy('Quivel', 9.99, '2026-01-19')]);
  assert(!r.sure && r.maybe.length === 1, 'un prix courant et un autre nom : demandé');
}
assert.deepStrictEqual(one(op('SARL DUPIN', 23.47, '2026-01-25'), [buy('Quivel', 23.47, '2026-01-19')]).maybe, [], 'ni marchand ni date : rien');

// ---------- un doute : demandé, jamais relié en silence ----------
{
  const [a, b] = [buy('Lunor', 23.4, '2026-01-19', { order: 'A1' }), buy('Lunor', 23.4, '2026-01-19', { order: 'A2' })];
  const r = one(op('LUNOR', 23.4, '2026-01-19'), [a, b]);
  assert(!r.sure);
  assert.deepStrictEqual(r.maybe.map((x) => x.p.key), [a.key, b.key], 'deux mails possibles');
  const [x, y] = [op('LUNOR', 23.4, '2026-01-19'), op('LUNOR', 23.4, '2026-01-20')];
  const both = match([x, y], [a]);
  assert(!both.of.get(x.ref).sure && !both.of.get(y.ref).sure, 'un mail, deux débits au même prix : aucun ne le prend');
  assert(both.of.get(x.ref).maybe.length && both.of.get(y.ref).maybe.length);
}
{ // l'aller le 19, le retour le 22, deux mails, deux débits : chacun le sien
  const [a, b] = [buy('Lunor', 23.4, '2026-01-19'), buy('Lunor', 23.4, '2026-01-22')];
  const [x, y] = [op('LUNOR', 23.4, '2026-01-19'), op('LUNOR', 23.4, '2026-01-22')];
  const r = match([x, y], [b, a]);
  assert.deepStrictEqual([r.of.get(x.ref).sure?.key, r.of.get(y.ref).sure?.key], [a.key, b.key]);
}
{ // deux commandes de suite, débitées à l'expédition : l'ordre ne se devine pas
  const [a, b] = [buy('Lunor', 23.4, '2026-01-10'), buy('Lunor', 23.4, '2026-01-11')];
  const r = match([op('LUNOR', 23.4, '2026-01-15'), op('LUNOR', 23.4, '2026-01-16')], [a, b]);
  assert([...r.of.values()].every((x) => !x.sure && x.maybe.length === 2));
}
{ // l'abonnement : chaque mois le sien
  const mails = ['2025-12-05', '2026-01-05', '2026-02-05'].map((d) => buy('Telefib', 9.99, d));
  const ops = ['2025-12-06', '2026-01-06', '2026-02-06'].map((d) => op('TELEFIB', 9.99, d));
  const r = match(ops, mails);
  assert.deepStrictEqual(ops.map((o) => r.of.get(o.ref).sure?.date), mails.map((m) => m.date));
}
{ // un mail sans montant
  const r = one(op('LUNOR', 23.4, '2026-01-19'), [buy('Lunor', null, '2026-01-18')]);
  assert(!r.sure && /montant absent du mail/.test(r.maybe[0].why.join()));
}
assert(one(op('LUNOR', 23.4, '2026-01-19'), [buy('Lunor', 23.4, '2026-01-19', { unsure: true })]).sure, 'un montant « à vérifier » que la banque confirme au centime');

// ---------- une commande en plusieurs débits ----------
{
  const m = buy('Lunor', 90, '2026-01-10', { order: 'A9' });
  const [x, y] = [op('LUNOR', 50, '2026-01-12'), op('LUNOR', 40, '2026-01-15')];
  const r = match([x, y], [m]);
  assert(!r.of.get(x.ref).sure && r.of.get(x.ref).maybe[0].part);
  assert.match(r.of.get(x.ref).maybe[0].why[0], /avec 40,00\s€ le 15\/01, le total de cette commande/);
  // l'utilisateur dit oui pour la première : la seconde est encore demandée, « le reste »
  const next = match([x, y], [m], { links: { [x.ref]: { key: m.key, no: [] } } });
  assert.strictEqual(next.of.get(x.ref).by, 'user');
  assert.match(next.of.get(y.ref).maybe[0].why[0], /^le reste de cette commande/);
  // tout est débité : une autre opération du marchand n'est plus une partie de cette commande
  const z = op('LUNOR', 10, '2026-01-16');
  const full = match([x, y, z], [m], { links: { [x.ref]: { key: m.key }, [y.ref]: { key: m.key } } });
  assert.deepStrictEqual(full.of.get(z.ref).maybe, []);
  assert.match(one(op('LUNOR', 30, '2026-01-10'), [m]).maybe[0].why[0], /payé en 3 fois/);
  assert.match(one(op('LUNOR', 22.13, '2026-01-12'), [m]).maybe[0].why[0], /peut-être une partie de cette commande/);
}

// ---------- un remboursement ----------
{
  const m = buy('Lunor', 23.4, '2026-01-10');
  const back = op('LUNOR', 23.4, '2026-01-30', { amount: 23.4 });
  const r = match([op('LUNOR', 23.4, '2026-01-11'), back], [m]);
  assert.strictEqual(r.of.get(back.ref).sure, null);
  assert(one(back, [m]).maybe[0].refund, 'demandé comme un remboursement, jamais relié tout seul');
  assert.deepStrictEqual(one(op('LUNOR', 23.4, '2026-01-05', { amount: 23.4 }), [m]).maybe, [], 'remboursé avant l\'achat : non');
  assert.deepStrictEqual(one(op('LUNOR', 23.4, '2026-01-11'), [{ ...m, cancelled: true }]).sure, null, 'commande annulée : demandé');
}

// ---------- ce que l'utilisateur a dit passe avant ----------
{
  const [a, b] = [buy('Lunor', 23.4, '2026-01-19'), buy('Mirvo', 80, '2026-01-02')];
  const o = op('LUNOR', 23.4, '2026-01-19');
  const no = match([o], [a, b], { links: { [o.ref]: { key: null, no: [a.key] } } });
  assert(!no.of.get(o.ref).sure && !no.of.get(o.ref).maybe.length, 'lien retiré : il ne revient pas');
  assert.strictEqual(mailState(a, no, { today: '2026-01-25', since: '2026-01-01' }), 'wait', 'et le mail attend son vrai débit');
  const yes = match([o], [a, b], { links: { [o.ref]: { key: b.key, no: [] } } });
  assert.strictEqual(yes.of.get(o.ref).sure.key, b.key);
  assert(!yes.taken.has(a.key));
  const other = op('LUNOR', 23.4, '2026-01-19');
  assert(!choices(other, [a, b], { taken: yes.taken }).some((p) => p.key === b.key), 'un mail pris par une autre opération ne se propose plus');
  assert.deepStrictEqual(choices(o, [b, a, buy('Lunor', 23.4, '2025-10-01')], {}).map((p) => p.key), [a.key, b.key], 'le plus proche d\'abord, rien de trop vieux');
}

// ---------- une opération déjà traitée garde son mail ----------
{
  const m = buy('Lunor', 23.4, '2026-01-19');
  const o = op('LUNOR', 23.4, '2026-01-19');
  const r = match([o], [m], { done: new Set([o.ref]) });
  assert.strictEqual(mailState(m, r, { today: '2026-03-25', since: '2026-01-01' }), 'taken');
  const unsure = match([o, op('LUNOR', 23.4, '2026-01-19')], [m], { done: new Set([o.ref]) });
  assert.strictEqual(unsure.of.get(o.ref).maybe.length, 0, 'une opération traitée ne demande plus rien');
}

// ---------- un mail attend son opération ----------
{
  const none = match([op('MIRVO', 5, '2026-01-02')], []);
  const at = (date, today) => mailState(buy('Lunor', 23.4, date), none, { today, since: '2026-01-02' });
  assert.strictEqual(WAIT_DAYS, 21);
  assert.deepStrictEqual([at('2026-01-19', '2026-01-19'), at('2026-01-19', '2026-02-09'), at('2026-01-19', '2026-02-10'), at('2025-12-30', '2026-02-10')], ['wait', 'wait', 'late', 'before']);
  // la banque n'a pas été relue depuis : on ne sait pas encore, il attend
  assert.strictEqual(mailState(buy('Lunor', 23.4, '2026-01-19'), none, { today: '2026-02-10', since: '2026-01-02', read: '2026-02-01' }), 'wait');
  const m = buy('Lunor', null, '2026-01-18');
  assert.strictEqual(mailState(m, match([op('LUNOR', 23.4, '2026-01-19')], [m]), { today: '2026-01-19', since: '2026-01-02' }), 'asked');
}

// ---------- l'agenda ----------
{
  const ev = (title, day, from = '20:00', to = '23:00', more = {}) => ({ id: title + day, title, start: new Date(`${day}T${from}:00`).toISOString(), end: new Date(`${day}T${to}:00`).toISOString(), allDay: false, location: '', ...more });
  const o = op('LE COMPTOIR', 14, '2026-01-19');
  // il était au bar ce jour-là
  let a = agenda(o, [ev('Bar', '2026-01-19'), ev('Dentiste', '2026-01-18')], ['Bar/Soirée']);
  assert.deepStrictEqual([a.events.map((e) => e.title), a.near], [['Bar'], null]);
  // il y était deux jours avant : une question
  a = agenda(o, [ev('Bar', '2026-01-17')], ['Bar/Soirée']);
  assert.deepStrictEqual([a.events, a.near.title, a.near.day], [[], 'Bar', '2026-01-17']);
  assert.strictEqual(agenda(o, [ev('Bar', '2026-01-14')], ['Bar/Soirée']).near, null, 'cinq jours : trop loin');
  assert.strictEqual(agenda(o, [ev('Dentiste', '2026-01-17')], ['Bar/Soirée']).near, null, 'rien à voir');
  a = agenda(o, [ev('Dentiste', '2026-01-19', '09:00', '10:00'), ev('Bar', '2026-01-17')], ['Bar/Soirée']);
  assert.deepStrictEqual([a.events.map((e) => e.title), a.near.title], [['Dentiste'], 'Bar'], 'autre chose ce jour-là : montré, et la question reste');
  // le nom du lieu, sans catégorie connue ; le voisin le plus proche
  a = agenda(o, [ev('Verre', '2026-01-20', '19:00', '21:00', { location: 'Le Comptoir, 3 rue X' }), ev('Bar', '2026-01-16')]);
  assert.strictEqual(a.near.title, 'Verre');
  // une soirée qui passe minuit compte pour les deux jours ; un jour entier ne déborde pas
  assert.strictEqual(agenda(o, [{ ...ev('Bar', '2026-01-18'), end: new Date('2026-01-19T02:00:00').toISOString() }]).events.length, 1);
  assert.strictEqual(agenda(o, [{ id: 'x', title: 'Férié', allDay: true, start: new Date('2026-01-18T00:00:00').toISOString(), end: new Date('2026-01-19T00:00:00').toISOString() }]).events.length, 0);
  // sans vraie date, ou pour une rentrée d'argent, l'agenda ne dit rien
  assert.strictEqual(agenda({ ...o, paidOn: null }, [ev('Bar', '2026-01-19')]), null);
  assert.strictEqual(agenda({ ...o, amount: 14 }, [ev('Bar', '2026-01-19')]), null);
}

// ---------- trois mois d'opérations et une grosse boîte : vite ----------
{
  const ops = Array.from({ length: 400 }, (_, i) => op(`LUNOR ${i % 40}`, 5 + (i % 200), '2026-01-19'));
  const mails = Array.from({ length: 3000 }, (_, i) => buy(`Lunor ${i % 90}`, 5 + (i % 500), '2026-01-18', { order: `A${i}` }));
  const t = Date.now();
  match(ops, mails);
  const took = Date.now() - t;
  assert(took < 4000, `trop lent : ${took} ms`);
}
console.log('banque, croisement avec les mails et l\'agenda : OK');
