// The relays of the PCs, server side. A school lets no outside application in: only a PC can read its OneDrive
// (synchronised by Windows) and its mail (classic Outlook). The Windows application sends both here, over the
// connection it already has (lib/relay-client.js, electron/main.js) :
//   - a copy of the OneDrive of an organisation, one way (PC -> server), in <root>/OneDrive - <ORG> ;
//   - the mails of its Outlook as JSON lines (read by lib/pcmail.js), and what Cortex wrote goes back to ONE PC.
// A PC holds a relay token, made when its user clicks « Activer » : it opens /api/relay/* and nothing else
// (server.js), only its sha256 is kept. Several PCs can relay : the most recent file wins, and a file is deleted
// only by the PC that had listed it before.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { winNameProblem } = require('./names');

const MAX_FILES = 200000;
const CHUNK = 8 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const DAY = 24 * 3600e3;
const ID = /^[A-Za-z0-9_-]{4,64}$/;

const sha = (s, algo = 'sha256') => crypto.createHash(algo).update(String(s)).digest('hex');
function fail(status, message, extra) { return Object.assign(new Error(message), { status }, extra || {}); }
const text = (s, max) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const num = (n) => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.floor(Number(n)) : null);

/** Where the copies go: the tests' folder, else the home of the owner's server; null = no relay here. */
function relayRoot() {
  if (process.env.CORTEX_RELAY_ROOT) return process.env.CORTEX_RELAY_ROOT;
  return process.env.CORTEX_SERVER === '1' && process.env.CORTEX_OWNER === '1' ? os.homedir() : null;
}

