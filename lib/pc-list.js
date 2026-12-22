// A list shared by the PCs of a folder of notes (the facts proposed for the profile), kept without two PCs ever writing
// the same file: one file per PC in <dir>/<pc>.json, all of them put together when the list is read. OneDrive and the
// server's sync (rclone bisync) then have no conflict copy to make, and an answer given on one PC counts on the others.
// Each file: { v: 1, entries: { <id>: { at, item } } } ; without item: answered (taken out of the list). For one id
// the latest entry of all the files wins. legacy: the single file of an older Cortex, only read from now on.
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP_ANSWERED = 1000; // answers kept per PC, the oldest go (an item answered so long ago is in no file any more)
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

class PcList {
  constructor({ dir, machineId, legacy = null }) {
    this.dir = dir;
    this.file = path.join(dir, String(machineId).replace(/[^\w-]/g, '') + '.json');
    this.legacy = legacy;
    this.mine = this._entries(readJson(this.file));
    this.seen = new Map(); // id -> the item as last read (JSON): what write() compares with
  }

  _entries(j) {
    const out = Object.create(null);
    if (j && typeof j === 'object' && j.entries && typeof j.entries === 'object') for (const [id, e] of Object.entries(j.entries)) if (e && typeof e === 'object') out[id] = e;
    return out;
  }

  // id -> its latest entry, every PC's file and the older one together
  _all() {
    const out = new Map();
    const put = (id, e) => { const cur = out.get(id); if (!cur || (Number(e.at) || 0) > (Number(cur.at) || 0)) out.set(id, e); };
    const old = this.legacy && readJson(this.legacy);
    if (Array.isArray(old)) for (const item of old) if (item && item.id) put(item.id, { at: Number(item.at) || 0, item });
    let files = [];
    try { files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')); } catch { /* none yet */ }
    for (const f of files) {
      const full = path.join(this.dir, f);
      if (full === this.file) continue;
      for (const [id, e] of Object.entries(this._entries(readJson(full)))) put(id, e);
    }
    for (const [id, e] of Object.entries(this.mine)) put(id, e);
    return out;
  }

  // the list, the oldest item first
  read() {
    const items = [...this._all()].filter(([, e]) => e.item).map(([, e]) => e.item)
      .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    this.seen = new Map(items.map((x) => [x.id, JSON.stringify(x)]));
    return items;
  }

  // the list as this PC leaves it: only what it changed since its last read() is written, in its own file. An item
  // another PC added meanwhile is not in `list`: it was never read here, so it stays
  write(list) {
    const all = this._all();
    const now = new Map(list.map((x) => [x.id, JSON.stringify(x)]));
    const at = (id) => Math.max(Date.now(), (Number(all.get(id)?.at) || 0) + 1); // after what it replaces, whatever the clocks say
    const before = { ...this.mine };
    const { seen } = this;
    let changed = false;
    for (const item of list) if (this.seen.get(item.id) !== now.get(item.id)) { this.mine[item.id] = { at: at(item.id), item }; changed = true; }
    for (const id of this.seen.keys()) if (!now.has(id)) { this.mine[id] = { at: at(id) }; changed = true; }
    this.seen = now;
    if (!changed) return;
    const answered = Object.keys(this.mine).filter((id) => own(this.mine, id) && !this.mine[id].item).sort((a, b) => this.mine[b].at - this.mine[a].at);
    for (const id of answered.slice(KEEP_ANSWERED)) delete this.mine[id];
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ v: 1, entries: this.mine }));
    } catch (e) { // not written: nothing was answered nor added
      this.mine = Object.assign(Object.create(null), before);
      this.seen = seen;
      throw e;
    }
  }
}

module.exports = { PcList };
