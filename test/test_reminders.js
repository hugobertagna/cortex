// Reminders of this PC: which ones are due (lib/reminders.js, in the PC's local time, summer time included), the
// routes (GET /api/reminders, POST /api/reminders/settings, never from the assistant), and what the page and the
// application need (public/app/reminders.js, electron/). Fake calendars only, never a real service.
process.env.TZ = 'Europe/Paris'; // the hours below are those of a PC in France, whatever the machine running the tests
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const R = require(repo + '/lib/reminders');

assert.strictEqual(new Date(2026, 6, 1).getTimezoneOffset(), -120, 'the time zone of Paris is applied (summer)');
assert.strictEqual(new Date(2026, 0, 1).getTimezoneOffset(), -60, 'the time zone of Paris is applied (winter)');

// ---------- the pure function ----------
const T = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi); // a wall-clock time of Paris
const iso = (d) => d.toISOString();
const ev = (title, start, end, x = {}) => ({ id: `Agenda/Perso/${title} · ${iso(start)}`, uid: x.uid === undefined ? title + '@cal' : x.uid, title, start: iso(start), end: end ? iso(end) : null, allDay: false, location: '', calendar: 'Perso', ...x });
const due = (opts) => R.dueReminders({ events: [], tasks: [], exams: [], holidays: [], settings: {}, ...opts });
const kinds = (list, k) => list.filter((r) => r.kind === k);

// an appointment, 15 minutes before by default
{
  const now = T(2026, 12, 7, 13, 0);
  const list = due({ now, events: [ev('Dentiste', T(2026, 12, 7, 14, 30), T(2026, 12, 7, 15, 0), { location: 'Cabinet du Dr Martin' })] });
  assert.strictEqual(list.length, 1);
  const [r] = list;
  assert.deepStrictEqual([r.kind, r.title, r.body, r.at, r.until], ['event', 'Dentiste', '14:30 – 15:00 · Cabinet du Dr Martin', iso(T(2026, 12, 7, 14, 15)), iso(T(2026, 12, 7, 14, 25))]);
  assert.deepStrictEqual(r.target, { home: true });
  assert.match(r.id, /^ev:[0-9a-f]{10}$/);
  assert.deepStrictEqual(Object.keys(r).sort(), ['at', 'body', 'id', 'kind', 'target', 'title', 'until']);
  // the same reminder: the same id from one call to the next, a few minutes later too, whatever its title became
  const later = due({ now: T(2026, 12, 7, 14, 10), events: [ev('Dentiste (déplacé)', T(2026, 12, 7, 14, 30), null, { uid: 'Dentiste@cal' })] });
  assert.strictEqual(later[0].id, r.id, 'stable id');
  assert.strictEqual(later[0].body, 'À 14:30', 'no end: the hour it begins');
  // missed: 5 minutes late is still shown, 11 minutes late (the PC slept) is not; never after the appointment began
  assert.strictEqual(due({ now: T(2026, 12, 7, 14, 20), events: [ev('Dentiste', T(2026, 12, 7, 14, 30))] }).length, 1);
  assert.strictEqual(due({ now: T(2026, 12, 7, 14, 26), events: [ev('Dentiste', T(2026, 12, 7, 14, 30))] }).length, 0);
  const five = due({ now: T(2026, 12, 7, 14, 26), settings: { before: 5 }, events: [ev('Dentiste', T(2026, 12, 7, 14, 30))] });
  assert.strictEqual(five[0].until, iso(T(2026, 12, 7, 14, 30)), 'until the appointment begins, not after');
  assert.strictEqual(five[0].at, iso(T(2026, 12, 7, 14, 25)));
  // beyond the horizon (24 hours): not yet
  assert.strictEqual(due({ now, settings: { morning: false }, events: [ev('Réunion', T(2026, 12, 8, 14, 30))] }).length, 0);
  assert.deepStrictEqual(kinds(due({ now, events: [ev('Réunion', T(2026, 12, 8, 13, 10))] }), 'event').map((r) => r.title), ['Réunion'], '23 h 55 from now');
  // the choices: 5, 10, 15, 30, 60 minutes, or none
  for (const b of [5, 10, 30, 60]) assert.strictEqual(due({ now, settings: { before: b }, events: [ev('X', T(2026, 12, 7, 15, 0))] })[0].at, iso(new Date(T(2026, 12, 7, 15, 0) - b * 60e3)), `${b} min`);
  assert.deepStrictEqual(due({ now, settings: { before: 0 }, events: [ev('X', T(2026, 12, 7, 15, 0))] }), [], 'aucun rappel');
}

// never an event of the whole day (a birthday, the school holidays)
{
  const now = T(2026, 12, 7, 6, 0);
  assert.deepStrictEqual(due({ now, settings: { morning: false }, events: [ev('Anniversaire de Léa', T(2026, 12, 7), T(2026, 12, 8), { allDay: true })] }), []);
  // one of tomorrow, the evening before: its « 15 min before » (23:45) would be still to come, never given; an
  // appointment of tomorrow at 00:10 is
  const eve = T(2026, 12, 7, 23, 0);
  const birthday = ev('Anniversaire', T(2026, 12, 8), T(2026, 12, 9), { allDay: true });
  assert.deepStrictEqual(kinds(due({ now: eve, settings: { morning: false }, events: [birthday] }), 'event'), [], 'a whole day of tomorrow: none');
  assert.deepStrictEqual(kinds(due({ now: eve, settings: { morning: false, before: 60 }, events: [birthday] }), 'event'), [], 'one hour before either');
  assert.deepStrictEqual(kinds(due({ now: eve, settings: { morning: false }, events: [birthday, ev('Garde', T(2026, 12, 8, 0, 10))] }), 'event').map((r) => r.title), ['Garde']);
}

