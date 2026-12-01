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
const KEEP_BINARY = 30; // versions kept per Word / PDF file (they are much bigger)
const BINARY_EXT = ['docx', 'pdf', 'xlsx', 'pptx', 'odt', 'ods', 'odp'];
const FILE_RE = new RegExp(String.raw`^(\d+)(?:-(\d+))?\.(md|` + BINARY_EXT.join('|') + ')$');
const { MAX_DOC_BYTES } = require('./docs');
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

class History {
  constructor(vaultRoot) {
    this.dir = path.join(vaultRoot, '_brain', 'history');
  }

  _key(id) { return crypto.createHash('sha1').update(String(id).toLowerCase()).digest('hex').slice(0, 20); }
  _folder(id) { return path.join(this.dir, this._key(id)); }

  // newest first: [{ ts, time, created, size, reason, ext, hash }] (hash: sha1 of the bytes, binary versions only)
  list(id) {
    const meta = this._meta(id);
    const versions = this._versions(id);
    let dirty = false;
    const out = versions.map((v) => {
      if (v.ext === 'md') return v;
      const hash = this._hashOf(id, v, meta);
      if (hash && !meta.hashes?.[v.ts]) { (meta.hashes = meta.hashes || {})[v.ts] = hash; dirty = true; }
      return { ...v, hash };
    });
    if (dirty) { try { fs.writeFileSync(path.join(this._folder(id), 'meta.json'), JSON.stringify({ id, ...meta })); } catch { /* read-only: recomputed next time */ } }
    return out;
  }

  // sha1 of a binary version: stored in meta.json when the version is written, read from the file only if missing
  _hashOf(id, v, meta) {
    if (meta.hashes?.[v.ts]) return meta.hashes[v.ts];
    try { return sha1(fs.readFileSync(path.join(this._folder(id), v.ts + '.' + v.ext))); } catch { return undefined; }
  }

  _versions(id) {
    const dir = this._folder(id);
    const meta = this._meta(id);
    let files;
    try { files = fs.readdirSync(dir).filter((f) => FILE_RE.test(f)); } catch { return []; }
    const out = [];
    for (const f of files) {
      let st;
      try { st = fs.statSync(path.join(dir, f)); } catch { continue; }
      const m = f.match(FILE_RE);
      const ts = f.slice(0, f.lastIndexOf('.'));
      out.push({ ts, time: Number(m[1]), created: st.mtimeMs, size: st.size, reason: meta.reasons?.[ts] || 'edit', ext: m[3] });
    }
    return out.sort((a, b) => b.created - a.created || b.time - a.time);
  }

  // does this id have versions of a Word / PDF file? (that is what "tracked" means)
  hasBinary(id) {
    try { return fs.readdirSync(this._folder(id)).some((f) => FILE_RE.test(f) && !f.endsWith('.md')); } catch { return false; }
  }

  get(id, ts) {
    if (!/^\d+(-\d+)?$/.test(String(ts))) return null;
    try { return fs.readFileSync(path.join(this._folder(id), ts + '.md'), 'utf8'); } catch { return null; }
  }

  // path of a Word / PDF version (never a note's .md version: those come back as text, through get())
  getFilePath(id, ts) {
    if (!/^\d+(-\d+)?$/.test(String(ts))) return null;
    const v = this._versions(id).find((x) => x.ts === String(ts) && x.ext !== 'md');
    return v ? path.join(this._folder(id), v.ts + '.' + v.ext) : null;
  }

  /**
   * Keep the current state of a Word / PDF file (`file`) as a version. Nothing if the bytes are those of the
   * newest version. typing: a burst of keystrokes replaces, in place, the newest version if it was itself made
   * by typing less than THROTTLE_MS ago, so autosaves do not fill the history.
   */
  snapshotFile(id, file, { reason = 'edit', typing = false } = {}) {
    const ext = path.extname(file).slice(1).toLowerCase();
    if (!BINARY_EXT.includes(ext)) return false;
    let buf, st;
    try {
      st = fs.statSync(file);
      if (st.size > MAX_DOC_BYTES) return false; // too big to keep versions of
      buf = fs.readFileSync(file);
    } catch { return false; }
    const versions = this._versions(id);
    const last = versions[0];
    const dir = this._folder(id);
    const meta = this._meta(id);
    meta.id = id;
    meta.reasons = meta.reasons || {};
    meta.typing = meta.typing || {};
    meta.hashes = meta.hashes || {};
    const hash = sha1(buf);
    if (last && last.ext === ext && this._hashOf(id, last, meta) === hash) return false;
    fs.mkdirSync(dir, { recursive: true });
    let replaced = null;
    if (typing && last && meta.typing[last.ts] && last.reason === 'edit' && Date.now() - last.created < THROTTLE_MS) replaced = last;
    if (replaced) {
      try { fs.unlinkSync(path.join(dir, replaced.ts + '.' + replaced.ext)); } catch { /* gone */ }
      delete meta.reasons[replaced.ts];
      delete meta.typing[replaced.ts];
      delete meta.hashes[replaced.ts];
    }
    const base = String(Math.round(st.mtimeMs || Date.now()));
    let ts = base;
    for (let i = 1; fs.existsSync(path.join(dir, ts + '.' + ext)); i++) ts = `${base}-${i}`;
    fs.writeFileSync(path.join(dir, ts + '.' + ext), buf);
    if (reason !== 'edit') meta.reasons[ts] = reason;
    if (typing) meta.typing[ts] = true;
    meta.hashes[ts] = hash;
    for (const old of [{ ts, ext }, ...versions.filter((v) => v !== replaced)].slice(KEEP_BINARY)) {
      try { fs.unlinkSync(path.join(dir, old.ts + '.' + old.ext)); } catch { /* gone */ }
      delete meta.reasons[old.ts];
      delete meta.typing[old.ts];
      delete meta.hashes[old.ts];
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    return true;
  }

  // forget the versions that are not in `keep` (a list of ts): a write that failed leaves nothing behind
  dropExcept(id, keep) {
    const dir = this._folder(id);
    const meta = this._meta(id);
    for (const v of this._versions(id)) {
      if (keep.includes(v.ts)) continue;
      try { fs.unlinkSync(path.join(dir, v.ts + '.' + v.ext)); } catch { /* gone */ }
      if (meta.reasons) delete meta.reasons[v.ts];
      if (meta.typing) delete meta.typing[v.ts];
      if (meta.hashes) delete meta.hashes[v.ts];
    }
    try { fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta)); } catch { /* no folder: nothing was kept */ }
  }

  /**
   * Keep `content` (the version about to be replaced, last modified at `mtime`).
   * force: keep it even if a version was kept less than THROTTLE_MS ago.
   */
  snapshot(id, content, mtime, { force = false, reason = 'edit' } = {}) {
    if (typeof content !== 'string') return false;
    const versions = this._versions(id).filter((v) => v.ext === 'md');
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
