// Les noms de personnes avant l'assistant (lib/private-names.js, `Names` de lib/money-answer.js) : jamais un nom entier, jamais le
// motif d'un virement ; une enseigne reste lisible. Au doute, rien. Tous les noms sont inventés.
'use strict';
const assert = require('assert');
const [repo] = require('./env').args;
const { redact, transfer, firstName, wholeName, FIRST, COMMON } = require(repo + '/lib/private-names');
const { Names } = require(repo + '/lib/money-answer');

// ---------- les virements de la banque : [libellé, payé, reçu ?] ----------
const BANK = [
  ['VIREMENT PERMANENT LEA ROUSSEAU PENSION', 'Virement à Lea'],
  ['VIREMENT PERMANENT DE LEA ROUSSEAU PENSION', 'Virement de Lea'],
  ['VIREMENT INSTANTANE A MLE LINA DORVAL CADEAU SECRET', 'Virement à Lina'],
  ['VIREMENT SEPA POUR KARIM BENALI', 'Virement à Karim'],
  ['VIR INST KARIM BENALI 0612345678', 'Virement à Karim'],
  ['VIR SEPA ROUSSEAU LEA', 'Virement à Lea'],
  ['Vir Recu De Benali Karim Merci Zoe Martin', 'Virement de Karim'],
  ['VIREMENT DE MME FONTAINE BERNADETTE LOYER', 'Virement de Bernadette'],
  ['VIREMENT SEPA RECU DE M OU MME ROUSSEAU', 'Virement de M.'],
  ['VIREMENT A MME FONTAINE', 'Virement à Mme'],
  ['VIREMENT POUR JEAN PIERRE MARTIN', 'Virement à Jean'],
  ['VIREMENT A JEAN-PIERRE DUPONTEL', 'Virement à Jean-Pierre'],
  ['VIREMENT MARTIN KARIM', 'Virement à Karim'],
  ['VIREMENT PAUL DE LA PLAINE VACANCES', 'Virement à Paul'],
  ['VIREMENT LECLERC LEA', 'Virement à Lea'],
  ['VIREMENT LOYER DECEMBRE LEA ROUSSEAU', 'Virement à Lea'],
  ['VIREMENT LEA ROUSSEAU IMMOBILIER', 'Virement à Lea'],
  ['VIREMENT XAVIERINE DUPONTEL PENSION', 'Un virement'],
  ['VIREMENT ROUSSEAU', 'Un virement'],
  ['VIREMENT K BENALI', 'Un virement'],
  ['VIREMENT PICARD XAVIERINE', 'Un virement'],
  ['VIREMENT MOTIF: LOYER LEA ROUSSEAU', 'Un virement'],
  ['VIREMENT', 'Un virement'],
  // une enseigne, sans ce qui la suit
  ['VIREMENT CAF DU RHONE', 'Virement de CAF', true],
  ['VIREMENT DE CPAM LEA ROUSSEAU', 'Virement de CPAM'],
  ['VIREMENT MUTUELLE ROUSSEAU', 'Virement à Mutuelle'],
  ['VIREMENT SNCF VOYAGEURS', 'Virement à SNCF'],
  ['VIREMENT LUNOR SAS', 'Virement à Lunor SAS'],
  ['VIREMENT AGENCE MARTIN IMMOBILIER DECEMBRE XAVIERINE DUPONTEL', 'Virement à Agence Martin Immobilier'],
];
for (const [label, want, income = false] of BANK) assert.strictEqual(transfer(label, { income }), want, label);
assert.strictEqual(transfer('VIREMENT LEA ROUSSEAU', { income: true }), 'Virement de Lea');
assert.strictEqual(transfer('VIREMENT ALIX DORVAL', { income: true }), 'Virement d\'Alix');

