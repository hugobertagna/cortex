// Cortex sur téléphone : la feuille d'une ligne d'Aujourd'hui (une tâche, un rendez-vous, un contrôle). Elle ne redessine
// pas un champ en cours de saisie ; un refus se dit dans la feuille, ce qui est tapé reste. Cortex injoignable (dv.error) :
// elle se lit, ses boutons qui écrivent sont éteints.
'use strict';
const sheetBox = $('#daySheet');
const sheetIn = $('#daySheetIn');
const sh = { kind: null, x: null, mode: '', say: '', seq: 0 }; // mode : 'text' | 'time' | 'title' | 'sure', ou rien
const closeSheet = () => { sh.seq++; closePanel('daySheet', sheetBox); };
function openSheet(kind, x) {
  if (!x) return;
  Object.assign(sh, { kind, x, mode: '', say: '', seq: sh.seq + 1 });
  paintSheet();
  openPanel('daySheet', sheetBox, closeSheet);
}
// la session finie : ce qui était tapé dans la feuille revient quand la journée est lue (kept.js)
let sheetBack = null;
const pick = (x, keys) => Object.fromEntries(keys.map((k) => [k, x[k]]));
registerKept('sheet', {
  save() {
    if (sheetBack) return sheetBack;
    const form = !sheetBox.hidden && sheetIn.querySelector('.shform');
    const v = form && changedIn(form);
    return v && { kind: sh.kind, mode: sh.mode, x: pick(sh.x, sh.kind === 'task' ? ['note', 'line', 'raw', 'text'] : ['id', 'title', 'start', 'calendar']), v };
  },
  restore(v) { sheetBack = v; },
});
function sheetRestore() {
  const { kind, mode, x, v } = sheetBack;
  sheetBack = null;
  const now = kind === 'task' ? sameTask(x) : sameEvent(x);
  if (!now) {
    toast(`« ${x.text || x.title} » a changé ailleurs.${v.text ? ' Ton texte est dans ＋.' : ''}`, 6000);
    if (v.text) addOpen({ text: v.text, kind: 'task' });
    return;
  }
  openSheet(kind, now);
  setMode(mode);
  fillIn(sheetIn, v);
}
// la journée relue sous la feuille : la même tâche, avec sa ligne d'aujourd'hui ; rien n'est touché pendant une saisie
function drawSheet() {
  if (sheetBack && dv.data && !dv.error) sheetRestore();
  if (sheetBox.hidden || sh.busy) return;
  if (sh.kind === 'task') sh.x = sameTask(sh.x) || sh.x;
  if (sh.kind === 'event') sh.x = sameEvent(sh.x) || sh.x;
  if (sh.mode) { for (const b of sheetIn.querySelectorAll('[type=submit], .danger')) b.disabled = Boolean(dv.error); return; }
  const had = sheetIn.contains(document.activeElement);
  paintSheet();
  if (had) $('#daySheetTitle').focus({ preventScroll: true });
}
function sameTask(t) {
  const list = dv.data?.tasks || [];
  const same = list.filter((x) => x.note === t.note && x.text === t.text);
  return list.find((x) => x.note === t.note && x.line === t.line && x.raw === t.raw) || (same.length === 1 ? same[0] : null);
}

// au-delà de la semaine lue : celui du calendrier (calendar.js)
const sameEvent = (e) => { const list = dv.data?.events || []; return list.find((x) => x.id === e.id) || calFind(e.id) || list.find((x) => x.title === e.title && x.start === e.start && x.calendar === e.calendar); };

const off = () => (dv.error ? ' disabled' : '');
const actHtml = (icon, text, name, { writes = true, bad = false } = {}) => `<button type="button" class="act${bad ? ' bad' : ''}" data-act="${name}"${writes ? off() : ''}>${DI(icon)}<span>${esc(text)}</span></button>`;
const saveRow = (label = 'Enregistrer') => `<div class="row"><button type="button" class="c-b" data-act="back">Annuler</button><button type="submit" class="c-b main"${off()}>${label}</button></div>`;
const longDay = (ymd) => fmtDay(T.fromYmd(ymd), { weekday: 'long', day: 'numeric', month: 'long' });
const nearDay = (ymd) => { const n = Math.round((T.fromYmd(ymd) - T.fromYmd(T.ymd(new Date()))) / 864e5); return n === 0 ? 'Aujourd\'hui' : n === 1 ? 'Demain' : longDay(ymd).replace(/^./, (c) => c.toUpperCase()); };
const nextMonday = () => { const n = new Date(); return T.ymd(T.addDays(n, ((8 - n.getDay()) % 7) || 7)); };