// a series: one reminder per occurrence, never twice the same occurrence (the same event in two calendars)
{
  const now = T(2026, 12, 7, 7, 0);
  const occ = (h) => ev('Stand-up', T(2026, 12, 7, h, 0), T(2026, 12, 7, h, 15), { uid: 'standup@team', recurring: true, id: `Agenda/Travail/Stand-up ${h}` });
  const list = due({ now, settings: { morning: false }, events: [occ(9), occ(14), { ...occ(9), id: 'Agenda/Autre/Stand-up', calendar: 'Autre' }] });
  assert.strictEqual(list.length, 2, 'two times of the series, the copy of the first once');
  assert.notStrictEqual(list[0].id, list[1].id);
  assert.deepStrictEqual(list.map((r) => r.at), [iso(T(2026, 12, 7, 8, 45)), iso(T(2026, 12, 7, 13, 45))]);
  // no uid (a calendar that gives none): the event's own id
  assert.strictEqual(due({ now, settings: { morning: false }, events: [ev('Sans uid', T(2026, 12, 7, 9), null, { uid: null })] }).length, 1);
}

// the lessons of a timetable (Pronote): none by default, all when asked; a test of the timetable always
{
  const now = T(2026, 12, 7, 7, 0);
  const lessons = [ev('Maths', T(2026, 12, 7, 8), T(2026, 12, 7, 9), { lesson: true }), ev('DS Physique', T(2026, 12, 7, 10), T(2026, 12, 7, 12), { lesson: true, id: 'Agenda/Pronote/DS' })];
  const exams = [{ key: 'event:Agenda/Pronote/DS', event: 'Agenda/Pronote/DS', title: 'DS Physique', date: '2026-12-07', time: lessons[1].start, lesson: true, planned: [] }];
  assert.deepStrictEqual(kinds(due({ now, events: lessons, exams }), 'event').map((r) => r.title), ['DS Physique'], 'not each lesson, but the test');
  assert.deepStrictEqual(kinds(due({ now, events: lessons, exams, settings: { lessons: true } }), 'event').map((r) => r.title), ['Maths', 'DS Physique']);
  const morning = kinds(due({ now, events: lessons, exams }), 'morning')[0];
  assert.strictEqual(morning.title, "Aujourd'hui : DS Physique", 'lessons are not appointments; the test is said');
  const own = ev('Contrôle de maths', T(2026, 12, 7, 14), null, { id: 'Agenda/Perso/CM' });
  const said = kinds(due({ now, events: [own, ev('Dentiste', T(2026, 12, 7, 17))], exams: [{ key: 'event:Agenda/Perso/CM', event: 'Agenda/Perso/CM', title: 'Contrôle de maths', date: '2026-12-07', time: own.start, planned: [] }] }), 'morning')[0];
  assert.strictEqual(said.title, "Aujourd'hui : 1 rendez-vous, contrôle de maths", 'a test of the agenda: said once, as a test');
}