class Relay {
  constructor({ root, dir, inbox = null, outbox = null, now = Date.now }) {
    this.root = root;
    this.dir = dir;
    this.inbox = inbox;
    this.outbox = outbox;
    this.now = now;
    this.file = path.join(dir, 'relay.json');
    this.state = { pcs: {}, cleaned: {} };
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && typeof j === 'object' && j.pcs && typeof j.pcs === 'object') this.state = { pcs: j.pcs, cleaned: j.cleaned || {} };
    } catch { /* first run, or unreadable: start empty (a PC enrols again) */ }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  _id(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw fail(400, 'PC inconnu');
    return id;
  }

  _pc(id, name) {
    this._id(id);
    let pc = this.state.pcs[id];
    if (!pc) pc = this.state.pcs[id] = { name: '', first: this.now(), last: null, stopped: false, onedrive: {}, outlook: null };
    if (name !== undefined && text(name, 60)) pc.name = text(name, 60);
    return pc;
  }

  // ---------- the right to send: a token per PC ----------
  enroll({ id, name }) {
    const pc = this._pc(id, name);
    const token = crypto.randomBytes(32).toString('base64url');
    pc.token = sha(token);
    pc.stopped = false;
    this._save();
    return { token };
  }

  /** -> the id of the PC this token belongs to, else null. Constant time on the hashes. */
  verify(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
    const h = Buffer.from(sha(token), 'hex');
    let found = null;
    for (const [id, pc] of Object.entries(this.state.pcs)) {
      if (!pc.token || pc.stopped) continue;
      const k = Buffer.from(pc.token, 'hex');
      if (k.length === h.length && crypto.timingSafeEqual(k, h)) found = id;
    }
    return found;
  }

  revoke(id) {
    const pc = this.state.pcs[this._id(id)];
    if (!pc) return;
    delete pc.token;
    this._save();
  }

  // ---------- the PCs ----------
  /** The start of a pass: what this PC relays. -> { stop } : true when the user stopped its copies from « Mes PC ». */
  pass({ id, name, onedrive, outlook }) {
    const pc = this._pc(id, name);
    pc.last = this.now();
    if (!pc.stopped) {
      const orgs = (Array.isArray(onedrive) ? onedrive : []).filter((o) => typeof o === 'string' && !winNameProblem(o)).slice(0, 10);
      for (const o of orgs) if (!pc.onedrive[o]) pc.onedrive[o] = { at: null, ok: null, detail: '' };
      for (const o of Object.keys(pc.onedrive)) if (!orgs.includes(o)) delete pc.onedrive[o];
      const addresses = outlook && Array.isArray(outlook.addresses) ? outlook.addresses.map((a) => text(a, 320).toLowerCase()).filter(Boolean).slice(0, 20) : null;
      if (!addresses) pc.outlook = null;
      else pc.outlook = { at: null, ok: null, detail: '', ...(pc.outlook || {}), addresses };
    }
    this._save();
    return { stop: Boolean(pc.stopped) };
  }

  pcs() {
    return Object.entries(this.state.pcs).map(([id, pc]) => ({
      id, name: pc.name || id, first: pc.first, last: pc.last, stopped: Boolean(pc.stopped), enrolled: Boolean(pc.token),
      onedrive: pc.onedrive || {}, outlook: pc.outlook || null,
    }));
  }

  /** Stop (or allow again) the copies of a PC. Stopping takes its token away: it has to be activated again there. */
  stop(id, stopped) {
    const pc = this.state.pcs[this._id(id)];
    if (!pc) throw fail(404, 'PC inconnu');
    pc.stopped = Boolean(stopped);
    if (pc.stopped) delete pc.token;
    this._save();
  }

  forget(id) {
    this._id(id);
    delete this.state.pcs[id];
    this._save();
    try { for (const f of fs.readdirSync(this.dir)) if (f.startsWith(id + '.') && f.endsWith('.paths')) fs.rmSync(path.join(this.dir, f), { force: true }); } catch { /* nothing kept */ }
  }

  // ---------- the copy of a OneDrive ----------
  /** The segments of a path a PC gives, or throws: never « .. », an absolute path, a backslash, a name Windows refuses. */
  safeRel(rel) {
    if (typeof rel !== 'string' || !rel || rel.length > 1000 || rel.startsWith('/')) throw fail(400, 'Chemin refusé');
    const parts = rel.split('/');
    for (const s of parts) if (!s || s === '.' || s === '..' || winNameProblem(s)) throw fail(400, 'Chemin refusé');
    return parts;
  }

  orgDir(org) {
    if (typeof org !== 'string' || org.length > 100 || winNameProblem(org)) throw fail(400, 'Organisme refusé');
    return path.join(this.root, 'OneDrive - ' + org);
  }

  // the folder of an organisation, made if missing; still the old link to a place Cortex cannot write: says so
  _dest(org) {
    const dest = this.orgDir(org);
    try { fs.mkdirSync(dest, { recursive: true }); fs.accessSync(dest, fs.constants.W_OK); } catch { throw fail(409, 'dossier à déplacer sur le serveur (voir le guide : « Copies depuis les PC »)'); }
    return dest;
  }

  _pathsFile(id, org) { return path.join(this.dir, `${id}.${sha(org, 'sha1').slice(0, 12)}.paths`); }

  /** What the server needs from this PC's list (the most recent wins), after deleting what this same PC no longer lists. */
  plan({ id, org, files }) {
    const pc = this._pc(id);
    if (!files || typeof files !== 'object' || typeof files.length !== 'number') throw fail(400, 'Liste refusée');
    if (files.length > MAX_FILES) throw fail(413, `Trop de fichiers (${MAX_FILES} au plus)`);
    if (!Array.isArray(files)) throw fail(400, 'Liste refusée');
    const dest = this._dest(org);
    const need = [];
    const listed = new Set();
    for (const f of files) {
      if (!f || typeof f !== 'object') throw fail(400, 'Liste refusée');
      const parts = this.safeRel(f.rel);
      listed.add(f.rel);
      if (f.cloud) continue; // « en ligne uniquement » : never read, never asked for
      const size = num(f.size); const mtime = num(f.mtime);
      if (size === null || mtime === null) throw fail(400, 'Liste refusée');
      if (size > MAX_FILE) continue;
      let st = null;
      try { st = fs.statSync(path.join(dest, ...parts)); } catch { /* missing */ }
      const mine = st ? Math.floor(st.mtimeMs / 1000) : null; const theirs = Math.floor(mtime / 1000);
      if (!st || !st.isFile() || theirs > mine || (theirs === mine && st.size !== size)) need.push(f.rel);
    }
    // deletions: only what this same PC listed at its previous pass and no longer lists
    let deleted = 0;
    let before = [];
    try { before = fs.readFileSync(this._pathsFile(id, org), 'utf8').split('\n').filter(Boolean); } catch { /* first pass */ }
    if (!pc.stopped) {
      for (const rel of before) {
        if (listed.has(rel)) continue;
        let parts; try { parts = this.safeRel(rel); } catch { continue; }
        const file = path.join(dest, ...parts);
        try {
          if (!this._inside(dest, path.dirname(file)) || !fs.lstatSync(file).isFile()) continue;
          fs.rmSync(file); deleted++;
          this._prune(dest, path.dirname(file));
        } catch { /* already gone */ }
      }
    }
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this._pathsFile(id, org), [...listed].join('\n'), { mode: 0o600 });
    if (!(this.now() - (this.state.cleaned[org] || 0) < DAY)) { this._clean(dest); this.state.cleaned[org] = this.now(); this._save(); }
    return { need, deleted };
  }

  // the real path of a folder of the copy stays in the copy (a link put there leads nowhere else)
  _inside(dest, folder) {
    try {
      const a = fs.realpathSync(dest); const b = fs.realpathSync(folder);
      return b === a || b.startsWith(a + path.sep);
    } catch { return false; }
  }

  _prune(dest, folder) {
    let d = folder;
    while (d !== dest && d.startsWith(dest + path.sep)) {
      try { fs.rmdirSync(d); } catch { return; } // not empty
      d = path.dirname(d);
    }
  }

  // unfinished uploads of more than a day
  _clean(dir, depth = 0) {
    if (depth > 40) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) this._clean(full, depth + 1);
      else if (e.isFile() && /^\.[0-9a-f]{16}\.part$/.test(e.name)) {
        try { if (this.now() - fs.statSync(full).mtimeMs > DAY) fs.rmSync(full); } catch { /* gone */ }
      }
    }
  }

  /**
   * A piece of a file (CHUNK at most), appended to a temporary file beside its place; the last one checks the size,
   * renames and sets the date. `offset` must be what was already received: else 409 with `received` (resume).
   */
  async chunk({ id, org, rel, size, mtime, offset }, readable) {
    this._id(id);
    const parts = this.safeRel(rel);
    const total = num(size); const at = num(offset); const date = num(mtime);
    if (total === null || at === null || date === null) throw fail(400, 'Envoi refusé');
    if (total > MAX_FILE) throw fail(413, 'Fichier trop gros (2 Go au plus)');
    const dest = this._dest(org);
    // every folder on the way: made one by one, never through a link
    let folder = dest;
    for (const seg of parts.slice(0, -1)) {
      folder = path.join(folder, seg);
      let st = null;
      try { st = fs.lstatSync(folder); } catch { /* to make */ }
      if (st && (st.isSymbolicLink() || !st.isDirectory())) throw fail(400, 'Chemin refusé');
      if (!st) fs.mkdirSync(folder);
    }
    if (!this._inside(dest, folder)) throw fail(400, 'Chemin refusé');
    const file = path.join(folder, parts[parts.length - 1]);
    try { if (!fs.lstatSync(file).isFile()) throw fail(400, 'Chemin refusé'); } catch (e) { if (e.status) throw e; }
    const part = path.join(folder, `.${sha(`${rel}|${total}|${date}`, 'sha1').slice(0, 16)}.part`);
    let received = 0;
    try { received = fs.statSync(part).size; } catch { /* first piece */ }
    if (at !== received) throw fail(409, 'Reprise : le serveur a déjà reçu une autre taille', { received });
    const bufs = [];
    let len = 0;
    for await (const b of readable) {
      len += b.length;
      if (len > CHUNK) { if (typeof readable.destroy === 'function') readable.destroy(); throw fail(413, 'Morceau trop gros (8 Mo au plus)'); }
      bufs.push(b);
    }
    if (received + len > total) { fs.rmSync(part, { force: true }); throw fail(400, 'Plus que la taille annoncée'); }
    fs.appendFileSync(part, Buffer.concat(bufs), { mode: 0o600 });
    received += len;
    if (received < total) return { received, done: false };
    fs.renameSync(part, file);
    try { fs.utimesSync(file, date / 1000, date / 1000); } catch { /* the date is only a help */ }
    return { received, done: true };
  }

  oneDriveDone({ id, org, ok, detail, files, bytes, skipped }) {
    const pc = this._pc(id);
    this.orgDir(org);
    pc.last = this.now();
    pc.onedrive[org] = { at: this.now(), ok: ok !== false, detail: text(detail, 200), files: num(files) || 0, bytes: num(bytes) || 0, skipped: num(skipped) || 0 };
    this._save();
  }
}

module.exports = { Relay, relayRoot, MAX_FILES, CHUNK, MAX_FILE };
