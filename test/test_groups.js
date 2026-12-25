// Les groupes (lib/groups.js) : parts et arrondis, acompte et solde, un remboursement vu deux ou trois fois, tricount entier ou
// lignes choisies, ma part jamais dépassée dans Mes Dépenses, double compte dit, carte d'ajout (hintFor), questions, groupes
// tout prêts, choix gardés chiffrés. Tout est inventé ; ni vraie banque, ni vrai Tricount, ni vrai Mes Dépenses.
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { compute, split, gap, merge, hintOf, ideasOf, viewOf, Groups, sendId } = require(repo + '/lib/groups');
const { tie } = require(repo + '/lib/group-links');
const { idOf } = require(repo + '/lib/tricount-cards');
const { typedRef } = require(repo + '/lib/spending');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank } = require('./fakes/bank');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { Spending } = require(repo + '/lib/spending');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { BankBox } = require(repo + '/lib/bank-box');
const { MasterKey } = require(repo + '/lib/master-key');
const secrets = require(repo + '/lib/secrets');

const eq = assert.deepStrictEqual;
const sum = (o) => Object.values(o).reduce((n, v) => n + v, 0);
// ---------- un monde inventé ----------
const NAMES = ['Ana', 'Bilal', 'Chloé', 'Dov'];
// qui est qui dans T1 et T2, déjà dit
const WHO = Object.fromEntries(['T1', 'T2'].flatMap((t) => NAMES.map((n, i) => [`${t}:u${i}`, 'p' + i])));
const group = (o = {}) => ({ id: 'g1', at: Date.parse('2026-05-01T10:00:00'), name: 'Bateau', start: null, end: null, people: [{ id: 'me', name: 'Toi', parts: 1 }, ...NAMES.map((name, i) => ({ id: 'p' + i, name, parts: 1 }))], costs: [], notes: [], lists: {}, who: WHO, links: {}, said: {}, spent: {}, ok: {}, ...o });
const list = (id, title, entries, names = NAMES) => ({ id, title, currency: 'EUR', me: 'moi', members: [{ uuid: 'moi', name: 'Testeur' }, ...names.map((name, i) => ({ uuid: 'u' + i, name }))], error: null, readAt: 1, entries: entries.map((e) => ({ key: `${id}:${e.uuid}`, kind: 'expense', active: true, foreign: false, coherent: true, currency: 'EUR', local: null, category: '', ...e })) });
const even = (amount, ids = ['moi', 'u0', 'u1', 'u2', 'u3']) => Object.fromEntries(ids.map((u) => [u, amount / ids.length]));
const op = (ref, label, amount, day) => ({ ref, label, amount, bookedOn: day, paidOn: day });
const spend = (id, desc, amount, date, o = {}) => ({ id, desc, note: '', amount, category: 'Loisirs', date, myShare: null, sharedWith: '', ...o });
const boat = (o = {}) => group({ costs: [{ id: 'c1', label: 'Bateau', total: 100000, by: 'me' }], notes: [{ id: 'n1', kind: 'pay', cost: 'c1', amount: 40000, date: '2026-05' }], ...o });
const rest = (v, name) => v.people.find((p) => p.name === name).rest;

function shares() {
  eq(split(1000, { a: 1, b: 1, me: 1 }), { me: 334, a: 333, b: 333 }, 'le centime en trop : pour moi');
  eq(split(1001, { me: 1, a: 1, b: 1 }), { me: 334, a: 334, b: 333 });
  eq(split(9000, { me: 1, couple: 2, enfant: 0 }), { me: 3000, couple: 6000 });
  eq(split(500, { me: 0.5, a: 1.5 }), { me: 125, a: 375 });
  eq(split(0, { me: 1, a: 1 }), { me: 0, a: 0 });
  for (let t = 1; t < 400; t += 7) for (const parts of [{ me: 1, a: 1, b: 1 }, { me: 2, a: 1, b: 1.5, c: 0 }, { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, me: 1 }]) assert.strictEqual(sum(split(t, parts)), t, 'jamais un centime perdu');
  eq([gap('2026-05-10', '2026-05-13'), gap('2026-05', '2026-05-31'), gap('2026-05', '2026-06-02'), gap('2026-05', '2026-06'), gap('2026-03-28', '2026-03-30')], [3, 0, 2, 1, 2]);
}

