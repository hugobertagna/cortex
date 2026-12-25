// Listes automatiques d'une note : un bloc ```dataview ou ```tasks (le langage des extensions Obsidian Dataview et
// Tasks, un sous-ensemble) remplacé à l'affichage par ce qu'il demande, à jour. Le bloc reste du texte dans le
// fichier : rien n'est jamais écrit, la même note marche dans Obsidian.
//   - run({ lang, source, pages, tasks, now, self }) : fonction pure. pages = les notes (voir pagesOf), tasks = les
//     cases à cocher de lib/tasks.js (listTasks), now = l'horloge (les tests la fixent), self = la page du bloc (this).
//   - forVault(vault, { lang, source, from, now }) : les notes et les tâches du dossier de notes, puis run.
// Jamais d'évaluation de code (ni eval, ni Function, ni dataviewjs : « non pris en charge »), jamais d'expression
// régulière écrite par l'utilisateur ; 500 résultats au plus, durée bornée (TIME_MS). Une instruction inconnue ne
// lève rien : le résultat est { ok: false, message } en français, avec la ligne et le mot.
// Ce qui est lu : les notes Markdown de l'utilisateur, jamais _brain, Moi, _templates, la corbeille ni les pages
// générées (Hubs, Thèmes, generated: cortex-auto). Une note d'un dossier branché seulement si FROM nomme ce dossier
// (« FROM "@Cours/Maths" ») ; les tâches viennent toujours du dossier de notes seul (lib/tasks.js : ce sont celles
// que l'on coche).
'use strict';
const P = require('../public/task-parse.js');

const MAX_RESULTS = 500;
const MAX_SOURCE = 8000;
const TIME_MS = 1500;
const DAY = 86400000;

class QueryError extends Error {
  constructor(message, at) { super(message); this.at = at || null; }
}
const fail = (message, at) => { throw new QueryError(message, at); };
// « Ligne 3, « FOO » : instruction inconnue. »
const where = (at) => (at ? `Ligne ${at.line}${at.word ? `, « ${String(at.word).slice(0, 60)} »` : ''} : ` : '');

// ---------- valeurs ----------
class Dur { constructor(months = 0, days = 0, ms = 0) { this.months = months; this.days = days; this.ms = ms; } }
class Link { constructor(id, title) { this.id = id; this.title = title; } }
const isDate = (v) => v instanceof Date;
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDur = (d, u, sign = 1) => new Date(new Date(d.getFullYear(), d.getMonth() + sign * u.months, d.getDate() + sign * u.days, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() + sign * u.ms);
function ymdDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(s).trim());
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? d : null;
}

const UNITS = [
  [/^(?:s|secs?|seconds?|secondes?)$/, 0, 0, 1000], [/^(?:m|mins?|minutes?)$/, 0, 0, 60000], [/^(?:h|hrs?|hours?|heures?)$/, 0, 0, 3600000],
  [/^(?:d|days?|j|jours?)$/, 0, 1, 0], [/^(?:w|wks?|weeks?|semaines?)$/, 0, 7, 0], [/^(?:mo|months?|mois)$/, 1, 0, 0], [/^(?:y|yrs?|years?|ans?|ann[eé]es?)$/, 12, 0, 0],
];
// « 7 days », « 1 semaine », « 2 weeks 3 days » -> Dur, sinon null
function parseDur(s) {
  const parts = String(s).trim().toLowerCase().replace(/,|\band\b|\bet\b/g, ' ').split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 12) return null;
  const out = new Dur();
  for (let i = 0; i < parts.length; i++) {
    let n; let unit;
    const glued = /^(\d+(?:\.\d+)?)([a-zéè]+)$/.exec(parts[i]);
    if (glued) { n = Number(glued[1]); unit = glued[2]; } else {
      if (!/^\d+(?:\.\d+)?$/.test(parts[i]) || i + 1 >= parts.length) return null;
      n = Number(parts[i]); unit = parts[++i];
    }
    const u = UNITS.find(([re]) => re.test(unit));
    if (!u) return null;
    out.months += n * u[1]; out.days += n * u[2]; out.ms += n * u[3];
  }
  return out;
}

const WEEKDAYS = [['sunday', 'dimanche'], ['monday', 'lundi'], ['tuesday', 'mardi'], ['wednesday', 'mercredi'], ['thursday', 'jeudi'], ['friday', 'vendredi'], ['saturday', 'samedi']];
const weekdayOf = (w) => WEEKDAYS.findIndex((x) => x.includes(w));
const startOfWeek = (d) => P.addDays(d, -((d.getDay() + 6) % 7)); // le lundi
// un mot de date (Dataview : date(today) ; Tasks : due before tomorrow) -> Date à minuit, sinon null
function dateWord(s, now) {
  const w = P.plain(s).trim().replace(/\s+/g, ' ');
  const today = midnight(now);
  const fixed = {
    today, "aujourd'hui": today, "aujourd’hui": today, tomorrow: P.addDays(today, 1), demain: P.addDays(today, 1), yesterday: P.addDays(today, -1), hier: P.addDays(today, -1),
    sow: startOfWeek(today), eow: P.addDays(startOfWeek(today), 6), som: new Date(today.getFullYear(), today.getMonth(), 1), eom: new Date(today.getFullYear(), today.getMonth() + 1, 0),
    soy: new Date(today.getFullYear(), 0, 1), eoy: new Date(today.getFullYear(), 11, 31),
    'next week': P.addDays(today, 7), 'la semaine prochaine': P.addDays(today, 7), 'last week': P.addDays(today, -7), 'next month': new Date(today.getFullYear(), today.getMonth() + 1, today.getDate()), 'last month': new Date(today.getFullYear(), today.getMonth() - 1, today.getDate()),
    'next year': new Date(today.getFullYear() + 1, today.getMonth(), today.getDate()),
  };
  if (Object.prototype.hasOwnProperty.call(fixed, w)) return fixed[w];
  if (w === 'now' || w === 'maintenant') return new Date(now.getTime());
  const d = ymdDate(w);
  if (d) return d;
  let m = /^(?:in|dans) (.+)$/.exec(w);
  if (m) { const u = parseDur(m[1]); return u ? addDur(today, u) : null; }
  m = /^(.+) ago$/.exec(w) || /^il y a (.+)$/.exec(w);
  if (m) { const u = parseDur(m[1]); return u ? addDur(today, u, -1) : null; }
  m = /^(next |this |ce |prochain |)(\w+)( prochain)?$/.exec(w);
  if (m) {
    const wd = weekdayOf(m[2]);
    if (wd < 0) return null;
    const ahead = (wd - today.getDay() + 7) % 7; // aujourd'hui compte : « avant vendredi » un vendredi = avant aujourd'hui
    return P.addDays(today, m[1].trim() === 'next' || m[1].trim() === 'prochain' || m[3] ? ahead || 7 : ahead);
  }
  return null;
}

