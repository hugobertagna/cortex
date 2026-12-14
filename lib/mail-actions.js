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

module.exports = { MailActions, keyOf, fold, over };
