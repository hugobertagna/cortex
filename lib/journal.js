// The calendar of the daily notes (panel « Journal » of the PC, « Mois » of the phone): for each day of a month, its
// daily note (Journal/AAAA-MM-JJ, else a note named AAAA-MM-JJ elsewhere, e.g. in an Obsidian vault: the same rule as
// the page), its length, the homework due that day and the tests (lib/school.js), the public holidays and the school
// holidays of a zone account. Read only: what is already in memory (the notes, the cached tasks, the synced agenda).
'use strict';
const C = require('../public/journal-cal');
const tasksLib = require('./tasks');
const schoolLib = require('./school');
const { eventsBetween } = require('./items');

const HIDDEN = new Set(['Hubs', 'Thèmes', '_templates', '_assets']); // the pages Cortex writes, the templates

// date -> the note of that day ({ id, words }), between from and to (AAAA-MM-JJ, both included)
function dailyNotes(vault, from = '0000', to = '9999') {
  const out = new Map();
  for (const n of vault.notes.values()) {
    if (n.isTemplate || (n.kind && n.kind !== 'md') || HIDDEN.has(n.id.split('/')[0])) continue;
    const m = C.DAILY_RE.exec(n.id);
    if (!m || m[1] < from || m[1] > to || !C.isDay(m[1])) continue;
    if (!out.has(m[1]) || (n.id.startsWith('Journal/') && !out.get(m[1]).id.startsWith('Journal/'))) out.set(m[1], { id: n.id, words: n.words || 0 });
  }
  return out;
}

// the local days an event covers (an all-day event ends the morning after its last day)
function eventDays(e) {
  const days = [];
  const s = new Date(e.start);
  const end = e.end ? new Date(new Date(e.end).getTime() - (e.allDay ? 1 : 0)) : s;
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && days.length < 120; d.setDate(d.getDate() + 1)) days.push(C.ymd(d));
  return days;
}

/**
 * month: « AAAA-MM ». accounts: accounts.list() (the zones and timetables). ->
 * { month, days: { 'AAAA-MM-JJ': { note: id | null, words, devoirs, controles, ferie?, vacances? } } }
 * devoirs: homework due that day and not ticked, the tests apart; controles: the tests of lib/school.js.
 */
function month(vault, mon, { accounts = [] } = {}) {
  if (!C.isMonth(mon)) throw Object.assign(new Error('Mois attendu au format AAAA-MM.'), { status: 400 });
  const n = C.daysIn(mon);
  const from = `${mon}-01`;
  const to = `${mon}-${String(n).padStart(2, '0')}`;
  const days = {};
  for (let i = 0; i < n; i++) days[C.addDays(from, i)] = { note: null, words: 0, devoirs: 0, controles: 0 };
  for (const [d, note] of dailyNotes(vault, from, to)) Object.assign(days[d], { note: note.id, words: note.words });
  // the tests of the month (homework named « DS », « contrôle »… and events), counted once
  let exams = [];
  try { exams = schoolLib.examsAhead(vault, { today: from, days: n - 1, accounts }); } catch { /* no agenda */ }
  const examLines = new Set();
  for (const x of exams) {
    if (days[x.date]) days[x.date].controles += 1;
    if (x.note) examLines.add(x.key.replace(/:[^:]*$/, '')); // task:<note>#<line>
  }
  for (const t of tasksLib.listTasks(vault)) {
    if (t.kind !== 'devoir' || t.done || !t.due || !days[t.due]) continue;
    if (examLines.has(`task:${t.note}#${t.line}`)) continue; // already a test
    days[t.due].devoirs += 1;
  }
  for (const h of schoolLib.holidays(vault, from, to)) if (days[h.date]) days[h.date].ferie = h.name;
  // the school holidays: the events of a zone's official calendar (lib/accounts.js, a.zone)
  const zones = new Set((accounts || []).filter((a) => a.zone).map((a) => a.id));
  if (zones.size) {
    let events = [];
    try { events = eventsBetween(vault, from, to); } catch { /* no agenda */ }
    for (const e of events) {
      if (!zones.has(vault.items.get(e.id)?.source)) continue;
      for (const d of eventDays(e)) if (days[d]) days[d].vacances = true;
    }
  }
  return { month: mon, days };
}

module.exports = { month, dailyNotes, eventDays };