function deposit() {
  // acompte noté à la main (plus vieux que la banque), solde retrouvé à la banque
  const w = { lists: [], ops: [op('solde', 'VIREMENT VERS PORT DE PLAISANCE', -600, '2026-07-20'), op('autre', 'ACHAT CB BOULANGERIE', -600.5, '2026-07-21')] };
  let v = compute(boat(), w);
  eq([v.total, v.myShare, v.mine[0].rest, rest(v, 'Ana')], [100000, 20000, 60000, 20000], 'la part vaut pour le prix total, même payé en partie');
  const ask = v.asks.find((a) => a.kind === 'pay');
  eq([v.asks.length, ask.id, ask.choices[0].does], [1, 'pay:solde', [['link', 'b:solde', { pay: 'c1' }]]]);
  assert.match(ask.why, /ce qu'il restait à payer/);
  v = compute(boat({ links: { 'b:solde': { pay: 'c1' } } }), w);
  eq([v.mine[0].rest, v.mine[0].pays.map((p) => p.from), v.asks.length, v.myShare], [0, ['hand', 'bank'], 0, 20000]);
  // l'acompte noté, retrouvé plus tard à la banque : une question, puis il remplace la ligne notée
  const w2 = { lists: [], ops: [op('ac', 'VIR LOUEUR', -400, '2026-05-12')] };
  v = compute(boat(), w2);
  eq(v.asks[0].choices[0].does, [['link', 'b:ac', { pay: 'c1', same: 'n:n1' }]]);
  v = compute(boat({ links: { 'b:ac': { pay: 'c1', same: 'n:n1' } } }), w2);
  eq([v.mine[0].pays.length, v.mine[0].pays[0].amount, v.mine[0].rest], [1, 40000, 60000], 'l\'acompte ne compte qu\'une fois');
  // payé plus que prévu : demandé, la part ne bouge pas avant la réponse
  v = compute(boat({ links: { 'b:x': { pay: 'c1' } } }), { ops: [op('x', 'VIR LOUEUR', -800, '2026-07-20')] });
  eq([v.total, v.asks[0].kind, v.holds, v.asks[0].choices[0].does], [100000, 'over', true, [['total', 'c1', 120000]]]);
  // sans prix total : ce qui est payé
  v = compute(boat({ costs: [{ id: 'c1', label: 'Bateau', total: null, by: 'me' }] }), {});
  eq([v.total, v.myShare, v.mine[0].rest], [40000, 8000, 0]);
}

function tricounts() {
  // un tricount entier : ses propres parts ; un ami a payé une ligne ; un revenu et une devise à part
  const trip = list('T1', 'Vacances', [
    { uuid: 'a', date: '2026-07-01', desc: 'Location', amount: 100, payer: 'moi', shares: { moi: 33.33, u0: 33.33, u1: 33.33 } },
    { uuid: 'b', date: '2026-07-02', desc: 'Courses', amount: 30, payer: 'u0', shares: { moi: 10, u0: 10, u1: 10 } },
    { uuid: 'c', date: '2026-07-03', desc: 'Caution', kind: 'income', amount: 50, payer: 'moi', shares: { moi: 50 } },
    { uuid: 'd', date: '2026-07-03', desc: 'Taxi', amount: 12, currency: 'USD', foreign: true, payer: 'moi', shares: { moi: 12 } },
    { uuid: 'e', date: '2026-07-04', desc: 'Musée', amount: 20, foreign: true, payer: 'moi', shares: { moi: 10, u1: 10 } },
    { uuid: 'z', date: '2026-07-04', desc: 'Effacée', amount: 90, active: false, payer: 'moi', shares: { moi: 90 } },
    { uuid: 'r', date: '2026-07-20', desc: 'Remboursement', kind: 'refund', coherent: false, amount: 33.33, payer: 'u1', shares: { moi: 33.33 } },
  ], NAMES.slice(0, 2));
  const g = group({ people: group().people.slice(0, 3), lists: { T1: { all: true, keys: [] } }, who: { 'T1:u0': 'p0', 'T1:u1': 'p1' } });
  let v = compute(g, { lists: [trip] });
  eq([v.total, v.myShare, rest(v, 'Ana'), rest(v, 'Bilal')], [13000, 4334, 2333, 0], 'Ana doit sa part moins la mienne ; le centime perdu par Tricount est pour celui qui a payé');
  eq(v.apart.map((x) => x.label), ['Caution', 'Taxi']);
  eq([v.asks.length, v.asks[0].kind], [1, 'eur']);
  v = compute({ ...g, said: { 'eur:T1:e': 'yes' } }, { lists: [trip] });
  eq([v.total, v.myShare, rest(v, 'Bilal')], [15000, 5334, 1000]);
  // des lignes choisies dans un tricount qui sert à tout
  const some = { ...g, lists: { T1: { all: false, keys: ['T1:b'] } } };
  v = compute(some, { lists: [trip] });
  eq([v.total, v.myShare, rest(v, 'Ana')], [3000, 1000, -1000], 'ici, c\'est moi qui dois');
  // une ligne choisie dans un groupe n'est plus dans le tricount entier de l'autre
  eq(compute(g, { lists: [trip] }, [{ ...some, id: 'g2' }]).total, 10000);
  // le même nom ne suffit pas quand il y en a deux ; un membre inconnu est demandé
  const twins = list('T2', 'Tout', [{ uuid: 'a', date: '2026-07-01', desc: 'Resto', amount: 60, payer: 'moi', shares: { moi: 20, u0: 20, u1: 20 } }], ['Ana', 'Ana']);
  v = compute(group({ who: {}, lists: { T2: { all: true, keys: [] } } }), { lists: [twins] });
  eq(v.asks.filter((a) => a.kind === 'who').length, 2);
  eq(v.people.filter((p) => p.guest).length, 2, 'compté à son nom en attendant');
  v = compute(group({ lists: { T2: { all: true, keys: [] } }, who: { 'T2:u0': 'p0', 'T2:u1': 'none' } }), { lists: [twins] });
  eq([v.asks.length, rest(v, 'Ana')], [0, 2000]);
  // le même prénom, une seule fois de chaque côté : proposé, jamais réuni sans réponse
  const one = list('T2', 'Tout 🌊', [{ uuid: 'a', date: '2026-07-01', desc: 'Resto', amount: 60, payer: 'moi', shares: { moi: 20, u0: 20, u1: 20 } }], ['Ana', '🐟 Bilal']);
  const vague = group({ who: {}, lists: { T2: { all: true, keys: [] } } });
  v = compute(vague, { lists: [one] });
  eq([v.asks.length, v.asks[0].kind, v.asks[0].choices[0].v, rest(v, 'Bilal'), v.people.filter((p) => p.guest).length], [2, 'who', 'p0', 0, 2]);
  const both = { ...one, members: one.members.map((m) => ({ ...m, name: m.name.replace('🐟 ', '') })) };
  v = compute(vague, { lists: [both] });
  eq([v.asks.length, v.asks[0].kind, v.asks[0].note, v.asks[0].choices[0].does, v.holds], [1, 'whos', 'Ana, Bilal', [['who', 'T2:u0', 'p0'], ['who', 'T2:u1', 'p1']], false]);
  eq(compute({ ...vague, said: { 'whos:T2': 'no' } }, { lists: [both] }).asks.map((a) => a.kind), ['who', 'who']);
  // un tricount débranché, ou « qui es-tu » pas encore dit : rien ne part
  eq(compute(g, {}).blind, true);
  eq(compute(g, { lists: [{ ...trip, me: null }] }).needMe.map((x) => [x.id, x.members.length]), [['T1', 3]]);
}

function sameCost() {
  // l'achat noté à la main est aussi dans un tricount, en deux lignes : une question, compté une fois
  const t = list('T1', 'Entre nous', [
    { uuid: 'a', date: '2026-05-10', desc: 'Acompte bateau', amount: 400, payer: 'moi', shares: even(400) },
    { uuid: 'b', date: '2026-07-20', desc: 'Solde bateau', amount: 600, payer: 'moi', shares: { moi: 200, u0: 400 } },
    { uuid: 'c', date: '2026-07-21', desc: 'Glaces', amount: 15, payer: 'moi', shares: even(15) },
  ]);
  const g = boat({ lists: { T1: { all: true, keys: [] } } });
  let v = compute(g, { lists: [t] });
  eq([v.total, v.asks[0].kind, v.holds], [101500, 'cost', true]);
  eq(v.asks[0].choices[0].does, [['link', 't:T1:a', { same: 'c1' }], ['link', 't:T1:b', { same: 'c1' }]]);
  v = compute({ ...g, links: { 't:T1:a': { same: 'c1' }, 't:T1:b': { same: 'c1' } } }, { lists: [t] });
  eq([v.total, v.asks.length, rest(v, 'Ana'), v.myShare], [101500, 0, 48000 + 300, 8000 + 20000 + 300], 'les parts du Tricount');
  v = compute({ ...g, said: { 'cost:c1:t:T1:a': 'no', 'cost:c1:t:T1:b': 'no' } }, { lists: [t] });
  eq([v.total, v.asks.length], [201500, 0]);
  // la même dépense dans deux tricounts
  const u = list('T2', 'Coloc', [{ uuid: 'x', date: '2026-07-21', desc: 'Glace', amount: 15, payer: 'moi', shares: even(15) }]);
  v = compute(group({ lists: { T1: { all: true, keys: [] }, T2: { all: true, keys: [] } } }), { lists: [t, u] });
  eq([v.total, v.asks.map((a) => a.kind)], [101500, ['cost']]);
}

function refunds() {
  const s = (id, place, amount, date, from = 'p0') => ({ id, place, from, to: 'me', amount, date });
  const n = (list, said = {}) => merge(list, said).map((m) => [m.ids.length, m.check]);
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5000, '2026-07-11'), s('t:b', 'T2', 5000, '2026-07-10')]), [[3, false]], 'deux Tricounts et la banque : une fois');
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5000, '2026-08-11')]), [[2, true]], 'un mois d\'écart : une fois, et demandé');
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5000, '2026-08-11')], { 'same:b:1|t:a': 'two' }), [[1, false], [1, false]]);
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5000, '2026-08-11')], { 'same:b:1|t:a': 'yes' }), [[2, false]]);
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('b:2', 'bank', 5000, '2026-07-11'), s('t:a', 'T1', 5000, '2026-07-10')]), [[2, true], [1, false]], 'deux virements égaux : lequel ? demandé, jamais trois');
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5000, '2026-07-10', 'p1')]).length, 2, 'deux personnes');
  eq(n([s('b:1', 'bank', 5000, '2026-07-10'), s('t:a', 'T1', 5001, '2026-07-10')]).length, 2, 'deux montants');

  // avant le paiement, à la banque et dans un autre tricount pris pour ce groupe
  const other = list('T9', 'Bazar', [
    { uuid: 'r', date: '2026-04-29', desc: 'Remboursement', kind: 'refund', amount: 200, payer: 'u0', shares: { moi: 200 } },
    { uuid: 'p', date: '2026-04-30', desc: 'Pour le bateau', amount: 200, payer: 'u1', shares: { moi: 200 } },
    { uuid: 'q', date: '2026-04-30', desc: 'Pizza', amount: 20, payer: 'u1', shares: { moi: 10, u1: 10 } },
  ]);
  const w = { lists: [other], ops: [op('v1', 'VIREMENT DE ANA DURAND', 200, '2026-04-30'), op('v2', 'VIREMENT DE CHLOE', 80, '2026-05-02'), op('v3', 'VIREMENT DE BANANA SA', 200, '2026-05-02')] };
  let v = compute(boat(), w);
  const kinds = v.asks.map((a) => [a.kind, a.choices.length]);
  eq(kinds, [['back', 2], ['back', 2], ['back', 2], ['back', 2], ['back', 5]]);
  assert(v.asks.some((a) => a.choices[0].does.some((d) => d[0] === 'hide' && d[1] === 'T9:p')), 'la « dépense » d\'un ami pour moi seul quitte « À valider »');
  assert.match(v.asks[4].note + v.asks[4].text, /BANANA.*C'est qui/, 'un bout de mot n\'est pas un prénom : le montant seul, donc « qui ? », en dernier');
  eq(rest(v, 'Ana'), 20000, 'rien de compté sans réponse');
  v = compute(boat({ links: { 'b:v1': { back: 'p0' }, 't:T9:r': { back: 'p0' }, 't:T9:p': { back: 'p1' }, 'b:v2': { back: 'p2' } } }), w);
  eq([rest(v, 'Ana'), rest(v, 'Bilal'), rest(v, 'Chloé'), rest(v, 'Dov')], [0, 0, 12000, 20000]);
  eq(v.moves.find((m) => m.from === 'p0').places, ['bank', 'T9'], 'vu à deux endroits, compté une fois');
  // plusieurs bons noms et bons montants : une seule question
  v = compute(boat(), { ops: [op('v1', 'VIREMENT DE ANA', 200, '2026-05-30'), op('v2', 'VIR INST BILAL', 200, '2026-06-02')] });
  eq([v.asks.length, v.asks[0].kind, v.asks[0].items.map((i) => i.name)], [1, 'backs', ['Ana', 'Bilal']]);
  eq(compute(boat({ said: { batch: 'no' } }), { ops: [op('v1', 'VIREMENT DE ANA', 200, '2026-05-30'), op('v2', 'VIR INST BILAL', 200, '2026-06-02')] }).asks.map((a) => a.kind), ['back', 'back']);
  // déjà noté dans le tricount du groupe, et vu sur le compte : dit, pas ajouté, pas demandé
  const t = list('T1', 'Bateau', [{ uuid: 'a', date: '2026-07-01', desc: 'Bateau', amount: 1000, payer: 'moi', shares: even(1000) }, { uuid: 'r', date: '2026-07-10', desc: 'Remb', kind: 'refund', amount: 200, payer: 'u0', shares: { moi: 200 } }]);
  v = compute(group({ lists: { T1: { all: true, keys: [] } } }), { lists: [t], ops: [op('v1', 'VIREMENT DE ANA', 200, '2026-07-11')] });
  eq([rest(v, 'Ana'), v.asks.length, v.moves[0].echo], [0, 0, 'b:v1']);
  // un virement pris par un autre groupe n'est plus proposé ici
  eq(compute(boat(), { ops: [op('v1', 'VIREMENT DE ANA', 200, '2026-05-30')] }, [group({ id: 'g2', links: { 'b:v1': { back: 'p0' } } })]).asks.length, 0);
  // trop rendu, et ce que je rends moi-même
  v = compute(boat({ notes: [{ id: 'a', kind: 'back', who: 'p0', amount: 25000, date: '2026-06-01' }, { id: 'b', kind: 'back', who: 'p0', out: true, amount: 5000, date: '2026-06-03' }] }), {});
  eq(rest(v, 'Ana'), 0);
}

function budget() {
  const ops = [op('solde', 'VIREMENT VERS PORT', -600, '2026-07-20')];
  const g = boat({ links: { 'b:solde': { pay: 'c1' } } });
  const w = (expenses, more = {}) => ({ lists: [], ops, expenses, marks: {}, ...more });
  // rien encore : une seule part, sur le paiement de la banque ; l'acompte n'en porte plus
  let b = compute(g, w([])).budget;
  eq([b.counted, b.left, b.todo.map((t) => [t.key, t.part])], [0, 20000, [['b:solde', 20000]]]);
  // le reste de la part passe sur le paiement suivant quand le premier est plus petit
  b = compute(boat({ costs: [{ id: 'c1', label: 'Bateau', total: 100000, by: 'me' }], people: group().people.slice(0, 2), links: g.links, notes: g.notes.concat(boat().notes) }), w([])).budget;
  eq([b.left, b.todo.map((t) => t.part), b.todo.reduce((n, t) => n + t.part, 0)], [50000, [50000], 50000]);
  b = compute(boat({ people: group().people.slice(0, 1), links: g.links }), w([])).budget;
  eq(b.todo.map((t) => [t.key, t.part]), [['b:solde', 60000], ['n:n1', 40000]], 'jamais plus que chaque paiement');
  // envoyée : plus rien à ajouter, et l'autre paiement propose 0
  const sent = spend('E1', 'Bateau', 600, '2026-07-20', { myShare: 200, sharedWith: 'Bateau' });
  const marks = { solde: { status: 'sent', id: 'E1' } };
  b = compute(g, w([sent], { marks })).budget;
  eq([b.counted, b.left, b.todo.length, b.alerts.length], [20000, 0, 0, 0]);
  // envoyée depuis l'autre écran, sans lien : « partagée avec Bateau » suffit
  eq(compute(boat(), { expenses: [sent] }).budget.left, 0);
  // une dépense du même montant, sans lien : demandé, et rien ne part avant
  let v = compute(g, w([spend('E2', 'Port', 600, '2026-07-21')]));
  eq([v.asks[0].kind, v.holds, v.asks[0].choices[0].does], ['spent', true, [['spent', 'E2', 'b:solde']]]);
  v = compute({ ...g, spent: { E2: 'b:solde' } }, w([spend('E2', 'Port', 600, '2026-07-21')]));
  eq([v.budget.counted, v.budget.left, v.budget.alerts[0].kind, v.budget.alerts[0].amount], [60000, 0, 'over', 40000]);
  // une dépense qui ne porte que la part, sur l'acompte et sur le solde : 80 € de trop
  v = compute({ ...g, spent: { A: 'n:n1', B: 'b:solde' } }, w([spend('A', 'Acompte', 400, '2026-05-12', { myShare: 80 }), spend('B', 'Solde', 600, '2026-07-20', { myShare: 200 })]));
  eq([v.budget.counted, v.budget.alerts.map((a) => [a.kind, a.amount])], [28000, [['over', 8000]]]);
  // double compte : la dépense à ma part, et le remboursement noté en rentrée d'argent
  const back = { ...g, notes: [...g.notes, { id: 'r', kind: 'back', who: 'p0', amount: 20000, date: '2026-07-25' }] };
  const income = spend('R', 'Virement Ana', 200, '2026-07-26', { category: 'Revenus' });
  v = compute(back, w([sent, income], { marks }));
  eq(v.budget.alerts.map((a) => [a.kind, a.amount]), [['twice', 20000]]);
  assert.match(v.budget.alerts[0].title, /Compté deux fois : 200\s€/);
  // l'autre façon juste : dépenses entières, remboursements en rentrées ; rien à dire, rien à ajouter
  v = compute({ ...back, spent: { A: 'n:n1', B: 'b:solde' } }, w([spend('A', 'Acompte', 400, '2026-05-12'), spend('B', 'Solde', 600, '2026-07-20'), income]));
  eq([v.budget.whole, v.budget.alerts, v.budget.todo, v.budget.left], [true, [], [], 0]);
  // une ligne de tricount envoyée par sa carte
  const t = list('T1', 'Bateau', [{ uuid: 'a', date: '2026-07-01', desc: 'Port', amount: 100, payer: 'moi', shares: even(100) }, { uuid: 'b', date: '2026-07-02', desc: 'Courses', amount: 50, payer: 'u0', shares: even(50) }]);
  const gt = group({ lists: { T1: { all: true, keys: [] } } });
  v = compute(gt, { lists: [t], expenses: [spend('P', 'Port', 100, '2026-07-01', { myShare: 20, note: `réf. cortex ${typedRef(idOf('T1:a'))}` })] });
  eq([v.budget.counted, v.budget.left, v.budget.todo.map((x) => [x.key, x.part, x.owed])], [2000, 1000, [['t:T1:b', 1000, 'Ana']]]);
  // « ma part compte quand je rembourse » : rien à ajouter pour ce qu'Ana a payé, et c'est dit
  v = compute(...((g, w) => [g, { ...w, later: true }])(gt, { lists: [t], expenses: [spend('P', 'Port', 100, '2026-07-01', { myShare: 20, note: `réf. cortex ${typedRef(idOf('T1:a'))}` })] }));
  eq([v.budget.counted, v.budget.left, v.budget.later, v.budget.todo], [2000, 0, 1000, []]);
  // il a rendu à Ana, et ajouté son virement : c'est sa part, plus rien n'attend ; notée aussi pour elle-même, elle est de trop
  const repaid = { ...t, entries: [...t.entries, { ...t.entries.find((e) => e.key === 'T1:b'), key: 'T1:z', kind: 'refund', desc: 'Remboursement', amount: 10, payer: 'moi', shares: { a: 10 }, date: '2026-07-20', coherent: false }] };
  const both = [spend('P', 'Port', 100, '2026-07-01', { myShare: 20, note: `réf. cortex ${typedRef(idOf('T1:a'))}` }), spend('V', 'Virement à Ana', 10, '2026-07-21')];
  const after = (expenses, tri = {}) => compute({ ...gt, links: { 'b:v': { back: 'p0' } } }, { lists: [repaid], later: true, bank: 'ok', ops: [op('v', 'VIREMENT A ANA', -10, '2026-07-21')], marks: { v: { status: 'sent', id: 'V' } }, tri, expenses }).budget;
  eq([after(both)].map((b) => [b.counted, b.left, b.later, b.alerts.map((a) => a.kind)]), [[3000, 0, 0, []]]);
  eq(after([...both, spend('X', 'Essence', 10, '2026-07-02')], { 'T1:b': { status: 'sent', remoteId: 'X' } }).alerts.map((a) => [a.kind, a.amount]), [['over', 1000]]);
  // l'acompte et le solde du tricount, l'un envoyé à la part de tout le projet : l'autre n'ajoute rien
  v = compute(gt, { lists: [t], tri: { 'T1:a': { status: 'sent', remoteId: 'P' } }, expenses: [spend('P', 'Port', 100, '2026-07-01', { myShare: 30 })] });
  eq([v.budget.left, v.budget.todo.length], [0, 0]);
  // banque verrouillée : des paiements reliés ne se voient plus, donc rien ne part
  eq(compute(g, { expenses: [], blind: true }).blind, true);
  eq(viewOf(g, compute(g, { lists: [], expenses: [], blind: true }), { lists: [] }).budget.ready, false);
}

