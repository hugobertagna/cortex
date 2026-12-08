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
// and in bytes, all the versions of one file together (the history is synced with the folder of notes: 30 versions of
// a document of 40 MB would be 1.2 GB): over it, the oldest go, the last KEEP_MIN always stay
const LIMITS = { BYTES_PER_FILE: 200 * 1024 * 1024, KEEP_MIN: 3 };
// the versions (newest first, each with its size) to drop so that the others hold in LIMITS.BYTES_PER_FILE; never one
// of the newest KEEP_MIN, nor a protected one (keep(v) true)
function overBytes(kept, keep = () => false) {
  let total = kept.reduce((n, v) => n + (v.size || 0), 0);
  const out = [];
  for (let i = kept.length - 1; i >= LIMITS.KEEP_MIN && total > LIMITS.BYTES_PER_FILE; i--) {
    if (keep(kept[i])) continue;
    out.push(kept[i]);
    total -= kept[i].size || 0;
  }
  return out;
}
const BINARY_EXT = ['docx', 'pdf', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'excalidraw']; // excalidraw: a drawing (JSON), kept whole like a file
// <time>.<ext>, <time>-<n>.<ext> (n: a counter, older names) or <time>-<12 hex of the sha1>.<ext> (Word / PDF versions)
const FILE_RE = new RegExp(String.raw`^(\d+)(?:-(\d{1,6}|[0-9a-f]{12}))?\.(md|` + BINARY_EXT.join('|') + ')$');
const TS_RE = /^\d+(-(\d{1,6}|[0-9a-f]{12}))?$/;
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
      const { n, hint, ...pub } = v; // n, hint: internal to the sort and the dedup
      if (v.ext === 'md') return pub;
      const hash = this._hashOf(id, v, meta);
      if (hash && !meta.hashes?.[v.ts]) { (meta.hashes = meta.hashes || {})[v.ts] = hash; dirty = true; }
      return { ...pub, hash };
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
      const hint = m[2] && m[2].length === 12 ? m[2] : null; // start of the sha1 of the bytes, in the name
      out.push({ ts, time: Number(m[1]), created: st.mtimeMs, size: st.size, reason: meta.reasons?.[ts] || 'edit', ext: m[3], n: hint || !m[2] ? 0 : Number(m[2]), hint });
    }
    // same time: the counter of the older names breaks the tie
    return out.sort((a, b) => b.created - a.created || b.time - a.time || b.n - a.n);
  }

  // does this id have versions of a Word / PDF file? (that is what "tracked" means)
  hasBinary(id) {
    try { return fs.readdirSync(this._folder(id)).some((f) => FILE_RE.test(f) && !f.endsWith('.md')); } catch { return false; }
  }

  get(id, ts) {
    if (!TS_RE.test(String(ts))) return null;
    try { return fs.readFileSync(path.join(this._folder(id), ts + '.md'), 'utf8'); } catch { return null; }
  }

  // path of a Word / PDF version (never a note's .md version: those come back as text, through get())
  getFilePath(id, ts) {
    if (!TS_RE.test(String(ts))) return null;
    const v = this._versions(id).find((x) => x.ts === String(ts) && x.ext !== 'md');
    return v ? path.join(this._folder(id), v.ts + '.' + v.ext) : null;
  }

  // the version holding these bytes (any version, not only the newest), or undefined
  _find(id, versions, hash, meta) {
    return versions.find((v) => v.ext !== 'md' && (!v.hint || hash.startsWith(v.hint)) && this._hashOf(id, v, meta) === hash);
  }

  // is this exact state (sha1 of the bytes) among the versions of `id`?
  has(id, hash) { return !!this._find(id, this._versions(id), hash, this._meta(id)); }

  /**
   * Keep the current state of a Word / PDF file (`file`) as a version. Returns true when a version was added,
   * false when there is nothing to keep: no file, too big, or these bytes are already a version (any of them, not
   * only the newest: several PCs, a restore). Throws when the file exists but cannot be read (online only while
   * OneDrive is offline...): that is not « unchanged », and a caller about to replace the file must stop.
   * typing: a burst of keystrokes replaces, in place, the newest version if it was itself made by typing less than
   * THROTTLE_MS ago, so autosaves do not fill the history. The replaced version is deleted only once the new one is
   * written.
   * bytes / mtimeMs: the file's content and mtime when the caller already has them (read once).
   * protect: hashes of versions the cap must not drop now (the state just replaced).
   * Names: <mtime in whole seconds>-<12 hex of the sha1>.<ext>. OneDrive keeps whole seconds, so two PCs keeping the
   * same state write the same name with the same bytes.
   */
  snapshotFile(id, file, { reason = 'edit', typing = false, bytes = null, mtimeMs = null, protect = [] } = {}) {
    const ext = path.extname(file).slice(1).toLowerCase();
    if (!BINARY_EXT.includes(ext)) return false;
    let buf = bytes;
    let mtime = mtimeMs;
    if (!buf) {
      let st;
      try { st = fs.statSync(file); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
      if (st.size > MAX_DOC_BYTES) return false; // too big to keep versions of
      buf = fs.readFileSync(file); // throws when unreadable
      mtime = st.mtimeMs;
    }
    if (buf.length > MAX_DOC_BYTES) return false;
    const versions = this._versions(id);
    const last = versions[0];
    const dir = this._folder(id);
    const meta = this._meta(id);
    meta.id = id;
    meta.reasons = meta.reasons || {};
    meta.typing = meta.typing || {};
    meta.hashes = meta.hashes || {};
    const hash = sha1(buf);
    if (this._find(id, versions, hash, meta)) return false; // already kept
    fs.mkdirSync(dir, { recursive: true });
    let replaced = null;
    if (typing && last && meta.typing[last.ts] && last.reason === 'edit' && Date.now() - last.created < THROTTLE_MS) replaced = last;
    const sec = Math.floor((mtime || Date.now()) / 1000) * 1000;
    let ts = `${sec}-${hash.slice(0, 12)}`;
    for (let i = 1; fs.existsSync(path.join(dir, ts + '.' + ext)); i++) ts = `${sec}-${i}`; // same name, other bytes: never overwrite
    const tmp = path.join(dir, ts + '.' + ext + '.tmp');
    try { fs.writeFileSync(tmp, buf); fs.renameSync(tmp, path.join(dir, ts + '.' + ext)); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* never written */ } throw e; }
    // the newest version is the one written last: same millisecond as the previous one (fast PC) or a
    // previous one dated ahead -> this one is dated just after it, so the order never depends on chance
    if (last) {
      const full = path.join(dir, ts + '.' + ext);
      // a Date would drop the fraction of a millisecond (an mtime just under a round ms gives that same ms
      // back): whole ms above it, in seconds, and checked again since the disk rounds what it stores
      try {
        for (let ms = 1; ms <= 1000 && fs.statSync(full).mtimeMs <= last.created; ms *= 10) {
          const t = (Math.ceil(last.created) + ms) / 1000;
          fs.utimesSync(full, t, t);
        }
      } catch { /* order falls back to the name */ }
    }
    const forget = (v) => {
      try { fs.unlinkSync(path.join(dir, v.ts + '.' + v.ext)); } catch { /* gone */ }
      delete meta.reasons[v.ts];
      delete meta.typing[v.ts];
      delete meta.hashes[v.ts];
    };
    if (replaced) forget(replaced); // only now: the new version is written
    if (reason !== 'edit') meta.reasons[ts] = reason;
    if (typing) meta.typing[ts] = true;
    meta.hashes[ts] = hash;
    // the cap: the oldest go, except a protected one (then the next oldest goes instead)
    const all = [{ ts, ext }, ...versions.filter((v) => v !== replaced)];
    let drop = all.slice(KEEP_BINARY);
    const saved = protect.length ? drop.filter((v) => protect.includes(this._hashOf(id, v, meta))) : [];
    if (saved.length) drop = [...drop.filter((v) => !saved.includes(v)), ...all.slice(1, KEEP_BINARY).reverse().slice(0, saved.length)];
    all[0].size = buf.length;
    const kept = all.filter((v) => !drop.includes(v));
    drop.push(...overBytes(kept, (v) => v === all[0] || protect.includes(this._hashOf(id, v, meta))));
    for (const old of drop) forget(old);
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
    // prune the oldest versions: KEEP at most, and LIMITS.BYTES_PER_FILE of them together
    const all = [{ ts, size: Buffer.byteLength(content) }, ...versions];
    const kept = all.slice(0, KEEP);
    for (const old of [...all.slice(KEEP), ...overBytes(kept, (v) => v === all[0])]) {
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


module.exports = { History, THROTTLE_MS, LIMITS };
