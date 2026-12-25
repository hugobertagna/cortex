// « Sûr ou pas ? » (lib/sure-payment.js) : chaque condition qui manque garde la question, avec sa raison ; et le passé rejoué. Tout est inventé.
'use strict';
const assert = require('assert');
const path = require('path');
const [repo] = require('./env').args;
const { judge, replay, isCard, shopId, MIN_TIMES, MOST } = require(path.join(repo, 'lib/sure-payment'));

const card = (shop, on) => `ACHAT CB ${shop} ${on.split('-').reverse().map((x) => x.slice(-2)).join('.')} CARTE NUMERO 000`;
const pay = (ref, shop, amount, on, more = {}) => ({ ref, label: card(shop, on), amount: -amount, bookedOn: on, paidOn: on, ...more });
const spent = (id, desc, amount, date, more = {}) => ({ id, desc, note: '', amount, date, category: 'Courses', myShare: null, sharedWith: '', ...more });
const day = (n) => new Date(Date.UTC(2026, 2, 1 + n)).toISOString().slice(0, 10);

// trois achats notés à la main chez « Tepal » (a, z, b), et le quatrième qui arrive. `z` est dans tout monde qui ne dit pas `solo` : ce qu'un
// essai retire laisse donc deux fois au plus
const NEW = pay('new', 'TEPAL', 14, day(40));
const world = ({ solo = false, ...change } = {}) => { const w = base(change); return solo ? w : { ...w, ops: w.ops.some((o) => o.ref === 'z') ? w.ops : [...w.ops, pay('z', 'TEPAL', 15, day(5))], marks: { z: { status: 'sent', id: 'Z', at: 7 }, ...w.marks }, expenses: w.expenses.some((e) => e.id === 'Z') ? w.expenses : [...w.expenses, spent('Z', 'Tepal', 15, day(5), w.expenses[0] && { category: w.expenses[0].category })] }; };
const base = (change = {}) => ({
  ops: [pay('a', 'TEPAL', 12, day(0)), pay('b', 'TEPAL', 18.5, day(10)), NEW], marks: { a: { status: 'sent', id: 'A', at: 5 }, b: { status: 'same', id: 'B', at: 6 } },
  expenses: [spent('A', 'Tepal', 12, day(0)), spent('B', 'Tepal', 18.5, day(10))], mails: [], lines: [], waits: [], grouped: new Set(), stops: {}, ...change,
});
const says = (why, w, op = NEW) => { const v = judge(op, w); assert.deepStrictEqual([v.sure, v.why], [why === 'sure', why], `attendu ${why} : ${v.text}`); assert.ok(v.text.length > 10); return v; };
const plus = (key, ...more) => world({ [key]: [...world()[key], ...more] });

const v = says('sure', world());
assert.strictEqual(v.category, 'Courses');
assert.match(v.text, /Noté 3 fois/);
assert.strictEqual(MIN_TIMES, 3);

// ---------- 1. un paiement par carte, sorti du compte ----------
for (const label of ['VIREMENT A TEPAL', 'PRELEVEMENT TEPAL', 'RETRAIT CB DAB TEPAL', 'REMBOURSEMENT CARTE TEPAL', 'ACHAT CB ANNULATION TEPAL', 'AVOIR CB TEPAL', 'TEPAL', 'VIR SEPA CARTE TEPAL', 'CHEQUE 000 TEPAL', 'ACHAT CB TEPAL EN COURS']) {
  assert.strictEqual(isCard(label), false, label);
  says('card', world(), { ...NEW, label });
}
for (const label of ['PAIEMENT PAR CARTE TEPAL', 'CB TEPAL', 'CARTE 10/04 TEPAL', 'Achat CB Tepal']) assert.strictEqual(isCard(label), true, label);
says('income', world(), { ...NEW, amount: 14 });
says('income', world(), { ...NEW, amount: 0 });

