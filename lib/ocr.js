// Text recognition (OCR): the text of a scanned PDF and of a photo or a screenshot (a whiteboard, a handout),
// recognized on this PC by Tesseract (tesseract.js, Apache-2.0), so the search and the assistant find it.
//
//   - The language data (French and English, the « fast » models of tesseract-ocr/tessdata_fast, Apache-2.0) is not
//     in the installer: the user asks for it once, it is downloaded from one pinned commit and checked against the
//     sha256 recorded here; anything else is thrown away. The engine itself (tesseract.js and its WebAssembly core) is
//     in node_modules: nothing is fetched from a CDN, and the threads that read pictures have no network (lib/ocr-guard.js).
//   - Recognition runs in a thread of its own (lib/ocr-worker.js), one file at a time, with a pause between files;
//     never before the user installed the languages, never at startup, never on a file « en ligne uniquement »
//     (OneDrive, Google Drive) unless the user asks for that very file.
//   - The text is a cache of this PC (<données locales>/ocr/text/<sha256 of the file>.json), never written in the notes
//     folder: the notes folder stays the same on every PC (no OneDrive conflict), a renamed or moved file keeps its
//     text, and another PC recognizes its own copy. lib/vault.js reads it like the text of a PDF (lookup).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFile, replaceFileSoon } = require('./replace-file');
const crypto = require('crypto');
const { LIMITS: IMAGE_LIMITS, IMAGE_EXT } = require('./ocr-images');

const SOURCE = {
  name: 'tessdata_fast',
  repo: 'tesseract-ocr/tessdata_fast',
  commit: '87416418657359cb625c412a48b6e1d6d41c29bd',
  license: 'Apache-2.0',
  // the files of that commit, as downloaded once and checked by hand (recognition of a French page)
  files: {
    fra: { bytes: 1130365, sha256: 'ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca' },
    eng: { bytes: 4113088, sha256: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2' },
  },
};
SOURCE.page = `https://github.com/${SOURCE.repo}/tree/${SOURCE.commit}`;
SOURCE.downloadMb = Math.round(Object.values(SOURCE.files).reduce((s, f) => s + f.bytes, 0) / 104857.6) / 10;
const LANGS = 'fra+eng'; // French first; English for the words and the pages in English

// limits of a pass (constants of this PC, not settings): what is not read is said in the text's note
const LIMITS = {
  ...IMAGE_LIMITS,
  MAX_PDF_PAGES: 60, // pages recognized in one PDF (a 300-page scanned book: its first 60 pages)
  PAGE_TEXT_MIN: 20, // a page with fewer letters than this has no text of its own (a page number, a stamp)
  MAX_IMAGES: 20000, // pictures of the notes folder and plugged folders waiting to be read, at most
  PAUSE_MS: 600, // between two files: the PC stays usable
  IDLE_MS: 60000, // the thread (and its ~100 Mo) is ended after this long without a file to read
};

const dataDir = () => process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
const home = () => path.join(dataDir(), 'ocr');
// where the language data is; CORTEX_OCR_DIR: a folder that already holds fra/eng.traineddata (development, tests)
const installDir = () => process.env.CORTEX_OCR_DIR || path.join(home(), `tessdata_fast-${SOURCE.commit.slice(0, 10)}`);
const baseUrl = () => (process.env.CORTEX_OCR_BASE || `https://raw.githubusercontent.com/${SOURCE.repo}/${SOURCE.commit}`).replace(/\/+$/, '');
const MARK = 'cortex-installed.json';

// ---------- installed? ----------
let installedAt = null;
function isInstalled() {
  const dir = installDir();
  if (installedAt === dir) return true;
  let ok = false;
  if (process.env.CORTEX_OCR_DIR) ok = Object.keys(SOURCE.files).every((l) => fs.existsSync(path.join(dir, l + '.traineddata')));
  else {
    try {
      const mark = JSON.parse(fs.readFileSync(path.join(dir, MARK), 'utf8'));
      ok = mark.commit === SOURCE.commit && Object.entries(SOURCE.files).every(([l, f]) => fs.statSync(path.join(dir, l + '.traineddata')).size === f.bytes);
    } catch { ok = false; }
  }
  if (ok) installedAt = dir;
  return ok;
}

const sha256File = (file, signal = null) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  const s = fs.createReadStream(file);
  signal?.addEventListener('abort', () => s.destroy(new Error('Annulé')), { once: true });
  s.on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});
