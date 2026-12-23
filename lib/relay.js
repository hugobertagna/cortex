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
const { replaceFile } = require('./replace-file');
const crypto = require('crypto');
const { winNameProblem } = require('./names');
const { ADDRESS } = require('./pcmail');

const MAX_FILES = 200000;
const CHUNK = 8 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const DAY = 24 * 3600e3;
const MAX_BATCH = 5 * 1024 * 1024;
const UNCONFIRMED = 3600e3; // a mail taken by a PC and not confirmed after an hour: shown to the user
const JOB = /^[0-9][0-9a-zA-Z-]{3,80}\.json$/;
const BATCH = /^[0-9A-Za-z][0-9A-Za-z._-]{0,100}\.jsonl$/;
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

// files that leave a PC all at once: from this many, when it is this share of what it had listed, or that many
const HOLD_FROM = 20; const HOLD_SHARE = 0.2; const HOLD_MANY = 1000;

class Relay {
  constructor({ root, dir, inbox = null, outbox = null, now = Date.now }) {
    this.root = root;
    this.dir = dir;
    this.inbox = inbox;
    this.outbox = outbox;
    this.now = now;
    this.file = path.join(dir, 'relay.json');
    this.wrongs = new Map(); // address -> { count, until }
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
    replaceFile(tmp, this.file);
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

  // wrong tokens from an address: 10 in ten minutes, then nothing is even looked at for the rest of them
  braked(ip) { const f = this.wrongs.get(ip); return Boolean(f && f.until > this.now() && f.count >= 10); }
  wrong(ip) {
    const now = this.now();
    const f = this.wrongs.get(ip);
    if (!f || f.until <= now) { if (this.wrongs.size >= 1000) this.wrongs.delete(this.wrongs.keys().next().value); this.wrongs.set(ip, { count: 1, until: now + 600e3 }); } else f.count++;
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
      for (const o of Object.keys(pc.onedrive)) if (!orgs.includes(o)) { delete pc.onedrive[o]; if (pc.held) delete pc.held[o]; }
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
      onedrive: Object.fromEntries(Object.entries(pc.onedrive || {}).map(([o, e]) => [o, pc.held && pc.held[o] && !pc.held[o].answer ? { ...e, held: pc.held[o].count } : e])), outlook: pc.outlook || null,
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
    const gone = [];
    if (!pc.stopped) {
      for (const rel of before) {
        if (listed.has(rel)) continue;
        try {
          const file = path.join(dest, ...this.safeRel(rel));
          if (this._inside(dest, path.dirname(file)) && fs.lstatSync(file).isFile()) gone.push({ rel, file });
        } catch { /* already gone */ }
      }
    }
    // many at once: a OneDrive that was reset, or is still filling up, looks the same as a real clean-up. Nothing is
    // deleted until the user says so in « Mes PC » (heldAnswer), and only as many files as were shown
    const many = gone.length > HOLD_FROM && (gone.length > before.length * HOLD_SHARE || gone.length > HOLD_MANY);
    const answer = many && pc.held && pc.held[org] && pc.held[org].answer;
    const held = many && !(answer && gone.length <= pc.held[org].count) ? gone.length : 0;
    if (!held && !(answer && !pc.held[org].remove)) {
      for (const { file } of gone) { try { fs.rmSync(file); deleted++; this._prune(dest, path.dirname(file)); } catch { /* already gone */ } }
    }
    if (held) for (const g of gone) listed.add(g.rel); // still to be decided at the next pass
    const was = pc.held && pc.held[org];
    if (held ? !was || was.count !== held || was.answer : was) {
      pc.held = pc.held || {};
      if (held) pc.held[org] = { count: held, at: this.now() }; else delete pc.held[org];
      this._save();
    }
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this._pathsFile(id, org), [...listed].join('\n'), { mode: 0o600 });
    if (!(this.now() - (this.state.cleaned[org] || 0) < DAY)) { this._clean(dest); this.state.cleaned[org] = this.now(); this._save(); }
    return { need, deleted, ...(held ? { held } : {}) };
  }

