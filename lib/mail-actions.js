// What the reading of the mails (lib/deduce.js) finds besides facts: appointments, tasks, expenses.
// Added by itself when Claude is sure (route), else kept as a card the user adds or ignores. The store lives with
// this PC's local data (mail-actions.json), like deduce.json: the cards waiting, the expenses found, and what was
// added without a click (history), each with what undoes it.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAY = 864e5;
const MAX_HISTORY = 200;
const MAX_PENDING = 100;

const newId = () => crypto.randomBytes(6).toString('hex');
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// one key per thing found: the same ticket read twice (or forwarded) is one card
const keyOf = (a) => [a.type, fold(a.title || a.text || a.merchant), a.start || a.due || a.date || '', a.amount || ''].join('|');
// over: an appointment that ended, a task a week past its date
function over(a, now) {
  if (a.type === 'event') return Date.parse(a.allDay ? a.start + 'T23:59:59' : a.end || a.start) < now;
  if (a.type === 'task') return Boolean(a.due) && Date.parse(a.due + 'T23:59:59') + 7 * DAY < now;
  return false;
}

class MailActions {
  constructor({ dir, now = Date.now } = {}) {
    Object.assign(this, { dir, now });
    this.file = path.join(dir, 'mail-actions.json');
    this.stale = null; // (card) -> why nothing waits for it any more (lib/stale.js, set by server.js): hidden, never erased
    this.state = { pending: [], expenses: [], done: [], keys: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* first time */ }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state)); // as deduce.json: a rename in a burst fails on Windows (EPERM)
  }

  // seen: a key already proposed, added or ignored (kept, so that a card ignored never comes back)
  _seen(key) { return this.state.keys.includes(key); }
  _remember(key) { this.state.keys.push(key); this.state.keys = this.state.keys.slice(-2000); }
  known(action) { return this._seen(keyOf(action)); }

  propose(action, { mailId, subject = '', why = '' } = {}) {
    const key = keyOf(action);
    if (this._seen(key) || over(action, this.now())) return null;
    const card = { id: newId(), ...action, mailId, subject, why, at: this.now() };
    this._remember(key);
    this.state.pending.push(card);
    this.state.pending = this.state.pending.slice(-MAX_PENDING);
    this._save();
    return card;
  }

  list() {
    const now = this.now();
    const keep = this.state.pending.filter((c) => !over(c, now));
    if (keep.length !== this.state.pending.length) { this.state.pending = keep; this._save(); }
    return this.stale ? keep.filter((c) => c.kept || !this.stale(c)) : keep;
  }

  take(id) {
    const card = this.state.pending.find((c) => c.id === id);
    if (!card) throw new Error('Carte introuvable');
    this.state.pending = this.state.pending.filter((c) => c.id !== id);
    this._save();
    return card;
  }

  dismiss(id) { this.take(id); }

  // a card put back by the user (undo of « Trier pour moi », lib/profile-sort.js): kept, no sorting touches it again
  putBack(card) {
    if (this.state.pending.some((c) => c.id === card.id)) return;
    this.state.pending.push({ ...card, kept: true });
    this._save();
  }

  addExpense(e, { mailId = null } = {}) {
    const key = keyOf(e);
    if (this._seen(key)) return null;
    this._remember(key);
    const out = { id: newId(), amount: e.amount, merchant: e.merchant, date: e.date, category: e.category || null, mailId, ...(e.what ? { what: e.what } : {}), ...(e.order ? { order: e.order } : {}), ...(e.paid ? { paid: e.paid } : {}) };
    this.state.expenses.push(out);
    this._save();
    return out;
  }

  expenses() { return [...this.state.expenses].sort((a, b) => b.date.localeCompare(a.date)); }

  // marks a thing found as handled (added by itself): it is never proposed afterwards
  mark(action) { const key = keyOf(action); if (!this._seen(key)) { this._remember(key); this._save(); } }

  record({ kind, label, undo = null, ev = null }) {
    const d = { id: newId(), kind, label, undo, ...(ev ? { ev } : {}), at: this.now() };
    this.state.done.push(d);
    this.state.done = this.state.done.slice(-MAX_HISTORY);
    this._save();
    return d;
  }

  history() { return [...this.state.done].reverse(); }
  // an entry of the history changed afterwards (a duplicate or a cancelled appointment removed): no undo any more
  amend(id, label) { const d = this.state.done.find((x) => x.id === id); if (d) { d.label = label; d.undo = null; this._save(); } return d; }
  findDone(id) { return this.state.done.find((d) => d.id === id) || null; }
  forget(id) { this.state.done = this.state.done.filter((d) => d.id !== id); this._save(); }
}

