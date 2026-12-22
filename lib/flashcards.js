// Flashcards with spaced repetition, written in the notes the way the Obsidian plugin « Spaced Repetition »
// (st3v3nmw/obsidian-spaced-repetition) writes them, so the same notes work in both and on every PC:
//   - a note is a deck when it carries the tag #flashcards (in its text, or in tags: of its frontmatter);
//     #flashcards/maths is the deck « maths ». A tag-only line changes the deck of the cards after it; a tag at
//     the start of a card's line is for that card only. Cards before the first tag: the note's first deck.
//   - a card on one line: « Question::Answer »; on several lines: the question, a line « ? » alone, the answer,
//     up to an empty line (a line with « :: » in the answer is a card of its own, and the plugin then drops the
//     unfinished « ? » card: so does Cortex). « ::: » and « ?? » (two-way cards) and clozes are the plugin's: left alone, not shown.
//   - the planning is an HTML comment after the card: <!--SR:!AAAA-MM-JJ,interval,ease--> (due day, days, ease in
//     %): on the card's line for a one-line card, on the line after the answer for the others (the plugin reads
//     both places). A card without one is new. Nothing else is stored: the notes are the only truth.
// Only the notes of the folder of notes count (never a plugged folder, _brain, _templates, Moi), like the tasks.
// A deck set aside (« Mettre de côté », a course that is over) is no longer proposed: its key is kept in the folder
// of notes' .cortex.json (« flashcards »: { « aside »: […] }), never in its notes, which stay as the plugin reads them.
//
// The algorithm (SM-2 as the plugin's « SM-2-OSR », without its random spread, so that two PCs agree):
//   new card: interval 1, ease 250 (BASE_EASE). Late by L days (today - due, 0 when on time or new):
//   « À revoir » (1) ease - 20 (never under 130), interval 1: tomorrow
//   « Difficile » (2) ease - 20 (never under 130), interval max(1, (interval + L/4) × 0.5)
//   « Bien » (3)      ease unchanged,               interval (interval + L/2) × ease / 100
//   « Facile » (4)    ease + 20,                    interval (interval + L) × ease / 100 × 1.3
//   then the interval is rounded to whole days, at least 1 and at most 36525, and due = today + interval.
//   New card: « Bien » → 3 days (2.5 rounded), « Facile » → 4 (3.51), « Difficile » and « À revoir » → 1.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir } = require('./items');

const BASE_EASE = 250;
const MIN_EASE = 130;
const EASY_BONUS = 1.3;
const HARD_FACTOR = 0.5;
const MAX_INTERVAL = 36525;
const NEW_PER_DAY = 20; // new cards shown per day (counted on this PC)
const MAX_SESSION = 300;
const NEW_DATE = '2000-01-01'; // what the plugin writes for a card never reviewed among reviewed siblings
const GRADES = ['again', 'hard', 'good', 'easy']; // keys 1 to 4
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && ymd(new Date(s + 'T12:00:00')) === s;
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);

