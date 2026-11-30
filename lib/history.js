// Version history of notes: before a note is overwritten, its previous content is kept in
// <vault>/_brain/history/<key>/<mtime>.md (never inside mounted sources, never indexed).
// Typing autosaves every second, so a new version is kept at most every THROTTLE_MS, except
// for writes that must always be undoable (restore, link rewrites, AI edits, outside edits).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const THROTTLE_MS = 10 * 60 * 1000;
const KEEP = 100; // versions kept per note
const FILE_RE = /^(\d+)(?:-(\d+))?\.md$/;

class History {
  constructor(vaultRoot) {
    this.dir = path.join(vaultRoot, '_brain', 'history');
  }

  _key(id) { return crypto.createHash('sha1').update(String(id).toLowerCase()).digest('hex').slice(0, 20); }
  _folder(id) { return path.join(this.dir, this._key(id)); }

  // newest first: [{ ts, created, size, reason }]
  list(id) {
    const dir = this._folder(id);
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { /* none */ }
    let files;
    try { files = fs.readdirSync(dir).filter((f) => FILE_RE.test(f)); } catch { return []; }
    return files.map((f) => {
      const st = fs.statSync(path.join(dir, f));
      const ts = f.replace(/\.md$/, '');
      return { ts, time: Number(f.match(FILE_RE)[1]), created: st.mtimeMs, size: st.size, reason: meta.reasons?.[ts] || 'edit' };
    }).sort((a, b) => b.created - a.created || b.time - a.time);
  }

  get(id, ts) {
    if (!/^\d+(-\d+)?$/.test(String(ts))) return null;
    try { return fs.readFileSync(path.join(this._folder(id), ts + '.md'), 'utf8'); } catch { return null; }
  }

  /**
   * Keep `content` (the version about to be replaced, last modified at `mtime`).
   * force: keep it even if a version was kept less than THROTTLE_MS ago.
   */
  snapshot(id, content, mtime, { force = false, reason = 'edit' } = {}) {
    if (typeof content !== 'string') return false;
    const versions = this.list(id);
    const last = versions[0];
    if (last && this.get(id, last.ts) === content) return false; // nothing new
    if (!force && last && Date.now() - last.created < THROTTLE_MS) return false;
    const dir = this._folder(id);
    fs.mkdirSync(dir, { recursive: true });
    let ts = String(Math.round(mtime || Date.now()));
    for (let i = 1; fs.existsSync(path.join(dir, ts + '.md')); i++) ts = `${Math.round(mtime || Date.now())}-${i}`;
    fs.writeFileSync(path.join(dir, ts + '.md'), content, 'utf8');
    const meta = this._meta(id);
    meta.id = id;
    meta.reasons = meta.reasons || {};
    if (reason !== 'edit') meta.reasons[ts] = reason;
    // prune the oldest versions
    for (const old of [{ ts }, ...versions].slice(KEEP)) {
      try { fs.unlinkSync(path.join(dir, old.ts + '.md')); } catch { /* gone */ }
      delete meta.reasons[old.ts];
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    return true;
  }

  _meta(id) {
    try { return JSON.parse(fs.readFileSync(path.join(this._folder(id), 'meta.json'), 'utf8')); } catch { return {}; }
  }

  // a renamed note keeps its history
  rename(from, to) {
    const a = this._folder(from);
    const b = this._folder(to);
    if (a === b || !fs.existsSync(a) || fs.existsSync(b)) return;
    try {
      fs.renameSync(a, b);
      const meta = this._meta(to);
      meta.id = to;
      fs.writeFileSync(path.join(b, 'meta.json'), JSON.stringify(meta));
    } catch { /* keep the old folder */ }
  }
}

module.exports = { History, THROTTLE_MS };