  /** The user's answer in « Mes PC » about files that left a PC all at once: delete them here too, or keep them. */
  heldAnswer({ id, org, count, remove }) {
    const pc = this.state.pcs[this._id(id)];
    const h = pc && pc.held && Object.hasOwn(pc.held, String(org)) ? pc.held[org] : null;
    if (!h) throw fail(404, 'Plus rien à confirmer');
    if (num(count) !== h.count) throw fail(409, 'Le nombre de fichiers a changé : regarde de nouveau');
    h.answer = true; h.remove = remove === true;
    this._save();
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
    // another PC with the same file may have added its piece while this one was arriving: nothing is mixed
    let still = 0;
    try { still = fs.statSync(part).size; } catch { /* first piece, or finished by the other PC */ }
    if (still !== received) throw fail(409, 'Reprise : le serveur a déjà reçu une autre taille', { received: still });
    if (received + len > total) { fs.rmSync(part, { force: true }); throw fail(400, 'Plus que la taille annoncée'); }
    fs.appendFileSync(part, Buffer.concat(bufs), { mode: 0o600 });
    received += len;
    if (received < total) return { received, done: false };
    replaceFile(part, file);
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

  // ---------- the mails of a PC's Outlook ----------
  /** A batch of mails read by a PC (JSON lines, lib/pcmail.js reads them): written once under its name. */
  mailBatch({ id, address, name, lines }) {
    this._id(id);
    const a = String(address || '').toLowerCase();
    if (!this.inbox) throw fail(404, 'Pas de relais de mails ici');
    if (!ADDRESS.test(a) || a.includes('..') || typeof name !== 'string' || !BATCH.test(name) || typeof lines !== 'string') throw fail(400, 'Lot refusé');
    if (Buffer.byteLength(lines) > MAX_BATCH) throw fail(413, 'Lot trop gros (5 Mo au plus)');
    const folder = path.join(this.inbox, a);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    try { fs.writeFileSync(path.join(folder, name), lines, { flag: 'wx', mode: 0o600 }); } catch (e) {
      if (e.code === 'EEXIST') return { written: false };
      throw e;
    }
    return { written: true };
  }

  _taken(id) { return path.join(this.dir, 'taken', this._id(id)); }
  _failed() { return path.join(this.dir, 'failed'); }
  _job(name) {
    if (typeof name !== 'string' || !JOB.test(name)) throw fail(400, 'Mail inconnu');
    return name;
  }

  /**
   * The mails Cortex wrote for one of these addresses: taken out of the outbox in the same move, so given to one
   * PC only, for good. Also those this PC took before and did not confirm (never another PC's).
   */
  outboxTake({ id, addresses }) {
    const mine = this._taken(id);
    const has = new Set((Array.isArray(addresses) ? addresses : []).map((a) => String(a).toLowerCase()));
    const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
    let waiting = [];
    try { waiting = this.outbox ? fs.readdirSync(this.outbox).filter((f) => JOB.test(f)).sort() : []; } catch { /* no outbox yet */ }
    for (const name of waiting) {
      const job = read(path.join(this.outbox, name));
      if (!job || !has.has(String(job.from || '').toLowerCase())) continue;
      fs.mkdirSync(mine, { recursive: true, mode: 0o700 });
      try { fs.renameSync(path.join(this.outbox, name), path.join(mine, name)); this._tookAt(id, name); } catch (e) { if (e.code !== 'ENOENT') throw e; } // another PC took it first
    }
    const out = [];
    let names = [];
    try { names = fs.readdirSync(mine).filter((f) => JOB.test(f)).sort(); } catch { /* nothing taken */ }
    for (const name of names) { const job = read(path.join(mine, name)); if (job) out.push({ name, job }); }
    return out;
  }

  /** Sent: the mail is deleted. Failed: kept in failed/, shown in « Mes PC » until the user retries or drops it. */
  outboxDone({ id, name, ok, detail }) {
    const file = path.join(this._taken(id), this._job(name));
    if (!fs.existsSync(file)) throw fail(404, 'Mail inconnu');
    if (ok !== false) { fs.rmSync(file); return; }
    fs.mkdirSync(this._failed(), { recursive: true, mode: 0o700 });
    fs.renameSync(file, path.join(this._failed(), name));
    fs.writeFileSync(path.join(this._failed(), name + '.meta'), JSON.stringify({ pc: id, at: this.now(), detail: text(detail, 200) }), { mode: 0o600 });
  }

  outlookDone({ id, ok, detail }) {
    const pc = this._pc(id);
    pc.last = this.now();
    pc.outlook = { addresses: [], ...(pc.outlook || {}), at: this.now(), ok: ok !== false, detail: text(detail, 200) };
    this._save();
  }

  /**
   * The mails Cortex wrote that did not leave: failed, taken by a PC for more than an hour without an answer, or that
   * no PC came for in a day (`at`: when it became late).
   */
  unsent(now = this.now()) {
    const out = [];
    const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
    const nameOf = (id) => (this.state.pcs[id] && this.state.pcs[id].name) || id;
    const row = (name, job, pc, at, detail, state) => ({ name, pc, pcName: nameOf(pc), at, subject: text(job.subject, 200), from: text(job.from, 320), detail, state });
    try {
      for (const name of fs.readdirSync(this._failed()).filter((f) => JOB.test(f)).sort()) {
        const job = read(path.join(this._failed(), name)); const meta = read(path.join(this._failed(), name + '.meta')) || {};
        if (job) out.push(row(name, job, String(meta.pc || ''), Number(meta.at) || 0, text(meta.detail, 200), 'failed'));
      }
    } catch { /* none failed */ }
    try {
      for (const name of (this.outbox ? fs.readdirSync(this.outbox) : []).filter((f) => JOB.test(f)).sort()) {
        const late = fs.statSync(path.join(this.outbox, name)).mtimeMs + DAY;
        const job = now > late ? read(path.join(this.outbox, name)) : null;
        if (job) out.push({ ...row(name, job, '', late, '', 'waiting'), pcName: 'aucun PC' });
      }
    } catch { /* no outbox yet */ }
    let ids = [];
    try { ids = fs.readdirSync(path.join(this.dir, 'taken')).filter((d) => ID.test(d)); } catch { /* none taken */ }
    for (const id of ids) {
      let names = [];
      try { names = fs.readdirSync(this._taken(id)).filter((f) => JOB.test(f)).sort(); } catch { continue; }
      for (const name of names) {
        const file = path.join(this._taken(id), name);
        let at = 0;
        try { at = fs.statSync(file).ctimeMs; } catch { continue; }
        const took = this._tookAt(id, name, at);
        const job = read(file);
        if (job && now - took > UNCONFIRMED) out.push(row(name, job, id, took, '', 'unconfirmed'));
      }
    }
    return out;
  }

  // when a PC took a mail: noted the first time it is seen taken (a file keeps no such date on every system)
  _tookAt(id, name, fallback) {
    const t = this.state.took || (this.state.took = {});
    const k = id + '/' + name;
    if (!t[k]) { t[k] = Math.min(this.now(), fallback || this.now()); this._save(); }
    return t[k];
  }

  // where a mail that did not leave is: failed/, or taken/<pc>/
  _unsentFile(name) {
    this._job(name);
    const f = path.join(this._failed(), name);
    if (fs.existsSync(f)) return f;
    let ids = [];
    try { ids = fs.readdirSync(path.join(this.dir, 'taken')).filter((d) => ID.test(d)); } catch { /* none */ }
    for (const id of ids) { const t = path.join(this._taken(id), name); if (fs.existsSync(t)) return t; }
    if (this.outbox && fs.existsSync(path.join(this.outbox, name))) return path.join(this.outbox, name);
    throw fail(404, 'Mail inconnu');
  }

  _forgetMail(name) {
    fs.rmSync(path.join(this._failed(), name + '.meta'), { force: true });
    if (this.state.took) { for (const k of Object.keys(this.state.took)) if (k.endsWith('/' + name)) delete this.state.took[k]; this._save(); }
  }

  /** The user's click: back in the outbox, for the next PC that has this mailbox. */
  mailRetry(name) {
    const file = this._unsentFile(name);
    if (!this.outbox) throw fail(404, 'Pas de relais de mails ici');
    fs.mkdirSync(this.outbox, { recursive: true });
    fs.renameSync(file, path.join(this.outbox, name));
    this._forgetMail(name);
  }

  mailDrop(name) {
    fs.rmSync(this._unsentFile(name));
    this._forgetMail(name);
  }
}

module.exports = { Relay, relayRoot, MAX_FILES, CHUNK, MAX_FILE };