// the same appointment twice, strictly (for removing a copy Cortex wrote): the same start (5 minutes), and a word
// in common in the titles or places, or the same end
const near = (x, y) => Math.abs(Date.parse(x) - Date.parse(y)) <= 5 * 60e3;
function sameAppointment(a, b) {
  if (a.allDay || b.allDay || !near(a.start, b.start)) return false;
  const wa = words(`${a.summary || a.title || ''} ${a.location || a.place || ''}`);
  return [...words(`${b.summary || b.title || ''} ${b.location || b.place || ''}`)].some((w) => wa.has(w)) || (Boolean(a.end && b.end) && near(a.end, b.end));
}
// a cancelled appointment (type "cancel" of lib/deduce.js) and an appointment: overlapping, a word in common
function cancels(c, ev) {
  if (!c.start) return false;
  const s = Date.parse(ev.start); const e = Date.parse(ev.end || ev.start) || s;
  const cs = Date.parse(c.start);
  return cs >= s - 5 * 60e3 && cs <= Math.max(e, s + 5 * 60e3) && [...words(c.title)].some((w) => words(ev.summary || ev.title).has(w));
}

// Before Cortex creates an appointment (from a mail, a card, the assistant, the home page), every agenda is
// looked at: findSame says whether it is already in one of them, in any calendar (Gmail adds tickets and bookings
// to Google Agenda itself, a forward of the same one, an appointment typed by hand on the phone).
// { same }: the same appointment — a time that overlaps and a word of 4 letters or more in common in the titles
// or places, or the same start and the same end (5 minutes) whatever the titles: nothing is created. Two whole days are
// the same only when they start or end together, and a whole day (a stay, a public holiday) never is an appointment at an hour.
// { clash }: something else starts at the same time (5 minutes), with no word in common, or a day of its own has a word
// in common with it (« Noël », « Repas de Noël »): the user decides.
const words = (s) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
// midnight of an all-day one, in local time: written as a day, or as that midnight in universal time (the evening before, in Paris)
const midnight = (t) => (/^\d{4}-\d\d-\d\d$/.test(String(t)) ? Date.parse(t + 'T00:00:00') : new Date(t).setHours(0, 0, 0, 0));
const span = (x) => {
  const s = x.allDay ? midnight(x.start) : Date.parse(x.start);
  const e = x.allDay ? midnight(x.end || x.start) || s + DAY : Date.parse(x.end || x.start);
  return [s, Math.max(e, s + (x.allDay ? DAY : 60e3))];
};
function findSame(ev, events) {
  const [s, e] = span(ev);
  if (!Number.isFinite(s)) return {};
  const mine = words(`${ev.title || ev.summary || ''} ${ev.place || ev.location || ''}`);
  let clash = null;
  for (const x of events || []) {
    const [xs, xe] = span(x);
    if (!Number.isFinite(xs) || !(xs < e && s < xe)) continue;
    const theirs = words(`${x.summary || x.title || ''} ${x.location || x.place || ''}`);
    const word = [...theirs].some((w) => mine.has(w));
    if (x.allDay && !ev.allDay) { if (word && xe - xs <= 1.1 * DAY) clash = clash || x; continue; }
    if (x.allDay && ev.allDay && Math.abs(xs - s) > DAY / 2 && Math.abs(xe - e) > DAY / 2) continue;
    const sameTimes = !ev.allDay && !x.allDay && Math.abs(xs - s) <= 5 * 60e3 && Math.abs(xe - e) <= 5 * 60e3;
    if (word || sameTimes) return { same: x };
    if (!ev.allDay && !x.allDay && Math.abs(xs - s) <= 5 * 60e3) clash = clash || x;
  }
  return clash ? { clash } : {};
}
const inAgenda = (ev, events) => Boolean(findSame(ev, events).same);
// « déjà dans l'agenda « Travail » : « RDV Emotif » (22 décembre à 08:30) »
const whereLabel = (x) => (x.calendar ? `l'agenda « ${x.calendar} »` : 'ton agenda');
const sameLabel = (x) => `déjà dans ${whereLabel(x)} : « ${x.summary || x.title || 'sans titre'} » (${whenLabel({ start: x.start, allDay: x.allDay })})`;

const whenLabel = (a) => (a.allDay ? new Date(midnight(a.start)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
  : new Date(a.start).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }));