// ---------- ses dépenses : ce qui est caché ----------
const HIDE = [
  ['Remboursement Karim Benali', 'Remboursement Karim'],
  ['remboursement karim benali', 'remboursement karim'],
  ['Remboursement Karim benali cinéma', 'Remboursement Karim cinéma'],
  ['Remboursement Benali Karim', 'Remboursement Karim'],
  ['Remboursement Noël Rousseau', 'Remboursement Noël'],
  ['Remboursement France Rousseau', 'Remboursement France'],
  ['Remboursement Xavierine Dupontel', 'Remboursement'],
  ['Remboursement à Xavierine Dupontel', 'Remboursement'],
  ['Remboursement resto Léa Rousseau et Karim Benali', 'Remboursement resto Léa et Karim'],
  ['Loyer à Mme Bernadette Fontaine', 'Loyer à Bernadette'],
  ['Loyer Mme Fontaine', 'Loyer Mme'],
  ['Loyer M. et Mme Fontaine', 'Loyer M. et Mme'],
  ['Loyer à M. Fontaine Bernard', 'Loyer à Bernard'],
  ['Loyer (Bernadette Fontaine)', 'Loyer (Bernadette)'],
  ['Prêt à Zoé Martin', 'Prêt à Zoé'],
  ['Consultation Dr Rousseau', 'Consultation Dr'],
  ['Cadeau Léa Rousseau', 'Cadeau Léa'],
  ['Cadeau de Thomas Rousseau', 'Cadeau de Thomas'],
  ['Part de Léa-Rousseau', 'Part de Léa'],
  ['Paypal Lea Rousseau', 'Paypal Lea'],
  ['Virement Karim Benali pour les vacances de Zoé', 'Virement Karim'],
  ['Virement permanent Lea Rousseau Pension', 'Virement Lea'],
  ['Virement de Paul de la Plaine', 'Virement de Paul'],
];
for (const [text, want] of HIDE) assert.strictEqual(redact(text), want, text);

// ---------- et ce qui reste lisible, mot pour mot ----------
const KEEP = `Loyer agence Martin Immobilier
Loyer décembre
Loyer studio Lyon
Remboursement SNCF
Remboursement Sécurité sociale
Remboursement Air France
Remboursement Leroy Merlin
Remboursement Yves Rocher
Remboursement billet de train Karim
Remboursement Karim pour la piscine
Remboursements reçus
Prêt étudiant
Cotisation club Lunor
Paypal Spotify
Virement interne
Virements internes
Virement épargne
Virement de Lunor SAS
La Fnac
Air France
Pierre et Vacances
Marie Blachère
Mr Bricolage
Dr Martens
H&M Lyon
E.Leclerc
Boulangerie Paul
Garage Martin
Carrefour City
Le Bistrot des Halles
Tram Saint Paul
Resto Chez Ada
Courses Milou
Cadeaux Noël
Cours de voile
Baby-sitting
Bar/Soirée
Hôtel du 24 au 26 mai`.split('\n');
for (const text of KEEP) assert.strictEqual(redact(text), text, text);

// ---------- une personne connue ailleurs, et un nom que l'utilisateur a donné ----------
const n = new Names();
n.person('VIREMENT A XAVIERINE DUPONTEL PENSION'); // aucun prénom connu : rien n'en reste
n.person('VIREMENT ROUSSEAU LEA');
n.add('Zoé Martin');
assert.strictEqual(n.text('Repas chez Xavierine Dupontel'), 'Repas chez quelqu\'un');
assert.strictEqual(n.text('Repas chez Rousseau Léa puis ZOE MARTIN'), 'Repas chez Lea puis Zoé');
assert.deepStrictEqual(['Zoé Martin', 'Benali Karim', 'Papa', 'Xavierine'].map(firstName), ['Zoé', 'Karim', 'Papa', '']);
assert.strictEqual(wholeName('VIREMENT LUNOR SAS'), '');

// ---------- tous les prénoms connus, dans toutes les formes : jamais le nom de famille ----------
for (const p of FIRST) {
  assert(!COMMON.has(p), `${p} : prénom ou mot courant, pas les deux`);
  for (const text of [`VIREMENT PERMANENT ${p} dupontel pension`, `VIR INST DE dupontel ${p}`, `Remboursement ${p} dupontel`, `Loyer dupontel ${p}`, `Prêt à Mme ${p} dupontel`]) {
    for (const t of [text, text.toUpperCase()]) assert(!/dupontel/i.test(redact(t)), `${t} → ${redact(t)}`);
  }
}
// un texte long ou piégé ne coûte rien
const at = Date.now();
redact('Remboursement ' + 'Karim Benali de la '.repeat(20000));
assert(Date.now() - at < 500);
console.log('private names OK');