const rmrf = (p) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});

// ---------- the download, on the user's click ----------
let running = null;
const state = { step: null, percent: 0, error: null };
/**
 * Download and check the language data; one at a time. onProgress({ step: 'download' | 'verify', percent }).
 * opts.dir / opts.files / opts.base: for the tests (a fake server, other digests).
 */
function install(opts = {}) {
  if (running) return running.promise;
  const ctl = new AbortController();
  const job = { ctl, promise: null };
  running = job;
  job.promise = (async () => {
    const dir = opts.dir || installDir();
    const files = opts.files || SOURCE.files;
    const base = (opts.base || baseUrl()).replace(/\/+$/, '');
    const tmp = dir + '.part';
    const total = Object.values(files).reduce((s, f) => s + f.bytes, 0);
    const report = (step, done) => {
      Object.assign(state, { step, percent: Math.min(99, Math.round((done / total) * 100)), error: null });
      opts.onProgress?.({ step, percent: state.percent });
    };
    try {
      await fs.promises.mkdir(path.dirname(dir), { recursive: true });
      await rmrf(tmp);
      await fs.promises.mkdir(tmp, { recursive: true });
      let before = 0;
      for (const [lang, f] of Object.entries(files)) {
        const dest = path.join(tmp, lang + '.traineddata');
        let last = 0;
        await require('./onlyoffice').download(`${base}/${lang}.traineddata`, dest, {
          signal: ctl.signal,
          onBytes: (got) => { const now = Date.now(); if (now - last > 300) { last = now; report('download', before + Math.min(got, f.bytes)); } },
        });
        if (ctl.signal.aborted) throw new Error('Annulé');
        const seen = await sha256File(dest, ctl.signal);
        if (seen !== f.sha256) throw Object.assign(new Error("Les fichiers téléchargés ne sont pas ceux attendus : rien n'a été installé."), { lang, digest: seen });
        before += f.bytes;
        report('verify', before);
      }
      installedAt = null;
      await rmrf(dir);
      await replaceFileSoon(tmp, dir);
      await fs.promises.writeFile(path.join(dir, MARK), JSON.stringify({ commit: SOURCE.commit, files: Object.keys(files), at: new Date().toISOString() }));
      Object.assign(state, { step: null, percent: 100, error: null });
      return { dir };
    } catch (e) {
      await rmrf(tmp);
      Object.assign(state, { step: null, percent: 0, error: ctl.signal.aborted ? null : e.message });
      throw ctl.signal.aborted ? new Error('Annulé') : e;
    } finally {
      if (running === job) running = null;
    }
  })();
  job.promise.catch(() => {}); // status() tells the error
  return job.promise;
}
const cancel = () => { if (running) running.ctl.abort(); return Boolean(running); };
// the language data goes; the text already recognized stays (it is this PC's cache, still true)
async function remove() {
  if (running) throw new Error("L'installation est en cours");
  if (process.env.CORTEX_OCR_DIR) throw new Error("Ce dossier est fourni de l'extérieur : Cortex ne le supprime pas");
  installedAt = null;
  for (const name of fs.existsSync(home()) ? fs.readdirSync(home()) : []) if (/^tessdata_fast-/.test(name)) await rmrf(path.join(home(), name));
  return true;
}

// ---------- settings of this PC ----------
const settingsFile = () => path.join(home(), 'settings.json');
function settings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { /* defaults */ }
  return { auto: s.auto !== false }; // the pass in the background: on unless turned off
}
function saveSettings(patch) {
  const s = { ...settings(), ...(typeof patch.auto === 'boolean' ? { auto: patch.auto } : {}) };
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s) + '\n');
  return s;
}