// une valeur du front matter : « 2026-12-10 » est une date, « 3 » un nombre, « true » un booléen
function coerce(v) {
  if (Array.isArray(v)) return v.map(coerce);
  if (typeof v !== 'string') return v ?? null;
  const s = v.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = ymdDate(s); if (d) return d; }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  const link = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(s);
  if (link) return new Link(link[1].trim(), (link[2] || link[1]).trim());
  return s;
}

const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length));
const typeRank = (v) => (v === null || v === undefined ? 9 : typeof v === 'boolean' ? 0 : typeof v === 'number' ? 1 : isDate(v) ? 2 : v instanceof Dur ? 3 : typeof v === 'string' ? 4 : v instanceof Link ? 5 : 6);
const durMs = (u) => u.months * 30 * DAY + u.days * DAY + u.ms;
const keyOf = (v) => (v instanceof Link ? v.id : isDate(v) ? v.getTime() : v instanceof Dur ? durMs(v) : Array.isArray(v) ? JSON.stringify(v.map(keyOf)) : v);
// a et b comparés : un nombre, ou null quand ils ne se comparent pas (une valeur absente, deux types différents)
function compare(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return a == null && b == null ? 0 : null;
  if (isDate(a) && typeof b === 'string') b = ymdDate(b) || b;
  if (isDate(b) && typeof a === 'string') a = ymdDate(a) || a;
  if (a instanceof Link && typeof b === 'string') a = a.id;
  if (b instanceof Link && typeof a === 'string') b = b.id;
  const ra = typeRank(a); const rb = typeRank(b);
  if (ra !== rb) return null;
  const ka = keyOf(a); const kb = keyOf(b);
  if (typeof ka === 'string' && Array.isArray(a)) return ka === kb ? 0 : null;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}
