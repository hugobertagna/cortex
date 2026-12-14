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
    return keep;
  }

  take(id) {
    const card = this.state.pending.find((c) => c.id === id);
    if (!card) throw new Error('Carte introuvable');
    this.state.pending = this.state.pending.filter((c) => c.id !== id);
    this._save();
    return card;
  }

  dismiss(id) { this.take(id); }

  addExpense(e, { mailId = null } = {}) {
    const key = keyOf(e);
    if (this._seen(key)) return null;
    this._remember(key);
    const out = { id: newId(), amount: e.amount, merchant: e.merchant, date: e.date, category: e.category || null, mailId };
    this.state.expenses.push(out);
    this._save();
    return out;
  }

  expenses() { return [...this.state.expenses].sort((a, b) => b.date.localeCompare(a.date)); }
  removeExpense(id) { this.state.expenses = this.state.expenses.filter((e) => e.id !== id); this._save(); }

  // marks a thing found as handled (added by itself): it is never proposed afterwards
  mark(action) { const key = keyOf(action); if (!this._seen(key)) { this._remember(key); this._save(); } }

  record({ kind, label, undo = null }) {
    const d = { id: newId(), kind, label, undo, at: this.now() };
    this.state.done.push(d);
    this.state.done = this.state.done.slice(-MAX_HISTORY);
    this._save();
    return d;
  }

  history() { return [...this.state.done].reverse(); }
  findDone(id) { return this.state.done.find((d) => d.id === id) || null; }
  forget(id) { this.state.done = this.state.done.filter((d) => d.id !== id); this._save(); }
}

// an appointment the agenda has already (Gmail adds tickets and bookings itself, a forward of the same one):
// a time that overlaps, and a word of 4 letters or more in common in the titles
const words = (s) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
function inAgenda(ev, events) {
  // an all-day one covers its local day
  const s = ev.allDay ? Date.parse(ev.start + 'T00:00:00') : Date.parse(ev.start);
  const e = ev.allDay ? s + DAY : Date.parse(ev.end || ev.start);
  const mine = words(ev.title);
  return events.some((x) => {
    const xs = Date.parse(x.start); const xe = Date.parse(x.end || x.start);
    return xs < e && s < xe && [...words(x.summary || x.title)].some((w) => mine.has(w));
  });
}

const whenLabel = (a) => (a.allDay ? new Date(a.start + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
  : new Date(a.start).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }));

// actions: parseActions(...) with sure (Claude is sure: added without a click, decision of the user, 14/12/2026).
// deps: { store: MailActions, calendar: pickCalendar(...) | null, events: [{start, end, summary}], freshEvents() -> the same, read now, write(cal, ev) -> {uid},
// addTask({text, due}) -> {ref: what tasks.removeTask takes}, now, subjectOf(mailId) }. Returns { added: labels of what was added, proposed }
async function route(actions, { store, calendar, events: known = [], freshEvents = null, write, addTask, now = Date.now(), subjectOf = () => '' }) {
  const added = [];
  // the agenda read again once, before the first appointment (Gmail may have just added the ticket itself)
  let events = null;
  const agenda = async () => { if (!events) { events = [...(freshEvents ? await freshEvents().catch(() => known) : known)]; } return events; };
  let proposed = 0;
  const card = (a, why) => { if (store.propose(a, { mailId: a.source, subject: subjectOf(a.source), why })) proposed++; };
  for (const a0 of actions) {
    const { sure, ...a } = a0;
    if (store.known(a) || over(a, now)) continue;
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
    if (inAgenda(a, await agenda())) { store.mark(a); store.record({ kind: 'event', label: `déjà dans ton agenda : « ${a.title} » (${whenLabel(a)})`, undo: null }); continue; }
    if (!sure) { card(a, "Claude n'est pas sûr"); continue; }
    if (a.allDay) { card(a, "pas d'heure"); continue; }
    if (!calendar) { card(a, 'aucun agenda choisi'); continue; }
    try {
      const r = await write(calendar, { title: a.title, start: a.start, end: a.end, place: a.place, calendar: calendar.calendar, notes: `Ajouté par Cortex depuis le mail « ${subjectOf(a.source)} ».` });
      store.mark(a);
      events.push({ start: a.start, end: a.end, summary: a.title }); // a second mail of the burst about it: already there
      const label = `« ${a.title} » (${whenLabel(a)}) ajouté à ${calendar.label}`;
      store.record({ kind: 'event', label, undo: r && (r.uid || r.ref) ? { kind: 'event', account: calendar.account, uid: r.uid || null, ...(r.ref ? { ref: r.ref } : {}) } : null });
      added.push(label);
    } catch (e) { card(a, `l'agenda n'a pas répondu : ${e.message}`); }
  }
  return { added, proposed };
}

// a card the user adds (with their changes: title, start, end, place). An appointment without an hour is put at
// 9 h for one hour; no calendar (none chosen, none given) refuses and keeps the card. Returns the history entry
async function acceptCard(id, { store, calendar, write, addTask, changes = {}, subjectOf = () => '' }) {
  const card = store.list().find((c) => c.id === id);
  if (!card) throw new Error('Carte introuvable');
  const a = { ...card, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
  let done;
  if (a.type === 'event') {
    if (!calendar) throw new Error('Choisis un agenda que Cortex peut modifier.');
    let { start, end } = a;
    if (a.allDay && start === card.start) { const s = new Date(start + 'T09:00:00'); start = s.toISOString(); end = new Date(s.getTime() + 36e5).toISOString(); }
    const r = await write(calendar, { title: a.title, start, end, place: a.place, calendar: calendar.calendar, notes: `Ajouté par Cortex depuis le mail « ${card.subject || subjectOf(card.source)} ».` });
    done = store.record({ kind: 'event', label: `« ${a.title} » (${whenLabel({ start, allDay: false })}) ajouté à ${calendar.label}`, undo: r && (r.uid || r.ref) ? { kind: 'event', account: calendar.account, uid: r.uid || null, ...(r.ref ? { ref: r.ref } : {}) } : null });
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

module.exports = { MailActions, route, acceptCard, undoDone, inAgenda, keyOf, fold, over };