function paintSheet() {
  const { kind, x, mode } = sh;
  $('#daySheetTitle').innerHTML = kind === 'exam' ? markExam(x.title, true) : esc(kind === 'task' ? x.text : x.title);
  sheetIn.innerHTML = (kind === 'task' ? taskSheet(x, mode) : kind === 'event' ? eventSheet(x, mode) : examSheet(x)) + `<div class="shsay" role="status">${sh.say}</div>`;
}
const sheetSay = (html) => { sh.say = html && sayLine(html); const s = sheetIn.querySelector('.shsay'); if (s) s.innerHTML = sh.say; };
function setMode(mode) {
  sh.mode = mode; sh.say = '';
  paintSheet();
  (sheetIn.querySelector('textarea, .shform input') || (mode === 'sure' && sheetIn.querySelector('[data-act=back]')) || $('#daySheetTitle')).focus({ preventScroll: true });
}

// ---------- une tâche ----------
function taskSheet(t, mode) {
  const td = T.ymd(new Date());
  const late = !t.done && t.due && t.due < td;
  const when = t.done ? 'Faite' : late ? `En retard, ${longDay(t.due)}` : t.due ? nearDay(t.due) : 'Sans date';
  const head = `<p class="shwhen${late ? ' late' : ''}">${esc(when)}</p>`;
  if (mode === 'text') return `${head}<form class="shform" data-form="text"><textarea class="c-in" name="text" rows="3" maxlength="1000" aria-label="Le texte de la tâche" enterkeyhint="done">${esc(t.text)}</textarea>${saveRow()}</form>`;
  const chip = (label, ymd) => `<button type="button" class="c-chip" data-due="${ymd}" aria-pressed="${t.due === ymd}"${off()}>${label}</button>`;
  return head + (t.done ? '' : `<div class="c-chips">${chip('Aujourd\'hui', td)}${chip('Demain', T.ymd(T.addDays(new Date(), 1)))}${chip('Lundi', nextMonday())}`
    + `<label class="c-chip other">${DI('cal')}Autre jour<input type="date" name="due" value="${esc(t.due || '')}" aria-label="Un autre jour"${off()}></label>${t.due ? `<button type="button" class="c-chip" data-due=""${off()}>Sans date</button>` : ''}</div>`)
    + `<div class="acts">${actHtml('check', t.done ? 'Marquer comme à faire' : 'Marquer comme fait', 'tick')}${actHtml('pen', 'Changer le texte', 'text')}${actHtml('note', `Ouvrir la note « ${t.noteTitle || t.note.split('/').pop()} »`, 'note', { writes: false })}${actHtml('trash', 'Supprimer', 'remove', { bad: true })}</div>`;
}
// une écriture : la feuille se ferme quand c'est fait ; la ligne a changé ailleurs : la liste est relue, la feuille attend
async function taskWrite(path, more, done) {
  if (sh.busy) return;
  const { seq, x } = sh;
  const typed = sh.mode === 'text';
  sh.busy = true;
  sheetSay('');
  for (const b of sheetIn.querySelectorAll('button, input')) b.disabled = true;
  let err = null;
  try { await post(path, { ...taskRef(x), ...more }); } catch (e) { err = e; }
  await loadDay();
  sh.busy = false;
  if (!err) { if (seq === sh.seq) closeSheet(); toast(done, 3000); return; }
  const moved = err.status === 409;
  const here = moved ? sameTask(x) : x;
  const say = moved ? `<b>La tâche a changé ailleurs.</b> ${typed ? 'Ton texte est gardé ici : recommence.' : 'La liste est à jour, recommence.'}` : `<b>Pas enregistré.</b> ${esc(said(err).message)}`;
  if (seq !== sh.seq) { toast(say.replace(/<[^>]+>/g, ''), 5000); return; }
  if (here) sh.x = here;
  if (typed) for (const b of sheetIn.querySelectorAll('button, input')) b.disabled = false; else paintSheet();
  sheetSay(say);
}
const pickDue = (due) => { if ((sh.x.due || null) === due) closeSheet(); else taskWrite('/api/tasks/due', { due }, due ? `Déplacée : ${T.dueLabel(due).toLowerCase()}` : 'Sans date'); };
// supprimée après 5 s : « Annuler » remet la ligne, la page quittée l'envoie avant (public/m/mails.js, later)
function removeTask(t) {
  const key = t.note + t.raw;
  dv.hidden.add(key);
  closeSheet();
  drawDay();
  const back = () => { dv.hidden.delete(key); drawDay(); };
  later('task:' + key, {
    html: `<b>Tâche supprimée.</b> ${esc(t.text)}`, back,
    go: async (opts) => {
      try { await post('/api/tasks/remove', taskRef(t), opts); } catch (e) { back(); mundoSay(`<b>Pas supprimée.</b> ${esc(e.status === 409 ? 'La tâche a changé ailleurs. La liste est à jour, recommence.' : said(e).message)}`, { bad: true }); }
      await loadDay();
      dv.hidden.delete(key);
    },
  });
}