// ---------- reading ----------
const SR = /<!--SR:([^>]*?)-->/;
const SR_SPACED = /[ \t]?<!--SR:[^>]*?-->/;
const FLASH_TAG = /(^|[\s,;])#flashcards(?:\/([^\s#,;]+))?(?=$|[\s,;])/giu;
const BLOCK_ID = /\s\^[\w-]+\s*$/;
const LIST_MARK = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;
// what « :: » must not be found in: inline code, the SR comment, an address, a [[link]], the target of a [link](…)
const blank = (m) => ' '.repeat(m.length);
const mask = (line) => line.replace(/`[^`]*`/g, blank).replace(/<!--[\s\S]*?-->/g, blank)
  .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s)>\]]*/gi, blank).replace(/<[^>\s]+>/g, blank)
  .replace(/\[\[[^\]]*\]\]/g, blank).replace(/\]\([^)]*\)/g, blank);

// « !2026-12-10,3,250 » (the first schedule when several are kept) → { due, interval, ease }, or null: new
function readSchedule(inner) {
  const m = /^!(\d{4}-\d{2}-\d{2}),(\d+(?:\.\d+)?),(\d+)/.exec(String(inner || '').trim());
  if (!m || m[1] === NEW_DATE || !isDay(m[1])) return null;
  return { due: m[1], interval: Math.max(1, Math.round(Number(m[2]))), ease: Math.max(MIN_EASE, Number(m[3])) };
}
const formatSchedule = (s) => `<!--SR:!${s.due},${s.interval},${s.ease}-->`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const deckName = (key, shown) => (key ? (shown || key).split('/').filter(Boolean).map(cap).join(' / ') : 'Général');

function tagsIn(line) { // the #flashcards tags of a line, outside inline code: [{ key, shown, at }]
  const out = [];
  const m0 = line.replace(/`[^`]*`/g, blank);
  for (const m of m0.matchAll(FLASH_TAG)) {
    const sub = (m[2] || '').replace(/\/+$/, '');
    out.push({ key: sub.toLowerCase(), shown: sub, at: m.index + m[1].length });
  }
  return out;
}
const tagOnly = (line) => !line.replace(/`[^`]*`/g, 'x').replace(/(^|\s)#[^\s#]+/g, ' ').trim();

// the frontmatter's tags: tags: [a, b] · tags: a b · tags:\n  - a
function frontmatter(lines) {
  if (lines[0] !== '---') return { end: 0, decks: [] };
  let end = 1;
  while (end < lines.length && lines[end] !== '---' && lines[end] !== '...') end++;
  if (end >= lines.length) return { end: 0, decks: [] };
  const tags = [];
  for (let i = 1; i < end; i++) {
    const m = /^(tags?)\s*:\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    if (m[2].trim()) tags.push(...m[2].replace(/^\[|\]$/g, '').split(/[,\s]+/));
    for (let j = i + 1; j < end && /^\s*-\s+/.test(lines[j]); j++) tags.push(lines[j].replace(/^\s*-\s+/, ''));
  }
  const decks = [];
  for (const t of tags) {
    const s = t.trim().replace(/^["']|["']$/g, '').replace(/^#/, '');
    const m = /^flashcards(?:\/(.+))?$/i.exec(s);
    if (m) { const sub = (m[1] || '').replace(/\/+$/, ''); decks.push({ key: sub.toLowerCase(), shown: sub }); }
  }
  return { end: end + 1, decks };
}

const fingerprint = (question, answer, sr, n) => crypto.createHash('sha1').update(`${question}\u0000${answer}\u0000${sr}\u0000${n}`).digest('hex').slice(0, 12);

/**
 * The cards of a note's text: [{ question, answer, line, end, multi, sched, sr, deck, deckName, hash }]
 * line / end: first and last line of the card (0-based, its SR comment included); sr: { line, same } where the
 * comment is (same: on a line of the card's text) or null; deck: the deck's key ('' = #flashcards alone), null
 * when the note is not a deck; hash: what POST /api/flashcards/review takes back (its text and its planning:
 * a card reviewed or changed since the page read it is not found).
 */
function parse(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\r$/, ''));
  const fm = frontmatter(lines);
  let first = fm.decks[0] || null;
  let fence = null;
  if (!first) {
    for (let i = fm.end; i < lines.length && !first; i++) {
      const f = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
      if (f) { fence = fence ? (lines[i].trim().startsWith(fence) ? null : fence) : f[1]; continue; }
      if (!fence) first = tagsIn(lines[i])[0] || null;
    }
    fence = null;
  }
  const tagged = Boolean(first);
  let deck = first;
  const cards = [];
  const seen = new Map();
  const push = (c, own) => {
    const d = own || deck;
    const srText = c.sr ? (SR.exec(lines[c.sr.line]) || [''])[0] : '';
    // the rank among the cards of the same text, whatever their planning: reviewing the first of two identical
    // cards changes its fingerprint (its planning), never the second one's
    const k = `${c.question}\u0000${c.answer}`;
    const n = seen.get(k) || 0;
    seen.set(k, n + 1);
    cards.push({ ...c, deck: tagged ? d.key : null, deckName: tagged ? deckName(d.key, d.shown) : null, hash: fingerprint(c.question, c.answer, srText, n) });
  };
  let para = -1; // first line of the paragraph the next « ? » would make a question of
  let deckAtPara = deck; // the deck before it: a tag at the start of a question is for that card only
  for (let i = fm.end; i < lines.length; i++) {
    const line = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence || f) { // a code block: never a card, nor a tag
      if (fence) { if (line.trim().startsWith(fence)) fence = null; } else fence = f[1];
      para = -1;
      continue;
    }
    if (/^\s*<!--/.test(line) && !/^<!--SR:/.test(line)) { // an HTML comment: skipped whole
      while (i < lines.length - 1 && !lines[i].includes('-->')) i++;
      para = -1;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || /^#{1,6}\s/.test(line)) { para = -1; continue; }
    const tags = tagsIn(line);
    if (tags.length && tagOnly(line)) { deck = tags[tags.length - 1]; para = -1; continue; }
    if (trimmed === '?' || trimmed === '??') { // a card on several lines (« ?? »: the plugin's two-way card, skipped)
      let j = i + 1;
      const answer = [];
      let sr = null;
      let cut = false;
      let inFence = null;
      for (; j < lines.length; j++) {
        const l = lines[j];
        const g = /^\s*(`{3,}|~{3,})/.exec(l);
        if (inFence) { answer.push(l); if (l.trim().startsWith(inFence)) inFence = null; continue; }
        if (g) { inFence = g[1]; answer.push(l); continue; }
        if (!l.trim()) break;
        if (/^<!--SR:/.test(l)) { sr = { line: j, same: false }; j++; break; }
        if (mask(l).includes('::')) { cut = true; break; } // a one-line card: the plugin drops the unfinished one
        if (SR.test(l)) { sr = { line: j, same: true }; answer.push(l.replace(SR_SPACED, '')); j++; break; }
        answer.push(l);
      }
      const q = para >= 0 ? lines.slice(para, i) : [];
      if (trimmed === '?' && !cut && q.length && answer.join('').trim()) {
        const own = tagsIn(q[0]).find((t) => t.at === q[0].search(/\S/));
        if (own) q[0] = q[0].replace(/^\s*(#flashcards\S*\s*)+/i, '');
        push({ question: q.join('\n').trim(), answer: answer.join('\n').replace(BLOCK_ID, '').trim(), line: para, end: j - 1, multi: true, sched: sr ? readSchedule(SR.exec(lines[sr.line])[1]) : null, sr }, own);
        if (own) deck = deckAtPara;
      }
      i = j - 1;
      para = -1;
      continue;
    }
    const masked = mask(line);
    const at = masked.indexOf('::');
    if (at < 0 || masked.includes(':::')) { // a line of text: may become the question of a « ? »; its tag changes the deck
      if (para < 0) { para = i; deckAtPara = deck; }
      if (tags.length) deck = tags[tags.length - 1];
      continue;
    }
    // a card on one line
    const own = tags.find((t) => t.at === line.search(/\S/));
    let question = line.slice(0, at).replace(LIST_MARK, '');
    if (own) question = question.replace(/^\s*(#flashcards\S*\s*)+/i, '');
    question = question.trim();
    let answer = line.slice(at + 2);
    let sr = null;
    if (SR.test(answer)) sr = { line: i, same: true };
    else if (i + 1 < lines.length && /^<!--SR:/.test(lines[i + 1])) sr = { line: i + 1, same: false };
    answer = answer.replace(SR_SPACED, '').replace(BLOCK_ID, '').trim();
    para = -1;
    if (!question || !answer) continue;
    push({ question, answer, line: i, end: sr ? sr.line : i, multi: false, sched: sr ? readSchedule(SR.exec(lines[sr.line])[1]) : null, sr }, own);
    if (sr && !sr.same) i++;
  }
  return cards;
}

// ---------- planning ----------
function grade(g) {
  const i = typeof g === 'number' || /^\d$/.test(String(g)) ? Number(g) - 1 : GRADES.indexOf(String(g));
  if (!(i >= 0 && i < 4)) throw fail('Réponse attendue : À revoir, Difficile, Bien ou Facile.');
  return GRADES[i];
}
/** The next planning of a card: sched (null: new), g: 'again' | 'hard' | 'good' | 'easy' (or 1 to 4), today AAAA-MM-JJ. */
function schedule(sched, g, today) {
  const r = grade(g);
  let ease = sched ? sched.ease : BASE_EASE;
  let ivl = Math.max(1, sched ? sched.interval : 1);
  const late = sched ? Math.max(0, daysBetween(sched.due, today)) : 0;
  if (r === 'easy') { ease += 20; ivl = ((ivl + late) * ease) / 100 * EASY_BONUS; }
  else if (r === 'good') ivl = ((ivl + late / 2) * ease) / 100;
  else if (r === 'hard') { ease = Math.max(MIN_EASE, ease - 20); ivl = Math.max(1, (ivl + late / 4) * HARD_FACTOR); }
  else { ease = Math.max(MIN_EASE, ease - 20); ivl = 1; }
  ivl = Math.min(MAX_INTERVAL, Math.max(1, Math.round(ivl)));
  return { due: addDays(today, ivl), interval: ivl, ease: Math.round(ease) };
}
// what each answer would give, in days (shown under the four buttons)
const nextDays = (sched, today) => Object.fromEntries(GRADES.map((g) => [g, schedule(sched, g, today).interval]));

/**
 * The text with the new planning of one card: only its SR comment changes (or is added), the rest stays byte for
 * byte, CRLF line ends included. card: a card of parse(text), or its hash. 409 when it is no longer there.
 */
function apply(text, card, sched) {
  const src = String(text);
  const hash = typeof card === 'string' ? card : card?.hash;
  const c = parse(src).find((x) => x.hash === hash);
  if (!c) throw fail('Cette fiche a changé entre-temps : la révision est rechargée.', 409);
  const comment = formatSchedule(sched);
  const raw = src.split('\n'); // each line keeps its \r
  const crOf = (l) => (l.endsWith('\r') ? '\r' : '');
  if (c.sr) {
    raw[c.sr.line] = raw[c.sr.line].replace(SR, comment);
  } else if (!c.multi) {
    const l = raw[c.line];
    const cr = crOf(l);
    const body = cr ? l.slice(0, -1) : l;
    const id = BLOCK_ID.exec(body);
    raw[c.line] = (id ? `${body.slice(0, id.index).replace(/\s+$/, '')} ${comment}${body.slice(id.index)}` : body.replace(/(\s*)$/, ` ${comment}$1`)) + cr;
  } else if (c.end === raw.length - 1) { // the last line of the file, without a line end
    raw[c.end] += (src.includes('\r\n') ? '\r\n' : '\n') + comment;
  } else {
    raw.splice(c.end + 1, 0, comment + crOf(raw[c.end]));
  }
  return raw.join('\n');
}

// ---------- the decks of the folder of notes ----------
const isOwnNote = (n) => !n.source && !n.isTemplate && (!n.kind || n.kind === 'md') && !n.textStatus && typeof n.content === 'string'
  && !/^(_brain|_templates|\.trash)(\/|$)/i.test(n.id) && !/^moi(\/|$)/i.test(n.id) && !/^[.@]/.test(n.id);

// every card of every deck, in the order of the notes (cached until a note changes)
function allCards(vault) {
  const c = vault._flashcards;
  if (c && c.ver === vault._ver && c.size === vault.notes.size) return c.list;
  const list = [];
  const notes = [...vault.notes.values()].filter((n) => isOwnNote(n) && /flashcards/i.test(n.content)).sort((a, b) => a.id.localeCompare(b.id));
  for (const n of notes) for (const card of parse(n.content)) if (card.deck !== null) list.push({ ...card, note: n.id });
  vault._flashcards = { ver: vault._ver, size: vault.notes.size, list };
  return list;
}

// how many new cards were seen today, on this PC (local data, never in the notes)
const counterFile = (vault) => path.join(dataDir(vault.root), 'flashcards.json');
function newSeen(vault, today) {
  try { const j = JSON.parse(fs.readFileSync(counterFile(vault), 'utf8')); return j.day === today ? Number(j.fresh) || 0 : 0; } catch { return 0; }
}
function countNew(vault, today) {
  const n = newSeen(vault, today) + 1;
  try { fs.mkdirSync(path.dirname(counterFile(vault)), { recursive: true }); fs.writeFileSync(counterFile(vault), JSON.stringify({ day: today, fresh: n })); } catch { /* not writable: counted again */ }
  return n;
}

// ---------- the decks set aside ----------
// Their keys, in <folder of notes>/.cortex.json: synced, so a deck put away on one PC (or on the user's server, from
// the phone) is put away everywhere, like the planning of its cards; only keys of decks are written, the same on
// every PC. The file is another PC's too (and anyone's who can write in a shared folder of notes): what is read is a
// list of short texts and nothing else; read again when it changes (no watcher looks at it).
const MAX_ASIDE = 500;
const UNREADABLE = "Les réglages du dossier de notes (.cortex.json) ne se lisent pas pour l'instant : réessaie dans un moment.";
const configFile = (vault) => path.join(vault.root, '.cortex.json');
const isObject = (o) => Boolean(o) && typeof o === 'object' && !Array.isArray(o);
const asideOf = (cfg) => {
  const list = isObject(cfg) && isObject(cfg.flashcards) ? cfg.flashcards.aside : null;
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((k) => typeof k === 'string' && k.length <= 200).map((k) => k.toLowerCase()))].sort().slice(0, MAX_ASIDE);
};
function aside(vault) { // the keys set aside (a Set)
  const file = configFile(vault);
  let st = null;
  try { st = fs.statSync(file); } catch { /* no config: nothing set aside */ }
  const stamp = st ? `${st.mtimeMs}|${st.size}` : '';
  const c = vault._flashAside;
  if (c && c.stamp === stamp) return c.keys;
  let keys = [];
  if (st) { try { keys = asideOf(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* unreadable: nothing set aside */ } }
  vault._flashAside = { stamp, keys: new Set(keys) };
  return vault._flashAside.keys;
}
/**
 * Sets a deck aside (on) or takes it back: its key (« maths », '' for #flashcards alone) added to or removed from
 * .cortex.json, the rest of the file kept. Returns the keys set aside. 404: no such deck to set aside; 409: the
 * file is there but cannot be read (half synced, a conflict): never written over, the plugged folders are in it.
 */
function setAside(vault, deck, on) {
  if (typeof deck !== 'string' || deck.length > 200) throw fail('Paquet attendu.');
  const key = deck.toLowerCase();
  const file = configFile(vault);
  let cfg = {};
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail(UNREADABLE, 409); }
  if (text !== null) {
    try { cfg = JSON.parse(text); } catch { cfg = null; }
    if (!isObject(cfg)) throw fail(UNREADABLE, 409);
  }
  const keys = new Set(asideOf(cfg));
  if (on && !allCards(vault).some((c) => c.deck === key)) throw fail('Ce paquet de fiches est introuvable.', 404);
  if (Boolean(on) === keys.has(key)) return [...keys].sort();
  if (on) keys.add(key); else keys.delete(key);
  const list = [...keys].sort();
  const rest = isObject(cfg.flashcards) ? { ...cfg.flashcards } : {};
  if (list.length) rest.aside = list; else delete rest.aside;
  if (Object.keys(rest).length) cfg.flashcards = rest; else delete cfg.flashcards;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  vault._flashAside = null;
  return list;
}
// the cards of the decks that are proposed (not set aside): what today's review, the counts and the week's review read
function activeCards(vault) {
  const away = aside(vault);
  return away.size ? allCards(vault).filter((c) => !away.has(c.deck)) : allCards(vault);
}

