// The assistant's one search (its tool search_notes, both engines and mcp.js): a question as it was said goes in, the
// sources that answer come out, with enough of their text to answer without opening them. The search the user types
// (lib/search.js, every word must match) is not this one, and is not slowed by it.
// What it does with « c'est combien une coupe chez le gai lec » or « l'avis d'échéance de janvier »:
//   - the small words go; what is left counts by its rarity in this brain, and none of them is compulsory;
//   - a word written another way (plural, verb, typo), and a name that sounds the same (lib/sounds.js), count too;
//   - a time that was said (lib/said-dates.js) puts what is from then first;
//   - the search by meaning (lib/semantic.js, when it is ready) is one more opinion in the same ranking;
//   - Google Drive is asked at the same time (its own search, inside the files);
//   - nothing clear: said so, with what was looked at, so that the assistant neither guesses nor searches five times.
// Query operators ("phrase", -word, #tag, titre:, dossier:, type:, apres:, avant:, tri:date) keep their strict meaning.
// Read only; what a third party wrote comes back framed (lib/third-party.js).
'use strict';
const { search, parseQuery, fold, editDistance, maxTypos, docOf, keepDoc, searchable, plainTitle, isStop, withDrive } = require('./search');
const { soundOf, soundsOfRun, soundGap, gapAllowed, MIN_KEY } = require('./sounds');
const { when } = require('./said-dates');
const thirdParty = require('./third-party');

const LIMIT = 8;
const FULL = 3; // the first ones come with a long excerpt
const LONG = 900;
const SHORT = 220;
const MEANING_MS = 700; // past that, the words answer alone
const WAIT_MS = 2500; // just started: what is not read after that is done without, and said
const DRIVE_MS = 1500; // Google, at most
const SURE_MS = 350; // Google, when the brain already answers clearly and no word asks for a file
const FILES = /\b(?:drive|google|fichiers?|documents?|docs?|pdf|dossiers?|partages?|partagee?s?|tableaux?|tableurs?|presentations?|diapos?|formulaires?)\b/;
const CROWD = 3; // more sources than that as close by their meaning: a subject, not an answer
const CLEAR = 0.42; // under it, a source only looks like the question
const MOST = 0.5; // the part of the words, by their weight, that a source must hold to answer by its words alone
const ALMOST = 0.7; // the same, when the word that says the most is missing
const OTHERS = 6; // other words for the same thing, given by the assistant (« modem » : « box »)

// words of a question that say nothing of its subject (without accents)
const EMPTY = new Set(('cest c est ete etait etaient quoi deja donc alors euh bon ben hein stp svp merci cortex '
  + 'dis dit dire disait raconte parle parlait demande veut veux voulait peut peux pouvais faut doit dois devais devait vais va vas aller fait faire faisait fais '
  + 'explique expliquer explication explications compare comparer comparaison resume resumer resumes '
  + 'cherche chercher retrouve retrouver trouve trouver montre montrer donne donner regarde regarder rappelle sais savoir '
  + 'quand ou comment combien pourquoi lequel laquelle truc chose choses machin trucs besoin '
  + 'note notes noter notee mail mails message messages mel courriel ecrit ecris envoye recu '
  + 'avais avait avoir aurais ait eu ont suis sommes sera serait seront etre y en ca cela tout tous toute toutes tres bien encore toujours jamais maintenant dernierement recemment dernier derniere derniers '
  + 'autre autres celui celle ceux celles suivant suivante precedent precedente prochain prochaine avant apres '
  + 'monsieur madame mademoiselle mme mlle mr m ma mon mes the').split(' '));
// what a question is made of is never a piece of a misheard name
const QUESTION = new Set('c cest est quoi qui que quand comment combien pourquoi quel quelle quels quelles'.split(' '));
// they say what is wanted of the source rather than which source: they help, and count little
const ASKS = new Set('prix tarif cout coute coutent couter montant paye payer paie payee paient payes regle adresse numero telephone tel heure horaire horaires date jour part pars partir partons cours deux trois quatre cinq lieu endroit nom important importants rendez vous rdv temps annee mois semaine info infos information'.split(' '));
const MONEY = /\b(?:combien|prix|tarif|cout\w*|montant|pay[eé]\w*|paie\w*)\b/;
const BARE = /^\W*et\b|\b(?:autres?|celui|celle|ceux|celles|prochaine?|suivante?|precedente?|avant|apres)\b/;
const EUROS = /\d\s{0,3}(?:€|euros?)/i; // from the last figure: a long line of figures is read once

