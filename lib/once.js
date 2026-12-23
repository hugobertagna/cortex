// A write asked twice is done once: the quick capture of the application sends its line to the server with an id drawn
// for it (`once`); when the answer is lost, the same line is sent again with the same id, and what was written the first
// time is answered (`again: true`), nothing written. Kept 48 hours in the local data (capture-once.json, never in the
// vault), so that a server restarted in between still knows. A write that failed is not kept: it may be tried again.
// send() is for what cannot be taken back (a mail): noted before it leaves, so that a Cortex stopped in between, or a
// connection lost while it was leaving (error `unsure`), never sends it a second time by itself. Kept 30 days.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile, HELD } = require('./replace-file');

const ID = /^[0-9a-f]{32}$/;
const KEEP = 48 * 3600e3;
const KEEP_SENT = 30 * 24 * 3600e3;
const MAX = 500;
const unsure = () => Object.assign(new Error('Ce mail est peut-être déjà parti : regarde dans tes mails envoyés avant de le renvoyer.'), { status: 409, unsure: true });

// why the number of a mail could not be noted, for the user (no errno code: public/errors.js would replace the sentence)
const cannot = (e) => (e.code === 'ENOSPC' || e.code === 'EDQUOT' ? 'le disque est plein, Cortex ne peut plus rien noter. Libère de la place, puis réessaie.'
  : HELD.test(e.code) ? 'le système empêche Cortex d\'écrire dans ses données (Windows, un antivirus ou des droits manquants). Réessaie dans un instant.'
    : 'Cortex n\'arrive pas à écrire dans ses données. Réessaie dans un instant.');

class Once {
  constructor(dir) { this.file = dir ? path.join(dir, 'capture-once.json') : null; this.done = null; this.running = new Map(); }
  _load() {
    if (this.done && !this.blind) return;
    const mine = this.done || new Map();
    this.done = new Map(mine);
    this.blind = null;
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) if (v && Number.isFinite(v.at) && (v.out || v.begun) && !mine.has(k)) this.done.set(k, v);
    } catch (e) { if (e.code && e.code !== 'ENOENT') this.blind = e; } // there but not readable now: never taken for empty, nor written over
  }
  _write(now) {
    const list = [...this.done].filter(([, v]) => now - v.at < (v.sending ? KEEP_SENT : KEEP));
    // the quick captures make room first: a mail forgotten too early could leave twice
    const extra = list.filter(([, v]) => !v.sending).slice(0, Math.max(0, list.length - MAX)).map(([k]) => k);
    this.done = new Map(list.filter(([k]) => !extra.includes(k)));
    if (!this.file) return;
    if (this.blind) throw this.blind;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(Object.fromEntries(this.done)), { mode: 0o600 });
    replaceFile(this.file + '.tmp', this.file);
  }
  _keep(key, v, now) {
    if (v) this.done.set(key, { at: now, ...v }); else this.done.delete(key);
    try { this._write(now); } catch { /* kept in memory while Cortex runs */ }
  }
  /** what: the route; id: 32 hex digits (anything else: write() as it comes); write() -> the answer, an object. */
  async run(what, id, write, now = Date.now()) {
    if (typeof id !== 'string' || !ID.test(id)) return write();
    this._load();
    const key = what + ' ' + id;
    const was = this.done.get(key);
    if (was && now - was.at < KEEP) return { ...was.out, again: true };
    if (this.running.has(key)) return { ...(await this.running.get(key)), again: true }; // asked again before the first ended
    const p = (async () => { const out = await write(); this._keep(key, { out }, now); return out; })();
    this.running.set(key, p);
    try { return await p; } finally { this.running.delete(key); }
  }
  /** The same for a mail. The caller lets one through at a time. An error of write() with `unsure`: it may have left. */
  async send(what, id, write, now = Date.now()) {
    this._load();
    const key = what + ' ' + id;
    const was = this.done.get(key);
    if (was?.out) return { ...was.out, again: true };
    if (was) throw unsure();
    this.done.set(key, { at: now, begun: true, sending: true });
    try { this._write(now); } catch (e) {
      this.done.delete(key);
      console.error('once:', e.code || e.message);
      throw new Error(`Rien n'est parti : ${cannot(e)}`);
    }
    let out;
    try { out = await write(); } catch (e) {
      if (e.unsure) throw e.left ? Object.assign(e, { status: 409 }) : unsure(); // left: gone to some, the error says who missed it
      this._keep(key, null, now);
      throw e;
    }
    this._keep(key, { out, sending: true }, now);
    return out;
  }
}

module.exports = { Once, ID, KEEP };
