// Cortex sur téléphone : l'écran « Aujourd'hui », celui qui s'ouvre. Une page de cahier : à gauche du filet QUAND, à droite
// QUOI. Mêmes textes et même ordre que l'accueil du PC (public/dashboard.js) : en retard, les rendez-vous avec l'étoile à
// l'heure qu'il est, à faire, puis ce qui attend (À valider, Réviser, le prochain contrôle), puis les six jours suivants.
// Une ligne touchée ouvre sa feuille (day-sheet.js), une tâche glissée à droite est supprimée (day-swipe.js). Et la page « Mois et bilan » de ⋯.
'use strict';
const T = window.CortexTasks;
const day = $('#day');
const dayIn = $('#dayIn');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const DI = window.CortexIcons.icon;
const fmtDay = (d, o) => d.toLocaleDateString('fr-FR', o);
const dayTitle = () => { const n = new Date(); return `${esc(fmtDay(n, { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase()))} <span>${esc(fmtDay(n, { day: 'numeric', month: 'short' }))}</span>`; };
registerScreen('day', {
  el: day, title: dayTitle, search: () => goScreen('notes', { search: true }),
  open: () => { drawDay(); loadDay(); },
  again: () => day.scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' }),
});
// data : la dernière journée lue, gardée à l'écran quand Cortex ne répond plus ; rows, events : ce que montre l'écran
const dv = { data: null, td: '', at: 0, error: null, seq: 0, read: null, accounts: [], money: null, pending: null, rows: [], html: '', entered: false, allLate: false, all: new Set(), hidden: new Set(), held: 0, skipped: false };
const lessonsOpen = new Set(); // les jours dont les cours sont montrés un par un
const hueOf = (name) => { let h = 7; for (const c of T.plain(name || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const hour = (iso) => hm(iso).replace(/^0/, '');
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}` : l[0] || '');
function eventDays(e) { // les jours (heure du téléphone) que couvre un événement
  const s = new Date(e.start);
  let end = new Date(e.end || e.start);
  if (e.allDay && end > s) end = new Date(end - 1);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && out.length < 60; d.setDate(d.getDate() + 1)) out.push(T.ymd(d));
  return out;
}

// ---------- les lignes ----------
const EXAM_WORD = /(?<!\p{L})(contr[ôo]les?|interros?|interrogations?|DS|bac blanc|[ée]preuves?|tests?)(?!\p{L})/iu;
function markExam(text, exam) { // le mot qui fait un contrôle, surligné
  const m = exam && EXAM_WORD.exec(text);
  return m ? `${esc(text.slice(0, m.index))}<span class="c-hl">${esc(m[0])}</span>${esc(text.slice(m.index + m[0].length))}` : esc(text);
}
const isExam = (text, o) => window.CortexSchool.isExam(text, o);
const small1 = (s) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s); // « Maths » dans une phrase ; « SVT » reste
// ce sur quoi porte un contrôle : « Contrôle sur les dérivées » → « les dérivées », rien pour « DS »
const examOn = (title) => { const m = EXAM_WORD.exec(title); return m?.index === 0 ? title.slice(m[0].length).replace(/^\s*(?:sur|:)?\s*/, '') : title; };
const subjHtml = (s) => (s ? `<span class="c-subj" style="--h:${hueOf(s)}">${esc(s)}</span> ` : '');
function dayShort(ymd, td) {
  const n = Math.round((T.fromYmd(ymd) - T.fromYmd(td)) / 864e5);
  return n === 0 ? 'auj.' : n === 1 ? 'demain' : n === -1 ? 'hier' : fmtDay(T.fromYmd(ymd), { day: 'numeric', month: 'short' });
}
const taskKey = (t) => `t:${t.note}#${t.line}`;
const FLAG = DI('flag').replace('class="i"', 'class="i c-flag"').replace('aria-hidden="true"', 'role="img" aria-label="Important"');
// une tâche : sa case (la zone touchée fait 48 px), son texte, qui ouvre sa feuille
// rows : la liste où la ligne retrouve sa tâche (le calendrier a la sienne, calendar.js)
function taskLine(t, { when = '', late = false, rows = dv.rows } = {}) {
  const i = rows.push(t) - 1;
  return `<div class="c-ln trow${late && !t.done ? ' c-is-late' : ''}${t.done ? ' done' : ''}" data-i="${i}"><span class="w">${esc(when)}</span><div class="t c-tk">`
    + `<label class="ckz"><input type="checkbox" class="c-ck" data-k="c${esc(taskKey(t))}"${t.done ? ' checked' : ''}${dv.error ? ' disabled' : ''} aria-label="${esc((t.done ? 'Rouvrir : ' : 'Terminer : ') + t.text)}"></label>`
    + `<button type="button" class="ttext" data-k="${esc(taskKey(t))}" aria-haspopup="dialog"><span class="x">${t.important && !t.done ? FLAG : ''}${subjHtml(t.subject)}${markExam(t.text, !t.done && isExam(t.text, { school: t.kind === 'devoir' }))}</span>${t.project ? `<small>${esc(t.project)}</small>` : ''}</button></div></div>`;
}
const endOf = (e) => new Date(e.end || new Date(e.start).getTime() + 36e5); // sans fin : une heure
const byHour = (a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1);
const isLesson = (e) => e.lesson && !e.allDay && !isExam(e.title, { lesson: true }); // un contrôle de l'emploi du temps reste à part
function eventLine(e, ymd, now) {
  const today = ymd === dv.td;
  const over = today && !e.allDay && endOf(e) <= now;
  const cur = today && !e.allDay && !over && new Date(e.start) <= now;
  const min = Math.ceil((new Date(e.start) - now) / 6e4);
  const small = [e.location, cur && e.end ? `jusqu'à ${hour(e.end)}` : today && !e.allDay && min > 0 && min <= 60 ? `dans ${min} min` : ''].filter(Boolean).join(', ');
  const when = e.allDay ? 'jour' : T.ymd(new Date(e.start)) === ymd ? hour(e.start) : 'suite';
  return `<button type="button" class="c-ln${over ? ' past' : ''}" data-ev="${esc(e.id)}" data-k="${esc(`e:${ymd}:${e.id}`)}" aria-haspopup="dialog"><span class="w">${when}</span><span class="t">${markExam(e.title, !over && isExam(e.title, { lesson: e.lesson }))}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`;
}
// les rendez-vous d'un jour ; les cours en une ligne, qui s'ouvre ; aujourd'hui, l'étoile avant le premier à venir
function eventLines(evs, ymd, now) {
  const lessons = evs.filter(isLesson).sort(byHour);
  const group = lessons.length > 1;
  const shown = group && lessonsOpen.has(ymd);
  let html = '';
  let star = ymd === dv.td;
  let first = true;
  for (const e of evs.slice().sort(byHour)) {
    const lesson = group && isLesson(e);
    if (lesson && !shown && !first) continue;
    if (star && !e.allDay && new Date(e.start) > now) { html += starLine(now); star = false; }
    if (lesson && first) {
      first = false;
      if (!shown) { html += lessonsLine(lessons, ymd, now); continue; }
      html += `<button type="button" class="t-more" data-lessons="${ymd}" data-k="l:${ymd}" aria-expanded="true">Regrouper les cours</button>`;
    }
    html += eventLine(e, ymd, now);
  }
  return html + (star ? starLine(now) : '');
}
const starLine = (now) => `<div class="c-now" aria-hidden="true"><span>${hour(now)}</span>${DI('star')}</div>`;
function lessonsLine(list, ymd, now) {
  const end = new Date(Math.max(...list.map(endOf)));
  const today = ymd === dv.td;
  const cur = today && list.find((x) => new Date(x.start) <= now && endOf(x) > now);
  const next = today && !cur && list.find((x) => new Date(x.start) > now);
  const names = [...new Set(list.map((x) => x.title))];
  const small = cur ? `Maintenant : ${cur.title}${cur.location ? ` (${cur.location})` : ''}` : next && next !== list[0] ? `Ensuite : ${next.title} à ${hour(next.start)}` : names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '');
  return `<button type="button" class="c-ln${today && end <= now ? ' past' : ''}" data-lessons="${ymd}" data-k="l:${ymd}" aria-expanded="false"><span class="w">${hour(list[0].start)}</span><span class="t">${list.length} cours jusqu'à ${hour(end)}<small>${esc(small)}</small></span></button>`;
}
const goRow = (icon, title, small, attr, n = 0) => `<button type="button" class="gorow" ${attr} data-k="g:${icon}">${DI(icon)}<span class="grow"><b>${title}</b>${small ? `<small>${esc(small)}</small>` : ''}</span>${n ? `<span class="c-num">${n}</span>` : ''}${DI('right')}</button>`;
const WEEKLY = goRow('today', 'Bilan de la semaine', 'Ce que tu as fait, ce qui reste, ce qui vient', 'data-weekly');

// ---------- ce qui ne va pas : une phrase, une cause, un geste ----------
const sayLine = (html, button = '', bad = true) => `<div class="c-say${bad ? ' bad' : ''}" role="status">${DI('warn')}<div class="grow">${html}</div>${button}</div>`;
// un compte qui ne se met plus à jour (public/errors.js) ; une connexion ou un mot de passe se redonne sur le PC
function troubleHtml() {
  const list = window.CortexErrors.troubles(dv.accounts);
  if (!list.length) return '';
  if (list.length > 1) return sayLine(`<b>${list.length} comptes ne se mettent plus à jour</b> : ${esc(listed(list.map((t) => t.label)))}.`, '<button type="button" class="c-b" data-health>Voir</button>', false);
  const [t] = list;
  return t.action === 'sync' ? sayLine(`<b>${esc(t.label)}</b> ${esc(t.text)}`, `<button type="button" class="c-b" data-sync="${esc(t.id)}">Réessayer</button>`, false)
    : sayLine(`<b>${esc(t.label)}</b> ${esc(t.text)} Ça se fait dans Cortex sur ton PC.`, '', false);
}
function dayErrorHtml() {
  if (!dv.error) return '';
  const min = Math.round((Date.now() - dv.at) / 6e4);
  const age = min < 1 ? 'telle que lue à l\'instant' : `d'il y a ${min < 60 ? `${min} min` : min < 1440 ? `${Math.round(min / 60)} h` : plural(Math.round(min / 1440), 'jour')}`;
  return sayLine(`<b>${dv.error}</b> ${dv.data ? `Voici ta journée ${age}. Tu ne peux rien ajouter pour l'instant.` : 'Réessaie dans un instant.'}`, '<button type="button" class="c-b" data-retry>Réessayer</button>');
}

// ---------- dessiner ----------
const LATE_FIRST = 3;
const FAR = 12; // « Plus tard » et « Sans date » : les premières, puis un bouton
function drawDay({ tick = false } = {}) {
  if (dv.held) { dv.skipped = true; return; } // un doigt est posé sur une tâche (day-swipe.js)
  if (dayTyping()) return;
  dv.skipped = false;
  const now = new Date();
  const td = T.ymd(now);
  if (state.view === 'day') $('#title').innerHTML = dayTitle(); // minuit est passé
  $('#sub').setAttribute('aria-live', tick ? 'off' : 'polite'); // chaque minute, rien n'est annoncé
  dv.td = td;
  dv.rows = [];
  const d = dv.data;
  if (!d) {
    $('#sub').textContent = dv.error ? '' : 'Un instant…';
    paintDay(dv.error ? `<div class="dsay">${dayErrorHtml()}</div>` : `<div class="c-page" aria-busy="true">${Array.from({ length: 10 }, (_, i) => `<div class="c-ln"><span class="w"><i class="c-sk"></i></span><span class="t"><i class="c-sk" style="width:${70 - (i * 17) % 40}%"></i></span></div>`).join('')}</div>`);
    return;
  }
  const tasks = (d.tasks || []).filter((t) => !dv.hidden.has(t.note + t.raw));
  const fresh = (t) => !t.done || t.doneAt === td; // faite aujourd'hui : elle reste, à décocher
  const late = tasks.filter((t) => t.due && t.due < td && fresh(t));
  const due = tasks.filter((t) => t.due === td).sort((a, b) => Number(a.done) - Number(b.done));
  const events = (d.events || []).filter((e) => eventDays(e).includes(td));
  $('#sub').innerHTML = subHtml(d, late, due, events, now);

  let html = dayErrorHtml() + troubleHtml();
  if (html) html = `<div class="dsay">${html}</div>`;
  if (window.CortexWelcome.shown(d)) { // la toute première ouverture
    paintDay(html + `<section id="welcome" class="welcome" aria-label="Pour commencer">${window.CortexWelcome.html(DAY_WAYS)}</section>`);
    return;
  }
  html += '<div class="c-page">';
  const over = late.filter((t) => !t.done);
  if (late.length) {
    const all = dv.allLate || over.length <= LATE_FIRST + 1;
    let left = LATE_FIRST;
    html += '<h2 class="c-sec late">En retard</h2>' + (all ? late : late.filter((t) => t.done || left-- > 0)).map((t) => taskLine(t, { when: dayShort(t.due, td), late: true })).join('');
    if (!all) html += `<button type="button" class="t-more" data-more="late" data-k="m:late">Voir les ${over.length - LATE_FIRST} autres</button>`;
  }
  const none = !late.length && !due.length && !events.length;
  html += eventLines(events, td, now);
  if (due.length) html += `<h2 class="c-sec">À faire aujourd'hui</h2>${due.map((t) => taskLine(t)).join('')}`;
  const agenda = d.calendars ? '' : '<button type="button" class="c-b" data-full>Brancher un agenda</button>';
  if (none) html += `<div class="dayvoid"><b>Rien de prévu aujourd'hui.</b><p>Touche ＋ et écris comme tu parles : «&nbsp;DM de maths pour jeudi&nbsp;».</p>${agenda}</div>`;
  html += '</div>';

  const band = bandHtml(d, td, now);
  if (band) html += `<div class="band">${band}</div>`;
  const next = nextHtml(d, tasks, td, now);
  if (next) html += `<div class="c-page">${next}</div>`;
  if (dv.money?.account?.connected) html += '<div class="dmoney"><button type="button" class="dmbtn" data-spend-add aria-haspopup="dialog">Ajouter une dépense</button></div>';
  paintDay(html);
  calDraw(); // le calendrier ouvert par-dessus (calendar.js)
}
const DAY_WAYS = [['add', 'Noter une chose à faire', 'Écris-la comme tu parles, Cortex la range au bon jour.'], ['accounts', 'Brancher mes mails et mon agenda', 'Google, iCloud ou Outlook. Tu choisis ce qu\'il voit.'], ['notes', 'Écrire une note rapide', 'Une idée, gardée dans le journal du jour.']];
function welcomeGo(way) {
  window.CortexWelcome.close();
  drawDay();
  if (way === 'add') addOpen(); else if (way === 'accounts') openFull(); else if (way === 'notes') goScreen('notes');
}
// « 2 en retard, tuteur dans 40 min » : ce qui attend, puis ce qui vient
function subHtml(d, late, due, events, now) {
  const ferie = (d.holidays || []).find((h) => h.date === dv.td)?.name;
  const n = late.filter((t) => !t.done).length;
  const todo = due.filter((t) => !t.done).length;
  const timed = events.filter((e) => !e.allDay).sort(byHour);
  const next = timed.find((e) => new Date(e.start) > now);
  const cur = !next && timed.find((e) => endOf(e) > now);
  const min = next && Math.ceil((new Date(next.start) - now) / 6e4);
  return [ferie ? `Férié, ${esc(ferie)}` : '', n ? `<b>${n} en retard</b>` : '', !n && todo ? `${todo} à faire` : '',
    next ? `${esc(next.title)} ${min <= 60 ? `dans&nbsp;${min}&nbsp;min` : `à&nbsp;${hour(next.start)}`}` : cur ? `en ce moment ${esc(cur.title)}` : ''].filter(Boolean).join(', ').replace(/^e/, 'E') || 'Ta journée est libre.';
}
// ce qui attend une décision, des fiches, le prochain contrôle ; le bilan le dimanche et le lundi matin
const PENDING = [['spending', 'dépenses'], ['tricount', 'dépenses'], ['bank', 'dépenses'], ['lots', 'dépenses'], ['mail', 'mails'], ['agenda', 'rendez-vous'], ['note', 'notes'], ['task', 'tâches'], ['profile', 'profil']];
function bandHtml(d, td, now) {
  let html = '';
  const p = dv.pending;
  if (p?.total) html += goRow('pile', 'À valider', listed([...new Set(PENDING.filter(([k]) => p[k]).map(([, name]) => name))]).replace(/ et (?=[^ ]*$)/, ', ').replace(/^./, (c) => c.toUpperCase()), 'data-pend', p.total);
  const f = d.flashcards;
  if (f && (f.decks.length || f.aside.length)) {
    const names = f.decks.filter((k) => k.due + k.fresh).map((k) => k.name);
    const small = !names.length ? 'Rien à revoir aujourd\'hui' : names.length > 3 ? `${names.length} paquets de fiches` : `Fiches ${listed(names.map(small1).map((x) => (/^[aeiouyhàâéèêëîïôöûü]/i.test(x) ? `d'${x}` : `de ${x}`)))}`;
    html += goRow('cards', 'Réviser', small, 'data-review', f.due + f.fresh);
  }
  const [x, ...others] = d.exams || [];
  if (x) html += goRow('flag', `<span class="c-hl">Contrôle ${esc(x.countdown)}</span>`, [x.subject, examOn(x.title), others.length ? `et ${plural(others.length, 'autre')} ensuite` : ''].filter(Boolean).join(', '), 'data-exam="0"');
  if (now.getDay() === 0 || (now.getDay() === 1 && now.getHours() < 12)) html += WEEKLY;
  return html + goRow('cal', 'Calendrier', '', 'data-cal aria-haspopup="dialog"');
}
function nextHtml(d, tasks, td, now) {
  let html = '';
  for (let i = 1; i < 7; i++) {
    const date = T.addDays(now, i);
    const ymd = T.ymd(date);
    const covers = (d.events || []).filter((e) => eventDays(e).includes(ymd));
    const evs = covers.filter((e) => !e.vacances);
    const mine = tasks.filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
    const ferie = (d.holidays || []).find((h) => h.date === ymd)?.name;
    if (!evs.length && !mine.length && !ferie) continue;
    const off = ferie || (covers.length > evs.length ? 'vacances' : '');
    const name = fmtDay(date, { weekday: 'long', day: 'numeric' });
    html += `<h2 class="c-sec">${esc(i === 1 ? `Demain, ${name}` : name.replace(/^./, (c) => c.toUpperCase()))}${off ? `, <span class="${ferie ? 'hol' : ''}">${esc(off)}</span>` : ''}</h2>`
      + (evs.length || mine.length ? eventLines(evs, ymd, now) + mine.map((t) => taskLine(t)).join('') : '<p class="dnone">Rien de prévu.</p>');
  }
  const last = T.ymd(T.addDays(now, 6));
  const far = (key, title, list) => {
    if (!list.length) return '';
    const all = dv.all.has(key) || list.length <= FAR + 1;
    return `<h2 class="c-sec">${title}</h2>` + (all ? list : list.slice(0, FAR)).map((t) => taskLine(t, { when: t.due ? dayShort(t.due, td) : '' })).join('')
      + (all ? '' : `<button type="button" class="t-more" data-more="${key}" data-k="m:${key}">Voir les ${list.length - FAR} autres</button>`);
  };
  return html + far('later', 'Plus tard', tasks.filter((t) => !t.done && t.due && t.due > last)) + far('undated', 'Sans date', tasks.filter((t) => !t.done && !t.due));
}
// une carte de Mes Dépenses en cours de saisie n'est pas redessinée sous les doigts
const dayTyping = () => Boolean(document.activeElement?.closest?.('.sp-card') && day.contains(document.activeElement));
// rien n'a changé : rien n'est redessiné ; sinon la place et le focus restent (celui de l'écran, ou celui que rendra la feuille)
function paintDay(html) {
  if (html === dv.html) return;
  const top = day.scrollTop;
  const key = dayIn.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  const back = panels[0] && dayIn.contains(panels[0].from) ? panels[0].from.dataset.k : null;
  dv.html = html;
  dayIn.innerHTML = html;
  const find = (k) => k && [...dayIn.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k);
  if (key) (find(key) || $('#title')).focus({ preventScroll: true }); // sa ligne est partie (« À valider » vidé)
  if (back) panels[0].from = find(back) || $('#title');
  day.scrollTop = top;
  const first = dv.data && !dv.entered;
  if (first) dv.entered = true;
  // la page se pose une fois, à l'ouverture ; jamais sous « Réduire les animations » : même d'un instant, l'animation
  // laisserait une image aux lignes décalées et transparentes
  if (first && !calm.matches) {
    let n = 0;
    for (const x of dayIn.querySelectorAll('.c-ln, .c-sec')) x.style.setProperty('--n', Math.min(n++, 14));
    dayIn.classList.add('c-enter');
    setTimeout(() => dayIn.classList.remove('c-enter'), 1300);
  }
  markDay();
}

// ---------- lire ----------
const quiet = (path, none = null) => getJson(path, { headers: { 'X-Cortex': '1' } }).catch(() => none);
// une relecture doublée par une autre attend celle-là : qui a demandé la journée a toujours la plus récente, jamais l'ancienne
function loadDay() { return (dv.read = readDay()); }
async function readDay() {
  const seq = ++dv.seq;
  const td = T.ymd(new Date());
  const more = Promise.all([quiet('/api/accounts', []), quiet('/api/pending', dv.pending)]).then(([accounts, pending]) => {
    if (seq === dv.seq) Object.assign(dv, { accounts, pending });
  });
  try {
    const data = await getJson('/api/dashboard?days=7&from=' + td, { headers: { 'X-Cortex': '1' } });
    if (seq !== dv.seq) return dv.read;
    Object.assign(dv, { data, error: null, at: Date.now() });
    moneyIs(data.money);
    calOld();
  } catch (e) {
    if (seq !== dv.seq) return dv.read;
    if (e.name === 'AbortError') return;
    dv.error = e.status ? `Ta journée ne se relit pas : ${esc(said(e).message)}` : 'Le Cortex de ton serveur ne répond pas.';
    drawDay();
    drawSheet();
    return;
  }
  // le reste arrive d'ordinaire en même temps : on l'attend un peu, pour ne pas faire bouger la page
  await Promise.race([more, new Promise((r) => setTimeout(r, 500))]);
  if (seq !== dv.seq) return dv.read;
  drawDay();
  drawSheet();
  more.then(() => { if (seq === dv.seq) drawDay(); });
  // Mes Dépenses est ailleurs et peut tarder : son bouton n'attend que lui, le reste ne l'attend pas
  quiet('/api/spending/form', dv.money).then((money) => { if (seq === dv.seq) { dv.money = money; drawDay(); } });
}
// l'heure avance (l'étoile, « dans 40 min ») ; minuit passé, le téléphone rallumé ou le réseau revenu : la journée est relue
setInterval(() => { if (state.view !== 'day' || document.hidden) return; if (dv.td && dv.td !== T.ymd(new Date())) loadDay(); else drawDay({ tick: true }); }, 30e3);
const dayBack = () => { if (state.view === 'day' && !document.hidden && dv.data) loadDay(); };
document.addEventListener('visibilitychange', dayBack);
window.addEventListener('online', () => { if (state.view === 'day') loadDay(); });

// tirer vers le bas, tout en haut de la page : relire
const pull = $('#pull');
const PULL = 70;
let pullAt = null;
const pullTo = (h) => { pull.style.height = h + 'px'; pull.classList.toggle('ready', h >= PULL / 2); };
const pullStop = () => { pullAt = null; pullTo(0); };
day.addEventListener('touchstart', (e) => { pullAt = e.touches.length === 1 && day.scrollTop <= 0 && !pull.classList.contains('busy') ? e.touches[0].clientY : null; }, { passive: true });
day.addEventListener('touchmove', (e) => { if (pullAt === null) return; const y = e.touches[0].clientY - pullAt; if (y < 0 || day.scrollTop > 0) { pullAt = null; pullTo(0); } else pullTo(Math.min(y / 2, 56)); }, { passive: true });
for (const ev of ['touchend', 'touchcancel']) day.addEventListener(ev, async () => {
  if (pullAt === null) return;
  pullAt = null;
  if (!pull.classList.contains('ready') || ev === 'touchcancel') { pullTo(0); return; }
  pull.classList.add('busy');
  await loadDay();
  pull.classList.remove('busy');
  pullTo(0);
}, { passive: true });

let dayFresh = null; // la tâche qui vient d'être ajoutée (public/m/add.js), surlignée un moment
function markDay() {
  if (!dayFresh || Date.now() > dayFresh.until) { dayFresh = null; return; }
  const f = dayFresh;
  const row = [...dayIn.querySelectorAll('.trow')].find((r) => { const t = dv.rows[r.dataset.i]; return t.note === f.note && t.line === f.line && t.raw === f.raw; });
  if (!row) return;
  row.classList.add('fresh-add');
  if (!f.seen) { f.seen = true; row.scrollIntoView({ block: 'nearest' }); setTimeout(() => { if (dayFresh === f) dayFresh = null; for (const r of dayIn.querySelectorAll('.fresh-add')) r.classList.remove('fresh-add'); }, 4000); }
}

// ---------- toucher ----------
const taskRef = (t) => ({ note: t.note, line: t.line, raw: t.raw });
const tickInTurn = T.ticker((b) => post('/api/tasks/toggle', b));
// cochée tout de suite ; la liste est relue une fois le trait fini
async function tickTask(t, on) {
  const sent = Date.now();
  t.done = on; t.doneAt = on ? T.ymd(new Date()) : null;
  for (const r of dayIn.querySelectorAll('.trow')) { if (dv.rows[r.dataset.i] === t) { r.classList.toggle('done', on); r.querySelector('.c-ck').checked = on; } }
  if (on) navigator.vibrate?.(18); // un petit retour sous le doigt, sur Android
  const { last, error } = await tickInTurn(t, on, dv.rows);
  if (error) toast(error.status === 409 ? 'La tâche a changé ailleurs. La liste est à jour, recommence.' : said(error).message, 4000);
  await new Promise((r) => setTimeout(r, calm.matches ? 0 : Math.max(0, 440 - (Date.now() - sent))));
  if (!last) return; // le geste suivant relit
  dv.html = ''; // la page a été changée à la main : ce que dit le serveur est redessiné
  loadDay();
}
day.addEventListener('change', (e) => { const t = e.target.matches('.trow .c-ck') && dv.rows[e.target.closest('.trow').dataset.i]; if (t) tickTask(t, e.target.checked); });
day.addEventListener('click', async (e) => {
  const on = (sel) => e.target.closest(sel);
  const way = on('[data-w]');
  if (way) { welcomeGo(way.dataset.w); return; }
  if (on('[data-full]')) { openFull(); return; }
  const text = on('.ttext');
  if (text) { openSheet('task', dv.rows[text.closest('.trow').dataset.i]); return; }
  const ev = on('[data-ev]');
  if (ev) { openSheet('event', dv.data.events.find((x) => x.id === ev.dataset.ev)); return; }
  if (on('[data-exam]')) { openSheet('exam', dv.data.exams[0]); return; }
  const les = on('[data-lessons]');
  if (les) { const k = les.dataset.lessons; if (!lessonsOpen.delete(k)) lessonsOpen.add(k); drawDay(); return; }
  const more = on('[data-more]');
  if (more) { if (more.dataset.more === 'late') dv.allLate = true; else dv.all.add(more.dataset.more); drawDay(); return; }
  if (on('[data-retry]')) { on('[data-retry]').disabled = true; dv.html = ''; loadDay(); return; }
  if (on('[data-review]')) { const f = dv.data.flashcards; const [k] = f.decks; if (f.decks.length === 1) openReview(k.key, k.name); else openReview(null, ''); return; }
  if (on('[data-cal]')) { calOpen(); return; }
  if (on('[data-health]')) { healthOpen(); return; }
  if (on('[data-weekly]')) { showWeekly(on('[data-weekly]')); return; }
  const s = on('[data-sync]');
  if (s) {
    s.disabled = true;
    s.textContent = 'Un instant…';
    try { await post('/api/accounts/sync', { id: s.dataset.sync }); } catch (err) { toast(said(err).message, 5000); s.disabled = false; s.textContent = 'Réessayer'; }
  }
});

// « Mois »: the calendar of the daily notes (public/journal-cal.js, GET /api/journal/month), read only: a day with a note
// opens it in the view Notes; the phone never creates the note of another day (it writes one line in today's)
const monthBox = $('#monthBox');
const monthIn = $('#monthIn');
const monthView = { month: null, days: null, point: '' };
function monthHtml() {
  const C = window.CortexCal;
  const m = monthView.month;
  return `<div class="dmonth" id="dmonth"><div class="dmnav"><button type="button" data-mshift="-1" aria-label="Mois précédent">‹</button>`
    + `<b aria-live="polite">${esc(C.monthLabel(m))}</b><button type="button" data-mshift="1" aria-label="Mois suivant">›</button></div>`
    + (monthView.days ? `<div class="dmgrid" role="group" aria-label="Notes du jour de ${esc(C.monthLabel(m))}">${C.gridHtml({ month: m, days: monthView.days, today: T.ymd(new Date()) })}</div>`
      : `<p class="dnote">${monthView.error ? esc(monthView.error) : 'Chargement…'}</p>`)
    + '<p class="dmlegend"><i class="nd"></i>note du jour <i class="hw"></i>devoir <i class="ex"></i>contrôle <i class="off"></i>férié, vacances</p></div>';
}
const drawMonth = () => { monthIn.innerHTML = monthHtml() + `<div class="band">${monthView.point}${WEEKLY}</div>`; };
function monthOpen() {
  monthView.month = monthView.month || window.CortexCal.monthOf(new Date());
  drawMonth();
  openPanel('month', monthBox, monthClose);
  loadMonth();
  pointLoad(weekShown()).then((html) => { if (html !== monthView.point) { monthView.point = html; drawMonth(); } });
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
// the week that ends (Monday morning: the one before), on a card of this conversation: read here, saved by its button
function weekShown() { const n = new Date(); return T.ymd(T.addDays(n, n.getDay() === 1 && n.getHours() < 12 ? -7 : 0)); }
async function showWeekly(btn) {
  const week = weekShown();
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
