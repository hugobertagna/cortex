// Cortex vault core: scans a folder of Markdown notes, extracts [[wikilinks]], #tags and
// frontmatter, and builds the link graph. Shared by the web server and the MCP server.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { extractPages, PdfCache, MAX_PDF_BYTES } = require('./pdf');
const { History } = require('./history');
const { extractDoc, isDoc, MAX_DOC_BYTES, ext: extOf } = require('./docs');
const { CloudCheck } = require('./cloud');
const { loadItems, dataDir } = require('./items');
const { isCloudPath, allowRoots } = require('./places');
const { resolveMount, cloudRoots, thisMachine, confirmedMounts, confirmMounts, confirmMount, isConfirmed, mountKey, takeJustPlugged, unsafeSharedPath } = require('./machine');
const { search: searchNotes } = require('./search');
const { explain: explainError } = require('../public/errors.js');
const { winSafeName, winNameProblem } = require('./names');
const ocr = require('./ocr'); // text recognized on this PC (scanned PDFs, pictures): a cache outside the vault, read here

const FILE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.pdf']);

const IGNORED_DIRS = new Set(['node_modules', '_brain', 'vendor', 'dist', 'build', 'venv', 'site-packages', '__pycache__', 'bower_components', 'target']);
const MAX_MOUNT_FILE = 1.5 * 1024 * 1024; // skip giant generated markdown in mounted folders
// a whole disk or a big drive can be plugged in: system folders are never walked, and one source
// stops at these limits (the user is told to pick more precise folders)
const SYSTEM_DIRS = new Set(['appdata', '$recycle.bin', 'system volume information', 'onedrivetemp', 'recycler', 'config.msi', 'msocache']);
const DISK_ROOT_DIRS = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'recovery', 'perflogs', 'drivers', 'intel', 'amd', 'nvidia', 'windows.old', '$windows.~bt', '$windows.~ws', '$winreagent', 'esd', 'msys64', 'cygwin64']);
const MAX_MOUNT_NOTES = Number(process.env.CORTEX_MAX_MOUNT_NOTES) || 30000; // env: tests only
const MAX_MOUNT_DIRS = 60000;
const MAX_OTHER_FILES = 20000; // names of the other files of a PC's own sources (shared catalogue)
const CONFIG_FILE = '.cortex.json';