// the summary of the morning: one notification, what the day holds
const DAY = '2026-12-25';
const task = (text, dueDay, x = {}) => ({ text, due: dueDay, done: false, kind: 'task', subject: null, note: 'Tâches', line: Math.floor(Math.random() * 1e6), raw: '- [ ] ' + text, ...x });
{
  const now = T(2026, 12, 25, 6, 0);
  const events = [
    ev('Réveillon chez mamie', T(2026, 12, 25, 12, 0), T(2026, 12, 25, 15, 0)), ev('Cinéma', T(2026, 12, 25, 18, 30)), ev('Vacances', T(2026, 12, 19), T(2027, 1, 4), { allDay: true }),
    ev('Hier', T(2026, 12, 24, 18, 0)),
  ];
  const tasks = [
    task('DM de maths', DAY, { kind: 'devoir', subject: 'Maths', note: 'Devoirs', line: 4 }), task('Exposé histoire', DAY, { kind: 'devoir', subject: 'Histoire', note: 'Devoirs', line: 8 }),
    task('Réviser : Contrôle de SVT', DAY, { kind: 'devoir', subject: 'SVT', note: 'Devoirs', line: 12 }),
    task('Contrôle de maths', DAY, { kind: 'devoir', subject: 'Maths', note: 'Devoirs', line: 5 }), // the test itself: said as a test, not as homework
    task('Acheter du pain', DAY), task('Appeler la banque', '2026-12-20'), task('Payer la cantine', '2026-12-22'),
    task('Déjà fait', DAY, { done: true }), task('Plus tard', '2026-12-28'), task('Sans date', null),
  ];
  const exams = [{ key: 'task:Devoirs#5:0123456789', note: 'Devoirs', title: 'Contrôle de maths', date: DAY, time: null, subject: 'Maths', planned: [] }];
  const holidays = [{ date: DAY, name: 'Noël' }];
  const list = due({ now, events, tasks, exams, holidays, settings: { before: 0 } });
  assert.strictEqual(list.length, 1, 'one notification for the morning');
  const [m] = list;
  assert.strictEqual(m.title, "Aujourd'hui : 2 rendez-vous, 2 devoirs à rendre, 1 révision, 1 tâche, 2 tâches en retard, contrôle de maths, jour férié (Noël)");
  assert.strictEqual(m.body, '12:00 Réveillon chez mamie, 18:30 Cinéma\nÀ rendre : DM de maths, Exposé histoire\nEn retard : Appeler la banque, Payer la cantine');
  assert.deepStrictEqual([m.id, m.kind, m.at, m.until, m.target], ['morning:2026-12-25', 'morning', iso(T(2026, 12, 25, 7, 30)), iso(T(2026, 12, 25, 12, 0)), { home: true }]);
  // its hour; still shown late in the morning (the PC woke up at 11:00), not in the afternoon
  assert.strictEqual(due({ now, events, tasks, settings: { morningAt: '06:45' } }).find((r) => r.kind === 'morning').at, iso(T(2026, 12, 25, 6, 45)));
  assert.strictEqual(kinds(due({ now: T(2026, 12, 25, 11, 0), events, tasks }), 'morning')[0].id, 'morning:2026-12-25');
  const afternoon = kinds(due({ now: T(2026, 12, 25, 12, 1), events, tasks }), 'morning');
  assert.deepStrictEqual(afternoon.map((r) => r.id), ['morning:2026-12-26'], 'too late for today; tomorrow\'s comes');
  assert.strictEqual(afternoon[0].title, "Aujourd'hui : 7 tâches en retard", 'tomorrow, what will be late if not ticked');
  // a long list is cut
  const many = Array.from({ length: 6 }, (_, i) => task('Devoir ' + i, DAY, { kind: 'devoir' }));
  assert.strictEqual(due({ now, tasks: many }).find((r) => r.kind === 'morning').body, 'À rendre : Devoir 0, Devoir 1, Devoir 2…');
  // the same appointment in two calendars: one reminder, and counted once in the morning
  const copy = (cal) => ev('Dentiste', T(2026, 12, 8, 9, 0), null, { uid: 'dentiste@cal', id: `Agenda/${cal}/x`, calendar: cal });
  const both = due({ now: T(2026, 12, 8, 7, 0), events: [copy('Perso'), copy('Travail'), ev('Banque', T(2026, 12, 8, 11, 0))] });
  assert.deepStrictEqual(kinds(both, 'event').map((r) => r.title), ['Dentiste', 'Banque']);
  assert.deepStrictEqual(kinds(both, 'morning').map((r) => [r.title, r.body]), [["Aujourd'hui : 2 rendez-vous", '09:00 Dentiste, 11:00 Banque']]);
}
// an empty day: nothing (no task, events of other days, a done task)
{
  const now = T(2026, 12, 9, 6, 0);
  const quiet = due({ now, events: [ev('Demain', T(2026, 12, 10, 18, 0))], tasks: [task('Fait', '2026-12-09', { done: true }), task('Plus tard', '2026-12-15')], holidays: [{ date: '2026-12-25', name: 'Noël' }] });
  assert.deepStrictEqual(kinds(quiet, 'morning'), [], 'nothing when the day is empty');
  assert.deepStrictEqual(kinds(due({ now, holidays: [{ date: '2026-12-09', name: 'Test' }] }), 'morning').map((r) => r.title), ["Aujourd'hui : jour férié (Test)"]);
}

// the eve of a test: « Demain : contrôle de maths », with the revisions not ticked
{
  const now = T(2026, 12, 9, 12, 0);
  const exam = { key: 'task:Devoirs#5:0123456789', note: 'Devoirs', title: 'Contrôle de maths', date: '2026-12-10', time: null, subject: 'Maths', planned: ['2026-12-07', '2026-12-09'] };
  const exams = [{ ...exam, unticked: 1 }]; // examsAhead's count of its revisions not ticked
  const rev = (d, done) => task('Réviser : Contrôle de maths', d, { kind: 'devoir', subject: 'Maths', note: 'Devoirs', done });
  let list = kinds(due({ now, exams, tasks: [rev('2026-12-07', true), rev('2026-12-09', false)] }), 'eve');
  assert.strictEqual(list.length, 1);
  assert.deepStrictEqual([list[0].id, list[0].title, list[0].body, list[0].at, list[0].until], ['eve:2026-12-09', 'Demain : contrôle de maths', 'Réviser : 1 révision pas encore cochée', iso(T(2026, 12, 9, 18, 0)), iso(T(2026, 12, 9, 18, 10))]);
  assert.deepStrictEqual(list[0].target, { note: 'Devoirs' }, 'a homework: its note');
  list = kinds(due({ now, exams: [{ ...exam, unticked: 0 }], tasks: [rev('2026-12-07', true), rev('2026-12-09', true)] }), 'eve');
  assert.strictEqual(list[0].body, '', 'all revised: no « Réviser »');
  assert.strictEqual(kinds(due({ now, exams, settings: { eveAt: '20:15' } }), 'eve')[0].at, iso(T(2026, 12, 9, 20, 15)));
  // two tests of the agenda: their hours; the home page
  const two = [{ key: 'event:a', event: 'a', title: 'DS Physique', date: '2026-12-10', time: iso(T(2026, 12, 10, 8)), planned: [] }, { key: 'event:b', event: 'b', title: 'Interro anglais', date: '2026-12-10', time: iso(T(2026, 12, 10, 14)), planned: [] }];
  const e2 = kinds(due({ now, exams: two }), 'eve')[0];
  assert.deepStrictEqual([e2.title, e2.body, e2.target], ['Demain : DS Physique, interro anglais', 'DS Physique à 08:00, Interro anglais à 14:00', { home: true }]);
  assert.strictEqual(kinds(due({ now, exams: [two[0]] }), 'eve')[0].body, 'À 08:00');
  // missed by more than 10 minutes: gone; a test the day after tomorrow: not tonight
  assert.deepStrictEqual(kinds(due({ now: T(2026, 12, 9, 18, 11), exams }), 'eve'), []);
  assert.deepStrictEqual(kinds(due({ now: T(2026, 12, 8, 12, 0), exams }), 'eve'), []);
}

