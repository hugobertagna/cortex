// Ce que Cortex dit d'une dépense avant la réponse (lib/spend-sense.js, mirrored de lib/bank-cards.js) : une catégorie toujours
// choisie, « déjà là ou pas », payé − reçu. Logique pure, opérations et noms inventés.
'use strict';
const assert = require('assert');
const [repo] = require('./env').args;
const { pickCategory, proofOf, shareOf, genresOf } = require(repo + '/lib/spend-sense');
const { mirrored, readable } = require(repo + '/lib/bank-cards');

const flat = (s) => s.replace(/\s/g, ' ');
const MINE = ['Alimentation', 'Transport', 'Loisirs', 'Abonnements', 'Logement', 'Autre', 'Revenus', 'Virements internes'];
const e = (desc, category, date = '2026-12-01', more = {}) => ({ id: desc + date, desc, note: '', amount: 20, category, date, ...more });
const pick = (card, expenses = [], categories = MINE) => { const p = pickCategory(card, { expenses, categories }); return [p.category, p.from]; };

// 1. ce que Mes Dépenses propose passe avant tout, sûr ou non ; une catégorie qui n'existe plus ne compte pas
assert.deepStrictEqual(pick({ name: 'Lunor', app: { category: 'Transport' } }, [e('Lunor', 'Loisirs')]), ['Transport', 'app']);
assert.deepStrictEqual(pick({ name: 'Lunor', app: { category: 'Disparue' } }, [e('Lunor', 'Loisirs')]), ['Loisirs', 'past']);
assert.strictEqual(pickCategory({ name: 'Lunor', app: { category: 'Loisirs', sure: true } }, { categories: MINE }).sure, true);
// 2. la dernière dépense qui ressemble : sa correction d'hier l'emporte sur dix anciennes
const old = Array.from({ length: 10 }, (_, i) => e('Le Comptoir', 'Loisirs', `2026-10-${10 + i}`));
assert.deepStrictEqual(pick({ name: 'Le Comptoir' }, [...old, e('Le Comptoir', 'Alimentation', '2026-12-02')]), ['Alimentation', 'past']);
assert.deepStrictEqual(pick({ name: 'Zephyr' }, [e('Zephyr : deux billets', 'Transport')]), ['Transport', 'past']);
assert.strictEqual(pick({ name: 'Zephyr Nord' }, [e('Zephyr Sud', 'Transport')])[1], 'usual', 'un mot en commun ne suffit pas');
assert.deepStrictEqual(pick({ name: 'Zephyr' }, [e('Zephyr', 'Disparue')]), ['Autre', 'usual']);
// 3. une personne : le même motif, puis le genre du motif, puis l'habitude ; un prénom n'est pas une enseigne
const lina = { name: 'Virement à Lina Dorval', person: true };
const past = [e('Virement à Lina Dorval', 'Loisirs', '2026-12-05'), e('Virement à Lina Dorval', 'Logement', '2026-11-05', { note: 'Loyer de novembre' })];
assert.deepStrictEqual(pick({ ...lina, memo: 'Loyer décembre' }, past), ['Logement', 'past']);
assert.deepStrictEqual(pick({ ...lina, memo: 'Courses du week end' }, past), ['Alimentation', 'rule']);
assert.deepStrictEqual(pick({ ...lina, memo: 'Merci' }, past), ['Loisirs', 'past']);
assert.strictEqual(pick({ name: 'Virement à Jules Free', person: true })[1], 'usual');
// 4. des règles par genre, vers SES catégories
assert.deepStrictEqual(genresOf('BISTROT DU PORT')[0], 'Restaurant');
for (const [name, want] of [['Bistrot du Port', 'Alimentation'], ['Carrefour City', 'Alimentation'], ['SNCF', 'Transport'], ['Netflix', 'Abonnements'], ['Hotel des Pins', 'Loisirs']]) assert.deepStrictEqual(pick({ name }), [want, 'rule'], name);
assert.deepStrictEqual(pick({ name: 'Bistrot du Port' }, [], ['Courses', 'Restos', 'Divers']), ['Restos', 'rule']);
assert.deepStrictEqual(pick({ name: 'Carrefour' }, [], ['Restos', 'Courses maison', 'Divers']), ['Courses maison', 'rule']);
assert.deepStrictEqual(pick({ name: 'Mavo', debit: true }), ['Abonnements', 'rule']);
assert.deepStrictEqual(pick({ name: 'Mavo', claude: 'loisirs' }), ['Loisirs', 'rule']);
assert.deepStrictEqual(pick({ name: 'Uber Eats', text: 'uber.com Uber Eats' }), ['Alimentation', 'rule'], 'un repas, pas un trajet');
// 5. sinon la plus probable ; jamais vide, jamais un revenu pour une dépense, ni un virement interne
assert.deepStrictEqual(pick({ name: 'Mavo', amount: 20 }, Array.from({ length: 6 }, (_, i) => e('Truc' + i, i ? 'Transport' : 'Loisirs'))), ['Transport', 'usual']);
assert.deepStrictEqual(pick({ name: 'Mavo' }), ['Autre', 'usual']);
assert.deepStrictEqual(pick({ name: 'Mavo' }, [e('Salaire', 'Revenus'), e('Épargne', 'Virements internes')], ['Revenus', 'Virements internes', 'Divers']), ['Divers', 'usual']);
// une rentrée : une catégorie de rentrée
assert.deepStrictEqual(pick({ name: 'Virement de Lina', income: true }, [e('Lina', 'Loisirs')]), ['Revenus', 'usual']);
assert.deepStrictEqual(pick({ name: 'Zephyr', text: 'REMBOURSEMENT ZEPHYR', income: true }, [], [...MINE, 'Remboursements reçus']), ['Remboursements reçus', 'rule']);

