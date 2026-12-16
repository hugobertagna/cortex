// Temps de l'accueil : ruban, frise, anneau (public/dash-time.js, pur, partagé page et tests).
const path = require('path');
const assert = require('assert');
process.env.TZ = 'Europe/Paris'; // the hours below are those of a PC in France, whatever the machine running the tests
const [repo] = require('./env').args;
const D = require(path.join(repo, 'public/dash-time.js'));
const at = (d, h) => new Date(2026, 11, d, Math.floor(h), Math.round((h % 1) * 60)).toISOString(); // 10.25 = 10 h 15
const ev = (d, h1, h2, extra = {}) => ({ start: at(d, h1), end: h2 == null ? undefined : at(d, h2), ...extra });
// la journée de l'utilisateur : quatre cours
const day = [ev(16, 8, 10), ev(16, 10.25, 12.25), ev(16, 13.5, 15.5), ev(16, 15.75, 17.75)];
const items = D.timed(day, '2026-12-16');
assert.deepStrictEqual(items.map((i) => [i.start, i.end]), [[8, 10], [10.25, 12.25], [13.5, 15.5], [15.75, 17.75]]);
assert.deepStrictEqual(D.dayRange(items), { from: 8, to: 21 });
assert.deepStrictEqual(D.ribbon(items, { from: 8, to: 21 })[0], { ev: day[0], left: 0, width: 15.38 });
assert.deepStrictEqual(D.ticks({ from: 8, to: 21 }), [8, 10, 12, 14, 16, 18, 20]);
assert.strictEqual(D.phase(items[0], 14 + 10 / 60), 'past');
assert.strictEqual(D.phase(items[2], 14 + 10 / 60), 'cur');
assert.strictEqual(D.phase(items[3], 14 + 10 / 60), '');
// sans fin : une heure ; jour entier : absent
assert.deepStrictEqual(D.timed([ev(16, 9, null), { start: at(16, 0), allDay: true }], '2026-12-16').map((i) => [i.start, i.end]), [[9, 10]]);
// à cheval sur minuit : coupé aux deux jours, la plage s'élargit
const late = ev(19, 22, null); late.end = at(20, 1);
assert.deepStrictEqual(D.timed([late], '2026-12-19').map((i) => [i.start, i.end]), [[22, 24]]);
assert.deepStrictEqual(D.timed([late], '2026-12-20').map((i) => [i.start, i.end]), [[0, 1]]);
assert.deepStrictEqual(D.dayRange(D.timed([late], '2026-12-19')), { from: 8, to: 24 });
assert.deepStrictEqual(D.dayRange(D.timed([ev(22, 7.5, 9)], '2026-12-22')), { from: 7, to: 21 });
// trois en même temps : trois colonnes ; un quatrième après : seul
const sat = [ev(19, 19, 21), ev(19, 19, 21), ev(19, 20, 20.5), ev(19, 21.5, 22)];
const f = D.frieze(D.timed(sat, '2026-12-19'), { from: 8, to: 22 });
assert.deepStrictEqual(f.map((x) => [x.col, x.cols]), [[0, 3], [1, 3], [2, 3], [0, 1]]);
assert.ok(f.every((x) => x.top >= 0 && x.height > 0 && x.top + x.height <= 100));
// l'anneau
const T = [{ done: true, doneAt: '2026-12-16' }, { done: true, doneAt: '2026-12-15' }, { done: false, due: '2026-12-16' }, { done: false, due: '2026-12-10' }, { done: false, due: '2026-12-17' }, { done: false }];
assert.deepStrictEqual(D.ring(T, '2026-12-16'), { done: 1, total: 3 });
assert.deepStrictEqual(D.ring([], '2026-12-16'), { done: 0, total: 0 });
assert.deepStrictEqual(['xc', 'x', 'c', 'none'], [[1, 1], [1, 0], [0, 1], [0, 0]].map(([x, c]) => D.topLayout({ exams: !!x, cards: !!c })));
// le passage à l'heure d'été ne décale rien
assert.deepStrictEqual(D.timed([{ start: new Date(2026, 2, 29, 9).toISOString(), end: new Date(2026, 2, 29, 10).toISOString() }], '2026-03-29').map((i) => [i.start, i.end]), [[9, 10]]);
console.log('dash-time: OK');