// ---------- the words of this brain, kept up to date note by note ----------
// df: how many sources hold a word ; stems: the words of one family ; names: what is written with a capital inside a
// sentence, a title or a sender, by its sound
// A name is a word of 3 to 20 letters, never a piece of an address, of a token or of a file written in letters: a real
// mailbox holds more of those than of words.
const INSIDE = /(?<=[\p{Ll}\p{N},;:)] |['’<(«"] ?|(?<=\p{L})-)\p{Lu}(?:\p{Ll}{2,19}|\p{Lu}{2,19})(?![\p{L}\p{N}_])/gu;
const TITLED = /^(?:#+ |De : |Où : |Événement : )/;
const ANY = /(?<![\p{L}\p{N}_])\p{Lu}\p{L}{2,19}(?![\p{L}\p{N}_])/gu;
const ADDRESS = /:\/\/|www\.|@/;
// the addresses taken out, each piece between two spaces read once
const spoken = (line) => (ADDRESS.test(line) ? line.replace(/\S+/g, (w) => (!ADDRESS.test(w) ? w : w.includes('@') ? '.' : w.slice(0, w.search(/(?:[a-z]{1,8}:\/\/|www\.|:\/\/)/i)) + '.')) : line);
// line by line, each read once: many mails and PDF are one line of 20 000 characters, and a look back to its beginning
// at every word took minutes on a real brain -> [name, said in a title or a sender]
function* capitals(text) {
  for (const l of text.split('\n')) {
    const line = spoken(l);
    const head = TITLED.exec(line);
    for (const m of head ? line.slice(head[0].length).matchAll(ANY) : line.matchAll(INSIDE)) yield [m[0], Boolean(head)];
  }
}
const stemOf = (w) => {
  if (w.length < 5 || /\d/.test(w)) return w.length > 3 ? w.replace(/[sx]$/, '') : w;
  const s = w.replace(/[sx]$/, '').replace(/(?:issement|ement|ation|ition|euse|eur|age|ure|ant|ent|ee|er|ez|ir|ie|it|ait|e|i)$/, '');
  return s.length >= 4 ? s.replace(/(.)\1$/, '$1') : w.replace(/[sx]$/, '');
};
// vault -> { ver, docs: Map(note -> docOf), ids: Map(id -> note), df, stems, names: Map(name -> { n, sure, key }), sounds }
const books = new WeakMap();
const newBook = () => ({ docs: new Map(), ids: new Map(), df: new Map(), stems: new Map(), names: new Map(), sounds: new Map() });
const SLICE = 15;
// the words of one family: the word itself while it is alone, which most are (a set for each took 60 MB on a real mailbox)
function family(book, t, here) {
  const s = stemOf(t);
  const l = book.stems.get(s);
  if (here) { if (!l) book.stems.set(s, t); else if (typeof l === 'string') book.stems.set(s, new Set([l, t])); else l.add(t); }
  else if (l === t) book.stems.delete(s);
  else if (l instanceof Set) { l.delete(t); if (!l.size) book.stems.delete(s); }
}
const CODE = /\d.*[a-z]|[a-z].*\d/; // 25 letters and figures or more: a token of an address, never a word that is said
const drawer = (key, length = key.length) => key[0] + length; // the names are kept by the first letter and the length of their sound
function add(book, d, by) {
  for (const t of d.tokens) {
    if (t.length > 40 || (t.length > 24 && CODE.test(t))) continue;
    const n = (book.df.get(t) || 0) + by;
    if (n > 0) book.df.set(t, n); else book.df.delete(t);
    if (by > 0 && n === 1) family(book, t, true); else if (n <= 0) family(book, t, false);
  }
  for (const [name, sure] of d.names) {
    const w = fold(name);
    let x = book.names.get(w);
    if (!x) book.names.set(w, x = { n: 0, sure: 0, key: soundOf(name) });
    x.n += by;
    if (sure) x.sure += by;
    const at = drawer(x.key);
    const l = book.sounds.get(at);
    if (x.n <= 0) { book.names.delete(w); l?.delete(w); if (l && !l.size) book.sounds.delete(at); }
    else if (l) l.set(w, x); else book.sounds.set(at, new Map([[w, x]]));
  }
}
/** The words and the names of one source, read once */
function pageOf(book, n) {
  const was = book.ids.get(n.id);
  if (was && was !== n) keepDoc(n, book.docs.get(was));
  const d = docOf(n);
  if (d.names) return d;
  const own = !n.kind || n.kind === 'md'; // what the user wrote is written on purpose
  const found = new Map(); // without its accents -> as it is written, for its sound
  for (const [name, sure] of capitals(`# ${n.title}\n${n.content}`.slice(0, 20000))) {
    const w = fold(name);
    const x = found.get(w);
    if (!x) found.set(w, [name, sure || own]); else if (sure) x[1] = true;
  }
  d.names = new Map(found.values());
  return d;
}
/** Every source, those that answer most often first: the notes, the latest mails and events, then the long documents */
function inOrder(vault) {
  const rank = (n) => (!n.kind || n.kind === 'md' ? 0 : n.kind === 'pdf' || n.kind === 'doc' || n.kind === 'remote' ? 2 : 1);
  return [...searchable(vault)].map((n) => [rank(n), n]).sort((a, b) => a[0] - b[0] || b[1].mtime - a[1].mtime).map((x) => x[1]);
}
// reads what is new or changed, one source at each step; done: what is gone is taken out
function* reading(vault, b) {
  const ver = vault._ver;
  const seen = new Set();
  const list = inOrder(vault);
  b.left = list.length;
  for (const n of list) {
    const was = b.ids.get(n.id);
    const d = pageOf(b, n);
    seen.add(n);
    if (was && was !== n && b.docs.get(was) === d) { b.docs.delete(was); b.docs.set(n, d); } // made again by a sync, the same text
    const old = b.docs.get(n);
    if (old !== d) { if (old) add(b, old, -1); add(b, d, 1); b.docs.set(n, d); }
    b.ids.set(n.id, n);
    b.left--;
    yield;
  }
  if (b.docs.size > seen.size) for (const [n, d] of b.docs) if (!seen.has(n)) { add(b, d, -1); b.docs.delete(n); if (b.ids.get(n.id) === n) b.ids.delete(n.id); }
  b.ver = ver;
}
const getBook = (vault) => { let b = books.get(vault); if (!b) books.set(vault, b = newBook()); return b; };
const upToDate = (vault, b) => b.ver === vault._ver && b.docs.size === vault.notes.size + (vault.items?.size || 0) + (vault.remote?.size || 0);
function bookOf(vault) {
  const b = getBook(vault);
  if (!upToDate(vault, b) && !b.run) for (const step of reading(vault, b)) void step;
  return b;
}
/**
 * The same, a little at a time and once for all who wait: thousands of mails read for the first time never hold the
 * server. rest: ms left to the others between two slices (nobody waits: half of one processor at most).
 */
function prepare(vault, { rest = 0 } = {}) {
  const b = getBook(vault);
  b.rest = Math.min(rest, b.run ? b.rest : rest); // someone waits now: no more rest
  if (b.run) return b.run;
  if (upToDate(vault, b)) return Promise.resolve();
  b.run = (async () => {
    let since = performance.now();
    for (const step of reading(vault, b)) {
      void step;
      if (performance.now() - since < SLICE) continue;
      await new Promise((ok) => { if (b.rest) setTimeout(ok, b.rest).unref?.(); else setImmediate(ok); });
      since = performance.now();
    }
  })().finally(() => { b.run = null; });
  return b.run;
}
// what is not there after `ms` is done without: never an error, never a wait without end
function within(ms, promise, late) {
  let timer;
  return Promise.race([Promise.resolve(promise).catch(() => late), new Promise((ok) => { timer = setTimeout(() => ok(late), Math.max(0, ms)); })]).finally(() => clearTimeout(timer));
}

// ---------- the question ----------
const SPLIT = /[\p{L}\p{N}]+/gu;
const known = (book, w) => (book.df.get(w) || 0) > 0;

/** text -> { terms: [{ w, weight, forms: Map(word of the brain -> how sure) }], heard: [{ said, name }] } */
function read(book, text) {
  const raw = [...String(text).matchAll(SPLIT)].map((m) => m[0]);
  const all = raw.map((w) => fold(w));
  const total = book.docs.size || 1;
  const terms = [];
  const seen = new Set();
  all.forEach((w, at) => {
    if (w.length < 2 || isStop(w) || EMPTY.has(w) || seen.has(w)) return;
    seen.add(w);
    const forms = new Map();
    if (known(book, w)) forms.set(w, 1);
    for (const t of [book.stems.get(stemOf(w)) || []].flatMap((l) => (typeof l === 'string' ? l : [...l]))) if (!forms.has(t)) forms.set(t, 0.9);
    terms.push({ w, at, forms, soft: ASKS.has(w) });
  });
  // a longer word that begins like it (« photo » : photographie), then a typo, only when nothing better exists
  for (const t of terms) {
    if (t.forms.size || t.w.length < 4) continue;
    const near = [];
    const max = maxTypos(t.w);
    for (const [x] of book.df) {
      if (x.length < 4) continue;
      if (x.startsWith(t.w)) near.push([x, 0.8]);
      else if (max && Math.abs(x.length - t.w.length) <= max && x[0] === t.w[0] && editDistance(t.w, x, max) <= max) near.push([x, 0.55]);
    }
    for (const [x, q] of near.sort((a, b) => b[1] - a[1]).slice(0, 12)) t.forms.set(x, q);
  }
  // a name that sounds like one to four words in a row. Words the brain knows are only taken for a name when the sound
  // is exactly the same, and never one alone: « chat » is a cat
  const best = new Map(); // name -> { from, to, sure }
  for (let from = 0; from < all.length; from++) {
    for (let n = 1; n <= 4 && from + n <= all.length; n++) {
      const run = all.slice(from, from + n);
      if (run.join('').length < 4 || run.join('').length > 18) continue;
      const strange = run.some((w) => w.length > 2 && !isStop(w) && !EMPTY.has(w) && !known(book, w));
      if (n === 1 ? !strange : run.some((w) => QUESTION.has(w)) || !run.some((w) => !isStop(w) && !EMPTY.has(w))) continue;
      for (const key of soundsOfRun(raw.slice(from, from + n))) {
        if (key.length < MIN_KEY - 1) continue;
        for (let long = key.length - 2; long <= key.length + 2; long++) for (const [name, x] of book.sounds.get(drawer(key, long)) || []) {
          if (x.n > Math.max(6, total * 0.05) || run.includes(name) || x.key.length < (strange ? MIN_KEY - 1 : MIN_KEY)) continue;
          const allowed = strange && x.key.length >= MIN_KEY && (x.sure || x.n > 1) ? gapAllowed(x.key) : 0; // written once inside a text: the very same sound
          const gap = soundGap(key, x.key, allowed);
          if (gap > allowed) continue;
          const sure = gap ? 0.7 : 0.88;
          const old = best.get(name);
          if (!old || sure > old.sure || (sure === old.sure && n < old.to - old.from)) best.set(name, { from, to: from + n, sure });
        }
      }
    }
  }
  const heard = [];
  for (const [name, x] of [...best].sort((a, b) => b[1].sure - a[1].sure).slice(0, 6)) {
    let inside = terms.filter((t) => t.at >= x.from && t.at < x.to);
    if (!inside.length) { inside = [{ w: all.slice(x.from, x.to).join(' '), at: x.from, forms: new Map(), soft: false }]; terms.push(...inside); }
    for (const t of inside) { t.forms.set(name, Math.max(t.forms.get(name) || 0, x.sure)); t.heard = true; }
    heard.push({ said: raw.slice(x.from, x.to).join(' '), name });
  }
  for (const t of terms) {
    let df = 0;
    for (const f of t.forms.keys()) df += book.df.get(f) || 0;
    t.weight = Math.log(1 + total / (1 + df)) * (t.soft ? 0.25 : 1);
  }
  return { terms, heard };
}

/** Other words for the same thing: any of them is enough, none is expected -> [{ w, forms, weight }] */
function readOthers(book, words, terms) {
  const list = (Array.isArray(words) ? words : String(words || '').split(/[,;|]/)).map((x) => String(x || '').slice(0, 60)).filter(Boolean).slice(0, OTHERS);
  const seen = new Set(terms.flatMap((t) => [t.w, ...t.forms.keys()]));
  const out = [];
  for (const x of list) {
    const parts = read(book, x).terms.filter((t) => !t.soft && t.forms.size);
    // « course à pied » is one other way to say it, not two
    if (parts.length && !parts.every((t) => seen.has(t.w))) out.push({ w: x, parts, weight: parts.reduce((s, t) => s + t.weight, 0) });
  }
  return out;
}

// ---------- the text shown ----------
const UNREAD = { pending: 'lecture en cours', cloud: 'en ligne uniquement : pas téléchargé', empty: 'aucun texte (scan ?)', error: 'illisible' };
const HEADER = /^(?:[^\n]{1,40} : [^\n]*\n)+\n/; // the first lines of a mail
function bodyOf(n) {
  const c = String(n.content || '');
  if (n.kind === 'mail') return c.replace(HEADER, (h) => /^Pièces jointes : .*\n/m.exec(h)?.[0] || ''); // they are read with a tool of their own: always said
  return c.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}
/** The part of a text that holds the most of what is asked: { text, whole } */
function excerpt(body, words, { max, money = false, near = null }) {
  const clean = (s) => s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (body.length <= max) return { text: clean(body), whole: true };
  const flat = [...body].length === body.length ? fold(body) : body.toLowerCase();
  const same = flat.length === body.length; // an accent written apart shifts the places: the beginning is shown then
  const spots = [];
  if (same) {
    for (const [w, v] of words) for (let i = flat.indexOf(w), k = 0; i >= 0 && k < 30; i = flat.indexOf(w, i + w.length), k++) spots.push([i, w, v]);
    if (money && spots.length) for (const m of body.matchAll(new RegExp(EUROS, 'gi'))) spots.push([m.index, '€', 2]);
  }
  if (!spots.length) { const at = near ? Math.max(0, near[0]) : 0; return { text: (at ? '…' : '') + clean(body.slice(at, at + max)) + '…', whole: false }; }
  spots.sort((a, b) => a[0] - b[0]);
  let top = { v: -1, at: 0 };
  for (let i = 0; i < spots.length; i++) {
    const kinds = new Map();
    for (let j = i; j < spots.length && spots[j][0] - spots[i][0] < max * 0.75; j++) kinds.set(spots[j][1], spots[j][2]);
    const v = [...kinds.values()].reduce((s, x) => s + x, 0);
    if (v > top.v) top = { v, at: spots[i][0] };
  }
  let from = Math.max(0, top.at - Math.round(max * 0.2));
  if (from) { const line = body.lastIndexOf('\n', top.at); from = line >= from ? line + 1 : body.indexOf(' ', from) + 1; }
  const to = Math.min(body.length, from + max);
  return { text: (from ? '…' : '') + clean(body.slice(from, to)) + (to < body.length ? '…' : ''), whole: false };
}

// ---------- the ranking ----------
// the part of a query written with the operators of lib/search.js, or ''
const operatorsOf = (text) => [...text.matchAll(/(?<!\S)-?(?:(?:tag|titre|title|dossier|folder|in|type|apr[eè]s|avant|after|before|tri|sort):(?:"[^"]*"?|\S+)|#\S+|"[^"]*\s[^"]*"?|(?<=-)(?:"[^"]*"?|\p{L}\S*))/giu)].map((m) => m[0]).join(' ');
const kindOf = (n) => n.kind || 'md';
const hidden = (n) => n.isTemplate || /^(?:_templates|_brain|Hubs|Thèmes)\//.test(n.id);

/** The sources to rank. Not all read yet: each once, as it was before when its new version still has to be read */
function sourcesOf(vault, book) {
  if (upToDate(vault, book)) return book.docs;
  const now = new Map();
  for (const n of searchable(vault)) now.set(n.id, n);
  const out = new Map();
  for (const [n, d] of book.docs) { const last = now.get(n.id); if (last && (last === n || !book.docs.has(last))) out.set(n, d); }
  return out;
}

// the brain reduced to what is already read, for the operators: lib/search.js would read all the rest at once
const readOnly = (vault, sources) => Object.assign(Object.create(vault), { searchable: () => [...sources.keys()], notes: new Map([...sources.keys()].map((n) => [n.id, n])), items: new Map(), remote: new Map() });

/** The sources looked at, for « rien trouvé » */
function looked(vault, drive) {
  const c = { notes: 0, mails: 0, evenements: 0 };
  for (const n of searchable(vault)) { if (n.kind === 'mail') c.mails++; else if (n.kind === 'event') c.evenements++; else if (n.kind !== 'drive') c.notes++; }
  return { ...c, drive };
}

/**
 * query: the question as it was said, or words, with the operators of lib/search.js.
 * words: other words for the same thing, that the assistant knows and the model of the meaning does not (« footing » : « course à pied »).
 * semantic: lib/semantic.js ; drive: (query, { folder }) -> results of Google's own search.
 */
async function ask(vault, query, { words: others = [], folder = null, limit = LIMIT, now = new Date(), semantic = null, drive = null, wait = WAIT_MS, times = {} } = {}) {
  const text = String(query || '').slice(0, 600);
  const max = Math.min(Math.max(Number(limit) || LIMIT, 1), 40);
  const strict = operatorsOf(text);
  const q = parseQuery(text);
  const plain = strict ? q.words.join(' ') : text;
  // the words, the meaning and Google at the same time, each with its own limit: the slowest never holds the others
  const start = performance.now();
  const spent = (name) => (r) => { times[name] = Math.round(performance.now() - start); return r; };
  const meant = semantic && plain.trim() ? within(MEANING_MS + 200, semantic.near(plain, { folder, ms: MEANING_MS }).then(spent('meaning')), []) : [];
  const google = drive ? Promise.resolve(drive(text, { folder, timeoutMs: DRIVE_MS })).then(spent('google')).catch(() => []) : null;
  let ready = await within(wait, prepare(vault).then(() => prepare(vault)).then(() => true), false); // twice: a note written meanwhile
  spent('read')();
  const close = await meant;
  const book = getBook(vault);
  ready = ready || upToDate(vault, book);
  const sources = sourcesOf(vault, book);
  // with operators, the strict search says what may answer; the words left still rank it
  const allowed = strict ? new Set(search(ready ? vault : readOnly(vault, sources), strict, { limit: 1e6, folder }).map((r) => r.id)) : null;
  const period = when(plain, now);
  const words = period ? plain.slice(0, period.at) + ' ' + plain.slice(period.end) : plain;
  const { terms, heard } = read(book, words);
  for (const p of q.phrases) terms.push({ w: p, forms: new Map(), phrase: p, weight: 3 });

  // « et l'autre ? », « et le prochain ? »: what it is about was said before, and a search knows nothing of before
  if (!terms.length && !strict && !period && BARE.test(fold(text))) {
    return [{ kind: 'nothing', note: 'Question incomplète : cette recherche ne connaît pas la conversation. Redis la question entière, avec ce dont il parle et le nom, dans « query ».' }];
  }
  const also = readOthers(book, others, terms);
  const heaviest = Math.max(1, ...also.map((x) => x.weight));
  const common = 0.4 * Math.log(1 + sources.size);

  const ranking = performance.now();
  const far = new Map(close.map((x) => [x.id, x]));

  const said = fold(text);
  const money = MONEY.test(said);
  const wants = { mail: /\b(?:mails?|courriels?|m'a ecrit|m a ecrit|a repondu)\b/.test(said), event: /\b(?:rendez-?\s?vous|rdv|agenda|c'est quand)\b/.test(said) };
  const mass = terms.reduce((s, t) => s + t.weight, 0) || 1;
  const from = period?.from ? +new Date(period.from + 'T00:00:00') : -Infinity;
  const to = period?.to ? +new Date(period.to + 'T23:59:59') : Infinity;
  const next = period?.next?.map((d, i) => +new Date(d + (i ? 'T23:59:59' : 'T00:00:00')));
  const exact = plainTitle(plain);
  const found = [];
  for (const [n, d] of sources) {
    if (hidden(n) || (allowed && !allowed.has(n.id)) || (folder && !n.id.toLowerCase().startsWith(String(folder).toLowerCase()))) continue;
    if (!d.titleTokens) d.titleTokens = new Set(d.title.match(SPLIT) || []);
    let score = 0;
    let cover = 0;
    const hits = [];
    const without = [];
    for (const t of terms) {
      let sure = 0; let inTitle = false; let form = '';
      if (t.phrase) { if (d.text.includes(t.phrase) || d.title.includes(t.phrase)) { sure = 1; form = t.phrase; } }
      else for (const [f, v] of t.forms) if (v > sure && d.tokens.has(f)) { sure = v; form = f; }
      if (!sure) { if (!t.soft) without.push(t.w); continue; }
      for (const f of t.forms.keys()) if (d.titleTokens.has(f)) { inTitle = true; break; }
      cover += t.weight * sure;
      score += t.weight * sure * (inTitle ? 1.3 : 1);
      hits.push([form, t.weight * sure]);
    }
    cover /= mass; score /= mass;
    let other = 0; // the best of the other words, whole: 1
    for (const x of also) {
      let v = 0;
      for (const t of x.parts) {
        let sure = 0; let form = '';
        for (const [f, k] of t.forms) if (k > sure && d.tokens.has(f)) { sure = k; form = f; }
        if (sure) { v += t.weight * sure * (d.titleTokens.has(form) ? 1.2 : 1); hits.push([form, t.weight * sure * 0.8]); }
      }
      other = Math.max(other, (v / x.weight) ** 2 * (0.6 + 0.4 * x.weight / heaviest) * (x.weight < common ? 0.3 : 1)); // half of « course à pied » is little
    }
    const m = far.get(n.id);
    // two or three spreads above the middle are noise in this narrow band; five are a clear answer
    const sense = m ? Math.min(Math.max((m.far - 2.4) / 2.6, 0), 1) : 0;
    if (!score && !sense && !other && terms.length) continue;
    let s = score + 0.55 * sense + 0.5 * other;
    if (money && hits.length && EUROS.test(n.content)) s += 0.12;
    if (wants[n.kind]) s += 0.08;
    if (n.kind === 'mail') s *= 0.85 + 0.15 * 2 ** (-Math.max(0, now - n.mtime) / (120 * 864e5));
    if (n.kind === 'event') s *= 1 - 0.12 * Math.min(1, Math.max(0, now - n.mtime) / (180 * 864e5)); // what is to come first
    let inside = null;
    if (period) {
      inside = (n.mtime >= from && n.mtime <= to && !(period.from == null && n.kind === 'event' && n.mtime < +now - 864e5)) || Boolean(next && n.kind === 'event' && n.mtime >= next[0] && n.mtime <= next[1]);
      const named = !inside && period.words.length > 0 && period.words.every((w) => d.tokens.has(w));
      s *= inside ? 1 : named ? 0.85 : 0.35;
    }
    if (exact && [n.title, n.id.split('/').pop()].some((x) => plainTitle(x) === exact || plainTitle(String(x).replace(/\.[a-z0-9]{2,5}$/i, '')) === exact)) s += 1 + (n.kind === 'mail' || n.kind === 'event' ? 0.2 * 2 ** (-Math.abs(now - n.mtime) / (60 * 864e5)) : 0.1);
    found.push({ n, s, cover, sense, other, hits, without, inside, m });
  }
  // nothing named, only a time or a kind (« mes mails de la semaine »): the latest first
  const latest = q.sort === 'date' || !terms.length;
  if (latest) found.sort((a, b) => (b.inside === true) - (a.inside === true) || (a.n.mtime > now) - (b.n.mtime > now) || b.n.mtime - a.n.mtime);
  else found.sort((a, b) => b.s - a.s || b.n.mtime - a.n.mtime);

  // the same words sent every month: the three best of one title are enough
  const same = new Map();
  const kept = [];
  const floor = latest ? -Infinity : Math.max(0.2, (found[0]?.s || 0) * 0.35);
  for (const r of found) {
    if (kept.length >= max || r.s < floor) break;
    const key = `${kindOf(r.n)} ${plainTitle(r.n.title)}`;
    const k = (same.get(key) || 0) + 1;
    same.set(key, k);
    if (k <= 3 || latest) kept.push(r);
  }
  const top = kept[0];
  // one common word, or a meaning shared by many, is not an answer
  const alone = found.filter((r) => r.sense >= CLEAR).length <= CROWD;
  // the word that says the most (« licorne »), held by other sources but not by this one: the common ones around it are not enough
  const key = terms.filter((t) => !t.soft).reduce((a, t) => (t.weight > (a?.weight || 0) ? t : a), null);
  const lacks = Boolean(top && key && terms.length > 1 && top.without.includes(key.w));
  const why = !top ? '' : latest ? 'latest' : top.cover >= (lacks ? ALMOST : MOST) ? 'words' : top.other >= MOST ? 'other' : alone && top.sense >= CLEAR ? 'meaning' : alone && !lacks && top.s * 0.6 >= CLEAR ? 'both' : '';
  const clear = Boolean(why);
  times[`clear-${why || 'no'}`] = 0; // what decided, for Server-Timing: never a word of the question
  const shown = clear ? kept : kept.slice(0, FULL);
  const list = shown.map((r, i) => {
    const { n } = r;
    const { text: body, whole } = excerpt(bodyOf(n), r.hits, { max: i < FULL ? LONG : SHORT, money, near: r.m?.chunk });
    const origin = thirdParty.originOf(n);
    const names = heard.filter((h) => r.hits.some(([f]) => f === h.name));
    return {
      id: n.id, ...(n.title && !n.id.endsWith(n.title) ? { title: n.title } : {}), ...(n.kind ? { kind: n.kind } : {}), ...(n.mail ? { from: n.mail.from } : {}),
      ...(n.tags?.length && !origin ? { tags: n.tags } : {}),
      ...(names.length ? { heard: names.map((h) => `« ${h.said} » : ${h.name}`).join(', ') } : {}),
      ...(r.inside === false ? { period: `pas de ${period.said}` } : {}),
      ...(r.without.length && !latest ? { without: r.without } : {}),
      text: origin ? thirdParty.frame(body, origin) : body, ...(UNREAD[n.textStatus] ? { unread: UNREAD[n.textStatus] } : whole ? { whole: true } : {}),
      ...(n.ocr?.image || n.ocr?.pages?.length ? { recognized: 'texte reconnu, peut contenir des erreurs' } : {}),
    };
  });
  times.words = Math.round(performance.now() - ranking);
  const files = google ? await within((clear && !FILES.test(said) ? SURE_MS : DRIVE_MS) - (performance.now() - start), google, [{ id: null, kind: 'drive', title: 'Google Drive non consulté', snippets: ['Google Drive n\'a pas répondu à temps : relance avec search_drive seulement si la réponse n\'est pas ici.'] }]) : [];
  spent('total')();
  const whole = files.some((f) => f.fileId && !f.partial);
  const out = withDrive(list, clear || whole ? files : files.slice(0, FULL));
  if (!ready) out.push({ kind: 'partial', note: `Cortex vient de démarrer : il lui reste ${book.left || 'des'} sources à lire, celles-ci n'ont pas été regardées. Si la réponse n'est pas ici, refais la même recherche une fois, sinon dis que tout n'est pas encore lu.` });
  if (clear || whole) return out;
  const driveSaid = !drive ? 'pas connecté' : files.some((f) => !f.fileId) ? 'pas de réponse' : 'regardé';
  return [{
    kind: 'nothing', looked: looked(vault, driveSaid),
    note: `Rien de net dans ${ready ? 'le cerveau' : 'ce qui est déjà lu'}${list.length ? ' : ce qui suit y ressemble seulement (« without » : les mots absents) ; si la réponse y est écrite, donne-la' : ''}. ${ready ? 'Tout a été regardé en une fois, mots, sens et noms proches : ne recommence qu\'avec un mot vraiment différent, sinon dis en une phrase que tu n\'as pas trouvé. ' : ''}N'invente rien.`,
  }, ...out];
}

/** search_notes, where the app runs: its model, its Google Drive, and what lib/assist.js adds (dates, tasks already noted) */
async function askFor(vault, { query, words, folder, limit, times } = {}) {
  const also = vault.assistantDrive?.also;
  const found = await ask(vault, query, { words, folder: folder || null, limit: limit || LIMIT, semantic: vault.semantic || null, times, drive: also ? (text, o) => also(text, o) : null });
  return require('./assist').richer(vault, found, query);
}

module.exports = { ask, askFor, prepare, read, bookOf, excerpt, stemOf };
