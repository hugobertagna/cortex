// Les abonnements surveillés (lib/subscriptions.js) et le point argent (lib/money-week.js) : ce qui revient vraiment, le 31 du
// mois, le changement d'année, les alertes dites une fois, et surtout ce qui n'en est pas un. Tout est inventé.
const [repo] = require('./env').args;
const path = require('path');
const assert = require('assert');
const S = require(path.join(repo, 'lib', 'subscriptions.js'));

const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
let n = 0;
const fr = (d) => d.split('-').reverse().map((x) => x.slice(-2)).join('.');
// la référence de la banque ne change pas d'une lecture à l'autre
const card = (shop, amount, day) => ({ ref: `c|${shop}|${amount}|${day}`, label: `ACHAT CB ${shop} ${fr(day)} CARTE NUMERO 000`, amount: -amount, paidOn: day, bookedOn: plus(day, 2) });
const direct = (who, amount, day, line = '') => ({ ref: `p|${who}|${amount}|${day}|${line}`, label: `PRELEVEMENT DE ${who} REF : AB12`, amount: -amount, paidOn: null, bookedOn: day });
const wire = (label, amount, day) => ({ ref: `v${++n}`, label, amount, paidOn: null, bookedOn: day });
const spent = (desc, amount, date, more = {}) => ({ id: `e${++n}`, desc, note: '', amount, date, category: 'Loisirs', ...more });
// une banque lue depuis longtemps : un achat quelconque au début, pour que « jamais vu avant » veuille dire quelque chose
const START = card('LIBRAIRIE DU PORT', 14.3, '2026-06-20');
const see = (ops, today, more = {}) => S.watch({ ops: [START, ...ops], today, ...more });
const names = (r) => r.list.map((s) => s.name);
const kinds = (r) => r.alerts.map((a) => a.kind);
const nothing = (ops, today, what, more) => { const r = see(ops, today, more); assert.deepStrictEqual([names(r), kinds(r), r.month.total], [[], [], 0], what); };
const ok = (t) => console.log('ok -', t);