// ---------- the text recognized: by the content of the file ----------
// text/<sha256>.json: { v, kind: 'pdf', pages: { "3": "…" }, limited } or { v, kind: 'image', text }, an empty text
// included (a photo without words is not read again). index.json: where this PC last saw each content
// (path -> { size, mtime, hash }), so a known file is found again without being read.
const STORE_V = 1;
class OcrStore {
  constructor() { this.index = null; this.indexAt = 0; this.lookedAt = 0; this.dirty = false; this.timer = null; }
  get dir() { return path.join(home(), 'text'); }
  get indexFile() { return path.join(home(), 'index.json'); }
  // read again when another process (the server, while the MCP server reads) wrote it; looked at once a second at most
  _load() {
    if (this.index && (this.dirty || Date.now() - this.lookedAt < 1000)) return this.index;
    this.lookedAt = Date.now();
    let mtime = 0;
    try { mtime = fs.statSync(this.indexFile).mtimeMs; } catch { /* none yet */ }
    if (this.index && mtime === this.indexAt) return this.index;
    try { this.index = new Map(Object.entries(JSON.parse(fs.readFileSync(this.indexFile, 'utf8')))); } catch { this.index = new Map(); }
    this.indexAt = mtime;
    return this.index;
  }
  key(full) { return path.resolve(full).toLowerCase(); }
  // the content's hash, when this file has not changed since it was last read here (no reading of the file)
  known(full, st) {
    const e = this._load().get(this.key(full));
    return e && e.size === st.size && e.mtime === Math.round(st.mtimeMs) ? e.hash : null;
  }
  remember(full, st, hash) {
    const idx = this._load();
    idx.delete(this.key(full)); // last seen last: the oldest are dropped first
    idx.set(this.key(full), { size: st.size, mtime: Math.round(st.mtimeMs), hash });
    while (idx.size > 50000) idx.delete(idx.keys().next().value);
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 2000);
    this.timer.unref?.();
  }
  flush() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(home(), { recursive: true });
      const tmp = this.indexFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.index)));
      replaceFile(tmp, this.indexFile);
      this.indexAt = fs.statSync(this.indexFile).mtimeMs;
      this.dirty = false;
    } catch (e) { console.error('ocr index:', e.message); }
  }
  get(hash) {
    if (!/^[0-9a-f]{64}$/.test(String(hash))) return null;
    try { const r = JSON.parse(fs.readFileSync(path.join(this.dir, hash + '.json'), 'utf8')); return r.v === STORE_V ? r : null; } catch { return null; }
  }
  put(hash, value) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, hash + '.json'), JSON.stringify({ v: STORE_V, ...value, at: new Date().toISOString() }));
  }
  // what is known of this file, without reading it: the text recognized, or null
  lookup(full, st) { const h = this.known(full, st); return h ? this.get(h) : null; }
}
const store = new OcrStore();

// ---------- the engine ----------
// recognize({ kind, file, pages }, { onProgress, signal }) -> { text } | { pages }. The real one is the thread of
// lib/ocr-worker.js; the tests give their own (setEngine) and never need the language data.
function threadEngine() {
  const { Worker } = require('worker_threads');
  let worker = null;
  let idle = null;
  let seq = 0;
  const jobs = new Map();
  const failAll = (msg) => { for (const j of jobs.values()) j.reject(new Error(msg)); jobs.clear(); };
  const stop = () => { clearTimeout(idle); if (worker) { const w = worker; worker = null; w.terminate().catch(() => {}); } failAll('Annulé'); };
  const start = () => {
    let file = path.join(__dirname, 'ocr-worker.js');
    const unpacked = file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'); // packaged app: lib/ is unpacked
    if (unpacked !== file && fs.existsSync(unpacked)) file = unpacked;
    const w = new Worker(file);
    w.on('message', (m) => {
      const j = jobs.get(m.id);
      if (!j) return;
      if (m.progress) { j.onProgress?.(m.progress); return; }
      jobs.delete(m.id);
      if (m.error) j.reject(new Error(m.error)); else j.resolve(m.result);
    });
    w.on('error', (e) => { if (worker === w) worker = null; failAll(e.message); });
    w.on('exit', () => { if (worker === w) { worker = null; failAll('La reconnaissance du texte s\'est arrêtée'); } });
    w.unref();
    worker = w;
  };
  return {
    recognize(job, { onProgress, signal } = {}) {
      clearTimeout(idle);
      if (!worker) start();
      const id = ++seq;
      return new Promise((resolve, reject) => {
        jobs.set(id, { resolve, reject, onProgress });
        signal?.addEventListener('abort', () => stop(), { once: true }); // the thread is ended: a page in Tesseract can't be stopped otherwise
        worker.postMessage({ type: 'job', id, kind: job.kind, file: job.file, pages: job.pages, langPath: installDir(), langs: LANGS });
      }).finally(() => {
        clearTimeout(idle);
        idle = setTimeout(stop, LIMITS.IDLE_MS);
        idle.unref?.();
      });
    },
    stop,
  };
}
let engine = null;
const getEngine = () => (engine = engine || threadEngine());
function setEngine(e) { if (engine?.stop) engine.stop(); engine = e; }

