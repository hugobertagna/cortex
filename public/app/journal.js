/* Cortex page — the journal: month calendar of daily notes, what changed that day, recent notes.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js).
   The grid itself (weeks from Monday, labels, dots, marks) is public/journal-cal.js (CortexCal, shared with the phone). */
'use strict';
// ---------------- journal: month calendar of daily notes + what changed that day ----------------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// month: « AAAA-MM » on screen; sel: the day whose notes are listed below; focus: the day the arrows move; ask: the day
// whose creation is asked (« Créer la note du 12 décembre ? »)
const calState = { month: null, sel: ymd(new Date()), focus: null, ask: null };
function dailyIndex() {
  // a daily note = a note named YYYY-MM-DD (Cortex's Journal/ first, then any source, e.g. an Obsidian vault): the rule
  // of lib/journal.js
  const notes = new Map();
  const activity = new Map();
  for (const n of state.notes) {
    if (n.isTemplate || HIDDEN_LOCAL.has(n.id.split('/')[0])) continue; // templates, and the index pages Cortex writes
    const m = (!n.kind || n.kind === 'md') && n.id.match(CortexCal.DAILY_RE);
    if (m && CortexCal.isDay(m[1]) && (!notes.has(m[1]) || (n.id.startsWith('Journal/') && !notes.get(m[1]).startsWith('Journal/')))) notes.set(m[1], n.id);
    if (n.mtime) { const d = ymd(new Date(n.mtime)); if (!activity.has(d)) activity.set(d, []); activity.get(d).push(n); }
  }
  return { notes, activity };
}
let calEvents = { key: '', list: [] };
async function loadMonthEvents(first) {
  const from = new Date(first.getFullYear(), first.getMonth(), -6);
  const to = new Date(first.getFullYear(), first.getMonth() + 1, 7);
  const key = ymd(from) + ymd(to);
  if (calEvents.key === key && Date.now() - (calEvents.at || 0) < 60000) return calEvents.list;
  const list = await api(`/api/agenda?from=${ymd(from)}&to=${ymd(to)}`).catch(() => []);
  calEvents = { key, list, at: Date.now() };
  return list;
}
// the homework, tests, public and school holidays of the month (GET /api/journal/month), read again after a change
let calSchool = { month: '', days: {}, at: 0 };
async function loadMonthSchool(month) {
  if (calSchool.month === month && calSchool.at) return false;
  const r = await api('/api/journal/month?month=' + month).catch(() => null);
  if (!r) return false;
  calSchool = { month, days: r.days || {}, at: Date.now() };
  return true;
}
const evDays = (e) => { // the local days an event covers
  const days = [];
  const s = new Date(e.start);
  const end = e.end ? new Date(new Date(e.end).getTime() - (e.allDay ? 1 : 0)) : s;
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && days.length < 62; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  return days;
};
const eventsByDay = (list) => {
  const byDay = new Map();
  for (const e of list || []) for (const d of evDays(e)) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }
  return byDay;
};
// a note saved, a task ticked: the calendar follows, once the typing stops (not at every keystroke)
let calTimer = null;
function journalChanged({ school = false } = {}) {
  if (school) calSchool.at = 0;
  clearTimeout(calTimer);
  calTimer = setTimeout(() => {
    calSchool.at = 0; // a note can hold homework too
    if (!$('#viewJournal').classList.contains('hidden')) renderJournal();
  }, 700);
}
// what each day of the grid shows: its daily note (this page's list of notes, at once), what was modified that day,
// the agenda, and what the server says of the school (homework, tests, holidays)
function calDays() {
  const { notes, activity } = dailyIndex();
  const school = calSchool.month === calState.month ? calSchool.days : {};
  const byDay = eventsByDay(calEvents.list);
  const days = {};
  for (const c of CortexCal.weeks(calState.month).flat()) {
    const id = notes.get(c.date) || null;
    days[c.date] = { ...(school[c.date] || {}), note: id, words: id ? state.byId.get(id)?.words || 0 : 0,
      activity: (activity.get(c.date) || []).length, events: (byDay.get(c.date) || []).length };
  }
  return { days, notes, activity, byDay };
}
function drawGrid() {
  const grid = $('#calGrid');
  const hadFocus = grid.contains(document.activeElement);
  const { days } = calDays();
  grid.innerHTML = CortexCal.gridHtml({ month: calState.month, days, today: ymd(new Date()), sel: calState.sel, focus: calState.focus });
  if (hadFocus) grid.querySelector('[tabindex="0"]')?.focus();
}
function renderJournal() {
  const now = new Date();
  if (!calState.month) calState.month = CortexCal.monthOf(now);
  const month = calState.month;
  const first = new Date(month + '-01T12:00:00');
  // the agenda and the school arrive after the grid: drawn again then
  loadMonthEvents(first).then(() => { if (calState.month === month) { drawGrid(); renderAgenda(calEvents.list); } });
  loadMonthSchool(month).then((fresh) => { if (fresh && calState.month === month) drawGrid(); });
  $('#calMonth').textContent = CortexCal.monthLabel(month);
  drawGrid();
  renderAgenda(calEvents.list);
  // the selected day: its daily note + every note modified that day
  const { notes, activity } = dailyIndex();
  const todayKey = ymd(now);
  // « Aujourd'hui » stays in sight once the calendar has left today (another day picked, another month shown);
  // on today it is only shown on hover, like the actions of the other panels
  $('#calToday').parentElement.classList.toggle('shown', calState.sel !== todayKey || month !== CortexCal.monthOf(now));
  $('#calDayTitle').textContent = CortexCal.dayName(calState.sel);
  $('#calOpenDay').textContent = notes.has(calState.sel) ? 'Ouvrir la note du jour' : (calState.sel > todayKey ? 'Préparer la note de ce jour' : 'Créer la note de ce jour');
  const list = (activity.get(calState.sel) || []).filter((n) => n.id !== notes.get(calState.sel)).sort((a, b) => b.mtime - a.mtime);
  $('#calDayList').innerHTML = list.length
    ? `<div class="muted" style="padding:0 14px 4px">Notes modifiées ce jour-là</div>` + list.map((n) => `<div class="file ${state.current?.id === n.id ? 'active' : ''}" data-id="${esc(n.id)}" title="${esc(n.id)}">${esc(n.id.split('/').pop())}<span class="r-where" style="margin-left:auto">${new Date(n.mtime).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join('')
    : '<div class="muted" style="padding:0 14px">Aucune autre note modifiée ce jour-là.</div>';
}
// calendar events of the accounts: the list of the selected day (their dot is drawn by the grid)
function renderAgenda(list) {
  const day = (eventsByDay(list).get(calState.sel) || []).slice().sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  let box = $('#calAgenda');
  if (!box) { box = document.createElement('div'); box.id = 'calAgenda'; $('#calDayList').before(box); }
  box.innerHTML = day.length
    ? `<div class="muted" style="padding:0 14px 4px">Agenda</div><div class="cal-events">${day.map((e) => `<div class="cal-ev" data-id="${esc(e.id)}"><span class="t">${e.allDay ? 'journée' : new Date(e.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span><span class="w">${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></div>`).join('')}</div>`
    : '';
}
document.addEventListener('click', (e) => { const ev = e.target.closest('.cal-ev[data-id]'); if (ev) openNote(ev.dataset.id); });
// opens the daily note of a day, created first when missing (the same content as « Journal du jour »: POST /api/daily)
async function openDayNote(day) {
  const { notes } = dailyIndex();
  if (notes.has(day)) return openNote(notes.get(day));
  try {
    const { id } = await api('/api/daily', { method: 'POST', body: { date: day } });
    await loadNotes();
    openNote(id);
  } catch (e) { toastError(e); }
}
// « Créer la note du 12 décembre ? » under the grid: a day other than today is never created without this click
function askCreateDay(day) {
  calState.ask = day;
  const sameYear = day.slice(0, 4) === ymd(new Date()).slice(0, 4);
  $('#calAskText').textContent = `${day > ymd(new Date()) ? 'Préparer' : 'Créer'} la note du ${CortexCal.dayShort(day)}${sameYear ? '' : ' ' + day.slice(0, 4)} ?`;
  $('#calAsk').classList.remove('hidden');
  $('#calAskYes').focus();
}
function closeAsk({ refocus = false } = {}) {
  calState.ask = null;
  $('#calAsk').classList.add('hidden');
  if (refocus) $('#calGrid [tabindex="0"]')?.focus();
}
$('#calAskYes').addEventListener('click', () => { const day = calState.ask; closeAsk(); if (day) openDayNote(day); });
$('#calAskNo').addEventListener('click', () => closeAsk({ refocus: true }));
$('#calAsk').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAsk({ refocus: true }); } });
// a click on a day: its note (Ctrl+click: beside, when it exists); none yet: today's is created, another day's asked
function pickDay(day, { side = false } = {}) {
  closeAsk();
  calState.sel = calState.focus = day;
  if (CortexCal.monthOf(day) !== calState.month) calState.month = CortexCal.monthOf(day);
  renderJournal();
  const id = dailyIndex().notes.get(day);
  if (id) { if (side) openSide(id); else openNote(id); return; }
  if (side) return;
  if (day === ymd(new Date())) openDayNote(day);
  else askCreateDay(day);
}
$('#calGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (b) pickDay(b.dataset.day, { side: e.ctrlKey || e.metaKey });
});
// the keyboard: one day of the grid takes Tab, the arrows move it (to the month before or after when needed)
$('#calGrid').addEventListener('keydown', (e) => {
  const b = e.target.closest('[data-day]');
  const next = b && !e.altKey && !e.ctrlKey && !e.metaKey && CortexCal.keyMove(b.dataset.day, e.key);
  if (!next) return;
  e.preventDefault();
  calState.focus = next;
  if (CortexCal.monthOf(next) !== calState.month) { calState.month = CortexCal.monthOf(next); renderJournal(); } else drawGrid();
  $(`#calGrid [data-day="${next}"]`)?.focus();
});
$('#calGrid').addEventListener('focusin', (e) => { const b = e.target.closest('[data-day]'); if (b) calState.focus = b.dataset.day; });
$('#calOpenDay').addEventListener('click', () => openDayNote(calState.sel));
$('#calDayList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
const calShift = (n) => { closeAsk(); calState.month = CortexCal.shiftMonth(calState.month, n); calState.focus = null; renderJournal(); };
$('#calPrev').addEventListener('click', () => calShift(-1));
$('#calNext').addEventListener('click', () => calShift(1));
$('#calToday').addEventListener('click', () => { closeAsk(); const t = new Date(); calState.month = CortexCal.monthOf(t); calState.sel = calState.focus = ymd(t); renderJournal(); });
function renderRecent() {
  state.recent = state.recent.filter((id) => state.byId.has(id));
  $('#recentList').innerHTML = state.recent.map((id) => `<div class="file ${state.current?.id === id ? 'active' : ''}" data-id="${esc(id)}" title="${esc(id)}">${esc(id.split('/').pop())}</div>`).join('') || '<div class="muted">Les notes que tu ouvres apparaîtront ici.</div>';
}
$('#recentList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-first-note]')) $('#btnNew').click(); });
