// Cortex sur téléphone : l'écran « Aujourd'hui » (tâches, devoirs, agenda, contrôles), et la page « Mois et bilan » de ⋯.
'use strict';
// ---------- Aujourd'hui : tâches, devoirs et agenda (les cases à cocher des notes, lib/tasks.js) ----------
const T = window.CortexTasks;
const day = $('#day');
const dayTitle = () => { const n = new Date(); return `${esc(n.toLocaleDateString('fr-FR', { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase()))} <span>${esc(n.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</span>`; };
registerScreen('day', {
  el: day, title: dayTitle, search: () => goScreen('notes', { search: true }),
  open: () => { if (!day.innerHTML) { $('#sub').textContent = 'Un instant…'; day.innerHTML = '<p class="dnote">Chargement…</p>'; } loadDay(); },
  again: () => day.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
});
let dayRows = [];
let dayExams = []; // the tests on screen, by data-plan / data-quiz / data-cards
let dayDecks = []; // the decks of flashcards on screen, by data-deck
let dayAside = []; // the decks set aside, by data-fc-back
const lessonsOpen = new Set(); // the days whose lessons are shown, kept when the view is drawn again
const hueOf = (name) => { let h = 7; for (const c of T.plain(name || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function eventDays(e) { // les jours (heure du téléphone) que couvre un événement
  const s = new Date(e.start);
  let end = new Date(e.end || e.start);
  if (e.allDay && end > s) end = new Date(end - 1);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && out.length < 60; d.setDate(d.getDate() + 1)) out.push(T.ymd(d));
  return out;
}
// an account that no longer updates (public/errors.js troubles): said here; a new sign-in or password is given on the PC
function warnings(list) {
  return window.CortexErrors.troubles(list).map((t) => `<div class="dwarn"><div><b>${esc(t.label)}</b> ${esc(t.text)}`
    + (t.action === 'sync' ? `<button type="button" data-sync="${esc(t.id)}">Réessayer</button>` : '<small style="display:block;margin-top:4px;color:var(--fg3)">À réparer dans Cortex sur ton PC (Réglages → Mails et agendas).</small>')
    + '</div></div>').join('');
}
// « Mois »: the calendar of the daily notes (public/journal-cal.js, GET /api/journal/month), read only: a day with a note
// opens it in the view Notes; the phone never creates the note of another day (it writes one line in today's)
const monthBox = $('#monthBox');
const monthIn = $('#monthIn');
const monthView = { month: null, days: null };
function monthHtml() {
  const C = window.CortexCal;
  const m = monthView.month;
  return `<div class="dmonth" id="dmonth"><div class="dmnav"><button type="button" data-mshift="-1" aria-label="Mois précédent">‹</button>`
    + `<b aria-live="polite">${esc(C.monthLabel(m))}</b><button type="button" data-mshift="1" aria-label="Mois suivant">›</button></div>`
    + (monthView.days ? `<div class="dmgrid" role="group" aria-label="Notes du jour de ${esc(C.monthLabel(m))}">${C.gridHtml({ month: m, days: monthView.days, today: T.ymd(new Date()) })}</div>`
      : `<p class="dnote">${monthView.error ? esc(monthView.error) : 'Chargement…'}</p>`)
    + '<p class="dmlegend"><i class="nd"></i>note du jour <i class="hw"></i>devoir <i class="ex"></i>contrôle <i class="off"></i>férié, vacances</p></div>';
}
const WEEKLY = '<div class="drow fcd"><span class="tx">Bilan de la semaine<small>Ce que tu as fait, ce qui reste, ce qui vient</small></span><button type="button" data-weekly>Voir</button></div>';
const drawMonth = () => { monthIn.innerHTML = monthHtml() + `<div class="band">${WEEKLY}</div>`; };
function monthOpen() {
  monthView.month = monthView.month || window.CortexCal.monthOf(new Date());
  drawMonth();
  openPanel('month', monthBox, monthClose);
  loadMonth();
}
function monthClose() { closePanel('month', monthBox); }
$('#monthBtn').addEventListener('click', monthOpen);
$('#monthBack').addEventListener('click', monthClose);
async function loadMonth() {
  const m = monthView.month;
  try {
    const r = await getJson('/api/journal/month?month=' + m, { headers: { 'X-Cortex': '1' } });
    if (monthView.month !== m) return;
    monthView.days = r.days || {};
    monthView.error = '';
  } catch (e) {
    if (e.name === 'AbortError' || monthView.month !== m) return;
    monthView.error = said(e).message;
  }
  drawMonth();
}
async function loadDay() {
  // une carte de Mes Dépenses en cours de saisie n'est pas redessinée sous les doigts de l'utilisateur
  if (document.activeElement?.closest?.('.sp-card') && day.contains(document.activeElement)) return;
  const td = T.ymd(new Date());
  let d;
  const accounts = fetch('/api/accounts', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  // Mes Dépenses (lib/spending.js) : les dépenses des mails, ajoutées au clic
  const spend = fetch('/api/spending', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const shared = fetch('/api/tricount', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null); // Tricount (lib/tricount-cards.js)
  try {
    const r = await fetch('/api/dashboard?days=7&from=' + td, { headers: { 'X-Cortex': '1' } });
    d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'erreur ' + r.status);
  } catch (e) {
    $('#sub').textContent = '';
    day.innerHTML = `<p class="dnote">Tes tâches ne se chargent pas. ${esc(said(e).message)} <button type="button" data-retry>Réessayer</button></p>`;
    return;
  }
  const now = new Date();
  dayRows = [];
  const task = (t, { due = false } = {}) => {
    const i = dayRows.push(t) - 1;
    const label = due && t.due ? `<small class="${t.due < td && !t.done ? 'late' : ''}">${esc(T.dueLabel(t.due))}</small>` : '';
    return `<label class="drow${t.done ? ' done' : ''}"><input type="checkbox" data-i="${i}"${t.done ? ' checked' : ''}><span class="tx">${t.subject ? `<b style="--h:${hueOf(t.subject)}">${esc(t.subject)}</b>` : ''}${esc(t.text)}${t.project ? `<small>${esc(t.project)}</small>` : ''}${label}</span></label>`;
  };
  const event = (e, ymd) => {
    const past = ymd === td && !e.allDay && new Date(e.end || e.start) < now;
    return `<div class="drow${past ? ' past' : ''}"><span class="tm">${e.allDay ? 'jour' : T.ymd(new Date(e.start)) === ymd ? hm(e.start) : 'suite'}</span><span class="tx">${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></div>`;
  };
  const tasks = d.tasks || [];
  const open = tasks.filter((t) => !t.done);
  const late = open.filter((t) => t.due && t.due < td);
  const byDay = new Map();
  for (const e of d.events || []) for (const k of eventDays(e)) { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  const holidays = new Map((d.holidays || []).map((h) => [h.date, h.name]));
  // the lessons of a timetable (Pronote) in one line that opens; a test written there stays on its own
  const S = window.CortexSchool;
  const isLesson = (e) => e.lesson && !e.allDay && !S.isExam(e.title, { lesson: true });
  const lessons = (list, ymd) => {
    if (list.length < 2) return list.map((e) => event(e, ymd)).join('');
    const end = list.reduce((m, x) => (new Date(x.end || x.start) > new Date(m) ? x.end || x.start : m), list[0].end || list[0].start);
    const names = [...new Set(list.map((x) => x.title))];
    return `<details class="dles" data-day="${ymd}"${lessonsOpen.has(ymd) ? ' open' : ''}><summary class="drow"><span class="tm">${hm(list[0].start)}</span><span class="tx">${list.length} cours jusqu'à ${hm(end)}<small>${esc(names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : ''))}</small></span></summary>`
      + list.map((e) => event(e, ymd)).join('') + '</details>';
  };
  $('#title').innerHTML = state.view === 'day' ? dayTitle() : $('#title').innerHTML; // past midnight
  // « 2 en retard, tuteur dans 40 min » : what waits, then what comes next today
  const dueToday = open.filter((t) => t.due === td).length;
  const ferie = holidays.get(td);
  const next = (byDay.get(td) || []).filter((e) => !e.allDay && new Date(e.start) > now && T.ymd(new Date(e.start)) === td).sort((a, b) => a.start.localeCompare(b.start))[0];
  const mins = next && Math.max(1, Math.round((new Date(next.start) - now) / 60000));
  $('#sub').innerHTML = [ferie ? `Férié, ${esc(ferie)}` : '', late.length ? `<b>${late.length} en retard</b>` : '', !late.length && dueToday ? `${dueToday} à faire` : '',
    next ? `${esc(next.title)} ${mins < 60 ? `dans ${mins} min` : `à ${hm(next.start)}`}` : ''].filter(Boolean).join(', ') || (open.length ? `${open.length} tâche${open.length > 1 ? 's' : ''} en attente` : 'Ta journée est libre.');
  let html = '';
  html += warnings(await accounts);
  const money = await spend;
  if (money?.account?.connected) html += '<button type="button" class="dmbtn" data-spend-add aria-haspopup="dialog">Ajouter une dépense</button>';
  // Sunday and Monday morning: the weekly review (lib/weekly.js), shown in the conversation on a « Note » card
  if (now.getDay() === 0 || (now.getDay() === 1 && now.getHours() < 12)) {
    html += WEEKLY;
  }
  // the tests of the next three weeks (lib/school.js): when, revisions, « Interroge-moi »
  dayExams = d.exams || [];
  if (dayExams.length) {
    html += '<h3>Contrôles</h3>' + dayExams.map((x, i) => {
      const todo = x.revisions.filter((k) => !x.planned.includes(k));
      return `<div class="drow xm"><span class="tm x${x.date === td ? ' now' : ''}">${esc(x.countdown)}</span><span class="tx">${x.subject ? `<b style="--h:${hueOf(x.subject)}">${esc(x.subject)}</b>` : ''}${esc(x.title)}<small>${esc(new Date(x.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}${x.time ? ' · ' + hm(x.time) : ''}</small></span>`
        + `<span class="xb">${todo.length ? `<button type="button" data-plan="${i}">Prévoir les révisions</button>` : x.revisions.length ? '<small>Révisions prévues</small>' : ''}<button type="button" data-quiz="${i}">Interroge-moi</button><button type="button" data-cards="${i}">Créer des fiches</button></span></div>`;
    }).join('');
  }
  // the flashcards of the notes (#flashcards, lib/flashcards.js): what waits today, deck by deck
  const fc = d.flashcards;
  dayDecks = fc?.decks || [];
  dayAside = fc?.aside || []; // set aside on the home page of the PC: not proposed here either, « Reprendre » brings one back
  if (dayDecks.length || dayAside.length) {
    html += `<h3>Révisions</h3><p class="dnote fcsum">${esc(F.countText(fc.due + fc.fresh))}</p>` + dayDecks.map((k, i) => `<div class="drow fcd"><span class="tx">${esc(k.name)}<small>${esc(F.deckLine(k))}</small></span>`
      + `<button type="button" data-deck="${i}"${k.due + k.fresh ? '' : ' disabled'}>Réviser</button></div>`).join('');
    if (dayAside.length) {
      html += `<p class="dnote fcaside">${esc(F.asideText(dayAside.length))} : ` + dayAside.map((k, i) => `${esc(k.name)} · <button type="button" data-fc-back="${i}" aria-label="Reprendre le paquet ${esc(k.name)}">Reprendre</button>`).join(', ') + '</p>';
    }
  }
  html += spendHtml(money) + tricountHtml(await shared);
  if (late.length) html += '<h3 class="late">En retard</h3>' + late.map((t) => task(t, { due: true })).join('');
  let last = td;
  for (let i = 0; i < 7; i++) {
    const date = T.addDays(now, i);
    const ymd = T.ymd(date);
    last = ymd;
    const evs = (byDay.get(ymd) || []).slice().sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
    const mine = tasks.filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
    const hol = holidays.get(ymd);
    if (!evs.length && !mine.length && !hol && i) continue;
    html += `<h3${i ? '' : ' class="now"'}>${i === 0 ? "Aujourd'hui" : i === 1 ? 'Demain' : esc(date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' }))}${hol ? ` <span class="hol">· ${esc(hol)}, férié</span>` : ''}</h3>`;
    const les = evs.filter(isLesson);
    const at = les.length ? evs.indexOf(les[0]) : -1;
    html += evs.map((e, k) => (isLesson(e) ? (k === at ? lessons(les, ymd) : '') : event(e, ymd))).join('') + mine.map((t) => task(t)).join('');
    if (!evs.length && !mine.length) html += '<p class="dnote" style="margin-top:4px">Rien de prévu.</p>';
  }
  const later = open.filter((t) => t.due && t.due > last);
  const undated = open.filter((t) => !t.due);
  if (later.length) html += '<h3>Plus tard</h3>' + later.slice(0, 12).map((t) => task(t, { due: true })).join('') + (later.length > 12 ? `<p class="dnote">et ${later.length - 12} de plus</p>` : '');
  if (undated.length) html += '<h3>Sans date</h3>' + undated.slice(0, 12).map((t) => task(t)).join('') + (undated.length > 12 ? `<p class="dnote">et ${undated.length - 12} de plus</p>` : '');
  if (!tasks.length && !(d.events || []).length) html += '<p class="dnote">Touche ＋ pour ajouter ta première tâche : « DM de maths pour jeudi », « appeler mamie demain ».</p>';
  const top = day.scrollTop;
  day.innerHTML = html;
  day.scrollTop = top;
  markDay();
}
let dayFresh = null; // the task just added (public/m/add.js), marked in the list for a moment
function markDay() {
  if (!dayFresh || Date.now() > dayFresh.until) { dayFresh = null; return; }
  const f = dayFresh;
  const row = [...day.querySelectorAll('.drow')].find((r) => { const c = r.querySelector('input[data-i]'); const t = c && dayRows[c.dataset.i]; return t && t.note === f.note && t.line === f.line && t.raw === f.raw; });
  if (!row) return;
  row.classList.add('fresh-add');
  if (!f.seen) { f.seen = true; row.scrollIntoView({ block: 'nearest' }); setTimeout(() => { if (dayFresh === f) dayFresh = null; for (const r of day.querySelectorAll('.fresh-add')) r.classList.remove('fresh-add'); }, 4000); }
}
day.addEventListener('change', async (e) => {
  const t = dayRows[e.target.dataset?.i];
  if (!t) return;
  e.target.closest('.drow').classList.toggle('done', e.target.checked);
  if (e.target.checked) navigator.vibrate?.(18); // un petit retour sous le doigt, sur Android
  try { await post('/api/tasks/toggle', { note: t.note, line: t.line, raw: t.raw, done: e.target.checked }); } catch (err) { toast(said(err).message, 4000); }
  loadDay();
});
// the lessons of a day stay shown when the view is drawn again (a task ticked, a sync): 'toggle' does not bubble
day.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d.matches?.('details.dles')) return;
  if (d.open) lessonsOpen.add(d.dataset.day); else lessonsOpen.delete(d.dataset.day);
}, true);
day.addEventListener('click', async (e) => {
  if (e.target.closest('[data-retry]')) loadDay();
  const plan = e.target.closest('[data-plan]');
  if (plan) {
    const x = dayExams[plan.dataset.plan];
    plan.disabled = true;
    try {
      const r = await post('/api/school/revisions', { key: x.key });
      toast(r.added ? `Révisions ajoutées : ${r.days.map((k) => T.dueLabel(k).toLowerCase()).join(' et ')}` : 'Les révisions étaient déjà prévues.', 3500);
    } catch (err) { toast(said(err).message, 5000); }
    loadDay();
    return;
  }
  const deck = e.target.closest('[data-deck]');
  if (deck) { const k = dayDecks[deck.dataset.deck]; if (k) openReview(k.key, k.name); return; }
  const fback = e.target.closest('[data-fc-back]');
  if (fback) { // a deck set aside, taken back (POST /api/flashcards/aside): proposed again here and on the PC
    const k = dayAside[fback.dataset.fcBack];
    if (!k) return;
    fback.disabled = true;
    try { await post('/api/flashcards/aside', { deck: k.key, aside: false }); toast(`« ${k.name} » est de nouveau proposé.`, 3500); } catch (err) { toast(said(err).message, 5000); }
    loadDay();
    return;
  }
  const weekly = e.target.closest('[data-weekly]');
  if (weekly) { showWeekly(weekly); return; }
  const quiz = e.target.closest('[data-quiz], [data-cards]');
  if (quiz) {
    const S = window.CortexSchool;
    const x = dayExams[quiz.dataset.quiz ?? quiz.dataset.cards];
    const text = quiz.dataset.quiz ? S.quizPrompt(x, T.ymd(new Date())) : S.cardsPrompt(x, T.ymd(new Date()));
    askHere(text);
    return;
  }
  const s = e.target.closest('[data-sync]');
  if (s) {
    s.disabled = true;
    s.textContent = 'Synchronisation…';
    try { await post('/api/accounts/sync', { id: s.dataset.sync }); } catch (err) { toast(said(err).message, 5000); s.disabled = false; s.textContent = 'Réessayer'; }
  }
});
// the week that ends (Monday morning: the one before), on a card of this conversation: read here, saved by its button
async function showWeekly(btn) {
  const n = new Date();
  const week = T.ymd(T.addDays(n, n.getDay() === 1 && n.getHours() < 12 ? -7 : 0));
  btn.disabled = true;
  try {
    const r = await post('/api/weekly/card', { week, chat: state.chatId });
    if (!state.actions.some((a) => a.id === r.action.id)) state.actions = [r.action, ...state.actions];
    goScreen('chat');
    renderActions();
  } catch (err) { toast(said(err).message, 5000); }
  btn.disabled = false;
}
monthIn.addEventListener('click', (e) => {
  const weekly = e.target.closest('[data-weekly]');
  if (weekly) { showWeekly(weekly); return; }
  const shift = e.target.closest('[data-mshift]');
  if (shift) {
    monthView.month = window.CortexCal.shiftMonth(monthView.month, Number(shift.dataset.mshift));
    monthView.days = null;
    drawMonth();
    loadMonth();
    return;
  }
  const md = e.target.closest('.dmgrid [data-day]');
  if (md) {
    const d = md.dataset.day;
    const id = monthView.days?.[d]?.note;
    if (id) { goScreen('notes'); openNoteView(id); return; }
    if (d === T.ymd(new Date())) { goScreen('notes'); $('#ntoday').click(); return; } // today: « Pas encore de journal », a quick note begins it
    toast(`Pas de note du jour le ${window.CortexCal.dayShort(d)}.`, 2500);
    return;
  }
});