// the revisions of the eve: those examsAhead ties to the test of tomorrow, never one of another test of the same
// subject due the same day (forVault on a folder of notes: the real tie of lib/school.js)
{
  const { Vault } = require(repo + '/lib/vault');
  const eveOf = (lines) => {
    const root = fs.mkdtempSync(path.join(scratch, 'rem-eve-'));
    fs.writeFileSync(path.join(root, 'Devoirs.md'), '# Devoirs\n\n' + lines.join('\n') + '\n');
    const vault = new Vault(root).scan();
    return R.forVault(vault, { accounts: [], settings: { morning: false, before: 0 }, now: T(2026, 12, 9, 12, 0) }).filter((r) => r.kind === 'eve');
  };
  const tests = ['- [ ] Contrôle de géométrie #devoir #maths 📅 2026-12-10', '- [ ] Interro de calcul #devoir #maths 📅 2026-12-11'];
  const other = '- [ ] Réviser : Interro de calcul #devoir #maths 📅 2026-12-09';
  let e = eveOf([...tests, '- [x] Réviser : Contrôle de géométrie #devoir #maths 📅 2026-12-09 ✅ 2026-12-09', other]);
  assert.deepStrictEqual(e.map((r) => [r.title, r.body]), [['Demain : contrôle de géométrie', '']], 'the revision of the Interro is not for tomorrow\'s test');
  e = eveOf([...tests, '- [ ] Réviser : Contrôle de géométrie #devoir #maths 📅 2026-12-07', '- [ ] Réviser : Contrôle de géométrie #devoir #maths 📅 2026-12-09', other]);
  assert.deepStrictEqual(e.map((r) => r.body), ['Réviser : 2 révisions pas encore cochées']);
}

// the settings switched off
{
  const now = T(2026, 12, 9, 6, 0);
  const input = { now, events: [ev('Dentiste', T(2026, 12, 9, 10))], tasks: [task('DM', '2026-12-09', { kind: 'devoir' })], exams: [{ key: 'event:a', event: 'a', title: 'DS', date: '2026-12-10', planned: [] }] };
  assert.deepStrictEqual(due(input).map((r) => r.kind).sort(), ['eve', 'event', 'morning']);
  assert.deepStrictEqual(due({ ...input, settings: { on: false } }), [], '« Me prévenir » off: nothing at all');
  assert.deepStrictEqual(due({ ...input, settings: { morning: false } }).map((r) => r.kind).sort(), ['eve', 'event']);
  assert.deepStrictEqual(due({ ...input, settings: { eve: false } }).map((r) => r.kind).sort(), ['event', 'morning']);
  assert.deepStrictEqual(due({ ...input, settings: { before: 0 } }).map((r) => r.kind).sort(), ['eve', 'morning']);
  assert.deepStrictEqual(due({ ...input, settings: { before: 7, morningAt: 'midi', on: 'non' } }).map((r) => r.kind).sort(), ['eve', 'event', 'morning'], 'a stored value that is not valid: the default');
}

// summer time: 29 March 2026 (2:00 → 3:00) and 25 October 2026 (3:00 → 2:00), wall-clock hours kept
{
  const exams = [{ key: 'event:a', event: 'a', title: 'Contrôle de maths', date: '2026-03-30', planned: [] }];
  const spring = due({ now: T(2026, 3, 28, 12, 0), tasks: [task('A', '2026-03-29'), task('B', '2026-03-28')], exams: [{ ...exams[0], date: '2026-03-29' }] });
  assert.strictEqual(spring.find((r) => r.id === 'eve:2026-03-28').at, '2026-03-28T17:00:00.000Z', '18:00 in winter time');
  assert.strictEqual(spring.find((r) => r.id === 'morning:2026-03-29').at, '2026-03-29T05:30:00.000Z', '7:30 in summer time, the day it changes');
  assert.strictEqual(due({ now: T(2026, 3, 27, 12, 0), tasks: [task('A', '2026-03-28')] }).find((r) => r.id === 'morning:2026-03-28').at, '2026-03-28T06:30:00.000Z', 'the day before: winter');
  // an appointment just after the jump: 15 minutes before, in real time (01:55 winter time, not a missing 02:55)
  const night = due({ now: T(2026, 3, 29, 1, 0), settings: { morning: false }, events: [ev('Train de nuit', T(2026, 3, 29, 3, 10))] });
  assert.strictEqual(night[0].at, '2026-03-29T00:55:00.000Z');
  assert.strictEqual(new Date(night[0].at).getHours(), 1);
  // a time of the night that does not exist that day (02:30): given at 03:30, never lost
  const gap = due({ now: T(2026, 3, 28, 12, 0), settings: { eveAt: '02:30' }, exams: [{ ...exams[0], date: '2026-03-30' }] });
  assert.strictEqual(gap.find((r) => r.id === 'eve:2026-03-29').at, '2026-03-29T01:30:00.000Z');
  // 25 October: 7:30 is 06:30 UTC (winter), the day before 05:30 UTC (summer); 02:30 happens twice: two appointments
  const autumn = due({ now: T(2026, 10, 24, 12, 0), tasks: [task('A', '2026-10-25')] });
  assert.strictEqual(autumn.find((r) => r.id === 'morning:2026-10-25').at, '2026-10-25T06:30:00.000Z');
  assert.strictEqual(due({ now: T(2026, 10, 23, 12, 0), tasks: [task('A', '2026-10-24')] }).find((r) => r.id === 'morning:2026-10-24').at, '2026-10-24T05:30:00.000Z');
  const first = new Date('2026-10-25T00:30:00Z'); const second = new Date('2026-10-25T01:30:00Z'); // both « 02:30 » on the wall
  const twice = due({ now: new Date('2026-10-24T23:00:00Z'), settings: { morning: false }, events: [ev('Ronde', first, null, { uid: 'ronde' }), ev('Ronde', second, null, { uid: 'ronde' })] });
  assert.deepStrictEqual(twice.map((r) => r.at), ['2026-10-25T00:15:00.000Z', '2026-10-25T01:15:00.000Z']);
  assert.notStrictEqual(twice[0].id, twice[1].id);
  assert.deepStrictEqual(twice.map((r) => r.body), ['À 02:30', 'À 02:30']);
  // the horizon is 24 real hours, 25 wall-clock hours that night
  assert.ok(due({ now: T(2026, 10, 24, 12, 0), settings: { morning: false }, events: [ev('Midi', T(2026, 10, 25, 11, 10))] }).length === 1);
  assert.ok(due({ now: T(2026, 10, 24, 12, 0), settings: { morning: false }, events: [ev('Midi', T(2026, 10, 25, 11, 20))] }).length === 0);
}

