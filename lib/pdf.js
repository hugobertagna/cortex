// PDF text extraction (Mozilla pdf.js), page by page, cached on disk so each file is read only once.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const MAX_PDF_BYTES = 60 * 1024 * 1024;
let pdfjsPromise = null;

function loadPdfjs() {
  if (!pdfjsPromise) {
    let entry = require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
    // packaged app: pdf.js is unpacked next to app.asar (ES modules are loaded from real files)
    const unpacked = entry.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (unpacked !== entry && fs.existsSync(unpacked)) entry = unpacked;
    const workerFile = path.join(path.dirname(entry), 'pdf.worker.mjs');
    pdfjsPromise = import(pathToFileURL(entry).href).then((pdfjs) => {
      // Inside Electron's utility process pdf.js does not detect Node and asks for a worker:
      // point it at its own worker module (loaded in-process, no Web Worker needed).
      if (!pdfjs.GlobalWorkerOptions.workerSrc && fs.existsSync(workerFile)) pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerFile).href;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

// -> { pages: string[], numPages }, read on the calling thread: only in lib/pdf-worker.js (and the tests)
async function extractPagesHere(file) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim());
      page.cleanup();
      if (i % 10 === 0) await new Promise((r) => setImmediate(r)); // let the server breathe on big files
    }
  } finally {
    await task.destroy();
  }
  return { pages, numPages: pages.length };
}

// ---------- the thread that reads PDFs ----------
// A PDF of a few MB can inflate to gigabytes (a stream of 1 GB of spaces: 6 GB of memory and 30 s of the server's
// thread before). Its text is read in a thread of its own (lib/pdf-worker.js), one file at a time: the server keeps
// answering, and the thread is ended when it holds more than MEMORY_MB (its heap and its buffers, asked every 200 ms)
// or runs past TIME_MS. Such a file fails with { code: 'CORTEX_LIMIT' }: lib/vault.js keeps that until it changes.
const LIMITS = { MEMORY_MB: 1024, TIME_MS: 120000, IDLE_MS: 30000, CHECK_MS: 200 };
const limitError = (msg) => Object.assign(new Error(msg), { code: 'CORTEX_LIMIT' });
let thread = null; // { w, current: { id, finish } | null, idle }
let seq = 0;
let queue = Promise.resolve();

function stopThread(t) {
  if (!t) return;
  clearTimeout(t.idle);
  if (thread === t) thread = null;
  t.w.terminate().catch(() => {});
}
function startThread() {
  const { Worker } = require('worker_threads');
  let file = path.join(__dirname, 'pdf-worker.js');
  const unpacked = file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'); // packaged app: lib/ is unpacked
  if (unpacked !== file && fs.existsSync(unpacked)) file = unpacked;
  const w = new Worker(file, { resourceLimits: { maxOldGenerationSizeMb: LIMITS.MEMORY_MB } });
  const t = { w, current: null, idle: null };
  w.on('message', (m) => { if (t.current && m && m.id === t.current.id) t.current.finish(m.error ? new Error(m.error) : null, m.result); });
  w.on('error', (e) => {
    if (thread === t) thread = null;
    t.current?.finish(e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? limitError('PDF trop lourd à lire : il demande trop de mémoire') : new Error(e?.message || String(e)));
  });
  w.on('exit', () => { if (thread === t) thread = null; t.current?.finish(new Error("La lecture du PDF s'est arrêtée")); });
  w.unref(); // a job keeps its own timers: the process never waits for an idle thread
  thread = t;
  return t;
}
function runJob(file) {
  return new Promise((resolve, reject) => {
    const t = thread || startThread();
    clearTimeout(t.idle);
    const id = ++seq;
    let timer = null;
    let watch = null;
    const base = process.memoryUsage().rss;
    const finish = (err, result) => {
      if (!t.current || t.current.id !== id) return;
      t.current = null;
      clearTimeout(timer); clearInterval(watch);
      if (thread === t) { t.idle = setTimeout(() => stopThread(t), LIMITS.IDLE_MS); t.idle.unref?.(); }
      if (err) reject(err); else resolve(result);
    };
    const kill = (msg) => { finish(limitError(msg)); stopThread(t); };
    t.current = { id, finish };
    timer = setTimeout(() => kill(`PDF trop long à lire (plus de ${Math.round(LIMITS.TIME_MS / 1000)} s)`), LIMITS.TIME_MS);
    watch = setInterval(async () => {
      let used;
      if (typeof t.w.getHeapStatistics === 'function') { // Node 22.16 and later: this very thread
        try { const h = await t.w.getHeapStatistics(); used = h.used_heap_size + h.external_memory; } catch { return; }
      } else used = process.memoryUsage().rss - base; // older Node: what the process took since the start of this file
      if (used > LIMITS.MEMORY_MB * 1024 * 1024) kill('PDF trop lourd à lire : il demande plus de ' + LIMITS.MEMORY_MB + ' Mo de mémoire');
    }, LIMITS.CHECK_MS);
    t.w.postMessage({ id, file: path.resolve(file) });
  });
}
// -> { pages: string[], numPages }; throws the error of pdf.js (« Invalid PDF structure »), or { code: 'CORTEX_LIMIT' }
function extractPages(file) {
  const run = queue.then(() => runJob(file));
  queue = run.catch(() => {});
  return run;
}

// Cache: <this PC's data>/<sub>/<sha1(path)>.json, valid while size + mtime are unchanged
// (sub = "pdf" for PDFs, "docs" for Office / text documents). Kept OUT of the vault: a vault synced
// between PCs would otherwise sync (and conflict on) thousands of cache files.
class PdfCache {
  constructor(vaultRoot, sub = 'pdf') {
    this.dir = path.join(require('./items').dataDir(vaultRoot), sub);
    moveOldCache(path.join(vaultRoot, '_brain', sub), this.dir);
  }
  key(file) { return crypto.createHash('sha1').update(path.resolve(file).toLowerCase()).digest('hex'); }
  get(file, st) {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(this.dir, this.key(file) + '.json'), 'utf8'));
      if (c.size === st.size && c.mtime === Math.round(st.mtimeMs)) return c;
    } catch { /* miss */ }
    return null;
  }
  set(file, st, value) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, this.key(file) + '.json'), JSON.stringify({ file, size: st.size, mtime: Math.round(st.mtimeMs), ...value }));
  }
}

// older Cortex kept its caches in <vault>/_brain: move them out once (same disk: instant)
function moveOldCache(from, to) {
  try {
    if (!fs.existsSync(from) || fs.existsSync(to)) return;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  } catch { /* another disk or busy: the cache is simply rebuilt */ }
}

module.exports = { extractPages, extractPagesHere, PdfCache, MAX_PDF_BYTES, moveOldCache, loadPdfjs, LIMITS };
