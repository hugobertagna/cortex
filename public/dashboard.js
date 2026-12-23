/* Cortex: the home page. Today, the week, homework, tasks and projects.
   A task is a checkbox of a note (lib/tasks.js); this page only reads /api/dashboard and calls the task routes.
   School (public/school.js, lib/school.js): public holidays under the days, the lessons of a timetable grouped,
   the tests to come with « Prévoir les révisions », « Interroge-moi » and « Créer des fiches ».
   Flashcards (lib/flashcards.js, public/flashcards.js): the decks and what waits today, « Réviser » opens the review.
   Uses the globals of the page (public/app/, loaded before): $, $$, esc, store, api, toast, toastError, openNote, openAccounts, evDays, askAssistant,
   openReview, openWeekly, weeklyTime, weeklyDefault, remState, REM_APP (public/app/reminders.js), spendState (public/app/spending.js), tricountBlock, triState (public/app/tricount.js) ; CortexDashTime (public/dash-time.js) for the
   ribbon of the day, the ring « fait aujourd'hui » and the layout of the top row.
   The accent tile, its ribbon and the ring always speak of today: the events of today are kept from the last load of the
   current week (st.todayEvents), the week shown may be another one.
   « À lire » : the pages kept by « Lire plus tard » (lib/read-later.js recent, in /api/dashboard), opened as notes. */
