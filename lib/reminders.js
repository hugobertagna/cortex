// Reminders of this PC: an appointment N minutes before it begins, the summary of the morning, the eve of a test,
// the weekly review on Sunday (off unless the user turns it on).
// The page (public/app/reminders.js) shows them as notifications; this file only says which ones are due, from
// what the home page already reads (lib/items.js eventsBetween, lib/tasks.js listTasks, lib/school.js examsAhead
// and holidays). Nothing is written but the setting (settings.json of the local data) and the ids already shown
// (reminders-shown.json, same place: Shown), nothing leaves the PC.
// Every time is the PC's local time: « 7:30 » is 7:30 on the wall, summer time or not. A PC whose window shows the
// Cortex of a server (lib/reminders-app.js) gives its own zone: the server computes in it (inZone).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('../public/task-parse');
const S = require('../public/school');
const tasksLib = require('./tasks');
const schoolLib = require('./school');
const { eventsBetween, ymd } = require('./items');

const MIN = 60e3;
const LATE = 10 * MIN; // a reminder missed by more than this (the PC was asleep) is not shown any more
const HORIZON = 24 * 3600e3; // what GET /api/reminders gives: the next 24 hours
const BEFORE = [0, 5, 10, 15, 30, 60]; // minutes before an appointment; 0 = « aucun »
const DEFAULTS = Object.freeze({ on: true, before: 15, lessons: false, morning: true, morningAt: '07:30', eve: true, eveAt: '18:00', weekly: false, weeklyAt: '18:00' });
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const CHECK = {
  on: (v) => typeof v === 'boolean', lessons: (v) => typeof v === 'boolean', morning: (v) => typeof v === 'boolean', eve: (v) => typeof v === 'boolean',
  weekly: (v) => typeof v === 'boolean', before: (v) => BEFORE.includes(v), morningAt: isTime, eveAt: isTime, weeklyAt: isTime,
};

// the setting as stored (settings.json « reminders »): what is valid in it, the rest from the defaults
function settingsOf(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') for (const k of Object.keys(CHECK)) if (Object.prototype.hasOwnProperty.call(raw, k) && CHECK[k](raw[k])) out[k] = raw[k];
  return out;
}
// a change asked by the page (POST /api/reminders/settings): every key known, every value valid, else an error
function validate(patch, current) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Réglage des rappels attendu.');
  const out = settingsOf(current);
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.prototype.hasOwnProperty.call(CHECK, k)) throw new Error(`Réglage inconnu : ${String(k).slice(0, 40)}.`);
    if (!CHECK[k](v)) throw new Error(k === 'before' ? 'Choisis 5, 10, 15, 30 ou 60 minutes avant, ou aucun rappel.' : /At$/.test(k) ? 'Heure attendue au format HH:MM.' : 'Oui ou non attendu.');
    out[k] = v;
  }
  return out;
}

