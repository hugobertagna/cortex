/* Cortex page — the journal: month calendar of daily notes, what changed that day, recent notes.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- journal: month calendar of daily notes + what changed that day ----------------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAILY_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})$/;
const calState = { month: null, sel: ymd(new Date()) };
function dailyIndex() {
  // a daily note = a note named YYYY-MM-DD (Cortex's Journal/ first, then any source, e.g. an Obsidian vault)
  const notes = new Map();
  const activity = new Map();
  for (const n of state.notes) {
    if (n.isTemplate || HIDDEN_LOCAL.has(n.id.split('/')[0])) continue; // templates, and the index pages Cortex writes
    const m = n.id.match(DAILY_RE);
    if (m && (!notes.has(m[1]) || n.id.startsWith('Journal/'))) notes.set(m[1], n.id);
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
const evDays = (e) => { // the local days an event covers
  const days = [];
  const s = new Date(e.start);
  const end = e.end ? new Date(new Date(e.end).getTime() - (e.allDay ? 1 : 0)) : s;
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && days.length < 62; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  return days;
};
function renderJournal() {
  const now = new Date();
  if (!calState.month) calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
  const month = calState.month;
  loadMonthEvents(month).then((list) => { if (calState.month === month) renderAgenda(list); }); // events arrive after the grid
  const { notes, activity } = dailyIndex();
  const first = calState.month;
  $('#calMonth').textContent = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7)); // back to Monday
  const todayKey = ymd(now);
  let html = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((d) => `<span class="dow">${d}</span>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (i === 35 && d.getMonth() !== first.getMonth()) break; // 5 weeks are enough this month
    const k = ymd(d);
    const cls = [d.getMonth() !== first.getMonth() && 'out', k === todayKey && 'today', k === calState.sel && 'sel',
      notes.has(k) ? 'has-note' : activity.has(k) && 'has-activity'].filter(Boolean).join(' ');
    const n = (activity.get(k) || []).length;
    const tip = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + (notes.has(k) ? ' · note du jour' : '') + (n ? ` · ${n} note${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''}` : '');
    html += `<button class="${cls}" data-day="${k}" title="${esc(tip)}" aria-label="${esc(tip)}">${d.getDate()}</button>`;
  }
  $('#calGrid').innerHTML = html;
  renderAgenda(calEvents.list);
  // the selected day: its daily note + every note modified that day
  const sel = new Date(calState.sel + 'T12:00:00');
  $('#calDayTitle').textContent = sel.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#calOpenDay').textContent = notes.has(calState.sel) ? 'Ouvrir la note du jour' : (calState.sel > todayKey ? 'Préparer la note de ce jour' : 'Créer la note de ce jour');
  const list = (activity.get(calState.sel) || []).filter((n) => n.id !== notes.get(calState.sel)).sort((a, b) => b.mtime - a.mtime);
  $('#calDayList').innerHTML = list.length
    ? `<div class="muted" style="padding:0 14px 4px">Notes modifiées ce jour-là</div>` + list.map((n) => `<div class="file ${state.current?.id === n.id ? 'active' : ''}" data-id="${esc(n.id)}" title="${esc(n.id)}">${esc(n.id.split('/').pop())}<span class="r-where" style="margin-left:auto">${new Date(n.mtime).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join('')
    : '<div class="muted" style="padding:0 14px">Aucune autre note modifiée ce jour-là.</div>';
}
// calendar events of the accounts: a green dot on the days, the list of the selected day
function renderAgenda(list) {
  const byDay = new Map();
  for (const e of list || []) for (const d of evDays(e)) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }
  $$('#calGrid [data-day]').forEach((b) => {
    const evs = byDay.get(b.dataset.day);
    b.classList.toggle('has-event', Boolean(evs));
    if (evs && !b.title.includes('événement')) b.title += ` · ${evs.length} événement${evs.length > 1 ? 's' : ''}`;
  });
  const day = (byDay.get(calState.sel) || []).slice().sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  let box = $('#calAgenda');
  if (!box) { box = document.createElement('div'); box.id = 'calAgenda'; $('#calDayList').before(box); }
  box.innerHTML = day.length
    ? `<div class="muted" style="padding:0 14px 4px">Agenda</div><div class="cal-events">${day.map((e) => `<div class="cal-ev" data-id="${esc(e.id)}"><span class="t">${e.allDay ? 'journée' : new Date(e.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span><span class="w">${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></div>`).join('')}</div>`
    : '';
}
document.addEventListener('click', (e) => { const ev = e.target.closest('.cal-ev[data-id]'); if (ev) openNote(ev.dataset.id); });
async function openDayNote(day) {
  const { notes } = dailyIndex();
  if (notes.has(day)) return openNote(notes.get(day));
  const { id } = await api('/api/daily', { method: 'POST', body: { date: day } });
  await loadNotes();
  openNote(id);
}
$('#calGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  const day = b.dataset.day;
  if (calState.sel === day) { openDayNote(day); return; } // second click opens / creates the note
  calState.sel = day;
  const d = new Date(day + 'T12:00:00');
  if (d.getMonth() !== calState.month.getMonth()) calState.month = new Date(d.getFullYear(), d.getMonth(), 1);
  renderJournal();
  const { notes } = dailyIndex();
  if (notes.has(day)) openNote(notes.get(day));
});
$('#calOpenDay').addEventListener('click', () => openDayNote(calState.sel));
$('#calDayList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
const calShift = (n) => { const m = calState.month; calState.month = new Date(m.getFullYear(), m.getMonth() + n, 1); renderJournal(); };
$('#calPrev').addEventListener('click', () => calShift(-1));
$('#calNext').addEventListener('click', () => calShift(1));
$('#calToday').addEventListener('click', () => { const t = new Date(); calState.month = new Date(t.getFullYear(), t.getMonth(), 1); calState.sel = ymd(t); renderJournal(); });
function renderRecent() {
  state.recent = state.recent.filter((id) => state.byId.has(id));
  $('#recentList').innerHTML = state.recent.map((id) => `<div class="file ${state.current?.id === id ? 'active' : ''}" data-id="${esc(id)}" title="${esc(id)}">${esc(id.split('/').pop())}</div>`).join('') || '<div class="muted">Les notes que tu ouvres apparaîtront ici.</div>';
}
$('#recentList').addEventListener('click', (e) => { const f = e.target.closest('.file'); if (f) openNote(f.dataset.id); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-first-note]')) $('#btnNew').click(); });
