/* Cortex: Aujourd'hui (docs/refonte/DESIGN.md, « Aujourd'hui »). The block of ink (the date, one sentence, the one add box), the day
   on its ruled page, « Réviser », the lists behind tabs, the six days after.
   A task is a checkbox of a note (lib/tasks.js); this page only reads /api/dashboard and calls the task routes.
   School (public/school.js, lib/school.js): public and school holidays next to the date, the lessons of a timetable grouped,
   the test to come with « Prévoir les révisions », « Interroge-moi » and « Créer des fiches ».
   Flashcards (lib/flashcards.js, public/flashcards.js): what waits today, the decks in #dashDecks.
   The days (events, public holidays) are kept by CortexDays (public/agenda-days.js): the arrows of « Les jours suivants » draw what
   is already read, and never read the rest of the page again. « Calendrier » shows the same days in large (public/big-calendar.js).
   Uses the globals of the page (public/app/, loaded before): $, $$, esc, icon, store, api, toast, toastError, openNote, openAccounts,
   askAssistant, openReview, openWeekly, weeklyTime, weeklyDefault, remState, REM_APP, expensesBlock, spendingBlock,
   tricountBlock, bankBlock, openNewModal, goScreen, openFrameMenu, menuButton, openAdd, addSend, addTold, addPhoto (public/app/screens.js) ;
   CortexAdd (public/add-box.js), CortexAdded (public/added.js), CortexDashTime (public/dash-time.js).
   What is drawn is drawn again only when it changes (paint): the minute that passes takes neither the focus nor the scroll. */