// déjà là, ou pas : toute la liste, dans le bon sens
const book = { expenses: [e('Villa', 'Loisirs', '2026-05-01', { amount: 1100 }), e('Prime', 'Revenus', '2026-12-01', { amount: 50 }), e('Repas', 'Alimentation', '2026-12-01', { amount: 90, myShare: 30 }), e('Écart', 'Virements internes', '2026-12-01', { amount: 60 })] };
const proof = (amount, more = {}) => proofOf({ amount, date: '2026-12-03', ...more }, book);
assert.deepStrictEqual([proof(1100).count, flat(proof(1100).text), proof(1100).read], [1, '1 dépense du même montant dans Mes Dépenses : « Villa », le 01/05', 4]);
assert.strictEqual(flat(proof(12).text), 'Aucune dépense de 12,00 € dans Mes Dépenses');
assert.deepStrictEqual([proof(50).count, proof(50, { income: true }).count, flat(proof(12, { income: true }).text)], [0, 1, 'Aucune rentrée de 12,00 € dans Mes Dépenses']);
assert.deepStrictEqual([proof(30).count, proof(30).share.map((x) => x.desc)], [0, ['Repas']], 'ta part fait ce montant : dit à part');
assert.deepStrictEqual([proof(60).count, proof(60, { income: true }).count], [1, 1], 'un virement interne : montré dans les deux sens');
assert.deepStrictEqual([proof(null).count, proof(null).text], [null, ''], 'sans montant, aucune conclusion');

// payé − reçu, au centime
assert.deepStrictEqual([shareOf(900, [{ amount: 300.1 }, { amount: 200.2 }], 0.1)].map((x) => [x.received, x.share]), [[500.4, 399.6]]);
assert.strictEqual(shareOf(100, [{ amount: 100 }]).share, 0);
for (const bad of [[100, [], 0], [100, [{ amount: 100.01 }], 0], [100, [], -5], [100, [], NaN]]) assert.throws(() => shareOf(...bad), (x) => x.status === 400);

// le même montant entré et sorti le même jour
const o = (ref, label, amount, bookedOn, paidOn = null) => ({ ref, label, amount, bookedOn, paidOn });
const m = mirrored([o('a', 'VIREMENT A LIVRET', -300, '2026-12-03'), o('b', 'VIREMENT DE LINA', 300, '2026-12-03'), o('c', 'VIREMENT DE OSCAR', 300, '2026-12-03'), o('d', 'ACHAT CB ZEPHYR', -12, '2026-12-05', '2026-12-04'), o('e', 'CREDIT CARTE ZEPHYR', 12, '2026-12-05'), o('f', 'ACHAT CB LUNOR', -8, '2026-12-05'), o('g', 'VIREMENT DE LINA', 8, '2026-12-06')]);
assert.deepStrictEqual([m.get('a').op.ref, m.get('b').op.ref, m.has('c'), m.get('d').op.ref, m.get('d').back, m.get('a').back, m.has('f')], ['b', 'a', false, 'e', true, false, false]);
assert.deepStrictEqual([readable('VIREMENT A MLE LINA DORVAL').person, readable('VIREMENT A SARL DUPIN').person, readable('ACHAT CB LUNOR').person], [true, false, false]);
console.log('spend sense OK');
