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

// -> { pages: string[], numPages }
async function extractPages(file) {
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

module.exports = { extractPages, PdfCache, MAX_PDF_BYTES, moveOldCache, loadPdfjs };
