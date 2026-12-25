// Search by meaning ("recherche par le sens"), 100 % local.
// A multilingual embedding model (multilingual-e5-base, ONNX, ~280 MB downloaded once from Hugging Face
// into ~/.cortex/models) turns each passage of each note into a vector; a question is embedded the same
// way and compared with every passage. Notes never leave the PC.
//
// Off until the user turns it on (config in <vault>/_brain/semantic/config.json, shared by the PCs of the vault) AND
// agrees on this PC (consent.json of this PC's local data): the vault synced from another PC never downloads the model
// here by itself; the page offers « Activer ici » instead. Indexing runs in the
// background, only re-embeds notes whose text changed, and is saved on this PC (~/.cortex/data/<vault>/semantic)
// (vectors stored as int8 to keep the file small).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFileSoon } = require('./replace-file');
const crypto = require('crypto');

const MODEL = 'Xenova/multilingual-e5-base';
// The revision of the model on Hugging Face. To pin it, put here the full hash of a commit of the model's repository
// (https://huggingface.co/api/models/Xenova/multilingual-e5-base → « sha »), checked by hand with npm test -- --all.
const MODEL_REVISION = 'main';
const DTYPE = 'q8';
const MODEL_SIZE_MB = 280;
const INDEX_VERSION = 2; // bump when what is embedded changes: the index is rebuilt
const CHUNK_CHARS = 1000; // e5 reads up to 512 tokens; ~1000 characters keeps passages precise
const MAX_CHUNKS_PER_NOTE = 200;
const BATCH = 8; // passages at once, at most: fewer when the model is slow here (_batch)
const BATCH_MS = 600; // what a batch should last: the voice waits for its end at most (lib/give-way.js)
const AWAY_MS = 30 * 864e5; // the index of a note that is not here is kept this long
const SAVE_PIECE = 512 * 1024; // characters of the index written at once

// The model in a thread of its own (lib/semantic-worker.js), never in the server's: -> extractor(texts) -> { dims, data }.
// onLost: the thread ended (out of memory…): what waits fails, the search says it.
function loadInThread({ cacheDir, onProgress, onLost }) {
  const { Worker } = require('worker_threads');
  const file = path.join(__dirname, 'semantic-worker.js');
  const unpacked = file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'); // packaged app: lib/ and the model library are unpacked
  const w = new Worker(unpacked !== file && fs.existsSync(unpacked) ? unpacked : file);
  const jobs = new Map(); // id -> { resolve, reject }
  let seq = 0;
  let over = null; // why the thread ended
  return new Promise((resolve, reject) => {
    const settle = () => { if (!jobs.size) w.unref(); }; // an idle thread never keeps the process alive
    const lost = (e) => {
      if (over) return;
      over = e;
      for (const j of jobs.values()) j.reject(e);
      jobs.clear();
      reject(e); // while loading; nothing once loaded
      onLost(e);
    };
    w.on('message', (m) => {
      if (m.progress) return onProgress(m.progress);
      if (m.failed) { reject(new Error(m.failed)); over = new Error(m.failed); w.terminate().catch(() => {}); return; }
      if (m.loaded) {
        settle();
        resolve((texts) => new Promise((ok, ko) => {
          if (over) return ko(over);
          const id = ++seq;
          jobs.set(id, { resolve: ok, reject: ko });
          w.ref();
          w.postMessage({ id, texts });
        }));
        return;
      }
      const j = jobs.get(m.id);
      jobs.delete(m.id);
      settle();
      if (m.error) j?.reject(new Error(m.error)); else j?.resolve({ dims: m.dims, data: m.data });
    });
    w.on('error', (e) => lost(new Error(`Le moteur de la recherche par le sens s'est arrêté (${e.code || e.message})`)));
    w.on('exit', () => lost(new Error("Le moteur de la recherche par le sens s'est arrêté")));
    w.postMessage({ load: { model: MODEL, dtype: DTYPE, revision: MODEL_REVISION, cacheDir } });
  });
}

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const { fold } = require('./search');
const { GiveWay } = require('./give-way');
const LEXICAL_WEIGHT = 0.02; // cosine scores of this model sit in a narrow band (~0.75-0.85)
const STOPWORDS = new Set(('avec dans pour sans sous vers chez entre comme mais donc alors aussi tres plus moins tout tous toute toutes '
  + 'cette ces ceux celle celles leur leurs notre nos votre vos mon mes ton tes son ses quel quelle quels quelles quoi comment '
  + 'pourquoi quand est-ce estce deja avoir etre fait faire peux peut pourrais pourrait suis sont etait ete ai as avons avez ont '
  + 'que qui dont une des les aux du de la le un et ou il elle on nous vous ils elles je tu me te se lui y en ne pas plus '
  + 'about what which when where have does with from that this there their your mine into').split(' '));

