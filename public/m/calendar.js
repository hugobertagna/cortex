// Cortex sur téléphone : « Calendrier », ouvert depuis Aujourd'hui. En haut des semaines qui défilent, dix ans de chaque
// côté, avec un point par chose ; dessous, le jour touché : les lignes et les feuilles d'Aujourd'hui (day.js, day-sheet.js).
// Seules les semaines proches de l'écran sont dans la page ; leurs jours sont lus d'avance (public/agenda-days.js), et les
// tâches viennent de la journée déjà lue. Rien n'est écrit ici.
'use strict';
const calBox = $('#calBox');
const calScroll = $('#calScroll');
const calWeeks = $('#calWeeks');
const calDay = $('#calDay');
const CAL_WEEKS = 520; // avant et après celle-ci
const CAL_NEAR = 8; // semaines dessinées de chaque côté de l'écran : un doigt vif ne voit pas de blanc
const CAL_AHEAD = 6; // semaines lues d'avance
const CAL_HIGH = 52; // la hauteur d'une semaine (.cal-w, m-day.css)
const CAL_MARKS = 4; // points d'un jour, au plus
// day : le jour touché ; base : le lundi de la première semaine ; rows : semaine → sa ligne ; list : les tâches du jour
// touché ; changed : ce qui vient d'être changé ici, montré avant que l'agenda soit relu : id → { now : l'événement ou
// null, days : ses jours d'avant et d'après, encore à relire, stale : la journée a été relue depuis }
const cal = { day: '', base: '', rows: new Map(), frame: 0, span: '', html: '', list: [], changed: new Map() };
const calDays = window.CortexDays.create({
  read: (from, days) => getJson(`/api/dashboard?only=days&from=${from}&days=${days}`, { headers: { 'X-Cortex': '1' } }),
  changed: (from, to) => calSaid(from, to),
});
// l'agenda se relit par morceaux : un changement d'ici n'est oublié que quand tous ses jours sont relus
function calSaid(from, to) {
  for (const [id, c] of cal.changed) {
    if (c.stale) for (const d of c.days) if (d >= from && d <= to && !calDays.day(d).failed) c.days.delete(d);
    if (!c.days.size) cal.changed.delete(id);
  }
  calDraw();
}
const calToday = () => T.ymd(new Date());
const calMonday = (ymd) => window.CortexCal.keyMove(ymd, 'Home');
const calWeek = (ymd) => Math.round((Date.parse(calMonday(ymd)) - Date.parse(cal.base)) / (7 * 864e5)); // minuit UTC des deux côtés
const calAt = (week, col = 0) => window.CortexCal.addDays(cal.base, week * 7 + col);

// un jour : ses rendez-vous, son férié, ses vacances, ses tâches ; la semaine d'Aujourd'hui est déjà lue
function calRead(ymd) {
  let d = calDays.day(ymd);
  const seen = dv.data?.from && ymd >= dv.data.from && ymd <= T.ymd(T.addDays(T.fromYmd(dv.data.from), dv.data.days - 1));
  if (!d.known && seen) d = { known: true, events: dv.data.events, holiday: (dv.data.holidays || []).find((h) => h.date === ymd)?.name || '' };
  const all = [...d.events.filter((e) => !cal.changed.has(e.id)), ...[...cal.changed.values()].map((c) => c.now).filter(Boolean)].filter((e) => eventDays(e).includes(ymd));
  const tasks = (dv.data?.tasks || []).filter((t) => t.due === ymd && !dv.hidden.has(t.note + t.raw)).sort((a, b) => Number(a.done) - Number(b.done));
  return { ...d, events: all.filter((e) => !e.vacances), off: all.find((e) => e.vacances)?.title || '', tasks };
}
// la dernière lecture d'un événement montré ici, pour sa feuille (day-sheet.js)
const calFind = (id) => (cal.changed.has(id) ? cal.changed.get(id).now : calDays.find(id));
// le même, relu à l'instant dans son jour : déplacé ou renommé, il a changé d'identifiant
async function calSeek(x) {
  const { events } = await getJson(`/api/dashboard?only=days&from=${T.ymd(new Date(x.start))}&days=1`, { headers: { 'X-Cortex': '1' } });
  return events.find((e) => e.id === x.id) || events.find((e) => e.title === x.title && e.start === x.start && e.calendar === x.calendar);
}
function calChange(x, local) { // le même geste que sur la journée, sur une copie
  const copy = [{ ...x }];
  local(copy);
  calKeep(x, copy[0] || null);
}
function calKeep(x, now) {
  const was = cal.changed.get(x.id);
  cal.changed.set(x.id, { now, days: new Set([...(was?.days || []), ...eventDays(x), ...(now ? eventDays(now) : [])]), stale: false });
}

