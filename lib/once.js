// A write asked twice is done once: the quick capture of the application sends its line to the server with an id drawn
// for it (`once`); when the answer is lost, the same line is sent again with the same id, and what was written the first
// time is answered (`again: true`), nothing written. Kept 48 hours in the local data (capture-once.json, never in the
// vault), so that a server restarted in between still knows. A write that failed is not kept: it may be tried again.
'use strict';
const fs = require('fs');
const path = require('path');

const ID = /^[0-9a-f]{32}$/;
const KEEP = 48 * 3600e3;
const MAX = 500;

class Once {
  constructor(dir) { this.file = dir ? path.join(dir, 'capture-once.json') : null; this.done = null; this.running = new Map(); }
  _load() {
    if (this.done) return;
    this.done = new Map();
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) if (v && Number.isFinite(v.at) && v.out) this.done.set(k, v);
    } catch { /* none yet */ }
  }
  _keep(key, out, now) {
    this.done.set(key, { at: now, out });
    const list = [...this.done].filter(([, v]) => now - v.at < KEEP).slice(-MAX);
    this.done = new Map(list);
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(Object.fromEntries(list)), { mode: 0o600 });
      fs.renameSync(this.file + '.tmp', this.file);
    } catch { /* kept in memory while Cortex runs */ }
  }
  /** what: the route; id: 32 hex digits (anything else: write() as it comes); write() -> the answer, an object. */
  async run(what, id, write, now = Date.now()) {
    if (typeof id !== 'string' || !ID.test(id)) return write();
    this._load();
    const key = what + ' ' + id;
    const was = this.done.get(key);
    if (was && now - was.at < KEEP) return { ...was.out, again: true };
    if (this.running.has(key)) return { ...(await this.running.get(key)), again: true }; // asked again before the first ended
    const p = (async () => { const out = await write(); this._keep(key, out, now); return out; })();
    this.running.set(key, p);
    try { return await p; } finally { this.running.delete(key); }
  }
}

module.exports = { Once, ID, KEEP };