// the new cards, deck after deck in turn (the first new one of each deck, then the second…): a deck with many new
// cards never takes the whole day's limit from the others
function inTurn(cards) {
  const byDeck = new Map();
  for (const c of cards) { if (!byDeck.has(c.deck)) byDeck.set(c.deck, []); byDeck.get(c.deck).push(c); }
  const lists = [...byDeck.values()];
  const out = [];
  for (let i = 0; out.length < cards.length; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

// the cards of the day: the due ones, and the new ones within the day's limit (left), shared between the decks in
// turn when every deck is reviewed; one deck alone may use the whole of what is left. Never a deck set aside.
function ofToday(vault, today, { limit = NEW_PER_DAY } = {}) {
  const all = activeCards(vault);
  const left = Math.max(0, limit - newSeen(vault, today));
  const due = all.filter((c) => c.sched && c.sched.due <= today);
  const unseen = all.filter((c) => !c.sched);
  const fresh = inTurn(unseen).slice(0, left);
  return { all, due, unseen, fresh, left };
}

/**
 * The decks: { today, decks: [{ key, name, total, due, fresh, unseen }], aside: [{ key, name, total }], total, due,
 * fresh, newLimit, newSeen }.
 * A deck's fresh: the new cards its own « Réviser » would show today (what is left of the day's limit, at most);
 * the total fresh: those of « Tout réviser » (the limit once). unseen: the cards never reviewed.
 * aside: the decks set aside that still have cards, counted nowhere else (total, due and fresh are without them).
 */
function due(vault, today, opts = {}) {
  const { all, due: d, unseen, fresh, left } = ofToday(vault, today, opts);
  const decks = new Map();
  const of = (c) => {
    if (!decks.has(c.deck)) decks.set(c.deck, { key: c.deck, name: c.deckName, total: 0, due: 0, fresh: 0, unseen: 0 });
    return decks.get(c.deck);
  };
  for (const c of all) of(c).total++;
  for (const c of d) of(c).due++;
  for (const c of unseen) of(c).unseen++;
  for (const k of decks.values()) k.fresh = Math.min(left, k.unseen);
  const byName = (a, b) => (a.key === '' ? -1 : b.key === '' ? 1 : a.name.localeCompare(b.name, 'fr'));
  const list = [...decks.values()].sort(byName);
  const keys = aside(vault);
  const away = new Map();
  if (keys.size) {
    for (const c of allCards(vault)) {
      if (!keys.has(c.deck)) continue;
      if (!away.has(c.deck)) away.set(c.deck, { key: c.deck, name: c.deckName, total: 0 });
      away.get(c.deck).total++;
    }
  }
  return { today, decks: list, aside: [...away.values()].sort(byName), total: all.length, due: d.length, fresh: fresh.length, newLimit: opts.limit ?? NEW_PER_DAY, newSeen: newSeen(vault, today) };
}

/** The cards to review today, of one deck (its key) or of all (deck null), mixed the same way all day long; of a deck set aside: none. */
function session(vault, today, deck = null, opts = {}) {
  const { due: d, unseen, fresh, left } = ofToday(vault, today, opts);
  const mix = (c) => crypto.createHash('sha1').update(`${today}|${c.note}|${c.hash}`).digest('hex');
  const mine = (c) => deck === null || c.deck === deck;
  const news = deck === null ? fresh : unseen.filter(mine).slice(0, left); // one deck: what is left of the day's limit
  const cards = [...d.filter(mine), ...news]
    .map((c) => ({ c, k: mix(c) })).sort((a, b) => a.k.localeCompare(b.k)).slice(0, MAX_SESSION)
    .map(({ c }) => ({ note: c.note, key: c.hash, question: c.question, answer: c.answer, deck: c.deck, deckName: c.deckName, isNew: !c.sched, next: nextDays(c.sched, today) }));
  return { today, deck, cards };
}

/**
 * The user's answer to one card: its new planning written in its note (vault.write: history kept).
 * ref: { note, key, grade }. The text is read again from the disk: a card changed or already reviewed elsewhere
 * is a 409. The caller has checked that the note is on this PC (not online only).
 */
function review(vault, ref, today) {
  const g = grade(ref.grade);
  const n = vault.notes.get(String(ref.note || ''));
  if (!n || !isOwnNote(n)) throw fail('Note introuvable : la révision est rechargée.', 404);
  let text;
  try { text = fs.readFileSync(vault.safePath(n.id), 'utf8'); } catch { throw fail('Note introuvable : la révision est rechargée.', 404); }
  const card = parse(text).find((c) => c.hash === String(ref.key || '') && c.deck !== null);
  if (!card) throw fail('Cette fiche a changé entre-temps : la révision est rechargée.', 409);
  const sched = schedule(card.sched, g, today);
  const next = apply(text, card, sched);
  vault.write(n.id, next, { reason: 'revision' });
  if (!card.sched) countNew(vault, today);
  const now = parse(next).find((c) => c.line === card.line);
  return { note: n.id, key: now ? now.hash : null, grade: g, wasNew: !card.sched, ...sched };
}

module.exports = {
  parse, schedule, nextDays, apply, due, session, review, allCards, activeCards, aside, setAside, newSeen, isOwnNote, readSchedule, formatSchedule,
  GRADES, BASE_EASE, MIN_EASE, NEW_PER_DAY,
};
