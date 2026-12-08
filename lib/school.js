// School on the home page and for the assistant: the public holidays (the region chosen in « Comptes » → École),
// the tests to come (contrôle, DS, interro… in the homework or the agenda) and their revisions, the lessons of a
// timetable link (Pronote), grouped in the week. The rules themselves are in public/school.js (page and server).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('../public/school');
const P = require('../public/task-parse');
const tasksLib = require('./tasks');
const { dataDir, eventsBetween, readAccounts, ymd } = require('./items');

const DAYS_AHEAD = 21; // how far the home page looks for tests
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };

// the settings of this PC (lib/accounts.js settings.json): which public holidays
function settings(vault) {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir(vault.root), 'settings.json'), 'utf8')); } catch { return {}; }
}
const regionOf = (vault) => S.region(settings(vault).holidays);
const holidays = (vault, from, to) => S.holidaysBetween(from, to, regionOf(vault));

// the accounts read as a timetable: their events are lessons
const timetableIds = (accounts) => new Set((accounts || []).filter((a) => a.timetable).map((a) => a.id));

// a text as a task line gives it back (tags, ⏫, dates, [[links]] and ** taken out, spaces folded), compared without
// accents or capitals: how a test and its revisions are matched, whatever the agenda's title held
const asLine = (text) => P.plain(P.parseLine('- [ ] ' + P.oneLine(text))?.text || '');
const sameSubject = (a, b) => P.plain(a || '') === P.plain(b || '');
const short = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);