const isImage = (file) => IMAGE_EXT.has(path.extname(String(file)).toLowerCase());
const letters = (s) => String(s || '').replace(/\s+/g, '').length;
// the pages of a PDF without text of their own, in order
const blankPages = (pages) => (pages || []).map((t, i) => (letters(t) < LIMITS.PAGE_TEXT_MIN ? i + 1 : 0)).filter(Boolean);

// ---------- the pass: one file at a time ----------
// What waits: the PDFs of the vault with pages without text, and the pictures it found (vault.ocrImages), unless
// their text is already known. A file asked by the user (recognize) goes first, even when the pass is off, and may be
// online only (the user's click reads it). onChange(status) at each step; vault.onPdfText(id) when text arrives.
class OcrQueue {
  constructor(vault, { onChange = null, giveWay = null } = {}) {
    this.vault = vault;
    this.giveWay = giveWay; // lib/give-way.js
    this.onChange = onChange;
    this.asked = []; // { file, force } asked by the user, first
    this.current = null; // { id, file, kind, done, total }
    this.skipped = new Set(); // online only, not asked: left until a click (or the next start)
    this.failed = new Map(); // file -> message: not tried again before the next start
    this.doneCount = 0;
    this.working = false;
    this.ctl = null;
  }
  get on() { return isInstalled() && settings().auto; }

  // what waits for the pass, in the order of the vault
  waiting() {
    if (!this.on) return [];
    const out = [];
    for (const n of this.vault.notes.values()) {
      if (n.kind !== 'pdf' || !this._pdfWants(n)) continue;
      out.push({ file: n.file, kind: 'pdf' });
    }
    for (const file of this.vault.ocrImages?.keys() || []) out.push({ file, kind: 'image' });
    return out.filter((x) => !this.skipped.has(x.file) && !this.failed.has(x.file) && x.file !== this.current?.file);
  }
  _pdfWants(n) { return (n.textStatus === 'ok' || n.textStatus === 'empty') && !n.ocr && blankPages(n.pages).length > 0; }

  status() {
    const s = settings();
    const list = this.on ? this.waiting() : [];
    const waiting = list.length + this.asked.filter((a) => a.file !== this.current?.file && !list.some((w) => w.file === a.file)).length;
    return {
      installed: isInstalled(), installing: Boolean(running), step: state.step, percent: running ? state.percent : 0, error: state.error,
      auto: s.auto, working: this.working, current: this.current ? { id: this.current.id, kind: this.current.kind, done: this.current.done, total: this.current.total } : null,
      waiting, done: this.doneCount, failed: this.failed.size, skippedCloud: this.skipped.size,
      source: { name: SOURCE.name, page: SOURCE.page, license: SOURCE.license, downloadMb: SOURCE.downloadMb, langs: Object.keys(SOURCE.files) },
      limits: { pdfPages: LIMITS.MAX_PDF_PAGES, imageMb: Math.round(LIMITS.MAX_IMAGE_BYTES / 1048576) },
      external: Boolean(process.env.CORTEX_OCR_DIR),
    };
  }
  _changed() { try { this.onChange?.(this.status()); } catch { /* the page catches up at its next look */ } }