const short = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);
const addDays = (day, n) => ymd(P.addDays(P.fromYmd(day), n));
// a wall-clock time of a day (« 07:30 » of 2026-03-29), in the PC's time zone
const wall = (day, hm) => { const [y, m, d] = day.split('-').map(Number); const [h, mi] = hm.split(':').map(Number); return new Date(y, m - 1, d, h, mi); };
const hour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const cut = (s, n = 60) => { const t = P.oneLine(s); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
// « Contrôle de maths » → « contrôle de maths » inside a sentence; « DS Maths » stays
const inSentence = (s) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const list = (items, n = 3) => items.slice(0, n).join(', ') + (items.length > n ? '…' : '');

/**
 * The reminders due between now and now + horizon (and those missed by less than 10 minutes, or the summary of a
 * morning not over yet), soonest first: [{ id, at, until, title, body, kind, target }].
 *   events: eventsBetween's, each with uid and lesson (a lesson of a timetable: Pronote) when known
 *   tasks: listTasks's; exams: examsAhead's; holidays: [{ date, name }]; settings: settingsOf's
 * id: the same reminder has the same id from one call to the next (one occurrence of a series: its own id);
 * until: after it, the reminder is not shown any more; kind: 'event' | 'morning' | 'eve' | 'weekly';
 * target: what a click opens, { home: true }, { note } or { weekly: <its Monday> } (the review, public/app/weekly.js).
 */
function dueReminders({ events = [], tasks = [], exams = [], holidays = [], settings, now = new Date(), horizon = HORIZON } = {}) {
  const set = settingsOf(settings);
  if (!set.on) return [];
  const t0 = new Date(now).getTime();
  const end = t0 + horizon;
  const out = new Map();
  const keep = (r) => { if (r.until >= t0 && r.at <= end && !out.has(r.id)) out.set(r.id, r); };
  const examEvents = new Set(exams.filter((x) => x.event).map((x) => x.event));
  // an occurrence: its uid and its start (the same appointment in two calendars is one, each time of a series its own)
  const occurrence = (e) => `${e.uid || e.id}|${new Date(e.start).toISOString()}`;

  // 1. an appointment, N minutes before; never a whole day; a lesson only when asked (a test of the timetable: always)
  if (set.before) {
    for (const e of events) {
      if (e.allDay || !e.start) continue;
      if (e.lesson && !set.lessons && !examEvents.has(e.id)) continue;
      const start = new Date(e.start).getTime();
      if (Number.isNaN(start)) continue;
      const at = start - set.before * MIN;
      const where = cut(e.location || '', 50);
      keep({
        id: 'ev:' + short(occurrence(e)), at, until: Math.min(at + LATE, start), kind: 'event',
        title: cut(e.title || '(sans titre)', 80), body: (e.end ? `${hour(start)} – ${hour(e.end)}` : `À ${hour(start)}`) + (where ? ' · ' + where : ''), target: { home: true },
      });
    }
  }

  // the days whose morning or eve may fall in the window
  const days = [];
  for (let d = ymd(new Date(t0 - 864e5)); d <= ymd(new Date(end)); d = addDays(d, 1)) days.push(d);
  const isExamTask = new Set(exams.filter((x) => x.note).map((x) => String(x.key || '').replace(/^task:/, '').replace(/:[0-9a-f]+$/, ''))); // « note#line »
  const open = tasks.filter((t) => !t.done && t.due);

  // 2. the summary of the morning: one notification, nothing when the day is empty
  if (set.morning) {
    for (const day of days) {
      const at = wall(day, set.morningAt).getTime();
      const noon = wall(day, '12:00').getTime();
      const seen = new Set();
      const appts = events.filter((e) => !e.allDay && e.start && !e.lesson && !examEvents.has(e.id) && ymd(new Date(e.start)) === day)
        .filter((e) => !seen.has(occurrence(e)) && seen.add(occurrence(e))).sort((a, b) => a.start.localeCompare(b.start));
      const due = open.filter((t) => t.due === day && !isExamTask.has(`${t.note}#${t.line}`));
      const homework = due.filter((t) => t.kind === 'devoir' && !S.isRevision(t.text));
      const revise = due.filter((t) => S.isRevision(t.text));
      const todo = due.filter((t) => t.kind !== 'devoir' && !S.isRevision(t.text));
      const late = open.filter((t) => t.due < day);
      const tests = exams.filter((x) => x.date === day);
      const off = holidays.filter((h) => h.date === day);
      const parts = [
        appts.length && plural(appts.length, 'rendez-vous', 'rendez-vous'),
        homework.length && plural(homework.length, 'devoir à rendre', 'devoirs à rendre'),
        revise.length && plural(revise.length, 'révision', 'révisions'),
        todo.length && plural(todo.length, 'tâche', 'tâches'),
        late.length && plural(late.length, 'tâche en retard', 'tâches en retard'),
        ...tests.map((x) => inSentence(cut(x.title, 40))),
        ...off.map((h) => `jour férié (${h.name})`),
      ].filter(Boolean);
      if (!parts.length) continue;
      const body = [
        appts.length && list(appts.map((e) => `${hour(e.start)} ${cut(e.title, 30)}`)),
        homework.length && 'À rendre : ' + list(homework.map((t) => cut(t.text, 40))),
        late.length && 'En retard : ' + list(late.sort((a, b) => a.due.localeCompare(b.due)).map((t) => cut(t.text, 40)), 2),
      ].filter(Boolean).join('\n');
      keep({ id: 'morning:' + day, at, until: Math.max(noon, at + LATE), kind: 'morning', title: `Aujourd'hui : ${parts.join(', ')}`, body, target: { home: true } });
    }
  }

  // 3. the eve of a test: « Demain : contrôle de maths », and the revisions not ticked yet
  if (set.eve) {
    for (const day of days) {
      const tests = exams.filter((x) => x.date === addDays(day, 1));
      if (!tests.length) continue;
      const at = wall(day, set.eveAt).getTime();
      // the revisions examsAhead ties to these tests and that are not ticked (never one of another test of the subject)
      const unticked = tests.reduce((n, x) => n + (Number.isInteger(x.unticked) ? x.unticked : 0), 0);
      const body = [
        tests.length === 1 ? (tests[0].time ? 'À ' + hour(tests[0].time) : '') : list(tests.map((x) => cut(x.title, 40) + (x.time ? ' à ' + hour(x.time) : '')), 3),
        unticked && `Réviser : ${plural(unticked, 'révision pas encore cochée', 'révisions pas encore cochées')}`,
      ].filter(Boolean).join('\n');
      keep({
        id: 'eve:' + day, at, until: at + LATE, kind: 'eve', title: `Demain : ${list(tests.map((x) => inSentence(cut(x.title, 40))))}`, body,
        target: tests.length === 1 && tests[0].note ? { note: tests[0].note } : { home: true },
      });
    }
  }
  // 4. the weekly review, on Sunday at the hour chosen (shown until the end of that Sunday): its week ends that day
  if (set.weekly) {
    for (const day of days) {
      if (P.fromYmd(day).getDay() !== 0) continue;
      const at = wall(day, set.weeklyAt).getTime();
      keep({
        id: 'weekly:' + day, at, until: Math.max(wall(addDays(day, 1), '00:00').getTime() - 1, at + LATE), kind: 'weekly',
        title: 'Ton bilan de la semaine est prêt', body: 'Ce que tu as fait, ce qui reste, ce qui vient : relis-le et garde-le dans tes notes.',
        target: { weekly: addDays(day, -6) },
      });
    }
  }
  return [...out.values()].sort((a, b) => a.at - b.at).map((r) => ({ ...r, at: new Date(r.at).toISOString(), until: new Date(r.until).toISOString() }));
}

// what the home page reads, for the reminders of the next hours (accounts: lib/accounts.js list())
function forVault(vault, { accounts = [], settings, now = new Date(), horizon = HORIZON } = {}) {
  const set = settingsOf(settings);
  if (!set.on) return [];
  const td = ymd(new Date(now));
  const last = ymd(new Date(new Date(now).getTime() + horizon + 864e5));
  let events = [];
  try { events = eventsBetween(vault, td, last); } catch { /* no agenda */ }
  const lessons = schoolLib.timetableIds(accounts);
  events = events.map((e) => { const it = vault.items.get(e.id); return { ...e, uid: it?.event.uid || null, ...(it && lessons.has(it.source) ? { lesson: true } : {}) }; });
  const exams = schoolLib.examsAhead(vault, { today: td, days: 3, accounts });
  return dueReminders({ events, tasks: tasksLib.listTasks(vault), exams, holidays: schoolLib.holidays(vault, td, last), settings: set, now, horizon });
}

// fn(), every local time being the one of `tz` (« America/Montreal »); an unknown zone: this machine's. Node reads the
// zone again when process.env.TZ is set, not when it is deleted: the zone of before is set back by its name. fn is
// synchronous, so nothing else runs meanwhile; nothing changes when both zones are the same (the usual case).
function inZone(tz, fn) {
  let want = null;
  if (typeof tz === 'string' && /^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/.test(tz)) try { want = new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone; } catch { /* unknown */ }
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!want || want === here) return fn();
  const env = process.env.TZ;
  process.env.TZ = want;
  try { return fn(); } finally {
    process.env.TZ = env === undefined ? here : env;
    if (env === undefined) delete process.env.TZ;
  }
}

