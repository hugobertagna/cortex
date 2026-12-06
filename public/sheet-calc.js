// Le tableur de Cortex, côté calcul : ce que la grille d'un classeur (public/sheet-grid.js) sait faire sans Excel.
// Adresses, dates d'Excel, formules tapées en français (le fichier les garde en anglais), mise en forme des
// nombres et des dates, lecture de ce qu'on tape, et un petit moteur de calcul pour l'affichage : une formule
// qu'il ne sait pas calculer garde la valeur qu'Excel avait laissée dans le fichier.
// Sans dépendance au navigateur : partagé par la page et les tests (require).
(function (root) {
  'use strict';

  // ---------- adresses ----------
  function colName(c) { let s = ''; for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }
  function colNum(s) { let n = 0; for (const ch of String(s).toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
  const refName = (r, c) => colName(c) + r;
  function parseRef(ref) {
    const m = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(String(ref || '').trim());
    return m ? { r: Number(m[2]), c: colNum(m[1]) } : null;
  }
  function parseRange(s) {
    const [a, b] = String(s || '').split(':');
    const p = parseRef(a), q = b == null ? p : parseRef(b);
    if (!p || !q) return null;
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  }

  // ---------- dates : les numéros de série d'Excel, lus comme le moteur du serveur (lib/xlsx-edit.js) ----------
  const DAY = 86400000;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  // "AAAA-MM-JJ", "AAAA-MM-JJ HH:MM:SS" ou "HH:MM:SS" -> numéro de série
  function isoToSerial(iso, date1904) {
    const m = /^(?:(\d{4})-(\d{2})-(\d{2}))?\s*(?:(\d{2}):(\d{2}):(\d{2}))?$/.exec(String(iso || '').trim());
    if (!m || (!m[1] && !m[4])) return null;
    const time = m[4] ? (Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6])) / 86400 : 0;
    if (!m[1]) return time;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    let n;
    if (date1904) n = (t - Date.UTC(1904, 0, 1)) / DAY;
    else { n = (t - Date.UTC(1899, 11, 30)) / DAY; if (n < 61) n -= 1; } // Excel compte un 29 février 1900 qui n'a pas existé
    return n + time;
  }
  function serialToIso(n, date1904) {
    if (!date1904 && n >= 60 && n < 61) return '1900-02-29';
    const base = date1904 ? Date.UTC(1904, 0, 1) : n < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
    const d = new Date(base + Math.round((n * DAY) / 1000) * 1000);
    if (Number.isNaN(d.getTime())) return null;
    const iso = d.toISOString();
    if (n < 1 && !date1904) return iso.slice(11, 19);
    return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : iso.slice(0, 10) + ' ' + iso.slice(11, 19);
  }

  // ---------- formules : ce qu'on tape (français) <-> ce que le fichier garde (anglais) ----------
  const FUNCS = {
    SOMME: 'SUM', MOYENNE: 'AVERAGE', NB: 'COUNT', NBVAL: 'COUNTA', 'NB.VIDE': 'COUNTBLANK', 'NB.SI': 'COUNTIF', 'NB.SI.ENS': 'COUNTIFS',
    'SOMME.SI': 'SUMIF', 'SOMME.SI.ENS': 'SUMIFS', 'MOYENNE.SI': 'AVERAGEIF', SOMMEPROD: 'SUMPRODUCT', PRODUIT: 'PRODUCT', MEDIANE: 'MEDIAN',
    SI: 'IF', SIERREUR: 'IFERROR', 'SI.CONDITIONS': 'IFS', ET: 'AND', OU: 'OR', NON: 'NOT',
    ARRONDI: 'ROUND', 'ARRONDI.SUP': 'ROUNDUP', 'ARRONDI.INF': 'ROUNDDOWN', ENT: 'INT', TRONQUE: 'TRUNC', RACINE: 'SQRT', PUISSANCE: 'POWER',
    CONCATENER: 'CONCATENATE', NBCAR: 'LEN', MAJUSCULE: 'UPPER', MINUSCULE: 'LOWER', SUPPRESPACE: 'TRIM', GAUCHE: 'LEFT', DROITE: 'RIGHT', STXT: 'MID',
    TEXTE: 'TEXT', CNUM: 'VALUE', CHERCHE: 'SEARCH', TROUVE: 'FIND', SUBSTITUE: 'SUBSTITUTE', REMPLACER: 'REPLACE',
    AUJOURDHUI: 'TODAY', MAINTENANT: 'NOW', ANNEE: 'YEAR', MOIS: 'MONTH', JOUR: 'DAY', JOURSEM: 'WEEKDAY', 'FIN.MOIS': 'EOMONTH', 'MOIS.DECALER': 'EDATE',
    DATEDIF: 'DATEDIF', 'NB.JOURS.OUVRES': 'NETWORKDAYS', 'NO.SEMAINE': 'WEEKNUM', HEURE: 'HOUR', SECONDE: 'SECOND',
    RECHERCHEV: 'VLOOKUP', RECHERCHEH: 'HLOOKUP', RECHERCHEX: 'XLOOKUP', EQUIV: 'MATCH', DECALER: 'OFFSET', LIGNE: 'ROW', COLONNE: 'COLUMN',
    ESTVIDE: 'ISBLANK', ESTNUM: 'ISNUMBER', ESTTEXTE: 'ISTEXT', ESTERREUR: 'ISERROR', ALEA: 'RAND', 'ALEA.ENTRE.BORNES': 'RANDBETWEEN',
    'GRANDE.VALEUR': 'LARGE', 'PETITE.VALEUR': 'SMALL', RANG: 'RANK', ECARTYPE: 'STDEV',
  };
  const FUNCS_FR = Object.fromEntries(Object.entries(FUNCS).map(([fr, en]) => [en, fr]));
  const NAME = /[A-Za-zÀ-ÿ_][A-Za-zÀ-ÿ0-9_.]*/y;
  // les morceaux d'une formule que la traduction ne touche pas : textes "…" et noms de feuilles '…'
  function quoted(f, i) {
    const q = f[i];
    let j = i + 1;
    while (j < f.length && !(f[j] === q && f[j + 1] !== q)) j += f[j] === q ? 2 : 1;
    return Math.min(j + 1, f.length);
  }
  function translate(f, toEnglish) {
    const map = toEnglish ? FUNCS : FUNCS_FR;
    const bools = toEnglish ? { VRAI: 'TRUE', FAUX: 'FALSE' } : { TRUE: 'VRAI', FALSE: 'FAUX' };
    let out = '';
    for (let i = 0; i < f.length;) {
      const ch = f[i];
      if (ch === '"' || ch === "'") { const j = quoted(f, i); out += f.slice(i, j); i = j; continue; }
      if (ch === '[') { const j = f.indexOf(']', i); const end = j < 0 ? f.length : j + 1; out += f.slice(i, end); i = end; continue; } // colonne de tableau
      if (/[0-9]/.test(ch)) {
        const m = (toEnglish ? /[0-9]+(?:[.,][0-9]+)?(?:[eE][+-]?[0-9]+)?/y : /[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y);
        m.lastIndex = i;
        const num = m.exec(f)[0];
        out += toEnglish ? num.replace(',', '.') : num.replace('.', ',');
        i += num.length;
        continue;
      }
      NAME.lastIndex = i;
      const id = NAME.exec(f);
      if (id) {
        const word = id[0];
        const up = word.toUpperCase();
        const call = /^\s*\(/.test(f.slice(i + word.length));
        if (call) out += Object.prototype.hasOwnProperty.call(map, up) ? map[up] : up; // « somme( » comme « SOMME( »
        else out += Object.prototype.hasOwnProperty.call(bools, up) ? bools[up] : /^[A-Za-z]{1,3}[0-9]{1,7}$/.test(word) ? up : word; // « a1 » : A1
        i += word.length;
        continue;
      }
      if (ch === '$') { // $A$1 : l'adresse suit, à ne pas lire comme un nombre
        const m = /\$?[A-Za-z]{0,3}\$?[0-9]*/y;
        m.lastIndex = i;
        const ref = m.exec(f)[0];
        out += ref; i += ref.length || 1;
        continue;
      }
      out += toEnglish ? (ch === ';' ? ',' : ch) : (ch === ',' ? ';' : ch);
      i++;
    }
    return out;
  }
  const toEnglish = (f) => translate(String(f), true);
  const toFrench = (f) => translate(String(f), false);

  // une formule recopiée ailleurs : ses adresses sans $ suivent le déplacement (comme un copier-coller d'Excel)
  function shiftFormula(f, dr, dc) {
    let out = '';
    for (let i = 0; i < f.length;) {
      const ch = f[i];
      if (ch === '"' || ch === "'") { const j = quoted(f, i); out += f.slice(i, j); i = j; continue; }
      const m = /(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})(?![A-Za-z0-9_(.])/y;
      m.lastIndex = i;
      const ref = /[A-Za-z0-9_.]/.test(f[i - 1] || '') ? null : m.exec(f);
      if (ref) {
        const c = ref[1] ? colNum(ref[2]) : colNum(ref[2]) + dc;
        const r = ref[3] ? Number(ref[4]) : Number(ref[4]) + dr;
        out += c < 1 || r < 1 ? '#REF!' : ref[1] + colName(c) + ref[3] + r;
        i += ref[0].length;
        continue;
      }
      NAME.lastIndex = i;
      const id = /[A-Za-zÀ-ÿ_]/.test(ch) ? NAME.exec(f) : null;
      if (id) { out += id[0]; i += id[0].length; continue; }
      out += ch; i++;
    }
    return out;
  }

  // ---------- le petit moteur de calcul (formules en anglais, comme dans le fichier) ----------
  class CalcError extends Error { constructor(code) { super(code); this.code = code; } } // une erreur d'Excel : #DIV/0!, #VALUE!…
  class Unsupported extends Error {} // ce moteur ne sait pas : la valeur du fichier reste affichée
  const MAX_RANGE = 200000;

  function tokens(f) {
    const out = [];
    for (let i = 0; i < f.length;) {
      const ch = f[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '"') { const j = quoted(f, i); out.push({ t: 'str', v: f.slice(i + 1, j - 1).replace(/""/g, '"') }); i = j; continue; }
      if (ch === "'" || ch === '[' || ch === '{' || ch === '#' || ch === '!') throw new Unsupported('autre feuille, tableau ou constante');
      const num = /[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+/y;
      num.lastIndex = i;
      const n = num.exec(f);
      if (n) { out.push({ t: 'num', v: Number(n[0]) }); i += n[0].length; continue; }
      const id = /\$?[A-Za-z_][A-Za-z0-9_.]*(?:\$[0-9]+)?/y;
      id.lastIndex = i;
      const w = id.exec(f);
      if (w) { out.push({ t: 'id', v: w[0] }); i += w[0].length; continue; }
      const two = f.slice(i, i + 2);
      if (two === '<>' || two === '<=' || two === '>=') { out.push({ t: 'op', v: two }); i += 2; continue; }
      if ('+-*/^&=<>(),:%'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
      throw new Unsupported('caractère ' + ch);
    }
    return out;
  }
  // -> l'arbre de la formule
  function parseFormula(f) {
    const tk = tokens(f);
    let k = 0;
    const peek = (v) => tk[k] && tk[k].t === 'op' && tk[k].v === v;
    const take = (v) => { if (!peek(v)) throw new Unsupported('formule mal formée'); k++; };
    const bin = (next, ops) => () => { let a = next(); while (tk[k] && tk[k].t === 'op' && ops.includes(tk[k].v)) { const op = tk[k++].v; a = { t: 'bin', op, a, b: next() }; } return a; };
    const primary = () => {
      const x = tk[k++];
      if (!x) throw new Unsupported('formule incomplète');
      if (x.t === 'num' || x.t === 'str') return x;
      if (x.t === 'op' && x.v === '(') { const e = compare(); take(')'); return e; }
      if (x.t !== 'id') throw new Unsupported('formule mal formée');
      if (peek('(')) {
        k++;
        const args = [];
        if (!peek(')')) { for (;;) { args.push(peek(',') || peek(')') ? { t: 'empty' } : compare()); if (peek(',')) { k++; continue; } break; } }
        take(')');
        return { t: 'call', name: x.v.toUpperCase(), args };
      }
      const up = x.v.toUpperCase();
      if (up === 'TRUE' || up === 'FALSE') return { t: 'bool', v: up === 'TRUE' };
      const a = parseRef(x.v);
      if (!a) throw new Unsupported('nom ' + x.v); // un nom défini, une colonne entière…
      if (peek(':')) {
        k++;
        const y = tk[k++];
        const b = y && y.t === 'id' ? parseRef(y.v) : null;
        if (!b) throw new Unsupported('plage');
        const g = { t: 'range', r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
        if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > MAX_RANGE) throw new Unsupported('plage trop grande');
        return g;
      }
      return { t: 'ref', r: a.r, c: a.c };
    };
    const percent = () => { let a = primary(); while (peek('%')) { k++; a = { t: 'pct', a }; } return a; };
    const unary = () => (peek('-') || peek('+') ? { t: 'un', op: tk[k++].v, a: unary() } : percent());
    const power = bin(unary, ['^']);
    const mul = bin(power, ['*', '/']);
    const add = bin(mul, ['+', '-']);
    const concat = bin(add, ['&']);
    const compare = bin(concat, ['=', '<>', '<', '>', '<=', '>=']);
    const tree = compare();
    if (k < tk.length) throw new Unsupported('formule mal formée');
    return tree;
  }

  const isRange = (v) => v && typeof v === 'object' && Array.isArray(v.cells);
  function num(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const n = Number(String(v).trim().replace(',', '.'));
    if (String(v).trim() === '' || Number.isNaN(n)) throw new CalcError('#VALUE!');
    return n;
  }
  const text = (v) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'VRAI' : 'FAUX') : typeof v === 'number' ? general(v) : String(v));
  function truth(v) {
    if (typeof v === 'boolean') return v;
    if (v == null) return false;
    if (typeof v === 'number') return v !== 0;
    const s = String(v).toUpperCase();
    if (s === 'TRUE' || s === 'VRAI') return true;
    if (s === 'FALSE' || s === 'FAUX') return false;
    throw new CalcError('#VALUE!');
  }
  // l'ordre d'Excel : nombres < textes < VRAI/FAUX ; les textes sans tenir compte de la casse
  function order(a, b) {
    const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
    if (a == null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
    if (b == null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (typeof a === 'string') return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  // « >10 », « <>0 », « Stylo », 12 : le critère de NB.SI / SOMME.SI
  function criterion(c) {
    if (typeof c !== 'string') return (v) => v != null && typeof v === typeof c && order(v, c) === 0;
    const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(c);
    const op = m[1] || '=';
    const raw = m[2];
    const n = raw.trim() !== '' && !Number.isNaN(Number(raw.replace(',', '.'))) ? Number(raw.replace(',', '.')) : null;
    const like = n == null && /[*?]/.test(raw) ? new RegExp('^' + raw.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') : null;
    return (v) => {
      if (v && typeof v === 'object') return false; // une cellule en erreur ne répond à aucun critère
      if (op === '=' || op === '<>') {
        const eq = n != null ? (typeof v === 'number' && v === n) || (typeof v === 'string' && v.trim() !== '' && Number(v.replace(',', '.')) === n)
          : like ? typeof v === 'string' && like.test(v) : String(v == null ? '' : v).toLowerCase() === raw.toLowerCase();
        return op === '=' ? eq : !eq;
      }
      if (v == null || (n != null) !== (typeof v === 'number')) return false;
      const d = order(v, n != null ? n : raw);
      return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
    };
  }
  const round = (x, d, how) => { const p = 10 ** d; const y = Number((x * p).toPrecision(15)); return (how === 'up' ? (y < 0 ? Math.floor(y) : Math.ceil(y)) : how === 'down' ? Math.trunc(y) : (y < 0 ? -Math.round(-y) : Math.round(y))) / p; };

  /**
   * cells : [{ ref, value, formula, type }] d'une feuille (ce que /api/office/grid renvoie).
   * -> Map ref -> { value } pour chaque formule calculée (nombre, texte, booléen ou { error }) ; une formule que ce
   * moteur ne sait pas calculer (autre feuille, fonction inconnue, boucle) n'y est pas : sa valeur du fichier reste.
   */
  function calc(cells, opts = {}) {
    const date1904 = !!opts.date1904;
    const now = opts.now || new Date();
    const byRef = new Map(cells.map((c) => [c.ref, c]));
    const done = new Map(); // ref -> { value } | { error } | { unknown }
    const busy = new Set();
    const cellValue = (r, c) => {
      const ref = refName(r, c);
      const cell = byRef.get(ref);
      if (!cell) return null;
      if (!cell.formula) {
        if (cell.type === 'e') throw new CalcError(String(cell.value));
        if (cell.type === 'd') { const n = isoToSerial(cell.value, date1904); if (n == null) throw new Unsupported('date'); return n; }
        return cell.value == null ? null : cell.value;
      }
      const got = formulaValue(ref, cell);
      if (got.unknown) throw new Unsupported(got.unknown);
      if (got.error) throw new CalcError(got.error);
      return got.value;
    };
    function formulaValue(ref, cell) {
      if (done.has(ref)) return done.get(ref);
      if (busy.has(ref)) return { unknown: 'boucle' };
      busy.add(ref);
      let out;
      try {
        let v = scalar(ev(parseFormula(cell.formula)));
        if (v == null) v = 0; // une formule qui pointe une cellule vide vaut 0
        if (typeof v === 'number' && !Number.isFinite(v)) throw new CalcError('#NUM!');
        out = { value: v };
      } catch (e) {
        if (e instanceof CalcError) out = { error: e.code };
        else if (e instanceof Unsupported) out = { unknown: e.message || 'inconnu' };
        else throw e;
      }
      busy.delete(ref);
      done.set(ref, out);
      return out;
    }
    const scalar = (v) => {
      if (!isRange(v)) return v;
      if (v.cells.length === 1) return v.cells[0]();
      throw new CalcError('#VALUE!');
    };
    // une cellule en erreur, pour les fonctions qui comptent sans s'arrêter dessus (NB, NBVAL, NB.SI…)
    const safe = (get) => { try { return get(); } catch (e) { if (e instanceof CalcError) return { error: e.code }; throw e; } };
    const flat = (args, read = (get) => get()) => { // les valeurs des arguments, plages dépliées : [valeur, vientD'unePlage]
      const out = [];
      for (const a of args) {
        const v = ev(a);
        if (isRange(v)) for (const get of v.cells) out.push([read(get), true]);
        else out.push([v, false]);
      }
      return out;
    };
    // les nombres comme SOMME les voit : ceux des plages, et les arguments directs convertis
    const numbers = (args) => flat(args).filter(([v, ranged]) => (ranged ? typeof v === 'number' : v != null)).map(([v, ranged]) => (ranged ? v : num(v)));
    const rangeArg = (a) => { const v = ev(a); if (!isRange(v)) throw new Unsupported('plage attendue'); return v; };
    const dateParts = (v) => { const iso = serialToIso(Math.floor(num(v)), date1904); const m = iso && /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); if (!m) throw new CalcError('#VALUE!'); return m.slice(1).map(Number); };
    const FN = {
      SUM: (a) => numbers(a).reduce((s, x) => s + x, 0),
      PRODUCT: (a) => numbers(a).reduce((s, x) => s * x, 1),
      AVERAGE: (a) => { const n = numbers(a); if (!n.length) throw new CalcError('#DIV/0!'); return n.reduce((s, x) => s + x, 0) / n.length; },
      MEDIAN: (a) => { const n = numbers(a).sort((x, y) => x - y); if (!n.length) throw new CalcError('#NUM!'); const h = n.length >> 1; return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2; },
      MIN: (a) => { const n = numbers(a); return n.length ? Math.min(...n) : 0; },
      MAX: (a) => { const n = numbers(a); return n.length ? Math.max(...n) : 0; },
      COUNT: (a) => flat(a, safe).filter(([v]) => typeof v === 'number').length,
      COUNTA: (a) => flat(a, safe).filter(([v]) => v != null && v !== '').length,
      COUNTBLANK: (a) => flat(a, safe).filter(([v]) => v == null || v === '').length,
      COUNTIF: (a) => { const ok = criterion(scalar(ev(a[1]))); return rangeArg(a[0]).cells.filter((g) => ok(safe(g))).length; },
      SUMIF: (a) => {
        const on = rangeArg(a[0]), ok = criterion(scalar(ev(a[1]))), sum = a[2] ? rangeArg(a[2]) : on;
        let s = 0;
        on.cells.forEach((g, i) => { if (ok(safe(g)) && sum.cells[i]) { const v = sum.cells[i](); if (typeof v === 'number') s += v; } });
        return s;
      },
      AVERAGEIF: (a) => {
        const on = rangeArg(a[0]), ok = criterion(scalar(ev(a[1]))), sum = a[2] ? rangeArg(a[2]) : on;
        const n = [];
        on.cells.forEach((g, i) => { if (ok(safe(g)) && sum.cells[i]) { const v = sum.cells[i](); if (typeof v === 'number') n.push(v); } });
        if (!n.length) throw new CalcError('#DIV/0!');
        return n.reduce((s, x) => s + x, 0) / n.length;
      },
      ROUND: (a) => round(num(one(a[0])), num(one(a[1]))),
      ROUNDUP: (a) => round(num(one(a[0])), num(one(a[1])), 'up'),
      ROUNDDOWN: (a) => round(num(one(a[0])), num(one(a[1])), 'down'),
      TRUNC: (a) => round(num(one(a[0])), a[1] ? num(one(a[1])) : 0, 'down'),
      INT: (a) => Math.floor(num(one(a[0]))),
      ABS: (a) => Math.abs(num(one(a[0]))),
      SQRT: (a) => { const x = num(one(a[0])); if (x < 0) throw new CalcError('#NUM!'); return Math.sqrt(x); },
      POWER: (a) => num(one(a[0])) ** num(one(a[1])),
      MOD: (a) => { const x = num(one(a[0])), y = num(one(a[1])); if (!y) throw new CalcError('#DIV/0!'); return x - y * Math.floor(x / y); },
      IF: (a) => (truth(one(a[0])) ? (a[1] ? one(a[1]) : true) : a[2] ? one(a[2]) : false),
      IFERROR: (a) => { try { return one(a[0]); } catch (e) { if (e instanceof CalcError) return one(a[1]); throw e; } },
      AND: (a) => flat(a).filter(([v, ranged]) => !(ranged && typeof v !== 'boolean' && typeof v !== 'number')).every(([v]) => truth(v)),
      OR: (a) => flat(a).filter(([v, ranged]) => !(ranged && typeof v !== 'boolean' && typeof v !== 'number')).some(([v]) => truth(v)),
      NOT: (a) => !truth(one(a[0])),
      CONCATENATE: (a) => a.map((x) => text(one(x))).join(''),
      CONCAT: (a) => flat(a).map(([v]) => text(v)).join(''),
      LEN: (a) => text(one(a[0])).length,
      UPPER: (a) => text(one(a[0])).toUpperCase(),
      LOWER: (a) => text(one(a[0])).toLowerCase(),
      TRIM: (a) => text(one(a[0])).trim().replace(/ +/g, ' '),
      LEFT: (a) => text(one(a[0])).slice(0, a[1] ? num(one(a[1])) : 1),
      RIGHT: (a) => { const s = text(one(a[0])), n = a[1] ? num(one(a[1])) : 1; return n > 0 ? s.slice(-n) : ''; },
      MID: (a) => { const start = num(one(a[1])); if (start < 1) throw new CalcError('#VALUE!'); return text(one(a[0])).substr(start - 1, num(one(a[2]))); },
      TODAY: () => isoToSerial(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, date1904),
      YEAR: (a) => dateParts(one(a[0]))[0],
      MONTH: (a) => dateParts(one(a[0]))[1],
      DAY: (a) => dateParts(one(a[0]))[2],
    };
    const one = (node) => (node.t === 'empty' ? null : scalar(ev(node)));
    function ev(node) {
      switch (node.t) {
        case 'num': case 'str': case 'bool': return node.v;
        case 'empty': return null;
        case 'ref': return cellValue(node.r, node.c);
        case 'range': {
          const cellsOf = [];
          for (let r = node.r1; r <= node.r2; r++) for (let c = node.c1; c <= node.c2; c++) cellsOf.push(() => cellValue(r, c));
          return { cells: cellsOf };
        }
        case 'pct': return num(one(node.a)) / 100;
        case 'un': return node.op === '-' ? -num(one(node.a)) : num(one(node.a));
        case 'call': {
          if (!Object.prototype.hasOwnProperty.call(FN, node.name)) throw new Unsupported('fonction ' + node.name);
          return FN[node.name](node.args);
        }
        case 'bin': {
          const a = one(node.a), b = one(node.b);
          switch (node.op) {
            case '+': return num(a) + num(b);
            case '-': return num(a) - num(b);
            case '*': return num(a) * num(b);
            case '/': { const d = num(b); if (!d) throw new CalcError('#DIV/0!'); return num(a) / d; }
            case '^': return num(a) ** num(b);
            case '&': return text(a) + text(b);
            case '=': return order(a, b) === 0;
            case '<>': return order(a, b) !== 0;
            case '<': return order(a, b) < 0;
            case '>': return order(a, b) > 0;
            case '<=': return order(a, b) <= 0;
            default: return order(a, b) >= 0;
          }
        }
        default: throw new Unsupported('formule');
      }
    }
    const out = new Map();
    for (const cell of cells) {
      if (!cell.formula) continue;
      const got = formulaValue(cell.ref, cell);
      if (got.unknown) continue;
      if (got.error) { out.set(cell.ref, { value: { error: got.error } }); continue; }
      // les erreurs d'arrondi du binaire (0,1 + 0,2) ne se voient pas dans Excel
      out.set(cell.ref, { value: typeof got.value === 'number' ? Number(got.value.toPrecision(15)) : got.value });
    }
    return out;
  }

  // ---------- affichage ----------
  const NNBSP = ' '; // l'espace fine des milliers
  function general(n) {
    if (!Number.isFinite(n)) return String(n);
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    const s = String(Number(n.toPrecision(10)));
    return s.replace('.', ',').replace(/e\+?/, 'E+').replace('E+-', 'E-');
  }
  function fixed(n, minDec, maxDec, group) {
    const p = 10 ** maxDec;
    let s = (Math.round(Number((Math.abs(n) * p).toPrecision(15))) / p).toFixed(maxDec);
    let [int, dec = ''] = s.split('.');
    while (dec.length > minDec && dec.endsWith('0')) dec = dec.slice(0, -1);
    if (group) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
    return int + (dec ? ',' + dec : '');
  }
  // les morceaux d'un format d'Excel : textes à recopier et motif du nombre
  function splitSections(fmt) {
    const out = [''];
    for (let i = 0; i < fmt.length; i++) {
      const ch = fmt[i];
      if (ch === '"') { const j = fmt.indexOf('"', i + 1); const end = j < 0 ? fmt.length : j; out[out.length - 1] += fmt.slice(i, end + 1); i = end; } else if (ch === '\\') { out[out.length - 1] += fmt.slice(i, i + 2); i++; } else if (ch === ';') out.push('');
      else out[out.length - 1] += ch;
    }
    return out;
  }
  function formatNumber(n, fmt) {
    if (!fmt || /^general$/i.test(fmt) || fmt === '@' || /^format intégré/.test(fmt)) return general(n);
    const secs = splitSections(fmt);
    let sec = secs[0], sign = n < 0 ? '-' : '';
    if (n < 0 && secs[1] != null) { sec = secs[1]; sign = ''; } else if (n === 0 && secs[2] != null) sec = secs[2];
    let before = '', after = '', pattern = '', percent = false, sci = false, seen = false;
    for (let i = 0; i < sec.length; i++) {
      const ch = sec[i];
      const lit = (s) => { if (seen) after += s; else before += s; };
      if (ch === '"') { const j = sec.indexOf('"', i + 1); const end = j < 0 ? sec.length : j; lit(sec.slice(i + 1, end)); i = end; } else if (ch === '\\') { lit(sec[i + 1] || ''); i++; } else if (ch === '_') { lit(' '); i++; } else if (ch === '*') i++;
      else if (ch === '[') {
        const j = sec.indexOf(']', i);
        const inside = sec.slice(i + 1, j < 0 ? sec.length : j);
        if (inside[0] === '$') lit(inside.slice(1).split('-')[0]); // [$€-40C] : la monnaie
        i = j < 0 ? sec.length : j;
      } else if ('0#?'.includes(ch) || ((ch === '.' || ch === ',') && (seen || /[0#?]/.test(sec[i + 1] || '')) && !after)) { pattern += ch; seen = true; } else if (ch === '%') { percent = true; lit('%'); } else if (/e/i.test(ch) && seen && /[+-]/.test(sec[i + 1] || '')) { sci = true; while (i + 1 < sec.length && /[+\-0#]/.test(sec[i + 1])) i++; } else if (ch === '/' && seen) return general(n); // fraction
      else lit(ch);
    }
    if (!/[0#]/.test(pattern)) return (before + after).trim() || general(n); // que du texte (ou des « ? » d'alignement)
    const [intPart, decPart = ''] = pattern.split('.');
    const scale = (/,+$/.exec(intPart) || [''])[0].length; // « 0, » : en milliers
    let x = Math.abs(n) / 1000 ** scale;
    if (percent) x *= 100;
    const minDec = (decPart.match(/0/g) || []).length;
    if (sci) return (sign + before + x.toExponential(decPart.length).replace('.', ',').replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E') + after).trim();
    const body = fixed(x, minDec, decPart.length, /[0#?],[0#?]/.test(intPart));
    return (before.replace(/^\s+/, '') + sign + body + after).trim();
  }
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  function isoParts(iso) {
    const m = /^(?:(\d{4})-(\d{2})-(\d{2}))?\s*(?:(\d{2}):(\d{2}):(\d{2}))?$/.exec(String(iso || '').trim());
    if (!m || (!m[1] && !m[4])) return null;
    return { date: !!m[1], time: !!m[4], Y: Number(m[1] || 1900), M: Number(m[2] || 1), D: Number(m[3] || 0), h: Number(m[4] || 0), m: Number(m[5] || 0), s: Number(m[6] || 0) };
  }
  // une date du fichier ("AAAA-MM-JJ", avec ou sans heure, ou une heure seule) dans le format de sa cellule, à la française
  function formatDate(iso, fmt) {
    const p = isoParts(iso);
    if (!p) return String(iso == null ? '' : iso);
    const plainDate = `${pad(p.D)}/${pad(p.M)}/${p.Y}`;
    const plainTime = `${pad(p.h)}:${pad(p.m)}` + (p.s ? ':' + pad(p.s) : '');
    const plain = !p.date ? plainTime : p.time ? plainDate + ' ' + plainTime : plainDate;
    const code = String(fmt || '').split(';')[0].replace(/\[\$[^\]]*\]/g, '').replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');
    if (!code || /^(mm-dd-yy|m\/d\/yy(yy)?|m\/d\/yy(yy)? h:mm|general)$/i.test(code.trim()) || !/[ymdhs]/i.test(code)) return plain; // les formats « date courte » suivent la langue du PC
    const parts = code.match(/\[h+\]|\[m+\]|\[s+\]|y+|m+|d+|h+|s+|AM\/PM|A\/P|"[^"]*"|\\.|./gi) || [];
    const ampm = parts.some((t) => /^(AM\/PM|A\/P)$/i.test(t));
    const weekday = p.date ? new Date(Date.UTC(p.Y, p.M - 1, p.D)).getUTCDay() : 0;
    let lastTime = false; // « m » est une minute après une heure, ou avant des secondes
    return parts.map((t, i) => {
      const low = t.toLowerCase();
      if (t[0] === '"') return t.slice(1, -1);
      if (t[0] === '\\') return t.slice(1);
      if (low[0] === 'y') { lastTime = false; return low.length <= 2 ? pad(p.Y % 100) : String(p.Y); }
      if (low[0] === 'd') { lastTime = false; return low.length === 1 ? String(p.D) : low.length === 2 ? pad(p.D) : low.length === 3 ? DAYS[weekday].slice(0, 3) + '.' : DAYS[weekday]; }
      if (low[0] === 'h' || low.startsWith('[h')) { lastTime = true; const h = ampm ? (p.h % 12) || 12 : p.h; return low.length === 1 ? String(h) : pad(h); }
      if (low[0] === 's' || low.startsWith('[s')) { lastTime = true; return low.length === 1 ? String(p.s) : pad(p.s); }
      if (low[0] === 'm' || low.startsWith('[m')) {
        const next = parts.slice(i + 1).find((x) => /^[a-z[]/i.test(x)) || '';
        if (lastTime || /^\[?s/i.test(next)) return low.length === 1 ? String(p.m) : pad(p.m);
        return low.length === 1 ? String(p.M) : low.length === 2 ? pad(p.M) : low.length === 3 ? MONTHS_SHORT[p.M - 1] : low.length === 4 ? MONTHS[p.M - 1] : MONTHS[p.M - 1][0].toUpperCase();
      }
      if (/^am\/pm$/i.test(t)) return p.h < 12 ? 'AM' : 'PM';
      if (/^a\/p$/i.test(t)) return p.h < 12 ? 'A' : 'P';
      return t;
    }).join('');
  }
  /**
   * ce qu'une cellule affiche : -> { text, align: 'left' | 'right' | 'center', error }
   * value : la valeur (celle du fichier, ou celle calculée) ; type : celui de la cellule du fichier ('d' : une date)
   */
  function display(value, type, numFmt, opts = {}) {
    if (value == null || value === '') return { text: '', align: 'left' };
    if (typeof value === 'object' && value.error) return { text: value.error, align: 'center', error: true };
    if (type === 'e' && typeof value === 'string') return { text: value, align: 'center', error: true };
    if (typeof value === 'boolean') return { text: value ? 'VRAI' : 'FAUX', align: 'center' };
    if (typeof value === 'number') {
      if (type === 'd') { const iso = serialToIso(value, opts.date1904); return { text: iso ? formatDate(iso, numFmt) : general(value), align: 'right' }; }
      return { text: formatNumber(value, numFmt), align: 'right' };
    }
    if (type === 'd') return { text: formatDate(value, numFmt), align: 'right' };
    return { text: String(value), align: 'left' };
  }

  // ---------- saisie ----------
  // ce que la barre de formule montre d'une cellule, et ce qu'on retrouve en la modifiant
  function editText(cell) {
    if (!cell) return '';
    if (cell.formula) return '=' + toFrench(cell.formula);
    const v = cell.value;
    if (v == null) return '';
    if (cell.type === 'b') return v ? 'VRAI' : 'FAUX';
    if (cell.type === 'd') {
      const p = isoParts(v);
      if (!p) return String(v);
      const time = `${pad(p.h)}:${pad(p.m)}:${pad(p.s)}`;
      const date = `${pad(p.D)}/${pad(p.M)}/${p.Y}`;
      return !p.date ? time : p.time ? date + ' ' + time : date;
    }
    if (typeof v === 'number') return /%/.test(String(cell.numFmt || '').replace(/"[^"]*"/g, '')) ? general(Number((v * 100).toPrecision(12))) + '%' : general(v);
    return String(v);
  }
  // la valeur d'une cellule telle que le serveur la réécrit à l'identique (annuler, copier-coller)
  function rawValue(cell, opts = {}) {
    if (!cell) return null;
    if (cell.formula) return '=' + cell.formula;
    if (cell.value == null) return null;
    if (cell.type === 'd') { const n = isoToSerial(cell.value, opts.date1904); return n == null ? String(cell.value) : n; } // le nombre garde le format de date de la cellule
    return cell.value;
  }
  const SPACES = /[\s  ]/g;
  /**
   * ce qu'on tape dans une cellule -> { value, numFmt } : value comme le serveur l'attend (nombre, booléen, texte,
   * "=FORMULE" en anglais, { date: "AAAA-MM-JJ" } ou null pour vider) ; numFmt quand la saisie fixe un format (12 %, 5 €)
   */
  function parseInput(input, cell, opts = {}) {
    const raw = String(input == null ? '' : input);
    const s = raw.trim();
    if (!s) return { value: null };
    if (s[0] === '=' && s.length > 1) return { value: '=' + toEnglish(s.slice(1)).trim() };
    if (s[0] === "'") return { value: raw.trim().slice(1) };
    if (/^(vrai|true)$/i.test(s)) return { value: true };
    if (/^(faux|false)$/i.test(s)) return { value: false };
    const fmt = String((cell && cell.numFmt) || '');
    const NUM = /^[+-]?(?:\d{1,3}(?:[\s  ]\d{3})+|\d+)(?:[.,]\d+)?$|^[+-]?[.,]\d+$/;
    const toNum = (t) => Number(t.replace(SPACES, '').replace(',', '.'));
    const pct = /^(.*\d)\s*%$/.exec(s);
    if (pct && NUM.test(pct[1].trim())) {
      const n = toNum(pct[1]);
      return { value: Number((n / 100).toPrecision(15)), ...(fmt.includes('%') ? {} : { numFmt: /[.,]/.test(pct[1]) ? '0.00%' : '0%' }) };
    }
    const eur = /^(.*\d)\s*€$/.exec(s);
    if (eur && NUM.test(eur[1].trim())) return { value: toNum(eur[1]), ...(fmt ? {} : { numFmt: '#,##0.00\\ "€"' }) };
    if (NUM.test(s)) {
      if (/^[+-]?0\d/.test(s) && !/[.,]/.test(s)) return { value: s }; // 0612…, 01000 : un numéro ou un code postal, pas un nombre
      return { value: toNum(s) };
    }
    const now = opts.now || new Date();
    let d = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(s) || /^(\d{1,2})[.-](\d{1,2})[.-](\d{4})$/.exec(s); // « 3-5 » reste un texte
    let y, mo, da;
    if (d) { da = Number(d[1]); mo = Number(d[2]); y = d[3] == null ? now.getFullYear() : d[3].length === 2 ? (Number(d[3]) < 50 ? 2000 : 1900) + Number(d[3]) : Number(d[3]); } else {
      d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
      if (d) { y = Number(d[1]); mo = Number(d[2]); da = Number(d[3]); }
    }
    if (d && y >= 1900) {
      const t = new Date(Date.UTC(y, mo - 1, da));
      if (t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === da) return { value: { date: `${y}-${pad(mo)}-${pad(da)}` } };
    }
    return { value: raw };
  }

  const api = {
    colName, colNum, refName, parseRef, parseRange, isoToSerial, serialToIso, toEnglish, toFrench, shiftFormula,
    calc, display, formatNumber, formatDate, general, editText, rawValue, parseInput,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CortexSheet = api;
})(typeof self !== 'undefined' ? self : this);