(() => {
  const T = window.CortexTasks;
  const S = window.CortexSchool;
  const F = window.CortexFlash;
  const D = window.CortexDashTime;
  const A = window.CortexAdded;
  const W = window.CortexWelcome;
  const DAYS = 6; // « Les jours suivants »
  const st = {
    lessonsOpen: false, // the lessons of today shown one by one
    exams: [], exam: null, // the tests to come, the key of the one on screen (null: the first)
    decks: [], // the decks of flashcards on screen, by data-deck
    aside: [], // the decks set aside, by data-fc-back
    data: null, error: null, seq: 0, visible: false, stale: true,
    page: 0, // « Les jours suivants »: how many times six days away
    rows: [], // the tasks on screen, by data-i
    weekRows: [], // those of « Les jours suivants », by data-wi
    allTasks: false, allLate: false,
    pop: null, // the task whose menu is open
    health: [], // the accounts in trouble on screen
    openDay: null, // the day opened (AAAA-MM-JJ)
    fresh: null, // what was just added, highlighted where it shows: { hit(task) | hitEvent(event), until, seen }
    newProject: false, // the form of a new project is open: its tab stays, even with no project
    enter: false, // the page comes on screen: its lines settle once
  };
  const today = () => T.ymd(new Date());
  const dayOf = (ymd) => T.fromYmd(ymd);
  const plusDays = (ymd, n) => T.ymd(T.addDays(dayOf(ymd), n));
  const fmt = (d, o) => d.toLocaleDateString('fr-FR', o);
  const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(/^0/, '');
  const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
  const hue = (name) => { let h = 7; for (const c of T.plain(name || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  for (const [id, name] of [['#dashExamMore', 'more'], ['#dashDecksBtn', 'cards'], ['#dashPrev', 'left'], ['#dashNext', 'right']]) $(id).innerHTML = icon(name);

  // ---------- the days already read (public/agenda-days.js) ----------
  const firstDay = () => plusDays(today(), 1 + DAYS * st.page); // of « Les jours suivants »
  const agenda = window.CortexDays.create({
    read: (from, days) => api(`/api/dashboard?only=days&from=${from}&days=${days}`),
    changed: (from, to) => {
      if (st.visible && from <= plusDays(firstDay(), DAYS - 1) && to >= firstDay()) drawDays();
      big.refresh();
    },
  });

  // ---------- drawing: only what changed, the focus given back ----------
  const BOXES = ['#dashSummary', '#dashDay', '#dashExam', '#dashHomework', '#dashTasks', '#dashProjects', '#dashRead', '#dashWeek', '#dashDayOpen', '#dashCards', '#dashCardsAside'];
  const painted = new Map();
  function paint(sel, html) {
    if (painted.get(sel) === html) return false;
    painted.set(sel, html);
    $(sel).innerHTML = html;
    return true;
  }
  const KEYS = ['ev', 'lessons', 'openDay', 'more', 'note', 'late', 'dayClose', 'xOpen', 'exams', 'fcGo', 'fcAside', 'fcBack', 'accounts', 'retry'];
  function keepFocus() {
    const a = document.activeElement;
    const box = a && BOXES.find((s) => $(s).contains(a));
    if (!box || a === $(box)) return null;
    const t = st.rows[a.closest('.trow')?.dataset.i];
    if (t) return { box, task: { note: t.note, line: t.line, text: t.text }, check: a.matches('.tcheck') };
    const key = KEYS.find((k) => k in a.dataset);
    return key ? { box, key, value: a.dataset[key], deck: a.closest('[data-deck]')?.dataset.deck } : null;
  }
  function restoreFocus(k) {
    if (!k || (document.activeElement && document.activeElement !== document.body)) return;
    const box = $(k.box);
    let el = null;
    if (k.task) {
      const mine = $$('.trow', box).map((r) => [r, st.rows[r.dataset.i]]).filter(([, t]) => t && t.note === k.task.note);
      const r = (mine.find(([, t]) => t.line === k.task.line) || mine.find(([, t]) => t.text === k.task.text))?.[0];
      el = r && $(k.check ? '.tcheck' : '.ttext', r);
    } else el = $$('button', box).find((b) => b.dataset[k.key] === k.value && b.closest('[data-deck]')?.dataset.deck === k.deck);
    (el || (k.box === '#dashDayOpen' ? $('[data-day-close]', box) : null))?.focus({ preventScroll: true });
  }

  // ---------- loading ----------
  async function load() {
    const seq = ++st.seq;
    st.stale = false;
    if (!st.data) skeleton();
    // the two weeks of today with those before and after: today, and the six days on each side of those shown first
    const days = window.CortexDays.SPAN * window.CortexDays.MOST;
    const from = window.CortexDays.startOf(window.CortexDays.blockOf(today()) - 1);
    const held = agenda.hold(from, days);
    try {
      const d = await api(`/api/dashboard?from=${from}&days=${days}`);
      if (seq !== st.seq) return;
      agenda.old(); // the other days are read again when they are wanted
      agenda.put(from, days, d);
      st.data = d; st.error = null;
    } catch (e) {
      if (seq !== st.seq) return;
      st.error = e.message || 'Erreur';
    } finally { held(); }
    render();
    if (!st.error) aim();
    readContext();
    weeklyLine();
    money();
  }
  // the six days shown, those before and those after: an arrow finds them already read
  const aim = () => { if (!big.isOpen()) agenda.want(plusDays(firstDay(), -DAYS), plusDays(firstDay(), 2 * DAYS - 1)); }; // the calendar over the page wants its own weeks
  function money() {
    expensesBlock(); // public/app/spending.js : celles qui reviennent, « Dépenses » de la barre
    spendingBlock(); // les dépenses des mails pour Mes Dépenses
    tricountBlock(); // public/app/tricount.js : celles de Tricount
    bankBlock(); // public/app/bank-cards.js : les opérations de la banque
  }
  let soon = 0;
  const reload = () => { clearTimeout(soon); soon = setTimeout(load, 200); };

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

  function skeleton() {
    const lines = (n) => Array.from({ length: n }, (_, i) => `<div class="c-ln"><span class="w"><i class="c-sk" style="width:34px"></i></span><span class="t"><i class="c-sk" style="width:${70 - (i * 17) % 40}%"></i></span></div>`).join('');
    $('#dashSummary').textContent = 'Cortex lit ton agenda et tes tâches…';
    $('#dashDay').innerHTML = lines(6);
    $('#dashHomework').innerHTML = lines(4);
    $('#dashWeek').innerHTML = '<div class="wd"><i class="c-sk"></i><i class="c-sk"></i></div>'.repeat(DAYS);
    for (const id of ['#dashDay', '#dashWeek']) $(id).setAttribute('aria-busy', 'true');
  }

  // ---------- lines of a ruled page: when in the margin, what on the right ----------
  function dayShort(ymd) {
    const n = Math.round((dayOf(ymd) - dayOf(today())) / 864e5);
    return n === 0 ? 'auj.' : n === 1 ? 'demain' : n === -1 ? 'hier' : fmt(dayOf(ymd), { day: 'numeric', month: 'short' });
  }
  const EXAM_WORD = /(?<!\p{L})(contr[ôo]les?|interros?|interrogations?|DS|bac blanc|[ée]preuves?|tests?)(?!\p{L})/iu;
  // the word that makes a test, highlighted
  function marked(text, exam) {
    const m = exam && EXAM_WORD.exec(text);
    return m ? `${esc(text.slice(0, m.index))}<span class="c-hl">${esc(m[0])}</span>${esc(text.slice(m.index + m[0].length))}` : esc(text);
  }
  const subj = (s) => (s ? `<span class="c-subj" style="--h:${hue(s)}">${esc(s)}</span> ` : '');
  // a task: its box, its text (a click opens its menu, #dashPop)
  function row(t, { when = '', meta = '', late = false } = {}) {
    const i = st.rows.push(t) - 1;
    const flag = t.important && !t.done ? `<svg class="i c-flag" viewBox="0 0 24 24" role="img" aria-label="Important"><path d="${window.CortexIcons.PATHS.flag}"/></svg>` : '';
    return `<div class="c-ln hov trow${late && !t.done ? ' c-is-late' : ''}${t.done ? ' done' : ''}" data-i="${i}"><span class="w"${t.due ? ` title="${esc(T.dueLabel(t.due))}"` : ''}>${esc(when)}</span>`
      + `<div class="t c-tk"><input type="checkbox" class="c-ck tcheck"${t.done ? ' checked' : ''} aria-label="${esc((t.done ? 'Rouvrir : ' : 'Terminer : ') + t.text)}">`
      + `<button type="button" class="ttext" aria-haspopup="dialog"><span class="x">${flag}${subj(t.subject)}${marked(t.text, !t.done && S.isExam(t.text, { school: t.kind === 'devoir' }))}</span>${meta ? `<small>${esc(meta)}</small>` : ''}</button></div></div>`;
  }
  const hint = (html) => `<div class="t-hint">${html}</div>`;

  // ---------- render ----------
  function render() {
    if (st.error && !st.data) {
      for (const s of BOXES) paint(s, '');
      for (const id of ['#dashDay', '#dashWeek']) $(id).removeAttribute('aria-busy');
      paint('#dashDay', hint(`<b>Ta journée ne se charge pas.</b><p>${esc(st.error)}</p><button type="button" class="c-b" data-retry>Réessayer</button>`));
      return;
    }
    const d = st.data;
    if (!d) return;
    const td = today();
    const now = new Date();
    const focus = keepFocus(); // before the rows are drawn again
    st.rows = [];
    const tasks = d.tasks || [];
    const fresh = (t) => !t.done || t.doneAt === td; // a task ticked today stays in sight, to untick it
    const { events, holiday } = agenda.day(td);

    $('#dashDate').innerHTML = `${esc(fmt(now, { weekday: 'long' }))} <span>${esc(fmt(now, { day: 'numeric', month: 'long' }))}</span>`;
    renderSummary(holiday, tasks, events, td, now);
    renderRing(tasks, td);
    renderWelcome(d);
    renderDay(d, tasks.filter((t) => t.due && t.due < td && fresh(t)), tasks.filter((t) => t.due === td), events, td, now);
    renderReview(d, td);
    const list = tasks.filter(fresh);
    renderHomework(list.filter((t) => t.kind === 'devoir'));
    renderTasks(list.filter((t) => t.kind !== 'devoir'));
    renderProjects(d.projects || [], td);
    renderRead(d.readLater || []);
    lists.sync();
    renderWeek(d, td);
    if (st.openDay) { if (st.openDay >= firstDay() && st.openDay <= plusDays(firstDay(), DAYS - 1)) drawDay(st.openDay); else closeDay({ focus: false }); }
    restoreFocus(focus);
    if (st.enter) enter();
    markFresh();
    big.refresh();
  }
  // « Les jours suivants » alone: an arrow, or its days just read
  function drawDays() {
    if (st.error && !st.data) return; // the page says it does not load
    const focus = keepFocus();
    renderWeek(st.data || {}, today());
    if (st.openDay) drawDay(st.openDay);
    restoreFocus(focus);
    markFresh();
  }

  // the sentence: what is late (a click shows it), what is to do, then the next appointment
  function renderSummary(holiday, tasks, events, td, now) {
    const open = tasks.filter((t) => !t.done);
    const late = open.filter((t) => t.due && t.due < td).length;
    const due = open.filter((t) => t.due === td).length;
    const out = [];
    if (holiday) out.push(`Férié : ${esc(holiday)}.`);
    const todo = [late && `<button type="button" data-late="1">${late} en retard</button>`, due && `${plural(due, 'chose', 'choses')} à faire`].filter(Boolean);
    if (todo.length) out.push(todo.join(' et ') + '.');
    const timed = events.filter((e) => !e.allDay).sort((a, b) => a.start.localeCompare(b.start));
    const next = timed.find((e) => new Date(e.start) > now);
    const cur = timed.find((e) => new Date(e.start) <= now && new Date(e.end || new Date(e.start).getTime() + 36e5) > now);
    if (next) {
      const min = Math.ceil((new Date(next.start) - now) / 6e4);
      out.push(`${min <= 60 ? `Dans ${min} min` : `À ${hour(next.start)}`} : ${esc(next.title)}.`);
    } else if (cur) out.push(`En ce moment : ${esc(cur.title)}${cur.end ? `, jusqu'à ${hour(cur.end)}` : ''}.`);
    if (!todo.length && !next && !cur) out.push(events.length ? `Aujourd'hui : ${esc(events[0].title)}.` : 'Ta journée est libre.');
    paint('#dashSummary', out.join(' '));
  }

  // done today, out of done today + still due today or late (CortexDashTime.ring)
  const RING = 62.83; // 2π × 10, the circle of #dashRing
  function renderRing(tasks, td) {
    const { done, total } = D.ring(tasks, td);
    $('#dashRing').hidden = !total;
    $('#dashRingDone').textContent = String(done);
    $('#dashRingTotal').textContent = String(total);
    $('#dashRing').setAttribute('aria-label', `Fait aujourd'hui : ${done} sur ${total}`);
    $('#dashRing .ring-v').style.strokeDashoffset = String(total ? Math.round(RING * (1 - done / total) * 100) / 100 : RING);
  }

  // ---------- the day: late, the appointments with the star at the hour it is, what is to do ----------
  // a test written in the timetable (« DS Maths ») stays on its own line: it must be seen
  const isLesson = (e) => e.lesson && !e.allDay && !S.isExam(e.title, { lesson: true });
  const endOf = (e) => new Date(e.end || new Date(e.start).getTime() + 36e5); // no end: one hour
  const byHour = (a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1);
  function lessonsGrouped(evs) {
    const lessons = evs.filter(isLesson).sort(byHour);
    if (lessons.length < 2) return evs.slice().sort(byHour);
    const end = lessons.reduce((m, x) => (endOf(x) > new Date(m) ? endOf(x).toISOString() : m), lessons[0].start);
    return [...evs.filter((e) => !isLesson(e)), { lessons, allDay: false, start: lessons[0].start, end }].sort(byHour);
  }
  function lessonsLine(g, now) {
    const list = g.lessons;
    const cur = list.find((x) => new Date(x.start) <= now && endOf(x) > now);
    const next = !cur && list.find((x) => new Date(x.start) > now);
    const names = [...new Set(list.map((x) => x.title))];
    const small = cur ? `Maintenant : ${cur.title}${cur.location ? ` (${cur.location})` : ''}` : next && next !== list[0] ? `Ensuite : ${next.title} à ${hour(next.start)}` : names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '');
    return `<button type="button" class="c-ln${endOf(g) <= now ? ' past' : ''}" data-lessons="1" aria-expanded="false"><span class="w">${hour(g.start)}</span><span class="t">${list.length} cours jusqu'à ${hour(g.end)}<small>${esc(small)}</small></span></button>`;
  }
  function eventLine(e, td, now) {
    const over = !e.allDay && endOf(e) <= now;
    const cur = !e.allDay && !over && new Date(e.start) <= now;
    const min = Math.ceil((new Date(e.start) - now) / 6e4);
    const small = [e.location, cur && e.end ? `jusqu'à ${hour(e.end)}` : !e.allDay && min > 0 && min <= 60 ? `dans ${min} min` : ''].filter(Boolean).join(', ');
    const when = e.allDay ? 'jour' : T.ymd(new Date(e.start)) === td ? hour(e.start) : 'suite';
    return `<button type="button" class="c-ln${over ? ' past' : cur ? ' cur' : ''}" data-ev="${esc(e.id)}"><span class="w">${when}</span><span class="t">${marked(e.title, !over && S.isExam(e.title, { lesson: e.lesson }))}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`;
  }
  const LATE_FIRST = 3; // more than one over: the first ones, and a button for the others
  // the first opening, Cortex still empty: three ways to begin
  const WAYS = [['add', 'Noter une chose à faire', 'Écris-la comme tu parles, Cortex la range au bon jour.'], ['accounts', 'Brancher mes mails et mon agenda', 'Google, iCloud ou Outlook. Tu choisis ce qu\'il voit.'], ['folders', 'Retrouver mes notes', 'Un dossier de notes ou de cours que tu as déjà.']];
  function renderWelcome(d) {
    const box = $('#welcome');
    const on = W.shown(d);
    if (on && box.hidden) box.innerHTML = W.html(WAYS);
    box.hidden = !on;
  }
  function welcomeGo(way) {
    W.close();
    $('#welcome').hidden = true;
    if (way === 'accounts') return openAccounts();
    if (way === 'folders') return openPrefs('folders');
    $('#dashInput').focus();
  }

  function renderDay(d, late, due, events, td, now) {
    const box = $('#dashDay');
    box.removeAttribute('aria-busy');
    const nowLine = `<div class="c-now" aria-hidden="true"><span>${hour(now)}</span>${icon('star')}</div>`;
    let html = '';
    const open = late.filter((t) => !t.done);
    if (late.length) {
      const all = st.allLate || open.length <= LATE_FIRST + 1;
      let left = LATE_FIRST;
      const shown = all ? late : late.filter((t) => t.done || left-- > 0);
      html += '<span class="c-sec late">En retard</span>' + shown.map((t) => row(t, { when: dayShort(t.due), late: true })).join('');
      if (!all) html += `<button type="button" class="t-more" data-more="late">Voir les ${open.length - LATE_FIRST} autres</button>`;
    }
    let line = true; // the star goes before the first appointment still to come
    let regroup = st.lessonsOpen && events.filter(isLesson).length > 1;
    for (const e of st.lessonsOpen ? events.slice().sort(byHour) : lessonsGrouped(events)) {
      if (line && !e.allDay && new Date(e.start) > now) { html += nowLine; line = false; }
      if (e.lessons) { html += lessonsLine(e, now); continue; }
      if (regroup && isLesson(e)) { html += '<button type="button" class="t-more" data-lessons="0" aria-expanded="true">Regrouper les cours</button>'; regroup = false; }
      html += eventLine(e, td, now);
    }
    if (line) html += nowLine;
    if (due.length) html += "<span class=\"c-sec\">À faire aujourd'hui</span>" + due.map((t) => row(t)).join('');
    const link = '<button type="button" class="c-b" data-accounts>Brancher un agenda</button>';
    if (!late.length && !due.length && !events.length) {
      html += hint(d.calendars ? "<b>Rien de prévu aujourd'hui.</b><p>Écris en haut ce que tu veux faire : ça se range ici.</p>"
        : `<b>Rien de prévu aujourd'hui.</b><p>Écris ta première tâche en haut, ou branche ton agenda pour voir tes rendez-vous ici.</p>${link}`);
    } else if (!d.calendars && !events.length) html += hint(`<p>Aucun agenda branché : tes rendez-vous viendront ici.</p>${link}`);
    paint('#dashDay', html);
  }

  // ---------- « Réviser »: the next test, the flashcards. Nothing to revise: no tile, the lists take its place ----------
  const examOf = () => st.exams.find((x) => x.key === st.exam) || st.exams[0];
  const daysText = (ds) => ds.map((x) => T.dueLabel(x).toLowerCase()).join(' et ');
  function renderReview(d, td) {
    st.exams = d.exams || [];
    renderCards(d.flashcards);
    const x = examOf();
    const cards = st.decks.length > 0 || st.aside.length > 0; // a deck set aside: « Paquets » is the way back
    $('#dashExamsBlock').classList.toggle('hidden', !x);
    $('#dashCardsBlock').classList.toggle('hidden', !cards);
    $('#dashRev').classList.toggle('hidden', !x && !cards);
    $('#dash .day-g').dataset.rev = x || cards ? 'on' : 'off';
    if (!x) return;
    const others = st.exams.length - 1;
    const when = [x.subject, fmt(dayOf(x.date), { weekday: 'long', day: 'numeric', month: 'long' }), x.time && hour(x.time)].filter(Boolean).join(', ');
    paint('#dashExam', `<div class="exam-when"><span class="c-hl c-num">${esc(x.countdown)}</span>${others ? `<button type="button" class="c-b text" data-exams="1" aria-haspopup="menu">+ ${plural(others, 'autre')}</button>` : ''}</div>`
      + `<button type="button" class="exam-t" data-x-open="1" title="${esc(`Ouvrir : ${x.title}`)}">${esc(x.title)}</button><p>${esc(when)}</p>`);
    const todo = x.revisions.filter((r) => !x.planned.includes(r));
    const plan = $('#dashExamPlan');
    plan.hidden = !todo.length;
    plan.title = todo.length ? `Ajoute « ${S.revisionText(x.title)} » ${daysText(todo)} dans tes devoirs` : '';
    if (!plan.dataset.busy) plan.disabled = false;
    $('#dashExamOk').hidden = Boolean(todo.length || !x.revisions.length);
    $('#dashExamOk').textContent = x.planned.length ? `Révisions prévues ${daysText(x.planned)}` : '';
    void td;
  }
  async function planRevisions(x) {
    const b = $('#dashExamPlan');
    b.disabled = true; b.dataset.busy = '1'; b.textContent = 'Ajout…';
    try {
      const r = await api('/api/school/revisions', { method: 'POST', body: { key: x.key } });
      toast(r.added ? `${r.added > 1 ? `${r.added} révisions ajoutées` : 'Révision ajoutée'} dans tes devoirs : ${daysText(r.days)}` : 'Les révisions étaient déjà prévues.', 4000);
    } catch (err) { toastError(err); }
    delete b.dataset.busy; b.disabled = false; b.textContent = 'Prévoir les révisions';
    await load();
    if (b.hidden && (!document.activeElement || document.activeElement === document.body)) $('#dashExamMore').focus();
  }
  function examMenu(anchor) {
    const x = examOf();
    if (!x) return;
    openFrameMenu(anchor, 'Réviser', [
      { icon: 'help', label: 'Interroge-moi', sub: "L'assistant te pose des questions, à partir de tes cours", run: () => askAssistant(S.quizPrompt(x, today())) },
      { icon: 'cards', label: 'Créer des fiches', sub: "Rien n'est enregistré sans toi", run: () => askAssistant(S.cardsPrompt(x, today())) },
      ...st.exams.filter((o) => o !== x).map((o) => ({ icon: 'flag', label: o.title, sub: [o.countdown, o.subject, fmt(dayOf(o.date), { weekday: 'short', day: 'numeric', month: 'short' })].filter(Boolean).join(', '), run: () => { st.exam = o.key; render(); $('#dashExamMore').focus(); } })),
    ]);
  }
  menuButton('#dashExamMore', () => examMenu($('#dashExamMore')));
  $('#dashExamPlan').addEventListener('click', () => { const x = examOf(); if (x) planRevisions(x); });

  // A deck set aside (« Mettre de côté »: a course that is over) is no longer in the list nor in the counts
  // (lib/flashcards.js): the line under the list names it, « Reprendre » brings it back.
  function renderCards(f) {
    const decks = f?.decks || [];
    const aside = f?.aside || [];
    st.decks = decks;
    st.aside = aside;
    if (!decks.length && !aside.length) return;
    const waiting = f.due + f.fresh;
    $('#dashCardsCount').innerHTML = waiting ? `<b class="c-num">${waiting}</b> <span>${waiting > 1 ? 'fiches' : 'fiche'}<span class="fc-long"> à revoir aujourd'hui</span></span>` : '<span>Fiches à jour</span>';
    if (!waiting && document.activeElement === $('#dashCardsAll')) $('#dashDate').focus({ preventScroll: true }); // tout est revu : le bouton s'en va, pas le clavier
    $('#dashCardsAll').classList.toggle('hidden', !waiting);
    paint('#dashCards', decks.map((d, i) => {
      const n = d.due + d.fresh;
      return `<div class="fcrow" data-deck="${i}"><div class="c-grow"><b class="xtitle">${esc(d.name)}</b><small>${n ? `${n} aujourd'hui, ` : ''}${esc(F.deckLine(d))}</small></div>`
        + `<button type="button" class="c-b text" data-fc-aside="1" aria-label="Mettre de côté le paquet ${esc(d.name)}">Mettre de côté</button>`
        + `<button type="button" class="c-b" data-fc-go="1"${n ? '' : ' disabled'} aria-label="Réviser le paquet ${esc(d.name)}">Réviser</button></div>`;
    }).join(''));
    $('#dashCardsAside').classList.toggle('hidden', !aside.length);
    paint('#dashCardsAside', aside.length ? `${esc(F.asideText(aside.length))} : ` + aside.map((d, i) => `<span class="fcaside">${esc(d.name)} · `
      + `<button type="button" class="link-btn small" data-fc-back="${i}" aria-label="Reprendre le paquet ${esc(d.name)}">Reprendre</button></span>`).join(', ') : '');
  }
  // the answer is the new list: drawn at once, the focus on what undoes the click (the row or the line just left)
  async function setAside(d, on) {
    try {
      const f = await api('/api/flashcards/aside', { method: 'POST', body: { deck: d.key, aside: on } });
      if (st.data) st.data.flashcards = f;
      renderCards(f);
      const i = (on ? st.aside : st.decks).findIndex((k) => k.key === d.key);
      (on ? $(`#dashCardsAside [data-fc-back="${i}"]`) : $(`#dashCards [data-deck="${i}"] [data-fc-aside]`))?.focus();
      toast(on ? `« ${d.name} » est mis de côté : il n'est plus proposé, « Reprendre » le ramène.` : `« ${d.name} » est de nouveau proposé.`, 4000);
    } catch (err) { toastError(err); load(); }
  }

  // ---------- the lists, behind their tabs ----------
  const has = { hw: false, tasks: false, proj: false, read: false }; // an empty list has no tab
  const count = (sel, n) => { $(sel).textContent = n ? String(n) : ''; };
  const todoCount = (list) => list.filter((t) => !t.done).length;
  function renderHomework(list) {
    has.hw = list.length > 0;
    count('#dashHwCount', todoCount(list));
    const sorted = list.slice().sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
    paint('#dashHomework', sorted.map((t) => row(t, { when: t.due ? dayShort(t.due) : '', late: t.due && t.due < today() })).join('')
      || hint('<p>Aucun devoir. Écris « DM de maths pour jeudi » en haut : il se range ici.</p>'));
  }
  function renderTasks(list) {
    has.tasks = list.length > 0;
    count('#dashTasksCount', todoCount(list));
    const shown = st.allTasks ? list : list.slice(0, 30);
    const inbox = T.plain('Tâches');
    paint('#dashTasks', shown.map((t) => row(t, { when: t.due ? dayShort(t.due) : '', late: t.due && t.due < today(), meta: t.project || (T.plain(t.noteTitle || '') === inbox ? '' : t.noteTitle || '') })).join('')
      + (list.length > shown.length ? `<button type="button" class="t-more" data-more="tasks">Voir les ${list.length - shown.length} autres</button>` : ''));
  }
  function renderProjects(list, td) {
    const live = list.filter((p) => !p.archived);
    has.proj = live.length > 0;
    count('#dashProjCount', live.length);
    paint('#dashProjects', live.map((p) => {
      const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
      const nextDue = p.next?.due ? `, <span${p.next.due < td ? ' class="late"' : ''}>${esc(T.dueLabel(p.next.due).toLowerCase())}</span>` : '';
      const next = p.next ? `Ensuite : ${esc(p.next.text)}${nextDue}` : p.total ? 'Toutes les tâches sont faites' : 'Pas encore de tâche';
      const due = p.due ? `<span${p.due < td ? ' class="late"' : ''}>pour ${esc(T.dueLabel(p.due).toLowerCase())}</span> ` : '';
      return `<button type="button" class="prow" data-note="${esc(p.note)}"><span class="pline"><b>${esc(p.name)}</b><span class="pcount">${due}${p.total ? `<span class="c-num">${p.done}/${p.total}</span>` : ''}</span></span>`
        + (p.total ? `<span class="c-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Avancement de ${esc(p.name)}"><i style="width:${pct}%"></i></span>` : '')
        + `<small>${next}</small></button>`;
    }).join(''));
  }
  function renderRead(list) {
    has.read = list.length > 0;
    count('#dashReadCount', list.length);
    paint('#dashRead', list.map((r) => `<button type="button" class="c-ln" data-note="${esc(r.id)}"><span class="w">${r.saved ? esc(dayShort(r.saved)) : ''}</span><span class="t">${esc(r.title)}${r.site ? `<small>${esc(r.site)}</small>` : ''}</span></button>`).join(''));
  }

  // ---------- the six days after: a click on a day opens it in the tile ----------
  function dayOff({ holiday, events }) { // on the right of the date: a public holiday, else the school holidays (their name on hover)
    if (holiday) return [holiday, holiday];
    const e = events.find((x) => x.vacances);
    return e ? ['vacances', e.title] : ['', ''];
  }
  function renderWeek(d, td) {
    const first = dayOf(firstDay());
    const last = T.addDays(first, DAYS - 1);
    $('#dashWeekTitle').textContent = !st.page ? 'Les jours suivants'
      : `Du ${first.getMonth() === last.getMonth() ? first.getDate() : fmt(first, { day: 'numeric', month: 'long' })} au ${fmt(last, { day: 'numeric', month: 'long' })}`;
    $('#dashToday').hidden = !st.page;
    st.weekRows = [];
    const cols = [];
    let waits = false; let bad = false;
    for (let i = 0; i < DAYS; i++) {
      const date = T.addDays(first, i);
      const ymd = T.ymd(date);
      const read = agenda.day(ymd);
      if (!read.known) { if (read.failed) bad = true; else waits = true; }
      const evs = read.events.filter((e) => !e.vacances);
      const tasks = (d.tasks || []).filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
      const lines = lessonsGrouped(evs).map((e) => (e.lessons ? `<span class="wi"><span class="c-num">${hour(e.start)}</span> ${e.lessons.length} cours</span>`
        : `<span class="wi" data-we="${esc(e.id)}">${e.allDay || T.ymd(new Date(e.start)) !== ymd ? '' : `<span class="c-num">${hour(e.start)}</span> `}${marked(e.title, S.isExam(e.title, { lesson: e.lesson }))}</span>`))
        .concat(tasks.map((t) => `<span class="wi todo${t.done ? ' done' : ''}" data-wi="${st.weekRows.push(t) - 1}">${subj(t.subject)}${marked(t.text, !t.done && S.isExam(t.text, { school: t.kind === 'devoir' }))}</span>`));
      if (!read.known && !read.failed) lines.unshift('<i class="c-sk"></i><i class="c-sk"></i>');
      const [off, offName] = dayOff(read);
      const label = [`Ouvrir ${fmt(date, { weekday: 'long', day: 'numeric', month: 'long' })}`, offName, evs.length && plural(evs.length, 'rendez-vous', 'rendez-vous'), todoCount(tasks) && `${todoCount(tasks)} à faire`].filter(Boolean).join(', ');
      cols.push(`<button type="button" class="wd${ymd < td ? ' past' : ''}" data-open-day="${ymd}" aria-label="${esc(label)}"><span class="wh"><b class="c-num">${date.getDate()}</b><small>${ymd === td ? 'auj.' : fmt(date, { weekday: 'short' })}</small>${off ? `<em title="${esc(offName)}">${esc(off)}</em>` : ''}</span>${lines.join('')}</button>`);
    }
    if (waits) $('#dashWeek').setAttribute('aria-busy', 'true'); else $('#dashWeek').removeAttribute('aria-busy');
    if (bad) cols.push(`<div class="t-hint" role="status"><p>L'agenda de ces jours ne se charge pas.</p><button type="button" class="c-b" data-days-retry>Réessayer</button></div>`);
    paint('#dashWeek', cols.join(''));
  }

  // the day opened: its events by the hour (CortexDashTime.frieze), and what is to do
  const evTip = (e) => [e.end ? `${hour(e.start)} à ${hour(e.end)}` : hour(e.start), e.title, e.location].filter(Boolean).join(', ');
  function drawDay(ymd) {
    const box = $('#dashDayOpen');
    const td = today();
    const date = dayOf(ymd);
    const { events: evs, holiday } = agenda.day(ymd); // each lesson on its own
    const items = D.timed(evs, ymd);
    const range = D.dayRange(items);
    const span = range.to - range.from;
    const at = (h) => Math.round(((h - range.from) / span) * 10000) / 100;
    const nowH = D.hoursOf(new Date().toISOString(), ymd);
    const hours = [];
    for (let h = range.from; h < range.to; h++) hours.push(`<div class="hr" style="top:${at(h)}%"><span class="c-num">${h} h</span></div>`);
    const blocks = D.frieze(items, range).map((l, i) => {
      const e = l.ev;
      const ph = ymd === td ? D.phase(items[i], nowH) : ymd < td ? 'past' : '';
      return `<button type="button" class="blk${ph ? ' ' + ph : ''}" data-ev="${esc(e.id)}" style="top:${l.top}%;height:${l.height}%;--c:${l.col};--n:${l.cols}" title="${esc(evTip(e))}">`
        + `<span class="c-num">${esc(hour(e.start))}</span><span class="bw"><b>${esc(e.title)}</b>${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></button>`;
    });
    const line = ymd === td && nowH >= range.from && nowH <= range.to ? `<i class="fnow" style="top:${at(nowH)}%" aria-hidden="true"></i>` : '';
    const tags = (holiday ? `<span class="dtag">${esc(holiday)}</span>` : '') + evs.filter((e) => e.allDay).map((e) => `<button type="button" class="dtag" data-ev="${esc(e.id)}">${esc(e.title)}</button>`).join('');
    const mine = (st.data?.tasks || []).filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
    const long = fmt(date, { weekday: 'long', day: 'numeric', month: 'long' });
    const html = `<div class="c-th"><h3>${esc(long.charAt(0).toUpperCase() + long.slice(1))}</h3><span class="dtags">${tags}</span><button type="button" class="c-b text" data-day-close="1">Fermer</button></div>`
      + `<div class="dopen-body">${blocks.length ? `<div class="frise"><div class="frise-in" style="--hours:${span}" role="group" aria-label="${esc(`${long}, de ${range.from} h à ${range.to} h`)}">${hours.join('')}${blocks.join('')}${line}</div></div>` : '<p>Aucun rendez-vous à une heure ce jour-là.</p>'}`
      + `<div class="dopen-todo"><b>À faire ce jour</b>${mine.map((t) => row(t)).join('') || "<p>Rien à faire ce jour-là.</p>"}</div></div>`;
    box.hidden = false;
    const was = [$('.frise', box)?.scrollTop, $('.dopen-todo', box)?.scrollTop];
    if (paint('#dashDayOpen', html)) { if (was[0] && $('.frise', box)) $('.frise', box).scrollTop = was[0]; if (was[1]) $('.dopen-todo', box).scrollTop = was[1]; }
  }
  function openDay(ymd) {
    st.openDay = ymd;
    $('#dashWeek').hidden = $('#dashWeekHead').hidden = true;
    drawDay(ymd);
    const box = $('#dashDayOpen');
    const frise = $('.frise', box);
    if (frise) frise.scrollTop = Math.max(0, Math.min(...$$('.blk', box).map((b) => b.offsetTop)) - 10); // the first event in sight
    $('[data-day-close]', box).focus();
  }
  function closeDay({ focus = true } = {}) {
    const ymd = st.openDay;
    if (!ymd) return;
    st.openDay = null;
    $('#dashDayOpen').hidden = true;
    paint('#dashDayOpen', '');
    $('#dashWeek').hidden = $('#dashWeekHead').hidden = false;
    if (focus) $(`#dashWeek [data-open-day="${ymd}"]`)?.focus();
  }

  // ---------- the add box (public/add-box.js), the same as ＋ ----------
  const hero = $('#dashHeroAdd');
  const addBox = window.CortexAdd.mount($('#dashAdd'), {
    id: 'dashInput', photo: true, submit: submitAdd,
    placeholder: 'Coiffeur vendredi 15h30, DM de maths jeudi…',
    connect: () => openAccounts(),
    openBig: async (name) => { await openNewModal(); $('#newName').value = String(name || '').split('\n')[0].slice(0, 100); },
  });
  $('.c-add-got', hero).tabIndex = -1; // a click between two buttons of the panel is still in the panel
  // the panel lies over the tiles: it steps aside when the user goes elsewhere, the sentence stays
  const away = (on) => hero.classList.toggle('away', on);
  hero.addEventListener('focusin', () => away(false));
  document.addEventListener('focusin', (e) => { if (!hero.contains(e.target)) away(true); });
  document.addEventListener('pointerdown', (e) => { if (!hero.contains(e.target)) away(true); });
  $('#dashInput').addEventListener('pointerdown', () => away(false));
  $('#dashInput').addEventListener('input', () => { away(false); added.close(); }); // the confirmation leaves with the next word
  hero.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (added.state()) added.close(); else if ($('#dashInput').value.trim() && !hero.classList.contains('away')) { away(true); $('#dashInput').focus(); away(true); } else return;
    e.stopPropagation();
  });
  let ctx = { at: 0, sig: '' };
  async function readContext() { // the subjects and the calendars of the page, the favourite calendar, Mes Dépenses
    const sig = JSON.stringify([st.data?.writable, st.data?.subjects, (st.data?.projects || []).map((p) => p.name)]);
    if (!st.data || (sig === ctx.sig && Date.now() - ctx.at < 3e5)) return;
    ctx = { at: Date.now(), sig };
    const asked = window.CortexAddParse.context((p) => (p.startsWith('/api/dashboard') ? Promise.resolve(st.data) : api(p))).catch(() => null);
    addBox.context(asked);
    if (!await asked) ctx.at = 0;
  }

  // ---------- what was just added: the card under the box (public/added.js), and its line highlighted ----------
  const added = A.mount($('#dashAdded'), { say: (text) => toast(text, 6000), home: () => $('#dashInput') });
  const FRESH_MS = calm.matches ? 4000 : 1700; // c-sweep, or a still mark
  // an agenda is read again after the write: its event may show a few seconds later
  const mark = (hit) => { st.fresh = { until: Date.now() + 30000, seen: 0, ...hit }; };
  function markFresh() { // after each drawing: the lines may be new elements
    const f = st.fresh;
    if (!f) return;
    const now = Date.now();
    if (now > (f.seen ? f.seen + FRESH_MS : f.until)) { st.fresh = null; return; }
    const ids = new Set(f.hitEvent ? agenda.all().filter(f.hitEvent).map((e) => e.id) : []);
    const els = [...$$('#dash [data-i], #dash [data-wi]').filter((r) => f.hit?.(r.dataset.i ? st.rows[r.dataset.i] : st.weekRows[r.dataset.wi])),
      ...$$('#dashDay [data-ev], #dashWeek [data-we], #dashDayOpen [data-ev]').filter((e) => ids.has(e.dataset.ev || e.dataset.we))];
    if (!els.length) return;
    if (!f.seen) {
      f.seen = now;
      setTimeout(() => { if (st.fresh === f) st.fresh = null; for (const e of $$('#dash .c-fresh')) { e.classList.remove('c-fresh'); e.style.removeProperty('animation-delay'); } if (st.fresh) markFresh(); }, FRESH_MS);
      for (const e of els) { // in a list longer than its tile: brought into sight
        const box = e.closest('.t-scroll, .week, .dopen-todo');
        if (!box || box.scrollHeight <= box.clientHeight) continue;
        const r = e.getBoundingClientRect(); const b = box.getBoundingClientRect();
        if (r.bottom > b.bottom - 8) box.scrollTop += r.bottom - b.bottom + 8; else if (r.top < b.top) box.scrollTop -= b.top - r.top;
      }
    }
    for (const e of els) { e.style.animationDelay = `${f.seen - now}ms`; e.classList.add('c-fresh'); }
  }
  // this page, or the application around it, shows the reminders the server gives (public/app/reminders.js)
  const reminds = () => Boolean(remState.settings) && !remState.elsewhere && (!remState.remote || REM_APP);

  async function submitAdd(kind, value) {
    added.close();
    const before = new Set(agenda.all().map((e) => e.id));
    let sent;
    try { sent = await addSend(kind, value); } catch (e) { // refused, or its answer lost on the way: never « pas ajouté » for sure
      const f = A.failure(e, { where: kind === 'event' ? 'ton agenda' : kind === 'spend' ? 'Mes Dépenses' : kind === 'task' || kind === 'devoir' ? 'ta liste' : 'ton journal' });
      e.message = `${f.head}. ${f.lines.join(' ')}`;
      throw e;
    }
    const { r, id, v, photo } = sent;
    if (kind === 'event') {
      const start = new Date(`${v.date}T${v.time}:00`);
      const end = v.end ? new Date(`${v.date}T${v.end}:00`) : new Date(start.getTime() + 36e5);
      const title = r.title || v.title;
      mark({ hitEvent: (e) => !before.has(e.id) && e.title === title && new Date(e.start).getTime() === start.getTime() });
      if (st.visible) {
        added.done(A.event({ title, start, end, calendar: v.calendar?.label || v.calendar?.calendar || 'agenda', reminder: reminds() ? r.reminder : null }), r.undo ? async () => {
          await api('/api/calendar/event', { method: 'POST', body: { op: 'undo', undo: r.undo } });
          st.fresh = null;
          setTimeout(load, 2500);
        } : null);
      }
      setTimeout(load, 2500); // the agenda is read again after the write
    } else if (kind === 'task' || kind === 'devoir') {
      const { task } = r;
      mark({ hit: (t) => t?.note === task.note && t.raw === task.raw && t.line === task.line });
      if (st.visible) {
        added.done(A.task(task), async () => {
          try { await api('/api/tasks/remove', { method: 'POST', body: ref(task) }); } catch (e) {
            throw e.status === 409 ? Object.assign(new Error('La tâche a changé entre-temps : supprime-la depuis ta liste.'), { status: 409 }) : e;
          }
          st.fresh = null;
          load();
        });
      }
    } else if (kind === 'spend') {
      spendingBlock();
      if (photo) { addPhoto(id, photo, v.title); return; }
    }
    if (!st.visible || !['event', 'task', 'devoir'].includes(kind)) toast(...addTold(kind, v, r)); // the page left meanwhile, or nothing to show in it
    load();
  }

  // ---------- writing ----------
  const ref = (t) => ({ note: t.note, line: t.line, raw: t.raw });
  async function write(path, body) {
    try { await api(path, { method: 'POST', body }); } catch (e) {
      toast(e.status === 409 ? 'Cette note a changé entre-temps : liste mise à jour.' : e.message, 3500);
    }
    return load();
  }
  const tickInTurn = T.ticker((body) => api('/api/tasks/toggle', { method: 'POST', body }));
  // at once, before the answer: every line of the same task and the ring; the lists are drawn again once the note is
  // written, and not before the end of the stroke
  async function toggle(box) {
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
    const sent = Date.now();
    const { last, error } = await tickInTurn(t, on, st.rows);
    if (error) toast(error.status === 409 ? 'Cette note a changé entre-temps : liste mise à jour.' : error.message, 3500);
    await new Promise((r) => setTimeout(r, calm.matches ? 0 : Math.max(0, 440 - (Date.now() - sent))));
    if (!last) return; // the next tick reads again
    painted.clear(); // the page was changed by hand: what the server says is drawn, even if it is what was there before
    load();
  }

  // ---------- the menu of a task: put off, change its text, open its note, delete ----------
  const pop = $('#dashPop');
  function placeUnder(el, anchor) { // under the anchor, or above it when the window ends
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth; const h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    el.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  }
  function popEdit(on) {
    $('#dashPopMain').hidden = on;
    $('#dashPopForm').hidden = !on;
    $('#dashPopErr').textContent = '';
    if (on) { $('#dashPopText').value = st.pop.text; $('#dashPopText').focus(); } else $('#dashPopEdit').focus();
  }
  function openPop(anchor, task) {
    st.pop = task;
    const rm = $('#dashPopRemove');
    rm.textContent = 'Supprimer'; delete rm.dataset.sure;
    $('#dashPopTitle').textContent = task.text;
    $('#dashPopDate').value = task.due || '';
    $('#dashPop [data-due="none"]').hidden = !task.due;
    $('#dashPopMain').hidden = false; $('#dashPopForm').hidden = true;
    pop.showPopover();
    placeUnder(pop, anchor);
    $('button', pop).focus();
  }
  function nextDow(dow) { const n = new Date(); let add = (dow - n.getDay() + 7) % 7; if (!add) add = 7; return T.ymd(T.addDays(n, add)); }
  function pickDue(due) {
    const t = st.pop;
    pop.hidePopover();
    if (t && (t.due || null) !== due) write('/api/tasks/due', { ...ref(t), due });
  }
  pop.addEventListener('click', (e) => {
    const k = e.target.closest('[data-due]')?.dataset.due;
    if (k) pickDue(k === 'today' ? today() : k === 'tomorrow' ? T.ymd(T.addDays(new Date(), 1)) : k === 'saturday' ? nextDow(6) : k === 'monday' ? nextDow(1) : null);
  });
  $('#dashPopDate').addEventListener('change', (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) pickDue(e.target.value); });
  $('#dashPopOpen').addEventListener('click', () => { pop.hidePopover(); openNote(st.pop.note); });
  $('#dashPopRemove').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Confirmer la suppression'; return; }
    pop.hidePopover();
    write('/api/tasks/remove', ref(st.pop));
  });
  $('#dashPopEdit').addEventListener('click', () => popEdit(true));
  $('#dashPopBack').addEventListener('click', () => popEdit(false));
  $('#dashPopText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!e.repeat) $('#dashPopForm').requestSubmit(); } });
  $('#dashPopForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = st.pop;
    const text = T.oneLine($('#dashPopText').value, 1000);
    const b = $('#dashPopSave');
    if (!text) { $('#dashPopErr').textContent = 'Il manque le texte.'; return; }
    if (b.disabled) return;
    if (text === t.text) { pop.hidePopover(); return; }
    b.disabled = true;
    try {
      await api('/api/tasks/edit', { method: 'POST', body: { ...ref(t), text } });
      if (st.pop === t) pop.hidePopover();
      await load();
    } catch (err) {
      if (err.status === 409) { // the note changed elsewhere: its line is looked for again, the text typed stays
        await load();
        const same = (st.data?.tasks || []).filter((x) => x.note === t.note && x.text === t.text);
        if (st.pop === t && same.length === 1) st.pop = same[0];
      }
      const say = err.status === 409 ? 'Cette note a changé entre-temps. Ton texte est gardé ici : réessaie.' : err.message;
      if (pop.matches(':popover-open')) $('#dashPopErr').textContent = say; else toast(say, 5000);
    }
    b.disabled = false;
  });
  const decks = $('#dashDecks'); // « Paquets » (popovertarget): under their button
  decks.addEventListener('toggle', (e) => { if (e.newState === 'open') placeUnder(decks, $('#dashDecksBtn')); });

  // ---------- an event: moved, renamed or deleted from here ----------
  const plusHour = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
  const evPop = $('#evPop');
  let evCur = null;
  let evSeq = 0; // one per opening of the window: a write ending later never closes or unlocks another event's
  const hmOf = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function openEvent(id, anchor) {
    const e = agenda.find(id);
    if (!e) return openNote(id);
    evCur = e;
    evSeq++;
    const s = new Date(e.start);
    const several = !e.allDay && e.end && T.ymd(new Date(new Date(e.end) - 1)) !== T.ymd(s); // over several days: the hours stay in the agenda
    $('#evPopTitle').textContent = e.title;
    $('#evPopWhere').textContent = [fmt(s, { weekday: 'long', day: 'numeric', month: 'long' }) + (e.allDay ? ' · journée entière' : ` · ${hour(e.start)}${e.end ? '–' + hour(e.end) : ''}`), e.location, e.calendar].filter(Boolean).join(' · ');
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
    writeEvent(body, body.start ? `Déplacé : ${T.dueLabel(T.ymd(new Date(body.start))).toLowerCase()} à ${hour(body.start)}` : 'Événement modifié');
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

  // ---------- the calendar in large (public/big-calendar.js): the same days, the same windows ----------
  const due = { of: null, days: new Map() }; // the tasks of st.data by day
  function tasksOn(ymd) {
    const list = st.data?.tasks || [];
    if (due.of !== list) {
      due.of = list; due.days = new Map();
      for (const t of list) if (t.due) { if (!due.days.has(t.due)) due.days.set(t.due, []); due.days.get(t.due).push(t); }
      for (const l of due.days.values()) l.sort((a, b) => Number(a.done) - Number(b.done));
    }
    return due.days.get(ymd) || [];
  }
  const big = window.CortexBigCal.mount($('#calModal'), {
    day: agenda.day, tasks: tasksOn, want: agenda.want, group: lessonsGrouped, hour,
    again() { agenda.old(); },
    mark: (text, x) => (x.start ? marked(text, S.isExam(text, { lesson: x.lesson })) : subj(x.subject) + marked(text, !x.done && S.isExam(text, { school: x.kind === 'devoir' }))),
    openEvent, openTask: (task, anchor) => openPop(anchor, task),
    add: (ymd) => openAdd('event', null, ymd), // public/app/screens.js
    closed: aim,
  });
  $('#dashCalOpen').addEventListener('click', big.open);

  // ---------- events ----------
  const dash = $('#dash');
  dash.addEventListener('change', (e) => { if (e.target.classList.contains('tcheck')) toggle(e.target); });
  dash.addEventListener('click', (e) => {
    const t = e.target;
    const rowEl = t.closest('.trow');
    if (rowEl && t.closest('.ttext')) {
      const task = st.rows[rowEl.dataset.i];
      return e.ctrlKey || e.metaKey ? openNote(task.note) : openPop(t.closest('.ttext'), task);
    }
    if (t.closest('[data-late]')) { st.allLate = true; render(); return $('#dashDay .c-is-late .ttext')?.focus(); }
    if (t.closest('[data-day-close]')) return closeDay();
    const dh = t.closest('[data-open-day]');
    if (dh) return openDay(dh.dataset.openDay);
    const les = t.closest('[data-lessons]');
    if (les) { st.lessonsOpen = les.dataset.lessons === '1'; render(); return $('#dashDay [data-lessons]')?.focus(); }
    if (t.closest('[data-exams]')) return examMenu(t.closest('[data-exams]'));
    if (t.closest('[data-x-open]')) { const x = examOf(); return x && openNote(x.note || x.event); }
    const go = t.closest('[data-fc-go]');
    if (go) { const d = st.decks[go.closest('[data-deck]').dataset.deck]; return d && openReview(d.key, d.name); }
    if (t.closest('#dashCardsAll')) return openReview(null, '');
    const put = t.closest('[data-fc-aside]');
    if (put) { const d = st.decks[put.closest('[data-deck]').dataset.deck]; return d && setAside(d, true); }
    const back = t.closest('[data-fc-back]');
    if (back) { const d = st.aside[back.dataset.fcBack]; return d && setAside(d, false); }
    const ev = t.closest('[data-ev]'); if (ev) return e.ctrlKey || e.metaKey ? openNote(ev.dataset.ev) : openEvent(ev.dataset.ev, ev);
    const note = t.closest('[data-note]'); if (note) return openNote(note.dataset.note);
    const more = t.closest('[data-more]');
    if (more) {
      const late = more.dataset.more === 'late';
      const n = late ? LATE_FIRST : 30;
      if (late) st.allLate = true; else st.allTasks = true;
      render();
      return $$(late ? '#dashDay .c-is-late .ttext' : '#dashTasks .ttext')[n]?.focus(); // the first line that was hidden
    }
    if (t.closest('[data-days-retry]')) { agenda.old(); aim(); return drawDays(); }
    if (t.closest('[data-retry]')) { st.error = null; return load(); }
    if (t.closest('[data-w]')) return welcomeGo(t.closest('[data-w]').dataset.w);
    if (t.closest('[data-accounts]')) return openAccounts();
  });
  // Escape closes the opened day, not when it closes a popover first (the decks: #dashDecks is in #dash)
  dash.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.openDay && !e.defaultPrevented && !$$('[popover]').some((x) => x.matches(':popover-open'))) { e.stopPropagation(); closeDay(); } });
  const move = (by) => { st.page = by === null ? 0 : st.page + by; aim(); drawDays(); };
  $('#dashPrev').addEventListener('click', () => move(-1));
  $('#dashNext').addEventListener('click', () => move(1));
  $('#dashToday').addEventListener('click', () => { move(null); $('#dashNext').focus(); });

  // a new project: from its tab, or from the search (« Nouveau projet », public/app/switcher.js)
  const pform = $('#dashProjectForm');
  function projectForm(on) {
    st.newProject = on;
    pform.classList.toggle('hidden', !on);
    $('#dashNewProject').classList.toggle('hidden', on);
    if (on) { lists.pick('proj'); $('#dashProjectName').focus(); } else lists.sync();
  }
  $('#dashNewProject').addEventListener('click', () => projectForm(true));
  $('#dashProjectName').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); projectForm(false); $('#dashListsTile [role="tab"][aria-selected="true"]').focus(); } });
  pform.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#dashProjectName').value.trim();
    if (!name) return;
    try {
      const { project } = await api('/api/projects', { method: 'POST', body: { name } });
      $('#dashProjectName').value = '';
      toast(`Projet « ${project.name} » créé`);
      await load();
      projectForm(false);
      lists.pick('proj', { keep: true });
    } catch (err) { toastError(err); }
  });

  // the clock: the star moves, and at midnight the days slide
  let lastDay = today();
  setInterval(() => {
    if (!st.visible || document.hidden) return;
    if (pop.matches(':popover-open') || evPop.matches(':popover-open') || decks.matches(':popover-open')) return; // a popover open: its rows (and the focus in them) stay
    if (today() !== lastDay) { lastDay = today(); addBox.refresh(); return load(); }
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
    if (shown.length > 1) { // several accounts: one line, « Mails et agendas » to see them, « × » hides them all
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
  // ---------- the tabs of the lists: one panel shown, the choice kept on this PC (store « dashTab.lists ») ----------
  // A tab without content is hidden; chosen, it falls back to the first one until it comes back (the choice is kept).
  // Left / Right, Home / End move between the tabs shown; the focus follows (roving tabindex).
  const lists = (() => {
    const tile = $('#dashListsTile');
    const list = $('[role="tablist"]', tile);
    const all = $$('[role="tab"]', list);
    const paneOf = (b) => $(`[data-pane="${b.dataset.tab}"]`, tile);
    for (const b of all) {
      const p = paneOf(b);
      b.id = `dashTab-${b.dataset.tab}`;
      if (!p.id) p.id = `dashPane-${b.dataset.tab}`;
      b.setAttribute('aria-controls', p.id);
      p.setAttribute('aria-labelledby', b.id);
    }
    const select = (b, { focus = false, keep = false } = {}) => {
      for (const x of all) {
        const on = x === b;
        x.setAttribute('aria-selected', String(on));
        x.tabIndex = on ? 0 : -1;
        paneOf(x).hidden = !on;
      }
      if (keep) store.set('dashTab.lists', b.dataset.tab);
      if (focus) b.focus();
    };
    const shown = () => all.filter((b) => !b.classList.contains('hidden'));
    const sync = () => {
      const any = Object.values(has).some(Boolean) || st.newProject;
      for (const b of all) b.classList.toggle('hidden', any ? !(has[b.dataset.tab] || (st.newProject && b.dataset.tab === 'proj')) : b.dataset.tab !== 'hw');
      const want = st.newProject ? 'proj' : store.get('dashTab.lists', null);
      const s = shown();
      select(s.find((b) => b.dataset.tab === want) || s[0]);
    };
    list.addEventListener('click', (e) => { const b = e.target.closest('[role="tab"]'); if (b) { if (st.newProject && b.dataset.tab !== 'proj') { store.set('dashTab.lists', b.dataset.tab); projectForm(false); } select(b, { keep: true }); } });
    list.addEventListener('keydown', (e) => {
      const s = shown();
      const i = s.indexOf(e.target.closest('[role="tab"]'));
      if (i < 0) return;
      const j = { ArrowRight: (i + 1) % s.length, ArrowLeft: (i - 1 + s.length) % s.length, Home: 0, End: s.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(s[j], { focus: true, keep: true });
    });
    return { sync, pick: (tab, o) => { sync(); select(all.find((b) => b.dataset.tab === tab), o); } };
  })();

  // the page settles: once each time it comes on screen, never at a redraw, nor under reduced motion (c-enter,
  // public/css/components.css); the star in sight, wherever it is in a long day
  let enterTimer = 0;
  function enter() {
    st.enter = false;
    const box = $('#dashDay');
    const star = $('.c-now', box);
    if (star && star.offsetTop > box.clientHeight - 60) box.scrollTop = star.offsetTop - box.clientHeight * .4;
    if (calm.matches) return;
    clearTimeout(enterTimer);
    if (star) star.style.setProperty('--fall', `-${Math.min(box.clientHeight, Math.max(0, star.offsetTop - box.scrollTop))}px`);
    for (const p of $$('#dash .c-page')) $$('.c-ln, .c-sec', p).forEach((l, i) => l.style.setProperty('--n', Math.min(i, 14)));
    dash.classList.remove('c-enter');
    void dash.offsetWidth; // restarts the animations when it plays again
    dash.classList.add('c-enter');
    enterTimer = setTimeout(() => dash.classList.remove('c-enter'), 1000);
  }

  window.Dashboard = {
    shown(visible) {
      const comes = visible && !st.visible;
      st.visible = visible;
      if (!visible) { big.close(); return; }
      if (comes) { st.enter = true; if (st.data) render(); }
      load();
    },
    changed() { if (st.visible) reload(); else st.stale = true; },
    health(list) { troubles = list || []; renderHealth(); },
    async newProject() { await goScreen('today'); projectForm(true); },
    money, // read without the home page on screen (boot.js)
  };
  if (!$('#emptyView').classList.contains('hidden')) window.Dashboard.shown(true);
})();