// ---------- un rendez-vous ----------
const hmIn = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const lastDay = (e) => eventDays(e).pop();
function eventSheet(e, mode) {
  const s = new Date(e.start);
  const first = T.ymd(s);
  const last = lastDay(e);
  const several = last !== first && !(!e.allDay && e.end && new Date(e.end) - s < 864e5 && hmIn(new Date(e.end)) === '00:00');
  const when = several ? `Du ${longDay(first)} au ${longDay(last)}` : e.allDay ? `${nearDay(first)}, toute la journée` : `${nearDay(first)}, ${e.end ? `${hour(e.start)} à ${hour(e.end)}` : hour(e.start)}`;
  const head = `<p class="shwhen">${esc(when)}.${e.location ? ` ${esc(e.location)}` : ''}</p><p class="shsmall">${esc(e.calendar || '')}</p>`;
  const again = e.recurring ? '<p class="shsmall">Cet événement se répète : seule cette fois sera changée.</p>' : '';
  if (mode === 'title') return `${head}${again}<form class="shform" data-form="title"><input class="c-in" name="title" value="${esc(e.title)}" maxlength="300" aria-label="Le titre du rendez-vous" enterkeyhint="done">${saveRow()}</form>`;
  if (mode === 'time') {
    const end = e.end ? new Date(e.end) : new Date(Math.min(s.getTime() + 36e5, new Date(s.getFullYear(), s.getMonth(), s.getDate(), 23, 59).getTime()));
    return `${head}${again}<form class="shform" data-form="time"><label class="c-fld">Jour<input class="c-in" type="date" name="day" value="${first}" required></label><div class="shtwo"><label class="c-fld">Début<input class="c-in" type="time" name="start" value="${hmIn(s)}" required></label><label class="c-fld">Fin<input class="c-in" type="time" name="end" value="${hmIn(end)}" required></label></div>${saveRow()}</form>`;
  }
  if (mode === 'sure') return `${head}<p>Il sera supprimé de ton agenda « ${esc(e.calendar || '')} ».${e.recurring ? ' Seulement cette fois : les autres restent.' : ''}</p><div class="row"><button type="button" class="c-b" data-act="back">Garder</button><button type="button" class="c-b danger" data-act="delete"${off()}>Supprimer</button></div>`;
  const note = e.blocked ? `<p class="shsmall">${esc(e.blocked)}</p>` : again + (e.allDay || several ? '<p class="shsmall">Ici, seul son titre se change ; son jour et ses heures, dans ton agenda.</p>' : '');
  return `${head}${note}<div class="acts">${e.blocked || e.allDay || several ? '' : actHtml('clock', 'Changer l\'heure ou le jour', 'time')}${e.blocked ? '' : actHtml('pen', 'Changer le titre', 'title')}${actHtml('star', 'Demander à l\'assistant', 'ask', { writes: false })}${e.blocked ? '' : actHtml('trash', 'Supprimer de l\'agenda', 'sure', { bad: true })}</div>`;
}
async function eventWrite(body, done, local) {
  if (sh.busy) return;
  const { seq, x } = sh;
  sh.busy = true;
  sheetSay('');
  const buttons = [...sheetIn.querySelectorAll('button')];
  for (const b of buttons) b.disabled = true;
  try {
    try { await post('/api/calendar/event', { ...body, event: x.id }); } catch (err) {
      // déplacé il y a un instant, il a changé d'identifiant : rien n'a été écrit, il est retrouvé et redemandé une fois
      if (!/introuvable/.test(err.message)) throw err;
      const now = await calSeek(x);
      if (!now || now.id === x.id) throw err;
      calKeep(x, null); // l'ancien ne se montre plus à côté du nouveau
      x.id = now.id;
      await post('/api/calendar/event', { ...body, event: now.id });
    }
    sh.busy = false;
    if (seq === sh.seq) closeSheet();
    added.close(); // ce qu'elle disait n'est peut-être plus vrai
    toast(done, 3000);
    calChange(x, local);
    local(dv.data.events); // montré tout de suite ; l'agenda est relu juste après l'écriture
    drawDay();
    setTimeout(loadDay, 2500);
  } catch (err) {
    sh.busy = false;
    for (const b of buttons) b.disabled = false;
    if (seq === sh.seq) sheetSay(`<b>Pas changé.</b> ${esc(said(err).message)}`); else toast(`« ${x.title} » : ${said(err).message}`, 6000);
  }
}
function saveTime(form) {
  const e = sh.x;
  const at = (k) => new Date(`${form.elements.day.value}T${form.elements[k].value}:00`);
  const start = at('start');
  const end = at('end');
  if (isNaN(start) || isNaN(end)) { sheetSay('<b>Jour ou heure illisible.</b>'); return; }
  if (end <= start) { sheetSay('<b>La fin doit être après le début.</b>'); form.elements.end.focus(); return; }
  const body = { op: 'update' };
  if (start.getTime() !== new Date(e.start).getTime()) body.start = start.toISOString();
  if (!e.end || end.getTime() !== new Date(e.end).getTime()) body.end = end.toISOString();
  if (Object.keys(body).length === 1) { closeSheet(); return; }
  const moved = { start: start.toISOString(), end: end.toISOString() };
  eventWrite(body, body.start ? `Déplacé : ${T.dueLabel(T.ymd(start)).toLowerCase()} à ${hour(start)}` : 'Rendez-vous modifié', (list) => { const o = list.find((i) => i.id === e.id); if (o) Object.assign(o, moved); });
}