// ---------- 2. un magasin noté trois fois par lui, dans la même catégorie ----------
says('new', world({ marks: { a: { status: 'sent', id: 'A', at: 5 } }, expenses: [spent('A', 'Tepal', 12, day(0))] }));
says('new', world({ solo: true, marks: {}, expenses: [] }));
assert.match(says('new', world({ solo: true })).text, /Noté 2 fois seulement.*il en faut 3/); // deux fois ne suffit pas
says('new', world({ marks: { ...world().marks, b: { status: 'sent', id: 'B', at: 6, auto: true } } })); // Cortex ne se donne pas raison à lui-même
says('new', world({ marks: { ...world().marks, b: { status: 'there', id: 'B', at: 6, loose: true } }, expenses: [world().expenses[0], spent('B', 'Autre nom', 18.5, day(10))] })); // rapprochée, pas confirmée
says('new', world({ marks: { ...world().marks, b: { status: 'sent', id: 'parti', at: 6 } }, expenses: [world().expenses[0]] })); // sa dépense n'est plus là
says('category', world({ expenses: [world().expenses[0], { ...world().expenses[1], category: 'Loisirs' }] }));
says('category', plus('expenses', spent('C', 'Tepal café', 3, day(-60), { category: 'Loisirs' }))); // sans paiement en face : compte aussi
says('category', world({ expenses: world().expenses.map((e) => ({ ...e, category: 'Virements internes' })) }));
says('category', world({ expenses: world().expenses.map((e) => ({ ...e, category: 'Remboursements reçus' })) }));
says('category', world({ expenses: world().expenses.map((e) => ({ ...e, category: '' })) }));
says('shop', world(), { ...NEW, label: card('PAYPAL', day(40)) });
says('shop', world(), { ...NEW, label: card('PAYPAL *TEPAL', day(40)) }); // par un intermédiaire : lequel des deux est le magasin ?
says('shop', world(), { ...NEW, label: 'ACHAT CB 000' });
{ // le même premier mot, une autre enseigne : ne compte pas comme une fois
  const w = world({ ops: [pay('a', 'TEPAL', 12, day(0)), pay('b', 'TEPAL FLEURS', 18.5, day(10)), NEW], expenses: [world().expenses[0], spent('B', 'Tepal fleurs', 18.5, day(10))] });
  says('new', w);
}

// ---------- 3. rien de partagé, rien laissé de côté, rien d'annulé ----------
says('shared', world({ grouped: new Set(['new']) }));
says('shared', world({ grouped: new Set(['a']) }));
says('shared', world({ expenses: [{ ...world().expenses[0], myShare: 6 }, world().expenses[1]] }));
says('shared', world({ expenses: [{ ...world().expenses[0], sharedWith: 'Lina' }, world().expenses[1]] }));
says('sure', world({ expenses: [{ ...world().expenses[0], myShare: 12 }, world().expenses[1]] })); // sa part = tout : pas un partage
says('shared', plus('expenses', spent('C', 'Tepal', 30, day(-90), { myShare: 15 })));
says('shared', plus('lines', { merchant: 'Courses Tepal', amount: 60, date: day(-200) })); // il partage parfois ce magasin
const old = pay('c', 'TEPAL', 9, day(-20));
says('ignored', { ...plus('ops', old), marks: { ...world().marks, c: { status: 'ignored', at: 3 } } });
says('stopped', world({ stops: { [shopId(NEW.label)]: 100 } }));
says('sure', world({ stops: { [shopId(NEW.label)]: 4 } })); // notées trois fois depuis l'annulation
says('stopped', world({ stops: { [shopId(NEW.label)]: 5 } })); // deux fois seulement
says('stopped', { ...plus('ops', old), marks: { ...world().marks, c: { status: 'sent', id: 'retirée', at: 50, auto: true } } }); // retirée dans l'appli
says('done', world({ marks: { ...world().marks, new: { status: 'unsure', at: 9 } } }));

// ---------- 4. le montant ----------
const at = (amount) => ({ ...NEW, amount: -amount });
says('sure', world(), at(6)); // la moitié du plus petit
says('amount', world(), at(5.99));
says('sure', world(), at(27.75)); // une fois et demie le plus gros
assert.match(says('amount', world(), at(27.76)).text, /entre 12,00\s€ et 18,50\s€/);
{
  const big = world({ ops: [pay('a', 'TEPAL', 90, day(0)), pay('b', 'TEPAL', 95, day(10)), NEW], expenses: [spent('A', 'Tepal', 90, day(0)), spent('B', 'Tepal', 95, day(10))] });
  says('sure', big, at(MOST));
  says('amount', big, at(MOST + 0.01));
}