// What the model reads: plain text, without Markdown syntax (headings, lists, links), which measurably
// blurs the meaning for this model. "Title. text", the title once.
function passageText(title, raw) {
  let t = String(raw)
    .replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target.split('/').pop())
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, '')
    .replace(/^---\s*page \d+\s*---$/gm, '')
    .replace(/[*_~`]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const tl = String(title || '').trim();
  if (tl && t.toLowerCase().startsWith(tl.toLowerCase())) t = t.slice(tl.length).replace(/^[\s.:—-]+/, '');
  return `passage: ${tl ? tl + '. ' : ''}${t}`;
}

// enough real text to mean something (letters outside the title)
const MIN_LETTERS = 25;
function hasSubstance(title, raw) {
  const body = passageText(title, raw).slice(('passage: ' + (title ? String(title).trim() + '. ' : '')).length);
  return (body.match(/\p{L}/gu) || []).length >= MIN_LETTERS;
}

// Split a note into passages along paragraphs, with their offsets in the original text.
function chunkNote(note) {
  const text = note.content || '';
  // a mail or an event: one passage (headers + beginning), to keep a whole mailbox affordable
  if (note.kind === 'mail' || note.kind === 'event') return [[0, Math.min(text.length, 1500)]];
  const fm = note.kind === 'pdf' || note.kind === 'doc' ? null : text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  let at = fm ? fm[0].length : 0;
  const parts = [];
  const re = /\n\s*\n/g;
  let m;
  while ((m = re.exec(text))) { if (m.index > at) parts.push([at, m.index]); at = m.index + m[0].length; }
  if (at < text.length) parts.push([at, text.length]);
  const chunks = [];
  let cur = null;
  for (let [s, e] of parts) {
    if (!text.slice(s, e).trim()) continue;
    while (e - s > CHUNK_CHARS * 1.5) { // a huge paragraph is cut into pieces
      if (cur) { chunks.push(cur); cur = null; }
      chunks.push([s, s + CHUNK_CHARS]);
      s += CHUNK_CHARS;
    }
    if (cur && e - cur[0] <= CHUNK_CHARS) cur[1] = e;
    else { if (cur) chunks.push(cur); cur = [s, e]; }
  }
  if (cur) chunks.push(cur);
  if (!chunks.length) chunks.push([0, text.length]);
  return chunks.slice(0, MAX_CHUNKS_PER_NOTE);
}

const indexable = (n) => n.kind !== 'remote' && n.kind !== 'drive' && !n.isTemplate && !n.id.startsWith('_templates/') && !n.id.startsWith('Hubs/') && !n.id.startsWith('Thèmes/')
  && (!n.textStatus || n.textStatus === 'ok') && (n.content || '').trim().length > 0;

class Semantic {
  constructor(vault, { cacheDir, onChange, load = loadInThread, giveWay = new GiveWay() } = {}) {
    this.load = load; // tests: a fake model
    this.giveWay = giveWay; // the voice and the assistant's answers go first
    this.vault = vault;
    this.dir = path.join(vault.root, '_brain', 'semantic'); // on / off: shared by the PCs of the vault
    // the index itself stays on this PC (big, rebuilt in the background on each PC)
    this.indexDir = path.join(require('./items').dataDir(vault.root), 'semantic');
    try {
      const old = path.join(this.dir, 'index.json');
      if (fs.existsSync(old) && !fs.existsSync(path.join(this.indexDir, 'index.json'))) {
        fs.mkdirSync(this.indexDir, { recursive: true });
        fs.renameSync(old, path.join(this.indexDir, 'index.json'));
      }
    } catch { /* rebuilt */ }
    this.cacheDir = cacheDir || process.env.CORTEX_MODELS_DIR || path.join(os.homedir(), '.cortex', 'models');
    this.onChange = onChange || (() => {});
    this.state = 'off'; // off | loading | indexing | ready | error
    this.error = null;
    this.download = null; // { loaded, total } while the model downloads
    this.index = new Map(); // id -> { hash, chunks: [[s, e]], vecs: Int8Array }
    // the same, of the notes that are not here now: a OneDrive not mounted yet, a document not read again yet after a
    // restart. Back with the same text, nothing is computed again. id -> the same + away: since when
    this.away = new Map();
    this.queue = new Set();
    this.working = false; // a note taken from the queue, not in the index yet
    this.pace = 0; // ms per character of a batch, measured (0: not yet)
    this.extractor = null;
    this.running = Promise.resolve(); // serializes model calls
    this.dims = 0;
  }

  get enabled() {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'config.json'), 'utf8')).enabled === true; } catch { return false; }
  }

  // this PC agreed to download the model: « Activer » clicked here (a PC that already built its index before the
  // consent existed counts as having agreed: it downloaded the model on a click of its own)
  get here() {
    try { return JSON.parse(fs.readFileSync(path.join(this.indexDir, 'consent.json'), 'utf8')).here === true; } catch { /* not yet */ }
    if (this.enabled && fs.existsSync(path.join(this.indexDir, 'index.json'))) { this._consent(true); return true; }
    return false;
  }
  _consent(here) {
    fs.mkdirSync(this.indexDir, { recursive: true });
    fs.writeFileSync(path.join(this.indexDir, 'consent.json'), JSON.stringify({ here }));
  }

  status() {
    const total = [...this.vault.searchable()].filter(indexable).length;
    return {
      enabled: this.enabled, here: this.here, state: this.state, error: this.error, model: MODEL, modelSizeMb: MODEL_SIZE_MB,
      download: this.download, indexed: this.index.size, pending: this.queue.size + (this.working ? 1 : 0), total,
      paused: this.state === 'indexing' && this.working && this.giveWay.busy, // waits while Cortex speaks or answers
    };
  }

  // the user's click (« Activer », « Activer ici »): on for the vault, and this PC agrees to download the model
  async enable() {
    this._consent(true);
    if (!this.enabled) {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(path.join(this.dir, 'config.json'), JSON.stringify({ enabled: true }));
    }
    return this.start();
  }

  disable() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'config.json'), JSON.stringify({ enabled: false }));
    this._consent(false);
    this.queue.clear();
    this.state = 'off';
    this.onChange();
  }

  // load the model + the saved index, then index what changed (background)
  async start() {
    if (this.starting) return this.starting;
    if (!this.here) { this.state = 'off'; this.onChange(); return null; } // on in the vault, never agreed here: nothing downloaded
    this.starting = (async () => {
      try {
        this.state = 'loading';
        this.error = null;
        this.onChange();
        this._loadIndex();
        fs.mkdirSync(this.cacheDir, { recursive: true });
        this.extractor = await this.load({
          cacheDir: this.cacheDir,
          onProgress: (p) => { this.download = p; this._notify(); },
          onLost: (e) => {
            if (!this.extractor) return; // still loading: said below
            this.extractor = null; this.starting = null; this.queue.clear();
            this.state = 'error'; this.error = e.message;
            this.onChange();
          },
        });
        this.download = null;
        this.state = 'indexing';
        this.sync();
      } catch (e) {
        this.state = 'error';
        this.error = /fetch|network|ENOTFOUND|ECONN|EAI_AGAIN/i.test(String(e.message)) ? 'Téléchargement du modèle impossible (connexion internet ?)' : e.message;
        this.starting = null;
        this.onChange();
      }
    })();
    return this.starting;
  }

  _notify() {
    const now = Date.now();
    if (now - (this._lastNotify || 0) > 400) { this._lastNotify = now; this.onChange(); }
  }

  // ---------- persistence ----------
  _loadIndex() {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.indexDir, 'index.json'), 'utf8'));
      if (raw.version !== INDEX_VERSION || raw.model !== MODEL) return;
      this.dims = raw.dims;
      for (const [id, e] of Object.entries(raw.notes)) {
        const b = Buffer.from(e.vecs, 'base64');
        const entry = { hash: e.hash, chunks: e.chunks, vecs: new Int8Array(b.buffer, b.byteOffset, b.length) };
        if (!e.away) this.index.set(id, entry);
        else if (Date.now() - e.away < AWAY_MS) this.away.set(id, { ...entry, away: e.away });
      }
    } catch { /* first run or unreadable: rebuilt */ }
  }

  // written piece by piece: tens of MB for a mailbox, never made in one go (the server would answer nobody meanwhile)
  async _save() {
    const tmp = path.join(this.indexDir, 'index.json.tmp');
    try {
      fs.mkdirSync(this.indexDir, { recursive: true });
      const out = await fs.promises.open(tmp, 'w');
      try {
        let piece = JSON.stringify({ version: INDEX_VERSION, model: MODEL, dims: this.dims }).slice(0, -1) + ',"notes":{';
        let first = true;
        for (const [id, e] of [...this.index, ...this.away]) {
          piece += (first ? '' : ',') + JSON.stringify(id) + ':' + JSON.stringify({ hash: e.hash, chunks: e.chunks, ...(e.away ? { away: e.away } : {}), vecs: Buffer.from(e.vecs.buffer, e.vecs.byteOffset, e.vecs.byteLength).toString('base64') });
          first = false;
          if (piece.length > SAVE_PIECE) { await out.write(piece); piece = ''; }
        }
        await out.write(piece + '}}');
      } finally { await out.close(); }
      await replaceFileSoon(tmp, path.join(this.indexDir, 'index.json'));
    } catch (e) { console.error('semantic: index not saved', e.code || e.message); } // written again at the next change
  }

  // ---------- indexing ----------
  sync() {
    if (!this.extractor) return; // off, or still loading: start() does it
    for (const id of [...this.index.keys()]) if (!this.vault.getAny(id) || !indexable(this.vault.getAny(id))) this._leave(id);
    for (const n of this.vault.searchable()) if (indexable(n)) this._want(n);
    this._pump();
  }

  // no longer here, or not read yet: out of the search, its index set aside
  _leave(id) {
    const e = this.index.get(id);
    if (!e) return;
    this.index.delete(id);
    this.away.set(id, { ...e, away: Date.now() });
    this._dirty = true;
  }
  // its text is known: nothing to do, taken back as it was, or to be computed
  _want(n) {
    const hash = sha1(n.content);
    if (this.index.get(n.id)?.hash === hash) return;
    const old = this.away.get(n.id);
    if (old?.hash !== hash) { this.queue.add(n.id); return; }
    this.away.delete(n.id);
    this.index.set(n.id, { hash, chunks: old.chunks, vecs: old.vecs });
    this._dirty = true;
  }

  // ids changed on disk (watcher, PDF text ready...)
  notesChanged(ids) {
    if (!this.extractor) return;
    for (const id of ids) {
      const n = this.vault.getAny(id);
      if (!n || !indexable(n)) this._leave(id); else this._want(n);
    }
    this._pump();
  }

  _pump() {
    if (this.pumping || !this.extractor) return;
    if (!this.enabled && !this._dirty) { this.state = 'off'; this.onChange(); return; } // turned off, here or on another PC
    if (!this.queue.size && !this._dirty) {
      this.state = 'ready';
      this.onChange();
      return;
    }
    this.pumping = true;
    this.state = 'indexing';
    this._notify();
    (async () => {
      let lastSave = Date.now();
      while (this.queue.size && this.enabled && this.extractor) {
        const id = this.queue.values().next().value;
        this.queue.delete(id);
        const n = this.vault.getAny(id);
        if (!n || !indexable(n)) continue;
        const content = n.content;
        this.working = true;
        try {
          const title = n.title || id.split('/').pop();
          // passages with almost no text (an empty journal skeleton: "Fait / Appris / À faire") look vaguely
          // like everything and would top every search: they are not indexed
          const chunks = chunkNote(n).filter(([s, e]) => hasSubstance(title, content.slice(s, e)));
          const vecs = [];
          const passages = chunks.map(([s, e]) => passageText(title, content.slice(s, e)));
          const wanted = () => Boolean(this.extractor) && this.state !== 'off';
          for (let i = 0; i < passages.length;) {
            if (this.giveWay.busy) { this._notify(); await this.giveWay.turn(wanted); }
            if (!wanted()) break;
            const texts = this._batch(passages, i);
            vecs.push(await this._embed(texts));
            i += texts.length;
          }
          if (!wanted()) continue; // turned off meanwhile: this note is not finished
          const all = new Int8Array(chunks.length * this.dims);
          let k = 0;
          for (const v of vecs) { all.set(v, k); k += v.length; }
          if (this.vault.getAny(id)?.content === content) { // still the same text
            this.away.delete(id);
            this.index.set(id, { hash: sha1(content), chunks, vecs: all });
            this._dirty = true;
          }
        } catch (e) {
          console.error('semantic: indexing failed for', id, e.message);
        } finally { this.working = false; }
        this._notify();
        // the whole index written again: rarely while the voice is heard
        if (Date.now() - lastSave > (this.giveWay.busy ? 5 * 60e3 : 30e3)) { this._dirty = false; await this._save(); lastSave = Date.now(); }
      }
      if (this._dirty) { this._dirty = false; await this._save(); }
      this.pumping = false;
      this._pump();
    })();
  }

  // the next passages, few enough to last BATCH_MS here (a batch costs its longest passage times their number); one at
  // least, one also to measure
  _batch(passages, from) {
    let n = 1;
    let longest = passages[from].length;
    while (this.pace && n < BATCH && from + n < passages.length) {
      longest = Math.max(longest, passages[from + n].length);
      if ((n + 1) * longest * this.pace > BATCH_MS) break;
      n++;
    }
    return passages.slice(from, from + n);
  }

  // texts -> int8 vectors (normalized embeddings * 127), model calls one at a time
  _embed(texts) {
    const run = this.running.then(async () => {
      const from = performance.now();
      const out = await this.extractor(texts);
      const pace = (performance.now() - from) / (texts.length * Math.max(...texts.map((t) => t.length)));
      this.pace = this.pace ? this.pace * 0.7 + pace * 0.3 : pace;
      this.dims = out.dims[1];
      const q = new Int8Array(out.data.length);
      for (let i = 0; i < q.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(out.data[i] * 127)));
      return q;
    });
    this.running = run.catch(() => {});
    return run;
  }

  async _embedQuery(text) {
    const run = this.running.then(async () => (await this.extractor([`query: ${text}`])).data);
    this.running = run.catch(() => {});
    return run;
  }

  // ---------- search ----------
  // every note of the index with its closest passage: [{ id, note, score (cosine), chunk: [from, to] }], in no order
  _closest(q, folder = null) {
    const d = q.length;
    const out = [];
    for (const [id, e] of this.index) {
      if (folder && !id.toLowerCase().startsWith(String(folder).toLowerCase())) continue;
      const n = this.vault.getAny(id);
      if (!n || !e.chunks.length) continue;
      let top = -Infinity; let topChunk = 0;
      for (let c = 0; c < e.chunks.length; c++) {
        let s = 0;
        const off = c * d;
        for (let k = 0; k < d; k++) s += q[k] * e.vecs[off + k];
        if (s > top) { top = s; topChunk = c; }
      }
      out.push({ id, note: n, score: top / 127, chunk: e.chunks[topChunk] });
    }
    return out;
  }

  // For the assistant's one search (lib/ask-search.js): how much closer than usual each note is to the question. The
  // cosines of this model all sit in a narrow band: `far` counts the spreads above the middle of the brain (3 and more:
  // it speaks of it). [] when the model is off, not ready, or longer than `ms`: the words answer alone.
  async near(query, { folder = null, ms = 900 } = {}) {
    if (!this.extractor || !this.index.size) return [];
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r(null), ms); });
    const q = await Promise.race([this._embedQuery(String(query).slice(0, 2000)).catch(() => null), late]);
    clearTimeout(timer);
    if (!q) return [];
    const all = this._closest(q, folder);
    const mean = all.reduce((s, x) => s + x.score, 0) / (all.length || 1);
    const spread = Math.sqrt(all.reduce((s, x) => s + (x.score - mean) ** 2, 0) / (all.length || 1)) || 1;
    for (const x of all) x.far = (x.score - mean) / spread;
    return all.sort((a, b) => b.score - a.score);
  }

  async search(query, { limit = 20, folder = null } = {}) {
    if (!this.extractor) {
      throw new Error(!this.enabled ? 'La recherche par le sens est désactivée (à activer dans la recherche de Cortex).'
        : !this.here ? 'La recherche par le sens n\'est pas encore activée sur ce PC (« Activer ici » dans la recherche de Cortex).'
          : 'La recherche par le sens démarre, réessaie dans un instant.');
    }
    const q = await this._embedQuery(String(query).slice(0, 2000));
    // hybrid: embeddings are weak on names and technical terms (restic, Kubernetes, a client's name...),
    // so the significant words of the question found as such in a note add a small bonus
    const words = [...new Set((fold(query).match(/[\p{L}\p{N}][\p{L}\p{N}_-]{3,}/gu) || []).filter((w) => !STOPWORDS.has(w)))]
      .map((w) => (w.length >= 7 ? w.slice(0, w.length - 2) : w)); // crude stem: "sauvegardes" ~ "sauvegarder"
    const best = this._closest(q, folder);
    for (const b of best) {
      if (!words.length) continue;
      const hay = fold(b.note.title + ' ' + b.id + ' ' + b.note.content);
      b.score += LEXICAL_WEIGHT * (words.filter((w) => hay.includes(w)).length / words.length);
    }
    best.sort((a, b) => b.score - a.score);
    return best.slice(0, limit).map(({ id, score, chunk, note }) => {
      const [s, e] = chunk;
      let excerpt = note.content.slice(s, Math.min(e, s + 320)).replace(/(^|\n)\s*#{1,6}\s+/g, '$1').replace(/\s+/g, ' ').trim();
      if (e > s + 320) excerpt += '…';
      const page = note.kind === 'pdf' ? (note.content.slice(0, s + 1).match(/--- page (\d+) ---/g) || []).pop()?.match(/\d+/)?.[0] : null;
      return { id, title: note.title, tags: note.tags, kind: note.kind || 'md', score: Math.round(score * 1000) / 1000, excerpt, ...(page ? { page: Number(page) } : {}) };
    });
  }
}

module.exports = { Semantic, chunkNote, passageText, MODEL, MODEL_REVISION, MODEL_SIZE_MB };