// ---------- un contrôle ; les suivants en dessous ----------
function examSheet(x) {
  const todo = x.revisions.filter((k) => !x.planned.includes(k));
  const others = dv.data.exams.map((o, i) => [o, i]).filter(([o]) => o.key !== x.key);
  return `<p class="shwhen">${esc([x.subject, longDay(x.date) + (x.time ? ` à ${hour(x.time)}` : ''), x.countdown].filter(Boolean).join(', '))}</p>`
    + (todo.length ? `<button type="button" class="c-b main shbig" data-act="plan"${off()}>Prévoir les révisions</button>` : x.planned.length ? `<p class="shsmall">Révisions prévues : ${esc(listed(x.planned.map((k) => T.dueLabel(k).toLowerCase())))}</p>` : '')
    + `<div class="acts">${actHtml('star', 'Interroge-moi', 'quiz')}${actHtml('cards', 'Créer des fiches', 'cards')}</div>`
    + (others.length ? `<h3 class="shnext">Ensuite</h3><div class="acts">${others.map(([o, i]) => `<button type="button" class="act" data-exam-at="${i}">${DI('flag')}<span>${esc([o.subject, o.title].filter(Boolean).join(', '))}<small>${esc(`${longDay(o.date)}, ${o.countdown}`)}</small></span></button>`).join('')}</div>` : '');
}
async function planExam() {
  const { x, seq } = sh;
  sheetIn.querySelector('[data-act=plan]').disabled = true;
  try {
    const r = await post('/api/school/revisions', { key: x.key });
    if (seq === sh.seq) closeSheet();
    toast(r.added ? `Révisions ajoutées : ${listed(r.days.map((k) => T.dueLabel(k).toLowerCase()))}` : 'Les révisions étaient déjà prévues.', 3500);
    loadDay();
  } catch (err) { await loadDay(); if (seq === sh.seq) sheetSay(`<b>Pas ajoutées.</b> ${esc(said(err).message)}`); else toast(said(err).message, 5000); }
}