// actions: parseActions(...) with sure (Claude is sure: added without a click, decision of the user, 14/12/2026).
// deps: { store: MailActions, calendar: pickCalendar(...) | null, events: [{start, end, summary}], freshEvents() -> the same, read now, write(cal, ev) -> {uid},
// addTask({text, due}) -> {ref: what tasks.removeTask takes}, now, subjectOf(mailId) }. Returns { added: labels of what was added, proposed }
// fromMe(mailId): a mail the user wrote himself (an appointment he tells someone): a card, never added by itself.
// remove(undo): deletes what Cortex added (a cancelled appointment). Lag of Google Agenda: see dedupe below
async function route(actions, { store, calendar, events: known = [], freshEvents = null, write, addTask, remove = null, fromMe = () => false, now = Date.now(), subjectOf = () => '' }) {
  const added = [];
  // the cancellations first: an appointment Cortex added is removed, one cancelled in the same mails is not added
  const cancelled = actions.filter((a) => a.type === 'cancel' && !store.known(a));
  for (const c of cancelled) {
    store.mark(c);
    for (const card of store.list().filter((x) => x.type === 'event' && cancels(c, x))) store.dismiss(card.id);
    for (const d of [...store.state.done]) {
      if (d.kind !== 'event' || d.undo?.kind !== 'event' || !d.ev || !cancels(c, d.ev)) continue;
      if (!remove) continue;
      try {
        await remove(d.undo);
        store.amend(d.id, `annulé : « ${d.ev.title} » (${whenLabel(d.ev)}) retiré de ton agenda`);
        added.push(`« ${d.ev.title} » annulé, retiré de ton agenda`);
      } catch (e) { console.error('mail actions, annulation:', e.message); }
    }
  }
  // the agenda read again once, before the first appointment (Gmail may have just added the ticket itself)
  let events = null;
  const agenda = async () => { if (!events) { events = [...(freshEvents ? await freshEvents().catch(() => known) : known)]; } return events; };
  let proposed = 0;
  const card = (a, why) => { if (store.propose(a, { mailId: a.source, subject: subjectOf(a.source), why })) proposed++; };
  for (const a0 of actions) {
    const { sure, ...a } = a0;
    if (store.known(a) || over(a, now)) continue;
    if (a.type === 'cancel') continue;
    if (a.type === 'event' && cancelled.some((c) => cancels(c, a))) { store.mark(a); continue; } // annulé entre-temps
    if ((a.type === 'event' || a.type === 'task') && fromMe(a.source)) { card(a, "c'est toi qui l'as écrit"); continue; }
    if (a.type === 'expense') {
      if (store.addExpense(a, { mailId: a.source })) store.record({ kind: 'expense', label: `${a.amount.toLocaleString('fr-FR')} € · ${a.merchant}`, undo: null });
      continue;
    }
    if (a.type === 'task') {
      if (!sure) { card(a, "Claude n'est pas sûr"); continue; }
      try {
        const t = await addTask({ text: a.text, due: a.due });
        store.mark(a);
        const label = `« ${a.text} » ajouté à tes tâches`;
        store.record({ kind: 'task', label, undo: t && t.ref ? { kind: 'task', ref: t.ref } : null });
        added.push(label);
      } catch (e) { card(a, `la tâche n'a pas pu être ajoutée : ${e.message}`); }
      continue;
    }
    if (a.type !== 'event') continue;
    const found = findSame(a, await agenda());
    if (found.same) { store.mark(a); store.record({ kind: 'event', label: sameLabel(found.same), undo: null }); continue; }
    if (found.clash) { card(a, `il y a déjà « ${found.clash.summary || found.clash.title || 'un rendez-vous'} » ${found.clash.allDay ? 'ce jour-là' : 'à cette heure'} dans ${whereLabel(found.clash)}`); continue; }
    if (!sure) { card(a, "Claude n'est pas sûr"); continue; }
    if (a.allDay) { card(a, "pas d'heure"); continue; }
    if (!calendar) { card(a, 'aucun agenda choisi'); continue; }
    try {
      const r = await write(calendar, { title: a.title, start: a.start, end: a.end, place: a.place, calendar: calendar.calendar, notes: `Ajouté par Cortex depuis le mail « ${subjectOf(a.source)} ».` });
      store.mark(a);
      events.push({ start: a.start, end: a.end, summary: a.title }); // a second mail of the burst about it: already there
      const label = `« ${a.title} » (${whenLabel(a)}) ajouté à ${calendar.label}`;
      store.record({ kind: 'event', label, ev: { title: a.title, start: a.start, end: a.end }, undo: r && (r.uid || r.ref) ? { kind: 'event', account: calendar.account, uid: r.uid || null, ...(r.ref ? { ref: r.ref } : {}) } : null });
      added.push(label);
    } catch (e) { card(a, `l'agenda n'a pas répondu : ${e.message}`); }
  }
  return { added, proposed };
}