// ---------- 5. le même achat, vu ailleurs ----------
says('there', plus('expenses', spent('C', 'Sans rapport', 14, day(38)))); // même montant, à deux jours
says('there', plus('expenses', spent('C', 'Tepal', 14.2, day(40))));
says('sure', plus('expenses', spent('C', 'Sans rapport', 14, day(-20))));
says('mail', plus('mails', { merchant: 'Tepal', domain: 'tepal.test', amount: null, date: day(39) }));
says('mail', plus('mails', { merchant: 'Autre', domain: 'autre.test', amount: 14, date: day(25) }));
says('sure', plus('mails', { merchant: 'Autre', domain: 'autre.test', amount: 15, date: day(39) }));
says('tricount', plus('lines', { merchant: 'Pique-nique', amount: 14, date: day(39) }));
says('waits', plus('waits', { merchant: '', amount: null, date: day(40) })); // un envoi d'avant, dont on ne sait rien
says('waits', plus('waits', { merchant: 'Autre', amount: 14, date: day(40) }));
says('twin', plus('ops', { ...pay('t', 'TEPAL', 14, day(40)), paidOn: null }));
says('sure', plus('ops', pay('t', 'TEPAL', 14, day(39)))); // deux jours de paiement différents : deux achats
says('back', plus('ops', { ref: 'r', label: 'CREDIT TEPAL', amount: 14, bookedOn: day(41), paidOn: null }));
// une dépense qui a déjà son paiement n'explique pas celui-ci
{
  const w = plus('ops', pay('d', 'AUTRE', 14, day(38)));
  Object.assign(w, { marks: { ...w.marks, d: { status: 'sent', id: 'D', at: 7 } }, expenses: [...w.expenses, spent('D', 'Autre', 14, day(38))] });
  says('sure', w);
}
// un nom qui ressemble à une propriété d'objet ne trompe personne
says('new', world({ solo: true, ops: [{ ...NEW, ref: 'constructor' }], marks: {}, expenses: [] }), { ...NEW, ref: 'constructor' });

// ---------- le passé rejoué, sans rien changer ----------
{
  const w = {
    ...world(), ops: [...world().ops, pay('e', 'TEPAL', 15, day(50)), pay('f', 'TEPAL', 16, day(60)), pay('g', 'TEPAL', 13, day(70)), pay('h', 'TEPAL', 13.5, day(80)), { ref: 'in', label: 'VIREMENT DE X', amount: 5, bookedOn: day(3), paidOn: null }],
    marks: { ...world().marks, new: { status: 'sent', id: 'N', at: 7 }, e: { status: 'there', id: 'E', at: 7 }, f: { status: 'sent', id: 'F', at: 7 }, g: { status: 'ignored', at: 8 } },
    expenses: [...world().expenses, spent('N', 'Tepal', 14, day(40)), spent('E', 'Tepal', 15, day(50)), spent('F', 'Tepal', 16, day(60), { category: 'Loisirs' })],
  };
  const before = JSON.stringify(w);
  const r = replay(w);
  assert.strictEqual(JSON.stringify(w), before, 'rien n\'est changé');
  assert.strictEqual(r.total, 8, 'les sorties seulement');
  const by = Object.fromEntries(r.lines.map((x) => [x.ref, [x.why, x.did.as]]));
  assert.deepStrictEqual(by, { a: ['new', 'added'], z: ['new', 'added'], b: ['new', 'there'], new: ['sure', 'added'], e: ['there', 'there'], f: ['sure', 'added'], g: ['category', 'ignored'], h: ['ignored', 'open'] });
  assert.deepStrictEqual([r.sure, r.good, r.bad.map((x) => x.ref)], [2, 1, ['f']], 'une ajoutée dans la mauvaise catégorie se voit');
}
{ // jugé avec ce qui était connu ce jour-là : la suite n'aide pas le premier
  const r = replay(world({ marks: { ...world().marks, new: { status: 'sent', id: 'N', at: 7 } }, expenses: [...world().expenses, spent('N', 'Tepal', 14, day(40))] }));
  assert.deepStrictEqual(r.lines.map((x) => x.why), ['new', 'new', 'new', 'sure']);
}
console.log('paiements sûrs, la règle : OK');