// ---------- les semaines ----------
function calMake(week) {
  const el = document.createElement('div');
  el.className = 'cal-w';
  el.style.top = week * CAL_HIGH + 'px';
  const cells = Array.from({ length: 7 }, (_, col) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.day = calAt(week, col);
    el.append(b);
    return b;
  });
  calWeeks.append(el);
  return { el, cells, heads: [] };
}
function calRow(row, td) {
  row.cells.forEach((b, col) => {
    const ymd = b.dataset.day;
    const d = calRead(ymd);
    const n = Number(ymd.slice(8));
    const todo = d.tasks.filter((t) => !t.done);
    const isTest = (x) => (x.start ? isExam(x.title, { lesson: x.lesson }) : isExam(x.text, { school: x.kind === 'devoir' }));
    const exams = [...d.events, ...todo].filter(isTest).length;
    const events = d.events.filter((e) => !isTest(e));
    const lessons = events.filter(isLesson).length; // les cours d'une journée : un seul point
    const marks = [...Array(exams).fill('ex'), ...Array(events.length - Math.max(0, lessons - 1)).fill('ev'), ...todo.filter((t) => !isTest(t)).map(() => 'td')];
    const cls = ['cal-d', ymd === td && 'today', ymd < td && 'past', (col > 4 || d.off) && 'we', d.holiday && 'hol', n <= 7 && 'top', n === 1 && 'first'].filter(Boolean).join(' ');
    if (b.className !== cls) b.className = cls;
    const html = `${n === 1 ? `<small>${esc(fmtDay(T.fromYmd(ymd), { month: 'short' }))}</small>` : ''}<b>${n}</b><span class="cal-m">${marks.slice(0, CAL_MARKS).map((k) => `<i class="${k}"></i>`).join('')}</span>`;
    if (row.heads[col] !== html) { row.heads[col] = html; b.innerHTML = html; }
    const label = [window.CortexCal.dayName(ymd) + (ymd.slice(0, 4) === td.slice(0, 4) ? '' : ' ' + ymd.slice(0, 4)), ymd === td && 'aujourd\'hui', d.holiday, d.off, exams && plural(exams, 'contrôle'),
      !d.known ? 'pas encore lu' : d.events.length ? `${d.events.length} rendez-vous` : 'aucun rendez-vous', todo.length && `${todo.length} à faire`].filter(Boolean).join(', ');
    if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(ymd === cal.day));
    if (ymd === td) b.setAttribute('aria-current', 'date'); else b.removeAttribute('aria-current');
  });
}
function calPaint(all) {
  cal.frame = 0;
  if (calBox.hidden) return;
  const top = calScroll.scrollTop;
  const first = Math.floor(top / CAL_HIGH);
  const last = Math.floor((top + calScroll.clientHeight - 1) / CAL_HIGH);
  const from = Math.max(0, first - CAL_NEAR);
  const to = Math.min(2 * CAL_WEEKS, last + CAL_NEAR);
  const td = calToday();
  for (const [w, row] of cal.rows) if (w < from || w > to) { row.el.remove(); cal.rows.delete(w); }
  for (let w = from; w <= to; w++) {
    const row = cal.rows.get(w);
    if (row && !all) continue;
    if (!row) cal.rows.set(w, calMake(w));
    calRow(cal.rows.get(w), td);
  }
  // le mois de la deuxième semaine à l'écran ; celui d'aujourd'hui, du jour touché quand il y est
  const line = Math.floor(top / CAL_HIGH + 1.5);
  const near = [cal.day, td].find((d) => calWeek(d) === line) || calAt(line, 3);
  const label = window.CortexCal.monthLabel(window.CortexCal.monthOf(near)).replace(/^./, (c) => c.toUpperCase());
  if ($('#calTitle').textContent !== label) $('#calTitle').textContent = label;
  const span = `${first} ${last}`;
  if (span !== cal.span || all) { cal.span = span; calDays.want(calAt(Math.max(0, first - CAL_AHEAD)), calAt(Math.min(2 * CAL_WEEKS, last + CAL_AHEAD))); }
}