// les remboursements déjà notés dans Mes Dépenses. En vue Perso, l'appli compte « Revenus », jamais « Remboursements reçus » ;
// en vue Compte, elle attend le montant sorti et les remboursements entrés.
function refundsNoted() {
  // à dix, un prix payé en deux fois : l'acompte noté à la main, le solde choisi sur le compte, tous disent avoir remboursé
  const names = ['Ana', 'Bilal', 'Chloé', 'Dov', 'Élise', 'Farid', 'Gaël', 'Hana', 'Ivan'];
  const people = [{ id: 'me', name: 'Moi', parts: 1, uuids: ['moi'] }, ...names.map((name, i) => ({ id: 'p' + i, name, parts: 1, uuids: ['u' + i] }))];
  const at = Date.parse('2026-08-01T10:00:00');
  const g = boat({ people, costs: [{ id: 'c1', label: 'Le bateau', total: 200000, by: 'me' }], notes: [{ id: 'n1', kind: 'pay', cost: 'c1', amount: 80000, date: '2026-05-12' }],
    links: { 'b:solde': { pay: 'c1' } }, settled: at, ok: Object.fromEntries(names.map((_, i) => ['p' + i, { upTo: 20000, up: true, at }])) });
  const solde = op('solde', 'VIREMENT VERS PORT', -1200, '2026-07-20');
  const rows = (category) => ['Ana', 'Bilal', 'Dov'].map((n, i) => spend('R' + i, 'Virement ' + n, 200, '2026-07-2' + (2 + i), { category }));
  const marks = { solde: { status: 'sent', id: 'E' } };
  const see = (expenses, more = {}) => compute({ ...g, ...more }, { lists: [], ops: [solde], expenses, marks });
  const said = (v) => [v.budget.counted, v.budget.left, v.budget.whole, v.budget.alerts.map((a) => [a.kind, a.amount])];
  const mine = spend('E', 'Le bateau', 1200, '2026-07-20', { myShare: 200, sharedWith: 'Bateau' });
  for (const cat of ['Remboursements reçus', 'Revenus']) {
    // rien de noté pour l'achat : la part reste à ajouter, et la carte de la banque la propose
    const v = see(rows(cat));
    eq([said(v), v.budget.todo.map((t) => [t.key, t.part])], [[0, 20000, false, []], [['b:solde', 20000]]], 'rien de noté, ' + cat);
    const h = hintOf(solde, [g], { lists: [], ops: [solde], expenses: rows(cat), marks });
    eq([h.part, h.already], [200, 0]);
    assert.match(h.why, /Ta part est 200\s€/);
  }
  // le paiement entier et « ma part », les remboursements dans leur catégorie : tout est juste
  eq(said(see([mine, ...rows('Remboursements reçus')])), [20000, 0, false, []]);
  // les mêmes en « Revenus » : comptés deux fois ; on dit où les ranger
  let v = see([mine, ...rows('Revenus')]);
  eq(said(v), [20000, 0, false, [['twice', 60000]]]);
  assert.match(v.budget.alerts[0].text, /« Revenus »[\s\S]*« Remboursements reçus »/);
  // un seul des trois mal rangé : lui seul est montré
  v = see([mine, ...rows('Remboursements reçus').slice(1), rows('Revenus')[0]]);
  eq([said(v)[3], v.budget.alerts[0].items.map((i) => i.id)], [[['twice', 20000]], ['R0']]);
  // le prix entier, sans « ma part » : juste avec des « Revenus » ; sinon la vue Perso compte tout le prix
  const full = [spend('A', 'Acompte', 800, '2026-05-12'), spend('E', 'Solde', 1200, '2026-07-20')];
  const both = { spent: { A: 'n:n1' } };
  eq(said(see([...full, ...rows('Revenus')], both)), [200000, 0, true, []]);
  eq(said(see([...full, ...rows('Remboursements reçus')], both)), [200000, 0, false, [['over', 180000]]]);
  // un seul des deux paiements noté en entier : ce n'est pas le prix entier
  eq(said(see([full[1], ...rows('Revenus')]))[2], false);
  // noté au seul montant de sa part : le compte n'a pas vu sortir ce que les autres rendent
  v = see([spend('E', 'Le bateau', 200, '2026-07-20'), ...rows('Remboursements reçus')]);
  eq(said(v), [20000, 0, false, [['twice', 60000]]]);
  assert.match(v.budget.alerts[0].text, /qu'au montant de ta part/);
  // la rentrée elle-même, sur la carte de la banque
  const back = (expenses, more) => hintOf(op('r', 'VIREMENT DE ANA', 200, '2026-07-25'), [{ ...g, settled: null, ok: {}, ...more }], { lists: [], ops: [solde], expenses, marks });
  let h = back([mine]);
  eq([h.refund, /« Remboursements reçus »/.test(h.why), h.why.length <= 200], [{ name: 'Ana', skip: true }, true, true]);
  h = back([...full, ...rows('Revenus').slice(1)], { ...both, ok: { p1: g.ok.p1, p3: g.ok.p3 } });
  eq([h.refund.skip, /« Revenus »/.test(h.why)], [false, true]);
}

function hints() {
  const w = { lists: [], ops: null, expenses: [] };
  const solde = op('s', 'VIR LOUEUR DU LAC', -600, '2026-07-20');
  let h = hintOf(solde, [boat()], w);
  eq([h.id, h.people, h.total, h.myShare, h.already, h.part], ['g1', 5, 1000, 200, 0, 200]);
  assert.match(h.why, /1\s000\s€ en tout\. Ta part est 200\s€\./);
  h = hintOf(solde, [boat()], { ...w, expenses: [spend('E1', 'Acompte', 400, '2026-05-12', { myShare: 200, sharedWith: 'Bateau' })] });
  eq([h.part, h.already], [0, 200], 'la part déjà comptée sur l\'acompte');
  h = hintOf(solde, [boat()], { ...w, expenses: [spend('E1', 'Acompte', 400, '2026-05-12', { myShare: 80, sharedWith: 'Bateau' })] });
  eq([h.part, h.already], [120, 80]);
  // un autre achat, payé par une amie : ma part du groupe est plus grande, pas celle de cette opération
  h = hintOf(solde, [boat({ costs: [...boat().costs, { id: 'c2', label: 'Courses', total: 50000, by: 'p0' }] })], w);
  eq([h.myShare, h.already, h.part], [300, 0, 200]);
  // payée en entier pour une amie : dit quand il a mis ce paiement dans le groupe, jamais pour une ressemblance ni avec une part à lui
  const forAna = { lists: [list('T1', 'Voyage', [{ uuid: 'a', desc: 'Location', amount: 600, date: '2026-07-20', payer: 'moi', shares: { u0: 600 } }])], ops: [solde], expenses: [] };
  const trip = (o) => group({ lists: { T1: { all: true } }, who: WHO, ...o });
  const put = { links: { 'b:s': { pay: 't:T1:a' } } };
  eq(hintOf(solde, [trip(put)], forAna).others, { to: 'Ana', list: '', line: 'Location' });
  h = hintOf(solde, [trip()], forAna);
  eq([h.id, h.others], ['g1', undefined], 'seulement probable');
  forAna.lists[0].entries[0].shares = { moi: 300, u0: 300 };
  eq(hintOf(solde, [trip(put)], forAna).others, undefined);
  eq(hintOf(solde, [boat({ settled: 1 })], w), null, 'un groupe réglé ne propose plus rien');
  eq(hintOf(op('x', 'ACHAT CB BOULANGERIE', -12, '2026-07-20'), [boat()], w), null);
  eq(hintOf(solde, [boat(), boat({ id: 'g2', name: 'Voile' })], w), null, 'deux groupes possibles : aucun');
  eq(hintOf(solde, [boat({ said: { 'op:s': 'no' } })], w), null, '« Non » vaut aussi pour la carte');
  h = hintOf(op('r', 'VIREMENT DE ANA', 200, '2026-07-21'), [boat()], w);
  eq([h.part, h.refund], [0, { name: 'Ana', skip: true }]);
}

function word() {
  const ok = (upTo, up = true) => ({ upTo, up, at: Date.parse('2026-08-01T10:00:00') });
  const ops = [op('v1', 'VIREMENT DE ANA', 200, '2026-06-01'), op('v2', 'VIREMENT DE BILAL', 80, '2026-06-02')];
  // « M'a remboursé » : réglé sans preuve, plus rien de cherché pour elle
  let v = compute(boat({ ok: { p0: ok(20000) } }), { ops });
  eq([rest(v, 'Ana'), v.people.find((p) => p.name === 'Ana').word, v.asks.map((a) => a.kind)], [0, 20000, ['back']]);
  // la preuve arrive après : jamais compté en plus ; en partie : le reste est toujours dit
  const back = (amount) => ({ id: 'r', kind: 'back', who: 'p0', amount, date: '2026-07-25' });
  for (const n of [20000, 5000]) { v = compute(boat({ ok: { p0: ok(20000) }, notes: [...boat().notes, back(n)] }), {}); eq([rest(v, 'Ana'), v.people.find((p) => p.name === 'Ana').word], [0, 20000 - n]); }
  // une nouvelle dépense s'ajoute : elle seule reste due ; un prix qui baisse ne fait pas « trop rendu »
  const more = (total) => boat({ ok: { p0: ok(20000) }, costs: [{ ...boat().costs[0], total }] });
  eq([rest(compute(more(150000), {}), 'Ana'), rest(compute(more(80000), {}), 'Ana')], [10000, 0]);
  // ce que je dois, réglé par moi
  const owe = (o) => compute(group({ costs: [{ id: 'c2', label: 'Courses', total: 5000, by: 'p0' }], ...o }), {});
  eq([rest(owe({}), 'Ana'), rest(owe({ ok: { p0: ok(-1000, false) } }), 'Ana')], [-1000, 0]);
  // tout le monde : plus une question, même si la banque ou un tricount a de quoi demander
  const all = boat({ settled: 1, ok: Object.fromEntries(['p0', 'p1', 'p2', 'p3'].map((p) => [p, ok(20000)])), links: { 'b:parti': { back: 'p0' } } });
  v = compute(all, { ops });
  eq([v.crowd.map((p) => p.rest), v.asks, v.lost, v.blind, v.myShare], [[0, 0, 0, 0], [], [], false, 20000]);
  // sans preuve, mais notée en rentrée d'argent en plus de ma part : toujours dit
  const sent = [spend('E', 'Bateau', 400, '2026-05-12', { myShare: 200, sharedWith: 'Bateau' }), spend('R', 'Virement Ana', 200, '2026-07-26', { category: 'Revenus' })];
  eq(compute(all, { expenses: sent }).budget.alerts.map((a) => [a.kind, a.amount]), [['twice', 20000]]);
}

// un virement entre ses comptes (« Virements internes »), du montant et du jour de l'achat : ni l'achat, ni un remboursement
function insideNoted() {
  const solde = op('solde', 'VIREMENT VERS PORT', -1200, '2026-07-20');
  const g = boat({ costs: [{ id: 'c1', label: 'Le bateau', total: 120000, by: 'me' }], notes: [], links: { 'b:solde': { pay: 'c1' } } });
  const part = compute(g, { lists: [], ops: [solde], expenses: [], marks: {} }).budget.left;
  assert(part > 0);
  const inside = (id, desc, amount, date, o = {}) => spend(id, desc, amount, date, { category: 'Virements internes', ...o });
  const see = (expenses, more = {}, marks = {}) => compute({ ...g, ...more }, { lists: [], ops: [solde], expenses, marks });
  const own = inside('V', 'Virement de mon livret', 1200, '2026-07-20');
  const open = (v, why) => eq([v.holds, v.asks.filter((q) => q.kind === 'spent'), v.budget.counted, v.budget.left, v.budget.todo.map((t) => [t.key, t.part]), v.budget.alerts], [false, [], 0, part, [['b:solde', part]], []], why);
  open(see([own]), 'jamais proposé');
  open(see([own], { spent: { V: 'b:solde' } }), '« Oui » répondu par erreur avant : sans effet');
  open(see([inside('V', 'Virement', 1200, '2026-07-20', { sharedWith: g.name })]), 'pas compté par son « partagée avec »');
  // la vraie dépense, à côté, est toujours demandée
  eq(see([own, spend('E', 'Bateau', 1200, '2026-07-21')]).asks.filter((q) => q.kind === 'spent').map((q) => q.id), ['spent:E:b:solde']);
  // le paiement rangé lui-même en virement interne : pas une dépense comptée, et pas à ajouter une seconde fois
  const v = see([own], {}, { solde: { status: 'sent', id: 'V' } });
  eq([v.budget.counted, v.budget.todo], [0, []]);
  // du montant d'un remboursement, au nom de la personne : pas un remboursement noté
  const name = g.people.find((p) => p.id !== 'me').name;
  const back = op('r', 'VIREMENT DE ' + name.toUpperCase(), 200, '2026-07-25');
  const paid = { ...g, links: { ...g.links, 'b:r': { back: g.people.find((p) => p.id !== 'me').id } } };
  const mine = spend('E', 'Bateau', 1200, '2026-07-20', { myShare: part / 100 });
  const b = compute(paid, { lists: [], ops: [solde, back], expenses: [mine, inside('W', 'Virement ' + name, 200, '2026-07-25')], marks: { solde: { status: 'sent', id: 'E' }, r: { status: 'sent', id: 'W' } } }).budget;
  eq([b.counted, b.left, b.alerts], [part, 0, []]);
  // avant la plus vieille opération lue, il ne prouve pas une ligne de Tricount
  const lists = [{ id: 'T1', title: 'Port', me: 'moi', members: [{ uuid: 'moi', name: 'Moi' }, { uuid: 'ana', name: 'Ana' }], entries: [{ key: 'T1:z', kind: 'refund', active: true, coherent: true, currency: 'EUR', payer: 'moi', amount: 45, date: '2026-05-02', desc: 'Remboursement', shares: { ana: 45 } }] }];
  const t = tie({ lists, ops: [solde], expenses: [inside('X', 'Virement Ana', 45, '2026-05-02')] });
  eq([t.links.length, t.asks.length], [0, 0]);
}

function transfers() {
  const T = (entries, names = NAMES) => list('T1', 'Coloc', entries, names);
  const got = (uuid, date, amount, u = 'u0') => ({ uuid, date, desc: 'Remb', kind: 'refund', coherent: false, amount, payer: u, shares: { moi: amount } });
  const gave = (uuid, date, amount, u = 'u0') => ({ uuid, date, desc: 'Remb', kind: 'refund', coherent: false, amount, payer: 'moi', shares: { [u]: amount } });
  const buy = (uuid, date, amount, desc = 'Courses') => ({ uuid, date, desc, amount, payer: 'moi', shares: even(amount) });
  const run = (entries, ops, more = {}) => tie({ lists: [T(entries)], ops, ...more });
  const seen = (r) => r.links.map((t) => [t.money.id, t.lines.map((l) => l.key).join('+'), t.by]);
  const kinds = (r) => r.asks.map((a) => [a.kind, a.choices.map((c) => c.v)]);

  // exact et sans rival : relié, avec sa raison ; le prénom manque parfois
  let r = run([got('a', '2026-05-10', 20.01)], [op('v', 'VIR INST RECU 0042', 20, '2026-05-16')]);
  eq([seen(r), r.asks, r.links[0].why], [[['b:v', 't:T1:a', 'auto']], [], 'Même montant, 6 jours après, un seul possible']);
  eq(seen(run([gave('a', '2026-05-10', 20)], [op('v', 'VIREMENT VERS ANA', -20, '2026-05-08')])), [['b:v', 't:T1:a', 'auto']]);
  for (const [date, amount, label] of [['2026-05-05', 20, 'VIREMENT DE ANA'], ['2026-06-01', 20, 'VIREMENT DE ANA'], ['2026-05-10', -20, 'VIREMENT VERS ANA'], ['2026-05-10', 20.03, 'VIREMENT DE ANA'], ['2026-05-10', 20, 'VIREMENT DE BILAL'], ['2026-05-10', 20, 'REMBOURSEMENT MAGASIN']]) {
    r = run([got('a', '2026-05-10', 20)], [op('v', label, amount, date)]);
    eq([r.links, r.asks], [[], []], `${date} ${amount} ${label}`);
  }
  // deux virements ou deux lignes possibles : le prénom départage, sinon une question
  const two = [op('v', 'VIREMENT RECU', 20, '2026-05-11'), op('x', 'VIREMENT RECU', 20, '2026-05-14')];
  r = run([got('a', '2026-05-10', 20)], two);
  eq([seen(r), kinds(r)], [[], [['line', ['b:v', 'b:x', 'no']]]]);
  eq(seen(run([got('a', '2026-05-10', 20)], [two[0], op('x', 'VIREMENT DE ANA', 20, '2026-05-14')])), [['b:x', 't:T1:a', 'auto']]);
  r = run([got('a', '2026-05-10', 20), got('b', '2026-05-11', 20, 'u1')], [op('v', 'VIREMENT DE BILAL', 20, '2026-05-12')]);
  eq([seen(r), r.asks], [[['b:v', 't:T1:b', 'auto']], []], 'jamais à Ana');
  // réponses : oui, non, et « ce n'est pas ça »
  eq(seen(run([got('a', '2026-05-10', 20)], two, { said: { yes: { 'b:x': ['t:T1:a'] }, no: {} } })), [['b:x', 't:T1:a', 'you']]);
  eq(seen(run([got('a', '2026-05-10', 20)], two, { said: { yes: {}, no: { 'b:v|t:T1:a': 1 } } })), [['b:x', 't:T1:a', 'auto']]);
  r = run([got('a', '2026-05-10', 20)], two, { said: { yes: { 'b:parti': ['t:T1:a'] }, no: {} } });
  eq([r.links, r.asks], [[], []], 'une réponse dont le virement est sorti de la liste vaut toujours');
  // arrondi au-dessus : demandé, jamais relié seul
  for (const [amount, date, n] of [[18, '2026-05-12', 1], [17.5, '2026-05-10', 1], [18, '2026-05-15', 0], [17.6, '2026-05-10', 0], [19, '2026-05-10', 0], [17, '2026-05-10', 0]]) {
    r = run([gave('a', '2026-05-10', 17.32)], [op('v', 'VIREMENT VERS ANA', -amount, date)]);
    eq([r.links.length, r.asks.length], [0, n], `${amount} ${date}`);
  }
  // groupé : une somme de plusieurs lignes, même éloignées
  const many = [gave('a', '2026-02-10', 12.4), gave('b', '2026-04-02', 30), gave('c', '2026-05-09', 7.6), gave('d', '2026-05-09', 50, 'u1')];
  r = run(many, [op('v', 'VIREMENT VERS ANA', -50, '2026-05-20')]);
  eq([seen(r), r.asks.map((a) => [a.kind, a.lines.map((l) => l.key)])], [[], [['bundle', ['t:T1:c', 't:T1:b', 't:T1:a']]]]);
  eq(r.asks[0].choices[0].does, [['yes', 'b:v', ['t:T1:c', 't:T1:b', 't:T1:a']]]);
  eq(run(many, [op('v', 'VIREMENT VERS ANA', -50, '2026-05-20')], { said: { yes: {}, no: { 'b:v|t:T1:c+t:T1:b+t:T1:a': 1 } } }).asks, []);
  // un achat payé par moi ; sans débit : rien n'est dit
  r = run([buy('a', '2026-05-10', 45), buy('b', '2026-05-12', 80)], [op('v', 'ACHAT CB MARCHE', -45, '2026-05-20')]);
  eq([seen(r), r.asks], [[['b:v', 't:T1:a', 'auto']], []]);
  eq(seen(run([buy('a', '2026-05-10', 45, 'Port du lac')], [op('v', 'ACHAT CB X', -45, '2026-05-10'), op('w', 'ACHAT CB PORT SUD', -45, '2026-05-12')])), [['b:w', 't:T1:a', 'auto']]);
  eq(run([buy('a', '2026-05-10', 45)], [op('v', 'ACHAT CB MARCHE', -45, '2026-05-21')]).links, []);
  eq(run([buy('a', '2026-05-10', 45)], [op('v', 'ACHAT CB MARCHE', -45, '2026-05-10')], { busy: new Set(['b:v']) }).links, []);
  // plus vieux que la banque : Mes Dépenses ; le même argent aux deux endroits, une fois ; jamais ce que Cortex a noté depuis la carte
  const bank = [op('v', 'VIREMENT DE ANA', 20, '2026-05-12')];
  const e = [spend('E1', 'Virement Ana', 20, '2026-05-09', { category: 'Revenus' }), spend('E2', 'Marché', 45, '2026-03-03'), spend('E3', 'Lac', 60, '2026-03-05', { note: `réf. cortex ${typedRef(idOf('T1:c'))}` })];
  r = run([got('a', '2026-05-10', 20), buy('b', '2026-03-02', 45), buy('c', '2026-03-05', 60)], bank, { expenses: e });
  eq([seen(r), r.asks], [[['b:v', 't:T1:a', 'auto'], ['e:E2', 't:T1:b', 'auto']], []]);
  eq(run([got('a', '2026-05-10', 20)], null, { expenses: e, blind: true }), { blind: true, links: [], asks: [] });
  // dans un groupe : dit sur la ligne, et l'opération n'est plus demandée
  const lists = [T([buy('p', '2026-05-01', 100), got('a', '2026-05-10', 20)])];
  const ops = [op('v', 'VIR INST RECU', 20, '2026-05-12')];
  const v = compute(group({ lists: { T1: { all: true, keys: [] } } }), { lists, ops, ties: tie({ lists, ops }) });
  eq([rest(v, 'Ana'), v.moves[0].echo, v.asks], [0, 'b:v', []]);
  // vite, même avec beaucoup de lignes
  const t0 = Date.now();
  run(Array.from({ length: 400 }, (_, i) => gave('g' + i, `2026-0${1 + (i % 9)}-1${i % 9}`, 5 + (i % 37), 'u' + (i % 4))), Array.from({ length: 1500 }, (_, i) => op('o' + i, `VIREMENT VERS ${NAMES[i % 4]}`, -(20 + (i % 61)), `2026-0${1 + (i % 9)}-2${i % 9}`)));
  assert(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
}

function ideas() {
  const now = Date.parse('2026-08-01T10:00:00');
  const trip = list('T1', 'Vacances au lac', [{ uuid: 'a', date: '2026-07-01', desc: 'Port', amount: 100, payer: 'moi', shares: even(100) }]);
  const all = list('T2', 'Entre nous', [{ uuid: 'a', date: '2025-01-01', desc: 'Resto', amount: 30, payer: 'moi', shares: even(30) }, { uuid: 'b', date: '2026-07-11', desc: 'Planche', amount: 240, payer: 'moi', shares: even(240) }]);
  eq(ideasOf([], { lists: [trip, all] }, {}, now).map((i) => [i.id, i.title, i.names.length]), [['e:T2:b', 'Planche', 4], ['l:T1', 'Vacances au lac', 4]]);
  eq(ideasOf([], { lists: [trip, all] }, { 'l:T1': 1, 'e:T2:b': 1 }, now), []);
  eq(ideasOf([group({ lists: { T1: { all: true, keys: [] } } })], { lists: [trip] }, {}, now), []);
  eq(ideasOf([], { lists: [{ ...trip, me: null }] }, {}, now), []);
}

// ---------- la classe : choix gardés, gestes, annuler, envoi ----------
async function kept() {
  const mk = new MasterKey({ dir: path.join(scratch, 'groupes-mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const app = await fakeApp();
  const dir = path.join(scratch, 'groupes');
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank([op('solde', 'VIREMENT VERS PORT LIBELLE-SECRET', -600, '2026-12-10'), op('ana', 'VIREMENT DE ANA', 200, '2026-12-11')]);
  const trip = list('T1', 'Vacances au lac', [{ uuid: 'a', date: '2026-12-01', desc: 'Port', amount: 100, payer: 'moi', shares: even(100) }, { uuid: 'b', date: '2026-12-02', desc: 'Pour moi', amount: 200, payer: 'u1', shares: { moi: 200 } }]);
  const lists = [trip];
  const tricount = { status: () => ({ lists: lists.map(({ entries, ...l }) => ({ ...l, count: entries.length })) }), entries: (id) => lists.find((l) => l.id === id).entries, refreshDue: async () => {} };
  const now = () => Date.parse('2026-12-23T10:00:00');
  const open = () => {
    const spending = new Spending({ items: new Map() }, { dir, client, now });
    const tricountCards = new TricountCards({ dir, tricount, spending, client, now });
    const bankBox = new BankBox({ dir, bank, spending, client, now });
    return new Groups({ dir, tricount, tricountCards, spending, client, bank, bankBox, now });
  };
  const G = open();
  await assert.rejects(G.create({ name: '  ' }), /nom/);
  await assert.rejects(G.create({ name: 'X', people: ['Ana', 'ana'] }), /deux/);
  let v = await G.create({ name: 'Bateau <b>', people: NAMES, total: '1000', label: 'Location' });
  const id = v.id;
  eq([v.count, v.total, v.myShare, v.owed, v.asks[0].kind], [5, 100000, 20000, 80000, 'backs']);
  v = await G.answer(id, v.asks[0].id, 'one');
  eq(v.asks[0].kind, 'back');
  assert(!JSON.stringify(v).includes('"does"'), 'les effets d\'une réponse ne sortent pas');
  await assert.rejects(G.note(id, { kind: 'pay', cost: v.costs[0].id, amount: 'abc', date: '2026-10' }), /Montant/);
  await assert.rejects(G.note(id, { kind: 'pay', cost: v.costs[0].id, amount: '4', date: '2026-13' }), /Date/);
  v = await G.note(id, { kind: 'pay', cost: v.costs[0].id, amount: '400', date: '2026-10' });
  eq([v.unpaid, v.pays.map((p) => p.label)], [60000, ['Acompte, Location', 'Reste, Location']]);
  const q = v.asks.find((a) => a.kind === 'pay');
  await assert.rejects(G.answer(id, 'pay:rien', 'yes'), (e) => e.status === 409);
  await assert.rejects(G.send(id, { key: 'n:x', part: 1 }), (e) => e.status === 409);
  v = await G.answer(id, q.id, 'yes');
  eq([v.unpaid, v.pays[1].label, v.pays[1].from, v.undo], [0, 'Solde, Location', 'bank', true]);
  v = await G.undo(id);
  eq([v.unpaid, v.undo], [60000, false]);
  await assert.rejects(G.undo(id), (e) => e.status === 409);
  v = await G.answer(id, q.id, 'yes');
  v = await G.answer(id, v.asks.find((a) => a.kind === 'back').id, 'yes');
  eq([v.settled, v.owing, v.owed], [1, 4, 60000]);

  // sur le disque : chiffré, ni libellé de banque en mémoire du groupe
  const raw = fs.readFileSync(G.file, 'utf8');
  assert(!/Bateau|Location/.test(raw), 'chiffré en entier'); // pas « Ana » : trois lettres sortent par hasard d'un texte chiffré
  assert.throws(() => JSON.parse(raw), 'chiffré en entier');
  assert(!/LIBELLE-SECRET|VIREMENT/.test(await secrets.unprotect(raw)), 'aucun libellé de la banque');
  eq((await open().one(id)).owed, 60000, 'relu tel quel');

  // l'envoi : ma part une seule fois, même en double clic, même depuis deux écrans
  const todo = v.budget.todo;
  eq([todo.length, todo[0].key, todo[0].part, v.budget.ready], [1, 'b:solde', 20000, true]);
  const f = { key: 'b:solde', part: 20000, category: 'Loisirs' };
  await assert.rejects(G.send(id, { ...f, part: 60000 }), (e) => e.status === 409, 'jamais un autre montant');
  const [a, b] = await Promise.allSettled([G.send(id, f), G.send(id, f)]);
  eq([a.status, b.status, app.db.expenses.length], ['fulfilled', 'rejected', 1]);
  eq([app.db.expenses[0].amount, app.db.expenses[0].myShare, app.db.expenses[0].sharedWith, app.db.expenses[0].date], [600, 200, 'Bateau <b>', '2026-12-10']);
  v = a.value.group;
  eq([v.budget.counted, v.budget.left, v.budget.todo.length, v.budget.alerts], [20000, 0, 0, []]);
  const h = await G.hintFor({ ref: 'ana', label: 'VIREMENT DE ANA', amount: 200, bookedOn: '2026-12-11', paidOn: null });
  eq([h.part, h.refund.name, h.already], [0, 'Ana', 200]);

  // banque verrouillée : rien n'est perdu, rien ne part
  bank.fail = 'verrouillée';
  v = await G.one(id);
  eq([v.blind, v.budget.ready], [true, false]);
  await assert.rejects(G.send(id, f), (e) => e.status === 409);
  eq(await G.hintFor({ ref: 'q', label: 'X', amount: -600, bookedOn: '2026-12-11', paidOn: null }), null);
  bank.fail = null;

  // une « dépense » d'un ami qui est un remboursement : sa carte quitte « À valider », et revient si on annule
  let ask = (await G.one(id)).asks.find((x) => x.kind === 'back');
  assert.match(ask.why, /À valider/);
  await G.answer(id, ask.id, 'yes');
  eq(G.tricountCards.marks['T1:b'].status, 'ignored');
  await G.undo(id);
  assert.notStrictEqual(G.tricountCards.marks['T1:b']?.status, 'ignored');
  await G.answer(id, ask.id, 'yes');
  v = await G.drop(id, 't:T1:b');
  assert.notStrictEqual(G.tricountCards.marks['T1:b']?.status, 'ignored');
  eq(v.asks.filter((x) => x.id === ask.id), [], 'retiré par moi : plus demandé');

  // un groupe tout prêt, d'un clic ; un tricount entier n'est que dans un groupe
  const idea = (await G.list()).ideas[0];
  eq([idea.id, idea.title], ['l:T1', 'Vacances au lac']);
  const w = await G.create({ idea: idea.id });
  eq([w.name, w.count, w.total, w.asks.filter((x) => x.kind === 'who')], ['Vacances au lac', 5, 30000, []]);
  eq((await G.list()).ideas, []);
  await assert.rejects(G.pick(id, 'T1', { all: true }), (e) => e.status === 409);
  v = await G.pick(id, 'T1', { keys: ['T1:a', 'T1:faux'] });
  eq([v.total, (await G.one(w.id)).total], [110000, 20000], 'une ligne choisie passe avant le Tricount entier');
  eq((await G.lines(w.id, 'T1')).lines.map((l) => [l.key, l.taken]), [['T1:b', false], ['T1:a', true]]);
  // personnes : pas de retrait silencieux d'un remboursement
  await assert.rejects(G.save(id, { people: ['Bilal'] }), /déjà un remboursement/);
  v = await G.answer(id, 'whos:T1', 'yes'); // les mêmes prénoms, dits d'un clic
  eq(v.people.filter((p) => p.guest), []);
  v = await G.save(id, { name: 'Voilier', people: [{ id: 'me', parts: 1 }, ...v.people.map((p) => ({ id: p.id, name: p.name, parts: p.name === 'Dov' ? 2 : 1 }))] });
  eq([v.name, v.people.find((p) => p.name === 'Dov').due], ['Voilier', 33333 + 2000]);
  // un achat noté, payé par une amie : ma part, sans débit bancaire, reconnue après l'envoi
  let o = await G.create({ name: 'Tente', people: ['Ana'] });
  o = await G.note(o.id, { kind: 'pay', label: 'Tente', by: o.people[0].id, amount: '90', date: '2026-12-15' });
  eq([o.owe, o.budget.todo.map((t) => [t.part, t.owed])], [4500, [[4500, 'Ana']]]);
  const before = app.db.expenses.length;
  const sent = await G.send(o.id, { key: o.budget.todo[0].key, part: 4500, category: 'Loisirs' });
  eq([app.db.expenses.length - before, app.db.expenses[before].amount, sent.group.budget.counted, sent.group.budget.todo], [1, 45, 4500, []]);
  assert.match(app.db.expenses[before].note, /sans débit bancaire/);
  // un paiement noté à la main, dont seul le mois est connu : le jour est demandé
  o = await G.create({ name: 'Kayak', people: ['Ana'] });
  o = await G.note(o.id, { kind: 'pay', label: 'Kayak', amount: '70', date: '2026-10' });
  await assert.rejects(G.send(o.id, { key: o.budget.todo[0].key, part: 3500, category: 'Loisirs' }), /jour/);
  eq((await G.send(o.id, { key: o.budget.todo[0].key, part: 3500, category: 'Loisirs', date: '2026-10-04' })).group.budget.counted, 3500);
  // l'opération ajoutée depuis sa carte, avec l'indice : reliée au groupe sans rien redemander
  o = await G.create({ name: 'Radeau', people: ['Ana'], total: '300' });
  const raft = op('raft', 'ACHAT CB RADEAU SERVICE', -300, '2026-12-20');
  bank.list.push(raft);
  eq([(await G.hintFor(raft)).id, (await G.hintFor(raft)).part], [o.id, 150]);
  eq((await G.hintFor({ ref: 'raft', name: 'Radeau', memo: '', label: raft.label, amount: 300, income: false, date: '2026-12-20' })).part, 150, 'la forme de lib/bank-box.js');
  eq([await G.accept(o.id, raft), await G.accept('inconnu', raft)], [true, false]);
  o = await G.one(o.id);
  eq([o.unpaid, o.pays[0].from, o.asks.filter((x) => x.kind === 'pay')], [0, 'bank', []]);

  // un gros achat qui n'est dans aucun Tricount : choisi sur le compte, le Tricount en complément
  bank.list.push(op('gite1', 'ACHAT CB GITE LIBELLE-SECRET', -500, '2026-11-02'), op('gite2', 'ACHAT CB GITE LIBELLE-SECRET', -700, '2026-12-05'));
  eq((await G.debits({ q: 'gite' })).rows.map((x) => [x.ref, x.amount]), [['gite2', 70000], ['gite1', 50000]]);
  eq((await G.debits({ q: '700' })).rows.map((x) => x.ref), ['gite2']);
  lists.push(list('T7', '🏔️ Au long cours', [{ uuid: 'c', date: '2026-12-06', desc: 'Courses', amount: 60, payer: 'u0', shares: { moi: 20, u0: 20, u1: 20 } }], ['Ana', 'Zed']));
  await assert.rejects(G.create({ name: 'Gîte', people: ['Ana'], total: '100', ops: ['gite1'] }), /plus que le prix/);
  o = await G.create({ name: 'Gîte', people: ['Ana', 'Chloé'], ops: ['gite1'], lists: { T7: 'all' } });
  eq([o.paid, o.total, o.count, o.asks.map((a) => a.kind)], [50000, 56000, 5, ['who']], 'Ana du Tricount : demandé');
  o = await G.answer(o.id, o.asks[0].id, o.people.find((p) => p.name === 'Ana' && !p.guest).id);
  eq([o.count, o.people.find((p) => p.name === 'Ana').rest], [4, 12500 - 2000]);
  await assert.rejects(G.link(o.id, { ref: 'gite1' }), (e) => e.status === 409);
  o = await G.link(o.id, { ref: 'gite2', cost: o.costs[0].id });
  eq([o.paid, o.total, o.myShare, o.pays.length], [120000, 126000, 32000, 2]);
  assert(!/LIBELLE-SECRET/i.test(await secrets.unprotect(fs.readFileSync(G.file, 'utf8'))), 'toujours aucun libellé');
  // une personne prise dans un Tricount par son nom affiché : pas de question
  const known = await G.create({ name: 'Cadeau', people: [{ name: 'Ana', who: 'T7:u0' }], total: '40', lists: { T7: 'some' } });
  eq((await G.pick(known.id, 'T7', { keys: ['T7:c'] })).asks.filter((a) => /^who/.test(a.kind)), []);
  await G.remove(known.id);
  // « M'a remboursé », puis tout le monde ; chaque geste s'annule, « Rouvrir » le défait
  const ana = o.people.find((p) => p.name === 'Ana').id;
  o = await G.settle(o.id, { who: ana });
  eq([o.people.find((p) => p.id === ana).rest, o.people.find((p) => p.id === ana).wordAt, o.closed], [0, '2026-12-23', null]);
  await assert.rejects(G.settle(o.id, { who: ana }), (e) => e.status === 409);
  const owed = o.owed;
  o = await G.settle(o.id, { who: 'all' });
  eq([o.owed, o.closed, o.asks, o.myShare, o.undo], [0, '2026-12-23', [], 32000, true]);
  eq((await G.list()).groups.filter((x) => x.id === o.id).map((x) => [x.done, x.closed, x.asks, x.owed]), [[true, true, 0, 0]]);
  eq((await G.undo(o.id)).owed, owed);
  await G.settle(o.id, { who: 'all' });
  o = await G.settle(o.id, { who: 'all', on: false });
  eq([o.closed, o.owed, o.people.find((p) => p.id === ana).rest], [null, owed, 0], 'rouvert : ce qui a été dit une par une reste');
  o = await G.settle(o.id, { who: ana, on: false });
  assert(o.people.find((p) => p.id === ana).rest > 0);
  o = await G.save(o.id, { archived: true });
  eq([o.archived, (await G.list()).groups.find((x) => x.id === o.id).done], [true, true]);

  // « Virements » : relié, écarté, annulé ; rien que des références sur le disque
  lists.push(list('T8', 'Vélo', [{ uuid: 'r', date: '2026-12-18', desc: 'Remb', kind: 'refund', coherent: false, amount: 33.5, payer: 'u0', shares: { moi: 33.5 } }]));
  bank.list.push(op('velo', 'VIREMENT LIBELLE-SECRET', 33.5, '2026-12-19'));
  const mine = (t) => t.links.filter((x) => x.money.id === 'b:velo').length;
  let t = await G.ties();
  eq([mine(t), t.undo], [1, false]);
  assert(!JSON.stringify(t).includes('"does"'));
  t = await G.tied({ not: 'b:velo' });
  eq([mine(t), t.undo], [0, true]);
  await assert.rejects(G.tied({ not: 'b:velo' }), (x) => x.status === 409);
  await assert.rejects(G.tied({ ask: 'line:x', choice: 'yes' }), (x) => x.status === 409);
  assert(!/LIBELLE-SECRET/i.test(await secrets.unprotect(fs.readFileSync(G.file, 'utf8'))));
  eq([mine(await open().ties()), mine(await G.tied({ undo: true }))], [0, 1]);

  // supprimer, puis annuler
  await G.remove(id);
  await assert.rejects(G.one(id), (e) => e.status === 404);
  eq((await G.list()).gone, { id, name: 'Voilier' });
  eq((await G.undo(id)).name, 'Voilier');
  await new Promise((r) => setTimeout(r, 20));
  app.server.close();
}

// la carte d'une opération : les deux vraies classes ensemble (BankBox et Groups), comme server.js les branche
async function cards() {
  const app = await fakeApp();
  const dir = path.join(scratch, 'groupes-cartes');
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank([
    op('un', 'ACHAT CB REFUGE DES PINS', -500, '2026-12-02'), op('deux', 'ACHAT CB REFUGE DES PINS', -700, '2026-12-15'),
    op('ana', 'VIREMENT DE ANA', 400, '2026-12-16'), op('livre', 'ACHAT CB LIBRAIRIE', -18, '2026-12-17')]);
  const lists = [list('T1', 'Refuge, les courses', [{ uuid: 'c', date: '2026-12-03', desc: 'Courses', amount: 400, payer: 'moi', shares: even(400, ['moi', 'u0', 'u1', 'u2']) }], NAMES.slice(0, 3))];
  let broken = false;
  const tricount = { status: () => ({ lists: lists.map(({ entries, ...l }) => ({ ...l, count: entries.length })) }), entries: (id) => { if (broken) throw new Error('illisible'); return lists.find((l) => l.id === id).entries; }, refreshDue: async () => {} };
  const now = () => Date.parse('2026-12-23T10:00:00');
  const spending = new Spending({ items: new Map() }, { dir, client, now });
  const box = new BankBox({ dir, bank, spending, client, now });
  const G = new Groups({ dir, tricount, tricountCards: new TricountCards({ dir, tricount, spending, client, now }), spending, client, bank, bankBox: box, now });
  box.hintFor = (o) => G.hintFor(o);
  box.joinGroup = (id, o) => G.accept(id, o);
  const card = async (ref) => { const l = await box.list({ fresh: true, all: true }); return [...l.cards, ...l.likely, ...l.income].find((c) => c.key === ref); };

  // 1 200 € payés en deux fois, à quatre : ma part 300 €, et 100 € de courses à côté
  const g = await G.create({ name: 'Refuge', people: ['Ana', 'Bilal', 'Chloé'].map((name, i) => ({ name, who: 'T1:u' + i })), total: '1200', ops: ['un'], lists: { T1: 'all' } });
  eq([g.myShare, g.asks.filter((a) => /^who/.test(a.kind))], [40000, []]);
  eq((({ id, name, people, total, myShare, already, part }) => ({ id, name, people, total, myShare, already, part }))((await card('un')).hint), { id: g.id, name: 'Refuge', people: 4, total: 1600, myShare: 400, already: 0, part: 300 }, 'la part de ce paiement, pas celle de tout le groupe');
  // deux cartes à l'écran, la première part : la seconde ne propose plus que le reste, tout de suite
  eq((await card('deux')).hint.part, 300);
  await box.send('un', { desc: 'Refuge', category: 'Loisirs', shared: true, myShare: '100', sharedWith: 'Refuge' });
  eq([(await box._hint(bank.list[1])).part, (await box._hint(bank.list[1])).already], [200, 100], 'relu après un envoi, même une seconde après');
  eq((await card('deux')).hint.part, 200, 'la première part est déjà comptée');
  const f = { desc: 'Refuge', category: 'Loisirs', shared: true, sharedWith: 'Refuge', hint: g.id };
  await assert.rejects(box.send('deux', { ...f, myShare: '300' }), (e) => e.status === 409, 'une carte restée à l\'écran : sa part a baissé');
  eq(app.db.expenses.length, 1, 'rien n\'est parti');
  await box.send('deux', { ...f, myShare: '200' });
  const v = await G.one(g.id);
  eq([v.budget.counted, v.budget.left, v.budget.alerts], [30000, 10000, []], 'reste la part des courses');
  eq([v.pays.filter((p) => p.from === 'bank').map((p) => p.amount), v.unpaid, v.asks.filter((a) => a.kind === 'pay')], [[50000, 70000], 0, []], 'reliée au groupe, sans rien redemander');
  // une rentrée : le remboursement de quelqu'un, jamais une part
  const back = (await card('ana')).hint;
  eq([back.id, back.part, back.refund], [g.id, null, { name: 'Ana', skip: true }]);
  // sans groupe, ou un groupe illisible : la carte reste, sans indice
  eq((await card('livre')).hint ?? null, null);
  broken = true;
  G.soon = null;
  const alone = await card('ana');
  eq([alone.amount, alone.hint ?? null], [400, null]);
  broken = false;
  G.soon = null;
  // l'appli a « Remboursements reçus » : la carte la choisit et propose de noter ; ensuite, rien n'est « compté deux fois »
  app.db.categories.push({ id: 'rr', name: 'Remboursements reçus', icon: '', color: '#888', budget: null });
  const toRefunds = (await box.list({ fresh: true })).income.find((c) => c.key === 'ana');
  eq([toRefunds.category, toRefunds.hint.refund.skip, toRefunds.categoryWhy], ['Remboursements reçus', false, 'c\'est le remboursement de Ana']);
  await box.send('ana', { desc: 'Ana', category: toRefunds.category, hint: g.id });
  eq([app.db.expenses.at(-1).category, (await G.one(g.id)).budget.alerts], ['Remboursements reçus', []]);
  app.db.expenses.at(-1).category = 'Revenus';
  spending.rescan();
  eq((await G.one(g.id)).budget.alerts.map((a) => a.kind), ['twice']);
  app.server.close();
}

// « C'est la même dépense » : le budget la compte tout de suite, et ne propose plus que ce qui reste
async function sameOne() {
  const app = await fakeApp();
  const dir = path.join(scratch, 'groupes-meme');
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank([op('solde', 'VIREMENT VERS PORT', -600, '2026-12-10')]);
  const now = () => Date.parse('2026-12-23T10:00:00');
  const tricount = { status: () => ({ lists: [] }), entries: () => [], refreshDue: async () => {} };
  const spending = new Spending({ items: new Map() }, { dir, client, now });
  const G = new Groups({ dir, tricount, tricountCards: new TricountCards({ dir, tricount, spending, client, now }), spending, client, bank, bankBox: new BankBox({ dir, bank, spending, client, now }), now });
  for (const [name, myShare, want] of [['Canoë', 200, [20000, 0, []]], ['Barque', 50, [5000, 15000, []]]]) {
    app.db.expenses = [];
    await spending._remote(true);
    let g = await G.create({ name, people: ['Ana', 'Bilal'], total: '600' });
    g = await G.note(g.id, { kind: 'pay', cost: g.costs[0].id, amount: '600', date: '2026-12-10' });
    eq([g.budget.counted, g.budget.todo.map((t) => t.part)], [0, [20000]]);
    app.db.expenses.push(spend('deja', 'Le port', 600, '2026-12-11', { myShare }));
    const key = g.budget.todo[0].key;
    const seen = (x) => [x.budget.counted, x.budget.left, x.budget.todo.map((t) => t.part)];
    eq([seen(await G.same(g.id, key, 'deja')), seen(await G.one(g.id))], [want, want], name);
    await assert.rejects(G.send(g.id, { key, part: 20000, category: 'Loisirs' }), (e) => e.status === 409, 'jamais la part entière une seconde fois');
    eq(app.db.expenses.length, 1);
    await G.remove(g.id);
  }
  // un virement interne du même montant dans l'appli : ni « la même », ni un obstacle à l'ajout de la part
  app.db.categories.push({ id: 'vi', name: 'Virements internes', icon: '', color: '#888', budget: null });
  app.db.expenses = [spend('livret', 'Virement de mon livret', 600, '2026-12-10', { category: 'Virements internes' })];
  await spending._remote(true);
  let g = await G.create({ name: 'Pédalo', people: ['Ana', 'Bilal'], total: '600' });
  g = await G.link(g.id, { ref: 'solde', cost: g.costs[0].id });
  eq([g.asks.length > 0, g.budget.todo.map((t) => t.part), g.categories.some((c) => c.name === 'Virements internes')], [false, [20000], false]);
  const { key } = g.budget.todo[0];
  await assert.rejects(G.same(g.id, key, 'livret'), /virement entre tes comptes/);
  eq((await G.send(g.id, { key, part: 20000, category: 'Loisirs' })).group.budget.counted, 20000);
  eq(app.db.expenses.map((e) => [e.id === 'livret', e.amount, e.myShare]), [[true, 600, null], [false, 600, 200]]);
  app.server.close();
}

// un seul achat remboursé, dans un groupe qui continue : les autres dettes, dans les deux sens, ne bougent pas
// la part d'une ligne de Tricount : la catégorie de sa carte, que Mes Dépenses connaît par la banque
async function sameCategory() {
  const app = await fakeApp();
  app.db.shops = [{ word: 'muziko', name: 'Muziko', category: 'Abonnements' }];
  const dir = path.join(scratch, 'groupes-categorie');
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank([op('mz', 'ACHAT CB MUZIKO 15.12.26', -12, '2026-12-15')]);
  const trip = list('T1', 'Coloc', [{ uuid: 'a', date: '2026-11-20', desc: 'Muziko', amount: 30, payer: 'moi', shares: even(30, ['moi', 'u0', 'u1']) }]);
  const tricount = { status: () => ({ lists: [trip] }), entries: () => trip.entries, refreshDue: async () => {} };
  const now = () => Date.parse('2026-12-23T10:00:00');
  const spending = new Spending({ items: new Map() }, { dir, client, now });
  const bankBox = new BankBox({ dir, bank, spending, client, now });
  spending.bank = bankBox;
  const tricountCards = new TricountCards({ dir, tricount, spending, client, now });
  const G = new Groups({ dir, tricount, tricountCards, spending, client, bank, bankBox, now });
  let g = await G.create({ name: 'Coloc', people: ['Ana', 'Bilal'] });
  g = await G.pick(g.id, 'T1', { all: true });
  assert(g.budget.todo[0].key.startsWith('t:'), JSON.stringify(g.budget.todo));
  const [card] = (await tricountCards.list({ all: true })).cards;
  eq([card.category, g.category, g.guessed], ['Abonnements', 'Abonnements', card.guessed]);
  app.server.close();
}

function onePurchase() {
  const at = Date.parse('2026-06-20T10:00:00');
  // le bateau : 1 000 € à cinq, payé par moi ; puis les courses du Tricount, payées par moi (30 € à cinq) et par Ana (100 €)
  const trip = list('T1', 'Vacances', [
    { uuid: 'a', date: '2026-07-01', desc: 'Marché', amount: 150, payer: 'moi', shares: even(150) },
    { uuid: 'b', date: '2026-07-02', desc: 'Essence', amount: 200, payer: 'u0', shares: even(200) },
  ]);
  const paid = (by = { p0: 20000, p1: 20000, p2: 20000, p3: 20000 }, had = []) => ({ c1: { at, had, by } });
  const inside = (o = {}) => boat({ lists: { T1: { all: true, keys: [] } }, paid: paid(), ...o });
  const rests = (v) => NAMES.map((n) => rest(v, n));
  const w = (ops = null, lists = [trip]) => ({ lists, ops });
  eq(rests(compute(inside({ paid: undefined }), w())), [19000, 23000, 23000, 23000]);
  let v = compute(inside(), w());
  eq(rests(v), [-1000, 3000, 3000, 3000], 'le bateau ne compte plus, et ne paie pas ce que je dois à Ana');
  eq([v.total, v.myShare], [135000, 27000], 'le prix et ma part ne bougent pas');
  let s = viewOf(inside(), v, { ...w(), tri: {} });
  eq([s.owed, s.owe, s.settled, s.owing, s.closed], [9000, 1000, 1, 4, null]);
  eq(s.people[0].paid, [{ cost: 'c1', label: 'Bateau', amount: 20000, word: 20000, at: '2026-06-20' }]);
  eq([s.people[0].due, s.people[0].got], [-1000, 0]);
  eq(s.buys.map((b) => [b.id, b.label, b.hand, b.mine, b.paid, b.owed.length]), [['c1', 'Bateau', true, true, '2026-06-20', 4], ['t:T1:a', 'Marché', false, true, null, 4], ['t:T1:b', 'Essence', false, false, null, 0]]);
  // un virement qui servait à cet achat, relié avant ou après : il ne compte pas en plus
  const bank = (amount, day, label = 'VIREMENT DE BILAL') => [op('v', label, amount, day)];
  const link = { links: { 'b:v': { back: 'p1' } } };
  eq(rest(compute(inside(link), w(bank(200, '2026-06-10'))), 'Bilal'), 3000, 'le bateau, exactement');
  eq(rest(compute(inside(link), w(bank(200, '2026-06-22'))), 'Bilal'), 3000, 'la banque a deux jours de retard');
  eq(rest(compute(inside(link), w(bank(150, '2026-06-10'))), 'Bilal'), 3000, 'une partie du bateau : la parole ne couvre que le reste');
  // un virement pour les courses : il compte, avant ou après le clic
  eq(rest(compute(inside(link), w(bank(30, '2026-06-19'))), 'Bilal'), 0, 'le montant exact des courses');
  eq(rest(compute(inside(link), w(bank(20, '2026-07-05'))), 'Bilal'), 1000, 'après le clic : jamais pour le bateau');
  eq(rest(compute(inside(link), w(bank(230, '2026-06-19'))), 'Bilal'), 0, 'les deux d\'un coup');
  // deux virements pour le bateau
  const two = [op('v', 'VIREMENT DE BILAL', 120, '2026-06-02'), op('x', 'VIREMENT DE BILAL', 80, '2026-06-12')];
  eq(rest(compute(inside({ links: { 'b:v': { back: 'p1' }, 'b:x': { back: 'p1' } } }), w(two)), 'Bilal'), 3000);
  // noté à la main : avant le clic, il servait au bateau ; après, il est pour autre chose
  const back = (amount, had) => inside({ notes: [...boat().notes, { id: 'n2', kind: 'back', who: 'p1', out: false, amount, date: '2026-06-20' }], paid: paid(undefined, had) });
  eq([rest(compute(back(1000, ['n:n2']), w()), 'Bilal'), rest(compute(back(1000, []), w()), 'Bilal')], [3000, 2000]);
  // la même somme pour deux achats, un seul virement : l'autre reste dû
  const twin = [...boat().costs, { id: 'c2', label: 'Cabane', total: 100000, by: 'me' }];
  eq(rest(compute(inside({ ...link, lists: {}, costs: twin }), w(bank(200, '2026-06-10'))), 'Bilal'), 20000, 'jamais deux fois le même virement');
  // tous sauf Chloé ; une personne ajoutée après ; un prix qui monte : le surplus reste dû
  v = compute(inside({ paid: paid({ p0: 20000, p1: 20000, p3: 20000 }) }), w());
  eq([rest(v, 'Bilal'), rest(v, 'Chloé')], [3000, 23000]);
  v = compute(inside({ costs: [{ id: 'c1', label: 'Bateau', total: 120000, by: 'me' }] }), w());
  eq(rest(v, 'Bilal'), 3000 + 4000);
  // une ligne du Tricount peut l'être aussi, et le reste si elle est réunie à l'achat noté ; un membre relié après garde ce qui est dit
  const line = { 't:T1:a': { at, had: [], by: { p1: 3000 } } };
  eq(rest(compute(inside({ paid: line }), w()), 'Bilal'), 20000);
  const loose = { at, had: [], by: { 'T1:u1': 3000 } };
  eq(rest(compute(inside({ paid: { 't:T1:a': loose } }), w()), 'Bilal'), 20000);
  const same = list('T1', 'Vacances', [{ uuid: 'a', date: '2026-05-20', desc: 'Bateau', amount: 1000, payer: 'moi', shares: even(1000) }]);
  eq(rest(compute(inside({ links: { 't:T1:a': { same: 'c1' } }, paid: { 't:T1:a': { at, had: [], by: { p1: 20000 } } } }), w(null, [same])), 'Bilal'), 0);
  // noté juste avant le clic, mais daté de demain pour le serveur (minuit passé sur le téléphone, serveur en UTC) : c'est bien avant
  const late = { id: 'r', kind: 'back', who: 'p0', amount: 5000, date: '2026-07-02' };
  const eve = (had) => rest(compute(boat({ notes: [...boat().notes, late], paid: { c1: { at: Date.parse('2026-07-01T12:00:00'), had, by: { p0: 20000 } } } }), {}), 'Ana');
  eq([eve(['n:r']), eve([])], [0, -5000]);
  // au hasard : dire un achat remboursé laisse exactement les dettes du même groupe sans cet achat, dans les deux sens
  let seed = 7;
  const dice = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 300; i++) {
    const costs = Array.from({ length: 2 + dice(5) }, (_, k) => ({ id: 'c' + k, label: 'Achat ' + k, total: 100 + dice(90000), by: ['me', 'me', 'p0', 'p1'][k ? dice(4) : 0] }));
    const notes = dice(2) ? [{ id: 'r', kind: 'back', who: 'p2', out: false, amount: 1 + dice(20000), date: '2026-07-01' }] : [];
    const of = (list, more = {}) => compute(group({ costs: list, notes, ...more }), {});
    const c = of(costs).all.find((x) => x.id === 'c0');
    eq(rests(of(costs, { paid: { c0: { at, had: [], by: c.shares } } })), rests(of(costs.slice(1))), 'tirage ' + i);
  }
  // dit de tout le monde, puis Ana paie pour moi : ce que je lui dois se voit ; avant, sa part du bateau le cachait
  const all = { p0: { upTo: 20000, up: true, at, all: true, most: 20000, other: 0, with: [] } };
  eq(rest(compute(boat({ ok: all, lists: { T1: { all: true, keys: [] } } }), w(null, [list('T1', 'Vacances', [trip.entries[1]].map((e) => ({ ...e, uuid: 'b' })))])), 'Ana'), -4000);
  // un groupe d'avant se relit pareil
  const old = { p0: { upTo: 20000, up: true, at } };
  eq(rest(compute(boat({ ok: old }), w(null, [])), 'Ana'), 0);
  // sa rentrée d'argent notée dans Mes Dépenses, en plus de ma part : dite
  const sent = [spend('E', 'Bateau', 400, '2026-05-12', { myShare: 200, sharedWith: 'Bateau' }), spend('R', 'Virement Ana', 200, '2026-06-18', { category: 'Revenus' })];
  eq(compute(boat({ paid: paid() }), { expenses: sent }).budget.alerts.map((a) => [a.kind, a.amount]), [['twice', 20000]]);
}

// un virement dont le motif parle d'autre chose n'est plus demandé, sauf si son montant va avec le groupe
function aims() {
  const kinds = (ops, o = {}, w = {}) => compute(boat(o), { ops, ...w }).asks.map((a) => a.id);
  const got = (amount, memo, ref = 'v') => op(ref, `VIREMENT DE ANA DURAND ${memo}`, amount, '2026-06-02');
  eq(kinds([got(12, 'MATCH DE TENNIS')]), [], 'un match n\'est pas le bateau');
  eq(kinds([got(12, '')]), ['back:b:v'], 'sans motif : demandé');
  for (const memo of ['REMBOURSEMENT', 'ACOMPTE BATEAU', 'MERCI', 'PART VACANCES', 'BILAL ET ANA']) eq(kinds([got(12, memo)]), ['back:b:v'], memo);
  eq(kinds([got(200, 'MATCH DE TENNIS')]), ['back:b:v'], 'le montant exact : demandé quand même');
  const t = list('T1', 'Entre nous', [{ uuid: 'a', date: '2026-05-28', desc: 'Tennis', amount: 60, payer: 'moi', shares: even(60) }]);
  eq(kinds([got(5, 'MATCH DE TENNIS')], { lists: { T1: { all: true, keys: [] } } }, { lists: [t] }), ['back:b:v'], 'un achat du groupe porte ce nom');
  eq(kinds([op('v', 'VIREMENT DE ANA MOTIF : MATCH 12/06', 12, '2026-06-13')]), []);
  // un second nom de famille n'est pas un motif
  eq(kinds([got(12, 'VALMONT'), op('x', 'VIREMENT DE ANA DURAND VALMONT', 15, '2026-06-09')]), ['back:b:v', 'back:b:x']);
  // un petit virement fait : le nom du groupe dans le libellé ne suffit plus si le motif dit autre chose
  const out = (label, amount) => op('p', label, -amount, '2026-06-02');
  eq(kinds([out('VIREMENT A ANA BATEAU', 15)]), ['pay:p']);
  eq(kinds([out('VIREMENT A LEO BATEAU MOTIF : MATCH', 15)]), []);
  eq(kinds([out('VIREMENT A LEO MATCH', 15)]), []);
  eq(kinds([out('VIREMENT A LEO DUPIN MATCH', 600)]), ['pay:p'], 'exactement ce qu\'il restait');
  eq(hintOf(out('VIREMENT A LEO BATEAU MOTIF : MATCH', 15), [boat()], {}), null);
}

// les gestes : nommer l'achat choisi sur le compte, le corriger, le dire remboursé, tous sauf un, annuler
async function buying() {
  const app = await fakeApp();
  const dir = path.join(scratch, 'groupes-achat');
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const bank = fakeBank([op('solde', 'VIREMENT A LEO DUPIN LOCATION VAN', -300, '2026-12-10'), op('ref', 'VIREMENT A LEO DUPIN 4417', -90, '2026-12-11'), op('cb', 'ACHAT CB PORT SERVICE', -80, '2026-12-12')]);
  let now = Date.parse('2026-12-20T10:00:00');
  const lists = [list('T1', 'Vacances', [{ uuid: 'b', date: '2026-12-15', desc: 'Essence', amount: 100, payer: 'u0', shares: even(100, ['moi', 'u0']) }, { uuid: 'c', date: '2026-12-16', desc: 'Marché', amount: 60, payer: 'moi', shares: even(60, ['moi', 'u0', 'u1']) }], NAMES.slice(0, 2))];
  const tricount = { status: () => ({ lists: lists.map(({ entries, ...l }) => ({ ...l, count: entries.length })) }), entries: (id) => lists.find((l) => l.id === id).entries, refreshDue: async () => {} };
  const spending = new Spending({ items: new Map() }, { dir, client, now: () => now });
  const open = () => new Groups({ dir, tricount, tricountCards: new TricountCards({ dir, tricount, spending, client, now: () => now }), spending, client, bank, bankBox: new BankBox({ dir, bank, spending, client, now: () => now }), now: () => now });
  const G = open();
  let v = await G.create({ name: 'Vacances', people: ['Ana', 'Bilal'].map((name, i) => ({ name, who: 'T1:u' + i })), lists: { T1: 'all' } });
  const { id } = v;
  eq([v.owed, v.owe], [2000, 3000]);
  eq((await G.debits({ id })).rows.map((x) => [x.ref, x.memo]).sort(), [['cb', 'Port Service'], ['ref', ''], ['solde', 'Location van']], 'un motif qui ne dit rien n\'est pas proposé');
  await assert.rejects(G.link(id, { ref: 'solde' }), /ce que c'est/);
  await assert.rejects(G.link(id, { ref: 'solde', label: 'Location', total: '200' }), /plus petit/);
  eq((await G.one(id)).pays.length, 1, 'rien n\'est créé sans son nom');
  v = await G.link(id, { ref: 'solde', label: 'Location', total: '600' });
  const cost = v.costs[0].id;
  eq([v.costs.map((c) => [c.label, c.total]), v.unpaid, v.people.map((p) => p.rest)], [[['Location', 60000]], 30000, [17000, 22000]]);
  // corrigé depuis sa page, sans toucher au reste
  v = await G.save(id, { costs: [{ id: cost, label: 'Le van', total: '900' }] });
  eq([v.name, v.buys.find((b) => b.id === cost).label, v.people.map((p) => p.rest)], ['Vacances', 'Le van', [27000, 32000]]);
  // remboursé par tous : le groupe reste ouvert, ce que je dois à Ana et les courses restent
  v = await G.settle(id, { cost });
  eq([v.closed, v.owed, v.owe, v.people.map((p) => p.rest), v.unpaid], [null, 2000, 3000, [-3000, 2000], 60000]);
  eq([(await G.list()).groups[0].done, (await open().one(id)).people.map((p) => p.rest)], [false, [-3000, 2000]], 'gardé');
  await assert.rejects(G.settle(id, { cost }), (e) => e.status === 409);
  await assert.rejects(G.settle(id, { cost: 't:T1:b' }), (e) => e.status === 404, 'payé par Ana');
  await assert.rejects(G.settle(id, { cost: 'rien' }), (e) => e.status === 404);
  // Bilal rend les courses : il ne doit plus rien ; je rends à Ana
  const [ana, bilal] = v.people.map((p) => p.id);
  v = await G.settle(id, { who: bilal });
  v = await G.settle(id, { who: ana });
  eq([v.owed, v.owe, v.people.map((p) => p.word)], [0, 0, [-3000, 2000]]);
  // une dépense de plus, dans chaque sens, se voit encore
  now += 5 * 864e5;
  lists[0].entries.push({ ...lists[0].entries[1], uuid: 'd', key: 'T1:d', desc: 'Pain' }, { ...lists[0].entries[0], uuid: 'e', key: 'T1:e', payer: 'u1', shares: { moi: 50, u1: 50 } });
  eq((await G.one(id)).people.map((p) => p.rest), [2000, 2000 - 5000]);
  lists[0].entries.length = 2;
  // finalement pas Bilal ; puis plus personne : les autres paroles ne couvrent pas le van
  v = await G.settle(id, { cost, who: bilal, on: false });
  eq(v.people.map((p) => p.rest), [0, 30000]);
  v = await G.settle(id, { cost, on: false });
  eq([v.people.map((p) => p.rest), v.buys.find((b) => b.id === cost).paid], [[30000, 30000], null]);
  await assert.rejects(G.settle(id, { cost, on: false }), (e) => e.status === 404);
  eq((await G.undo(id)).people.map((p) => p.rest), [0, 30000]);
  v = await G.settle(id, { cost });
  eq(v.people.map((p) => p.rest), [0, 0], 'Bilal de nouveau');
  eq(app.db.expenses.length, 0, 'rien n\'est parti dans Mes Dépenses');
  app.server.close();
}

(async () => {
  onePurchase(); aims();
  await buying();
  shares(); deposit(); tricounts(); sameCost(); refunds(); budget(); refundsNoted(); insideNoted(); hints(); word(); transfers(); ideas();
  assert.strictEqual(sendId({ id: 'g' }, 'n').length, 44);
  await kept();
  await cards();
  await sameOne();
  await sameCategory();
  console.log('groupes : parts, acompte, doublons, budget, choix gardés OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