(() => {
  const T = window.CortexTasks;
  const S = window.CortexSchool;
  const F = window.CortexFlash;
  const st = {
    lessonsOpen: new Set(), // the days whose lessons are shown one by one
    exams: [], // the tests on screen, by data-x
    decks: [], // the decks of flashcards on screen, by data-deck
    aside: [], // the decks set aside, by data-fc-back
    data: null, error: null, seq: 0, visible: false, stale: true,
    from: null, // first day shown (AAAA-MM-JJ); null: today
    rows: [], // the tasks on screen, by data-i
    allTasks: false, allLate: false,
    add: {}, // what the user forced in the quick add: { kind, due, subject, project, important }
    pop: null, // { mode: 'task' | 'add', task }
    todayEvents: [], // the events that touch today, from the last load of the current week
    expenses: null, // the last answer of /api/expenses
    health: [], // the accounts in trouble on screen
    openDay: null, // the day opened in the week tile (AAAA-MM-JJ)
    fresh: null, // what was just added, marked for a moment where it shows: { hit(task) | hitEvent(event), until, seen }
    ribbonSig: '', ribbonTip: null, // the blocks of the ribbon drawn, the one whose text is under it
  };
  const today = () => T.ymd(new Date());
  const dayOf = (ymd) => T.fromYmd(ymd);
  const fmt = (d, o) => d.toLocaleDateString('fr-FR', o);
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  const hue = (name) => { let h = 7; for (const c of T.plain(name || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const ICON_DATE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>';
  const ICON_FLAG = '<svg class="tflag" viewBox="0 0 24 24" role="img" aria-label="Important"><path d="M6 21V4M6 4h10l-2 4 2 4H6"/></svg>';

  // ---------- loading ----------
  async function load() {
    const seq = ++st.seq;
    st.stale = false;
    if (!st.data) skeleton();
    try {
      const d = await api(`/api/dashboard?from=${st.from || today()}&days=7`);
      if (seq !== st.seq) return;
      st.data = d; st.error = null;
      if (d.from === today()) st.todayEvents = (d.events || []).filter((e) => evDays(e).includes(d.from));
    } catch (e) {
      if (seq !== st.seq) return;
      st.error = e.message || 'Erreur';
    }
    render();
    weeklyLine();
    money();
  }
  function money() {
    expensesBlock();
    spendingBlock(); // public/app/spending.js : les dépenses des mails pour Mes Dépenses
    tricountBlock(); // public/app/tricount.js : celles de Tricount
  }
  let soon = 0;

  // ---------- « Mes dépenses récurrentes » (lib/expenses.js): the bills that come back, an increase in red ----------
  const euro = (v) => v == null ? '—' : v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const PACE = { mensuel: '/mois', trimestriel: '/trimestre', annuel: '/an' };
  function renderExpenses(r) {
    st.expenses = r || null;
    const list = r?.list || [];
    $('#dashExpBlock').classList.toggle('hidden', !list.length);
    moneyChanged();
    if (!list.length) return;
    const missing = list.reduce((s, x) => s + x.missing, 0);
    $('#dashExpCount').textContent = `≈ ${euro(r.total)} par mois`;
    $('#dashExpRead').classList.toggle('hidden', !missing || !r.canRead);
    $('#dashExp').innerHTML = list.map((x) => {
      const up = x.increase ? `<span class="exp-up" title="Avant : ${esc(euro(x.previous))}">+${esc(euro(Math.round((x.last - x.previous) * 100) / 100))} depuis ${esc(fmt(new Date(x.since), { month: 'long', year: 'numeric' }))}</span>` : '';
      const amount = x.last != null ? `${euro(x.last)}${PACE[x.pace] || ''}` : x.missing ? 'montant dans le PDF' : '—';
      return `<div class="xrow"><span class="xwhen${x.increase ? ' soon' : ''}">${esc(amount)}</span>`
        + `<div class="xbody"><button type="button" class="xtitle" data-note="${esc(x.mail)}" title="Ouvrir la dernière : ${esc(x.label)}">${esc(x.name)}</button>`
        + `<span class="xdate">${esc(x.pace)} · dernière le ${esc(fmt(dayOf(x.lastDate), { day: 'numeric', month: 'short' }))}${up ? ' · ' : ''}${up}</span></div><div class="xacts"></div></div>`;
    }).join('');
  }
  async function expensesBlock() {
    try { renderExpenses(await api('/api/expenses')); } catch { $('#dashExpBlock').classList.add('hidden'); moneyChanged(); }
  }
  // the tab « Dépenses » of the tile on the right: there when one of the two blocks of #dashMoneyModal has something
  function moneyChanged() {
    const has = ['#dashSpendBlock', '#dashTriBlock', '#dashExpBlock'].some((id) => !$(id).classList.contains('hidden'));
    $('#dashTabMoney').classList.toggle('hidden', !has);
    $('#actSpend').classList.toggle('hidden', !has); // « Dépenses » in the bar
    $('#dashMoreTile [data-pane="money"]').classList.toggle('hidden', !has);
    renderMoney();
    syncMoreTabs();
  }
  // its summary: one line per recurring bill (name, pace, amount) and, Mes Dépenses connected, what waits to be sent;
  // the two blocks themselves, whole, in #dashMoneyModal (« Ouvrir »)
  function renderMoney() {
    const lines = [];
    const sp = spendState.data;
    // a key revoked or read-only, Mes Dépenses that does not answer: said here (as #dashSpendErr in the window), a dot on the tab
    const err = sp?.account?.connected && !$('#dashSpendBlock').classList.contains('hidden') ? sp.error || sp.account.error || '' : '';
    if (err) lines.push(`<div class="mrow mwarn">Mes Dépenses : ${esc(err)}</div>`);
    else if (sp?.account?.connected && !$('#dashSpendBlock').classList.contains('hidden')) {
      const n = (sp.cards || []).length + (triState.data?.cards || []).length;
      lines.push(`<div class="mrow msend"><b>${n ? esc(plural(n, 'dépense')) + ' à envoyer' : 'Rien à envoyer'}</b><span>Mes Dépenses</span></div>`);
    }
    const tab = $('#dashTabMoney');
    tab.classList.toggle('warn', Boolean(err));
    if (err) tab.setAttribute('aria-description', 'Mes Dépenses a un problème'); else tab.removeAttribute('aria-description');
    if (!$('#dashExpBlock').classList.contains('hidden')) {
      for (const x of st.expenses?.list || []) {
        lines.push(`<div class="mrow"><span class="mname">${esc(x.name)}</span><span class="mpace">${esc(x.pace)}</span>`
          + `<b class="mamt">${esc(x.last != null ? euro(x.last) : '—')}</b></div>`);
      }
    }
    $('#dashMoneySum').innerHTML = lines.join('');
  }
  const moneyModal = $('#dashMoneyModal');
  $('#dashMoneyOpen').addEventListener('click', () => { moneyModal.classList.remove('hidden'); $('[data-close]', moneyModal).focus(); });
  moneyModal.addEventListener('click', (e) => { // a mail of the window (a bill, the source of a card): the window closes, the mail opens
    const note = e.target.closest('[data-note]');
    if (note) { moneyModal.classList.add('hidden'); openNote(note.dataset.note); }
  });
  $('#dashExpRead').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = 'Lecture…';
    try {
      const r = await api('/api/expenses/read', { method: 'POST' });
      renderExpenses(r);
      toast(r.failed ? `${r.read} PDF lus, ${r.failed} injoignables (boîte mail hors ligne ?)` : `${r.read} PDF lus`, 3500);
    } catch (err) { toastError(err); }
    b.disabled = false;
    b.textContent = 'Lire les montants des PDF';
  });

  // ---------- the weekly review (public/app/weekly.js): a discreet line on Sunday and Monday morning ----------
  let weeklySeq = 0;
  async function weeklyLine() {
    const box = $('#dashWeekly');
    const seq = ++weeklySeq;
    if (!weeklyTime()) { box.hidden = true; return; }
    let r;
    try { r = await api('/api/weekly?week=' + weeklyDefault()); } catch { box.hidden = true; return; }
    if (seq !== weeklySeq) return;
    const sum = [
      r.done.tasks.length && plural(r.done.tasks.length, 'tâche cochée', 'tâches cochées'),
      r.done.homework.length && plural(r.done.homework.length, 'devoir fait', 'devoirs faits'),
      r.next.exams.length && plural(r.next.exams.length, 'contrôle', 'contrôles') + ' la semaine prochaine',
    ].filter(Boolean).join(', ');
    $('#dashWeeklyText').innerHTML = `<b>Bilan de ta ${esc(r.week.label)}</b>${sum ? ` · ${esc(sum)}` : ' · une semaine calme'}`;
    box.dataset.week = r.week.start;
    box.hidden = false;
  }
  $('#dashWeeklyOpen').addEventListener('click', () => openWeekly($('#dashWeekly').dataset.week || undefined));
  const reload = () => { clearTimeout(soon); soon = setTimeout(load, 200); };

  function skeleton() {
    const lines = (n) => Array.from({ length: n }, (_, i) => `<div class="skel" style="width:${[72, 54, 86, 61][i % 4]}%"></div>`).join('');
    $('#dashWeek').innerHTML = Array.from({ length: 7 }, (_, i) => `<div class="day">${lines(i % 3 + 1)}</div>`).join('');
    $('#dashWeek').setAttribute('aria-busy', 'true');
    for (const id of ['#dashHomework', '#dashTasks', '#dashProjects']) $(id).innerHTML = lines(4);
  }

  // ---------- rows ----------
  function dueChip(t, td) {
    if (t.done) return '';
    if (!t.due) return `<button type="button" class="tdue none" data-due-of title="Donner une date" aria-label="Donner une date">${ICON_DATE}</button>`;
    const cls = t.due < td ? 'late' : t.due === td ? 'soon' : '';
    return `<button type="button" class="tdue ${cls}" data-due-of title="Changer la date">${esc(T.dueLabel(t.due))}</button>`;
  }
  // where: 'week' (the column says the day), 'list'
  function row(t, td, { where = 'list', meta = '', due = true, subject = false } = {}) {
    const i = st.rows.push(t) - 1;
    const subj = subject && t.subject ? `<span class="subj" style="--h:${hue(t.subject)}">${esc(t.subject)}</span>` : '';
    return `<div class="trow${t.done ? ' done' : ''}" data-i="${i}">`
      + `<input type="checkbox" class="tcheck"${t.done ? ' checked' : ''} aria-label="${esc((t.done ? 'Rouvrir : ' : 'Terminer : ') + t.text)}">`
      + '<div class="tbody">'
      + `<button type="button" class="ttext" title="Ouvrir ${esc(t.noteTitle || t.note)}"><span>${subj}${t.important && !t.done ? ICON_FLAG : ''}${esc(t.text)}</span></button>`
      + (meta && where === 'list' ? `<span class="tmeta">${esc(meta)}</span>` : '')
      + (due ? dueChip(t, td) : '')
      + '</div></div>';
  }
  const empty = (html) => `<p class="dash-empty">${html}</p>`;

  // ---------- render ----------
  function render() {
    if (st.error && !st.data) {
      $('#dashWeek').removeAttribute('aria-busy');
      $('#dashWeek').innerHTML = `<div class="day" style="grid-column:1/-1;min-height:0">${empty(`Le tableau de bord ne se charge pas (${esc(st.error)}). <button type="button" data-retry>Réessayer</button>`)}</div>`;
      for (const id of ['#dashHomework', '#dashTasks', '#dashProjects']) $(id).innerHTML = '';
      return;
    }
    const d = st.data;
    if (!d) return;
    const td = today();
    const now = new Date();
    const keep = keepFocus(); // the focus and the scroll of the opened day, before the rows are drawn again
    st.rows = [];
    const tasks = d.tasks || [];
    const open = tasks.filter((t) => !t.done);
    const late = open.filter((t) => t.due && t.due < td);
    const dueToday = open.filter((t) => t.due === td);
    const fresh = (t) => !t.done || t.doneAt === td; // a task ticked today stays in sight, to untick it

    // header: the day in bold, the date light
    $('#dashDate').innerHTML = `${esc(fmt(now, { weekday: 'long' }))} <span>${esc(fmt(now, { day: 'numeric', month: 'long' }))}</span>`;
    $('#dashWeekNo').textContent = `Semaine ${isoWeek(now)}`;
    const evToday = st.todayEvents.filter((e) => evDays(e).includes(td)); // never the events of another week shown
    renderRibbon(evToday, now);
    renderRing(tasks, td);
    const next = evToday.find((e) => !e.allDay && new Date(e.end || e.start) > now);
    const sum = [];
    const holiday = (d.holidays || []).find((h) => h.date === td);
    if (late.length) sum.push(`<span class="late"><b>${late.length}</b> en retard</span>`);
    if (dueToday.length) sum.push(`<b>${dueToday.length}</b> à faire aujourd'hui`);
    if (next) sum.push(`${esc(next.title)} à <b>${hhmm(next.start)}</b>`);
    else if (evToday.some((e) => e.allDay)) sum.push(esc(evToday.find((e) => e.allDay).title));
    const rest = sum.length ? sum.join(' · ')
      : d.open ? `Rien pour aujourd'hui. ${plural(d.open, 'tâche')} en attente.`
        : 'Rien à faire pour l\'instant. Écris ta première tâche juste en dessous.';
    $('#dashSummary').innerHTML = holiday ? `<span class="ferie">Férié · ${esc(holiday.name)}</span> · ${rest}` : rest;

    renderExams(d.exams || [], td);
    renderCards(d.flashcards);
    renderRead(d.readLater || []);
    renderWeek(d, td, now, late);
    // the rows were drawn again: the opened day too (left alone when nothing changed), unless its week is no longer the one shown
    if (st.openDay) { if (st.openDay >= d.from && st.openDay <= T.ymd(T.addDays(dayOf(d.from), 6))) drawDay(st.openDay, { keep }); else closeDay({ focus: false }); }
    if (keep.head && !document.activeElement?.closest?.('#dashWeek, #dashDayOpen')) $(`#dashWeek .day-head[data-open-day="${keep.head}"]`)?.focus();
    renderHomework(tasks.filter((t) => t.kind === 'devoir' && fresh(t)), td);
    renderTasks(tasks.filter((t) => t.kind !== 'devoir' && fresh(t)), td);
    renderProjects(d.projects || [], td);
    layoutTop();
    syncAdd();
    markFresh();
  }

  // the top row without the tile of the tests or of the cards: the others take their place, sliding (View Transitions)
  // when one comes or goes; not at the first drawing, nor with reduced motion. The tile of the cards stays while a deck
  // is only set aside: its « Paquets » is the way back (« Reprendre »).
  let topSeen = false;
  function layoutTop() {
    const exams = st.exams.length > 0;
    const cards = st.decks.length > 0 || st.aside.length > 0;
    const grid = $('#dash .dash-grid');
    const top = window.CortexDashTime.topLayout({ exams, cards });
    const apply = () => {
      $('#dashExamsBlock').classList.toggle('hidden', !exams);
      $('#dashCardsBlock').classList.toggle('hidden', !cards);
      grid.dataset.top = top;
    };
    const slide = topSeen && st.visible && grid.dataset.top !== top && typeof document.startViewTransition === 'function'
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    topSeen = true;
    if (slide) document.startViewTransition(apply).finished.catch(() => {}); // a transition skipped is no error of the page
    else apply();
  }

  // the ISO week of a day (Monday first, week 1 holds the 4th of January)
  function isoWeek(d) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7)); // the Thursday of its week
    const jan4 = new Date(t.getFullYear(), 0, 4, 12);
    return 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  }

  // ---------- the ribbon of the day (in the accent tile): each timed event of today at its place ----------
  // 8 h to 21 h, wider for an event earlier or later (CortexDashTime.dayRange); a graduation every two hours, the end
  // of the band unlabelled (the band itself is the bound); past blocks faded, the one going on outlined, a line at the
  // hour. Under it, the summary, or the hours, the title and the place of the block hovered or focused.
  const RING = 251.33; // 2π × 40, the circle of #dashRing
  const evTip = (e) => [e.end ? `${hhmm(e.start)}–${hhmm(e.end)}` : hhmm(e.start), e.title, e.location].filter(Boolean).join(' · ');
  // the event of the day that starts first after now (never an all-day one): marked in the ribbon and in the week
  function nextEventId(events, now) {
    let best = null;
    for (const e of events) if (!e.allDay && new Date(e.start) > now && (!best || new Date(e.start) < new Date(best.start))) best = e;
    return best ? best.id : null;
  }
  function renderRibbon(events, now) {
    const D = window.CortexDashTime;
    const td = today();
    const items = D.timed(events, td);
    const range = D.dayRange(items);
    const span = range.to - range.from;
    const nowH = D.hoursOf(now.toISOString(), td);
    const at = (h) => Math.round(((h - range.from) / span) * 10000) / 100;
    // events at the same time share the height of the band in lanes (the columns of CortexDashTime.frieze): each block
    // stays whole, under the mouse and the click
    const lanes = D.frieze(items, range);
    const blocks = D.ribbon(items, range).map((p, i) => `<button type="button" class="rb" data-ev="${esc(p.ev.id)}" data-tip="${esc(evTip(p.ev))}" aria-label="${esc(evTip(p.ev))}" style="left:${p.left}%;width:${p.width}%;--c:${lanes[i].col};--n:${lanes[i].cols}"></button>`);
    const height = Math.max(1, ...lanes.map((l) => l.cols));
    const sig = `${range.from}-${range.to}|${blocks.join('')}`;
    const box = $('#dashRibbon');
    if (sig !== st.ribbonSig) { // the same blocks: only their state and the line of the hour move (a focused block keeps its focus)
      st.ribbonSig = sig;
      box.innerHTML = `<div class="rtrack" style="--lanes:${height}" role="group" aria-label="${esc(`Ta journée, de ${range.from} h à ${range.to} h`)}">${blocks.join('')}<i class="rnow" aria-hidden="true"></i></div>`
        + `<div class="rticks" aria-hidden="true">${D.ticks(range).map((h) => `<span style="left:${at(h)}%">${h} h</span>`).join('')}</div>`;
    }
    const nextId = nextEventId(events, now); // the next one to start today: its block pulses
    $$('.rb', box).forEach((b, i) => { const ph = D.phase(items[i], nowH); b.classList.toggle('past', ph === 'past'); b.classList.toggle('cur', ph === 'cur'); b.classList.toggle('next', b.dataset.ev === nextId); });
    const line = $('.rnow', box);
    line.classList.toggle('out', nowH < range.from || nowH > range.to); // before or after the band: pinned to its edge
    line.style.left = `${at(Math.min(range.to, Math.max(range.from, nowH)))}%`;
    ribbonTip($$('.rb', box).find((b) => b.dataset.ev === st.ribbonTip) || null);
  }
  function ribbonTip(b) {
    st.ribbonTip = b ? b.dataset.ev : null;
    $('#dashRibbonEv').textContent = b ? b.dataset.tip : '';
    $('#dashRibbonEv').hidden = !b;
    $('#dashSummary').hidden = Boolean(b);
  }
  const ribbonBox = $('#dashRibbon');
  const rbOf = (el) => el?.closest?.('#dashRibbon .rb') || null;
  ribbonBox.addEventListener('pointerover', (e) => { if (rbOf(e.target)) ribbonTip(rbOf(e.target)); });
  ribbonBox.addEventListener('pointerout', (e) => { if (!rbOf(e.relatedTarget)) ribbonTip(rbOf(document.activeElement)); });
  ribbonBox.addEventListener('focusin', (e) => { if (rbOf(e.target)) ribbonTip(rbOf(e.target)); });
  ribbonBox.addEventListener('focusout', (e) => { if (!rbOf(e.relatedTarget)) ribbonTip(null); });

  // ---------- the ring: done today out of done today + still due today or late (CortexDashTime.ring) ----------
  function renderRing(tasks, td) {
    const { done, total } = window.CortexDashTime.ring(tasks, td);
    $('#dashRingDone').textContent = String(done);
    $('#dashRingTotal').textContent = String(total);
    $('#dashRingText').textContent = total ? "fait aujourd'hui" : "rien à faire aujourd'hui";
    $('#dashRing').classList.toggle('empty', !total);
    $('#dashRing').setAttribute('aria-label', total ? `Fait aujourd'hui : ${done} sur ${total}` : "Rien à faire aujourd'hui");
    $('#dashRing .ring-v').style.strokeDashoffset = String(total ? Math.round(RING * (1 - done / total) * 100) / 100 : RING);
  }

  // ---------- school: the lessons of a timetable (Pronote) in one line per day, the tests to come ----------
  // a test written in the timetable (« DS Maths ») stays on its own line: it must be seen
  const isLesson = (e) => e.lesson && !e.allDay && !S.isExam(e.title, { lesson: true });
  function lessonsGrouped(evs, ymd) {
    const lessons = evs.filter(isLesson).sort((a, b) => a.start.localeCompare(b.start));
    if (lessons.length < 2 || st.lessonsOpen.has(ymd)) return evs;
    const end = lessons.reduce((m, x) => (new Date(x.end || x.start) > new Date(m) ? x.end || x.start : m), lessons[0].end || lessons[0].start);
    return [...evs.filter((e) => !isLesson(e)), { lessons, allDay: false, start: lessons[0].start, end }];
  }
  function lessonsButton(g, ymd, isToday, now, over) {
    const list = g.lessons;
    const at = (x) => new Date(x.start) <= now && new Date(x.end || x.start) > now;
    const cur = isToday ? list.find(at) : null;
    const nextOne = isToday && !cur ? list.find((x) => new Date(x.start) > now) : null;
    const names = [...new Set(list.map((x) => x.title))];
    const small = cur ? `Maintenant : ${cur.title}${cur.location ? ` (${cur.location})` : ''}`
      : nextOne ? `Ensuite : ${nextOne.title} à ${hhmm(nextOne.start)}`
        : names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '');
    return `<button type="button" class="ev lessons${over ? ' past' : ''}" data-lessons="${ymd}" aria-expanded="false" title="Afficher les ${list.length} cours de la journée">`
      + `<span class="t">${hhmm(g.start)}</span><span class="w"><b>${list.length} cours</b> jusqu'à ${hhmm(g.end)}<small>${esc(small)}</small></span></button>`;
  }

  const two = (long, short) => `<span class="xlong">${long}</span><span class="xshort">${short}</span>`; // the short one in a narrow tile
  // 13px at the bottom: the fade of the tile
  const examsSeen = new window.IntersectionObserver((list) => { for (const e of list) e.target.classList.toggle('off', e.intersectionRatio < .99); },
    { root: $('#dashExams'), rootMargin: '0px 0px -13px', threshold: [0, .99, 1] });
  // the tests of the next three weeks (lib/school.js examsAhead): when, and what to do about them
  function renderExams(list, td) {
    const box = $('#dashExams'); // the tile itself is shown by layoutTop
    $('#dashExamsCount').textContent = list.length ? `${list.length} dans les 3 semaines` : '';
    st.exams = list;
    box.innerHTML = list.map((x, i) => {
      const soon = x.date === td ? 'now' : x.revisions.length && x.revisions[0] === td ? 'soon' : '';
      const subj = x.subject ? `<span class="subj" style="--h:${hue(x.subject)}">${esc(x.subject)}</span>` : '';
      const when = fmt(dayOf(x.date), { weekday: 'short', day: 'numeric', month: 'short' }) + (x.time ? ` · ${hhmm(x.time)}` : '');
      const todo = x.revisions.filter((d) => !x.planned.includes(d));
      const days = (ds) => ds.map((d) => T.dueLabel(d).toLowerCase()).join(' et ');
      const plan = !x.revisions.length ? ''
        : todo.length ? `<button type="button" class="btn-ghost small" data-x-plan title="Ajoute « ${esc(S.revisionText(x.title))} » ${esc(days(todo))} dans tes devoirs" aria-label="Prévoir les révisions">${two('Prévoir les révisions', 'Prévoir')}</button>`
          : `<span class="xok" title="${esc(`Révisions ${days(x.planned)}`)}">${two('Révisions prévues', 'Prévues')}</span>`;
      return `<div class="xrow" data-x="${i}"><span class="xwhen ${soon}">${esc(x.countdown)}</span>`
        + `<div class="xbody"><button type="button" class="xtitle" title="${esc(`Ouvrir : ${x.title}`)}">${subj}${esc(x.title)}</button><span class="xdate">${esc(when)}</span></div>`
        + `<div class="xacts">${plan}<button type="button" class="btn-ghost small" data-x-quiz title="L'assistant te pose des questions sur ce chapitre, à partir de tes cours" aria-label="Interroge-moi (quiz)">${two('Interroge-moi', 'Quiz')}</button>`
        + '<button type="button" class="btn-ghost small" data-x-cards title="L\'assistant prépare une note de fiches de révision tirées de tes cours : rien n\'est enregistré sans toi" aria-label="Créer des fiches">' + two('Créer des fiches', 'Fiches') + '</button></div></div>';
    }).join('');
    // several tests: the buttons of one cut by the edge of the tile wait until they are whole (.off, public/css/home.css)
    examsSeen.disconnect();
    for (const a of $$('.xacts', box)) examsSeen.observe(a);
  }
  async function planRevisions(btn, x) {
    btn.disabled = true;
    btn.textContent = 'Ajout…';
    try {
      const r = await api('/api/school/revisions', { method: 'POST', body: { key: x.key } });
      toast(r.added ? `${r.added > 1 ? `${r.added} révisions ajoutées` : 'Révision ajoutée'} dans tes devoirs : ${r.days.map((d) => T.dueLabel(d).toLowerCase()).join(' et ')}` : 'Les révisions étaient déjà prévues.', 4000);
    } catch (err) { toastError(err); }
    load();
  }
  const quiz = (x) => askAssistant(S.quizPrompt(x, today()));
  const makeCards = (x) => askAssistant(S.cardsPrompt(x, today()));

  // ---------- flashcards: the decks of the notes (#flashcards), what waits today, « Réviser » ----------
  // A deck set aside (« Mettre de côté »: a course that is over) is no longer in the list nor in the counts
  // (lib/flashcards.js): the line under the list names it, « Reprendre » brings it back.
  function renderCards(f) {
    const decks = f?.decks || [];
    const aside = f?.aside || [];
    st.decks = decks; // the tile itself is shown by layoutTop
    st.aside = aside;
    if (!decks.length && !aside.length) return;
    // the mint tile: what waits today in big (« à jour » when nothing), « Réviser » = review all the decks
    const waiting = f.due + f.fresh;
    $('#dashCardsCount').innerHTML = waiting ? `<b>${waiting}</b> ${esc(F.countText(waiting).slice(String(waiting).length + 1))}` : '<b>à jour</b>';
    $('#dashCardsAll').classList.toggle('hidden', !waiting);
    $('#dashCards').innerHTML = decks.map((d, i) => {
      const n = d.due + d.fresh;
      return `<div class="xrow fcrow" data-deck="${i}"><span class="xwhen${n ? ' soon' : ''}">${n ? `${n} aujourd'hui` : 'à jour'}</span>`
        + `<div class="xbody"><span class="xtitle">${esc(d.name)}</span><span class="xdate">${esc(F.deckLine(d))}</span></div>`
        + `<div class="xacts"><button type="button" class="btn-ghost small" data-fc-go${n ? '' : ' disabled'}>Réviser</button>`
        + `<button type="button" class="link-btn small" data-fc-aside aria-label="Mettre de côté le paquet ${esc(d.name)}">Mettre de côté</button></div></div>`;
    }).join('');
    $('#dashCardsAside').classList.toggle('hidden', !aside.length);
    $('#dashCardsAside').innerHTML = aside.length ? `${esc(F.asideText(aside.length))} : ` + aside.map((d, i) => `<span class="fcaside">${esc(d.name)} · `
      + `<button type="button" class="link-btn small" data-fc-back="${i}" aria-label="Reprendre le paquet ${esc(d.name)}">Reprendre</button></span>`).join(', ') : '';
  }
  // the answer is the new list: drawn at once, the focus on what undoes the click (the row or the line just left)
  async function setAside(d, on) {
    try {
      const f = await api('/api/flashcards/aside', { method: 'POST', body: { deck: d.key, aside: on } });
      if (st.data) st.data.flashcards = f;
      renderCards(f);
      layoutTop();
      const i = (on ? st.aside : st.decks).findIndex((k) => k.key === d.key);
      (on ? $(`#dashCardsAside [data-fc-back="${i}"]`) : $(`#dashCards [data-deck="${i}"] [data-fc-aside]`))?.focus();
      toast(on ? `« ${d.name} » est mis de côté : il n'est plus proposé, « Reprendre » le ramène.` : `« ${d.name} » est de nouveau proposé.`, 4000);
    } catch (err) { toastError(err); load(); }
  }

  // ---------- « À lire » : the 5 pages kept last (« Lire plus tard/ »), a click opens the note ----------
  function renderRead(list) {
    $('#dashReadBlock').classList.toggle('hidden', !list.length);
    $('#dashTabRead').classList.toggle('hidden', !list.length);
    syncMoreTabs();
    $('#dashRead').innerHTML = list.map((r) => `<div class="xrow"><span class="xwhen">${r.saved ? esc(fmt(dayOf(r.saved), { day: 'numeric', month: 'short' })) : ''}</span>`
      + `<div class="xbody"><button type="button" class="xtitle" data-note="${esc(r.id)}">${esc(r.title)}</button>${r.site ? `<span class="xdate">${esc(r.site)}</span>` : ''}</div><div class="xacts"></div></div>`).join('');
  }

  function renderWeek(d, td, now, late) {
    const first = dayOf(d.from);
    const isNow = d.from === td;
    const last = T.addDays(first, 6);
    $('#dashWeekTitle').textContent = isNow ? 'Les 7 prochains jours'
      : `Du ${first.getMonth() === last.getMonth() ? first.getDate() : fmt(first, { day: 'numeric', month: 'long' })} au ${fmt(last, { day: 'numeric', month: 'long' })}`;
    $('#dashToday').classList.toggle('hidden', isNow);
    const byDay = new Map();
    for (const e of d.events || []) for (const day of evDays(e)) { if (!byDay.has(day)) byDay.set(day, []); byDay.get(day).push(e); }
    const holidays = new Map((d.holidays || []).map((h) => [h.date, h.name]));
    const cols = [];
    for (let i = 0; i < 7; i++) {
      const date = T.addDays(first, i);
      const ymd = T.ymd(date);
      const isToday = ymd === td;
      const evs = lessonsGrouped((byDay.get(ymd) || []).slice(), ymd)
        .sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
      let body = '';
      const nextId = isToday ? nextEventId(byDay.get(ymd) || [], now) : null;
      let line = isToday; // the "now" line goes before the first event still to come
      // the lessons shown one by one: « Regrouper » stays where the grouped button was, before them (the focus lands there)
      let regroup = st.lessonsOpen.has(ymd) && (byDay.get(ymd) || []).filter(isLesson).length > 1;
      for (const e of evs) {
        const starts = T.ymd(new Date(e.start)) === ymd;
        const end = e.end ? new Date(e.end) : new Date(new Date(e.start).getTime() + 36e5); // no end: one hour, as in the ribbon
        const over = isToday && !e.allDay && end <= now;
        const cur = isToday && !e.allDay && !over && new Date(e.start) <= now;
        // the lessons of a day already begun: the line comes after them (their line says the one going on)
        const ahead = e.lessons ? new Date(e.start) > now : !over && !cur;
        if (line && !e.allDay && ahead && evs.some((x) => !x.allDay)) { body += `<div class="nowline">${hhmm(now)}</div>`; line = false; }
        if (e.lessons) { body += lessonsButton(e, ymd, isToday, now, over); continue; }
        if (regroup && isLesson(e)) { body += `<button type="button" class="dash-more" data-lessons="${ymd}" aria-expanded="true">Regrouper les cours</button>`; regroup = false; }
        body += `<button type="button" class="ev${over ? ' past' : cur ? ' cur' : ''}${e.id === nextId ? ' next' : ''}" data-ev="${esc(e.id)}"><span class="t">${e.allDay ? 'jour' : starts ? hhmm(e.start) : 'suite'}</span>`
          + `<span class="w"><span class="tt">${esc(e.title)}</span>${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></button>`;
      }
      if (line && evs.some((e) => !e.allDay)) body += `<div class="nowline">${hhmm(now)}</div>`;
      const mine = (d.tasks || []).filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
      const lateHere = isToday ? late : [];
      if (evs.length && (mine.length || lateHere.length)) body += '<div class="day-sep"></div>';
      if (lateHere.length) {
        const shown = st.allLate ? lateHere : lateHere.slice(0, 6);
        body += '<div class="day-label">En retard</div>' + shown.map((t) => row(t, td, { where: 'week', subject: true })).join('');
        if (lateHere.length > shown.length) body += `<button type="button" class="dash-more" data-more="late">+ ${plural(lateHere.length - shown.length, 'autre')}</button>`;
        if (mine.length) body += '<div class="day-sep"></div>';
      }
      body += mine.map((t) => row(t, td, { where: 'week', due: false, subject: true })).join('');
      const free = !body;
      if (free && isToday) body = '<div class="day-free">Rien de prévu</div>';
      const ferie = holidays.get(ymd);
      const cls = ['day', isToday && 'today', free && !isToday && 'free', ymd < td && 'past', [0, 6].includes(date.getDay()) && 'weekend', ferie && 'ferie'].filter(Boolean).join(' ');
      const head = `<span class="dnum">${date.getDate()}</span><span>${isToday ? "aujourd'hui" : fmt(date, { weekday: 'short' })}</span>`
        + (ferie ? `<span class="dferie" title="Jour férié : ${esc(ferie)}">${esc(ferie)}</span>` : '');
      cols.push(`<div class="${cls}" data-day="${ymd}"><button type="button" class="day-head" data-open-day="${ymd}" aria-controls="dashDayOpen" aria-expanded="${st.openDay === ymd}" title="Ouvrir ce jour">${head}</button><div class="day-body"${st.openDay ? ' inert' : ''}>${body}</div></div>`);
    }
    const week = $('#dashWeek');
    week.classList.toggle('shifted', !isNow);
    week.removeAttribute('aria-busy');
    week.innerHTML = cols.join('');
    let hint = $('#dashNoCal');
    if (!d.calendars && !(d.events || []).length) {
      if (!hint) { hint = document.createElement('p'); hint.id = 'dashNoCal'; hint.className = 'dash-empty'; hint.style.marginTop = '8px'; hint.inert = Boolean(st.openDay); week.after(hint); }
      hint.innerHTML = 'Aucun agenda connecté : tes rendez-vous Google, Outlook ou iCloud s\'afficheront ici. <button type="button" data-accounts>Connecter un agenda</button>';
    } else hint?.remove();
  }

  // ---------- a day opened in the week tile: its events by the hour (CortexDashTime.frieze), and what is to do ----------
  // an event title or place comes from a calendar: escaped, never markup
  // what to give back after a redraw: the head of a day, the control of the panel that had the focus, its scroll
  function keepFocus() {
    const a = document.activeElement;
    const box = $('#dashDayOpen');
    const out = { head: a?.matches?.('#dashWeek .day-head') ? a.dataset.openDay : null };
    if (!st.openDay) return out;
    const todo = $('.dopen-todo', box);
    out.scroll = todo ? todo.scrollTop : 0;
    if (a && box.contains(a)) {
      const r = a.closest('.trow');
      const t = r && st.rows[r.dataset.i];
      out.focus = { close: a.id === 'dashDayClose', ev: a.closest('[data-ev]')?.dataset.ev || null, task: t ? { note: t.note, line: t.line } : null, check: a.matches('.tcheck') };
    }
    return out;
  }
  function restoreFocus(keep) {
    const box = $('#dashDayOpen');
    const todo = $('.dopen-todo', box);
    if (todo && keep.scroll) todo.scrollTop = keep.scroll;
    const f = keep.focus;
    if (!f) return;
    let el = null;
    if (f.close) el = $('#dashDayClose');
    else if (f.task) {
      const r = $$('.trow', box).find((x) => { const t = st.rows[x.dataset.i]; return t && t.note === f.task.note && t.line === f.task.line; });
      el = r && $(f.check ? '.tcheck' : '.ttext', r);
    } else if (f.ev) el = $$('[data-ev]', box).find((x) => x.dataset.ev === f.ev);
    (el || $('#dashDayClose'))?.focus();
  }
  function drawDay(ymd, { origin = null, fresh = false, keep = null } = {}) {
    const D = window.CortexDashTime;
    const box = $('#dashDayOpen');
    const td = today();
    const date = dayOf(ymd);
    const evs = (st.data?.events || []).filter((e) => evDays(e).includes(ymd)); // each lesson on its own
    const items = D.timed(evs, ymd);
    const range = D.dayRange(items);
    const span = range.to - range.from;
    const at = (h) => Math.round(((h - range.from) / span) * 10000) / 100;
    const nowH = D.hoursOf(new Date().toISOString(), ymd);
    const hours = [];
    const labelled = new Set(D.ticks(range)); // a line every hour, a label every two hours
    for (let h = range.from; h < range.to; h++) hours.push(`<div class="hr" style="top:${at(h)}%">${labelled.has(h) ? `<span>${h} h</span>` : ''}</div>`);
    const blocks = D.frieze(items, range).map((l, i) => {
      const e = l.ev;
      const ph = ymd === td ? D.phase(items[i], nowH) : ymd < td ? 'past' : '';
      return `<button type="button" class="blk${ph ? ' ' + ph : ''}" data-ev="${esc(e.id)}" style="top:${l.top}%;height:${l.height}%;--c:${l.col};--n:${l.cols};--i:${i}" title="${esc(evTip(e))}">`
        + `<span class="bt">${esc(hhmm(e.start))}</span><span class="bw"><b class="btt">${esc(e.title)}</b>${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></button>`;
    });
    const line = ymd === td && nowH >= range.from && nowH <= range.to ? `<i class="fnow" style="top:${at(nowH)}%" aria-hidden="true"></i>` : '';
    const allDay = evs.filter((e) => e.allDay).map((e) => `<button type="button" class="dtag" data-ev="${esc(e.id)}">${esc(e.title)}</button>`).join('');
    const mine = (st.data?.tasks || []).filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
    const todo = mine.length ? mine.map((t) => row(t, td, { where: 'week', due: false, subject: true })).join('') : empty('Rien à faire ce jour-là.');
    const weekday = fmt(date, { weekday: 'long' });
    const html = `<div class="dopen-head"><span class="dname">${esc(weekday.charAt(0).toUpperCase() + weekday.slice(1))} <span>${esc(fmt(date, { day: 'numeric', month: 'long' }))}</span></span>`
      + `<span class="dtags">${allDay}</span><button type="button" class="link-btn" id="dashDayClose" data-day-close>Fermer</button></div>`
      + `<div class="dopen-body"><div class="frise" role="group" aria-label="${esc(`Frise du ${fmt(date, { weekday: 'long', day: 'numeric', month: 'long' })}, de ${range.from} h à ${range.to} h`)}">${hours.join('')}${blocks.join('')}${line}</div>`
      + `<div class="dopen-todo"><div class="dopen-label">À faire ce jour</div>${todo}</div></div>`;
    box.hidden = false;
    if (origin !== null) box.style.transformOrigin = `${origin}px 0`;
    if (html === st.dayHtml && !fresh) return; // nothing changed: the focus and the scroll stay where they are
    st.dayHtml = html;
    box.classList.toggle('fresh', fresh);
    box.innerHTML = html;
    if (keep) restoreFocus(keep);
  }
  function openDay(ymd, head) {
    const tile = $('#dashWeek').closest('.tile');
    const t = tile.getBoundingClientRect();
    const h = head.getBoundingClientRect();
    const col = head.closest('.day').getBoundingClientRect();
    $('#dashDayOpen').style.top = `${Math.round(h.bottom - t.top + 8)}px`; // under the heads of the days, which stay to click
    st.openDay = ymd;
    for (const b of $$('#dashWeek .day-head')) b.setAttribute('aria-expanded', String(b === head));
    weekInert(true);
    drawDay(ymd, { origin: Math.round(col.left + col.width / 2 - t.left - 16), fresh: true });
    $('#dashDayClose').focus();
  }
  // the columns under the panel are out of reach while it is open (Tab and Shift+Tab stay in the panel or the heads)
  function weekInert(on) { for (const b of $$('#dashWeek .day-body, #dashNoCal')) b.inert = on; }
  function closeDay({ focus = true } = {}) {
    const ymd = st.openDay;
    if (!ymd) return;
    st.openDay = null; st.dayHtml = '';
    const box = $('#dashDayOpen');
    box.hidden = true;
    box.innerHTML = '';
    for (const b of $$('#dashWeek .day-head')) b.setAttribute('aria-expanded', 'false');
    weekInert(false);
    if (focus) $(`#dashWeek .day-head[data-open-day="${ymd}"]`)?.focus();
  }

  function renderHomework(list, td) {
    const todo = list.filter((t) => !t.done).length;
    $('#dashHwCount').textContent = todo ? String(todo) : ''; // the tab « Devoirs · n »
    if (!list.length) {
      $('#dashHomework').innerHTML = empty('Aucun devoir en attente. Écris par exemple <code>Maths : exercices 12 à 15 pour jeudi</code> dans la barre du haut, ou demande-le à l\'assistant.');
      return;
    }
    const groups = new Map();
    for (const t of list) { const k = t.subject || 'Autres'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
    $('#dashHomework').innerHTML = [...groups].map(([name, ts]) => {
      const left = ts.filter((t) => !t.done).length;
      return `<div class="hw-group"><div class="hw-head"><i style="--h:${hue(name)}"></i>${esc(name)}<span>${left || ''}</span></div>${ts.map((t) => row(t, td)).join('')}</div>`;
    }).join('');
  }

  function renderTasks(list, td) {
    const todo = list.filter((t) => !t.done).length;
    $('#dashTasksCount').textContent = todo ? String(todo) : ''; // the tab « Tâches · n »
    if (!list.length) {
      $('#dashTasks').innerHTML = empty('Rien à faire. Toute case à cocher de tes notes (<code>- [ ] appeler le garage</code>) apparaît ici, où qu\'elle soit.');
      return;
    }
    const shown = st.allTasks ? list : list.slice(0, 10);
    const inbox = T.plain('Tâches');
    $('#dashTasks').innerHTML = shown.map((t) => row(t, td, { meta: t.project || (T.plain(t.noteTitle || '') === inbox ? '' : t.noteTitle || '') })).join('')
      + (list.length > shown.length ? `<button type="button" class="dash-more" data-more="tasks">Afficher les ${list.length - shown.length} autres</button>` : '');
  }

  function renderProjects(list, td) {
    const live = list.filter((p) => !p.archived);
    if (!live.length) {
      $('#dashProjects').innerHTML = empty(list.length ? 'Tous tes projets sont terminés.' : 'Un projet est une note du dossier <code>Projets</code>, avec ses tâches. Crée le premier avec « Nouveau projet ».');
      return;
    }
    $('#dashProjects').innerHTML = live.map((p) => {
      const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
      const nextDue = p.next?.due ? ` · <span class="${p.next.due < td ? 'late' : ''}">${esc(T.dueLabel(p.next.due))}</span>` : '';
      const next = p.next ? `Ensuite : ${esc(p.next.text)}${nextDue}` : p.total ? 'Toutes les tâches sont faites' : 'Pas encore de tâche';
      const due = p.due ? `<span class="${p.due < td ? 'late' : ''}">pour ${esc(T.dueLabel(p.due).toLowerCase())}</span>${p.total ? ' · ' : ''}` : '';
      return `<div class="prow"><button type="button" class="pname" data-note="${esc(p.note)}">${esc(p.name)}</button>`
        + `<span class="pcount">${due}${p.total ? `${p.done}/${p.total}` : ''}</span>`
        + (p.total ? `<div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Avancement de ${esc(p.name)}"><i style="width:${pct}%"></i></div>` : '')
        + `<div class="pnext">${next}</div></div>`;
    }).join('');
  }

  // ---------- quick add ----------
  // the calendars Cortex may write to (/api/dashboard: writable); the one picked last is remembered
  const writable = () => st.data?.writable || [];
  const calKey = (c) => `${c.account}|${c.id || c.calendar}`;
  function calIndex() {
    const list = writable();
    if ('cal' in st.add) return st.add.cal;
    let saved = null;
    try { saved = localStorage.getItem('cortexRdvCal'); } catch { /* private mode */ }
    const i = list.findIndex((c) => calKey(c) === saved);
    return i >= 0 ? i : Math.max(0, list.findIndex((c) => c.primary));
  }
  const plusHour = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
  function draft() {
    const raw = $('#dashInput').value;
    const q = T.parseQuick(raw, new Date(), { subjects: st.data?.subjects || [] });
    const f = st.add;
    let kind = f.kind || (q.event && writable().length ? 'rdv' : q.kind);
    if (kind === 'rdv' && !writable().length) kind = q.kind;
    if (kind === 'rdv') { // an appointment: written in an agenda, not in a note
      const ev = q.event;
      const start = 'start' in f ? f.start : ev?.start || '';
      return {
        kind, text: ev?.title || q.text || T.oneLine(raw, 200),
        due: ('due' in f ? f.due : ev?.date || q.due) || today(),
        start, end: 'end' in f ? f.end : ev?.end || plusHour(start), cal: calIndex(), important: false,
      };
    }
    let text = q.text || T.oneLine(raw, 300);
    if (kind === 'task' && q.kind === 'devoir' && q.subject && !f.subject) text = `${q.subject} : ${text}`; // forced back to a task: keep the word
    return {
      text, kind,
      due: 'due' in f ? f.due : q.due,
      subject: kind === 'devoir' ? ('subject' in f ? f.subject : q.subject) || null : null,
      project: kind === 'task' ? f.project || null : null,
      important: 'important' in f ? f.important : Boolean(q.important),
    };
  }
  function syncAdd() {
    const d = draft();
    const has = Boolean($('#dashInput').value.trim());
    $('#dashSubmit').disabled = !has || st.adding;
    $$('#dashKind button').forEach((b) => { const on = b.dataset.kind === d.kind; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    const cals = writable();
    $('#dashKindRdv').classList.toggle('hidden', !cals.length);
    $('#dashInput').placeholder = cals.length ? 'Ajouter : « DM de maths pour jeudi », « match samedi 15h30 »…' : 'Ajouter : « DM de maths pour jeudi », « appeler mamie demain »…';
    const rdv = d.kind === 'rdv';
    const when = $('#dashWhen');
    when.classList.toggle('on', Boolean(d.due));
    $('span', when).textContent = d.due ? T.dueLabel(d.due) : 'Sans date';
    $('#dashTimeWrap').classList.toggle('hidden', !rdv);
    $('#dashTimeWrap').classList.toggle('on', rdv && Boolean(d.start));
    $('#dashCalWrap').classList.toggle('hidden', !rdv);
    $('#dashImportant').classList.toggle('hidden', rdv);
    if (rdv) {
      for (const [id, v] of [['#dashStart', d.start], ['#dashEnd', d.end]]) if (document.activeElement !== $(id)) $(id).value = v || '';
      const accounts = new Set(cals.map((c) => c.account));
      fill($('#dashCal'), cals.map((c, i) => [String(i), accounts.size > 1 && c.label !== c.of ? `${c.label} · ${c.of}` : c.label]), String(d.cal));
    }
    $('#dashImportant').setAttribute('aria-pressed', d.important);
    const subjects = st.data?.subjects || T.SUBJECTS;
    const sw = $('#dashSubjectWrap');
    sw.classList.toggle('hidden', d.kind !== 'devoir');
    sw.classList.toggle('on', Boolean(d.subject));
    fill($('#dashSubject'), [['', 'Matière'], ...[...new Set([...(d.subject ? [d.subject] : []), ...subjects])].map((s) => [s, s])], d.subject || '');
    const projects = (st.data?.projects || []).filter((p) => !p.archived);
    const pw = $('#dashProjectWrap');
    pw.classList.toggle('hidden', d.kind !== 'task' || !projects.length);
    pw.classList.toggle('on', Boolean(d.project));
    fill($('#dashProject'), [['', 'Aucun projet'], ...projects.map((p) => [p.name, p.name])], d.project || '');
  }
  function fill(sel, options, value) {
    const sig = JSON.stringify(options);
    if (sel._sig !== sig) { sel._sig = sig; sel.innerHTML = options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''); }
    if (document.activeElement !== sel) sel.value = value;
  }
  // ---------- what was just added: the card under the bar (public/added.js), and its row marked for a moment ----------
  const A = window.CortexAdded;
  const FRESH_MS = 4000; // as st-fresh in public/css/home.css
  const added = A.mount($('#dashAdded'), { say: (text) => toast(text, 6000), home: () => $('#dashInput') });
  // the home page left while the agendas were read: said at the bottom of the page instead
  const tell = (kind, v, undo) => {
    if (st.visible) return added[kind](v, undo);
    added.close();
    toast([v.head, v.title, ...v.lines].filter(Boolean).join(' · '), 8000);
  };
  // an agenda is read again after the write: its event may show a few seconds later
  const mark = (hit) => { st.fresh = { until: Date.now() + 30000, seen: 0, ...hit }; };
  function markFresh() { // after each drawing: the rows are new elements
    const f = st.fresh;
    if (!f) return;
    const now = Date.now();
    if (now > (f.seen ? f.seen + FRESH_MS : f.until)) { st.fresh = null; return; }
    const ids = new Set(f.hitEvent ? (st.data?.events || []).filter(f.hitEvent).map((e) => e.id) : []);
    const els = [...$$('#dash .trow').filter((r) => f.hit?.(st.rows[r.dataset.i])),
      ...$$('#dashWeek [data-ev], #dashDayOpen [data-ev]').filter((e) => ids.has(e.dataset.ev))];
    if (!els.length) return;
    if (!f.seen) {
      f.seen = now;
      setTimeout(() => { if (st.fresh === f) st.fresh = null; for (const e of $$('#dash .fresh-add')) e.classList.remove('fresh-add'); if (st.fresh) markFresh(); }, FRESH_MS);
      for (const e of els) { // in a column or a list longer than its tile: brought into sight
        const box = e.closest('.day-body, .tile-scroll, .dopen-todo');
        if (!box || box.scrollHeight <= box.clientHeight) continue;
        const r = e.getBoundingClientRect(); const b = box.getBoundingClientRect();
        if (r.bottom > b.bottom - 18) box.scrollTop += r.bottom - b.bottom + 18; else if (r.top < b.top) box.scrollTop -= b.top - r.top;
      }
    }
    for (const e of els) { e.style.setProperty('--at', `${f.seen - now}ms`); e.classList.add('fresh-add'); }
  }
  // this page, or the application around it, shows the reminders the server gives (public/app/reminders.js)
  const reminds = () => Boolean(remState.settings) && !remState.elsewhere && (!remState.remote || REM_APP);

  // an appointment: straight into the agenda picked (the user's own click, no card). Returns the field to correct when
  // something is missing (true: nothing to focus), null when it is added.
  async function addAppointment(d) {
    const missing = (text, field) => { added.fail({ head: 'Pas encore ajouté', title: '', lines: [text] }); return field ? $(field) : true; };
    const at = (hm) => new Date(`${d.due}T${hm}:00`);
    if (!d.start) return missing("Donne l'heure du début du rendez-vous.", '#dashStart');
    const start = at(d.start);
    const end = d.end ? at(d.end) : new Date(start.getTime() + 36e5);
    if (isNaN(start) || isNaN(end)) return missing('Date ou heure illisible.');
    if (end <= start) return missing('La fin doit être après le début.', '#dashEnd');
    const cal = writable()[d.cal];
    if (!cal) return missing('Choisis un agenda.', '#dashCal');
    added.wait('Je regarde tes agendas, puis je l\'ajoute…'); // every agenda is read again first: a few seconds
    const before = new Set((st.data?.events || []).map((e) => e.id));
    const r = await api('/api/calendar/event', { method: 'POST', body: { op: 'create', accountId: cal.account, calendar: cal.calendar, calendarId: cal.id || undefined, title: d.text, start: start.toISOString(), end: end.toISOString() } });
    try { localStorage.setItem('cortexRdvCal', calKey(cal)); } catch { /* private mode */ }
    const title = r.title || d.text;
    mark({ hitEvent: (e) => !before.has(e.id) && e.title === title && new Date(e.start).getTime() === start.getTime() });
    const undo = r.undo && (async () => {
      await api('/api/calendar/event', { method: 'POST', body: { op: 'undo', undo: r.undo } });
      st.fresh = null;
      setTimeout(load, 2500);
    });
    tell('done', A.event({ title, start, end, calendar: cal.label, reminder: reminds() ? r.reminder : null }), undo || null);
    setTimeout(load, 2500); // the agenda is read again after the write
    return null;
  }
  async function addTask(d) {
    const { task } = await api('/api/tasks', { method: 'POST', body: d });
    const mine = { note: task.note, line: task.line, raw: task.raw };
    mark({ hit: (t) => t?.note === task.note && t.raw === task.raw && t.line === task.line });
    tell('done', A.task(task), async () => {
      try { await api('/api/tasks/remove', { method: 'POST', body: mine }); } catch (e) {
        throw e.status === 409 ? Object.assign(new Error('La tâche a changé entre-temps : supprime-la depuis ta liste.'), { status: 409 }) : e;
      }
      st.fresh = null;
      load();
    });
    return null;
  }
  async function submitAdd(e) {
    e.preventDefault();
    const d = draft();
    if (!d.text.trim() || st.adding) return;
    const raw = $('#dashInput').value;
    st.adding = true; syncAdd();
    let field = null;
    try {
      field = await (d.kind === 'rdv' ? addAppointment(d) : addTask(d));
      if (!field) {
        if ($('#dashInput').value === raw) { $('#dashInput').value = ''; st.add = {}; $('#dashAdd').classList.add('quiet'); } // else the next one is being typed: it stays
        load();
      }
    } catch (err) { tell('fail', A.failure(err, { where: d.kind === 'rdv' ? 'ton agenda' : 'ta liste' })); }
    st.adding = false; syncAdd();
    // the focus comes back to the bar, unless the user went elsewhere meanwhile
    const at = document.activeElement;
    if (st.visible && (!at || at === document.body || $('#dashAdd').contains(at))) (field?.focus ? field : $('#dashInput')).focus();
  }

  // ---------- writing ----------
  const ref = (t) => ({ note: t.note, line: t.line, raw: t.raw });
  async function write(path, body) {
    try { await api(path, { method: 'POST', body }); } catch (e) {
      toast(e.status === 409 ? 'Cette note a changé entre-temps : liste mise à jour.' : e.message, 3500);
    }
    load();
  }
  // at once, before the answer: every row of the same task (the week, the lists, the day opened) and the ring;
  // the lists are drawn again when the note is written (load)
  function toggle(box) {
    const t = st.rows[box.closest('.trow').dataset.i];
    if (!t) return;
    const on = box.checked;
    const td = today();
    t.done = on;
    t.doneAt = on ? td : null;
    for (const r of $$('#dash .trow')) {
      const o = st.rows[r.dataset.i];
      if (!o || o.note !== t.note || o.line !== t.line) continue;
      r.classList.toggle('done', on);
      const c = $('.tcheck', r);
      c.checked = on;
      c.setAttribute('aria-label', (on ? 'Rouvrir : ' : 'Terminer : ') + o.text);
    }
    if (st.data) renderRing(st.data.tasks || [], td);
    write('/api/tasks/toggle', { ...ref(t), done: on });
  }

  // ---------- the date popover ----------
  const pop = $('#dashPop');
  function placeUnder(el, anchor) { // under the anchor, or above it when the window ends
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth; const h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    el.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  }
  function openPop(anchor, state) {
    st.pop = state;
    const rm = $('#dashPopRemove');
    rm.classList.toggle('hidden', state.mode !== 'task');
    rm.textContent = 'Supprimer la tâche'; delete rm.dataset.sure;
    $('#dashPopDate').value = (state.mode === 'task' ? state.task.due : draft().due) || '';
    $('#dashPopDate').min = '';
    pop.showPopover();
    placeUnder(pop, anchor);
    $('button', pop).focus();
  }
  function nextDow(dow) { const n = new Date(); let add = (dow - n.getDay() + 7) % 7; if (!add) add = 7; return T.ymd(T.addDays(n, add)); }
  function pickDue(due) {
    const s = st.pop;
    pop.hidePopover();
    if (!s) return;
    if (s.mode === 'add') { st.add.due = due; syncAdd(); $('#dashInput').focus(); return; }
    if ((s.task.due || null) !== due) write('/api/tasks/due', { ...ref(s.task), due });
  }
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-due]');
    if (!b) return;
    const k = b.dataset.due;
    if (k === 'remove') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Confirmer la suppression'; return; }
      const s = st.pop; pop.hidePopover();
      if (s?.task) write('/api/tasks/remove', ref(s.task));
      return;
    }
    pickDue(k === 'today' ? today() : k === 'tomorrow' ? T.ymd(T.addDays(new Date(), 1)) : k === 'saturday' ? nextDow(6) : k === 'monday' ? nextDow(1) : null);
  });
  // the options of the quick add stay open while its date is picked in the popover
  pop.addEventListener('toggle', (e) => $('#dashAdd').classList.toggle('pick', e.newState === 'open' && st.pop?.mode === 'add'));
  // the decks of flashcards (« Paquets », popovertarget): under their button
  const decks = $('#dashDecks');
  decks.addEventListener('toggle', (e) => { if (e.newState === 'open') placeUnder(decks, $('#dashDecksBtn')); });
  $('#dashPopDate').addEventListener('change', (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) pickDue(e.target.value); });

  // ---------- an event of the week: moved, renamed or deleted from here ----------
  const evPop = $('#evPop');
  let evCur = null;
  let evSeq = 0; // one per opening of the window: a write ending later never closes or unlocks another event's
  const hmOf = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function openEvent(anchor) {
    const e = [...(st.data?.events || []), ...st.todayEvents].find((x) => x.id === anchor.dataset.ev); // the ribbon: today, whatever week is shown
    if (!e) return openNote(anchor.dataset.ev);
    evCur = e;
    evSeq++;
    const s = new Date(e.start);
    const several = !e.allDay && e.end && T.ymd(new Date(new Date(e.end) - 1)) !== T.ymd(s); // over several days: the hours stay in the agenda
    $('#evPopTitle').textContent = e.title;
    $('#evPopWhere').textContent = [fmt(s, { weekday: 'long', day: 'numeric', month: 'long' }) + (e.allDay ? ' · journée entière' : ` · ${hhmm(e.start)}${e.end ? '–' + hhmm(e.end) : ''}`), e.location, e.calendar].filter(Boolean).join(' · ');
    const can = !e.blocked;
    const note = e.blocked || (e.recurring ? 'Cet événement se répète : seule cette fois sera changée.' : '')
      || (e.allDay || several ? 'Ici, seul son titre se change ; son jour et ses heures, dans ton agenda.' : '');
    $('#evPopNote').textContent = note;
    $('#evPopNote').classList.toggle('hidden', !note);
    for (const id of ['#evPopEdit', '#evPopDelete', '#evPopSave']) $(id).classList.toggle('hidden', !can);
    $('.ev-pop-row', evPop).classList.toggle('hidden', e.allDay || several);
    $('#evPopName').value = e.title;
    $('#evPopDay').value = T.ymd(s);
    $('#evPopStart').value = hmOf(e.start);
    $('#evPopEnd').value = e.end ? hmOf(e.end) : plusHour(hmOf(e.start));
    const del = $('#evPopDelete');
    delete del.dataset.sure; del.textContent = 'Supprimer';
    $('#evPopSave').disabled = false; del.disabled = false;
    evPop.showPopover();
    placeUnder(evPop, anchor);
    (can ? $('#evPopName') : $('#evPopOpen')).focus();
  }
  async function writeEvent(body, done) {
    const seq = evSeq;
    const title = evCur?.title;
    const btns = [$('#evPopSave'), $('#evPopDelete')];
    btns.forEach((b) => { b.disabled = true; });
    try {
      await api('/api/calendar/event', { method: 'POST', body });
      if (seq === evSeq) evPop.hidePopover();
      if (added.state() === 'ok') added.close(); // what it says may no longer be true
      toast(done, 3000);
      setTimeout(load, 2500); // the agenda is read again after the write
    } catch (err) { toast(seq === evSeq ? err.message : `« ${title} » : ${err.message}`, 6000); }
    if (seq === evSeq) btns.forEach((b) => { b.disabled = false; });
  }
  evPop.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const e = evCur;
    if (!e || e.blocked) return;
    const body = { op: 'update', event: e.id };
    const title = $('#evPopName').value.trim();
    if (!title) { toast('Le titre ne peut pas être vide.', 3000); return $('#evPopName').focus(); }
    if (title !== e.title) body.title = title;
    if (!$('.ev-pop-row', evPop).classList.contains('hidden')) {
      const day = $('#evPopDay').value;
      const start = new Date(`${day}T${$('#evPopStart').value}:00`);
      const end = new Date(`${day}T${$('#evPopEnd').value}:00`);
      if (isNaN(start) || isNaN(end)) { toast('Jour ou heure illisible.', 3000); return; }
      if (end <= start) { toast('La fin doit être après le début.', 3000); return $('#evPopEnd').focus(); }
      if (start.getTime() !== new Date(e.start).getTime()) body.start = start.toISOString();
      if (!e.end || end.getTime() !== new Date(e.end).getTime()) body.end = end.toISOString();
    }
    if (Object.keys(body).length === 2) { evPop.hidePopover(); return; } // nothing changed
    writeEvent(body, body.start ? `Déplacé : ${T.dueLabel(T.ymd(new Date(body.start))).toLowerCase()} à ${hhmm(body.start)}` : 'Événement modifié');
  });
  $('#evPopDelete').addEventListener('click', (ev) => {
    const b = ev.currentTarget;
    if (!evCur || evCur.blocked) return;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Confirmer la suppression'; return; }
    writeEvent({ op: 'delete', event: evCur.id }, `« ${evCur.title} » supprimé de ton agenda`);
  });
  $('#evPopOpen').addEventListener('click', () => { evPop.hidePopover(); if (evCur) openNote(evCur.id); });
  $('#evPopStart').addEventListener('change', (ev) => { // the event keeps its length
    const e = evCur;
    if (!e || !ev.target.value) return;
    const len = e.end ? new Date(e.end) - new Date(e.start) : 36e5;
    const s = new Date(`2000-01-01T${ev.target.value}:00`);
    const end = new Date(s.getTime() + len);
    if (end.getDate() === s.getDate()) $('#evPopEnd').value = hmOf(end.toISOString());
  });

  // ---------- events ----------
  const dash = $('#dash');
  dash.addEventListener('change', (e) => { if (e.target.classList.contains('tcheck')) toggle(e.target); });
  dash.addEventListener('click', (e) => {
    const t = e.target;
    const rowEl = t.closest('.trow');
    if (rowEl && t.closest('.ttext')) return openNote(st.rows[rowEl.dataset.i].note);
    if (rowEl && t.closest('[data-due-of]')) return openPop(t.closest('[data-due-of]'), { mode: 'task', task: st.rows[rowEl.dataset.i] });
    if (t.closest('[data-day-close]')) return closeDay();
    const dh = t.closest('[data-open-day]');
    if (dh) return st.openDay === dh.dataset.openDay ? closeDay() : openDay(dh.dataset.openDay, dh);
    const les = t.closest('[data-lessons]');
    if (les) {
      const day = les.dataset.lessons;
      if (st.lessonsOpen.has(day)) st.lessonsOpen.delete(day); else st.lessonsOpen.add(day);
      render();
      return $(`#dashWeek [data-lessons="${day}"]`)?.focus();
    }
    const xr = t.closest('.xrow[data-x]');
    if (xr) {
      const x = st.exams[xr.dataset.x];
      if (!x) return;
      if (t.closest('[data-x-plan]')) return planRevisions(t.closest('[data-x-plan]'), x);
      if (t.closest('[data-x-quiz]')) return quiz(x);
      if (t.closest('[data-x-cards]')) return makeCards(x);
      if (t.closest('.xtitle')) return openNote(x.note || x.event);
      return;
    }
    const go = t.closest('[data-fc-go]');
    if (go) { const d = st.decks[go.closest('[data-deck]').dataset.deck]; return d && openReview(d.key, d.name); }
    if (t.closest('#dashCardsAll')) return openReview(null, '');
    const put = t.closest('[data-fc-aside]');
    if (put) { const d = st.decks[put.closest('[data-deck]').dataset.deck]; return d && setAside(d, true); }
    const back = t.closest('[data-fc-back]');
    if (back) { const d = st.aside[back.dataset.fcBack]; return d && setAside(d, false); }
    const ev = t.closest('[data-ev]'); if (ev) return e.ctrlKey || e.metaKey ? openNote(ev.dataset.ev) : openEvent(ev);
    const note = t.closest('[data-note]'); if (note) return openNote(note.dataset.note);
    const more = t.closest('[data-more]');
    if (more) { if (more.dataset.more === 'late') st.allLate = true; else st.allTasks = true; return render(); }
    if (t.closest('[data-retry]')) { st.error = null; return load(); }
    if (t.closest('[data-accounts]')) return openAccounts();
  });
  // Escape closes the opened day, not when it closes a popover first (the decks: #dashDecks is in #dash)
  dash.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.openDay && !e.defaultPrevented && !e.target.closest?.('[popover]')) { e.stopPropagation(); closeDay(); } });
  $('#dashAdd').addEventListener('submit', submitAdd);
  $('#dashInput').addEventListener('input', syncAdd);
  // the options come back with the next word, a click in the bar or a new focus; a failure is over once something changes
  const awake = () => $('#dashAdd').classList.remove('quiet');
  $('#dashInput').addEventListener('input', awake);
  $('#dashInput').addEventListener('pointerdown', awake);
  $('#dashAdd').addEventListener('focusout', (e) => { if (!$('#dashAdd').contains(e.relatedTarget)) awake(); });
  for (const type of ['input', 'change']) $('#dashAdd').addEventListener(type, () => { if (added.state() === 'bad') added.close(); });
  $('#dashInput').addEventListener('keydown', (e) => { if (e.key === 'Escape' && (e.target.value || added.state())) { if (e.target.value) { e.target.value = ''; st.add = {}; syncAdd(); } if (!st.adding) added.close(); e.stopPropagation(); } });
  $('#dashKind').addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (!b) return; st.add.kind = b.dataset.kind; syncAdd(); $('#dashInput').focus(); });
  $('#dashWhen').addEventListener('click', (e) => openPop(e.currentTarget, { mode: 'add' }));
  $('#dashImportant').addEventListener('click', () => { st.add.important = !draft().important; syncAdd(); });
  $('#dashSubject').addEventListener('change', (e) => { st.add.subject = e.target.value || null; syncAdd(); });
  $('#dashProject').addEventListener('change', (e) => { st.add.project = e.target.value || null; syncAdd(); });
  $('#dashCal').addEventListener('change', (e) => { st.add.cal = Number(e.target.value) || 0; syncAdd(); });
  const minutes = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
  $('#dashStart').addEventListener('change', (e) => { // the end follows and the length stays, unless the user typed the end
    const d = draft();
    if (!('len' in st.add)) st.add.len = minutes(d.end) - minutes(d.start) > 0 ? minutes(d.end) - minutes(d.start) : 60; // once: an end held at 23:59 would shorten it
    const len = st.add.len;
    st.add.start = e.target.value;
    if (!st.add.endSet) {
      const end = minutes(e.target.value) === null ? null : Math.min(minutes(e.target.value) + len, 23 * 60 + 59);
      st.add.end = end === null ? '' : `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    }
    syncAdd();
  });
  $('#dashEnd').addEventListener('change', (e) => { st.add.end = e.target.value; st.add.endSet = Boolean(e.target.value); delete st.add.len; syncAdd(); });
  const move = (days) => { closeDay({ focus: false }); st.from = days === null ? null : T.ymd(T.addDays(dayOf(st.from || today()), days)); if (st.from === today()) st.from = null; load(); };
  $('#dashPrev').addEventListener('click', () => move(-7));
  $('#dashNext').addEventListener('click', () => move(7));
  $('#dashToday').addEventListener('click', () => move(null));

  // a new project
  const pform = $('#dashProjectForm');
  $('#dashNewProject').addEventListener('click', () => { const open = pform.classList.toggle('hidden'); if (!open) $('#dashProjectName').focus(); });
  $('#dashProjectName').addEventListener('keydown', (e) => { if (e.key === 'Escape') { pform.classList.add('hidden'); $('#dashNewProject').focus(); e.stopPropagation(); } });
  pform.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#dashProjectName').value.trim();
    if (!name) return;
    try {
      const { project } = await api('/api/projects', { method: 'POST', body: { name } });
      $('#dashProjectName').value = ''; pform.classList.add('hidden');
      toast(`Projet « ${project.name} » créé`);
      load();
    } catch (err) { toastError(err); }
  });

  // the clock: the "now" line moves, and at midnight the week slides
  let lastDay = today();
  setInterval(() => {
    if (!st.visible || document.hidden) return;
    if (pop.matches(':popover-open') || evPop.matches(':popover-open') || decks.matches(':popover-open')) return; // a popover open: its rows (and the focus in them) stay
    if (today() !== lastDay) { lastDay = today(); return load(); }
    if (st.data) render();
  }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.visible) load(); });

  // ---------- accounts that no longer update (public/errors.js troubles): what happened and the button that repairs ----------
  // « × » hides a line until its problem changes (kept in the page's storage); the dot on « Réglages » stays
  const HIDDEN = 'cortexHealthHidden';
  const hiddenLines = () => { try { return JSON.parse(localStorage.getItem(HIDDEN) || '{}'); } catch { return {}; } };
  const REPAIR = { reconnect: 'Reconnecter', sync: 'Réessayer' };
  const HIDE_BTN = (what) => `<button type="button" class="icon-btn small dh-hide" data-dh="hide" title="${what}" aria-label="${what}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  let troubles = [];
  function renderHealth() {
    const box = $('#dashHealth');
    const hidden = hiddenLines();
    const shown = troubles.filter((t) => hidden[t.id] !== t.key);
    st.health = shown;
    box.hidden = !shown.length;
    if (shown.length > 2) { // beyond two accounts: one line, « Mails et agendas » to see them, « × » hides them all
      box.innerHTML = `<div class="dh-row" data-aid="*"><span class="dh-dot" aria-hidden="true"></span>`
        + `<p class="dh-text"><b>${shown.length} comptes</b> ne se mettent plus à jour</p>`
        + `<div class="dh-acts"><button type="button" class="link-btn small" data-dh="open">Mails et agendas</button>${HIDE_BTN('Masquer ces avertissements')}</div></div>`;
      return;
    }
    box.innerHTML = shown.map((t) => {
      const label = t.action === 'renew' ? (t.type === 'ics' ? 'Changer le lien' : 'Changer le mot de passe') : REPAIR[t.action];
      return `<div class="dh-row" data-aid="${esc(t.id)}"><span class="dh-dot" aria-hidden="true"></span>`
        + `<p class="dh-text"><b>${esc(t.label)}</b> ${esc(t.text)}</p>`
        + `<div class="dh-acts"><button type="button" class="dh-go" data-dh="${esc(t.action)}">${esc(label)}</button>`
        + `<button type="button" class="link-btn small" data-dh="open">Mails et agendas</button>`
        + `${HIDE_BTN('Masquer cet avertissement')}</div></div>`;
    }).join('');
  }
  $('#dashHealth').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-dh]');
    if (!b) return;
    const id = b.closest('[data-aid]').dataset.aid;
    const t = troubles.find((x) => x.id === id);
    const act = b.dataset.dh;
    if (act === 'reconnect') return reconnectAccount(id);
    if (act === 'renew') return renewAccount(id);
    if (act === 'open') return openAccounts();
    if (act === 'hide') {
      // one entry per account, replaced at each « × »: an old one cannot match again (its key holds the last good
      // sync), and an account being synced (out of troubles for a moment) keeps its line hidden
      const h = { ...hiddenLines() };
      for (const x of id === '*' ? st.health : [t]) if (x) h[x.id] = x.key;
      try { localStorage.setItem(HIDDEN, JSON.stringify(h)); } catch { /* private mode */ }
      return renderHealth();
    }
    if (act === 'sync') {
      b.disabled = true;
      b.textContent = 'Synchronisation…';
      try { await api('/api/accounts/sync', { method: 'POST', body: { id } }); } catch (err) { toastError(err); b.disabled = false; b.textContent = REPAIR.sync; }
    }
  });

  // ---------- the tiles with tabs: one panel shown, the choice kept on this PC (store « dashTab.<key> ») ----------
  // A tab without content (« À lire », « Dépenses ») is hidden; chosen, it falls back to the first one until it comes
  // back (the choice is kept). Left / Right, Home / End move between the tabs shown; the focus follows (roving tabindex).
  function tabs(tileId, key) {
    const tile = $('#' + tileId);
    const list = $('[role="tablist"]', tile);
    const all = () => $$('[role="tab"]', list);
    const paneOf = (b) => $(`[data-pane="${b.dataset.tab}"]`, tile);
    for (const b of all()) {
      const p = paneOf(b);
      if (!b.id) b.id = `${tileId}-tab-${b.dataset.tab}`;
      if (!p.id) p.id = `${tileId}-pane-${b.dataset.tab}`;
      b.setAttribute('aria-controls', p.id);
      p.setAttribute('aria-labelledby', b.id);
    }
    const select = (b, { focus = false, keep = false } = {}) => {
      for (const x of all()) {
        const on = x === b;
        x.setAttribute('aria-selected', String(on));
        x.tabIndex = on ? 0 : -1;
        paneOf(x).hidden = !on;
      }
      if (keep) store.set('dashTab.' + key, b.dataset.tab);
      if (focus) b.focus();
    };
    const shown = () => all().filter((b) => !b.classList.contains('hidden'));
    const sync = () => { const want = store.get('dashTab.' + key, null); const s = shown(); select(s.find((b) => b.dataset.tab === want) || s[0]); };
    list.addEventListener('click', (e) => { const b = e.target.closest('[role="tab"]'); if (b) select(b, { keep: true }); });
    list.addEventListener('keydown', (e) => {
      const s = shown();
      const i = s.indexOf(e.target.closest('[role="tab"]'));
      if (i < 0) return;
      const j = { ArrowRight: (i + 1) % s.length, ArrowLeft: (i - 1 + s.length) % s.length, Home: 0, End: s.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(s[j], { focus: true, keep: true });
    });
    sync();
    return sync;
  }
  tabs('dashListsTile', 'lists');
  const syncMoreTabs = tabs('dashMoreTile', 'more');

  // the entrance of the tiles: once each time the home page comes on screen (never for a redraw), not under reduced motion
  let enterTimer = 0;
  function enter() {
    const dash = $('#dash');
    clearTimeout(enterTimer);
    if (dash.classList.contains('st-enter')) { dash.classList.remove('st-enter'); void dash.offsetWidth; } // restarts the animations when it plays again
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    dash.classList.add('st-enter');
    enterTimer = setTimeout(() => dash.classList.remove('st-enter'), 1200);
  }

  window.Dashboard = {
    shown(visible) { if (visible && !st.visible) enter(); st.visible = visible; if (visible) load(); },
    changed() { if (st.visible) reload(); else st.stale = true; },
    health(list) { troubles = list || []; renderHealth(); },
    money, // read without the home page on screen (boot.js)
    moneyChanged, // public/app/spending.js, after each drawing of #dashSpendBlock
  };
  syncAdd();
  if (!$('#emptyView').classList.contains('hidden')) window.Dashboard.shown(true);
})();
