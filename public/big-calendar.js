// Le calendrier en grand (accueil du PC, bouton « Calendrier » des jours suivants) : des semaines qui défilent sans page,
// dix ans de chaque côté. Seules les semaines à l'écran sont dans la page ; leurs jours viennent de la mémoire de l'accueil
// (public/agenda-days.js), lus d'avance autour de ce qu'on regarde. Rien n'est écrit ici : un rendez-vous, une tâche et
// l'ajout ouvrent les fenêtres de l'accueil (public/dashboard.js).
//
//   CortexBigCal.layout(jours, places) → où va chaque chose dans une semaine (pur, testé par require)
//   CortexBigCal.mount(modal, host) → { open(), close(), refresh(), isOpen() }
//     host : day(jour) → { known, failed, events, holiday }, tasks(jour), want(du, au), again() relit ce qui a échoué,
//     group(événements) (les cours d'une journée ensemble), mark(titre, événement ou tâche) → HTML sûr, hour(iso),
//     openEvent(id, ancre), openTask(tâche, ancre), add(jour), closed().
(function (root) {
  'use strict';
  const WEEKS = 520; // before and after this one
  const LINE = 21; // px of a line, its gap included
  const HEAD = 30; // px of the number of a day
  const AHEAD = 6; // weeks read before and after those on screen
  const byStart = (a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  // a stay is drawn as a bar over its days: a whole day, or 24 hours at least (an evening past midnight is a line)
  const isBar = (e) => Boolean(e.allDay || (e.end && new Date(e.end) - new Date(e.start) >= 864e5));

  // days: seven { events, tasks, lines } (lines: what has an hour that day, in order; tasks after them). places: how many
  // lines a day can hold. → { bars: [{ e, col, span, lane }], lines: [{ x, col, lane }], more: seven numbers (« + 3 ») }
  function layout(days, places) {
    const bars = new Map();
    days.forEach((d, col) => { for (const e of d.events) if (isBar(e)) { const b = bars.get(e.id); if (b) b.span = col - b.col + 1; else bars.set(e.id, { e, col, span: 1, lane: 0 }); } });
    const taken = days.map(() => []); // per day, the places used
    const all = [...bars.values()].sort((a, b) => a.col - b.col || b.span - a.span || byStart(a.e, b.e));
    for (const b of all) {
      const cols = taken.slice(b.col, b.col + b.span);
      while (cols.some((c) => c[b.lane])) b.lane++;
      for (const c of cols) c[b.lane] = true;
    }
    const lines = [];
    days.forEach((d, col) => { for (const x of [...d.lines, ...d.tasks]) { let lane = 0; while (taken[col][lane]) lane++; taken[col][lane] = true; lines.push({ x, col, lane }); } });
    // too much for a day: its last place says how many are not shown
    const over = taken.map((c) => c.length > places);
    const more = days.map(() => 0);
    const seen = (lane, cols) => lane < places - 1 || (lane < places && !cols.some((c) => over[c]));
    const range = (b) => Array.from({ length: b.span }, (_, i) => b.col + i);
    return {
      bars: all.filter((b) => { if (seen(b.lane, range(b))) return true; for (const c of range(b)) more[c]++; return false; }),
      lines: lines.filter((l) => { if (seen(l.lane, [l.col])) return true; more[l.col]++; return false; }),
      more,
    };
  }

  function mount(modal, host) {
    const Cal = root.CortexCal;
    const { icon } = root.CortexIcons;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = (s) => modal.querySelector(s);
    const scroll = $('.bc-scroll');
    const sheet = $('.bc-all');
    const title = $('.bc-title');
    const bad = $('.bc-bad');
    const pop = root.document.getElementById('bcDay');
    const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
    const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const now = () => Cal.ymd(new Date());
    const monday = (day) => Cal.keyMove(day, 'Home');
    $('.bc-close').innerHTML = icon('x');

    let isOpen = false;
    let back = null; // what had the focus
    let base = ''; // the Monday of the first week
    let high = 0; // px of a week
    let focus = ''; // the day the arrows move
    let frame = 0;
    let shown = ''; // the weeks last asked for
    const rows = new Map(); // week -> { el, cells, items, html }

    const weekOf = (day) => Math.round((Date.parse(monday(day)) - Date.parse(base)) / (7 * 864e5)); // both at midnight UTC
    const dayAt = (week, col = 0) => Cal.addDays(base, week * 7 + col);
    const cellOf = (day) => rows.get(weekOf(day))?.cells[(new Date(day + 'T12:00:00').getDay() + 6) % 7] || null;

    // ---------- a week ----------
    const timed = (day, events) => host.group(events.filter((e) => !isBar(e) && !e.vacances && Cal.ymd(new Date(e.start)) === day));
    function read(day) {
      const d = host.day(day);
      return { ...d, day, events: d.events.filter((e) => !e.vacances), lines: timed(day, d.events), tasks: host.tasks(day), off: d.events.find((e) => e.vacances)?.title || '' };
    }
    const lineText = (x, day) => (x.lessons ? `<b class="c-num">${esc(host.hour(x.start))}</b> ${x.lessons.length} cours`
      : x.start ? `<b class="c-num">${esc(host.hour(x.start))}</b> ${host.mark(x.title, x)}` : host.mark(x.text, x, day));
    function make(week) {
      const el = root.document.createElement('div');
      el.className = 'bc-w';
      el.setAttribute('role', 'row');
      el.setAttribute('aria-rowindex', String(week + 1));
      const cells = Array.from({ length: 7 }, (_, col) => {
        const c = root.document.createElement('div');
        c.className = 'bc-d';
        c.setAttribute('role', 'gridcell');
        c.dataset.day = dayAt(week, col);
        c.tabIndex = -1;
        el.append(c);
        return c;
      });
      const items = root.document.createElement('div');
      items.className = 'bc-i';
      items.setAttribute('aria-hidden', 'true'); // everything is in the name of the day, then in its window (Entrée)
      el.append(items);
      sheet.append(el);
      return { el, cells, items, html: '', heads: [] };
    }
    function draw(week, row) {
      const td = now();
      const days = row.cells.map((c) => read(c.dataset.day));
      row.el.style.top = week * high + 'px';
      row.el.style.height = high + 'px';
      days.forEach((d, col) => {
        const c = row.cells[col];
        const n = Number(d.day.slice(8));
        const date = new Date(d.day + 'T12:00:00');
        const cls = ['bc-d', d.day === td && 'today', d.day < td && 'past', col > 4 && 'we', d.off && 'vac', n <= 7 && 'top', n === 1 && 'first'].filter(Boolean).join(' ');
        if (c.className !== cls) c.className = cls;
        const off = d.holiday || (d.off && (col === 0 || !days[col - 1].off) ? 'vacances' : '');
        const head = `<span class="bc-n"><b class="c-num">${n}</b>${n === 1 ? ` ${esc(date.toLocaleDateString('fr-FR', { month: 'long' }))}` : ''}</span>${off ? `<em title="${esc(d.holiday || d.off)}">${esc(off)}</em>` : ''}`;
        if (row.heads[col] !== head) { row.heads[col] = head; c.innerHTML = head; }
        const todo = d.tasks.filter((t) => !t.done).length;
        const label = [cap(Cal.dayName(d.day)) + (d.day.slice(0, 4) === td.slice(0, 4) ? '' : ' ' + d.day.slice(0, 4)), d.day === td && "aujourd'hui", d.holiday, d.off, !d.known ? 'pas encore lu' : d.events.length ? plural(d.events.length, 'rendez-vous', 'rendez-vous') : 'aucun rendez-vous', todo && `${todo} à faire`].filter(Boolean).join(', ');
        if (c.getAttribute('aria-label') !== label) c.setAttribute('aria-label', label);
        if (d.day === td) c.setAttribute('aria-current', 'date'); else c.removeAttribute('aria-current');
      });
      const at = layout(days, Math.max(2, Math.floor((high - HEAD - 2) / LINE)));
      const box = (col, span, lane) => `style="left:calc(${col} * 100% / 7 + 4px);width:calc(${span} * 100% / 7 - 8px);top:${HEAD + lane * LINE}px"`;
      const html = at.bars.map(({ e, col, span, lane }) => {
        const [first, last] = root.CortexDays.cover(e);
        const cut = `${first < days[col].day ? ' cut-l' : ''}${last > days[col + span - 1].day ? ' cut-r' : ''}`;
        return `<span class="bc-e bar${cut}${last < td ? ' past' : ''}" data-ev="${esc(e.id)}" data-in="${days[col].day}" title="${esc(e.title)}" ${box(col, span, lane)}>${!e.allDay && !cut.includes('cut-l') ? `<b class="c-num">${esc(host.hour(e.start))}</b> ` : ''}${host.mark(e.title, e)}</span>`;
      }).concat(at.lines.map(({ x, col, lane }) => {
        const day = days[col].day;
        const what = x.lessons ? 'data-open="1"' : x.start ? `data-ev="${esc(x.id)}"` : `data-task="${days[col].tasks.indexOf(x)}"`;
        return `<span class="bc-e${!x.start ? ' todo' : ''}${x.done ? ' done' : ''}${day < td ? ' past' : ''}" ${what} data-in="${day}" title="${esc(x.lessons ? 'Voir les cours' : x.title || x.text)}" ${box(col, 1, lane)}>${lineText(x, day)}</span>`;
      }), at.more.map((n, col) => (n ? `<span class="bc-e more" data-open="1" data-in="${days[col].day}" ${box(col, 1, Math.max(2, Math.floor((high - HEAD - 2) / LINE)) - 1)}>+ ${n}</span>` : '')),
      days.map((d, col) => (d.known || d.failed ? '' : `<i class="c-sk" ${box(col, 1, d.tasks.length)}></i>`))).join('');
      if (row.html !== html) { row.html = html; row.items.innerHTML = html; }
    }

    // ---------- what is on screen ----------
    function paint(all) {
      frame = 0;
      if (!isOpen || !high) return;
      const top = scroll.scrollTop;
      const first = Math.floor(top / high);
      const last = Math.floor((top + scroll.clientHeight - 1) / high);
      const from = Math.max(0, first - 2);
      const to = Math.min(2 * WEEKS, last + 2);
      for (const [week, row] of rows) {
        if (week >= from && week <= to) continue;
        if (row.el.contains(root.document.activeElement)) scroll.focus({ preventScroll: true }); // the arrows go on from what is on screen
        row.el.remove();
        rows.delete(week);
      }
      for (let w = from; w <= to; w++) {
        const row = rows.get(w);
        if (row && !all) continue;
        const r = row || make(w);
        rows.set(w, r);
        draw(w, r);
      }
      // the month of the week read, second from the top (today's own month when it is there); one day takes Tab
      const line = Math.floor(top / high + 1.5);
      const label = cap(Cal.monthLabel(Cal.monthOf(weekOf(now()) === line ? now() : dayAt(line, 3))));
      if (title.textContent !== label) title.textContent = label;
      const f = weekOf(focus);
      const tab = f >= first && f <= last ? focus : dayAt(Math.min(first + 1, last));
      for (const r of rows.values()) for (const c of r.cells) { const t = c.dataset.day === tab ? 0 : -1; if (c.tabIndex !== t) c.tabIndex = t; }
      const span = `${first} ${last}`;
      if (span !== shown || all) { shown = span; host.want(dayAt(Math.max(0, first - AHEAD)), dayAt(Math.min(2 * WEEKS, last + AHEAD))); }
      bad.hidden = ![...rows.values()].some((r) => r.cells.some((c) => { const d = host.day(c.dataset.day); return d.failed && !d.known; }));
    }
    const soon = () => { if (!frame) frame = root.requestAnimationFrame(() => paint(false)); };
    function size() { // five weeks on screen, the same one on top after a change of size
      const was = high && scroll.scrollTop / high;
      high = Math.max(92, Math.floor(scroll.clientHeight / 5));
      sheet.style.height = (2 * WEEKS + 1) * high + 'px';
      if (was) scroll.scrollTop = was * high;
    }
    const inRange = (day) => { const w = weekOf(day); return w >= 0 && w <= 2 * WEEKS; };
    function goTo(day, { smooth = false } = {}) { // its week second from the top
      const top = (weekOf(day) - 1) * high;
      const near = Math.abs(top - scroll.scrollTop) < 12 * high;
      scroll.scrollTo({ top, behavior: smooth && near && !calm.matches ? 'smooth' : 'instant' });
      paint(false);
    }
    function focusDay(day) {
      focus = day;
      const top = weekOf(day) * high;
      if (top < scroll.scrollTop) scroll.scrollTop = top; else if (top + high > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + high - scroll.clientHeight;
      paint(false);
      cellOf(day)?.focus({ preventScroll: true });
    }

    // ---------- the window of a day: everything it holds ----------
    function openDay(day) {
      const cell = cellOf(day);
      const d = read(day);
      const timedOf = d.events.filter((e) => !isBar(e)); // each lesson on its own, an evening begun the day before too
      const line = (w, what, attr, small = '') => `<button type="button" class="c-ln" ${attr}><span class="w">${esc(w)}</span><span class="t">${what}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`;
      pop.innerHTML = `<b id="bcDayTitle">${esc(cap(Cal.dayName(day)))}</b>${d.holiday || d.off ? `<p class="bc-off">${esc([d.holiday, d.off].filter(Boolean).join(' · '))}</p>` : ''}<div class="bc-list">`
        + d.events.filter(isBar).map((e) => line('jour', host.mark(e.title, e), `data-ev="${esc(e.id)}"`, e.location)).join('')
        + timedOf.sort(byStart).map((e) => line(Cal.ymd(new Date(e.start)) === day ? host.hour(e.start) : 'suite', host.mark(e.title, e), `data-ev="${esc(e.id)}"`, e.location)).join('')
        + d.tasks.map((t, i) => line(t.done ? 'fait' : 'à faire', host.mark(t.text, t), `data-task="${i}"`)).join('')
        + `</div><button type="button" class="c-b" data-add>${icon('plus')}Ajouter un rendez-vous</button>`;
      pop.dataset.day = day;
      cell?.focus({ preventScroll: true });
      pop.showPopover();
      const r = (cell || scroll).getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(r.left, root.innerWidth - pop.offsetWidth - 8)) + 'px';
      pop.style.top = Math.max(8, Math.min(r.top + HEAD, root.innerHeight - pop.offsetHeight - 8)) + 'px';
      pop.querySelector('button').focus();
    }
    // an event, a task, the whole day or a new appointment; the focus comes back to the day once the window closes
    function act(t, day) {
      const cell = cellOf(day);
      focus = day;
      if (pop.matches(':popover-open')) pop.hidePopover();
      cell?.focus({ preventScroll: true });
      const what = t?.closest('[data-ev], [data-task], [data-open], [data-add], .bc-n');
      const near = t?.closest('.bc-e') || cell || scroll;
      if (what?.dataset.ev) host.openEvent(what.dataset.ev, near);
      else if (what?.dataset.task) { const task = host.tasks(day)[what.dataset.task]; if (task) host.openTask(task, near); }
      else if (what && !what.hasAttribute('data-add')) openDay(day);
      else host.add(day);
    }

    sheet.addEventListener('click', (e) => { const day = e.target.closest('[data-in]')?.dataset.in || e.target.closest('[data-day]')?.dataset.day; if (day) act(e.target, day); });
    pop.addEventListener('click', (e) => { if (e.target.closest('button')) act(e.target, pop.dataset.day); });
    sheet.addEventListener('focusin', (e) => { const c = e.target.closest('[data-day]'); if (c) focus = c.dataset.day; });
    scroll.addEventListener('scroll', soon, { passive: true });
    scroll.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const onDay = e.target.closest('[data-day]');
      if (onDay && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const d = read(onDay.dataset.day);
        if (d.events.length || d.tasks.length || !d.known) openDay(d.day); else act(null, d.day);
        return;
      }
      const from = onDay ? onDay.dataset.day : dayAt(Math.ceil(scroll.scrollTop / high));
      const next = Cal.keyMove(from, e.key);
      if (!next) return;
      e.preventDefault();
      if (inRange(next)) focusDay(next);
    });
    $('.bc-today').addEventListener('click', () => { focus = now(); goTo(focus, { smooth: true }); });
    $('.bc-again').addEventListener('click', () => { host.again(); paint(true); });
    $('.bc-close').addEventListener('click', () => close());
    modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
    modal.addEventListener('keydown', (e) => { // Tab stays in the window
      if (e.key !== 'Tab') return;
      const all = [...modal.querySelectorAll('button, [tabindex="0"]')].filter((x) => x.getClientRects().length);
      const edge = e.shiftKey ? all[0] : all[all.length - 1];
      if (root.document.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0]).focus({ preventScroll: true });
    });
    // Échap : ce qui est par-dessus se ferme d'abord (une petite fenêtre, la case ＋, la recherche), puis le calendrier
    function onKey(e) {
      if (e.key !== 'Escape') return;
      const over = root.document.querySelector(':popover-open');
      if (!over && [...root.document.querySelectorAll('.modal:not(.hidden)')].some((m) => m !== modal)) return;
      e.stopPropagation();
      if (!over) { e.preventDefault(); close(); }
    }
    const watch = new root.ResizeObserver(() => { if (isOpen) { size(); paint(true); } });

    function open() {
      if (isOpen) return;
      isOpen = true;
      back = root.document.activeElement;
      base = Cal.addDays(monday(now()), -7 * WEEKS);
      focus = now();
      modal.classList.remove('hidden');
      high = 0;
      size();
      watch.observe(scroll);
      root.document.addEventListener('keydown', onKey, true);
      shown = '';
      goTo(focus);
      cellOf(focus)?.focus({ preventScroll: true });
    }
    function close() {
      if (!isOpen) return;
      isOpen = false;
      watch.disconnect();
      root.document.removeEventListener('keydown', onKey, true);
      if (pop.matches(':popover-open')) pop.hidePopover();
      modal.classList.add('hidden');
      for (const r of rows.values()) r.el.remove();
      rows.clear();
      host.closed();
      if (back?.isConnected && back.getClientRects().length) back.focus({ preventScroll: true });
    }
    return { open, close, isOpen: () => isOpen, refresh: () => { if (isOpen) paint(true); } };
  }

  const api = { layout, mount, isBar };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexBigCal = api;
})(typeof self !== 'undefined' ? self : this);