// The reminders already shown for this folder of notes on this PC: reminders-shown.json of its local data, each id
// kept 48 hours. Every page asks here before showing one (POST /api/reminders/shown) and GET /api/reminders leaves
// them out: the application and a browser open together, a page on another port (4747 taken: a port at random, so
// another localStorage) or another folder of notes (its own local data) never show the same one twice.
const KEEP = 48 * 3600e3;
const ID = /^(?:ev:[0-9a-f]{10}|(?:morning|eve|weekly):\d{4}-\d{2}-\d{2})$/;
class Shown {
  constructor(dir) { this.file = dir ? path.join(dir, 'reminders-shown.json') : null; this.ids = new Map(); }
  // what another Cortex of this PC (the same folder open twice) wrote meanwhile, and nothing older than 48 h
  _read(now) {
    if (this.file) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        for (const [id, t] of Object.entries(raw && typeof raw === 'object' ? raw : {})) if (ID.test(id) && Number.isFinite(t) && !this.ids.has(id)) this.ids.set(id, t);
      } catch { /* none yet, or being written: what this server holds */ }
    }
    for (const [id, t] of this.ids) if (now - t >= KEEP || t > now + KEEP) this.ids.delete(id);
  }
  // the ids shown, to leave out of a list
  set(now = Date.now()) { this._read(now); return new Set(this.ids.keys()); }
  // a page is about to show it: true the first time, false if any page did already
  claim(id, now = Date.now()) {
    if (typeof id !== 'string' || !ID.test(id)) throw Object.assign(new Error('Rappel inconnu.'), { status: 400 });
    this._read(now);
    if (this.ids.has(id)) return false;
    this.ids.set(id, now);
    if (this.file) {
      try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.ids))); } catch { /* kept in memory while Cortex runs */ }
    }
    return true;
  }
}
// when an appointment just written will be reminded (ISO), null when it will not: reminders off, « aucun rappel », or
// its time already gone. Said by the confirmation of the home page; the rule stays the one of dueReminders.
function eventReminder(ev, raw, now = new Date()) {
  const horizon = Date.parse(ev.start) - new Date(now).getTime();
  if (!(horizon > 0)) return null;
  const settings = { ...settingsOf(raw), morning: false, eve: false, weekly: false };
  const r = dueReminders({ events: [{ ...ev, id: 'new', uid: 'new' }], settings, now, horizon })[0];
  return r && Date.parse(r.at) > new Date(now).getTime() ? new Date(r.at).toISOString() : null;
}
const unshown = (list, shown) => { const ids = shown.set(); return list.filter((r) => !ids.has(r.id)); };

module.exports = { dueReminders, eventReminder, forVault, settingsOf, validate, Shown, unshown, inZone, ID, DEFAULTS, BEFORE, LATE, HORIZON, KEEP };