// the tests of the next weeks, soonest first: [{ key, title, date, time, subject, countdown, revisions, planned, unticked, note | event }]
// planned: the days of its revisions, ticked or not; unticked: how many of them are not ticked yet (the eve's reminder)
// key: « task:<note>#<line>:<hash of the line> » or « event:<id> », what POST /api/school/revisions takes back; a line that
// moved or changed since the page was drawn is not found (404) rather than mistaken for another test
// accounts: the accounts list (lib/accounts.js), to know the timetables; read from the local data when not given
function examsAhead(vault, { today = ymd(new Date()), days = DAYS_AHEAD, accounts = null } = {}) {
  const last = addDays(today, days);
  const all = tasksLib.listTasks(vault);
  const known = tasksLib.subjects(vault);
  const subjectOf = (text) => P.findSubject(text, known)?.subject || null;
  const out = [];
  for (const t of all) {
    if (t.done || !t.due || t.due < today || t.due > last) continue;
    const subject = t.subject || subjectOf(t.text);
    // « DS vendredi » typed without a subject is a task, not a homework: the strong words still say it is a test
    if (!S.isExam(t.text, { school: t.kind === 'devoir' || Boolean(subject) })) continue;
    out.push({ key: `task:${t.note}#${t.line}:${short(t.raw)}`, title: t.text, date: t.due, time: null, subject, note: t.note });
  }
  let events = [];
  try { events = eventsBetween(vault, today, last); } catch { /* no agenda */ }
  const lessons = timetableIds(accounts || readAccounts(dataDir(vault.root)));
  const dayStart = new Date(today + 'T00:00:00');
  for (const e of events) {
    const first = ymd(new Date(e.start));
    // begun before today and not over (a bac blanc over three days): counted for today
    const d = first < today && e.end && new Date(e.end) > dayStart ? today : first;
    if (d < today || d > last) continue;
    const it = vault.items.get(e.id);
    const lesson = lessons.has(it?.source);
    const subject = subjectOf(e.title);
    // a lesson of the timetable is a test only when its title says so (« DS Maths »), never « Grand oral »
    if (!S.isExam(e.title, { lesson, school: lesson || Boolean(subject) })) continue;
    out.push({ key: `event:${e.id}`, title: e.title, date: d, time: e.allDay || d !== first ? null : e.start, subject, event: e.id, ...(lesson ? { lesson: true } : {}) });
  }
  // the same test written as homework and in the agenda: once (the homework, which can be ticked), also when the
  // titles differ (« DS de maths » under ## Maths, « DS Maths » in Pronote); the same title with and without a
  // subject: the one with; two subjects named and different are two tests (« Contrôle » of Maths and of SVT)
  const seen = new Map();
  const homework = new Set(); // « date|subject » of the homework kept
  const once = out.sort((a, b) => a.date.localeCompare(b.date) || Number(Boolean(a.event)) - Number(Boolean(b.event)) || Number(!a.subject) - Number(!b.subject))
    .filter((x) => {
      const k = `${x.date}|${asLine(S.lineSafe(x.title))}`;
      const s = P.plain(x.subject || '');
      if (x.event && s && homework.has(`${x.date}|${s}`)) return false;
      const kept = seen.get(k) || [];
      if (kept.some((o) => !o || !s || o === s)) return false;
      seen.set(k, [...kept, s]);
      if (!x.event && s) homework.add(`${x.date}|${s}`);
      return true;
    });
  // the revisions of each test: the line « Prévoir les révisions » writes, or one written by hand that names the
  // test (« Réviser le DS de maths »), of the same subject, before it. A revision counts for one test only: the one
  // it names exactly, else the one its line names the longest (« Réviser le contrôle de géométrie » is not for the
  // « Contrôle » of Maths before), and among those the one whose J-3 or J-1 it is (two « Interro de vocabulaire »
  // a day apart), else the nearest. A test without a subject: its exact line counts wherever the note put it
  // (a note Devoirs that begins with « ## Maths »)
  const kept = once.slice(0, 20).map((x) => ({ x, want: asLine(S.revisionText(x.title)), body: asLine(S.lineSafe(x.title)), planned: [], unticked: 0 }));
  const dayOf = (k, d) => d === addDays(k.x.date, -3) || d === addDays(k.x.date, -1);
  for (const t of all) {
    if (!t.due || !S.isRevision(t.text)) continue;
    const line = asLine(t.text);
    const fits = kept.filter((k) => t.due < k.x.date
      && (sameSubject(t.subject, k.x.subject) || (!k.x.subject && line === k.want))
      && (line === k.want || (k.body.length >= 6 && line.includes(k.body))));
    if (!fits.length) continue;
    const named = fits.filter((k) => line === k.want);
    const namedSame = named.filter((k) => sameSubject(t.subject, k.x.subject));
    const top = Math.max(...fits.map((k) => k.body.length));
    const pool = namedSame.length ? namedSame : named.length ? named : fits.filter((k) => k.body.length === top);
    const best = pool.find((k) => dayOf(k, t.due) && !k.planned.includes(t.due)) || pool.find((k) => dayOf(k, t.due)) || pool[0]; // soonest first
    best.planned.push(t.due);
    if (!t.done) best.unticked += 1;
  }
  return kept.map(({ x, planned, unticked }) => ({ ...x, countdown: S.countdown(x.date, today), revisions: S.revisionDays(x.date, today), planned: [...new Set(planned)].sort(), unticked }));
}

// « Prévoir les révisions »: the user's click adds « Réviser : <test> » on the revision days not planned yet
function planRevisions(vault, key, { today = ymd(new Date()), accounts = null } = {}) {
  const x = examsAhead(vault, { today, accounts }).find((e) => e.key === String(key || ''));
  if (!x) throw Object.assign(new Error('Contrôle introuvable : la liste a changé, recharge l\'accueil.'), { status: 404 });
  const days = x.revisions.filter((d) => !x.planned.includes(d));
  if (!x.revisions.length) throw Object.assign(new Error(x.date === today ? 'Le contrôle est aujourd\'hui : bon courage !' : 'Plus de jour pour réviser avant ce contrôle.'), { status: 409 });
  const added = [];
  for (const due of days) {
    const r = tasksLib.addTask(vault, { text: S.revisionText(x.title), kind: 'devoir', subject: x.subject, due });
    added.push(r.task || r);
  }
  return { exam: x.key, title: x.title, added: added.length, days };
}

module.exports = { settings, regionOf, holidays, timetableIds, examsAhead, planRevisions, DAYS_AHEAD };
