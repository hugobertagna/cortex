// Full-text search over the vault, shared by the search view, the AI assistant and the MCP server.
//
// Query syntax (everything is accent- and case-insensitive):
//   mots            every word must appear (title, path or text; "serv" finds "serveur")
//   "phrase exacte" the exact sequence of words
//   -mot -"phrase"  exclude notes containing it
//   #tag  -#tag     notes with (without) that tag; "#cours" also matches "#cours/reseau"
//   tag:x           same as #x
//   titre:x         x must be in the title / path
//   dossier:x       notes whose path contains a folder starting with x (also folder:, in:)
//   type:pdf        only PDFs (type:note = only Markdown notes)
//   apres:2026-01-01 / avant:2026-12-31   modified after / before a date (also after:, before:)
// A word found nowhere is matched with typo tolerance ("dokcer" -> "docker"), ranked lower.
'use strict';

const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}_-]*/gu;
// notes, PDFs, documents, then mails and calendar events (vault.items)
const searchable = (vault) => (vault.searchable ? vault.searchable() : vault.notes.values());

// ---------- query parsing ----------
function parseQuery(query) {
  const q = { words: [], phrases: [], not: [], tags: [], notTags: [], title: [], folders: [], type: null, after: null, before: null };
  const re = /(-?)(?:(\w+):)?(?:"([^"]*)"?|(\S+))/gu;
  for (const m of String(query || '').matchAll(re)) {
    const neg = m[1] === '-';
    const key = m[2] ? fold(m[2]) : null;
    const quoted = m[3] !== undefined;
    let val = quoted ? m[3] : m[4] || '';
    if (!val.trim()) continue;
    const f = fold(val).trim();
    const date = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : t; };
    if (key === 'tag' || (!key && !quoted && f.startsWith('#'))) {
      const t = f.replace(/^#/, '');
      if (t) (neg ? q.notTags : q.tags).push(t);
    } else if (key === 'titre' || key === 'title') q.title.push(f);
    else if (key === 'dossier' || key === 'folder' || key === 'in') q.folders.push(f.replace(/^\/+|\/+$/g, ''));
    else if (key === 'type') q.type = /pdf/.test(f) ? 'pdf' : /drive/.test(f) ? 'drive' : /mail|courriel/.test(f) ? 'mail' : /agenda|event|evenement|rdv|calendrier/.test(f) ? 'event' : /doc|word|excel|tableur|ppt/.test(f) ? 'doc' : /pc|machine|ailleurs/.test(f) ? 'remote' : 'md';
    else if (key === 'apres' || key === 'after') q.after = date(val);
    else if (key === 'avant' || key === 'before') q.before = date(val) != null ? date(val) + 864e5 - 1 : null; // inclusive day
    else if (key && !quoted) {
      // "http://x" or "note:abc" are not operators: search the whole token as text
      (neg ? q.not : q.words).push(fold(m[0].replace(/^-/, '')));
    } else if (neg) q.not.push(f);
    else if (quoted) { if (f.includes(' ')) q.phrases.push(f); else q.words.push(f); }
    else q.words.push(f);
  }
  return q;
}

// ---------- typo tolerance ----------
// Damerau-Levenshtein (optimal string alignment) with an early exit above max.
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}
const maxTypos = (w) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);

// ---------- per-note index (cached until the note or its text changes) ----------
// The text of a PDF / document arrives later on the same note object: the cache checks the text too.
const docs = new WeakMap();
function docOf(n) {
  let d = docs.get(n);
  if (!d || d.src !== n.content || d.srcTitle !== n.title) {
    const text = fold(n.content);
    const title = fold(n.title + ' ' + n.id + (n.heading ? ' ' + n.heading : ''));
    d = { src: n.content, srcTitle: n.title, text, title, tokens: new Set([...(title.match(WORD_RE) || []), ...(text.match(WORD_RE) || [])]) };
    docs.set(n, d);
  }
  return d;
}

// vocabulary of the whole vault, for typo-tolerant matching (rebuilt when notes change)
const vocabs = new WeakMap();
function vocabulary(vault) {
  let v = vocabs.get(vault);
  const size = vault.notes.size + (vault.items ? vault.items.size : 0) + (vault.remote ? vault.remote.size : 0);
  if (!v || v.ver !== vault._ver || v.size !== size) {
    const words = new Set();
    for (const n of searchable(vault)) for (const t of docOf(n).tokens) if (t.length >= 4 && t.length <= 40) words.add(t);
    v = { ver: vault._ver, size, words: [...words] };
    vocabs.set(vault, v);
  }
  return v.words;
}