// ---------- toucher ----------
const SHEET = {
  back: () => setMode(''), text: () => setMode('text'), time: () => setMode('time'), title: () => setMode('title'), sure: () => setMode('sure'),
  tick: () => { const t = sh.x; closeSheet(); tickTask(dv.rows.find((o) => o.note === t.note && o.line === t.line) || t, !t.done); },
  note: () => { const { note } = sh.x; goScreen('notes'); openNoteView(note); },
  remove: () => removeTask(sh.x),
  ask: () => { const e = sh.x; goScreen('chat'); aboutMail({ id: e.id, title: e.title }); q.focus(); },
  delete: () => { const e = sh.x; eventWrite({ op: 'delete' }, `« ${e.title} » supprimé de ton agenda`, (list) => { const i = list.findIndex((o) => o.id === e.id); if (i >= 0) list.splice(i, 1); }); },
  plan: planExam,
  quiz: () => askHere(window.CortexSchool.quizPrompt(sh.x, T.ymd(new Date()))),
  cards: () => askHere(window.CortexSchool.cardsPrompt(sh.x, T.ymd(new Date()))),
};
sheetIn.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || sh.busy) return;
  if (b.dataset.due !== undefined) { pickDue(b.dataset.due || null); return; }
  if (b.dataset.examAt) { sh.x = dv.data.exams[b.dataset.examAt]; sh.say = ''; paintSheet(); sheetBox.querySelector('.sheet').scrollTop = 0; $('#daySheetTitle').focus({ preventScroll: true }); return; }
  SHEET[b.dataset.act]?.();
});
let sheetStart = ''; // le début d'avant : la fin suit, le rendez-vous garde sa durée
sheetIn.addEventListener('focusin', (e) => { if (e.target.name === 'start') sheetStart = e.target.value; });
sheetIn.addEventListener('change', (e) => {
  const i = e.target;
  if (i.name === 'due' && /^\d{4}-\d{2}-\d{2}$/.test(i.value)) pickDue(i.value);
  if (i.name !== 'start' || !sheetStart || !i.value) return;
  const min = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
  const end = i.form.elements.end;
  const to = Math.min(min(end.value) + min(i.value) - min(sheetStart), 1439);
  if (min(end.value) > min(sheetStart) && to > 0) end.value = `${String(Math.floor(to / 60)).padStart(2, '0')}:${String(to % 60).padStart(2, '0')}`;
  sheetStart = i.value;
});
sheetIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('textarea')) { e.preventDefault(); if (!e.repeat) e.target.form.requestSubmit(); } });
sheetIn.addEventListener('submit', (e) => {
  e.preventDefault();
  if (sh.busy || dv.error) return;
  const form = e.target;
  if (form.dataset.form === 'time') { saveTime(form); return; }
  const field = form.elements.text || form.elements.title;
  const text = T.oneLine(field.value, 1000);
  if (!text) { sheetSay(form.elements.text ? '<b>Il manque le texte.</b>' : '<b>Il manque le titre.</b>'); field.focus(); return; }
  if (text === (sh.x.text ?? sh.x.title)) { closeSheet(); return; }
  if (form.elements.text) { taskWrite('/api/tasks/edit', { text }, 'Texte changé'); return; }
  const e0 = sh.x;
  eventWrite({ op: 'update', title: text }, 'Rendez-vous modifié', (list) => { const o = list.find((i) => i.id === e0.id); if (o) o.title = text; });
});