// "targets/*/src" matches that folder and everything below it; "**" crosses folders.
function globToRe(glob) {
  const g = String(glob).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const body = g.split('**').map((part) => part
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')).join('.*');
  return new RegExp('^' + body + '(/|$)', 'i');
}
const SPECIAL_FILES = new Set(['claude.md', 'agents.md']);
// The links of a note, found in one pass (a synced note of 120 KB of « [[ » took 44 s with the patterns used before,
// which went over the rest of the note again for each « [[ »). Same links as those patterns found:
//   [[target#heading|alias]] and ![[embed]]: no « ] » nor line break inside, the target not starting with # or |;
//   [text](file.md): the text up to the first « ] », then a target without « ) » nor space, ending in « .md ».
// -> [{ embed, target }] and the targets of the Markdown links
// Each search below only moves forward (the next « ] », the next line break, the end of a target): linear time.
function wikiLinks(s) {
  const out = [];
  let close = -1; // the first « ] » at or after p + 2
  let nl = -1; // the first line break at or after p + 2 (s.length: none)
  let from = 0; // the end of the last link
  for (let p = s.indexOf('[['); p >= 0; p = s.indexOf('[[', p + 1)) {
    if (close < p + 2) close = s.indexOf(']', p + 2);
    if (close < 0) break; // no « ] » left: no link left
    if (nl < p + 2) { nl = s.indexOf('\n', p + 2); if (nl < 0) nl = s.length; }
    if (nl < close || s[close + 1] !== ']' || close === p + 2 || s[p + 2] === '#' || s[p + 2] === '|') continue;
    out.push({ embed: p - 1 >= from && s[p - 1] === '!', target: s.slice(p + 2, close).split(/[|#]/, 1)[0] });
    from = close + 2;
    p = close + 1;
  }
  return out;
}
function mdLinks(s) {
  const out = [];
  let close = -1; // the first « ] » at or after p + 1
  let stop = -1; // the first « ) » or space at or after close + 2
  let failed = -1; // a « ] » already looked at, that ends no link
  for (let p = s.indexOf('['); p >= 0; p = s.indexOf('[', p + 1)) {
    if (close < p + 1) close = s.indexOf(']', p + 1);
    if (close < 0) break;
    if (close === failed) continue; // the same « ] »: the same answer
    if (s[close + 1] !== '(') { failed = close; continue; }
    if (stop < close + 2) { stop = close + 2; while (stop < s.length && s[stop] !== ')' && !/\s/.test(s[stop])) stop++; }
    const target = s.slice(close + 2, stop);
    if (s[stop] === ')' && target.length > 3 && target.endsWith('.md')) { out.push(target); p = stop; } else failed = close;
  }
  return out;
}
const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

const TRASH_META = '.trash.json'; // beside a deleted file: where it was (see remove)
const TRASH_SINCE = Date.UTC(2020, 0, 1); // « <time>_<name> » of an older Cortex: a plausible time only (not an ISBN, not a Zettelkasten id)
const TRASH_NOISE = /^(?:\.|desktop\.ini$|thumbs\.db$)/i; // never an item of the trash (written by Windows, macOS, a sync)
// rename, or copy then delete when the two places are on two disks (a plugged folder behind a junction)
function moveFile(from, to) {
  try { fs.renameSync(from, to); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    fs.unlinkSync(from);
  }
}

const toPosix = (p) => p.split(path.sep).join('/');
const isLimit = (e) => e?.code === 'CORTEX_LIMIT'; // a file over a limit of lib/ooxml.js or lib/pdf.js
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
// full is base or inside it (a disk root like C:\ already ends with the separator)
const within = (full, base) => full === base || full.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
const norm = (s) => s.trim().toLowerCase().replace(/\.md$/i, '');

function parseFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: content };
  const data = {};
  let lastKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && lastKey) {
      if (!Array.isArray(data[lastKey])) data[lastKey] = data[lastKey] ? [data[lastKey]] : [];
      data[lastKey].push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^([\w\-. ]+):\s*(.*)$/);
    if (!kv) continue;
    lastKey = kv[1].trim();
    let v = kv[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) {
      data[lastKey] = v.slice(1, -1).split(',').map((x) => unquote(x.trim())).filter(Boolean);
    } else {
      data[lastKey] = unquote(v);
    }
  }
  return { data, body: content.slice(m[0].length) };
}
const unquote = (s) => s.replace(/^["']|["']$/g, '');

// what the assistant is told of the pages of a PDF read by text recognition
const ocrSaid = (pages, limited) => `Pages ${pages.join(', ')} : texte reconnu sur ce PC (reconnaissance de caractères d'un scan), peut contenir des erreurs : vérifie un nom ou un chiffre important.${limited ? ` Seules les ${limited} premières pages sans texte ont été reconnues.` : ''}`;

function stripCode(text) {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/~~~[\s\S]*?~~~/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

class Vault {
  constructor(root) {
    this.root = path.resolve(root);
    this.notes = new Map(); // id -> note
    fs.mkdirSync(this.root, { recursive: true });
    this.history = new History(this.root);
    this.items = new Map(); // mails and calendar events: searchable, readable, but not notes (lib/items.js)
    this.remote = new Map(); // files of the user's other PCs (lib/catalogue.js): searchable, not here
    this.loadConfig();
  }

  // ---------- items (mails, events) next to the notes ----------
  *searchable() { yield* this.notes.values(); yield* this.items.values(); yield* this.remote.values(); }
  getAny(id) { return this.notes.get(id) || this.items.get(id) || this.remote.get(id) || null; }
  reloadItems() { try { return loadItems(this); } catch (e) { console.error('items:', e.message); return false; } }

  // ---------- mounted folders ----------
  // <vault>/.cortex.json: { "mounts": [{ "name": "@Cours", "path": "C:/...", "exclude": ["archives/*"], "label": "Cours", "pdf": true, "hidden": false }] }
  // A mounted folder shows up in the vault as "<name>/..." but its files stay where they are.
  loadConfig() {
    // "at" says where it is on any PC (lib/machine.js); sources that are not on this PC (another PC's
    // disk, a OneDrive not signed in here) are listed in this.away instead.
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(path.join(this.root, CONFIG_FILE), 'utf8')); } catch { /* no config */ }
    this.away = [];
    const list = (Array.isArray(cfg.mounts) ? cfg.mounts : []).filter((m) => m && typeof m === 'object' && m.name && (m.path || m.at));
    const me = thisMachine().id;
    const ownPath = (m) => (!m.at ? String(m.path || '') : m.at.machine === me ? String(m.at.path || '') : null); // a path of this PC, or null
    const sameKey = (p) => path.resolve(p).toLowerCase();
    const trusted = this._trustedMounts(list, ownPath);
    this.mounts = list.map((m, i) => {
      const name = String(m.name).replace(/[\\/]/g, '-');
      const away = (r) => { this.away.push({ name, label: m.label ? String(m.label) : null, at: m.at || null, ...r }); return null; };
      // a name without « @ » would take the notes of the folder of notes of the same name (« Journal/… »)
      if (!name.startsWith('@')) return away({ status: 'refused', path: null, where: String(m.at?.path || m.path || ''), reason: 'nom sans « @ »' });
      // a folder of this PC only (or an old absolute path): read only if this PC's user plugged it in (lib/machine.js)
      const where = ownPath(m);
      if (where !== null) {
        const full = path.resolve(where);
        if (!isConfirmed(trusted, name, full)) {
          // just plugged in by this PC's user (addMount of server.js writes it at the end of the list)
          const last = !list.slice(i + 1).some((x) => ownPath(x) !== null && sameKey(ownPath(x)) === sameKey(full));
          if (m.at && last && !unsafeSharedPath(where) && takeJustPlugged(full)) {
            try { confirmMount(this.root, name, full); } catch { /* data folder read-only: for this run only */ }
            trusted.add(mountKey(name, full));
          } else {
            const why = unsafeSharedPath(where); // never looked at: a network share would get this PC's login
            if (why) return away({ status: 'refused', path: null, where, reason: why });
            return away(isDir(full) ? { status: 'proposed', path: null, where } : { status: 'missing', path: null, where });
          }
        }
      }
      const r = resolveMount(m);
      if (r.status !== 'ok') return away(r);
      return { ...m, path: r.path };
    }).filter(Boolean).map((m) => ({
      name: String(m.name).replace(/[\\/]/g, '-'),
      path: m.path,
      at: m.at || null,
      local: !m.at?.cloud, // only on this PC (a disk, Téléchargements...), not in a shared cloud drive
      exclude: (Array.isArray(m.exclude) ? m.exclude : []).map(globToRe),
      pdf: m.pdf !== false, // "pdf": false in .cortex.json keeps that source's PDFs out of the brain
      docs: m.docs !== false, // "docs": false keeps its Word / Excel / PowerPoint / text files out
      images: m.images !== false, // "images": false: its pictures are never read by text recognition (lib/ocr.js)
      label: m.label ? String(m.label) : null, // display name in the explorer
      hidden: m.hidden === true, // still in the brain and the search, not listed in the explorer
    }));
    allowRoots(this.mounts.map((m) => m.path)); // its sub-folders can be browsed in « Dossiers branchés » (lib/places.js)
    return this.mounts;
  }

  // The folders of this PC confirmed for this folder of notes (lib/machine.js), a Set. The first time this version
  // reads a folder of notes Cortex already used on this PC (its data folder is there), the folders of this PC it
  // lists in the shared form ({ at: { machine } }) are the ones its user plugged in: confirmed, nothing changes for
  // them. An old absolute path ({ path }) never is, nor a network share, nor a folder of notes new to this PC.
  _trustedMounts(list, ownPath) {
    try { const set = confirmedMounts(this.root); if (set) return set; } catch { /* unreadable: as if none */ }
    let known = false;
    try { known = fs.existsSync(dataDir(this.root)); } catch { /* no data folder */ }
    const pairs = !known ? [] : list.filter((m) => {
      const p = m.at ? ownPath(m) : null;
      if (p === null || !String(m.name).startsWith('@')) return false;
      const why = unsafeSharedPath(p);
      return (!why || why === "racine d'un disque") && isDir(path.resolve(p));
    }).map((m) => [String(m.name).replace(/[\\/]/g, '-'), path.resolve(ownPath(m))]);
    try { return confirmMounts(this.root, pairs); } catch { return new Set(pairs.map(([n, f]) => mountKey(n, f))); }
  }

  // ---------- PDFs ----------
  // A PDF is a note of kind "pdf": id keeps the ".pdf" extension, content = extracted text
  // (filled asynchronously, cached on this PC, lib/pdf.js). onPdfText(id) is called when text arrives.
  _loadPdf(full) {
    let st;
    try { st = fs.statSync(full); } catch { return null; }
    if (st.size > MAX_PDF_BYTES) return null;
    const id = this.toId(full);
    const name = path.basename(full);
    const folder = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
    const note = {
      id, path: id, name, title: name, heading: null, folder, kind: 'pdf', isTemplate: false,
      frontmatter: {}, tags: ['pdf'], links: [], embeds: [], content: '', pages: [], numPages: null,
      mtime: st.mtimeMs, size: st.size, words: 0, file: full, source: this._mountFor(full)?.path || null,
      textStatus: 'pending',
    };
    this.pdfCache = this.pdfCache || new PdfCache(this.root);
    const cached = this.pdfCache.get(full, st);
    if (cached) this._applyPdfText(note, cached);
    else this._queuePdf(note);
    this.notes.set(id, note);
    this._ver = (this._ver || 0) + 1;
    return note;
  }

  // ---------- documents (Word, Excel, PowerPoint, LibreOffice, .txt/.csv) ----------
  // Like a PDF: a note of kind "doc", id keeps the extension, content = extracted text (cached on this PC).
  _loadDoc(full) {
    let st;
    try { st = fs.statSync(full); } catch { return null; }
    if (st.size > MAX_DOC_BYTES) return null;
    const id = this.toId(full);
    const name = path.basename(full);
    const folder = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
    const docType = extOf(full).slice(1);
    const note = {
      id, path: id, name, title: name, heading: null, folder, kind: 'doc', docType, isTemplate: false,
      frontmatter: {}, tags: [docType], links: [], embeds: [], content: '',
      mtime: st.mtimeMs, size: st.size, words: 0, file: full, source: this._mountFor(full)?.path || null,
      textStatus: 'pending',
    };
    this.docCache = this.docCache || new PdfCache(this.root, 'docs');
    const cached = this.docCache.get(full, st);
    if (cached) this._applyDocText(note, cached);
    else this._queuePdf(note);
    this.notes.set(id, note);
    this._ver = (this._ver || 0) + 1;
    return note;
  }

  _applyDocText(note, { text = '', error = null }) {
    note.content = text;
    note.words = text.split(/\s+/).filter(Boolean).length;
    note.textStatus = error ? 'error' : note.words ? 'ok' : 'empty';
    note.textError = error ? explainError(error).message : error; // « Invalid PDF structure » -> « Ce PDF est abîmé… »
  }

  // any file the brain reads: Markdown note, PDF or document (null if it is none of them)
  _loadFile(full) {
    // a note in a OneDrive / Google Drive... source may be online only: checked before it is read
    if (/\.md$/i.test(full)) return this._mountFor(full) && isCloudPath(full) ? this._loadMdLater(full) : this._load(full);
    if (/\.pdf$/i.test(full)) return this._loadPdf(full);
    if (isDoc(full)) return this._loadDoc(full);
    if (ocr.isImage(full)) return this._loadImage(full);
    return null;
  }

  // ---------- pictures (text recognition, lib/ocr.js) ----------
  // A picture of the notes folder or of a plugged folder (png, jpg, webp) joins the brain once its text is
  // recognized on this PC, and only if it has some: a note of kind "doc" (id keeps the extension, docType = png...),
  // ocr.image set. Until then it waits in this.ocrImages (file -> size) for the pass of lib/ocr.js; a picture
  // without text stays out (a holiday photo is not a note). Nothing is read here: what is known comes from the
  // cache of this PC, by the file's size and date.
  _loadImage(full) {
    this.ocrImages = this.ocrImages || new Map();
    let st;
    try { st = fs.statSync(full); } catch { this.ocrImages.delete(full); return null; }
    if (!st.isFile() || st.size < 1024) return null;
    const rec = ocr.store.lookup(full, st);
    if (!rec) {
      const id = this.toId(full);
      if (this.notes.get(id)?.ocr?.image && this.notes.delete(id)) this._ver = (this._ver || 0) + 1; // changed: read again
      if (st.size <= ocr.LIMITS.MAX_IMAGE_BYTES && (this.ocrImages.has(full) || this.ocrImages.size < ocr.LIMITS.MAX_IMAGES)) this.ocrImages.set(full, st.size);
      return null;
    }
    this.ocrImages.delete(full);
    return this._imageNote(full, st, rec);
  }

  _imageNote(full, st, rec) {
    const id = this.toId(full);
    const text = String(rec.text || '').trim();
    const words = text.split(/\s+/).filter(Boolean).length;
    if (!words) { if (this.notes.delete(id)) this._ver = (this._ver || 0) + 1; return null; }
    const name = path.basename(full);
    const docType = extOf(full).slice(1);
    const note = {
      id, path: id, name, title: name, heading: null, folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '', kind: 'doc', docType, isTemplate: false,
      frontmatter: {}, tags: ['image'], links: [], embeds: [], content: text, mtime: st.mtimeMs, size: st.size, words,
      file: full, source: this._mountFor(full)?.path || null, textStatus: 'ok', ocr: { image: true },
    };
    this.notes.set(id, note);
    this._ver = (this._ver || 0) + 1;
    return note;
  }

  // text has just been recognized for this file (lib/ocr.js): the PDF's blank pages take it, a picture becomes a note
  applyOcr(full, rec) {
    let note = null;
    if (rec.kind === 'image') {
      this.ocrImages?.delete(full);
      let st;
      try { st = fs.statSync(full); } catch { return null; }
      note = this._imageNote(full, st, rec);
    } else {
      const n = this.notes.get(this.toId(full));
      if (!n || n.kind !== 'pdf' || n.file !== full) return null;
      this._mergeOcr(n, rec);
      this._ver = (this._ver || 0) + 1;
      note = n;
    }
    this.onPdfText?.(this.toId(full));
    return note;
  }

  // the pages of a PDF without text of their own take the recognized text; what the PDF itself holds is kept aside
  // (ocrBase), for what Cortex writes in the vault (hubs, _brain): the same on every PC, with or without recognition
  _mergeOcr(note, rec) {
    const pages = note.pages.slice();
    const got = [];
    for (const [k, t] of Object.entries(rec.pages || {})) {
      const i = Number(k) - 1;
      const text = String(t || '').trim();
      if (i >= 0 && i < pages.length && text && ocr.blankPages([pages[i]]).length) { pages[i] = text; got.push(i + 1); }
    }
    note.ocr = { pages: got.sort((a, b) => a - b), limited: rec.limited || null };
    if (!got.length) return;
    note.ocrBase = { content: note.content, words: note.words };
    note.pages = pages;
    note.content = pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join('\n\n');
    note.words = pages.join(' ').split(/\s+/).filter(Boolean).length;
    note.textStatus = note.words ? 'ok' : 'empty';
  }

  // what a note holds of its own, without the text recognized on this PC: what Cortex writes in the vault uses this
  ownText(n) { return n.ocrBase ? n.ocrBase.content : n.content; }
  ownWords(n) { return n.ocrBase ? n.ocrBase.words : n.words; }
  sharedNote(n) { return !n.ocr?.image; }

  // a Markdown note of a cloud source: a placeholder until the background queue has checked that the
  // file is really on the PC (then it is read normally) or online only (then it waits for the user)
  _loadMdLater(full) {
    let st;
    try { st = fs.statSync(full); } catch { return null; }
    const id = this.toId(full);
    const prev = this.notes.get(id);
    if (prev && !prev.textStatus && prev.mtime === st.mtimeMs) return prev; // already read, unchanged
    const name = id.split('/').pop();
    const note = {
      id, path: id + '.md', name, title: name, heading: null, folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '',
      kind: 'md', isTemplate: false, frontmatter: {}, tags: [], links: [], embeds: [], content: '', mtime: st.mtimeMs, words: 0,
      file: full, source: this._mountFor(full)?.path || null, textStatus: 'pending',
    };
    this.notes.set(id, note);
    this._ver = (this._ver || 0) + 1;
    this._queuePdf(note);
    return note;
  }

  // read an online-only file anyway (Windows downloads it): asked by the user
  readCloudFile(id) {
    const n = this.notes.get(id);
    if (!n || (n.kind !== 'pdf' && n.kind !== 'doc' && !(n.kind === 'md' && n.textStatus))) throw new Error('Pas un fichier en ligne');
    n.textStatus = 'pending';
    n.forceRead = true;
    this.cloudCheck().allow?.(n.file); // on a Google Drive disk, nothing else tells that this file may now be read
    this._queuePdf(n);
    return n;
  }

  // one check of the online-only files for the whole vault; what the user asked to read is kept on this PC
  cloudCheck() {
    if (!this.cloud) this.cloud = new CloudCheck({ store: path.join(require('./items').dataDir(this.root), 'cloud-read.json') });
    return this.cloud;
  }

  // Cortex has just written this file itself: it must not become « en ligne uniquement » for that
  // (the check keeps it only where nothing else tells it: a Google Drive disk)
  _cloudAllow(full) { this.cloudCheck().wrote?.(full); }

  _applyPdfText(note, { pages = [], error = null }) {
    note.pages = pages;
    note.numPages = pages.length || null;
    note.content = pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join('\n\n');
    note.words = pages.join(' ').split(/\s+/).filter(Boolean).length;
    note.textStatus = error ? 'error' : note.words ? 'ok' : 'empty'; // empty = scanned PDF (images only)
    note.textError = error ? explainError(error).message : error; // « Invalid PDF structure » -> « Ce PDF est abîmé… »
    delete note.ocr; delete note.ocrBase;
    // pages without text: the text recognized on this PC for this very file, if any (lib/ocr.js; nothing is read here)
    if (!error && note.file && ocr.blankPages(pages).length) {
      const rec = ocr.store.lookup(note.file, { size: note.size, mtimeMs: note.mtime });
      if (rec && rec.kind === 'pdf') this._mergeOcr(note, rec);
    }
  }

  // One background queue extracts the text of PDFs and documents, one file at a time.
  // Online-only files (OneDrive, Google Drive... placeholders) are skipped unless asked: reading
  // them would make Windows download them. Their attributes are checked in batches (lib/cloud.js).
  _queuePdf(note) {
    this.pdfQueue = this.pdfQueue || [];
    if (this.pdfQueue.some((n) => n.file === note.file)) return;
    if (!note.forceRead) note._cloud = this.cloudCheck().isCloudOnly(note.file); // batched with the others queued now
    this.pdfQueue.push(note);
    if (this.pdfWorking) return;
    this.pdfWorking = true;
    const next = async () => {
      const n = this.pdfQueue.shift();
      if (!n) { this.pdfWorking = false; this.onPdfBatchDone?.(); return; }
      const isPdfFile = n.kind === 'pdf';
      if (n.kind === 'md') {
        const cloud = !n.forceRead && await n._cloud;
        const live = this.notes.get(n.id);
        if (live && live.file === n.file && live.textStatus) {
          if (cloud) { live.textStatus = 'cloud'; this._ver = (this._ver || 0) + 1; }
          else this._load(n.file); // on the PC: a normal note
          this.onPdfText?.(n.id);
        }
        setImmediate(next);
        return;
      }
      let result;
      if (!n.forceRead && await n._cloud) {
        result = { cloud: true };
      } else {
        try { result = isPdfFile ? await extractPages(n.file) : extractDoc(n.file); }
        catch (e) {
          result = { ...(isPdfFile ? { pages: [] } : { text: '' }), error: e.message, ...(isLimit(e) ? { limit: true } : {}) };
          if (isPdfFile && !result.limit) console.error('pdf extract failed:', n.file, e.stack || e.message);
        }
        // errors are retried at the next start instead of being cached; not a file over a limit (a zip or PDF bomb,
        // lib/ooxml.js, lib/pdf.js): it would cost every start the same, it waits until the file changes
        if (!result.error || result.limit) {
          try { (isPdfFile ? this.pdfCache : this.docCache).set(n.file, fs.statSync(n.file), result); } catch { /* file gone */ }
        }
      }
      const live = this.notes.get(n.id);
      if (live && live.file === n.file) {
        if (result.cloud) { live.textStatus = 'cloud'; live.content = ''; live.words = 0; }
        else if (isPdfFile) this._applyPdfText(live, result);
        else this._applyDocText(live, result);
        delete live.forceRead;
        this._ver = (this._ver || 0) + 1;
        this.onPdfText?.(live.id);
      }
      setImmediate(next);
    };
    setImmediate(next);
  }

  // What an AI gets when it reads a PDF: a page range of text, never silently cut.
  pdfView(n, { page_from, page_to } = {}, maxChars = 80000) {
    const total = n.numPages || n.pages.length || 0;
    const base = { id: n.id, kind: 'pdf', file: n.file, numPages: total, textStatus: n.textStatus, backlinks: this.backlinks(n.id).map((b) => b.id) };
    if (n.textStatus === 'pending') return { ...base, note: 'Extraction du texte en cours, réessaie dans quelques secondes.' };
    if (n.textStatus === 'cloud') return { ...base, note: "Fichier « en ligne uniquement » (OneDrive, Google Drive…) : Cortex ne l'a pas téléchargé. L'utilisateur peut cliquer « Lire ce fichier » dans Cortex (seule façon pour un fichier Google Drive), ou, pour OneDrive, choisir « Toujours conserver sur cet appareil » dans l'Explorateur Windows." };
    if (n.textStatus !== 'ok') {
      return { ...base, note: 'PDF sans texte exploitable (probablement scanné / images). Lis le fichier directement avec l\'outil Read sur "file" (paramètre pages pour les gros PDF), si disponible.' + (n.ocr ? '' : ' La reconnaissance du texte de Cortex ne l\'a pas encore lu : l\'utilisateur peut cliquer « Reconnaître le texte » sur ce PDF.') };
    }
    const recognized = new Set(n.ocr?.pages || []);
    const from = Math.max(1, Number(page_from) || 1);
    const to = Math.min(total, Number(page_to) || total);
    let text = '';
    let last = from - 1;
    for (let p = from; p <= to; p++) {
      const chunk = `--- page ${p}${recognized.has(p) ? ' (texte reconnu, peut contenir des erreurs)' : ''} ---\n${n.pages[p - 1] || ''}\n\n`;
      if (text.length + chunk.length > maxChars && p > from) break;
      text += chunk;
      last = p;
    }
    const more = last < to ? `Pages ${from}-${last} sur ${total} (limite de taille). Pour la suite, rappelle read_note avec page_from=${last + 1}.` : null;
    const ocrNote = recognized.size ? ocrSaid([...recognized], n.ocr.limited) : null;
    const said = [ocrNote, more].filter(Boolean).join(' ');
    return { ...base, pages: `${from}-${last}`, content: text, ...(recognized.size ? { recognized: [...recognized] } : {}), ...(said ? { note: said } : {}) };
  }

  // What an AI gets when it reads a document (Word, Excel, PowerPoint...): its text, in parts if long.
  docView(n, { offset = 0 } = {}, maxChars = 80000) {
    if (n.kind === 'remote') return { id: n.id, kind: 'remote', machine: n.remote.machine, path: n.remote.path, content: n.content, note: `Ce fichier n'est pas sur ce PC : il est sur l'autre PC de l'utilisateur « ${n.remote.machine} », à ${n.remote.path}. Cortex n'en connaît que le nom, le dossier et le début du texte. Dis à l'utilisateur où il se trouve.` };
    const base = { id: n.id, kind: 'doc', type: n.docType, file: n.file, textStatus: n.textStatus, backlinks: this.backlinks(n.id).map((b) => b.id) };
    if (n.textStatus === 'pending') return { ...base, note: 'Extraction du texte en cours, réessaie dans quelques secondes.' };
    if (n.textStatus === 'cloud') return { ...base, note: "Fichier « en ligne uniquement » (OneDrive, Google Drive…) : Cortex ne l'a pas téléchargé. L'utilisateur peut cliquer « Lire ce fichier » dans Cortex (seule façon pour un fichier Google Drive), ou, pour OneDrive, choisir « Toujours conserver sur cet appareil » dans l'Explorateur Windows." };
    if (n.textStatus === 'error') return { ...base, note: 'Document illisible : ' + (n.textError || 'erreur inconnue') };
    const from = Math.max(0, Number(offset) || 0);
    const content = n.content.slice(from, from + maxChars);
    const end = from + content.length;
    const said = [
      n.ocr?.image ? 'Image : texte reconnu sur ce PC (reconnaissance de caractères), peut contenir des erreurs. Pour voir l\'image elle-même, ouvre "file" avec l\'outil Read, si disponible.' : null,
      end < n.content.length ? `Caractères ${from}-${end} sur ${n.content.length}. Pour la suite, rappelle read_note avec offset=${end}.` : null,
    ].filter(Boolean).join(' ');
    return { ...base, ...(n.ocr?.image ? { recognized: true } : {}), content, ...(said ? { note: said } : {}) };
  }

  // ---------- files referenced by notes (images, PDFs) ----------
  // Notes from other places (Obsidian, courses...) reference files relative to THEIR folder, or by
  // bare name (Obsidian ![[image.png]]). Resolve against the note's real folder, then its source root,
  // then by file name anywhere in that source. Only files inside the vault or a mounted source.
  allowedFile(full) {
    const roots = [this.root, ...this.mounts.map((x) => x.path)];
    return FILE_EXT.has(path.extname(full).toLowerCase()) && roots.some((r) => within(full, r)) && this.containedReal(full);
  }

  // Is this path, links and junctions followed, still in the folder of notes or a plugged folder? A link inside one
  // (« Photos » -> C:\Users\me, a junction in a plugged folder) must not take a read or a write elsewhere. Only the
  // final path is resolved (the nearest folder that exists, for a file about to be written); a dangling link is
  // refused (writing through it would create its target). For the files served by server.js (/file/) too.
  containedReal(full) {
    let p = path.resolve(String(full));
    let real = null;
    for (let i = 0; i < 64 && real === null; i++) {
      try { real = fs.realpathSync.native(p); } catch (e) {
        if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return false;
        try { fs.lstatSync(p); return false; } catch { /* really absent: its folder */ }
        const up = path.dirname(p);
        if (up === p) return false;
        p = up;
      }
    }
    if (real === null) return false;
    const key = [this.root, ...this.mounts.map((m) => m.path)].join('\n');
    if (this._realRoots?.key !== key) {
      const roots = [];
      for (const r of key.split('\n')) { try { roots.push(fs.realpathSync.native(r)); } catch { /* not there now */ } }
      this._realRoots = { key, roots };
    }
    const lc = process.platform === 'win32' || process.platform === 'darwin' ? (s) => s.toLowerCase() : (s) => s;
    return this._realRoots.roots.some((r) => within(lc(real), lc(r)));
  }

  _findByName(base, name) {
    const key = name.toLowerCase();
    this._nameIndex = this._nameIndex || new Map();
    let idx = this._nameIndex.get(base);
    if (!idx || (!idx.map.has(key) && Date.now() - idx.at > 60e3)) {
      const map = new Map();
      const walk = (dir, depth) => {
        if (depth > 12) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '_brain') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (!this.isIgnored(full)) walk(full, depth + 1); } else if (FILE_EXT.has(path.extname(e.name).toLowerCase()) && !map.has(e.name.toLowerCase())) map.set(e.name.toLowerCase(), full);
        }
      };
      walk(base, 0);
      idx = { at: Date.now(), map };
      this._nameIndex.set(base, idx);
    }
    return idx.map.get(key) || null;
  }

  // real folder of a note on disk (vault or mounted source)
  realPath(id) {
    const n = this.notes.get(id);
    if (n?.file) return n.file;
    try { return this.safePath(id); } catch { return null; }
  }

  resolveFile(fromId, src) {
    let s = String(src || '').split(/[?#]/)[0].replace(/\\/g, '/');
    try { s = decodeURIComponent(s); } catch { /* keep raw */ }
    if (!s || /^[a-z]+:/i.test(s)) return null;
    const head = String(fromId || '').split('/')[0];
    const base = this.mounts.find((x) => x.name === head)?.path || this.root;
    const real = fromId ? this.realPath(fromId) : null;
    const noteDir = real ? path.dirname(real) : base;
    const rel = s.replace(/^\/+/, '');
    const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
    const candidates = [
      ...(s.startsWith('/') ? [] : [path.resolve(noteDir, s)]), // "img/x.png", "../assets/x.png"
      path.join(base, rel), // "/assets/x.png" or Obsidian vault-relative "Attachments/x.png"
      path.join(this.root, rel),
    ];
    for (const c of candidates) if (this.allowedFile(c) && isFile(c)) return c;
    const byName = this._findByName(base, path.basename(s)) || (base !== this.root ? this._findByName(this.root, path.basename(s)) : null);
    return byName && this.allowedFile(byName) ? byName : null;
  }

  // images / PDFs a Markdown note shows, with their real paths (so an AI can open them)
  attachments(id) {
    const n = this.notes.get(id);
    if (!n || n.kind === 'pdf') return [];
    const refs = new Set();
    for (const t of n.embeds || []) if (FILE_EXT.has(path.extname(t).toLowerCase())) refs.add(t);
    for (const m of stripCode(n.content).matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) if (!/^[a-z]+:/i.test(m[1])) refs.add(m[1]);
    for (const m of stripCode(n.content).matchAll(/\[[^\]]*\]\(([^)\s]+\.pdf)\)/gi)) if (!/^[a-z]+:/i.test(m[1])) refs.add(m[1]);
    return [...refs].slice(0, 50).map((ref) => ({ ref, file: this.resolveFile(id, ref) }));
  }

  pdfProgress() {
    let total = 0; let pending = 0;
    for (const n of this.notes.values()) if (n.kind === 'pdf') { total++; if (n.textStatus === 'pending') pending++; }
    return { total, pending };
  }

  _mountFor(full) {
    // the vault's own files belong to the vault, even when a source contains the vault (e.g. a whole OneDrive)
    if (full === this.root || full.startsWith(this.root + path.sep)) return null;
    // sources may be nested (C:\ and the OneDrive inside it): a file belongs to the deepest one
    let best = null;
    for (const m of this.mounts) if (within(full, m.path) && (!best || m.path.length > best.path.length)) best = m;
    return best;
  }

  toId(full) {
    const m = this._mountFor(full);
    const rel = m ? m.name + '/' + toPosix(path.relative(m.path, full)) : toPosix(path.relative(this.root, full));
    return rel.replace(/\.md$/i, '');
  }

  // true when a file/folder inside a mount must be ignored (excluded pattern or dependency folder)
  isIgnored(full) {
    const m = this._mountFor(full);
    if (!m) return false;
    const rel = toPosix(path.relative(m.path, full));
    const segs = rel.split('/');
    if (segs.some((seg) => seg.startsWith('.') || IGNORED_DIRS.has(seg) || SYSTEM_DIRS.has(seg.toLowerCase()))) return true;
    if (/^[A-Za-z]:[\\/]?$/.test(m.path) && DISK_ROOT_DIRS.has(segs[0].toLowerCase())) return true; // C:\Windows, C:\Program Files...
    return m.exclude.some((re) => re.test(rel));
  }

  // ---------- scanning ----------
  scan() {
    this.notes.clear();
    const walk = (dir) => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!IGNORED_DIRS.has(e.name)) walk(full);
        } else if (e.isSymbolicLink() && !this.containedReal(full)) {
          continue; // a link to a file outside the folder of notes: not read
        } else if (e.name.toLowerCase().endsWith('.md')) {
          if (dir === this.root && SPECIAL_FILES.has(e.name.toLowerCase())) continue;
          this._load(full);
        } else if (e.name.toLowerCase().endsWith('.pdf')) {
          this._loadPdf(full);
        } else if (isDoc(e.name)) {
          this._loadDoc(full);
        } else if (ocr.isImage(e.name)) {
          this._loadImage(full);
        }
      }
    };
    this.ocrImages = new Map();
    walk(this.root);
    this.reloadItems();
    this.mountFiles = {};
    for (const m of this.mounts) {
      const stat = { notes: 0, dirs: 0, truncated: false };
      const others = m.local ? (this.mountFiles[m.name] = []) : null;
      // sources inside this one (a OneDrive inside C:\) are walked as their own source, not twice
      const inner = new Set(this.mounts.filter((o) => o !== m && o.path.length > m.path.length && within(o.path, m.path)).map((o) => o.path.toLowerCase()));
      const walkMount = (dir) => {
        if (stat.truncated) return;
        if (++stat.dirs > MAX_MOUNT_DIRS) { stat.truncated = true; return; }
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (stat.notes >= MAX_MOUNT_NOTES) { stat.truncated = true; return; }
          const full = path.join(dir, e.name);
          if (this.isIgnored(full) || full === this.root || full.startsWith(this.root + path.sep)) continue;
          if (inner.size && inner.has(full.toLowerCase())) continue;
          if (e.isDirectory()) walkMount(full);
          else if (e.isSymbolicLink()) {
            // Windows shows OneDrive's root folders as links (cloud reparse points): follow a link only
            // when it does not lead elsewhere; old redirections ("Mes documents", "Application Data")
            // would duplicate folders or loop
            try { if (fs.statSync(full).isDirectory() && fs.realpathSync.native(full).toLowerCase() === full.toLowerCase()) walkMount(full); } catch { /* broken link */ }
          } else if (e.name.toLowerCase().endsWith('.md')) {
            try { if (fs.statSync(full).size > MAX_MOUNT_FILE) continue; } catch { continue; }
            if (this._loadFile(full)) stat.notes++;
          } else if (m.pdf && e.name.toLowerCase().endsWith('.pdf')) {
            if (this._loadPdf(full)) stat.notes++;
          } else if (m.docs && isDoc(e.name)) {
            if (this._loadDoc(full)) stat.notes++;
          } else if (m.images && ocr.isImage(e.name) && this._loadImage(full)) {
            stat.notes++;
          } else if (others && others.length < MAX_OTHER_FILES && e.isFile() && !e.name.startsWith('~$')) {
            others.push(toPosix(path.relative(m.path, full)));
          }
        }
      };
      walkMount(m.path);
      this.mountStats = this.mountStats || {};
      this.mountStats[m.name] = stat;
    }
    return this;
  }

  _load(full) {
    try {
      const content = fs.readFileSync(full, 'utf8');
      const stat = fs.statSync(full);
      const note = this._parse(this.toId(full) + '.md', content, stat.mtimeMs);
      note.source = this._mountFor(full)?.path || null;
      this.notes.set(note.id, note);
      this._ver = (this._ver || 0) + 1;
      return note;
    } catch { return null; }
  }

  _parse(rel, content, mtime) {
    const id = rel.replace(/\.md$/i, '');
    const { data, body } = parseFrontmatter(content);
    const clean = stripCode(body);
    const links = [];
    const embeds = [];
    for (const l of wikiLinks(clean)) {
      const target = l.target.trim();
      if (target) (l.embed ? embeds : links).push(target);
    }
    for (const md of mdLinks(clean)) {
      if (!/^https?:/i.test(md)) { let t = md; try { t = decodeURIComponent(t); } catch { /* « 50%.md »: as written */ } links.push(t.replace(/^\.\//, '')); }
    }
    const tags = new Set();
    for (const m of clean.matchAll(TAG_RE)) tags.add(m[2].toLowerCase());
    let fmTags = data.tags || data.tag || [];
    if (typeof fmTags === 'string') fmTags = fmTags.split(/[,\s]+/);
    fmTags.filter(Boolean).forEach((t) => tags.add(String(t).replace(/^#/, '').toLowerCase()));
    const h1 = body.match(/^#\s+(.+)$/m);
    const folder = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
    return {
      id,
      path: rel,
      name: id.split('/').pop(),
      title: data.title || id.split('/').pop(),
      heading: h1 ? h1[1].trim() : null,
      folder,
      isTemplate: id.startsWith('_templates/'),
      frontmatter: data,
      tags: [...tags],
      links: [...new Set(links)],
      embeds: [...new Set(embeds)],
      content,
      mtime,
      words: body.split(/\s+/).filter(Boolean).length,
    };
  }

  // ---------- resolution ----------
  // Lookup tables for link resolution, rebuilt lazily whenever the set of notes changes.
  _index() {
    if (this._idx && this._idx.ver === this._ver && this._idx.size === this.notes.size) return this._idx;
    const byId = new Map();
    const byName = new Map();
    const addName = (key, id) => {
      if (!key) return;
      const cur = byName.get(key);
      if (!cur || id.length < cur.length) byName.set(key, id);
    };
    for (const [id, n] of this.notes) {
      byId.set(id.toLowerCase(), id);
      addName(n.name.toLowerCase(), id);
      String(n.frontmatter.aliases || '').toLowerCase().split(/,\s*/).forEach((a) => addName(a.trim(), id));
      // memory-style notes link to each other by their frontmatter "name" slug
      if (n.frontmatter.name) addName(String(n.frontmatter.name).toLowerCase(), id);
    }
    // a drawing is also found by its name without « .excalidraw » (![[Schéma]], as Obsidian), after a note of that name
    for (const [id, n] of this.notes) {
      const stem = n.kind === 'doc' && n.docType === 'excalidraw' ? n.name.toLowerCase().replace(/\.excalidraw$/, '') : '';
      if (stem && !byName.has(stem)) byName.set(stem, id);
    }
    this._idx = { ver: this._ver, size: this.notes.size, byId, byName, back: null };
    return this._idx;
  }

  resolve(target, fromId) {
    if (!target) return null;
    const idx = this._index();
    const t = norm(target.replace(/\\/g, '/'));
    // exact path id
    if (idx.byId.has(t)) return idx.byId.get(t);
    // relative to the source note's folder
    if (fromId && fromId.includes('/')) {
      const rel = norm(path.posix.join(fromId.slice(0, fromId.lastIndexOf('/')), target));
      if (idx.byId.has(rel)) return idx.byId.get(rel);
    }
    // basename / alias / frontmatter name (Obsidian "shortest path")
    return idx.byName.get(t.split('/').pop()) || null;
  }

  // reverse link index: target id -> [{ id, targets }]
  _backIndex() {
    const idx = this._index();
    if (idx.back) return idx.back;
    const back = new Map();
    for (const [id, n] of this.notes) {
      for (const t of n.links) {
        const to = this.resolve(t, id);
        if (!to || to === id) continue;
        if (!back.has(to)) back.set(to, new Map());
        const m = back.get(to);
        if (!m.has(id)) m.set(id, []);
        m.get(id).push(t);
      }
    }
    idx.back = back;
    return back;
  }

  outgoing(id) {
    const n = this.notes.get(id);
    if (!n) return [];
    return n.links.map((t) => ({ target: t, id: this.resolve(t, id) }));
  }

  backlinks(id) {
    const res = [];
    for (const [otherId, hits] of this._backIndex().get(id) || []) {
      const n = this.notes.get(otherId);
      if (n) res.push({ id: otherId, title: n.title, context: this._contextFor(n, hits) });
    }
    return res;
  }

  _contextFor(note, targets) {
    const lines = note.content.split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      if (targets.some((t) => line.toLowerCase().includes('[[' + t.toLowerCase()))) {
        out.push(line.trim().slice(0, 220));
        if (out.length >= 3) break;
      }
    }
    return out;
  }

  // ---------- graph ----------
  graph({ includeTags = false, includeTemplates = false, includeGhosts = true } = {}) {
    const nodes = new Map();
    const links = [];
    const nameCount = {};
    for (const n of this.notes.values()) nameCount[n.name.toLowerCase()] = (nameCount[n.name.toLowerCase()] || 0) + 1;
    for (const [id, n] of this.notes) {
      if (n.isTemplate && !includeTemplates) continue;
      // Many notes share a name (SESSION, CONTEXT, README...): label them "parent/name" in the graph.
      const parent = n.folder.split('/').pop();
      const title = nameCount[n.name.toLowerCase()] > 1 && parent && n.title === n.name ? parent + '/' + n.name : n.title;
      nodes.set(id, { id, title, folder: n.folder, tags: n.tags, type: 'note', kind: n.kind || 'md', degree: 0, words: n.words });
    }
    const edge = (a, b, kind) => {
      links.push({ source: a, target: b, kind });
      if (nodes.has(a)) nodes.get(a).degree++;
      if (nodes.has(b)) nodes.get(b).degree++;
    };
    const seen = new Set();
    for (const [id, n] of this.notes) {
      if (!nodes.has(id)) continue;
      for (const t of n.links) {
        let target = this.resolve(t, id);
        if (!target) {
          if (!includeGhosts) continue;
          target = 'ghost:' + norm(t);
          if (!nodes.has(target)) nodes.set(target, { id: target, title: t, folder: '', tags: [], type: 'ghost', degree: 0 });
          else if (t < nodes.get(target).title) nodes.get(target).title = t; // written in several ways: the same one on every PC
        }
        if (target === id || !nodes.has(target)) continue;
        const key = id + '→' + target;
        if (seen.has(key)) continue;
        seen.add(key);
        edge(id, target, 'link');
      }
      if (includeTags) {
        for (const tag of n.tags) {
          const tid = 'tag:' + tag;
          if (!nodes.has(tid)) nodes.set(tid, { id: tid, title: '#' + tag, folder: '', tags: [], type: 'tag', degree: 0 });
          edge(id, tid, 'tag');
        }
      }
    }
    return { nodes: [...nodes.values()], links };
  }

  neighbors(id, depth = 1) {
    const g = this.graph({ includeGhosts: false });
    const adj = new Map();
    for (const l of g.links) {
      if (!adj.has(l.source)) adj.set(l.source, new Set());
      if (!adj.has(l.target)) adj.set(l.target, new Set());
      adj.get(l.source).add(l.target);
      adj.get(l.target).add(l.source);
    }
    const dist = new Map([[id, 0]]);
    let frontier = [id];
    for (let d = 1; d <= depth; d++) {
      const next = [];
      for (const x of frontier) for (const y of adj.get(x) || []) if (!dist.has(y)) { dist.set(y, d); next.push(y); }
      frontier = next;
    }
    const keep = new Set(dist.keys());
    return {
      center: id,
      nodes: g.nodes.filter((n) => keep.has(n.id)).map((n) => ({ ...n, distance: dist.get(n.id) })),
      links: g.links.filter((l) => keep.has(l.source) && keep.has(l.target)),
    };
  }

  stats() {
    const g = this.graph({ includeGhosts: true });
    const real = g.nodes.filter((n) => n.type === 'note');
    const hubs = [...real].sort((a, b) => b.degree - a.degree).slice(0, 15).map((n) => ({ id: n.id, degree: n.degree }));
    const orphans = real.filter((n) => n.degree === 0).map((n) => n.id);
    const ghosts = g.nodes.filter((n) => n.type === 'ghost').map((n) => n.title);
    return { notes: real.length, links: g.links.length, hubs, orphans, unresolvedLinks: ghosts, tags: this.tags() };
  }

  tags() {
    const count = {};
    for (const n of this.notes.values()) if (!n.isTemplate) for (const t of n.tags) count[t] = (count[t] || 0) + 1;
    return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, count: n }));
  }

  // ---------- search ----------
  // see lib/search.js for the query syntax ("phrase", -exclude, #tag, dossier:, type:, apres:/avant:, typos)
  search(query, opts = {}) {
    return searchNotes(this, query, opts);
  }

  // ---------- file ops ----------
  safePath(id, ext = '.md') {
    const clean = String(id).replace(/\\/g, '/').replace(/^\/+/, '');
    if (/\.pdf$/i.test(clean) || isDoc(clean) || ocr.isImage(clean)) ext = ''; // PDF, document and picture ids keep their extension
    const file = clean + (clean.toLowerCase().endsWith(ext) ? '' : ext);
    const head = file.split('/')[0].toLowerCase();
    const m = file.includes('/') ? this.mounts.find((x) => x.name.toLowerCase() === head) : null;
    const base = m ? m.path : this.root;
    const full = path.resolve(base, m ? file.slice(head.length + 1) : file);
    if (!full.startsWith(base + path.sep)) throw new Error('Path outside vault');
    if (!this.containedReal(full)) throw new Error('Path outside vault'); // through a link or a junction
    return full;
  }

  read(id) {
    if (this.items.has(id)) return this.items.get(id);
    if (this.remote.has(id)) return this.remote.get(id);
    const resolved = this.notes.has(id) ? id : this.resolve(id);
    return resolved ? this.notes.get(resolved) : null;
  }

  // opts.reason / opts.force: see lib/history.js (the previous content is kept before overwriting)
  write(id, content, opts = {}) {
    if (/\.pdf$/i.test(String(id))) throw new Error('Un PDF ne se modifie pas comme une note');
    if (isDoc(String(id))) throw new Error('Un document Word, Excel... se modifie dans son application');
    if (ocr.isImage(String(id))) throw new Error('Une image ne se modifie pas comme une note');
    if (this.items.has(String(id))) throw new Error('Un mail, un événement ou un fichier Google Drive ne se modifie pas dans Cortex');
    if (this.remote.has(String(id))) throw new Error("Ce fichier est sur un autre PC : il se modifie là-bas");
    const cur = this.notes.get(String(id));
    if (cur?.textStatus === 'cloud' || cur?.textStatus === 'pending') throw new Error("Cette note n'est pas encore lue (fichier en ligne) : ouvre-la d'abord");
    const full = this.safePath(id);
    let old = null; // a new note
    let st;
    try { st = fs.statSync(full); old = fs.readFileSync(full, 'utf8'); } catch { /* not there */ }
    // baseMtime: the version the caller started from; another one on the disk (another PC) is never written over
    if (opts.baseMtime != null && old != null && st.mtimeMs !== opts.baseMtime && old !== content) throw Object.assign(new Error('Cette note a changé sur le disque'), { conflict: true, content: old, mtime: st.mtimeMs });
    // aside: a text the user did not keep; in the history before anything is written, or nothing is
    if (opts.aside != null) this.history.snapshot(this.toId(full), opts.aside, Date.now(), { force: true, reason: 'conflict' });
    try {
      if (old != null && old !== content) this.history.snapshot(this.toId(full), old, st.mtimeMs, opts.aside != null ? { force: true, reason: 'conflict' } : opts);
    } catch { /* history not writable: never block a save */ }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    this._cloudAllow(full);
    return this._load(full);
  }

  // ---------- Word, Excel, PowerPoint and PDF files: versions, and writes that can be undone ----------
  // A file is "tracked" once Cortex kept a version of it (a folder of versions in _brain/history).
  // Never read a file that is online only (that would download it) or too big.
  // local: the caller has just proven by the file's attributes that it is on this PC, so a text still being read
  // ('pending') does not stop it (an online-only status from the cache still does).
  _versionable(id, { local = false } = {}) {
    const n = this.notes.get(String(id));
    if (!n || (n.kind !== 'doc' && n.kind !== 'pdf') || n.textStatus === 'cloud' || (n.textStatus === 'pending' && !local)) return null;
    if (!/\.(docx|xlsx|pptx|pdf|excalidraw)$/i.test(n.file)) return null;
    let st;
    try { st = fs.statSync(n.file); } catch { return null; }
    return st.size > MAX_DOC_BYTES ? null : n;
  }

  trackFile(id, { local = false } = {}) {
    const n = this._versionable(id, { local });
    if (!n) return;
    try { this.history.snapshotFile(n.id, n.file, { reason: 'open' }); } catch { /* history not writable: never block */ }
  }

  isTracked(id) { return this.history.hasBinary(String(id)); }

  // the file changed on the disk by itself (Word, Excel, PowerPoint, a sync): keep the new state if the file is tracked
  // async: first asks Windows (file attributes only) whether the file went online-only, which a read would download
  async snapshotExternal(id) {
    if (!this.isTracked(id)) return false;
    const n = this._versionable(id);
    if (!n) return false;
    if (await this.cloudCheck().isCloudOnly(n.file)) return false;
    return this.history.snapshotFile(n.id, n.file, { reason: 'external' });
  }

  writeOffice(id, buf, opts = {}) {
    if (!/\.(docx|xlsx|pptx)$/i.test(String(id))) throw new Error('Seuls les fichiers Word, Excel ou PowerPoint (.docx, .xlsx, .pptx) se modifient ici');
    return this._overwriteFile(id, buf, opts);
  }

  // a drawing (.excalidraw, lib/drawing.js): its text as Cortex cleaned it, over the file, with its versions.
  // cloudOnly: what the file's attributes say (an online-only file is never read nor replaced from here)
  writeDrawing(id, text, opts = {}) {
    if (!/\.excalidraw$/i.test(String(id))) throw new Error('Seuls les schémas (.excalidraw) se dessinent ici');
    return this._overwriteFile(id, Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8'), opts);
  }

  // a new drawing, empty: never over a file that exists (« (2) »…). -> its note
  createDrawing(id, text) {
    let full = this.safePath(id);
    if (!/\.excalidraw$/i.test(full)) throw new Error('Seuls les schémas (.excalidraw) se créent ici');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const stem = full.slice(0, -'.excalidraw'.length);
    for (let i = 2; ; i++) {
      try { fs.writeFileSync(full, text, { encoding: 'utf8', flag: 'wx' }); break; } catch (e) {
        if (e.code !== 'EEXIST' || i > 200) throw e;
        full = `${stem} (${i}).excalidraw`;
      }
    }
    this._cloudAllow(full);
    const note = this._loadFile(full);
    if (note && note.textStatus === 'pending') this._applyDocText(note, { text: '' }); // empty: nothing to wait for
    return note;
  }

  // replace a PDF (OCR, merge, export...). allowCloud: the user asked for it, so an online-only file may be downloaded.
  // Online-only is decided from the file's attributes (never from the cached text status: Cortex's own previous write
  // leaves the note 'pending' while its text is read again, which must not block the next write).
  // create: the PDF may not exist yet (a first export): it is then written without history to keep.
  async replaceFile(id, buf, opts = {}) {
    if (!/\.pdf$/i.test(String(id))) throw new Error('Seuls les PDF se remplacent ici');
    const n = this.notes.get(String(id));
    if (!n && opts.create) return this._createPdf(id, buf, opts);
    if (!n) throw new Error('Fichier inconnu : ' + id);
    const cloudOnly = await this.cloudCheck().isCloudOnly(n.file);
    return this._overwriteFile(id, buf, { ...opts, cloudOnly });
  }

  _createPdf(id, buf, { reason = 'export' } = {}) {
    if (!Buffer.isBuffer(buf)) throw new Error('Contenu invalide');
    if (buf.length > MAX_DOC_BYTES) throw new Error('Fichier trop gros (max ' + Math.round(MAX_DOC_BYTES / 1048576) + ' Mo)');
    const full = this.safePath(id);
    if (fs.existsSync(full)) throw new Error('Ce PDF existe déjà mais Cortex ne le lit pas encore : réessaie dans un instant');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const tmp = `${full}.${process.pid}.tmp`;
    try { fs.writeFileSync(tmp, buf); fs.renameSync(tmp, full); } finally { try { fs.unlinkSync(tmp); } catch { /* renamed */ } }
    this._cloudAllow(full);
    const note = this._loadFile(full);
    try { this.history.snapshotFile(this.toId(full), full, { reason }); } catch { /* history not writable: never block */ }
    return note;
  }

  _overwriteFile(id, buf, { reason = 'edit', typing = false, allowCloud = false, cloudOnly = null } = {}) {
    const n = this.notes.get(String(id));
    if (!n || (n.kind !== 'doc' && n.kind !== 'pdf')) throw new Error('Fichier inconnu : ' + id);
    const online = cloudOnly == null ? n.textStatus === 'pending' || n.textStatus === 'cloud' : cloudOnly; // cloudOnly given: the file's attributes decide
    if (online && !allowCloud) throw new Error("Ce fichier n'est pas encore lu (fichier en ligne) : ouvre-le d'abord");
    if (!Buffer.isBuffer(buf)) throw new Error('Contenu invalide');
    if (buf.length > MAX_DOC_BYTES) throw new Error('Fichier trop gros (max ' + Math.round(MAX_DOC_BYTES / 1048576) + ' Mo)');
    const full = this.safePath(n.id);
    // the state about to be replaced must be read (an online-only file is downloaded here, the user asked for it):
    // a file that cannot be read cannot be kept, so it is not replaced
    let old = null;
    let oldSt = null;
    try { oldSt = fs.statSync(full); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (oldSt) {
      if (oldSt.size > MAX_DOC_BYTES) throw new Error('Le fichier actuel est trop gros pour garder des versions (max ' + Math.round(MAX_DOC_BYTES / 1048576) + ' Mo) : il ne sera pas remplacé');
      try { old = fs.readFileSync(full); } catch { throw new Error("Impossible de récupérer l'ancien fichier (OneDrive hors ligne ?) : rien n'a été remplacé"); }
    }
    const oldHash = old && crypto.createHash('sha1').update(old).digest('hex');
    const hid = this.toId(full);
    const before = this.history._versions(hid).map((v) => v.ts);
    const tmp = `${full}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, buf);
      // the state about to be replaced: kept only if not in the history yet, so a state Cortex did not write.
      // Already kept or kept now: go on. Not kept (history not writable...): nothing is replaced.
      if (old) {
        let kept = false;
        try { this.history.snapshotFile(hid, full, { reason: 'external', bytes: old, mtimeMs: oldSt.mtimeMs }); kept = this.history.has(hid, oldHash); } catch { /* not kept */ }
        if (!kept) throw new Error("Impossible de garder une version de l'ancien fichier : rien n'a été remplacé");
      }
      try { fs.renameSync(tmp, full); } catch (e) {
        this.history.dropExcept(hid, before);
        if (e.code === 'EBUSY' || e.code === 'EPERM') throw Object.assign(new Error('Le fichier est ouvert dans une autre application'), { code: 'locked' });
        throw e;
      }
    } finally { try { fs.unlinkSync(tmp); } catch { /* renamed, or never written */ } }
    let mtimeMs = Date.now();
    try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* just written */ }
    this.history.snapshotFile(hid, full, { reason, typing, bytes: buf, mtimeMs, protect: oldHash ? [oldHash] : [] });
    this._cloudAllow(full);
    const note = this._loadFile(full);
    if (note && note.kind === 'doc' && note.textStatus === 'pending') { // sync and cheap: the next write must not wait for the queue
      let result;
      try { result = extractDoc(full); } catch (e) { result = { text: '', error: e.message, ...(isLimit(e) ? { limit: true } : {}) }; }
      if (!result.error || result.limit) { try { this.docCache.set(full, fs.statSync(full), result); } catch { /* file gone */ } }
      this._applyDocText(note, result);
    }
    return note;
  }

  exists(id) { try { return fs.existsSync(this.safePath(id)); } catch { return false; } }

  // ---------- trash ----------
  // A deleted file goes to the « .trash » of the folder that holds it: the folder of notes, the plugged folder, or
  // the cloud folder (OneDrive…) inside a plugged folder (never carried from one disk or one cloud to another: a file
  // « online only » stays online), named « <time>_<name> », with « <same>.trash.json » beside it saying where it was
  // in that folder, for « Remettre à sa place ». One file per deletion and no path of this PC in it: several PCs on a
  // synced folder never rewrite the same file, and a plugged folder renamed since still takes its files back.
  remove(id) {
    const full = this.safePath(id);
    if (!fs.existsSync(full)) throw new Error('Note introuvable : elle a peut-être déjà été supprimée.');
    const home = this._trashHome(full);
    const trash = path.join(home.base, '.trash');
    fs.mkdirSync(trash, { recursive: true });
    const stamp = Date.now();
    let name = `${stamp}_${path.basename(full)}`;
    for (let i = 2; fs.existsSync(path.join(trash, name)); i++) name = `${stamp}-${i}_${path.basename(full)}`;
    const dest = path.join(trash, name);
    const was = this.toId(full);
    moveFile(full, dest);
    try { fs.writeFileSync(dest + TRASH_META, JSON.stringify({ rel: toPosix(path.relative(home.base, full)), deleted: stamp }) + '\n'); } catch { /* still in the trash: put back at the top, by its name */ }
    this.cloud?.moved?.(full, dest);
    this.notes.delete(id);
    this.notes.delete(was);
    return { key: home.prefix + name, id: was };
  }

  // every folder whose « .trash » Cortex uses, with the start of its items' keys and ids: the folder of notes, each
  // plugged folder, and each cloud folder of this PC inside a plugged folder (not plugged itself)
  _trashHomes() {
    const homes = [{ base: this.root, prefix: '', mount: null }, ...this.mounts.map((m) => ({ base: m.path, prefix: m.name + '/', mount: m }))];
    for (const r of new Set(Object.values(cloudRoots()).map((p) => path.resolve(p)))) {
      const m = this._mountFor(r);
      const rel = m && path.relative(m.path, r);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) homes.push({ base: r, prefix: m.name + '/' + toPosix(rel) + '/', mount: m });
    }
    return homes;
  }

  // the deepest of them that takes this file
  _trashHome(full, homes = this._trashHomes()) {
    const m = this._mountFor(full);
    let best = null;
    for (const h of homes) if (h.mount === m && within(full, h.base) && (!best || h.base.length > best.base.length)) best = h;
    return best;
  }

  // where « .trash.json » says the file was, if that is still a place of that same folder (not a hidden file, not
  // in the folder of notes or another plugged folder since); null otherwise
  _trashRel(home, rel, homes) {
    if (typeof rel !== 'string' || !rel || rel.length > 1000) return null;
    const segs = rel.split('/');
    if (segs.some((s) => !s || s.startsWith('.') || winNameProblem(s))) return null; // nor « CON.md », nor U+202E
    return this._trashHome(path.join(home.base, ...segs), homes)?.base === home.base ? rel : null;
  }

  // what is in those trashes, the last deleted first. An item without its « .trash.json » (deleted by an older
  // Cortex, or by Obsidian) goes back to the top of its folder.
  trashList() { return this._trash().map(({ file, base, rel, ...it }) => it); } // no path of this PC for the page

  _trash() {
    const out = [];
    const homes = this._trashHomes();
    for (const home of homes) {
      const dir = path.join(home.base, '.trash');
      let names;
      try { names = fs.readdirSync(dir); } catch { continue; }
      const all = new Set(names);
      for (const name of names) {
        if (TRASH_NOISE.test(name)) continue;
        // « x.trash.json » only says where x was (alone: x was deleted by hand, or has not been synced yet), unless it
        // has its own: a deleted file that had that name
        if (name.endsWith(TRASH_META) && !all.has(name + TRASH_META)) continue;
        let st;
        try { st = fs.statSync(path.join(dir, name)); } catch { continue; }
        if (!st.isFile()) continue; // a folder (Obsidian's): not shown
        let meta = null;
        if (all.has(name + TRASH_META)) try { meta = JSON.parse(fs.readFileSync(path.join(dir, name + TRASH_META), 'utf8')); } catch { /* unreadable: put back at the top */ }
        const s = /^(\d{13})(?:-\d+)?_(.+)$/.exec(name);
        const stamp = s && +s[1] >= TRASH_SINCE && +s[1] <= Date.now() + 864e5 ? s : null;
        const known = this._trashRel(home, meta?.rel, homes);
        const rel = known || (stamp ? stamp[2] : name);
        const id = (home.prefix + rel).replace(/\.md$/i, '');
        out.push({
          key: home.prefix + name, id, name: id.split('/').pop(), folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '',
          ext: extOf(name), size: st.size, deleted: Number(meta?.deleted) || (stamp ? Number(stamp[1]) : st.mtimeMs), placeKnown: Boolean(known),
          file: path.join(dir, name), base: home.base, rel,
        });
      }
    }
    return out.sort((a, b) => b.deleted - a.deleted);
  }

  _trashItem(key) {
    const item = this._trash().find((x) => x.key === String(key || ''));
    if (!item) throw new Error('Plus dans la corbeille : elle a peut-être déjà été remise à sa place ou vidée.');
    return item;
  }

  // « Remettre à sa place »: back where it was in the folder that holds the trash (its folder made again if needed);
  // a file of the same name there since then is kept, the one coming back is renamed « (restaurée) »
  restore(key) {
    const item = this._trashItem(key);
    const segs = item.rel.split('/');
    if (winNameProblem(segs[segs.length - 1])) segs[segs.length - 1] = winSafeName(segs[segs.length - 1]); // « CON.md » put back at the top: « _CON.md »
    let dst = path.join(item.base, ...segs);
    const free = (p) => {
      if (!fs.existsSync(p)) return p;
      const ext = extOf(p);
      const stem = p.slice(0, p.length - ext.length);
      for (let i = 1; ; i++) { const q = `${stem} (restaurée${i > 1 ? ' ' + i : ''})${ext}`; if (!fs.existsSync(q)) return q; }
    };
    dst = free(dst);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    moveFile(item.file, dst);
    try { fs.unlinkSync(item.file + TRASH_META); } catch { /* an older deletion */ }
    this.cloud?.moved?.(item.file, dst);
    this._loadFile(dst);
    const id = this.toId(dst);
    return { id, renamed: id !== item.id };
  }

  // for good (the user's click only, never the assistant's): one item, or all of them
  deleteForever(key) {
    const items = key === '*' ? this._trash() : [this._trashItem(key)];
    let n = 0;
    for (const { file } of items) {
      try { fs.unlinkSync(file); n++; } catch (e) { if (key !== '*') throw e; }
      try { fs.unlinkSync(file + TRASH_META); } catch { /* none */ }
    }
    if (key === '*') { // and the « .trash.json » left alone (their file deleted by hand)
      for (const { base } of this._trashHomes()) {
        const dir = path.join(base, '.trash');
        let names;
        try { names = fs.readdirSync(dir); } catch { continue; }
        for (const name of names) {
          if (name.endsWith(TRASH_META) && !fs.existsSync(path.join(dir, name.slice(0, -TRASH_META.length)))) try { fs.unlinkSync(path.join(dir, name)); } catch { /* next time */ }
        }
      }
    }
    return { deleted: n };
  }

  rename(from, to) {
    if (/\.pdf$/i.test(from) && !/\.pdf$/i.test(to)) to += '.pdf'; // a PDF stays a PDF
    if (isDoc(from) && extOf(to) !== extOf(from)) to += extOf(from); // a .docx stays a .docx
    const src = this.safePath(from);
    const dst = this.safePath(to);
    if (fs.existsSync(dst)) throw new Error('Target exists');
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const oldName = from.split('/').pop();
    const newName = to.split('/').pop();
    // Rewrite links pointing to the old note before moving it.
    const updated = [];
    for (const [id, n] of this.notes) {
      if (id === from) continue;
      if (!n.links.some((t) => this.resolve(t, id) === from)) continue;
      const re = new RegExp('(!?\\[\\[)(' + escapeRe(from) + '|' + escapeRe(oldName) + ')((?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\])', 'gi');
      const next = n.content.replace(re, (_, a, target, c) => a + (target.includes('/') ? to : newName) + c);
      if (next !== n.content) { this.write(id, next, { force: true, reason: 'links' }); updated.push(id); }
    }
    fs.renameSync(src, dst);
    this.cloud?.moved?.(src, dst);
    this.history.rename(from, this.toId(dst));
    this.notes.delete(from);
    this._loadFile(dst);
    return { updated, id: this.toId(dst) };
  }

  saveAsset(name, buffer) {
    const safe = winSafeName(String(name).replace(/[^\w.-]+/g, '_'), { fallback: 'image' }); // never « CON.png »
    const dir = path.join(this.root, '_assets');
    fs.mkdirSync(dir, { recursive: true });
    let file = safe;
    let i = 1;
    while (fs.existsSync(path.join(dir, file))) file = safe.replace(/(\.\w+)?$/, `-${i++}$1`);
    fs.writeFileSync(path.join(dir, file), buffer);
    return '_assets/' + file;
  }

  // ---------- AI brain export ----------
  // Writes _brain/graph.json and _brain/INDEX.md so any AI agent (even without MCP)
  // can load the vault structure in one read.
  // Several PCs may share the vault: the files only list what every PC sees (not one PC's own disks)
  // and are rewritten only when their content changed, so the PCs do not fight over them. Nothing in them says when or
  // where they were made (no date of generation, times in whole seconds like OneDrive's, everything sorted): two PCs
  // that see the same notes write the same bytes. The server never exchanges its own with OneDrive (LOCAL_FILES of
  // lib/onedrive-sync.js): it does not always see the same notes as a PC.
  exportBrain() {
    const dir = path.join(this.root, '_brain');
    fs.mkdirSync(dir, { recursive: true });
    const g = this.graph({ includeGhosts: true });
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // never the language of the PC
    const localOnly = this.mounts.filter((m) => m.local).map((m) => m.name + '/');
    const shared = (id) => !localOnly.some((p) => String(id).startsWith(p));
    g.links = g.links.filter((l) => shared(l.source) && shared(l.target)).sort((a, b) => cmp(a.source, b.source) || cmp(a.target, b.target));
    // never what text recognition found on this PC (pictures, words of scanned pages): the same on every PC
    const notes = [...this.notes.values()].filter((n) => !n.isTemplate && shared(n.id) && this.sharedNote(n)).sort((a, b) => cmp(a.id, b.id));
    const ownNode = new Set(notes.map((n) => n.id));
    g.nodes = g.nodes.filter((n) => n.type !== 'note' || ownNode.has(n.id)).sort((a, b) => cmp(a.id, b.id));
    // the same statistics as stats(), over the shared notes only
    const deg = new Map();
    for (const l of g.links) for (const e of [l.source, l.target]) deg.set(e, (deg.get(e) || 0) + 1);
    const real = g.nodes.filter((n) => n.type === 'note' && shared(n.id));
    const tagCount = {};
    for (const n of notes) for (const t of n.tags) tagCount[t] = (tagCount[t] || 0) + 1;
    const stats = {
      notes: real.length, links: g.links.length,
      hubs: [...real].sort((a, b) => (deg.get(b.id) || 0) - (deg.get(a.id) || 0) || cmp(a.id, b.id)).slice(0, 15).map((n) => ({ id: n.id, degree: deg.get(n.id) || 0 })),
      orphans: real.filter((n) => !deg.get(n.id)).map((n) => n.id),
      unresolvedLinks: g.nodes.filter((n) => n.type === 'ghost' && deg.get(n.id)).map((n) => n.title),
      tags: Object.entries(tagCount).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([tag, c]) => ({ tag, count: c })),
    };
    const data = {
      vault: path.basename(this.root), // not the full path: it differs from one PC to another
      stats,
      notes: notes.map((n) => ({
        id: n.id, title: n.title, folder: n.folder, tags: n.tags, frontmatter: n.frontmatter,
        links: this.outgoing(n.id).map((l) => l.id || 'ghost:' + l.target).filter(shared),
        backlinks: this.backlinks(n.id).map((b) => b.id).filter(shared).sort(cmp),
        words: this.ownWords(n), modified: new Date(Math.floor(n.mtime / 1000) * 1000).toISOString(),
      })),
      edges: g.links,
    };
    const writeIfChanged = (file, text) => {
      try { if (fs.readFileSync(file, 'utf8') === text) return; } catch { /* new */ }
      fs.writeFileSync(file, text);
    };
    writeIfChanged(path.join(dir, 'graph.json'), JSON.stringify(data, null, 1));
    const byFolder = {};
    for (const n of notes) (byFolder[n.folder || '(racine)'] ||= []).push(n);
    let md = `# Index du vault (auto-généré, ne pas éditer)\n\n` +
      `${data.stats.notes} notes, ${data.stats.links} liens.\n\n` +
      `## Hubs (notes les plus connectées)\n` + data.stats.hubs.map((h) => `- [[${h.id}]] (${h.degree})`).join('\n') +
      `\n\n## Tags\n` + data.stats.tags.map((t) => `#${t.tag} (${t.count})`).join(' · ') + '\n';
    for (const [folder, list] of Object.entries(byFolder)) {
      md += `\n## ${folder}\n`;
      for (const n of list) {
        const links = this.outgoing(n.id).filter((l) => l.id).map((l) => l.id.split('/').pop());
        md += `- [[${n.id}]]${n.tags.length ? ' ' + n.tags.map((t) => '#' + t).join(' ') : ''}` +
          `${links.length ? ' → ' + links.slice(0, 8).join(', ') : ''}\n`;
      }
    }
    if (data.stats.orphans.length) md += `\n## Orphelines\n` + data.stats.orphans.map((o) => `- [[${o}]]`).join('\n') + '\n';
    writeIfChanged(path.join(dir, 'INDEX.md'), md);
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { Vault, parseFrontmatter };