function fuzzyVariants(vault, word) {
  const max = maxTypos(word);
  if (!max) return [];
  const out = [];
  for (const t of vocabulary(vault)) {
    if (t === word || Math.abs(t.length - word.length) > max) continue;
    if (editDistance(word, t, max) <= max) out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

const count = (hay, needle) => {
  let c = 0;
  for (let i = hay.indexOf(needle); i >= 0 && c < 20; i = hay.indexOf(needle, i + needle.length)) c++;
  return c;
};

// ---------- snippets with highlight ranges in the ORIGINAL text ----------
function foldWithMap(s) {
  let out = '';
  const map = [];
  for (let i = 0; i < s.length; i++) {
    const f = fold(s[i]);
    for (let k = 0; k < f.length; k++) map.push(i);
    out += f;
  }
  map.push(s.length);
  return { out, map };
}
function snippets(content, terms, max = 2) {
  const { out, map } = foldWithMap(content);
  // the frontmatter (--- tags: ... ---) is not a useful excerpt: look in the body first
  const fm = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  const bodyAt = fm ? fm[0].length : 0;
  const bodyFold = map.findIndex((x) => x >= bodyAt);
  const res = [];
  const used = [];
  for (const term of terms) {
    let i = out.indexOf(term, bodyFold);
    if (i < 0) i = out.indexOf(term);
    if (i < 0) continue;
    const o0 = map[i];
    if (used.some(([a, b]) => o0 >= a && o0 < b)) continue; // already visible in an earlier excerpt
    // start at the beginning of the line holding the match when it is close, else ~50 chars before
    const floor = o0 >= bodyAt ? bodyAt : 0;
    let s = Math.max(floor, o0 - 50);
    const nl = content.lastIndexOf('\n', o0 - 1);
    if (nl >= s) s = nl + 1;
    while (s < o0 && /[\s#>*-]/.test(content[s])) s++; // skip Markdown line markers
    const e = Math.min(content.length, map[i + term.length] + 110);
    used.push([s, e]);
    const raw = content.slice(s, e);
    const text = (s > 0 ? '…' : '') + raw.replace(/\s/g, ' ') + (e < content.length ? '…' : '');
    const shift = s > 0 ? 1 - s : -s;
    // highlight every term inside the window
    const ranges = [];
    const fwStart = map.findIndex((x) => x >= s);
    const fwEnd = map.findIndex((x) => x >= e);
    const fw = out.slice(fwStart, fwEnd < 0 ? out.length : fwEnd);
    for (const t of terms) {
      for (let j = fw.indexOf(t); j >= 0; j = fw.indexOf(t, j + t.length)) {
        const a = map[fwStart + j] + shift;
        const b = map[fwStart + j + t.length] + shift;
        if (a >= 0 && b <= text.length) ranges.push([a, b]);
      }
    }
    ranges.sort((x, y) => x[0] - y[0]);
    const merged = [];
    for (const r of ranges) { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push(r); }
    res.push({ text, ranges: merged });
    if (res.length >= max) break;
  }
  return res;
}

// ---------- search ----------
// withItems: also mails and calendar events (else only with type:mail / type:agenda)
// any: the words become optional (at least one found; the words that say nothing, isStop, are left out), a result
// then tells which ones it lacks (`missing`) and the notes with the most words come first. For looseSearch only.
function search(vault, query, { limit = 30, tag = null, folder = null, withHits = false, withItems = true, any = false } = {}) {
  const q = parseQuery(query);
  if (any) q.words = [...new Set(q.words.filter((w) => !isStop(w)))];
  if (tag) q.tags.push(fold(tag).replace(/^#/, ''));
  const positives = [...q.words, ...q.phrases, ...q.title];
  // typo-tolerant variants, only for words that appear nowhere as typed
  const variants = new Map();
  for (const w of q.words) {
    let found = false;
    for (const n of searchable(vault)) { const d = docOf(n); if (d.text.includes(w) || d.title.includes(w)) { found = true; break; } }
    variants.set(w, found ? [] : fuzzyVariants(vault, w));
  }
  const folderRe = q.folders.map((f) => new RegExp('(^|/)@?' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  const out = [];
  for (const n of searchable(vault)) {
    if (folder && !n.id.toLowerCase().startsWith(String(folder).toLowerCase())) continue;
    if (q.type && (n.kind || 'md') !== q.type) continue;
    if (!q.type && !withItems && (n.kind === 'mail' || n.kind === 'event' || n.kind === 'drive')) continue;
    if (q.after != null && !(n.mtime >= q.after)) continue;
    if (q.before != null && !(n.mtime <= q.before)) continue;
    if (folderRe.length && !folderRe.every((re) => re.test(fold(n.folder || '')))) continue;
    const tags = n.tags.map(fold);
    const hasTag = (t) => tags.some((x) => x === t || x.startsWith(t + '/'));
    if (!q.tags.every(hasTag) || q.notTags.some(hasTag)) continue;
    const d = docOf(n);
    if (q.not.some((w) => d.text.includes(w) || d.title.includes(w))) continue;
    if (!q.title.every((w) => d.title.includes(w))) continue;
    if (!q.phrases.every((p) => d.text.includes(p) || d.title.includes(p))) continue;
    let score = 0;
    let ok = true;
    const missing = [];
    const marks = [...q.phrases, ...q.title];
    for (const w of q.words) {
      const inTitle = d.title.includes(w);
      const c = count(d.text, w);
      if (inTitle || c) {
        score += (inTitle ? 10 : 0) + Math.min(c, 20) + (d.tokens.has(w) ? 2 : 0); // whole word ranks above a fragment
        marks.push(w);
        continue;
      }
      const alt = (variants.get(w) || []).find((v) => d.tokens.has(v));
      if (!alt) { if (any) { missing.push(w); continue; } ok = false; break; }
      score += (d.title.includes(alt) ? 6 : 0) + Math.min(count(d.text, alt), 10) * 0.6;
      marks.push(alt);
    }
    if (!ok || (any && missing.length === q.words.length)) continue;
    for (const p of q.phrases) score += 15 + Math.min(count(d.text, p), 10);
    score += 12 * q.title.length;
    if (!positives.length) score = 1;
    const r = { id: n.id, title: n.title, tags: n.tags, score, kind: n.kind || 'md', mtime: n.mtime, marks, missing, note: n };
    out.push(r);
  }
  out.sort((a, b) => a.missing.length - b.missing.length || b.score - a.score || b.mtime - a.mtime);
  return out.slice(0, limit).map((r) => {
    const hits = r.marks.length ? snippets(r.note.content, [...new Set(r.marks)]) : [];
    const res = { id: r.id, title: r.title, tags: r.tags, score: Math.round(r.score * 10) / 10, snippets: hits.map((h) => h.text) };
    // text recognized on this PC (a picture, pages of a scan): said, it may hold reading errors (lib/ocr.js)
    if (r.note.ocr?.image || r.note.ocr?.pages?.length) res.recognized = 'texte reconnu, peut contenir des erreurs';
    if (any) res.missing = r.missing;
    if (withHits) Object.assign(res, { kind: r.kind, mtime: r.mtime, hits, terms: [...new Set(r.marks)] });
    return res;
  });
}

// ---------- helpers of the assistant's search ----------
// words that say nothing about the subject: never sent to Google Drive, never used to pick a passage
const STOP = new Set(('le la les l un une des du de d au aux et ou a en dans sur pour par avec sans chez vers ce cet cette ces ca cela '
  + 'mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs je j tu il elle on nous vous ils elles me m te t se s y ne n pas plus '
  + 'que qu qui quoi dont ou est sont etre ai as avons avez ont avoir quel quelle quels quelles comment combien pourquoi quand '
  + 'the of and or to in on for is are was my a an').split(' '));
const isStop = (w) => STOP.has(fold(w).replace(/^(?:[ldjmtsnc]|qu)['’]/, ''));

// A query of the assistant -> what to ask Google Drive (which searches inside the files itself), or null when
// the query is restricted to something a Drive file cannot be (a tag, a folder of the notes, type:mail…).
// The words are kept as typed (accents): Google does its own matching.
function driveWords(query, { folder = null } = {}) {
  const q = parseQuery(query);
  if ((q.type && q.type !== 'drive') || q.folders.length || q.tags.length || q.notTags.length) return null;
  if (folder && !/^drive(\/|$)/i.test(String(folder))) return null;
  const out = [];
  for (const m of String(query || '').matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"?|(\S+))/gu)) {
    if (m[1] === '-') continue;
    const key = m[2] ? fold(m[2]) : null;
    if (key && key !== 'titre' && key !== 'title') continue; // an operator, or "http://…"
    const quoted = m[3] !== undefined;
    const val = String(quoted ? m[3] : m[4] || '').replace(/["\\]/g, ' ').trim();
    if (!val || (!quoted && val.startsWith('#'))) continue;
    out.push(/\s/.test(val) ? `"${val}"` : val);
  }
  const words = out.filter((w) => w.startsWith('"') || !isStop(w));
  return words.length ? { words: words.join(' '), after: q.after, before: q.before } : null;
}

// The parts of a long text that hold the words of a query, so that a 60-page document is not read whole.
// -> { passages: [{ offset, text }], found: [words found], missing: [words found nowhere] }
function passages(text, query, { around = 700, max = 8, budget = 12000 } = {}) {
  const body = String(text || '');
  const q = parseQuery(query);
  const terms = [...new Set([...q.phrases, ...q.words, ...q.title])].filter((t) => t.length > 1 && !isStop(t));
  const { out, map } = foldWithMap(body);
  const spots = [];
  const found = [];
  for (const t of terms) {
    let n = 0;
    for (let i = out.indexOf(t); i >= 0 && n < 60; i = out.indexOf(t, i + t.length)) { spots.push(map[i]); n++; }
    if (n) found.push(t);
  }
  spots.sort((a, b) => a - b);
  const wins = [];
  for (const o of spots) {
    const s = Math.max(0, o - around);
    const e = Math.min(body.length, o + around);
    const last = wins[wins.length - 1];
    if (last && s <= last.e) last.e = Math.max(last.e, e); else wins.push({ s, e });
  }
  // the windows holding the most different words first, then back in reading order
  for (const w of wins) { const f = fold(body.slice(w.s, w.e)); w.score = found.filter((t) => f.includes(t)).length; }
  const kept = [];
  let used = 0;
  for (const w of [...wins].sort((a, b) => b.score - a.score || a.s - b.s)) {
    if (kept.length >= max || used + (w.e - w.s) > budget) continue;
    kept.push(w);
    used += w.e - w.s;
  }
  if (!kept.length && wins.length) kept.push({ s: wins[0].s, e: Math.min(wins[0].e, wins[0].s + budget) });
  kept.sort((a, b) => a.s - b.s);
  return {
    passages: kept.map((w) => ({ offset: w.s, text: (w.s > 0 ? '…' : '') + body.slice(w.s, w.e).trim() + (w.e < body.length ? '…' : '') })),
    found, missing: terms.filter((t) => !found.includes(t)),
  };
}

// The assistant's search: the exact one (every word), and when it finds almost nothing, the notes that hold only
// some of the words, marked `partial` with the words they lack (`missing`). One word too many (« Candide Voltaire
// résumé ») no longer gives an empty answer, and the model knows which results are not exact.
const FEW = 3; // fewer exact results than this: the partial ones are added
const MAX_PARTIAL = 5;
function looseSearch(vault, query, { limit = 15, folder = null } = {}) {
  const exact = vault.search(query, { limit, folder });
  if (exact.length >= FEW) return exact;
  const words = [...new Set(parseQuery(query).words.filter((w) => !isStop(w)))];
  if (words.length < 2) return exact;
  const have = new Set(exact.map((r) => r.id));
  const partial = vault.search(query, { limit: MAX_PARTIAL + exact.length, folder, any: true })
    .filter((r) => !have.has(r.id) && r.missing.length)
    .slice(0, MAX_PARTIAL)
    .map((r) => ({ ...r, partial: true }));
  return [...exact, ...partial];
}

// the results of a notes search followed by what Google Drive found (a file found by both is kept once, as Drive gives it)
function withDrive(found, drive) {
  if (!drive || !drive.length) return found;
  const ids = new Set(drive.map((d) => d.id).filter(Boolean));
  return [...found.filter((r) => !ids.has(r.id)), ...drive];
}

module.exports = { search, looseSearch, parseQuery, fold, editDistance, isStop, driveWords, passages, withDrive };