// pour SORT : tout se range, une valeur absente à la fin
function sortCompare(a, b) {
  const c = compare(a, b);
  if (c !== null) return c;
  const ra = typeRank(a); const rb = typeRank(b);
  if (ra !== rb) return ra - rb;
  return String(keyOf(a)).localeCompare(String(keyOf(b)), 'fr');
}
const plainTag = (s) => String(s).replace(/^#/, '').toLowerCase();
function contains(hay, needle, insensitive) {
  if (hay === null || hay === undefined) return false;
  const low = (s) => (insensitive ? P.plain(s) : String(s));
  if (Array.isArray(hay)) {
    return hay.some((x) => {
      if (typeof x === 'string' && typeof needle === 'string') {
        if (x.startsWith('#') || needle.startsWith('#')) return plainTag(x) === plainTag(needle) || plainTag(x).startsWith(plainTag(needle) + '/');
        return low(x) === low(needle);
      }
      return compare(x, needle) === 0;
    });
  }
  if (hay instanceof Link) return low(hay.id).includes(low(needle));
  if (typeof hay === 'string') return needle !== null && needle !== undefined && low(hay).includes(low(needle instanceof Link ? needle.id : needle));
  return compare(hay, needle) === 0;
}

// ---------- Dataview : les mots ----------
const KEYWORDS = new Set(['from', 'where', 'sort', 'group', 'limit', 'flatten']);
const WORD = /[\p{L}_](?:[\p{L}\p{M}\p{N}_.]|-(?=\p{L}))*/uy; // \p{M} : un accent écrit à part (NFD)
const NUM = /\d+(?:\.\d+)?/y;
const TAG = /#[\p{L}\p{N}_/-]+/uy;
function tokenize(src, now) {
  const out = [];
  let line = 1;
  let i = 0;
  const at = (word) => ({ line, word });
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; } // commentaire
    if (c === '"' || c === "'") {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\' && j + 1 < src.length) j++; s += src[j]; j++; }
      if (src[j] !== c) fail(`${where(at(src.slice(i, i + 20)))}guillemet non fermé.`);
      out.push({ t: 'str', v: s, at: at(src.slice(i, j + 1)) });
      i = j + 1; continue;
    }
    if (c === '[' && src[i + 1] === '[') {
      const end = src.indexOf(']]', i);
      const text = end > 0 ? src.slice(i, end + 2) : src.slice(i, i + 20);
      out.push({ t: 'link', v: text, at: at(text) });
      i = end > 0 ? end + 2 : src.length; continue;
    }
    if (c === '#') {
      TAG.lastIndex = i;
      const m = TAG.exec(src);
      if (!m) fail(`${where(at('#'))}étiquette vide.`);
      out.push({ t: 'tag', v: plainTag(m[0]), at: at(m[0]) });
      i += m[0].length; continue;
    }
    WORD.lastIndex = i;
    let m = WORD.exec(src);
    if (m) {
      const w = m[0];
      const low = w.toLowerCase();
      i += w.length;
      // date(today), date(2026-12-10), dur(7 days) : un littéral, écrit sans guillemets comme dans Dataview
      if (low === 'date' || low === 'dur') {
        let j = i;
        while (src[j] === ' ' || src[j] === '\t') j++;
        if (src[j] === '(') {
          const end = src.indexOf(')', j);
          const inner = end > 0 && !src.slice(j, end).includes('\n') ? src.slice(j + 1, end).trim().replace(/^(["'])(.*)\1$/, '$2') : null;
          const lit = inner === null ? null : low === 'dur' ? parseDur(inner) : dateWord(inner, now);
          if (lit) { out.push({ t: 'lit', v: lit, at: at(src.slice(i - w.length, end + 1)) }); i = end + 1; continue; }
          if (low === 'dur') fail(`${where(at(src.slice(i - w.length, end > 0 ? end + 1 : j + 20)))}durée inconnue (exemple : dur(7 days)).`);
          if (inner !== null && !/^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(inner)) fail(`${where(at(src.slice(i - w.length, end + 1)))}date inconnue (exemples : date(today), date(tomorrow), date(2026-12-10)).`);
        }
      }
      out.push({ t: 'word', v: w, low, at: at(w) });
      continue;
    }
    NUM.lastIndex = i;
    m = NUM.exec(src);
    if (m) { out.push({ t: 'num', v: Number(m[0]), at: at(m[0]) }); i += m[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (['!=', '<=', '>=', '==', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two === '==' ? '=' : two === '&&' ? 'and' : two === '||' ? 'or' : two, at: at(two) }); i += 2; continue; }
    if ('=<>!+-*/(),'.includes(c)) { out.push({ t: 'op', v: c, at: at(c) }); i++; continue; }
    fail(`${where(at(c))}caractère inattendu.`);
  }
  return out;
}

// ---------- Dataview : la requête ----------
const FILE_FIELDS = new Set(['name', 'folder', 'path', 'mtime', 'ctime', 'tags', 'etags', 'day', 'link', 'mday', 'cday']);
const FUNCS = { contains: 2, icontains: 2, length: 1, lower: 1, upper: 1, date: 1, default: 2 };
function parseDataview(src, now) {
  const toks = tokenize(src, now);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const isWord = (t, ...ws) => t && t.t === 'word' && ws.includes(t.low);
  const isOp = (t, ...os) => t && t.t === 'op' && os.includes(t.v);
  const lastAt = () => (toks[p - 1] || toks[0] || { at: { line: 1 } }).at;
  const expect = (cond, what) => { const t = peek(); if (!cond(t)) fail(`${where(t ? t.at : { line: lastAt().line, word: '' })}${what}.`); return next(); };
  const atEnd = () => p >= toks.length;
  const clauseNext = () => atEnd() || isWord(peek(), ...KEYWORDS);

  // expressions
  const expr = () => orE();
  const orE = () => { let a = andE(); while (isWord(peek(), 'or') || isOp(peek(), 'or')) { next(); a = { op: 'or', a, b: andE() }; } return a; };
  const andE = () => { let a = notE(); while (isWord(peek(), 'and') || isOp(peek(), 'and')) { next(); a = { op: 'and', a, b: notE() }; } return a; };
  const notE = () => { if (isOp(peek(), '!')) { next(); return { op: '!', a: notE() }; } return cmpE(); };
  const cmpE = () => {
    const a = addE();
    if (isOp(peek(), '=', '!=', '<', '>', '<=', '>=')) { const op = next().v; return { op, a, b: addE() }; }
    return a;
  };
  const addE = () => { let a = mulE(); while (isOp(peek(), '+', '-')) { const op = next().v; a = { op, a, b: mulE() }; } return a; };
  const mulE = () => { let a = unary(); while (isOp(peek(), '*', '/')) { const op = next().v; a = { op, a, b: unary() }; } return a; };
  const unary = () => { if (isOp(peek(), '-')) { next(); return { op: 'neg', a: unary() }; } return primary(); };
  const primary = () => {
    const t = peek();
    if (!t) fail(`${where({ line: lastAt().line, word: lastAt().word })}valeur attendue après ce mot.`);
    if (t.t === 'num' || t.t === 'str' || t.t === 'lit') { next(); return { lit: t.v }; }
    if (t.t === 'link') { next(); const m = /^\[\[([^\]|#]+)/.exec(t.v); return { lit: new Link(m ? m[1].trim() : t.v, m ? m[1].trim() : t.v) }; }
    if (t.t === 'tag') { next(); return { lit: '#' + t.v }; }
    if (isOp(t, '(')) { next(); const e = expr(); expect((x) => isOp(x, ')'), 'parenthèse fermante attendue'); return e; }
    if (t.t === 'word') {
      if (KEYWORDS.has(t.low)) fail(`${where(t.at)}valeur attendue avant ce mot.`);
      next();
      if (t.low === 'true' || t.low === 'false') return { lit: t.low === 'true' };
      if (t.low === 'null') return { lit: null };
      if (isOp(peek(), '(')) {
        const name = t.low;
        if (!Object.prototype.hasOwnProperty.call(FUNCS, name)) fail(`${where(t.at)}fonction inconnue (Cortex connaît ${Object.keys(FUNCS).join(', ')}).`);
        next();
        const args = [];
        if (!isOp(peek(), ')')) { args.push(expr()); while (isOp(peek(), ',')) { next(); args.push(expr()); } }
        expect((x) => isOp(x, ')'), 'parenthèse fermante attendue');
        if (args.length !== FUNCS[name]) fail(`${where(t.at)}${name}() attend ${FUNCS[name]} valeur${FUNCS[name] > 1 ? 's' : ''}.`);
        return { fn: name, args, at: t.at };
      }
      const parts = t.v.split('.');
      const head = parts[0].toLowerCase();
      const fileAt = head === 'file' ? 1 : head === 'this' && parts[1]?.toLowerCase() === 'file' ? 2 : -1;
      if (fileAt > 0 && !FILE_FIELDS.has(String(parts[fileAt] || '').toLowerCase())) fail(`${where(t.at)}champ inconnu (Cortex connaît file.name, file.folder, file.path, file.mtime, file.ctime, file.tags, file.day, file.link).`);
      return { field: parts, at: t.at };
    }
    fail(`${where(t.at)}mot inattendu.`);
  };

  // FROM
  const fromOr = () => { let a = fromAnd(); while (isWord(peek(), 'or')) { next(); a = { op: 'or', a, b: fromAnd() }; } return a; };
  const fromAnd = () => { let a = fromUnary(); while (isWord(peek(), 'and')) { next(); a = { op: 'and', a, b: fromUnary() }; } return a; };
  const fromUnary = () => {
    const t = peek();
    if (isOp(t, '-', '!')) { next(); return { op: 'not', a: fromUnary() }; }
    if (isOp(t, '(')) { next(); const e = fromOr(); expect((x) => isOp(x, ')'), 'parenthèse fermante attendue'); return e; }
    if (t && t.t === 'tag') { next(); return { tag: t.v }; }
    if (t && t.t === 'str') { next(); return { folder: t.v.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '') }; }
    if (t && t.t === 'link') fail(`${where(t.at)}les liens dans FROM ne sont pas pris en charge : écris un dossier entre guillemets ou une #étiquette.`);
    fail(`${where(t ? t.at : { line: lastAt().line, word: lastAt().word })}FROM attend une #étiquette ou un "Dossier".`);
  };

  const first = next();
  if (!first) fail('Le bloc est vide : écris LIST, TASK ou TABLE.');
  const q = { type: null, fields: [], withoutId: false, from: null, ops: [] };
  if (isWord(first, 'list', 'task', 'table')) q.type = first.low;
  else if (isWord(first, 'calendar')) fail(`${where(first.at)}les vues CALENDAR ne sont pas prises en charge : LIST, TASK ou TABLE.`);
  else fail(`${where(first.at)}la liste commence par LIST, TASK ou TABLE.`);
  if (q.type !== 'task' && isWord(peek(), 'without')) {
    next(); expect((x) => isWord(x, 'id'), 'WITHOUT ID attendu'); q.withoutId = true;
  }
  if (q.type === 'list' && !clauseNext()) q.fields.push({ e: expr(), name: null });
  if (q.type === 'table' && !clauseNext()) {
    for (;;) {
      const start = peek();
      const e = expr();
      let name = start.at.word;
      if (isWord(peek(), 'as')) { next(); const n = expect((x) => x && (x.t === 'str' || x.t === 'word'), 'nom de colonne attendu après AS'); name = n.v; }
      q.fields.push({ e, name: String(name).slice(0, 80) });
      if (q.fields.length > 20) fail(`${where(start.at)}20 colonnes au plus.`);
      if (!isOp(peek(), ',')) break;
      next();
    }
  }
  while (!atEnd()) {
    const t = next();
    if (!isWord(t, ...KEYWORDS)) fail(`${where(t.at)}instruction inconnue (Cortex connaît FROM, WHERE, SORT, GROUP BY, LIMIT).`);
    if (t.low === 'from') {
      if (q.from || q.ops.length) fail(`${where(t.at)}un seul FROM, juste après LIST, TASK ou TABLE.`);
      q.from = fromOr();
    } else if (t.low === 'where') q.ops.push({ op: 'where', e: expr() });
    else if (t.low === 'sort') {
      const keys = [];
      for (;;) {
        const e = expr();
        let desc = false;
        if (isWord(peek(), 'asc', 'ascending', 'desc', 'descending')) desc = next().low.startsWith('desc');
        keys.push({ e, desc });
        if (!isOp(peek(), ',')) break;
        next();
      }
      q.ops.push({ op: 'sort', keys });
    } else if (t.low === 'group') {
      expect((x) => isWord(x, 'by'), 'GROUP BY attendu');
      if (q.ops.some((o) => o.op === 'group')) fail(`${where(t.at)}un seul GROUP BY.`);
      const e = expr();
      if (!e.field && !e.fn) fail(`${where(t.at)}GROUP BY se fait sur un champ (exemple : GROUP BY file.folder).`);
      if (isWord(peek(), 'as')) fail(`${where(peek().at)}GROUP BY … AS n'est pas pris en charge.`);
      q.ops.push({ op: 'group', e });
    } else if (t.low === 'limit') {
      const n = expect((x) => x && x.t === 'num' && Number.isInteger(x.v), 'nombre attendu après LIMIT');
      q.ops.push({ op: 'limit', n: n.v });
    } else fail(`${where(t.at)}FLATTEN n'est pas pris en charge.`);
  }
  // après GROUP BY, chaque ligne est un groupe : seul « key » a un sens
  const g = q.ops.findIndex((o) => o.op === 'group');
  if (g >= 0) {
    for (const o of q.ops.slice(g + 1)) {
      const exprs = o.op === 'where' ? [o.e] : o.op === 'sort' ? o.keys.map((k) => k.e) : [];
      for (const e of exprs) if (!onlyKey(e)) fail(`${where(firstAt(e))}après GROUP BY, seul « key » se trie ou se filtre.`);
    }
  }
  return q;
}
const onlyKey = (e) => (e.field ? e.field.length === 1 && e.field[0].toLowerCase() === 'key' : e.fn ? e.args.every(onlyKey) : 'lit' in e ? true : [e.a, e.b].filter(Boolean).every(onlyKey));
const firstAt = (e) => e.at || (e.a && firstAt(e.a)) || (e.args && e.args[0] && firstAt(e.args[0])) || null;

// ---------- Dataview : le calcul ----------
function fileField(page, name, ctimeOf) {
  if (!page) return null;
  switch (name) {
    case 'name': return page.name;
    case 'folder': return page.folder;
    case 'path': return page.id + '.md';
    case 'link': return new Link(page.id, page.title || page.name);
    case 'mtime': return page.mtime ? new Date(page.mtime) : null;
    case 'mday': return page.mtime ? midnight(new Date(page.mtime)) : null;
    case 'ctime': case 'cday': { const c = ctimeOf(page); return c ? (name === 'cday' ? midnight(new Date(c)) : new Date(c)) : null; }
    case 'tags': case 'etags': return (page.tags || []).map((t) => '#' + t);
    case 'day': {
      const m = /(\d{4}-\d{2}-\d{2})/.exec(page.name);
      const d = m && ymdDate(m[1]);
      if (d) return d;
      const fm = page.frontmatter ? coerce(page.frontmatter.date ?? null) : null;
      return isDate(fm) ? midnight(fm) : null;
    }
    default: return null;
  }
}
const normKey = (k) => String(k).normalize('NFC').trim().toLowerCase().replace(/\s+/g, '-');
function fmField(page, key) {
  const fm = page && page.frontmatter;
  if (!fm) return null;
  const want = normKey(key);
  for (const k of Object.keys(fm)) if (normKey(k) === want) return coerce(fm[k]);
  return null;
}
function getField(parts, row, env) {
  const head = parts[0].toLowerCase();
  if (row.group) return head === 'key' && parts.length === 1 ? row.group.key : null;
  if (head === 'this') {
    if (parts.length === 1) return env.self ? new Link(env.self.id, env.self.title) : null;
    return getField(parts.slice(1), { page: env.self }, env);
  }
  if (head === 'file') return parts.length === 2 ? fileField(row.page, parts[1].toLowerCase(), env.ctimeOf) : null;
  if (parts.length > 1) return null;
  const t = row.task;
  if (t) {
    if (head === 'completed' || head === 'checked' || head === 'fullycompleted') return t.done;
    if (head === 'text') return t.text;
    if (head === 'due') return t.due ? ymdDate(t.due) : null;
    if (head === 'completion') return t.doneAt ? ymdDate(t.doneAt) : null;
    if (head === 'tags') return t.tags.map((x) => '#' + x);
    if (head === 'status') return t.done ? 'x' : ' ';
    if (head === 'line') return t.line;
    if (head === 'important') return Boolean(t.important);
  }
  return fmField(row.page, parts[0]);
}
function evaluate(e, row, env) {
  if ('lit' in e) return e.lit;
  if (e.field) return getField(e.field, row, env);
  if (e.fn) {
    const a = e.args.map((x) => evaluate(x, row, env));
    switch (e.fn) {
      case 'contains': return contains(a[0], a[1], false);
      case 'icontains': return contains(a[0], a[1], true);
      case 'length': return Array.isArray(a[0]) || typeof a[0] === 'string' ? a[0].length : a[0] === null ? 0 : 1;
      case 'lower': return typeof a[0] === 'string' ? a[0].toLowerCase() : a[0];
      case 'upper': return typeof a[0] === 'string' ? a[0].toUpperCase() : a[0];
      case 'date': return isDate(a[0]) ? a[0] : typeof a[0] === 'string' ? ymdDate(a[0]) || (/\d{4}-\d{2}-\d{2}/.test(a[0]) ? ymdDate(/\d{4}-\d{2}-\d{2}/.exec(a[0])[0]) : null) : a[0] instanceof Link ? (/\d{4}-\d{2}-\d{2}/.test(a[0].id) ? ymdDate(/\d{4}-\d{2}-\d{2}/.exec(a[0].id)[0]) : null) : null;
      case 'default': return a[0] === null || a[0] === undefined ? a[1] : a[0];
      default: return null;
    }
  }
  if (e.op === 'and') return truthy(evaluate(e.a, row, env)) && truthy(evaluate(e.b, row, env));
  if (e.op === 'or') return truthy(evaluate(e.a, row, env)) || truthy(evaluate(e.b, row, env));
  if (e.op === '!') return !truthy(evaluate(e.a, row, env));
  if (e.op === 'neg') { const v = evaluate(e.a, row, env); return typeof v === 'number' ? -v : null; }
  const a = evaluate(e.a, row, env);
  const b = evaluate(e.b, row, env);
  switch (e.op) {
    case '=': return compare(a, b) === 0;
    case '!=': return compare(a, b) !== 0;
    case '<': { const c = compare(a, b); return c !== null && c < 0; }
    case '>': { const c = compare(a, b); return c !== null && c > 0; }
    case '<=': { const c = compare(a, b); return c !== null && c <= 0; }
    case '>=': { const c = compare(a, b); return c !== null && c >= 0; }
    case '+':
      if (isDate(a) && b instanceof Dur) return addDur(a, b);
      if (a instanceof Dur && isDate(b)) return addDur(b, a);
      if (a instanceof Dur && b instanceof Dur) return new Dur(a.months + b.months, a.days + b.days, a.ms + b.ms);
      if (typeof a === 'number' && typeof b === 'number') return a + b;
      if (typeof a === 'string' || typeof b === 'string') return `${a ?? ''}${b ?? ''}`;
      return null;
    case '-':
      if (isDate(a) && b instanceof Dur) return addDur(a, b, -1);
      if (isDate(a) && isDate(b)) return new Dur(0, 0, a - b);
      if (a instanceof Dur && b instanceof Dur) return new Dur(a.months - b.months, a.days - b.days, a.ms - b.ms);
      return typeof a === 'number' && typeof b === 'number' ? a - b : null;
    case '*': return typeof a === 'number' && typeof b === 'number' ? a * b : null;
    case '/': return typeof a === 'number' && typeof b === 'number' && b !== 0 ? a / b : null;
    default: return null;
  }
}

// FROM : une note y est-elle ? Un dossier se compare sans tenir compte des majuscules (Windows)
const inFolder = (id, folder) => { const a = id.toLowerCase(); const f = folder.toLowerCase(); return !f || a === f || a.startsWith(f + '/'); };
function fromMatch(node, page) {
  if (node.tag) return (page.tags || []).some((t) => t === node.tag || t.startsWith(node.tag + '/'));
  if (node.folder !== undefined) return inFolder(page.id, node.folder);
  if (node.op === 'not') return !fromMatch(node.a, page);
  if (node.op === 'and') return fromMatch(node.a, page) && fromMatch(node.b, page);
  return fromMatch(node.a, page) || fromMatch(node.b, page);
}
// une note d'un dossier branché n'est lue que si FROM nomme son dossier (pas sous un « - »)
function namesFolderOf(node, page, positive = true) {
  if (!node) return false;
  if (node.folder !== undefined) return positive && node.folder !== '' && inFolder(page.id, node.folder);
  if (node.op === 'not') return namesFolderOf(node.a, page, !positive);
  if (node.a) return namesFolderOf(node.a, page, positive) || namesFolderOf(node.b, page, positive);
  return false;
}

// ---------- ce que la page reçoit ----------
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const pad = (n) => String(n).padStart(2, '0');
function out(v) {
  if (v === null || v === undefined) return null;
  if (isDate(v)) {
    const time = v.getHours() || v.getMinutes() ? ` ${pad(v.getHours())}:${pad(v.getMinutes())}` : '';
    return { date: P.ymd(v) + (time ? 'T' + time.trim() : ''), text: `${v.getDate()} ${MONTHS[v.getMonth()]} ${v.getFullYear()}${time}` };
  }
  if (v instanceof Dur) {
    const d = v.days + Math.round(v.ms / DAY);
    return { text: [v.months ? `${v.months} mois` : '', d ? `${d} jour${Math.abs(d) > 1 ? 's' : ''}` : ''].filter(Boolean).join(' ') || '0 jour' };
  }
  if (v instanceof Link) return { link: v.id, text: v.title };
  if (Array.isArray(v)) return v.slice(0, 50).map(out);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v.slice(0, 500);
  return v;
}
const taskOut = (t, page) => ({ note: t.note, title: page ? page.title || page.name : t.noteTitle, line: t.line, raw: t.raw, text: t.text, done: t.done, due: t.due || null, doneAt: t.doneAt || null, important: Boolean(t.important), tags: t.tags });

function runDataview(source, { pages, tasks, now, self, ctimeOf, deadline }) {
  const q = parseDataview(source, now);
  const env = { self, ctimeOf, now };
  let n = 0;
  const tick = () => { if (++n % 256 === 0 && Date.now() > deadline) fail('La liste prend trop de temps : précise FROM ou WHERE.'); };
  const chosen = pages.filter((pg) => {
    tick();
    if (pg.mounted && !namesFolderOf(q.from, pg)) return false;
    return !q.from || fromMatch(q.from, pg);
  });
  let rows;
  if (q.type === 'task') {
    const byId = new Map(chosen.map((pg) => [pg.id, pg]));
    rows = tasks.filter((t) => byId.has(t.note)).map((t) => ({ page: byId.get(t.note), task: t }));
    rows.sort((a, b) => a.task.note.localeCompare(b.task.note, 'fr') || a.task.line - b.task.line);
  } else {
    rows = chosen.map((pg) => ({ page: pg }));
    rows.sort((a, b) => a.page.id.localeCompare(b.page.id, 'fr'));
  }
  let groups = null;
  for (const o of q.ops) {
    if (o.op === 'where') rows = rows.filter((r) => { tick(); return truthy(evaluate(o.e, r, env)); });
    else if (o.op === 'sort') {
      const keyed = rows.map((r) => { tick(); return { r, k: o.keys.map((k) => evaluate(k.e, r, env)) }; });
      keyed.sort((x, y) => {
        for (let i = 0; i < o.keys.length; i++) {
          const a = x.k[i]; const b = y.k[i];
          if ((a == null) !== (b == null)) return a == null ? 1 : -1; // une valeur absente toujours à la fin
          const c = sortCompare(a, b);
          if (c) return o.keys[i].desc ? -c : c;
        }
        return 0;
      });
      rows = keyed.map((x) => x.r);
    } else if (o.op === 'limit') rows = rows.slice(0, o.n);
    else if (o.op === 'group') {
      const map = new Map();
      for (const r of rows) {
        tick();
        const k = evaluate(o.e, r, env);
        const id = JSON.stringify([typeRank(k), keyOf(k)]);
        if (!map.has(id)) map.set(id, { key: k, rows: [] });
        map.get(id).rows.push(r);
      }
      groups = [...map.values()].sort((a, b) => sortCompare(a.key, b.key));
      rows = groups.map((g) => ({ group: g }));
    }
  }
  const item = (r) => {
    if (q.type === 'task') return taskOut(r.task, r.page);
    const base = { id: r.page.id, title: r.page.title || r.page.name };
    if (q.type === 'list') return q.fields.length ? { ...base, value: out(evaluate(q.fields[0].e, r, env)) } : base;
    return { ...base, cells: q.fields.map((f) => out(evaluate(f.e, r, env))) };
  };
  const res = { ok: true, lang: 'dataview', kind: q.type, withoutId: q.withoutId };
  if (q.type === 'table') res.columns = q.fields.map((f) => f.name);
  let left = MAX_RESULTS;
  let total = 0;
  if (groups) {
    res.groups = [];
    for (const g of rows.map((r) => r.group)) {
      total += g.rows.length;
      if (left <= 0) continue;
      const items = g.rows.slice(0, left).map(item);
      left -= items.length;
      res.groups.push({ key: out(g.key), items });
    }
  } else {
    total = rows.length;
    res.items = rows.slice(0, MAX_RESULTS).map(item);
  }
  res.count = total;
  res.truncated = total > MAX_RESULTS;
  return res;
}

// ---------- Tasks (l'extension « Tasks ») ----------
const IGNORED = /^(?:hide|show)\b|^(?:short|full) mode$|^explain$|^ignore global query$/;
function runTasks(source, { pages, tasks, now, deadline }) {
  const filters = [];
  const sorts = [];
  let limit = null;
  const lines = String(source).split(/\r?\n/);
  const pageOf = new Map(pages.map((pg) => [pg.id, pg]));
  lines.forEach((rawLine, i) => {
    const l = rawLine.trim().replace(/\s+/g, ' ');
    const low = l.toLowerCase();
    const at = { line: i + 1, word: l };
    if (!l || l.startsWith('#')) return; // une ligne vide, un commentaire
    if (IGNORED.test(low)) return;
    let m;
    if (low === 'not done') { filters.push((t) => !t.done); return; }
    if (low === 'done') { filters.push((t) => t.done); return; }
    if ((m = /^(no|has) (due|done) date$/.exec(low))) {
      const k = m[2] === 'due' ? 'due' : 'doneAt';
      filters.push(m[1] === 'has' ? (t) => Boolean(t[k]) : (t) => !t[k]); return;
    }
    if ((m = /^(due|done|scheduled|starts?|happens|created|cancelled)\b ?(.*)$/.exec(low))) {
      if (m[1] !== 'due' && m[1] !== 'done') fail(`${where({ line: at.line, word: m[1] })}Cortex ne connaît que l'échéance (📅, « due ») et la date de fin (✅, « done »).`);
      const k = m[1] === 'due' ? 'due' : 'doneAt';
      let rest = m[2].trim();
      let rel = 'on';
      const r = /^(on or before|on or after|in or before|in or after|before|after|on|in)\s+(.+)$/.exec(rest);
      if (r) { rel = r[1].replace(/^in/, 'on'); rest = r[2]; }
      if (!rest) fail(`${where(at)}date attendue (exemple : due before tomorrow).`);
      const d = dateWord(rest, now);
      if (!d) fail(`${where({ line: at.line, word: rest })}date inconnue (exemples : today, tomorrow, 2026-12-10, in 7 days, next week, friday).`);
      const day = P.ymd(d);
      const test = { on: (x) => x === day, before: (x) => x < day, after: (x) => x > day, 'on or before': (x) => x <= day, 'on or after': (x) => x >= day }[rel];
      filters.push((t) => Boolean(t[k]) && test(t[k])); return;
    }
    if (/\bregex\b/.test(low)) fail(`${where({ line: at.line, word: 'regex' })}les expressions régulières ne sont pas prises en charge : utilise « includes ».`);
    if ((m = /^(tags?|path|description|filename|heading) (includes?|does not include) (.+)$/i.exec(l))) {
      const field = m[1].toLowerCase();
      const neg = m[2].toLowerCase() === 'does not include';
      const want = field.startsWith('tag') ? plainTag(m[3].trim()) : P.plain(m[3].trim());
      if (!want) fail(`${where(at)}texte attendu après « ${m[2]} ».`);
      const has = (t) => {
        if (field.startsWith('tag')) return t.tags.some((x) => x.includes(want));
        const v = field === 'path' ? t.note + '.md' : field === 'filename' ? t.note.split('/').pop() + '.md' : field === 'heading' ? t.heading || '' : t.text;
        return P.plain(v).includes(want);
      };
      filters.push(neg ? (t) => !has(t) : has); return;
    }
    if ((m = /^priority is (not )?(\w+)$/.exec(low))) {
      const level = m[2];
      if (!['high', 'highest', 'none', 'normal'].includes(level)) fail(`${where({ line: at.line, word: level })}Cortex ne connaît que la priorité haute (⏫) : « priority is high » ou « priority is none ».`);
      const want = level === 'high' || level === 'highest';
      filters.push(m[1] ? (t) => Boolean(t.important) !== want : (t) => Boolean(t.important) === want); return;
    }
    if ((m = /^sort by (\w+)( reverse)?$/.exec(low))) {
      const keyFns = { due: (t) => t.due || '9999-99-99', done: (t) => t.doneAt || '9999-99-99', path: (t) => t.note.toLowerCase(), filename: (t) => t.note.split('/').pop().toLowerCase(), description: (t) => P.plain(t.text), priority: (t) => (t.important ? 0 : 1), status: (t) => (t.done ? 1 : 0) };
      if (!keyFns[m[1]]) fail(`${where({ line: at.line, word: m[1] })}tri inconnu (Cortex connaît due, done, path, filename, description, priority, status).`);
      sorts.push({ fn: keyFns[m[1]], desc: Boolean(m[2]) }); return;
    }
    if ((m = /^limit (?:to )?(\d+)(?: tasks?)?$/.exec(low))) { limit = Number(m[1]); return; }
    if (/^group by\b/.test(low)) fail(`${where({ line: at.line, word: 'group by' })}les groupes ne sont pas pris en charge dans un bloc tasks.`);
    if (/^\(|\) (and|or|xor|not)\b|^not \(/.test(low)) fail(`${where(at)}les combinaisons (AND, OR) ne sont pas prises en charge : une condition par ligne, toutes doivent être vraies.`);
    fail(`${where({ line: at.line, word: l.split(' ').slice(0, 3).join(' ') })}instruction inconnue.`);
  });
  let n = 0;
  let list = tasks.filter((t) => {
    if (++n % 256 === 0 && Date.now() > deadline) fail('La liste prend trop de temps : ajoute une condition.');
    return pageOf.has(t.note) && filters.every((f) => f(t));
  });
  // l'ordre de l'extension : à faire d'abord, puis l'échéance, la priorité, la note
  const base = (a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || Number(Boolean(b.important)) - Number(Boolean(a.important)) || a.note.localeCompare(b.note, 'fr') || a.line - b.line;
  list = list.sort((a, b) => {
    for (const s of sorts) { const x = s.fn(a); const y = s.fn(b); if (x !== y) return (x < y ? -1 : 1) * (s.desc ? -1 : 1); }
    return base(a, b);
  });
  if (limit !== null) list = list.slice(0, limit);
  return { ok: true, lang: 'tasks', kind: 'task', items: list.slice(0, MAX_RESULTS).map((t) => taskOut(t, pageOf.get(t.note))), count: list.length, truncated: list.length > MAX_RESULTS };
}

/**
 * Une liste automatique. lang: 'dataview' | 'tasks' | 'dataviewjs' ; pages: [{ id, name, title, folder, mtime, tags,
 * frontmatter, mounted }] ; tasks: lib/tasks.js listTasks ; self: la page du bloc (this.file), ou null.
 * Rend { ok: true, kind: 'list' | 'table' | 'task', items | groups, columns, count, truncated } ou { ok: false, message }.
 */
function run({ lang, source, pages = [], tasks = [], now = new Date(), self = null, ctimeOf = () => null, timeMs = TIME_MS }) {
  try {
    const l = String(lang || '').toLowerCase();
    if (l === 'dataviewjs' || l === 'js' || l === 'dataviewinline') fail('Les blocs dataviewjs ne sont pas pris en charge : Cortex n\'exécute jamais de code écrit dans une note. Écris la liste en ```dataview ou ```tasks.');
    if (l !== 'dataview' && l !== 'tasks') fail('Liste inconnue : un bloc ```dataview ou ```tasks.');
    const src = String(source ?? '');
    if (src.length > MAX_SOURCE) fail(`La liste est trop longue (${MAX_SOURCE} caractères au plus).`);
    const opts = { pages, tasks, now, self, ctimeOf, deadline: Date.now() + timeMs };
    return l === 'tasks' ? runTasks(src, opts) : runDataview(src, opts);
  } catch (e) {
    if (e instanceof QueryError) return { ok: false, lang: String(lang || ''), message: e.message };
    throw e;
  }
}

// ---------- le dossier de notes ----------
// Ce qu'une liste peut montrer : les notes Markdown de l'utilisateur (et celles des dossiers branchés, marquées
// mounted), jamais les pages de Cortex ni le profil
const hidden = (n) => /^(_brain|_templates|\.trash|Hubs|Thèmes)(\/|$)/.test(n.id) || /^Moi(\/|$)/.test(n.id) || /(^|\/)\./.test(n.id)
  || n.isTemplate || (n.kind && n.kind !== 'md') || n.frontmatter?.generated === 'cortex-auto';
function pagesOf(vault) {
  const c = vault._queryPages;
  if (c && c.ver === vault._ver && c.size === vault.notes.size) return c.list;
  const list = [];
  for (const n of vault.notes.values()) {
    if (hidden(n)) continue;
    list.push({ id: n.id, name: n.name, title: n.title, folder: n.folder, mtime: n.mtime, tags: n.tags || [], frontmatter: n.frontmatter || {}, mounted: Boolean(n.source) });
  }
  vault._queryPages = { ver: vault._ver, size: vault.notes.size, list };
  return list;
}
// la date de création d'un fichier (file.ctime), lue au disque seulement quand une liste la demande
function ctimeReader(vault) {
  const fs = require('fs');
  vault._ctimes = vault._ctimes || new Map();
  return (page) => {
    const hit = vault._ctimes.get(page.id);
    if (hit && hit.mtime === page.mtime) return hit.ctime;
    let ctime = null;
    try {
      const full = vault.realPath(page.id);
      const st = full && fs.statSync(full);
      if (st) ctime = st.birthtimeMs > 0 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
    } catch { /* gone */ }
    vault._ctimes.set(page.id, { mtime: page.mtime, ctime });
    return ctime;
  };
}
function forVault(vault, { lang, source, from = null, now = new Date() } = {}) {
  const tasksLib = require('./tasks');
  const pages = pagesOf(vault);
  const own = new Set(pages.filter((pg) => !pg.mounted).map((pg) => pg.id));
  const tasks = tasksLib.listTasks(vault).filter((t) => own.has(t.note));
  const note = from ? vault.notes.get(String(from)) : null;
  const self = note ? { id: note.id, name: note.name, title: note.title, folder: note.folder, mtime: note.mtime, tags: note.tags || [], frontmatter: note.frontmatter || {} } : null;
  return run({ lang, source, pages, tasks, now, self, ctimeOf: ctimeReader(vault) });
}

module.exports = { run, forVault, pagesOf, parseDur, dateWord, MAX_RESULTS, MAX_SOURCE, TIME_MS };