// Google Agenda shows the bookings Gmail adds to it hours late (its iCal link lags): Cortex may have written the
// same appointment to another agenda meanwhile. Run after each reading of the agendas: a copy Cortex wrote is
// removed when the same appointment is now in another event (never an event Cortex did not write).
// events: [{uid, start, end, summary, location, calendar, allDay}]. Returns the labels of what was removed
async function dedupe({ store, events, remove }) {
  const out = [];
  for (const d of [...store.state.done]) {
    if (d.kind !== 'event' || d.undo?.kind !== 'event' || !d.undo.uid) continue;
    const mine = events.find((x) => x.uid === d.undo.uid);
    if (!mine || Date.parse(mine.end || mine.start) < Date.now()) continue;
    const other = events.find((x) => x.uid !== d.undo.uid && sameAppointment(mine, x));
    if (!other) continue;
    try {
      await remove(d.undo);
      const title = mine.summary || d.ev?.title || '';
      store.amend(d.id, `doublon retiré : « ${title} » était déjà dans ${other.calendar ? `l'agenda « ${other.calendar} »` : 'un autre agenda'}`);
      out.push(title);
    } catch (e) { console.error('mail actions, doublon:', e.message); }
  }
  return out;
}

// a card the user adds (with their changes: title, start, end, place). An appointment without an hour is put at
// 9 h for one hour; no calendar (none chosen, none given) refuses and keeps the card. Returns the history entry
// freshEvents(): every agenda read now: an appointment already in one of them is not created again (the card goes,
// the history says where it is)
async function acceptCard(id, { store, calendar, write, addTask, changes = {}, subjectOf = () => '', freshEvents = null }) {
  const card = store.list().find((c) => c.id === id);
  if (!card) throw new Error('Carte introuvable');
  const a = { ...card, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
  let done;
  if (a.type === 'event') {
    if (!calendar) throw new Error('Choisis un agenda que Cortex peut modifier.');
    let { start, end } = a;
    if (a.allDay && start === card.start) { const s = new Date(start + 'T09:00:00'); start = s.toISOString(); end = new Date(s.getTime() + 36e5).toISOString(); }
    const same = freshEvents ? findSame({ title: a.title, place: a.place, start, end }, await freshEvents()).same : null;
    if (same) { done = store.record({ kind: 'event', label: sameLabel(same), undo: null }); store.take(id); return { ...done, already: true }; }
    const r = await write(calendar, { title: a.title, start, end, place: a.place, calendar: calendar.calendar, notes: `Ajouté par Cortex depuis le mail « ${card.subject || subjectOf(card.source)} ».` });
    done = store.record({ kind: 'event', label: `« ${a.title} » (${whenLabel({ start, allDay: false })}) ajouté à ${calendar.label}`, ev: { title: a.title, start, end }, undo: r && (r.uid || r.ref) ? { kind: 'event', account: calendar.account, uid: r.uid || null, ...(r.ref ? { ref: r.ref } : {}) } : null });
  } else if (a.type === 'task') {
    const t = await addTask({ text: a.text, due: a.due || null });
    done = store.record({ kind: 'task', label: `« ${a.text} » ajouté à tes tâches`, undo: t && t.ref ? { kind: 'task', ref: t.ref } : null });
  } else throw new Error('Carte inconnue');
  store.take(id);
  return done;
}

// undoes what was added without a click (the « Annuler » of the notification): the event deleted from its agenda,
// the task removed; then forgotten (it is not proposed again: its key stays known)
async function undoDone(id, { store, eventDelete, removeTask }) {
  const d = store.findDone(id);
  if (!d) throw new Error('Déjà annulé');
  if (d.undo?.kind === 'event') await eventDelete(d.undo.account, d.undo.uid, d.undo.ref || null);
  else if (d.undo?.kind === 'task') await removeTask(d.undo.ref);
  store.forget(id);
  return { ok: true, label: d.label };
}

module.exports = { MailActions, route, dedupe, acceptCard, undoDone, inAgenda, findSame, sameLabel, sameAppointment, cancels, keyOf, fold, over };
