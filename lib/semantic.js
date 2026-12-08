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
const BATCH = 8;

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const { fold } = require('./search');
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
  constructor(vault, { cacheDir, onChange } = {}) {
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
    this.queue = new Set();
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
      download: this.download, indexed: this.index.size, pending: this.queue.size, total,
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
        const { pipeline, env } = require('@huggingface/transformers');
        env.cacheDir = this.cacheDir;
        fs.mkdirSync(this.cacheDir, { recursive: true });
        const files = new Map();
        this.extractor = await pipeline('feature-extraction', MODEL, {
          dtype: DTYPE,
          revision: MODEL_REVISION,
          progress_callback: (p) => {
            if (p.status === 'progress' && p.total) {
              files.set(p.file, [p.loaded, p.total]);
              let loaded = 0; let total = 0;
              for (const [l, t] of files.values()) { loaded += l; total += t; }
              this.download = { loaded, total };
              this._notify();
            }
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
        this.index.set(id, { hash: e.hash, chunks: e.chunks, vecs: new Int8Array(b.buffer, b.byteOffset, b.length) });
      }
    } catch { /* first run or unreadable: rebuilt */ }
  }

  _save() {
    const notes = {};
    for (const [id, e] of this.index) notes[id] = { hash: e.hash, chunks: e.chunks, vecs: Buffer.from(e.vecs.buffer, e.vecs.byteOffset, e.vecs.byteLength).toString('base64') };
    fs.mkdirSync(this.indexDir, { recursive: true });
    const tmp = path.join(this.indexDir, 'index.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify({ version: INDEX_VERSION, model: MODEL, dims: this.dims, notes }));
    fs.renameSync(tmp, path.join(this.indexDir, 'index.json'));
  }

  // ---------- indexing ----------
  sync() {
    for (const id of this.index.keys()) if (!this.vault.getAny(id) || !indexable(this.vault.getAny(id))) this.index.delete(id);
    for (const n of this.vault.searchable()) {
      if (!indexable(n)) continue;
      const e = this.index.get(n.id);
      if (!e || e.hash !== sha1(n.content)) this.queue.add(n.id);
    }
    this._pump();
  }

  // ids changed on disk (watcher, PDF text ready...)
  notesChanged(ids) {
    if (!this.extractor) return;
    for (const id of ids) {
      const n = this.vault.getAny(id);
      if (!n || !indexable(n)) { if (this.index.delete(id)) this._dirty = true; continue; }
      const e = this.index.get(id);
      if (!e || e.hash !== sha1(n.content)) this.queue.add(id);
    }
    this._pump();
  }

  _pump() {
    if (this.pumping || !this.extractor) return;
    if (!this.queue.size) {
      if (this._dirty) { this._save(); this._dirty = false; }
      this.state = 'ready';
      this.onChange();
      return;
    }
    this.pumping = true;
    this.state = 'indexing';
    this._notify();
    (async () => {
      let lastSave = Date.now();
      while (this.queue.size && this.enabled) {
        const id = this.queue.values().next().value;
        this.queue.delete(id);
        const n = this.vault.getAny(id);
        if (!n || !indexable(n)) continue;
        const content = n.content;
        try {
          const title = n.title || id.split('/').pop();
          // passages with almost no text (an empty journal skeleton: "Fait / Appris / À faire") look vaguely
          // like everything and would top every search: they are not indexed
          const chunks = chunkNote(n).filter(([s, e]) => hasSubstance(title, content.slice(s, e)));
          const vecs = [];
          for (let i = 0; i < chunks.length; i += BATCH) {
            const texts = chunks.slice(i, i + BATCH).map(([s, e]) => passageText(title, content.slice(s, e)));
            vecs.push(await this._embed(texts));
            await new Promise((r) => setImmediate(r)); // keep the server responsive
          }
          const all = new Int8Array(chunks.length * this.dims);
          let k = 0;
          for (const v of vecs) { all.set(v, k); k += v.length; }
          if (this.vault.getAny(id)?.content === content) { // still the same text
            this.index.set(id, { hash: sha1(content), chunks, vecs: all });
            this._dirty = true;
          }
        } catch (e) {
          console.error('semantic: indexing failed for', id, e.message);
        }
        this._notify();
        if (Date.now() - lastSave > 30000) { this._save(); this._dirty = false; lastSave = Date.now(); }
      }
      this.pumping = false;
      this._pump();
    })();
  }

  // texts -> int8 vectors (normalized embeddings * 127), model calls one at a time
  _embed(texts) {
    const run = this.running.then(async () => {
      const out = await this.extractor(texts, { pooling: 'mean', normalize: true });
      this.dims = out.dims[1];
      const q = new Int8Array(out.data.length);
      for (let i = 0; i < q.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(out.data[i] * 127)));
      return q;
    });
    this.running = run.catch(() => {});
    return run;
  }

  async _embedQuery(text) {
    const run = this.running.then(async () => (await this.extractor([`query: ${text}`], { pooling: 'mean', normalize: true })).data);
    this.running = run.catch(() => {});
    return run;
  }

  // ---------- search ----------
  async search(query, { limit = 20, folder = null } = {}) {
    if (!this.extractor) {
      throw new Error(!this.enabled ? 'La recherche par le sens est désactivée (à activer dans la recherche de Cortex).'
        : !this.here ? 'La recherche par le sens n\'est pas encore activée sur ce PC (« Activer ici » dans la recherche de Cortex).'
          : 'La recherche par le sens démarre, réessaie dans un instant.');
    }
    const q = await this._embedQuery(String(query).slice(0, 2000));
    const d = q.length;
    // hybrid: embeddings are weak on names and technical terms (restic, Kubernetes, a client's name...),
    // so the significant words of the question found as such in a note add a small bonus
    const words = [...new Set((fold(query).match(/[\p{L}\p{N}][\p{L}\p{N}_-]{3,}/gu) || []).filter((w) => !STOPWORDS.has(w)))]
      .map((w) => (w.length >= 7 ? w.slice(0, w.length - 2) : w)); // crude stem: "sauvegardes" ~ "sauvegarder"
    const best = [];
    for (const [id, e] of this.index) {
      if (folder && !id.toLowerCase().startsWith(String(folder).toLowerCase())) continue;
      const n = this.vault.getAny(id);
      if (!n || !e.chunks.length) continue;
      let top = -1; let topChunk = 0;
      for (let c = 0; c < e.chunks.length; c++) {
        let s = 0;
        const off = c * d;
        for (let k = 0; k < d; k++) s += q[k] * e.vecs[off + k];
        if (s > top) { top = s; topChunk = c; }
      }
      let bonus = 0;
      if (words.length) {
        const hay = fold(n.title + ' ' + n.id + ' ' + n.content);
        bonus = LEXICAL_WEIGHT * (words.filter((w) => hay.includes(w)).length / words.length);
      }
      best.push({ id, score: top / 127 + bonus, chunk: e.chunks[topChunk], note: n });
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