// the settings: checked one by one
{
  assert.deepStrictEqual(R.settingsOf(undefined), { on: true, before: 15, lessons: false, morning: true, morningAt: '07:30', eve: true, eveAt: '18:00', weekly: false, weeklyAt: '18:00' });
  assert.deepStrictEqual(R.settingsOf({ before: 30, eveAt: '19:45', on: 'oui', __proto__: { on: false } }), { ...R.DEFAULTS, before: 30, eveAt: '19:45' });
  assert.deepStrictEqual(R.validate({ before: 60, lessons: true }, { morningAt: '06:00' }), { ...R.DEFAULTS, before: 60, lessons: true, morningAt: '06:00' }, 'a change keeps the rest');
  for (const bad of [{ before: 7 }, { before: '15' }, { morningAt: '7:30' }, { morningAt: '24:00' }, { eveAt: '18:60' }, { on: 'oui' }, { lessons: 1 }, { volume: 3 }, { constructor: 1 }, [], null, 'on'])
    assert.throws(() => R.validate(bad, {}), Error, JSON.stringify(bad));
}

// ---------- the routes: a fake calendar and a fake timetable, the real clock ----------
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const icsT = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const cal = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//FR\r\n${body}END:VCALENDAR\r\n`;
const vevent = (uid, start, mins, summary, extra = '') => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${icsT(start)}\r\nDTEND:${icsT(new Date(start.getTime() + mins * 60e3))}\r\nSUMMARY:${summary}\r\n${extra}END:VEVENT\r\n`;
const START = Date.now(); // one start for all: the minute may change during the test
const soon = (h) => { const d = new Date(START + h * 3600e3); d.setSeconds(0, 0); return d; };
const PERSO = cal(vevent('dentiste', soon(2), 30, 'Dentiste', 'LOCATION:Cabinet\r\n') + vevent('standup', soon(3), 15, 'Stand-up', 'RRULE:FREQ=HOURLY;COUNT=3\r\n')
  + `BEGIN:VEVENT\r\nUID:jour\r\nDTSTART;VALUE=DATE:${icsT(soon(0)).slice(0, 8)}\r\nDTEND;VALUE=DATE:${icsT(soon(48)).slice(0, 8)}\r\nSUMMARY:Toute la journée\r\nEND:VEVENT\r\n`);
const PRONOTE = cal(vevent('cours', soon(4), 55, 'Maths'));
const fake = http.createServer((req, res) => {
  const body = req.url === '/perso.ics' ? PERSO : req.url.startsWith('/lycee/pronote/') ? PRONOTE : null;
  res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/calendar' });
  res.end(body || 'introuvable');
});

(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  const root = fs.mkdtempSync(path.join(scratch, 'rem-'));
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const api = async (p, method = 'GET', body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: method === 'GET' ? {} : { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const until = async (fn, what) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error('attendu : ' + what); };
  try {
    // nothing connected: the default setting, no reminder yet
    // no public holiday: on 25 December (and the eve of one) a morning reminder would be there with nothing connected
    assert.strictEqual((await api('/api/school', 'POST', { holidays: 'none' })).status, 200);
    let g = await api('/api/reminders');
    assert.deepStrictEqual([g.status, g.settings, g.reminders], [200, R.DEFAULTS, []]);
    assert.ok(!Number.isNaN(Date.parse(g.now)));

    await api('/api/accounts', 'POST', { type: 'ics', url: base + '/perso.ics', label: 'Perso' });
    await api('/api/accounts', 'POST', { type: 'ics', url: base + '/lycee/pronote/ical/x.ics', label: 'Pronote' });
    g = await until(async () => { const x = await api('/api/reminders'); return x.reminders.filter((r) => r.kind === 'event').length >= 4 ? x : null; }, 'the reminders of the calendar');
    const evs = g.reminders.filter((r) => r.kind === 'event');
    assert.deepStrictEqual(evs.map((r) => r.title), ['Dentiste', 'Stand-up', 'Stand-up', 'Stand-up'], 'each time of the series, never the whole day, never the lesson');
    assert.strictEqual(new Set(evs.map((r) => r.id)).size, 4);
    assert.strictEqual(evs[0].at, new Date(soon(2).getTime() - 15 * 60e3).toISOString());
    assert.match(evs[0].body, / · Cabinet$/);
    for (const r of g.reminders) {
      assert.deepStrictEqual(Object.keys(r).sort(), ['at', 'body', 'id', 'kind', 'target', 'title', 'until']);
      assert.ok(Date.parse(r.at) <= Date.now() + 24 * 3600e3 + 60e3 && Date.parse(r.until) >= Date.now() - 60e3, 'the next 24 hours');
    }
    assert.deepStrictEqual((await api('/api/reminders')).reminders.map((r) => r.id), g.reminders.map((r) => r.id), 'the same ids from one call to the next');

    // a homework of today: the summary of the morning (shown while it is the morning), its note on a click of the eve
    const td = ymd(new Date());
    const tomorrow = ymd(new Date(Date.now() + 864e5));
    await api('/api/tasks', 'POST', { text: 'DM de maths', kind: 'devoir', subject: 'Maths', due: td });
    await api('/api/tasks', 'POST', { text: 'Contrôle de SVT', kind: 'devoir', subject: 'SVT', due: tomorrow });
    g = await api('/api/reminders');
    const morning = g.reminders.find((r) => r.kind === 'morning');
    if (new Date().getHours() < 12) assert.ok(morning && morning.id === 'morning:' + td && /1 devoir à rendre/.test(morning.title), 'this morning');
    else assert.ok(morning && morning.id === 'morning:' + tomorrow && /contrôle de SVT/.test(morning.title), 'tomorrow morning');
    const eve = g.reminders.find((r) => r.kind === 'eve');
    if (new Date().getHours() < 18 || (new Date().getHours() === 18 && new Date().getMinutes() < 10)) {
      assert.deepStrictEqual([eve.id, eve.title, eve.target], ['eve:' + td, 'Demain : contrôle de SVT', { note: 'Devoirs' }]);
    } else assert.ok(!eve || eve.id !== 'eve:' + td, 'tonight\'s is over');

    // the setting: never the assistant, every value checked, kept in the local data of this PC
    assert.strictEqual((await api('/api/reminders/settings', 'POST', { on: false }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'never the assistant');
    for (const bad of [{ before: 7 }, { morningAt: '7h30' }, { eveAt: '25:00' }, { on: 'non' }, { lessons: 'oui' }, { inconnu: true }, [1]]) {
      const r = await api('/api/reminders/settings', 'POST', bad);
      assert.strictEqual(r.status, 400, JSON.stringify(bad));
      assert.ok(r.error, 'said why');
    }
    const bin = await fetch(srv.url + '/api/reminders/settings', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{pas du json' });
    assert.strictEqual(bin.status, 400);
    assert.strictEqual((await fetch(srv.url + '/api/reminders/settings', { method: 'POST', body: '{}' })).status, 403, 'no X-Cortex: refused like every write');
    assert.deepStrictEqual((await api('/api/reminders')).settings, R.DEFAULTS, 'nothing kept from a refused change');
    const on = await api('/api/reminders/settings', 'POST', { lessons: true, before: 30 });
    assert.deepStrictEqual([on.status, on.settings.lessons, on.settings.before], [200, true, 30]);
    assert.ok(on.reminders.some((r) => r.title === 'Maths'), 'each lesson when asked');
    assert.strictEqual(on.reminders.find((r) => r.title === 'Dentiste').at, new Date(soon(2).getTime() - 30 * 60e3).toISOString());
    const stored = JSON.parse(fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(root), 'settings.json'), 'utf8'));
    assert.deepStrictEqual(stored.reminders, on.settings, 'in settings.json of this PC');
    assert.ok(!fs.readdirSync(root).some((f) => /settings|remind/i.test(f)), 'never in the folder of notes');
    const off = await api('/api/reminders/settings', 'POST', { on: false });
    assert.deepStrictEqual([off.settings.on, off.settings.before, off.reminders], [false, 30, []], '« Me prévenir » off');
    assert.deepStrictEqual((await api('/api/reminders')).reminders, []);
    await api('/api/reminders/settings', 'POST', { ...R.DEFAULTS });
    assert.deepStrictEqual((await api('/api/reminders')).settings, R.DEFAULTS);

    // shown once for every page of this PC: the server keeps the ids (another tab, the application and a browser)
    const before = (await api('/api/reminders')).reminders;
    const dent = before.find((r) => r.title === 'Dentiste');
    const shownAt = (id, h = {}) => api('/api/reminders/shown', 'POST', { id }, h);
    assert.strictEqual((await shownAt(dent.id, { 'X-Cortex-Chat': 'c1' })).status, 403, 'never the assistant');
    for (const bad of [undefined, 'ev:zz', 'Dentiste', 'morning:demain', 'ev:0123456789/..', ['ev:0123456789'], 'x'.repeat(2000)]) assert.strictEqual((await shownAt(bad)).status, 400, JSON.stringify(bad));
    assert.strictEqual((await fetch(srv.url + '/api/reminders/shown', { method: 'POST', body: JSON.stringify({ id: dent.id }) })).status, 403, 'no X-Cortex: refused');
    assert.deepStrictEqual(await shownAt(dent.id), { status: 200, first: true }, 'the first page shows it');
    assert.deepStrictEqual(await shownAt(dent.id), { status: 200, first: false }, 'another page: not twice');
    assert.deepStrictEqual((await api('/api/reminders')).reminders.map((r) => r.id), before.filter((r) => r !== dent).map((r) => r.id), 'a page reloaded does not get it back');
    assert.strictEqual((await shownAt('morning:' + td)).first, true);
    const kept = JSON.parse(fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(root), 'reminders-shown.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(kept).sort(), [dent.id, 'morning:' + td].sort(), 'in the local data of this PC');
    assert.ok(!fs.readdirSync(root).some((f) => /remind/i.test(f)), 'never in the folder of notes');
  } finally {
    await srv.close?.();
  }

  // Cortex started again on another port (4747 taken: the page has another origin, another localStorage): the
  // reminders shown before stay shown
  {
    const again = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
    try {
      const shown = JSON.parse(fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(root), 'reminders-shown.json'), 'utf8'));
      const ids = (await (await fetch(again.url + '/api/reminders')).json()).reminders.map((r) => r.id);
      assert.ok(ids.length && !ids.some((id) => shown[id]), 'not given again');
      const r = await fetch(again.url + '/api/reminders/shown', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: Object.keys(shown)[0] }) });
      assert.strictEqual((await r.json()).first, false, 'not shown twice');
    } finally {
      await again.close?.();
    }
  }
  // the ids shown: per folder of notes (its own local data), 48 hours, shared by two Cortex of the same folder
  {
    const { dataDir } = require(repo + '/lib/items');
    const t = Date.parse('2026-12-07T07:30:00Z');
    const a = new R.Shown(dataDir(path.join(scratch, 'rem-a')));
    const b = new R.Shown(dataDir(path.join(scratch, 'rem-a')));
    const other = new R.Shown(dataDir(path.join(scratch, 'rem-b')));
    assert.deepStrictEqual([a.claim('morning:2026-12-07', t), b.claim('morning:2026-12-07', t + 1000), other.claim('morning:2026-12-07', t + 2000)], [true, false, true], 'the same folder: once; another folder: its own morning');
    assert.strictEqual(a.claim('morning:2026-12-07', t + R.KEEP - 1000), false);
    assert.strictEqual(a.claim('morning:2026-12-07', t + R.KEEP + 1000), true, 'forgotten after 48 hours');
    assert.strictEqual(R.KEEP, 48 * 3600e3);
    // the local data cannot be written: kept in memory. Claimed now, since unshown reads the clock: a fixed date
    // would be forgotten 48 hours after it (the test failed from 2026-12-09 on)
    const mem = new R.Shown(null);
    const now = Date.now();
    assert.deepStrictEqual([mem.claim('eve:2026-12-07', now), mem.claim('eve:2026-12-07', now)], [true, false]);
    assert.deepStrictEqual(R.unshown([{ id: 'eve:2026-12-07' }, { id: 'eve:2026-12-08' }], mem).map((r) => r.id), ['eve:2026-12-08']);
  }

  // ---------- mode serveur: a phone has no reminders, and does not set them ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'rem-remote-'));
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
  const rsrv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const rbase = `http://127.0.0.1:${rsrv.port}`;
  const post = (p, body, h = {}) => fetch(rbase + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) });
  try {
    assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur' })).status, 200);
    const login = await post('/api/auth/login', { password: 'mot de passe du serveur' }, far);
    assert.strictEqual(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const r = await (await fetch(rbase + '/api/reminders', { headers: { ...far, Cookie: cookie } })).json();
    assert.deepStrictEqual([r.remote, r.reminders], [true, []]);
    assert.strictEqual((await post('/api/reminders/settings', { on: false }, { ...far, Cookie: cookie })).status, 403);
    assert.strictEqual((await post('/api/reminders/shown', { id: 'morning:2026-12-07' }, { ...far, Cookie: cookie })).status, 403);
    assert.strictEqual((await (await fetch(rbase + '/api/reminders')).json()).remote, undefined, 'on the PC itself: its reminders');

    // ---------- the application of a PC whose window shows this server (?app=1): the reminders and their setting ----------
    const mine = { ...far, Cookie: cookie };
    const app = async (q = '') => { const x = await fetch(rbase + '/api/reminders?app=1' + q, { headers: mine }); return { status: x.status, ...(await x.json()) }; };
    const eveOf = (tz) => { // the test of tomorrow, seen from a zone: its eve at 18:00 there
      const d = new Intl.DateTimeFormat('en-CA', { timeZone: tz, dateStyle: 'short' });
      return { today: d.format(new Date()), tomorrow: d.format(new Date(Date.now() + 864e5)) };
    };
    for (const tz of ['Europe/Paris', 'America/Montreal', 'Asia/Tokyo']) await post('/api/tasks', { text: 'Contrôle ' + tz.split('/')[1], kind: 'devoir', subject: 'SVT', due: eveOf(tz).tomorrow });
    const hourThere = (iso, tz) => new Date(iso).toLocaleTimeString('fr-FR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    const was = [new Date(2026, 11, 22, 7, 30).toISOString(), process.env.TZ, new Date(Date.UTC(2026, 6, 1)).toLocaleTimeString('fr-FR')];
    for (const tz of ['Europe/Paris', 'America/Montreal', 'Asia/Tokyo']) {
      const g = await app('&tz=' + encodeURIComponent(tz));
      assert.deepStrictEqual([g.status, g.remote, g.app], [200, undefined, true], tz);
      const m = g.reminders.filter((x) => x.kind === 'morning');
      const e = g.reminders.filter((x) => x.kind === 'eve');
      assert.ok(m.length + e.length, tz + ' : un rappel');
      for (const x of m) assert.strictEqual(hourThere(x.at, tz), '07:30', tz + ' : 7:30 à l\'horloge de ce PC');
      for (const x of e) assert.strictEqual(hourThere(x.at, tz), '18:00', tz);
      assert.deepStrictEqual([new Date(2026, 11, 22, 7, 30).toISOString(), process.env.TZ, new Date(Date.UTC(2026, 6, 1)).toLocaleTimeString('fr-FR')], was, 'le serveur garde son heure');
    }
    for (const bad of ['Nulle/Part', '../etc/passwd', ':/etc/localtime', 'x'.repeat(200), '']) assert.strictEqual((await app('&tz=' + encodeURIComponent(bad))).status, 200, 'zone inconnue : celle du serveur');
    // the setting, by the application only: the phone, a browser and the assistant stay refused
    const ap = (body, h = {}) => post('/api/reminders/settings?app=1&tz=Asia%2FTokyo', body, { ...mine, ...h });
    assert.strictEqual((await ap({ on: false }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'never the assistant');
    assert.strictEqual((await fetch(rbase + '/api/reminders/settings?app=1', { method: 'POST', headers: far, body: '{}' })).status, 401, 'no session');
    assert.strictEqual((await ap({ before: 7 })).status, 400);
    const setTo = await (await ap({ eveAt: '20:15' })).json();
    assert.strictEqual(setTo.settings.eveAt, '20:15');
    for (const x of setTo.reminders.filter((y) => y.kind === 'eve')) assert.strictEqual(hourThere(x.at, 'Asia/Tokyo'), '20:15');
    assert.deepStrictEqual((await (await ap({ on: false })).json()).reminders, []);
    assert.deepStrictEqual((await app()).reminders, [], 'coupés');
    await ap({ ...R.DEFAULTS });
    // what this server's own page showed never hides it from a PC: each PC keeps its own list
    const one = (await app()).reminders[0];
    assert.strictEqual((await post('/api/reminders/shown', { id: one.id })).status, 200);
    assert.ok((await app()).reminders.some((x) => x.id === one.id));
    assert.strictEqual((await post('/api/reminders/shown?app=1', { id: one.id }, mine)).status, 403, 'montrés : gardés par le PC, pas par le serveur');
    const phone = await (await fetch(rbase + '/api/reminders', { headers: mine })).json();
    assert.deepStrictEqual([phone.remote, phone.reminders], [true, []], 'le téléphone : comme avant');
  } finally {
    await rsrv.close?.();
  }

  // ---------- a PC whose window shows the server (CORTEX_SENSOR): its own Cortex has no calendar, it reminds of nothing ----------
  {
    process.env.CORTEX_SENSOR = '1';
    const root2 = fs.mkdtempSync(path.join(scratch, 'rem-sensor-'));
    const s = await require(repo + '/server').startServer({ vaultDir: root2, port: 0, log: () => {} });
    delete process.env.CORTEX_SENSOR;
    try {
      const h = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
      await fetch(s.url + '/api/tasks', { method: 'POST', headers: h, body: JSON.stringify({ text: 'Contrôle de SVT', kind: 'devoir', subject: 'SVT', due: ymd(new Date(Date.now() + 864e5)) }) });
      const g = await (await fetch(s.url + '/api/reminders')).json();
      assert.deepStrictEqual([g.elsewhere, g.reminders], [true, []], 'les rappels viennent du serveur');
      assert.strictEqual((await fetch(s.url + '/api/reminders/settings', { method: 'POST', headers: h, body: '{"on":false}' })).status, 409, 'ils se règlent là-bas');
      const claim = async () => (await (await fetch(s.url + '/api/reminders/shown', { method: 'POST', headers: h, body: '{"id":"morning:2026-12-07"}' })).json()).first;
      assert.deepStrictEqual([await claim(), await claim()], [true, false], 'mais il retient ceux que l\'application montre');
    } finally { await s.close?.(); }
  }

  // ---------- the page and the application ----------
  const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');
  const html = read('public/index.html');
  const order = [...html.matchAll(/<script src="\/app\/([\w-]+)\.js"><\/script>/g)].map((m) => m[1]);
  assert.ok(order.indexOf('prefs') < order.indexOf('reminders') && order.indexOf('reminders') < order.indexOf('boot'), 'reminders.js after prefs.js (onPrefsOpen), before boot.js');
  assert.ok(html.includes('id="prefsReminders"'), 'its section of Réglages');
  const page = read('public/app/reminders.js');
  for (const id of ['remOn', 'remBefore', 'remLessons', 'remMorning', 'remMorningAt', 'remEve', 'remEveAt', 'remWeekly', 'remWeeklyAt', 'remTry', 'remAllow', 'remPerm', 'remTitle']) assert.ok(page.includes(`id="${id}"`), id);
  // the permission of a browser: asked by the button « Activer » only, never by the page itself
  assert.strictEqual(page.match(/requestPermission/g).length, 1);
  assert.match(page, /\$\('#remAllow'\)\.addEventListener\('click', async \(\) => \{\n\s+try \{ await Notification\.requestPermission\(\)/);
  assert.match(page, /tag: r\.id/, 'tag = id: the system shows it once too');
  // shown once: the server is asked first (every page of this PC), the page keeps its own ids in memory too
  assert.match(page, /api\('\/api\/reminders\/shown', \{ method: 'POST', body: \{ id: r\.id \} \}\)/);
  assert.match(page, /if \(remState\.shown\.has\(r\.id\)\) continue;/);
  assert.ok(page.indexOf('remState.shown.add(r.id)') < page.indexOf("api('/api/reminders/shown'"), 'marked here before the request');
  assert.ok(!/#[0-9a-f]{3,6}\b|rgba?\(/i.test(page), 'no colour written here');
  assert.match(read('public/app/boot.js'), /startReminders\(\)/);
  assert.match(read('electron/preload.js'), /showWindow: \(\) => ipcRenderer\.invoke\('cortex:show-window'\)/);
  const main = read('electron/main.js');
  assert.match(main, /app\.setAppUserModelId\('app\.cortex\.notes'\)/);
  assert.strictEqual(JSON.parse(read('package.json')).build.appId, 'app.cortex.notes', 'the same id as the installer');
  assert.match(main, /ipcMain\.handle\('cortex:show-window', \(e\) => \{\n\s+if \(!fromApp\(e\) \|\| !win\) return false;\n\s+if \(win\.isMinimized\(\)\) win\.restore\(\);\n\s+win\.show\(\);\n\s+win\.focus\(\);/);
  console.log('reminders : OK');
  fake.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
