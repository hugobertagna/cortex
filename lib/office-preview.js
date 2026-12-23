// The faithful preview of an Excel or PowerPoint file: the file converted to PDF (Excel / PowerPoint, or LibreOffice: see
// office-pdf.js), shown by the page like any PDF. The PDFs are kept in a cache of this PC, out of the vault
// (<CORTEX_DATA_DIR or ~/.cortex/data>/previews): the vault stays the same on every PC.
//   key of the current file: sha1(path | mtimeMs | size); key of a version of the history: the sha1 of its bytes.
//   cache file: <key>.<method>.pdf (the method says which program made it, also after a restart).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFile } = require('./replace-file');
const crypto = require('crypto');
const officePdf = require('./office-pdf');

const dataDir = () => process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
const KEY_RE = /^[0-9a-f]{16,64}$/;
const NAME_RE = /^([0-9a-f]{16,64})\.([a-z]+)\.pdf$/;
const PART_MAX_AGE = 10 * 60 * 1000; // a half-written file left by a stopped server

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
// the key of the file as it is now (stat only: never a read)
function fileKey(file) {
  const st = fs.statSync(file);
  return sha1(path.resolve(file) + '|' + st.mtimeMs + '|' + st.size);
}

class PreviewCache {
  constructor({ dir = path.join(dataDir(), 'previews'), convert = (src, dest) => officePdf.toPdf(src, dest), maxFiles = 60, maxBytes = 500 * 1024 * 1024 } = {}) {
    Object.assign(this, { dir, convert, maxFiles, maxBytes });
    this.running = new Map(); // key -> promise of the conversion: two requests of one key share it
  }

  // { pdf: path of the PDF in the cache, method: 'excel' | 'powerpoint' | 'word' | 'libreoffice' }
  get(file, key) {
    key = String(key || '');
    if (!KEY_RE.test(key)) return Promise.reject(new Error("Clé d'aperçu invalide"));
    const hit = this._find(key);
    if (hit) return Promise.resolve(hit);
    if (!this.running.has(key)) {
      const job = this._make(file, key);
      this.running.set(key, job);
      const done = () => { if (this.running.get(key) === job) this.running.delete(key); };
      job.then(done, done);
    }
    return this.running.get(key);
  }

  _find(key) {
    let names;
    try { names = fs.readdirSync(this.dir); } catch { return null; }
    for (const name of names) {
      const m = NAME_RE.exec(name);
      if (!m || m[1] !== key) continue;
      const pdf = path.join(this.dir, name);
      try { const now = new Date(); fs.utimesSync(pdf, now, now); } catch { continue; } // served again: no longer the oldest
      return { pdf, method: m[2] };
    }
    return null;
  }

  async _make(file, key) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-preview-'));
    try {
      // a stable copy, converted in a folder of Cortex: Excel or Claude may write the original meanwhile, and the
      // converter deletes its destination first (never a file of the vault or of the cache)
      const src = path.join(tmp, path.basename(file));
      const dest = path.join(tmp, 'apercu.pdf');
      fs.copyFileSync(file, src);
      const method = String(await this.convert(src, dest));
      if (!/^[a-z]+$/.test(method)) throw new Error('Programme de conversion inconnu : ' + method);
      const head = Buffer.alloc(5);
      const fd = fs.openSync(dest, 'r');
      try { fs.readSync(fd, head, 0, 5, 0); } finally { fs.closeSync(fd); }
      if (head.toString('latin1') !== '%PDF-') throw new Error("Le PDF de l'aperçu n'est pas valide");
      fs.mkdirSync(this.dir, { recursive: true });
      const pdf = path.join(this.dir, key + '.' + method + '.pdf');
      const part = pdf + '.' + process.pid + '.part';
      fs.copyFileSync(dest, part); // copy: the temp folder may be on another drive
      replaceFile(part, pdf); // whole or absent: a reader never sees half a PDF
      this._prune(pdf);
      return { pdf, method };
    } finally { officePdf.rmQuiet(tmp); }
  }

  // beyond maxFiles or maxBytes, the oldest go (by last use); the PDF just made always stays
  _prune(keep) {
    let names;
    try { names = fs.readdirSync(this.dir); } catch { return; }
    const files = [];
    for (const name of names) {
      const full = path.join(this.dir, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (name.endsWith('.part')) { if (Date.now() - st.mtimeMs > PART_MAX_AGE) fs.rmSync(full, { force: true }); continue; }
      if (NAME_RE.test(name)) files.push({ full, mtime: st.mtimeMs, size: st.size });
    }
    files.sort((a, b) => (b.full === keep) - (a.full === keep) || b.mtime - a.mtime);
    let count = 0;
    let bytes = 0;
    for (const f of files) {
      count++; bytes += f.size;
      if (f.full !== keep && (count > this.maxFiles || bytes > this.maxBytes)) {
        try { fs.rmSync(f.full, { force: true }); } catch { /* in use: next time */ }
      }
    }
  }
}

// the preview of the file as it is now. It changed during the conversion (Claude, Excel): one more try with its new
// key, then the preview obtained (a file that keeps changing still gets one)
async function previewFile(cache, file) {
  const key = fileKey(file);
  const got = await cache.get(file, key);
  const now = fileKey(file);
  return now === key ? got : cache.get(file, now);
}

module.exports = { PreviewCache, fileKey, previewFile };