  // the user's click on one file (a scanned PDF, a picture): first in line; may read a file online only
  recognize(id) {
    if (!isInstalled()) throw Object.assign(new Error("La reconnaissance du texte n'est pas installée : Réglages → Reconnaissance du texte."), { status: 409 });
    const n = this.vault.notes.get(String(id));
    let file = n?.file || null;
    if (!file) { try { const f = this.vault.safePath(String(id), ''); if (this.vault.ocrImages?.has(f)) file = f; } catch { /* not a path of the vault */ } }
    if (!file || !(n?.kind === 'pdf' || isImage(file))) throw Object.assign(new Error('Fichier introuvable'), { status: 404 });
    if (n?.kind === 'pdf' && (n.textStatus === 'pending' || n.textStatus === 'cloud')) throw Object.assign(new Error("Ce PDF n'est pas encore lu (fichier en ligne) : clique d'abord « Lire ce fichier »"), { status: 409 });
    if (n?.kind === 'pdf' && !blankPages(n.pages).length) throw Object.assign(new Error('Ce PDF a déjà son texte'), { status: 400 });
    if (n?.ocr) return { already: true };
    this.skipped.delete(file);
    this.failed.delete(file);
    if (!this.asked.some((a) => a.file === file) && this.current?.file !== file) this.asked.push({ file, kind: n?.kind === 'pdf' ? 'pdf' : 'image', force: true });
    this.kick();
    return { queued: true };
  }

  // something may wait: start the pass if it is not running (never more than one file at a time)
  kick() {
    if (this.working) return;
    if (!this.asked.length && (!this.on || !this.waiting().length)) return; // nothing to read: not even a word to the page
    this.working = true;
    this._changed();
    setTimeout(() => this._next(), 50).unref?.();
  }
  // the pass stops after the file being read (turned off), or now (cancel: the languages are being removed)
  stop() { this.asked = []; if (this.ctl) this.ctl.abort(); }

  async _next() {
    await this.giveWay?.turn(() => !this.asked.length); // between two files, never the one the user asked for
    const item = this.asked.shift() || this.waiting()[0];
    if (!item || (!item.force && !this.on)) { this.working = false; this.current = null; store.flush(); this._changed(); return; }
    try { await this._run(item); } catch (e) {
      if (e.message !== 'Annulé') { this.failed.set(item.file, e.message); console.error('ocr:', item.file, e.message); }
    }
    this.current = null;
    this._changed();
    setTimeout(() => this._next(), LIMITS.PAUSE_MS).unref?.();
  }

  async _run(item) {
    const { vault } = this;
    const { file } = item;
    // online only (OneDrive, Google Drive): reading it would download it. Only the user's click does.
    if (!item.force && await vault.cloudCheck().isCloudOnly(file)) { this.skipped.add(file); return; }
    let st;
    try { st = fs.statSync(file); } catch { vault.ocrImages?.delete(file); this.failed.set(file, 'introuvable'); return; }
    const id = vault.toId(file);
    this.current = { id, file, kind: item.kind, done: 0, total: 0 };
    this._changed();
    const hash = store.known(file, st) || await sha256File(file);
    store.remember(file, st, hash);
    let rec = store.get(hash);
    if (!rec) {
      let job;
      if (item.kind === 'pdf') {
        const n = vault.notes.get(id);
        const blank = n ? blankPages(n.pages) : [];
        if (!blank.length) return;
        job = { kind: 'pdf', file, pages: blank.slice(0, LIMITS.MAX_PDF_PAGES), limited: blank.length > LIMITS.MAX_PDF_PAGES };
      } else {
        if (st.size > LIMITS.MAX_IMAGE_BYTES) { rec = { kind: 'image', text: '', tooBig: true }; }
        job = { kind: 'image', file };
      }
      if (!rec) {
        this.ctl = new AbortController();
        let last = 0;
        const res = await getEngine().recognize(job, {
          signal: this.ctl.signal,
          onProgress: (p) => { Object.assign(this.current, p); const now = Date.now(); if (now - last > 500) { last = now; this._changed(); } },
        }).finally(() => { this.ctl = null; });
        rec = job.kind === 'pdf' ? { kind: 'pdf', pages: res.pages || {}, ...(job.limited ? { limited: LIMITS.MAX_PDF_PAGES } : {}) } : { kind: 'image', text: res.text || '' };
      }
      store.put(hash, rec);
    }
    this.doneCount++;
    vault.applyOcr(file, rec);
    // never the same file twice in a row: a PDF that did not take its text (changed meanwhile) waits for the next start
    const left = vault.notes.get(id);
    if (item.kind === 'pdf' && left && this._pdfWants(left)) this.failed.set(file, 'texte non appliqué');
  }
}

module.exports = { SOURCE, LANGS, LIMITS, installDir, isInstalled, install, cancel, remove, settings, saveSettings, store, OcrStore, setEngine, getEngine, OcrQueue, blankPages, isImage, sha256File, baseUrl };
