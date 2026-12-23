// The reminders of a PC whose window shows the Cortex of a server: the server has the calendars and says what is due
// (GET /api/reminders?app=1&tz=…, lib/routes/reminders.js), the application shows it in the notifications of Windows.
// The page cannot: it has no bridge to the application, no permission to notify, and may be closed. Decided here
// without Electron (test/test_reminders_app.js); electron/main.js gives the request, the clock and the notifications.
//   - asked every minute (a time just set, an appointment just added), and once more just before showing one: nothing is shown on an old answer. No server, or
//     a session that ended: nothing shown, tried again each minute; a reminder still in time then shows;
//   - once per PC: claim() is the list kept by this PC's own Cortex (reminders-shown.json, lib/reminders.js Shown);
//   - a session that ended is said once, until the user signs in again; no network: said by the menu of the icon only.
'use strict';
const { ID } = require('./reminders');

const EVERY = 60e3; // the server is asked again after this, whether it answered or not
const GRACE = 10 * 60e3; // a session refused for less than this is not said (the server restarts)
const MAX = 200; // reminders of one answer
const API = '/api/reminders';

const text = (s, n) => String(typeof s === 'string' ? s : '').replace(/[^\S\n]+/g, ' ').trim().slice(0, n);
// what a click opens: only the three targets of lib/reminders.js
function targetOf(t) {
  if (t && typeof t.note === 'string' && t.note && t.note.length < 500) return { note: t.note };
  if (t && /^\d{4}-\d{2}-\d{2}$/.test(t.weekly)) return { weekly: t.weekly };
  return { home: true };
}
// one reminder of the server's answer, or null: every field checked
function reminderOf(r) {
  if (!r || typeof r.id !== 'string' || !ID.test(r.id)) return null;
  const at = Date.parse(r.at); const until = Date.parse(r.until); const title = text(r.title, 160);
  if (!Number.isFinite(at) || !Number.isFinite(until) || !title) return null;
  return { id: r.id, at, until, title, body: text(r.body, 500), target: targetOf(r.target) };
}

/**
 * ask(path, body?) -> { status, json } (throws: no answer); claim(id) -> true the first time on this PC (throws: this
 * PC's Cortex does not answer); show(reminder); tell({ title, body }): the session ended; memory: { get(), set(patch) }
 * kept from one start to the next: { on, told }; origin(): the server's address, null when the window is not for a server.
 */
class RemindersApp {
  constructor({ ask, claim, show, tell, memory, origin, now = Date.now, tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone, log = () => {} }) {
    Object.assign(this, { ask, claim, show, tell, memory, origin, now, tz, log });
    this.done = new Set(); // shown, or shown by another page of this PC
    this.running = null;
    this._reset(null);
  }
  _reset(from) {
    this.from = from; this.list = []; this.on = null; this.tried = 0; this.refused = 0;
    this.status = 'unknown'; // 'ok' | 'signin' | 'offline' | 'old' (a server that does not know ?app=1)
  }
  _path(p) { return `${p}?app=1&tz=${encodeURIComponent(this.tz())}`; }
  _due() { const t = this.now(); return this.list.filter((r) => r.at <= t && t <= r.until && !this.done.has(r.id)); }

  // one request at a time; the answer says the state
  refresh() {
    if (!this.running) this.running = this._refresh().finally(() => { this.running = null; });
    return this.running;
  }
  async _refresh() {
    const from = this.origin();
    if (from !== this.from) this._reset(from);
    if (!from) return;
    this.tried = this.now();
    let r;
    try { r = await this.ask(this._path(API)); } catch (e) { this.log('reminders', e.message); r = null; }
    if (from !== this.origin()) return; // another folder of notes meanwhile
    this._take(r);
  }
  _take(r) {
    const was = this.status;
    if (r && r.status === 200 && r.json && r.json.app && r.json.settings && Array.isArray(r.json.reminders)) {
      this.status = 'ok'; this.refused = 0;
      this.on = r.json.settings.on !== false;
      this.list = r.json.reminders.slice(0, MAX).map(reminderOf).filter(Boolean);
      const kept = this.memory.get() || {};
      if (kept.on !== this.on || kept.told) this.memory.set({ on: this.on, told: false });
      return;
    }
    if (r && r.status === 200 && r.json && r.json.remote) this.status = 'old';
    else this.status = r && r.status === 401 ? 'signin' : 'offline';
    if (this.status !== 'signin') this.refused = 0;
    else {
      if (was !== 'signin' || !this.refused) this.refused = this.now();
      const kept = this.memory.get() || {};
      // only to someone whose reminders were on; once, until the next sign-in
      if (kept.on === true && !kept.told && this.now() - this.refused >= GRACE) {
        this.memory.set({ told: true });
        this.tell({ title: 'Rappels en pause', body: 'Ta connexion à Cortex a pris fin : reconnecte-toi pour retrouver tes rappels sur ce PC.' });
      }
    }
  }

  // called every 30 seconds
  async tick() {
    const from = this.origin();
    if (!from) { if (this.from) this._reset(null); return; }
    if (this.ticking) return;
    this.ticking = true;
    try {
      const age = this.now() - this.tried;
      if (from === this.from && age >= 0 && age < EVERY && !(this.status === 'ok' && this._due().length)) return;
      await this.refresh();
      if (this.status !== 'ok') return;
      for (const r of this._due()) {
        this.done.add(r.id); // before asking: never twice here
        let first = true;
        try { first = await this.claim(r.id); } catch (e) { this.log('reminders shown', e.message); } // shown rather than missed
        if (first) this.show(r);
      }
      if (this.done.size > 2000) this.done = new Set([...this.done].slice(-500));
    } finally { this.ticking = false; }
  }

  // « Rappels activés » of the menu of the icon; throws when the server did not take it
  async setOn(on) {
    const r = await this.ask(this._path(API + '/settings'), { on: Boolean(on) });
    if (r.status !== 200 || !r.json || !r.json.settings) {
      if (r.status === 401) this._take(r);
      throw new Error((r.json && r.json.error) || 'Le serveur ne répond pas.');
    }
    this._take({ status: 200, json: { ...r.json, app: true } });
  }

  // the line of the menu of the icon: { on } the box, { note, open } why there are none (open: a click shows Cortex)
  menu() {
    if (this.status === 'ok') return { on: this.on };
    if (this.status === 'signin') return { note: 'Rappels en pause : reconnecte-toi à Cortex…', open: true };
    if (this.status === 'offline') return { note: 'Rappels en pause : le serveur ne répond pas', open: false };
    if (this.status === 'old') return { note: 'Pas de rappels : le Cortex du serveur doit être mis à jour', open: false };
    return null;
  }
}

module.exports = { RemindersApp, reminderOf, targetOf, EVERY, GRACE };