// ---------- le jour touché ----------
function calList() {
  const { day } = cal;
  const td = calToday();
  const d = calRead(day);
  const off = d.holiday || d.off;
  const name = fmtDay(T.fromYmd(day), { weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === td.slice(0, 4) ? {} : { year: 'numeric' }) });
  const rows = [];
  let html = `<h3 class="c-sec">${esc(name.replace(/^./, (c) => c.toUpperCase()))}${off ? `, <span class="hol">${esc(off)}</span>` : ''}</h3>`
    + eventLines(d.events, day, new Date()) + d.tasks.map((t) => taskLine(t, { rows })).join('');
  if (!d.known && d.failed) html = `<div class="dsay">${sayLine('<b>Ce jour ne se lit pas.</b> Cortex ne répond pas.', '<button type="button" class="c-b" data-cretry>Réessayer</button>')}</div>` + html;
  else if (!d.known) html += '<div class="c-ln" aria-busy="true"><span class="w"><i class="c-sk"></i></span><span class="t"><i class="c-sk"></i></span></div>';
  else if (!d.events.length && !d.tasks.length) html += '<p class="dnone">Rien de prévu.</p>';
  cal.list = rows;
  if (html === cal.html) return;
  const key = calDay.contains(document.activeElement) && document.activeElement.dataset.k;
  const under = panels.find((p) => calDay.contains(p.from)); // la feuille ouverte d'ici rendra le focus à sa ligne
  const back = under?.from.dataset.k;
  cal.html = html;
  calDay.innerHTML = `<div class="c-page">${html}</div>`;
  const find = (k) => (k && [...calDay.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k)) || $('#calTitle');
  if (key) find(key).focus({ preventScroll: true });
  if (under) under.from = find(back);
}
// ce qui a changé : l'agenda relu, une tâche cochée, la journée relue (drawDay, day.js)
function calDraw() { if (!calBox.hidden) { calPaint(true); calList(); } }
// la journée vient d'être relue : l'agenda l'est aussi, ce qui se voit reste jusque-là
function calOld() { calDays.old(); for (const c of cal.changed.values()) c.stale = true; }
function calPick(ymd) {
  cal.day = ymd;
  for (const row of cal.rows.values()) for (const b of row.cells) b.setAttribute('aria-pressed', String(b.dataset.day === ymd));
  calList();
  calDay.scrollTop = 0;
}
function calGo(ymd, { smooth = false } = {}) { // sa semaine, la deuxième de l'écran
  const top = (calWeek(ymd) - 1) * CAL_HIGH;
  const near = Math.abs(top - calScroll.scrollTop) < 12 * CAL_HIGH;
  calScroll.scrollTo({ top, behavior: smooth && near && !calm.matches ? 'smooth' : 'instant' });
  calPaint(false);
}

function calOpen() {
  const td = calToday();
  cal.base = window.CortexCal.addDays(calMonday(td), -7 * CAL_WEEKS);
  cal.day = td;
  cal.span = cal.html = '';
  openPanel('cal', calBox, calClose);
  calWeeks.style.height = (2 * CAL_WEEKS + 1) * CAL_HIGH + 'px';
  calGo(td);
  calList();
}
function calClose() {
  closePanel('cal', calBox);
  for (const row of cal.rows.values()) row.el.remove();
  cal.rows.clear();
}

// ---------- toucher ----------
$('#calBack').addEventListener('click', calClose);
$('#calNow').addEventListener('click', () => { calPick(calToday()); calGo(cal.day, { smooth: true }); });
$('#calAdd').addEventListener('click', () => addOpen({ kind: 'event', on: cal.day }));
calScroll.addEventListener('scroll', () => { if (!cal.frame) cal.frame = requestAnimationFrame(() => calPaint(false)); }, { passive: true });
window.addEventListener('resize', () => { if (!calBox.hidden) calPaint(false); }); // le téléphone tourné : plus ou moins de semaines
calWeeks.addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) calPick(b.dataset.day); });
calDay.addEventListener('change', (e) => {
  const row = e.target.matches('.trow .c-ck') && e.target.closest('.trow');
  if (!row) return;
  row.classList.toggle('done', e.target.checked);
  cal.html = ''; // changée à la main : ce que dira le serveur est redessiné
  tickTask(cal.list[row.dataset.i], e.target.checked);
});
calDay.addEventListener('click', (e) => {
  const on = (sel) => e.target.closest(sel);
  const text = on('.ttext');
  if (text) { openSheet('task', cal.list[text.closest('.trow').dataset.i]); return; }
  const ev = on('[data-ev]');
  if (ev) { openSheet('event', calRead(cal.day).events.find((x) => x.id === ev.dataset.ev)); return; }
  const les = on('[data-lessons]');
  if (les) { const k = les.dataset.lessons; if (!lessonsOpen.delete(k)) lessonsOpen.add(k); drawDay(); return; }
  if (on('[data-cretry]')) { calDays.old(); cal.html = ''; loadDay(); calDraw(); }
});