{ // ce qui revient
  const music = ['2026-09-07', '2026-10-07', '2026-11-07', '2026-12-07'].map((d) => card('ZIKMU.COM PARIS', 10.99, d));
  const r = see(music, '2026-12-20');
  assert.deepStrictEqual(r.list.map((s) => [s.price, s.pace, s.on, s.last, s.next, s.late, s.perMonth, s.times]), [[1099, 1, 7, '2026-12-07', '2027-01-07', false, 1099, 1]]);
  assert.deepStrictEqual(r.month, { total: 1099, left: 0, count: 0, late: 0 }, 'rien de plus en décembre');
  assert.deepStrictEqual(see(music, '2027-01-02', { asOf: '2027-01-02' }).month, { total: 1099, left: 1099, count: 1, late: 0 }, 'à venir en janvier');
  assert.deepStrictEqual(see(music, '2027-01-07', { asOf: '2027-01-07' }).month, { total: 1099, left: 1099, count: 1, late: 0 }, 'le jour même aussi');
  // son jour est passé : plus jamais « à venir », que la banque ait été lue depuis (en retard) ou non (on ne sait pas)
  for (const [today, asOf] of [['2027-01-10', '2027-01-10'], ['2027-01-24', '2027-01-03']]) {
    const l = see(music, today, { asOf });
    assert.deepStrictEqual([l.month, l.list[0].late], [{ total: 1099, left: 0, count: 0, late: 1099 }, true], today);
  }
  assert.deepStrictEqual(r.alerts, []);
  assert.deepStrictEqual(names(see(music.slice(0, 2), '2026-10-20')), [], 'deux débits d\'un inconnu ne suffisent pas');
  assert.strictEqual(see(['2026-10-07', '2026-11-07'].map((d) => card('NETFLIX.COM AMSTERDAM', 13.49, d)), '2026-11-20').list.length, 1, 'deux suffisent pour une enseigne qui ne vend que cela');
  ok('un abonnement au mois, son jour, le prochain débit, le changement d\'année');
}
{ // le 31, février, l'année bissextile, un prélèvement décalé par un week-end
  const end = ['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28'].map((d) => card('SALLE KRONO', 24.9, d));
  const r = see(end, '2027-03-02');
  assert.deepStrictEqual(r.list.map((s) => [s.on, s.next, s.pace]), [[31, '2027-03-31', 1]]);
  assert.deepStrictEqual(see(end.slice(0, 4), '2027-02-10').list[0].next, '2027-02-28', 'le 31 de février');
  assert.strictEqual(S.dueAt(2028 * 12 + 1, 31), '2028-02-29');
  const shifted = ['2026-08-05', '2026-09-07', '2026-10-05', '2026-11-05', '2026-12-07'].map((d) => direct('MUTUELLE DES PINS', 31.2, d));
  assert.deepStrictEqual(see(shifted, '2026-12-20').list.map((s) => [s.on, s.next]), [[5, '2027-01-05']]);
  ok('un 31 du mois, février, un débit repoussé au lundi');
}
{ // trimestre et an, grâce aux dépenses d'avant la banque
  const q = [spent('Assurance vélo', 42, '2026-03-15'), spent('Assurance vélo', 42, '2026-06-15')];
  const r = see([direct('ASSURANCE VELO', 42, '2026-09-15'), direct('ASSURANCE VELO', 42, '2026-12-15')], '2026-12-20', { expenses: q });
  assert.deepStrictEqual(r.list.map((s) => [s.name, s.pace, s.next, s.perMonth]), [['Assurance vélo', 3, '2027-03-15', 1400]]);
  const y = see([card('OUTILDESIGN PRO', 59.99, '2026-11-12')], '2026-12-20', { expenses: [spent('Outildesign', 59.99, '2025-11-12', { category: 'Abonnements' })] });
  assert.deepStrictEqual(y.list.map((s) => [s.pace, s.next, s.perMonth]), [[12, '2027-11-12', 500]]);
  const same = see([card('OUTILDESIGN PRO', 59.99, '2026-06-21')], '2026-12-20', { expenses: [spent('Outildesign', 59.99, '2026-06-19')] });
  assert.deepStrictEqual(names(same), [], 'le même achat, vu par la banque et par Mes Dépenses, ne compte qu\'une fois');
  ok('au trimestre et à l\'année, avec les dépenses d\'avant');
}
{ // ce qui n'en est pas un
  const days = (d0, step, count) => Array.from({ length: count }, (_, i) => plus(d0, i * step));
  nothing(days('2026-07-02', 7, 24).map((d, i) => card('SUPERMARCHE U LYON', 20 + (i * 7.13) % 31, d)), '2026-12-20', 'des courses chaque semaine');
  nothing(['2026-08-03', '2026-09-03', '2026-10-04', '2026-11-03'].map((d, i) => card('CARREFOUR CITY', [31.2, 28.9, 31.2, 30][i], d)), '2026-12-01', 'des courses une fois par mois');
  nothing(['2026-09-03', '2026-10-06', '2026-11-02'].map((d) => card('CARREFOUR CITY', 25, d)), '2026-11-20', 'trois fois le même montant au supermarché');
  nothing(days('2026-07-01', 3, 50).map((d) => card('BOULANGERIE DU COIN', 1.2, d)), '2026-12-20', 'la baguette');
  nothing(days('2026-07-06', 14, 12).map((d) => card('CINE LUMIERE', 7.5, d)), '2026-12-20', 'le cinéma deux fois par mois');
  nothing(['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d, i) => direct('GERARD MOULIN', [512.4, 515.1, 509.8, 514, 516.2][i], d)), '2026-12-20', 'un loyer dont les charges varient');
  nothing(['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d, i) => direct('AGENCE SOLEIL LOYER', i < 4 ? 512 : 518, d)), '2026-12-20', 'un loyer révisé');
  const rent = ['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05'].map((d) => direct('GERARD MOULIN', 512, d));
  nothing([...rent, direct('GERARD MOULIN', 519, '2026-12-05')], '2026-12-20', 'un loyer rangé dans « Logement »', { ids: { [rent[0].ref]: 'toit' }, expenses: [spent('Gérard Moulin', 512, '2026-08-05', { id: 'toit', category: 'Logement' })] });
  nothing(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'].map((d) => wire('VIREMENT A MLE LINA DORVAL COURSES', -30, d)), '2026-12-20', 'un virement à un ami');
  nothing(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'].map((d) => wire('VIR PERMANENT EPARGNE', -50, d)), '2026-12-20', 'de l\'épargne');
  nothing(['2026-10-10', '2026-11-10', '2026-12-10'].map((d) => card('ALMA SAS VELOSTORE', 66.33, d)), '2026-12-20', 'un paiement en trois fois');
  nothing(['2026-10-10', '2026-11-10', '2026-12-10'].map((d) => direct('PAYPAL EUROPE SARL', 40, d)), '2026-12-20', 'PayPal sans nom');
  nothing(['2026-10-10', '2026-11-10', '2026-12-10'].map((d) => direct('DGFIP IMPOT', 40, d)), '2026-12-20', 'un impôt');
  nothing([card('COIFFEUR LEON', 22, '2026-09-04'), card('COIFFEUR LEON', 22, '2026-10-09'), card('COIFFEUR LEON', 22, '2026-11-13')], '2026-11-20', 'le coiffeur toutes les cinq semaines');
  ok('courses, loyer, ami, épargne, paiement en trois fois, coiffeur : rien');
}
{ // un prix qui augmente
  const old = ['2026-08-07', '2026-09-07', '2026-10-07', '2026-11-07'].map((d) => card('ZIKMU.COM', 10.99, d));
  const r = see([...old, card('ZIKMU.COM', 12.99, '2026-12-07')], '2026-12-10');
  assert.deepStrictEqual(r.alerts.map((a) => [a.kind, a.before, a.after, a.year, a.day]), [['rise', 1099, 1299, 2400, '2026-12-07']]);
  assert.deepStrictEqual(r.list.map((s) => [s.price, s.next, s.paid.length]), [[1299, '2027-01-07', 5]], 'une seule ligne, au nouveau prix');
  const id = r.alerts[0].id;
  assert.deepStrictEqual(kinds(see([...old, card('ZIKMU.COM', 12.99, '2026-12-07')], '2026-12-10', { seen: [id] })), [], 'vue : plus jamais redite');
  assert.deepStrictEqual(see([...old, card('ZIKMU.COM', 12.99, '2026-12-07'), card('ZIKMU.COM', 12.99, '2027-01-07')], '2027-01-10').alerts.map((a) => a.id), [id], 'la même alerte le mois d\'après');
  assert.deepStrictEqual(kinds(see([...old, card('ZIKMU.COM', 12.99, '2026-12-07')], '2027-01-30', { asOf: '2026-12-10' })), [], 'trop vieux : plus dit');
  assert.deepStrictEqual(kinds(see([...old, card('ZIKMU.COM', 8.99, '2026-12-07')], '2026-12-10')), [], 'une baisse n\'alerte pas');
  assert.deepStrictEqual(kinds(see([...old, card('ZIKMU.COM', 12.99, '2026-12-22')], '2026-12-24')), [], 'un autre achat au même endroit');
  assert.deepStrictEqual(kinds(see([...old, card('ZIKMU.COM', 45, '2026-12-07')], '2026-12-24')), [], 'quatre fois plus cher, une seule fois : pas sûr');
  const phone = ['2026-08-12', '2026-09-12', '2026-10-12', '2026-11-12'].map((d) => direct('FREE MOBILE', 9.99, d));
  const over = see([...phone, direct('FREE MOBILE', 13.4, '2026-12-12')], '2026-12-20');
  assert.deepStrictEqual([kinds(over), over.list.map((s) => [s.price, s.next])], [[], [[999, '2027-01-12']]], 'un hors-forfait');
  assert.deepStrictEqual(kinds(see([...phone, direct('FREE MOBILE', 13.4, '2026-12-12'), direct('FREE MOBILE', 9.99, '2027-01-12')], '2027-01-20')), []);
  assert.deepStrictEqual(kinds(see([...phone, direct('FREE MOBILE', 12.99, '2026-12-12'), direct('FREE MOBILE', 12.99, '2027-01-12')], '2027-01-20')), ['rise'], 'deux fois : une vraie hausse');
  // un magasin où l'on achète aussi autre chose
  const prime = ['2026-08-15', '2026-09-15', '2026-10-15', '2026-11-15'].map((d) => card('AMAZON PRIME', 6.99, d));
  const buys = ['2026-09-02', '2026-10-21', '2026-11-28', '2026-12-15'].map((d, i) => card('AMAZON PMTS', 12.4 + i, d));
  assert.deepStrictEqual([see([...prime, ...buys], '2026-12-20').list.length, kinds(see([...prime, ...buys], '2026-12-20'))], [1, []]);
  ok('un prix qui augmente, dit une fois ; ni un hors-forfait ni un autre achat');
}
{ // un essai devenu payant
  const cheap = [card('CINEFLUX.TV', 1, '2026-10-20'), card('CINEFLUX.TV', 14.99, '2026-11-20')];
  assert.deepStrictEqual(kinds(see(cheap, '2026-11-25')), [], 'un inconnu, un seul vrai prix : on attend');
  const r = see([...cheap, card('CINEFLUX.TV', 14.99, '2026-12-20')], '2026-12-22');
  assert.deepStrictEqual(r.alerts.map((a) => [a.kind, a.before, a.after, a.year]), [['trial', 100, 1499, 17988]]);
  assert.strictEqual(r.list.length, 1);
  assert.deepStrictEqual(kinds(see([card('DEEZER PREMIUM', 0.99, '2026-10-20'), card('DEEZER PREMIUM', 11.99, '2026-11-20')], '2026-11-25')), ['trial'], 'une enseigne d\'abonnement : tout de suite');
  assert.deepStrictEqual(kinds(see([card('KEBAB ROYAL', 1.5, '2026-10-20'), card('KEBAB ROYAL', 9, '2026-11-20')], '2026-12-22')), []);
  const free = [card('DISNEY PLUS', 8.99, '2026-12-01')];
  assert.deepStrictEqual(kinds(see(free, '2026-12-05')), [], 'sans mail d\'essai');
  assert.deepStrictEqual(see(free, '2026-12-05', { trials: [{ m: S.shopKey('Disney Plus'), day: '2026-11-24' }] }).alerts.map((a) => [a.kind, a.before, a.after]), [['trial', 0, 899]]);
  for (const t of ['Votre essai gratuit commence aujourd\'hui', 'Your free trial has started', 'Ton essai prend fin dans 3 jours']) assert(S.isTrial(t), t);
  for (const t of ['1 mois offert pour toi', 'Profite d\'un essai gratuit', 'Essai de fractionné demain', 'Votre commande est partie']) assert(!S.isTrial(t), t);
  ok('un essai gratuit ou à petit prix devenu payant');
}
{ // débité deux fois
  const gym = ['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d) => direct('SALLE KRONO', 29.9, d));
  const r = see([...gym, direct('SALLE KRONO', 29.9, '2026-12-08')], '2026-12-10');
  assert.deepStrictEqual(r.alerts.map((a) => [a.kind, a.after, a.first, a.day]), [['double', 2990, '2026-12-05', '2026-12-08']]);
  assert.deepStrictEqual(r.list.map((s) => [s.times, s.next]), [[1, '2027-01-05']]);
  const back = { ref: 'back', label: 'CREDIT SALLE KRONO', amount: 29.9, paidOn: null, bookedOn: '2026-12-12' };
  assert.deepStrictEqual(kinds(see([...gym, direct('SALLE KRONO', 29.9, '2026-12-08'), back], '2026-12-14')), [], 'déjà remboursé');
  const late = ['2026-08-05', '2026-09-05', '2026-10-05', '2026-12-03', '2026-12-05'].map((d) => direct('SALLE KRONO', 29.9, d));
  assert.deepStrictEqual(kinds(see(late, '2026-12-10')), [], 'le mois manqué rattrapé');
  const two = ['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].flatMap((d) => [direct('FREE MOBILE', 2, d), direct('FREE MOBILE', 2, d, 'b')]);
  const t = see(two, '2026-12-10');
  assert.deepStrictEqual([kinds(t), t.list.map((s) => [s.times, s.perMonth])], [[], [[2, 400]]], 'deux lignes : deux abonnements');
  ok('le même abonnement débité deux fois ; ni un rattrapage ni deux lignes');
}
{ // arrêté, revenu, résilié
  const box = ['2026-07-10', '2026-08-10', '2026-09-10'].map((d) => card('BOX MYSTERE', 15, d));
  assert.deepStrictEqual(names(see(box, '2026-10-15')), [names(see(box, '2026-09-20'))[0]], 'cinq jours de retard : encore là');
  assert.deepStrictEqual(names(see(box, '2026-10-25')), [], 'arrêté : plus compté');
  assert.strictEqual(see(box, '2026-10-25', { asOf: '2026-10-05' }).list.length, 1, 'la banque n\'a pas été lue depuis : on ne sait pas');
  const again = see([...box, card('BOX MYSTERE', 15, '2026-12-10')], '2026-12-12');
  assert.deepStrictEqual(again.alerts.map((a) => [a.kind, a.since, a.day]), [['back', '2026-09-10', '2026-12-10']]);
  assert.strictEqual(again.list.length, 1);
  assert.deepStrictEqual(kinds(see([...box, card('BOX MYSTERE', 15, '2026-11-10')], '2026-11-12')), [], 'un seul mois sauté');
  // avant la banque, un trou peut venir d'une dépense jamais notée
  const older = ['2026-01-10', '2026-02-10', '2026-03-10'].map((d) => spent('Box Mystère', 15, d));
  assert.deepStrictEqual(kinds(see([card('BOX MYSTERE', 15, '2026-07-10')], '2026-07-12', { expenses: older })), [], 'un trou jamais vraiment lu');

  const gym = ['2026-08-05', '2026-09-05', '2026-10-05'].map((d) => direct('SALLE KRONO', 29.9, d));
  const sub = see(gym, '2026-10-12').list[0];
  const gone = { m: S.hash(sub.m), ps: [sub.key], say: 'ended', at: '2026-10-12' };
  const quiet = see(gym, '2026-10-12', { answers: [gone] });
  assert.deepStrictEqual([quiet.list, quiet.ended.length, quiet.alerts, quiet.month.total], [[], 1, [], 0]);
  const more = see([...gym, direct('SALLE KRONO', 29.9, '2026-11-05')], '2026-11-06', { answers: [gone] });
  assert.deepStrictEqual(more.alerts.map((a) => [a.kind, a.after, a.since]), [['again', 2990, '2026-10-12']]);
  assert.deepStrictEqual(kinds(see([...gym, direct('SALLE KRONO', 34.9, '2026-11-05')], '2026-11-06', { answers: [gone] })), ['again'], 'à un autre prix aussi, une seule alerte');
  const not = { ...gone, say: 'not' };
  const no = see([...gym, direct('SALLE KRONO', 34.9, '2026-11-05')], '2026-11-06', { answers: [not] });
  assert.deepStrictEqual([no.list, no.alerts, no.not.length, no.grown.length], [[], [], 1, 1], '« Ce n\'est pas un abonnement » vaut aussi pour le prix d\'après');
  ok('arrêté, revenu, « Je l\'ai résilié », « Ce n\'est pas un abonnement »');
}
{ // ce qui vient, entre deux jours
  const list = [{ key: 'a', name: 'A', price: 500, times: 1, pace: 1, on: 31, next: '2026-12-31' }, { key: 'b', name: 'B', price: 1000, times: 2, pace: 1, on: 3, next: '2027-01-03' }];
  assert.deepStrictEqual(S.comingIn(list, '2026-12-28', '2027-01-03').map((x) => [x.name, x.day, x.price]), [['A', '2026-12-31', 500], ['B', '2027-01-03', 2000]]);
  assert.deepStrictEqual(S.comingIn([{ ...list[0], next: '2026-11-30' }], '2026-12-02', '2026-12-31').map((x) => x.day), ['2026-12-02', '2026-12-31'], 'en retard : attendu maintenant');
  ok('les débits d\'une semaine à cheval sur deux années');
}
console.log('subscriptions : tout est bon');
