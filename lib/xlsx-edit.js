// Excel edit engine for the assistant: the outline of an .xlsx (sheets, used range, merges, tables,
// charts, and the non-empty cells with value, formula and visible formatting) and a list of
// operations applied to it. Buffer in, Buffer out: only the parts that change are rewritten
// (lib/ooxml.js copies the others byte for byte), and inside a sheet only the rows touched.
//
// Sheets are found by name: <sheet name r:id> of workbook.xml, then its relationship, never by the
// number of the file. Addresses are A1 style ("B3", "B3:D5"). Operations apply in order (a sheet
// renamed by one is found by its new name in the next, or by its old one); any failure throws
// "opération N (op) : …" and nothing is produced.
//
// Writing rules:
// - text is written inline (t="inlineStr"), so xl/sharedStrings.xml is never rewritten;
// - new cells and rows are inserted in column and row order; touched rows lose their `spans`
//   (an optional hint Excel recomputes); <dimension> follows the cells;
// - a date is an Excel serial number (1900 calendar, or 1904 when workbook.xml says so); a cell
//   without a date format gets the built-in format 14;
// - formatting adds an xf to cellXfs, copied from the cell's one, with a new font, fill, border or
//   numFmt; an identical one already there is reused; `count` attributes follow;
// - when a formula is written, replaced or emptied, xl/calcChain.xml goes (with its relationship and
//   content type) and workbook.xml gets <calcPr fullCalcOnLoad="1">; a written formula has no <v>.
//   A plain value written in a workbook that has formulas also sets fullCalcOnLoad: Excel trusts
//   cached results on opening, so the formulas that depend on the cell would show stale figures;
// - rename_sheet rewrites the references to the old name in every formula of the workbook (cells,
//   conditional formats, validations, hyperlinks, defined names, charts, table formulas), the pivot
//   cache sources and docProps/app.xml.
// Refused, with what to do instead: writing a cell that carries a shared formula for others, part of
// an array formula (unless the whole formula range is written), a merged cell other than its top
// left one, a table header; an unknown sheet; a bad address; values of the wrong size; more than
// 10 000 cells in one call.
'use strict';
const path = require('path');
const { readZip, patchZip, escXml } = require('./ooxml');
const { parseXml, raw, openTag, child, attrOf, decodeText, escText, splice, rankOf, setChildren } = require('./xml-tree');

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const STRICT_NS = 'http://purl.oclc.org/ooxml/spreadsheetml/main';
const MAX_COL = 16384;
const MAX_ROW = 1048576;
const OUTLINE_CELLS = 500;
// what the page's own grid shows of one sheet (lib/office.js grid): the non-empty cells, at most
const GRID_CELLS = 20000;
const EDIT_CELLS = 10000;

// a reason without the "opération N" prefix, added by xlsxEdit
class Bad extends Error {}

// characters XML 1.0 cannot hold are dropped; line ends become \n
const cleanText = (s) => s.replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

// ---------- addresses ----------
const colName = (n) => {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const colNum = (s) => {
  let n = 0;
  for (const ch of s.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
};
const cellName = (r, c) => colName(c) + r;
function parseCell(s) {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(s);
  if (!m) return null;
  const c = colNum(m[1]), r = Number(m[2]);
  return c <= MAX_COL && r <= MAX_ROW ? { r, c } : null;
}
function parseRange(s) {
  if (typeof s !== 'string') return null;
  const parts = s.trim().split(':');
  if (parts.length > 2) return null;
  const a = parseCell(parts[0]), b = parts.length > 1 ? parseCell(parts[1]) : a;
  if (!a || !b) return null;
  return { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
}
const rangeName = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? cellName(g.r1, g.c1) : `${cellName(g.r1, g.c1)}:${cellName(g.r2, g.c2)}`);
const inRange = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
const covers = (g, h) => h.r1 >= g.r1 && h.r2 <= g.r2 && h.c1 >= g.c1 && h.c2 <= g.c2;
const sizeOf = (g) => (g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1);
const keyOf = (r, c) => r * 20000 + c; // MAX_COL < 20000
const keyCell = (k) => ({ r: Math.floor(k / 20000), c: k % 20000 });
// bounding box grown by a cell
const grow = (box, r, c) => (box ? { r1: Math.min(box.r1, r), c1: Math.min(box.c1, c), r2: Math.max(box.r2, r), c2: Math.max(box.c2, c) } : { r1: r, c1: c, r2: r, c2: c });

// ---------- small XML helpers ----------
// sets (or, with null, removes) an attribute of an opening tag "<x …>" or "<x …/>", in place when present
function setAttr(tag, name, value) {
  const re = new RegExp(`\\s${name.replace(/:/g, '\\:')}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
  if (re.test(tag)) return tag.replace(re, () => (value == null ? '' : ` ${name}="${escXml(value)}"`));
  if (value == null) return tag;
  const end = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
  return `${tag.slice(0, end)} ${name}="${escXml(value)}"${tag.slice(end)}`;
}
// the opening tag of a serialized element only (no '>' in the attributes of the elements it serves)
const headTag = (x) => x.slice(0, x.indexOf('>') + 1);
const numAttr = (tag, name) => Number(attrOf(tag, name)) || 0;
// where a new child goes so that the known children keep the schema order
function insertAt(parent, name, order) {
  const rank = order.indexOf(name);
  let at = parent.openEnd;
  for (const k of parent.children) {
    const i = order.indexOf(k.name);
    if (i >= 0 && i < rank) at = k.end;
  }
  return at;
}
// replaces the text of the elements named by `names` (a regex source) when fn changes it
function rewriteText(xml, names, fn) {
  const re = new RegExp(`<(${names})(\\s[^>]*?)?(?<!/)>([^<]*)</\\1>`, 'g');
  return xml.replace(re, (all, tag, attrs, text) => {
    const t = decodeText(text);
    const n = fn(t);
    return n === t ? all : `<${tag}${attrs || ''}>${escText(n)}</${tag}>`;
  });
}

// ---------- formulas ----------
const WORD = /[A-Za-z0-9_.$\\\u0080-￿]+(?::[A-Za-z0-9_.$\\\u0080-￿]+)?/y;
// walks a formula: string literals and [...] blocks (structured references, external books) stay
// as they are; sheet(name) may rewrite a sheet prefix ("Name!" or "'Na''me'!", without the "!"),
// word(w, next) any other word (cell references, names, functions)
function walkFormula(f, { sheet, word }) {
  let out = '';
  let i = 0;
  const n = f.length;
  while (i < n) {
    const ch = f[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < n && !(f[j] === '"' && f[j + 1] !== '"')) j += f[j] === '"' ? 2 : 1;
      out += f.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '[') {
      let j = i, depth = 0;
      for (; j < n; j++) {
        if (f[j] === "'") j++;
        else if (f[j] === '[') depth++;
        else if (f[j] === ']' && --depth === 0) break;
      }
      out += f.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "'") {
      let j = i + 1, name = '';
      while (j < n && !(f[j] === "'" && f[j + 1] !== "'")) {
        if (f[j] === "'") j++;
        name += f[j++];
      }
      const r = f[j + 1] === '!' && sheet && f[i - 1] !== ']' ? sheet(name) : null;
      out += r != null ? r : f.slice(i, j + 1);
      i = j + 1;
    } else {
      WORD.lastIndex = i;
      const m = WORD.exec(f);
      if (!m) { out += ch; i++; continue; }
      const w = m[0], next = f[i + w.length], prev = f[i - 1];
      let r = null;
      if (prev !== ']') r = next === '!' ? (sheet ? sheet(w) : null) : (word ? word(w, next) : null);
      out += r != null ? r : w;
      i += w.length;
    }
  }
  return out;
}
const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name)
  && !/^(?:R\d*C?\d*|C\d*|TRUE|FALSE)$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
// "Old!" -> "New!" (3D ranges "A:Old" too); not an external book "[1]Old"
const sheetRenamer = (from, to) => (name) => {
  if (name.startsWith('[')) return null;
  let hit = false;
  const parts = name.split(':').map((p) => (p.toUpperCase() === from.toUpperCase() ? ((hit = true), to) : p));
  return hit ? quoteSheet(parts.join(':')) : null;
};
// a shared formula as seen from a cell dr rows and dc columns away: relative references move
const CELL_REF = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;
function shiftWord(w, next, dr, dc) {
  if (next === '(') return null;
  const parts = w.split(':');
  if (parts.length > 2) return null;
  const move = (fixed, v, d, max) => (fixed ? v : v + d) >= 1 && (fixed ? v : v + d) <= max ? (fixed ? v : v + d) : null;
  const cells = parts.map((p) => CELL_REF.exec(p));
  let out = null;
  if (cells.every(Boolean)) {
    out = cells.map((m) => {
      const c = move(m[1], colNum(m[2]), dc, MAX_COL), r = move(m[3], Number(m[4]), dr, MAX_ROW);
      return c && r ? `${m[1]}${colName(c)}${m[3]}${r}` : null;
    });
  } else if (parts.length === 2 && parts.every((p) => /^\$?[A-Za-z]{1,3}$/.test(p))) {
    out = parts.map((p) => { const c = move(p[0] === '$', colNum(p.replace('$', '')), dc, MAX_COL); return c && (p[0] === '$' ? '$' : '') + colName(c); });
  } else if (parts.length === 2 && parts.every((p) => /^\$?\d+$/.test(p))) {
    out = parts.map((p) => { const r = move(p[0] === '$', Number(p.replace('$', '')), dr, MAX_ROW); return r && (p[0] === '$' ? '$' : '') + r; });
  }
  if (!out) return null;
  return out.every(Boolean) ? out.join(':') : '#REF!';
}
const shiftFormula = (f, dr, dc) => walkFormula(f, { word: (w, next) => shiftWord(w, next, dr, dc) });

// A formula Excel cannot read makes it "repair" the file and drop it: a formula written by the
// assistant is checked first. Excel stores formulas in English with commas, and the functions
// newer than Excel 2007 with the _xlfn. prefix (shown without it in the outline). The list follows the
// "future functions" Excel writes with that prefix (Microsoft's list, as XlsxWriter documents it); the
// dynamic-array ones are below, refused. MODE.MULT and MUNIT return an array the old way (like FREQUENCY
// or TRANSPOSE in 2007): no dynamic-array metadata needed, so they are prefixed like the others.
const XLFN = new Set([
  // logic, lookup, text, information
  'IFNA', 'XOR', 'IFS', 'SWITCH', 'XLOOKUP', 'XMATCH', 'CONCAT', 'TEXTJOIN', 'TEXTBEFORE', 'TEXTAFTER', 'VALUETOTEXT',
  'ARRAYTOTEXT', 'NUMBERVALUE', 'UNICHAR', 'UNICODE', 'FORMULATEXT', 'ISFORMULA', 'SHEET', 'SHEETS',
  'ENCODEURL', 'FILTERXML', 'WEBSERVICE',
  // dates
  'DAYS', 'ISOWEEKNUM', 'NETWORKDAYS.INTL', 'WORKDAY.INTL',
  // maths
  'AGGREGATE', 'CEILING.MATH', 'CEILING.PRECISE', 'FLOOR.MATH', 'FLOOR.PRECISE', 'ACOT', 'ACOTH', 'COT', 'COTH', 'CSC', 'CSCH',
  'SEC', 'SECH', 'ARABIC', 'BASE', 'DECIMAL', 'COMBINA', 'PERMUTATIONA', 'MUNIT',
  'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT',
  // statistics
  'MAXIFS', 'MINIFS', 'STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P', 'RANK.EQ', 'RANK.AVG', 'PERCENTILE.INC', 'PERCENTILE.EXC',
  'QUARTILE.INC', 'QUARTILE.EXC', 'PERCENTRANK.INC', 'PERCENTRANK.EXC', 'MODE.SNGL', 'MODE.MULT', 'SKEW.P',
  'NORM.DIST', 'NORM.S.DIST', 'NORM.INV', 'NORM.S.INV', 'LOGNORM.DIST', 'LOGNORM.INV',
  'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST',
  'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST',
  'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'Z.TEST',
  'BETA.DIST', 'BETA.INV', 'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'EXPON.DIST', 'GAMMA', 'GAMMA.DIST', 'GAMMA.INV',
  'GAMMALN.PRECISE', 'GAUSS', 'PHI', 'HYPGEOM.DIST', 'NEGBINOM.DIST', 'POISSON.DIST', 'WEIBULL.DIST',
  'CONFIDENCE.NORM', 'CONFIDENCE.T', 'COVARIANCE.P', 'COVARIANCE.S',
  'FORECAST.LINEAR', 'FORECAST.ETS', 'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT',
  // finance, engineering
  'PDURATION', 'RRI', 'ERF.PRECISE', 'ERFC.PRECISE',
  'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH', 'IMSEC', 'IMSECH', 'IMSINH', 'IMTAN',
]);
// dynamic arrays (and LET / LAMBDA) need metadata Cortex does not write
const DYNAMIC = new Set(['FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'SEQUENCE', 'RANDARRAY', 'LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN',
  'MAKEARRAY', 'BYROW', 'BYCOL', 'VSTACK', 'HSTACK', 'TAKE', 'DROP', 'CHOOSECOLS', 'CHOOSEROWS', 'TOCOL', 'TOROW',
  'WRAPROWS', 'WRAPCOLS', 'EXPAND', 'TEXTSPLIT']);
// the French names the assistant is most likely to use
const FRENCH = new Set(['SOMME', 'MOYENNE', 'SI', 'SIERREUR', 'SOMME.SI', 'SOMME.SI.ENS', 'NB', 'NB.SI', 'NB.SI.ENS', 'NBVAL',
  'RECHERCHEV', 'RECHERCHEH', 'RECHERCHEX', 'ARRONDI', 'AUJOURDHUI', 'MAINTENANT', 'CONCATENER', 'GAUCHE', 'DROITE',
  'STXT', 'ET', 'OU', 'NON', 'ANNEE', 'MOIS', 'JOUR', 'ENT', 'EQUIV']);
const XL_PREFIX = /^(?:_xl(?:fn|ws)\.)+/i;
function checkFormula(f, at) {
  const bad = (why) => new Bad(`formule de ${at} : ${why}`);
  let depth = 0, braces = 0;
  for (let i = 0; i < f.length; i++) {
    const ch = f[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < f.length && !(f[j] === ch && f[j + 1] !== ch)) j += f[j] === ch ? 2 : 1;
      if (j >= f.length) throw bad(ch === '"' ? 'texte entre guillemets "…" non fermé' : "nom de feuille entre apostrophes '…' non fermé");
      i = j;
    } else if (ch === '[') {
      let j = i, d = 0;
      for (; j < f.length; j++) {
        if (f[j] === "'") j++;
        else if (f[j] === '[') d++;
        else if (f[j] === ']' && --d === 0) break;
      }
      if (j >= f.length) throw bad('crochet [ non fermé');
      i = j;
    } else if (ch === ']') throw bad('crochet ] en trop');
    else if (ch === '{') { if (braces++) throw bad('accolades imbriquées'); }
    else if (ch === '}') { if (--braces < 0) throw bad('accolade } en trop'); }
    else if (ch === '(') depth++;
    else if (ch === ')') { if (--depth < 0) throw bad('parenthèse ) en trop'); }
    else if (ch === ';' && !braces) throw bad('« ; » n\'est pas un séparateur d\'Excel : écris la formule en anglais, avec des virgules, par ex. SUM(B2,B3)');
  }
  if (depth) throw bad(`${plural(depth, 'parenthèse')} ( non ${depth > 1 ? 'fermées' : 'fermée'}`);
  if (braces) throw bad('accolade { non fermée');
  return walkFormula(f, {
    word: (w, next) => {
      if (next !== '(') return null;
      const name = w.toUpperCase().replace(XL_PREFIX, '');
      if (DYNAMIC.has(name)) throw bad(`fonction matricielle dynamique ${name} non gérée : écris le résultat, ou une formule classique`);
      if (FRENCH.has(name)) throw bad(`« ${w} » est un nom de fonction en français : écris la formule en anglais (SUM, IF, VLOOKUP…), avec des virgules`);
      return XLFN.has(name) ? '_xlfn.' + name : null;
    },
  });
}
// the formula as the user reads it: without the _xlfn. / _xlws. prefixes of the functions
const plainFormula = (f) => walkFormula(f, { word: (w, next) => (next === '(' && XL_PREFIX.test(w) ? w.replace(XL_PREFIX, '') : null) });

// ---------- dates ----------
const DAY = 86400000;
function dateSerial(s, date1904) {
  const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  if (!m || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) throw new Bad(`date « ${s} » invalide : attendu AAAA-MM-JJ, par ex. 2027-01-15`);
  let n;
  if (date1904) n = (t - Date.UTC(1904, 0, 1)) / DAY;
  else {
    n = (t - Date.UTC(1899, 11, 30)) / DAY;
    if (n < 61) n -= 1; // Excel counts a 29 February 1900 that never was
  }
  if (n < (date1904 ? 0 : 1)) throw new Bad(`date « ${s} » avant le début du calendrier du classeur (${date1904 ? '1904' : '1900'})`);
  return n;
}
function serialDate(n, date1904) {
  if (!date1904 && n >= 60 && n < 61) return '1900-02-29';
  const base = date1904 ? Date.UTC(1904, 0, 1) : n < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const d = new Date(base + Math.round((n * DAY) / 1000) * 1000);
  if (Number.isNaN(d.getTime())) return n;
  const iso = d.toISOString();
  if (n < 1 && !date1904) return iso.slice(11, 19);
  return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

// ---------- the workbook: parts, relationships, sheets ----------
function loadText(zip, name) {
  const buf = zip.readRaw(name);
  if (!buf) return null;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error(name + ' : encodage UTF-16 non géré');
  const xml = buf.toString('utf8');
  const enc = xml.match(/^﻿?<\?xml[^>]*?encoding\s*=\s*["']([^"']+)/);
  if (enc && !/^utf-?8$/i.test(enc[1])) throw new Error(`${name} : encodage ${enc[1]} non géré`);
  return xml;
}
function checkRoot(name, xml, top, want) {
  const ns = top ? attrOf(openTag(xml, top), 'xmlns') : null;
  if (ns === STRICT_NS) throw new Error('classeur au format « Excel strict » non géré : il faut l\'enregistrer en « Classeur Excel (.xlsx) »');
  if (top && top.name === want && ns === MAIN_NS) return;
  if (want === 'workbook' && !(top && /:workbook$/.test(top.name))) throw new Error('pas un classeur Excel');
  throw new Error(`${name} : format Excel non géré (espace de noms inattendu)`);
}
const relsPath = (part) => path.posix.join(path.posix.dirname(part), '_rels', path.posix.basename(part) + '.rels');
const resolveTarget = (from, target) => (target.startsWith('/') ? target.slice(1)
  : path.posix.normalize(path.posix.join(path.posix.dirname(from), target)));

// parts are read once and kept as text; put/remove record the new state, changes() what differs
function openBook(buf) {
  const zip = readZip(buf);
  const orig = new Map(), cur = new Map();
  const get = (name) => {
    if (!cur.has(name)) {
      const t = loadText(zip, name);
      orig.set(name, t);
      cur.set(name, t);
    }
    return cur.get(name);
  };
  const book = {
    names: zip.names,
    get,
    put(name, text) { get(name); cur.set(name, text); },
    remove(name) { get(name); cur.set(name, null); },
    changes() {
      const out = new Map();
      for (const [name, text] of cur) if (text !== orig.get(name)) out.set(name, text);
      return out;
    },
    // relationships of a part ('' for the package): { id, type (last segment), target, external }
    rels(part) {
      const xml = get(relsPath(part));
      if (!xml) return [];
      return [...xml.matchAll(/<Relationship\b[^>]*>/g)].map((m) => {
        const external = attrOf(m[0], 'TargetMode') === 'External';
        const target = attrOf(m[0], 'Target') || '';
        return { id: attrOf(m[0], 'Id'), type: (attrOf(m[0], 'Type') || '').split('/').pop(), target: external ? target : resolveTarget(part, target), external };
      });
    },
  };
  const doc = book.rels('').find((r) => r.type === 'officeDocument' && !r.external);
  book.wbName = doc ? doc.target : 'xl/workbook.xml';
  const wb = get(book.wbName);
  if (wb == null) throw new Error('pas un classeur Excel');
  const top = parseXml(wb, 'Excel').children[0];
  checkRoot(book.wbName, wb, top, 'workbook');
  const wbRels = book.rels(book.wbName);
  const byId = new Map(wbRels.map((r) => [r.id, r]));
  const sheets = child(top, 'sheets');
  book.sheets = (sheets ? sheets.children.filter((k) => k.name === 'sheet') : []).map((k) => {
    const tag = openTag(wb, k);
    const id = tag.match(/\s[\w.-]+:id\s*=\s*"([^"]*)"/);
    const rel = id && byId.get(id[1]);
    const state = attrOf(tag, 'state');
    const name = attrOf(tag, 'name') || '';
    return { name, origName: name, file: rel && !rel.external ? rel.target : null, kind: rel ? rel.type : null, hidden: state === 'hidden' || state === 'veryHidden' };
  });
  if (!book.sheets.length) throw new Error('pas de feuille dans le classeur');
  const pr = child(top, 'workbookPr');
  book.date1904 = !!pr && /^(1|true)$/i.test(attrOf(openTag(wb, pr), 'date1904') || '');
  book.partOf = (type) => {
    const r = wbRels.find((x) => x.type === type && !x.external);
    return r ? r.target : null;
  };
  return book;
}
function findSheet(book, name) {
  if (typeof name !== 'string' || !name) throw new Bad('« sheet » doit être le nom d\'une feuille');
  const up = name.toUpperCase();
  const sh = book.sheets.find((s) => s.name === name) || book.sheets.find((s) => s.name.toUpperCase() === up)
    || book.sheets.find((s) => s.origName === name);
  if (!sh) throw new Bad(`feuille « ${name} » introuvable ; feuilles du classeur : ${book.sheets.map((s) => s.name).join(', ')}`);
  return sh;
}
function countCharts(book, file) {
  let n = 0;
  for (const d of book.rels(file)) {
    if (d.type === 'drawing' && !d.external) n += book.rels(d.target).filter((r) => r.type === 'chart' || r.type === 'chartEx').length;
  }
  return n;
}
// text of a <si> or <is>: its <t> and those of its runs, not the phonetic ones (rPh)
function richText(xml, node) {
  let s = '';
  for (const k of node.children) {
    const t = k.name === 't' ? k : k.name === 'r' ? child(k, 't') : null;
    if (t && !t.self) s += decodeText(xml.slice(t.openEnd, t.closeStart));
  }
  return s;
}
function sharedStrings(book) {
  const file = book.partOf('sharedStrings');
  const xml = file && book.get(file);
  if (!xml) return [];
  const sst = parseXml(xml, 'Excel').children[0];
  return sst ? sst.children.filter((k) => k.name === 'si').map((si) => richText(xml, si)) : [];
}

// ---------- styles ----------
const FONT_RANK = rankOf(['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'], []);
const XF_RANK = rankOf(['alignment', 'protection', 'extLst'], []);
const BUILTIN_FMT = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm',
  21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
};
const BUILTIN_ID = new Map([['General', 0], ...Object.entries(BUILTIN_FMT).map(([id, code]) => [code, Number(id)])]);
// built-in date formats, those of East Asian locales included
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateCode = (code) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(?![hms]+\])[^\]]*\]/gi, ''));
const FILL = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
const side = (name, thin) => (thin ? `<${name} style="thin"><color indexed="64"/></${name}>` : `<${name}/>`);
const BORDER = {
  thin: `<border>${['left', 'right', 'top', 'bottom'].map((n) => side(n, true)).join('')}<diagonal/></border>`,
  none: '<border><left/><right/><top/><bottom/><diagonal/></border>',
};

function loadStyles(book) {
  const file = book.partOf('styles');
  const xml = file && book.get(file);
  if (!xml) return null;
  const ss = parseXml(xml, 'Excel').children[0];
  checkRoot(file, xml, ss, 'styleSheet');
  const list = (name, item) => {
    const node = child(ss, name);
    return { name, node, items: node ? node.children.filter((k) => k.name === item).map((k) => raw(xml, k)) : [], added: [] };
  };
  const st = {
    file, xml, ss, cache: new Map(),
    numFmts: list('numFmts', 'numFmt'), fonts: list('fonts', 'font'), fills: list('fills', 'fill'),
    borders: list('borders', 'border'), cellXfs: list('cellXfs', 'xf'),
  };
  st.codes = new Map(st.numFmts.items.map((x) => [numAttr(x, 'numFmtId'), attrOf(x, 'formatCode') || '']));
  return st;
}
const itemAt = (list, i) => (i < list.items.length ? list.items[i] : list.added[i - list.items.length]);
// index of an identical item, or of the one appended
function addItem(list, xml) {
  let i = list.items.indexOf(xml);
  if (i >= 0) return i;
  i = list.added.indexOf(xml);
  if (i < 0) i = list.added.push(xml) - 1;
  return list.items.length + i;
}
const xfAt = (st, s) => itemAt(st.cellXfs, s) || itemAt(st.cellXfs, 0) || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
const fmtOf = (st, s) => numAttr(headTag(xfAt(st, s)), 'numFmtId');
const isDateFmt = (st, id) => DATE_IDS.has(id) || (st.codes.has(id) && isDateCode(st.codes.get(id)));
function fontProps(font) {
  const on = (name) => {
    const m = new RegExp(`<${name}\\b[^>]*>`).exec(font);
    const v = m && attrOf(m[0], 'val');
    return !!m && (v == null || /^(1|true)$/i.test(v));
  };
  const color = /<color\b[^>]*\brgb="([0-9A-Fa-f]{8})"/.exec(font);
  return { bold: on('b'), italic: on('i'), color: color ? color[1].slice(2).toUpperCase() : null };
}
// visible formatting of a cell style for the outline, and whether it shows a date
function styleView(st, s) {
  if (st.cache.has(s)) return st.cache.get(s);
  const xf = headTag(xfAt(st, s));
  const view = {};
  const font = fontProps(itemAt(st.fonts, numAttr(xf, 'fontId')) || '');
  if (font.bold) view.bold = true;
  if (font.italic) view.italic = true;
  if (font.color && font.color !== fontProps(itemAt(st.fonts, 0) || '').color) view.color = font.color;
  const fill = /<patternFill\b[^>]*patternType="solid"[^>]*>\s*<fgColor\b[^>]*\brgb="([0-9A-Fa-f]{8})"/.exec(itemAt(st.fills, numAttr(xf, 'fillId')) || '');
  if (fill) view.fill = fill[1].slice(2).toUpperCase();
  const id = numAttr(xf, 'numFmtId');
  if (id) view.numFmt = st.codes.get(id) || BUILTIN_FMT[id] || `format intégré ${id}`;
  const out = { view, date: isDateFmt(st, id) };
  st.cache.set(s, out);
  return out;
}
function numFmtId(st, code) {
  if (BUILTIN_ID.has(code)) return BUILTIN_ID.get(code);
  for (const [id, c] of st.codes) if (c === code) return id;
  const id = Math.max(163, ...st.codes.keys()) + 1; // custom formats start at 164
  st.codes.set(id, code);
  st.numFmts.added.push(`<numFmt numFmtId="${id}" formatCode="${escXml(code)}"/>`);
  return id;
}
// the index of an xf copied from style s with the formatting f: { font: setChildren entries,
// fill: 'RRGGBB'|null, border: 'thin'|'none', numFmtId, align }
function deriveXf(st, s, f) {
  const old = xfAt(st, s);
  const el = parseXml(old, 'Excel').children[0];
  let tag = openTag(old, el);
  if (f.font) {
    const base = itemAt(st.fonts, numAttr(tag, 'fontId')) || itemAt(st.fonts, 0) || '<font/>';
    tag = setAttr(setAttr(tag, 'fontId', addItem(st.fonts, setChildren(base, f.font, FONT_RANK, 'Excel'))), 'applyFont', '1');
  }
  if (f.fill !== undefined) tag = setAttr(setAttr(tag, 'fillId', f.fill === null ? 0 : addItem(st.fills, FILL(f.fill))), 'applyFill', '1');
  if (f.border) tag = setAttr(setAttr(tag, 'borderId', addItem(st.borders, BORDER[f.border])), 'applyBorder', '1');
  if (f.numFmtId != null) tag = setAttr(setAttr(tag, 'numFmtId', f.numFmtId), 'applyNumberFormat', '1');
  const kids = el.children.map((k) => raw(old, k)).join('');
  let xf;
  if (f.align) {
    const align = (a) => (a ? setAttr(a.endsWith('/>') ? a : headTag(a).slice(0, -1) + '/>', 'horizontal', f.align) : `<alignment horizontal="${f.align}"/>`);
    xf = setChildren(setAttr(tag, 'applyAlignment', '1') + kids + '</xf>', [['alignment', align]], XF_RANK, 'Excel');
  } else xf = kids ? tag + kids + '</xf>' : tag.slice(0, -1) + '/>';
  return addItem(st.cellXfs, xf);
}
function saveStyles(book, st) {
  const lists = [st.fonts, st.fills, st.borders, st.cellXfs, st.numFmts].filter((l) => l.added.length);
  if (!lists.length) return;
  const edits = [];
  for (const l of lists) {
    const count = String(l.items.length + l.added.length);
    const body = l.added.join('');
    // numFmts, the first child, is the only list that may be missing; it goes last so that
    // splice sees it after an edit of the list it is inserted before
    if (!l.node) { edits.push([st.ss.openEnd, st.ss.openEnd, `<${l.name} count="${count}">${body}</${l.name}>`]); continue; }
    const tag = setAttr(openTag(st.xml, l.node), 'count', count);
    if (l.node.self) edits.push([l.node.start, l.node.end, `${tag}${body}</${l.name}>`]);
    else edits.push([l.node.start, l.node.openEnd, tag], [l.node.closeStart, l.node.closeStart, body]);
  }
  const xml = splice(st.xml, edits);
  parseXml(xml, 'Excel');
  book.put(st.file, xml);
}

// ---------- a sheet ----------
// head (up to <sheetData>), rows by number, tail (from </sheetData>). An untouched row keeps its
// bytes; a touched one holds its cells as XML strings, in column order.
function loadSheet(book, sh) {
  const xml = book.get(sh.file);
  if (xml == null) throw new Error(`${sh.file} : partie absente du classeur`);
  const ws = parseXml(xml, 'Excel').children[0];
  checkRoot(sh.file, xml, ws, 'worksheet');
  const sd = child(ws, 'sheetData');
  if (!sd) throw new Error(`${sh.file} : feuille sans données (sheetData)`);
  const m = { sh, xml, rows: new Map(), touched: false, colsChanged: false };
  if (sd.self) {
    m.head = xml.slice(0, sd.start) + '<sheetData>';
    m.tail = '</sheetData>' + xml.slice(sd.end);
  } else {
    m.head = xml.slice(0, sd.openEnd);
    m.tail = xml.slice(sd.closeStart);
  }
  let prevRow = 0;
  for (const rn of sd.children) {
    if (rn.name !== 'row') continue;
    const open = openTag(xml, rn);
    const r = Number(attrOf(open, 'r')) || prevRow + 1;
    prevRow = r;
    const cells = [];
    let prevCol = 0;
    for (const cn of rn.children) {
      if (cn.name !== 'c') continue;
      const pos = parseCell(attrOf(openTag(xml, cn), 'r') || '');
      const c = pos ? pos.c : prevCol + 1;
      prevCol = c;
      cells.push({ c, node: cn });
    }
    m.rows.set(r, { r, open, raw: raw(xml, rn), hasR: attrOf(open, 'r') != null, cells, touched: false });
  }
  const merges = child(ws, 'mergeCells');
  m.merges = (merges ? merges.children : []).filter((k) => k.name === 'mergeCell')
    .map((k) => parseRange(attrOf(openTag(xml, k), 'ref') || '')).filter(Boolean);
  m.cols = ws.children.filter((k) => k.name === 'cols').flatMap((cs) => cs.children.filter((k) => k.name === 'col').map((k) => {
    const x = openTag(xml, k).slice(0, -1) + '/>';
    return { min: numAttr(x, 'min'), max: numAttr(x, 'max'), xml: x };
  }));
  m.tables = book.rels(sh.file).filter((r) => r.type === 'table' && !r.external).map((r) => {
    const t = book.get(r.target);
    const top = t && parseXml(t, 'Excel').children[0];
    const tag = top ? openTag(t, top) : '';
    const ref = parseRange(attrOf(tag, 'ref') || '');
    return ref && { name: attrOf(tag, 'displayName') || attrOf(tag, 'name') || '', ref, header: attrOf(tag, 'headerRowCount') !== '0' };
  }).filter(Boolean);
  // shared formulas (si -> master and cells) and array formulas
  m.formulas = { shared: new Map(), cellSi: new Map(), arrays: [] };
  for (const row of m.rows.values()) {
    for (const cell of row.cells) {
      const f = child(cell.node, 'f');
      if (!f) continue;
      const tag = openTag(xml, f);
      const k = keyOf(row.r, cell.c);
      const ref = parseRange(attrOf(tag, 'ref') || '');
      const t = attrOf(tag, 't');
      if (t === 'shared' && attrOf(tag, 'si') != null) {
        const si = attrOf(tag, 'si');
        let g = m.formulas.shared.get(si);
        if (!g) m.formulas.shared.set(si, (g = { master: null, ref: null, text: null, r: 0, c: 0, cells: new Set() }));
        g.cells.add(k);
        m.formulas.cellSi.set(k, si);
        if (ref) Object.assign(g, { master: k, ref, r: row.r, c: cell.c, text: f.self ? '' : decodeText(xml.slice(f.openEnd, f.closeStart)) });
      } else if ((t === 'array' || t === 'dataTable') && ref) m.formulas.arrays.push({ ref });
    }
  }
  return m;
}
// a cell XML string: its normalized opening tag, what is inside, whether it has a formula
function splitCell(xml) {
  const el = parseXml(xml, 'Excel').children[0];
  return { tag: openTag(xml, el), inner: el.self ? '' : xml.slice(el.openEnd, el.closeStart), hasF: !!child(el, 'f') };
}
const joinCell = (tag, inner) => (inner ? `${tag}${inner}</c>` : tag.slice(0, -1) + '/>');
const cellXmlOf = (m, cell) => (cell.xml != null ? cell.xml : raw(m.xml, cell.node));
// the row, created or turned into editable cells (with their r) and without spans
function editRow(m, r) {
  let row = m.rows.get(r);
  if (!row) {
    row = { r, open: `<row r="${r}">`, hasR: true, cells: [], touched: true };
    m.rows.set(r, row);
  } else if (!row.touched) {
    row.touched = true;
    row.open = setAttr(setAttr(row.open, 'spans', null), 'r', String(r));
    row.cells = row.cells.map((cell) => {
      const x = raw(m.xml, cell.node);
      if (attrOf(openTag(m.xml, cell.node), 'r') != null) return { c: cell.c, xml: x };
      const { tag, inner } = splitCell(x);
      return { c: cell.c, xml: joinCell(setAttr(tag, 'r', cellName(r, cell.c)), inner) };
    });
  }
  m.touched = true;
  return row;
}
// fn(old XML or null) -> new XML or null (no cell); true when the cell changed
function putCell(m, r, c, fn) {
  const row = m.rows.get(r);
  const cur = row && row.cells.find((x) => x.c === c);
  const old = cur ? cellXmlOf(m, cur) : null;
  const xml = fn(old);
  if (xml === old) return false;
  const cells = editRow(m, r).cells;
  const i = cells.findIndex((x) => x.c === c);
  if (xml == null) cells.splice(i, 1);
  else if (i >= 0) cells[i] = { c, xml };
  else {
    const j = cells.findIndex((x) => x.c > c);
    cells.splice(j < 0 ? cells.length : j, 0, { c, xml });
  }
  return true;
}
// style of a new cell: the row's when it has one, else the column's
function baseStyle(m, r, c) {
  const row = m.rows.get(r);
  if (row && /^(1|true)$/.test(attrOf(row.open, 'customFormat') || '') && attrOf(row.open, 's') != null) return numAttr(row.open, 's');
  const col = m.cols.find((x) => c >= x.min && c <= x.max);
  return col && attrOf(col.xml, 'style') != null ? numAttr(col.xml, 'style') : null;
}
function saveSheet(book, m) {
  if (!m.touched && !m.colsChanged) return;
  const rows = [...m.rows.values()].sort((a, b) => a.r - b.r);
  let box = null;
  const body = rows.map((row) => {
    for (const cell of row.cells) box = grow(box, row.r, cell.c);
    if (!row.touched) return row.hasR ? row.raw : row.raw.replace(/^<row\b/, `<row r="${row.r}"`);
    const cells = row.cells.map((x) => x.xml).join('');
    return cells ? row.open + cells + '</row>' : row.open.slice(0, -1) + '/>';
  }).join('');
  let xml = m.head + body + m.tail;
  const ws = parseXml(xml, 'Excel').children[0];
  const edits = [];
  if (m.touched) {
    const ref = box ? rangeName(box) : 'A1';
    const dim = child(ws, 'dimension');
    if (dim) edits.push([dim.start, dim.end, setAttr(openTag(xml, dim).slice(0, -1) + '/>', 'ref', ref)]);
    else {
      const pr = child(ws, 'sheetPr');
      edits.push([pr ? pr.end : ws.openEnd, pr ? pr.end : ws.openEnd, `<dimension ref="${ref}"/>`]);
    }
  }
  if (m.colsChanged) {
    const x = m.cols.length ? `<cols>${m.cols.map((c) => c.xml).join('')}</cols>` : '';
    const nodes = ws.children.filter((k) => k.name === 'cols');
    if (nodes.length) nodes.forEach((k, i) => edits.push([k.start, k.end, i ? '' : x]));
    else {
      const sd = child(ws, 'sheetData'); // <cols> comes right before <sheetData>
      edits.push([sd.start, sd.start, x]);
    }
  }
  xml = splice(xml, edits);
  parseXml(xml, 'Excel'); // never write a part that would not read back
  book.put(m.sh.file, xml);
}

// ---------- outline ----------
function cellInfo(ctx, m, xml, node, r, c) {
  const tag = openTag(xml, node);
  const t = attrOf(tag, 't');
  const text = (k) => (k && !k.self ? decodeText(xml.slice(k.openEnd, k.closeStart)) : null);
  const f = child(node, 'f');
  let formula = null;
  if (f) {
    const ftag = openTag(xml, f);
    if (attrOf(ftag, 't') === 'shared' && !attrOf(ftag, 'ref')) {
      const g = m.formulas.shared.get(attrOf(ftag, 'si'));
      formula = g && g.text ? shiftFormula(g.text, r - g.r, c - g.c) : null;
    } else formula = text(f) || null;
    if (formula) formula = plainFormula(formula);
  }
  const v = text(child(node, 'v'));
  let value = null, type = 'n';
  if (t === 's') { type = 's'; value = v == null ? null : ctx.sst()[Number(v)]; }
  else if (t === 'inlineStr') { type = 's'; const is = child(node, 'is'); value = is ? richText(xml, is) : null; }
  else if (t === 'str') { type = 's'; value = v; }
  else if (t === 'b') { type = 'b'; value = v == null ? null : v === '1' || v === 'true'; }
  else if (t === 'e' || t === 'd') { type = t; value = v; }
  else if (v != null && v.trim()) value = Number(v);
  if ((value == null || value === '') && !formula) return null;
  const st = ctx.style(numAttr(tag, 's'));
  if (type === 'n' && st.date && Number.isFinite(value)) { type = 'd'; value = serialDate(value, ctx.book.date1904); }
  return { ref: cellName(r, c), value: value === undefined ? null : value, ...(formula ? { formula } : {}), type, ...st.view };
}
function describeSheet(ctx, sh, want, opts = {}) {
  const limit = opts.limit || OUTLINE_CELLS;
  const out = { name: sh.name, used: null };
  if (sh.hidden) out.hidden = true;
  out.merged = [];
  out.tables = [];
  out.charts = sh.file ? countCharts(ctx.book, sh.file) : 0;
  if (sh.kind !== 'worksheet' || !sh.file) {
    if (sh.kind === 'chartsheet') out.chartSheet = true;
    if (want) out.cells = [];
    return out;
  }
  const m = loadSheet(ctx.book, sh);
  out.merged = m.merges.map(rangeName);
  out.tables = m.tables.map((t) => ({ name: t.name, ref: rangeName(t.ref) }));
  if (opts.cols) out.cols = m.cols.map((c) => ({ min: c.min, max: c.max, width: Number(attrOf(c.xml, 'width')) || null, ...(/^(1|true)$/i.test(attrOf(c.xml, 'hidden') || '') ? { hidden: true } : {}) }));
  const rows = [];
  let used = null;
  for (const row of [...m.rows.values()].sort((a, b) => a.r - b.r)) {
    const items = [];
    for (const cell of row.cells) {
      const info = cellInfo(ctx, m, m.xml, cell.node, row.r, cell.c);
      if (!info) continue;
      items.push({ c: cell.c, info });
      used = grow(used, row.r, cell.c);
    }
    if (items.length) rows.push({ r: row.r, items });
  }
  out.used = used ? rangeName(used) : null;
  if (!want) return out;
  out.cells = [];
  const box = want === true ? used : want;
  if (!box) return out;
  let next = null;
  for (const { r, items } of rows) {
    if (r < box.r1 || r > box.r2) continue;
    const inBox = items.filter((x) => x.c >= box.c1 && x.c <= box.c2).map((x) => x.info);
    if (!inBox.length) continue;
    if (next != null) break; // there is more after the cut
    if (out.cells.length + inBox.length > limit) {
      if (out.cells.length) { next = r; break; }
      out.cells.push(...inBox.slice(0, limit)); // one row alone beyond the limit: cut inside it
      next = r + 1;
      continue;
    }
    out.cells.push(...inBox);
  }
  // next only when a cell remains from that row on
  if (next != null && next <= box.r2 && rows.some(({ r, items }) => r >= next && r <= box.r2 && items.some((x) => x.c >= box.c1 && x.c <= box.c2))) {
    out.truncated = { next: rangeName({ r1: next, c1: box.c1, r2: box.r2, c2: box.c2 }) };
  }
  return out;
}

// what describing a sheet needs of the workbook: its texts and its styles, read once, when a cell asks
function readCtx(book) {
  let sst = null, styles;
  return {
    book,
    sst: () => sst || (sst = sharedStrings(book)),
    style: (s) => {
      if (styles === undefined) styles = loadStyles(book);
      return styles ? styleView(styles, s) : { view: {}, date: false };
    },
  };
}

/** -> { sheets }: every sheet, with the cells (at most 500 non-empty) of `sheet`, or of the first visible one */
function xlsxOutline(buf, opts) {
  const { sheet, range } = opts || {};
  const book = openBook(buf);
  const target = sheet != null ? findSheet(book, sheet) : book.sheets.find((s) => !s.hidden && s.kind === 'worksheet');
  let box = null;
  if (range != null) {
    box = parseRange(range);
    if (!box) throw new Error(`plage « ${range} » invalide : attendu une adresse comme A1 ou A1:F40`);
  }
  const ctx = readCtx(book);
  return { sheets: book.sheets.map((sh) => describeSheet(ctx, sh, sh === target ? box || true : null)) };
}

/**
 * The grid the page shows and edits: the names of the sheets, and one sheet in full (`sheet`, else the first visible
 * one; a name that is gone falls back to it): its cells (at most 20 000 non-empty), merges, tables, column widths.
 * recalc: values were written without Excel since it last calculated (the cached results of formulas may be old).
 */
function xlsxGrid(buf, opts) {
  const { sheet } = opts || {};
  const book = openBook(buf);
  const first = book.sheets.find((s) => !s.hidden && s.kind === 'worksheet') || book.sheets.find((s) => s.kind === 'worksheet') || book.sheets[0];
  let target = first;
  if (sheet != null && sheet !== '') { try { target = findSheet(book, sheet); } catch { /* renamed or removed meanwhile: the first one */ } }
  const d = describeSheet(readCtx(book), target, true, { limit: GRID_CELLS, cols: true });
  return {
    sheets: book.sheets.map((s) => ({ name: s.name, ...(s.hidden ? { hidden: true } : {}), ...(s.kind !== 'worksheet' ? { chart: true } : {}) })),
    sheet: d.name, used: d.used, merged: d.merged, tables: d.tables, charts: d.charts, cols: d.cols || [], cells: d.cells || [],
    ...(d.chartSheet ? { chartSheet: true } : {}),
    ...(d.truncated ? { truncated: d.truncated } : {}),
    ...(book.date1904 ? { date1904: true } : {}),
    ...(/<calcPr\b[^>]*\bfullCalcOnLoad="(?:1|true)"/.test(book.get(book.wbName)) ? { recalc: true } : {}),
  };
}

// ---------- operations ----------
const rangeOf = (ref) => {
  const g = parseRange(ref);
  if (!g) throw new Bad(`adresse « ${ref} » invalide : attendu une cellule comme B3 ou une plage comme B3:D5`);
  return g;
};
function budget(ctx, g) {
  ctx.cells += sizeOf(g);
  if (ctx.cells > EDIT_CELLS) throw new Bad(`trop de cellules dans un même appel (${ctx.cells}, au plus 10 000) : découpez en plusieurs appels`);
}
function modelOf(ctx, op) {
  const sh = findSheet(ctx.book, op.sheet);
  if (sh.kind !== 'worksheet' || !sh.file) throw new Bad(`« ${sh.name} » est une feuille ${sh.kind === 'chartsheet' ? 'graphique' : 'spéciale'}, sans cellules`);
  if (!ctx.models.has(sh)) ctx.models.set(sh, loadSheet(ctx.book, sh));
  return ctx.models.get(sh);
}
function stylesOf(ctx) {
  if (ctx.styles === undefined) ctx.styles = loadStyles(ctx.book);
  const st = ctx.styles;
  if (!st || !st.fonts.node || !st.fills.node || !st.borders.node || !st.cellXfs.node) {
    throw new Bad('styles du classeur absents ou incomplets (xl/styles.xml) : mise en forme impossible');
  }
  return st;
}
const tEl = (s) => `<t${/^\s|\s$|\n|\s\s/.test(s) ? ' xml:space="preserve"' : ''}>${escText(s)}</t>`;
// a value of set_cells -> { clear } | { content: { t?, inner }, formula?, date? }
function parseValue(v, at, date1904) {
  if (v === null || v === undefined) return { clear: true };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Bad(`valeur invalide en ${at} : ${v}`);
    return { content: { inner: `<v>${Object.is(v, -0) ? 0 : v}</v>` } };
  }
  if (typeof v === 'boolean') return { content: { t: 'b', inner: `<v>${v ? 1 : 0}</v>` } };
  if (typeof v === 'string') {
    const s = cleanText(v);
    if (!s) return { clear: true };
    if (s[0] === '=') {
      const f = s.slice(1).trim();
      if (!f) throw new Bad(`formule vide en ${at}`);
      if (f.length > 8192) throw new Bad(`formule trop longue en ${at} (au plus 8 192 caractères)`);
      return { formula: true, content: { inner: `<f>${escText(checkFormula(f, at))}</f>` } };
    }
    if (s.length > 32767) throw new Bad(`texte trop long en ${at} (au plus 32 767 caractères)`);
    return { content: { t: 'inlineStr', inner: `<is>${tEl(s)}</is>` } };
  }
  if (v && typeof v === 'object' && Object.keys(v).length === 1 && 'date' in v) {
    return { date: true, content: { inner: `<v>${dateSerial(v.date, date1904)}</v>` } };
  }
  throw new Bad(`valeur invalide en ${at} : attendu un nombre, un booléen, un texte, "=formule", { date: "AAAA-MM-JJ" } ou null`);
}
// refusals, checked on every target before anything is written
function checkWritable(m, items, g) {
  for (const { r, c, val } of items) {
    const at = cellName(r, c);
    const t = m.tables.find((x) => x.header && r === x.ref.r1 && inRange(x.ref, r, c));
    if (t) throw new Bad(`${at} est dans la ligne d'en-tête du tableau « ${t.name} » (${rangeName(t.ref)}) : un titre de colonne de tableau se change dans Excel, pas par l'assistant`);
    const mg = !val.clear && m.merges.find((x) => inRange(x, r, c) && !(x.r1 === r && x.c1 === c));
    if (mg) throw new Bad(`${at} fait partie de la fusion ${rangeName(mg)} : écrivez dans ${cellName(mg.r1, mg.c1)}, sa cellule visible`);
    const k = keyOf(r, c);
    const si = m.formulas.cellSi.get(k);
    const grp = si != null ? m.formulas.shared.get(si) : null;
    if (grp && grp.master === k && ![...grp.cells].every((x) => { const p = keyCell(x); return inRange(g, p.r, p.c); })) {
      const span = rangeName(grp.ref);
      throw new Bad(`${at} porte la formule partagée de ${span}, que les autres cellules reprennent : écrivez ou videz toute la plage ${span} dans la même opération, ou laissez ${at}`);
    }
    const arr = m.formulas.arrays.find((x) => inRange(x.ref, r, c));
    if (arr && !covers(g, arr.ref)) {
      throw new Bad(`${at} fait partie de la formule matricielle de ${rangeName(arr.ref)} : écrivez ou videz toute la plage ${rangeName(arr.ref)} dans la même opération`);
    }
  }
}
// the formula bookkeeping after a cell is written
function forget(m, r, c) {
  const k = keyOf(r, c);
  const si = m.formulas.cellSi.get(k);
  if (si != null) {
    const g = m.formulas.shared.get(si);
    m.formulas.cellSi.delete(k);
    g.cells.delete(k);
    if (g.master === k) {
      for (const x of g.cells) m.formulas.cellSi.delete(x);
      m.formulas.shared.delete(si);
    }
  }
  m.formulas.arrays = m.formulas.arrays.filter((a) => !inRange(a.ref, r, c));
}
function writeValue(ctx, m, { r, c, val }) {
  let hadF = false;
  const changed = putCell(m, r, c, (old) => {
    if (!old && val.clear) return null;
    const cur = old ? splitCell(old) : null;
    hadF = !!(cur && cur.hasF);
    let s = cur ? null : baseStyle(m, r, c);
    if (val.date) {
      const st = stylesOf(ctx);
      const from = cur ? numAttr(cur.tag, 's') : s || 0;
      if (!isDateFmt(st, fmtOf(st, from))) s = deriveXf(st, from, { numFmtId: 14 });
    }
    let tag = setAttr(cur ? cur.tag : '<c>', 'r', cellName(r, c));
    for (const a of ['t', 'cm', 'vm']) tag = setAttr(tag, a, null); // the type and value metadata belong to the old value
    if (s != null) tag = setAttr(tag, 's', String(s));
    const content = val.clear ? {} : val.content;
    if (content.t) tag = setAttr(tag, 't', content.t);
    if (!content.inner && setAttr(tag, 'r', null) === '<c>') return null; // nothing left to keep
    return joinCell(tag, content.inner || '');
  });
  if (!changed) return;
  ctx.values = true;
  if (hadF || val.formula) ctx.formulas = true;
  forget(m, r, c);
}

function setCells(ctx, op) {
  const g = rangeOf(op.ref);
  const rows = g.r2 - g.r1 + 1, cols = g.c2 - g.c1 + 1;
  const values = op.values;
  if (!Array.isArray(values) || values.length !== rows || values.some((x) => !Array.isArray(x) || x.length !== cols)) {
    throw new Bad(`« values » doit avoir ${plural(rows, 'ligne')} de ${plural(cols, 'valeur')}, pour la plage ${rangeName(g)}`);
  }
  budget(ctx, g);
  const m = modelOf(ctx, op);
  const items = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const r = g.r1 + i, c = g.c1 + j;
      items.push({ r, c, val: parseValue(values[i][j], cellName(r, c), ctx.book.date1904) });
    }
  }
  checkWritable(m, items, g);
  for (const it of items) writeValue(ctx, m, it);
}
function clearCells(ctx, op) {
  const g = rangeOf(op.ref);
  budget(ctx, g);
  const m = modelOf(ctx, op);
  const items = [];
  for (const row of m.rows.values()) {
    if (row.r < g.r1 || row.r > g.r2) continue;
    for (const cell of row.cells) if (cell.c >= g.c1 && cell.c <= g.c2) items.push({ r: row.r, c: cell.c, val: { clear: true } });
  }
  checkWritable(m, items, g);
  for (const it of items) writeValue(ctx, m, it);
}
const hex = (v, what) => {
  if (typeof v !== 'string' || !/^[0-9a-fA-F]{6}$/.test(v)) throw new Bad(`${what} « ${v} » invalide : 6 chiffres hexadécimaux sans #, par ex. FF0000`);
  return v.toUpperCase();
};
function formatOf(st, op) {
  const f = {};
  const font = [];
  for (const [key, el] of [['bold', 'b'], ['italic', 'i']]) {
    if (op[key] == null) continue;
    if (typeof op[key] !== 'boolean') throw new Bad(`« ${key} » doit valoir true ou false`);
    font.push([el, op[key] ? `<${el}/>` : null]);
  }
  if (op.color != null) font.push(['color', `<color rgb="FF${hex(op.color, 'couleur')}"/>`]);
  if (font.length) f.font = font;
  if (op.fill !== undefined) f.fill = op.fill === null ? null : hex(op.fill, 'remplissage');
  if (op.align != null) {
    if (!['left', 'center', 'right'].includes(op.align)) throw new Bad(`alignement « ${op.align} » invalide : left, center ou right`);
    f.align = op.align;
  }
  if (op.border != null) {
    if (!BORDER[op.border]) throw new Bad(`bordure « ${op.border} » invalide : thin ou none`);
    f.border = op.border;
  }
  if (op.numFmt != null) {
    if (typeof op.numFmt !== 'string' || !op.numFmt.trim() || op.numFmt.length > 255) throw new Bad('« numFmt » doit être un format de nombre Excel, par ex. 0.00, #,##0 ou dd/mm/yyyy');
    f.numFmtId = numFmtId(st, op.numFmt);
  }
  if (!Object.keys(f).length) throw new Bad('aucune mise en forme demandée (bold, italic, color, fill, numFmt, align, border)');
  return f;
}
function formatCells(ctx, op) {
  const g = rangeOf(op.ref);
  const m = modelOf(ctx, op);
  const st = stylesOf(ctx);
  const f = formatOf(st, op);
  budget(ctx, g);
  const made = new Map(); // style before -> style after
  for (let r = g.r1; r <= g.r2; r++) {
    for (let c = g.c1; c <= g.c2; c++) {
      putCell(m, r, c, (old) => {
        const cur = old ? splitCell(old) : null;
        const from = cur ? numAttr(cur.tag, 's') : baseStyle(m, r, c) || 0;
        if (!made.has(from)) made.set(from, deriveXf(st, from, f));
        return joinCell(setAttr(cur ? cur.tag : `<c r="${cellName(r, c)}">`, 's', String(made.get(from))), cur ? cur.inner : '');
      });
    }
  }
}
// <col> ranges never overlap: the ones across a..b are split, the gaps filled
function setColWidth(cols, a, b, width) {
  const span = (x, min, max) => ({ min, max, xml: setAttr(setAttr(x, 'min', min), 'max', max) });
  const widen = (x, min, max) => ({ min, max, xml: setAttr(setAttr(span(x, min, max).xml, 'width', width), 'customWidth', '1') });
  const out = [];
  for (const col of cols) {
    if (col.max < a || col.min > b) { out.push(col); continue; }
    if (col.min < a) out.push(span(col.xml, col.min, a - 1));
    out.push(widen(col.xml, Math.max(col.min, a), Math.min(col.max, b)));
    if (col.max > b) out.push(span(col.xml, b + 1, col.max));
  }
  let next = a;
  for (const x of out.filter((y) => y.max >= a && y.min <= b).sort((p, q) => p.min - q.min)) {
    if (x.min > next) out.push(widen('<col/>', next, x.min - 1));
    next = Math.max(next, x.max + 1);
  }
  if (next <= b) out.push(widen('<col/>', next, b));
  return out.sort((p, q) => p.min - q.min);
}
function columnWidth(ctx, op) {
  const m = modelOf(ctx, op);
  const mm = typeof op.cols === 'string' && /^\$?([A-Za-z]{1,3})(?::\$?([A-Za-z]{1,3}))?$/.exec(op.cols.trim());
  const a = mm ? colNum(mm[1]) : 0, b = mm ? colNum(mm[2] || mm[1]) : 0;
  if (!mm || a > MAX_COL || b > MAX_COL) throw new Bad(`colonnes « ${op.cols} » invalides : attendu une lettre comme B ou une suite comme B:D`);
  if (typeof op.width !== 'number' || !(op.width > 0) || op.width > 255) throw new Bad(`largeur « ${op.width} » invalide : un nombre de caractères entre 0 et 255, par ex. 15`);
  // stored width: characters plus Excel's padding, for a maximum digit width of 7 pixels (ECMA-376 18.3.1.13)
  const width = Math.trunc(((op.width * 7 + 5) / 7) * 256) / 256;
  m.cols = setColWidth(m.cols, Math.min(a, b), Math.max(a, b), width);
  m.colsChanged = true;
}
function flush(ctx) {
  for (const m of ctx.models.values()) saveSheet(ctx.book, m);
  ctx.models.clear();
}
function renameSheet(ctx, op) {
  const book = ctx.book;
  const sh = findSheet(book, op.sheet);
  const to = op.name;
  if (typeof to !== 'string' || !to.trim()) throw new Bad('« name » doit être le nouveau nom de la feuille');
  if (to.length > 31) throw new Bad(`nom « ${to} » trop long : au plus 31 caractères`);
  if (/[:\\/?*[\]\u0000-\u001f]/.test(to)) throw new Bad(`nom « ${to} » invalide : caractères interdits : : \\ / ? * [ ]`);
  if (to[0] === "'" || to[to.length - 1] === "'") throw new Bad(`nom « ${to} » invalide : il ne peut pas commencer ni finir par une apostrophe`);
  if (to.toUpperCase() === 'HISTORY') throw new Bad('le nom « History » est réservé par Excel');
  const clash = book.sheets.find((s) => s !== sh && s.name.toUpperCase() === to.toUpperCase());
  if (clash) throw new Bad(`une feuille « ${clash.name} » existe déjà (Excel ne distingue pas majuscules et minuscules)`);
  if (to === sh.name) return;
  flush(ctx); // the sheets are rewritten as text below
  const from = sh.name;
  const inFormula = (f) => walkFormula(f, { sheet: sheetRenamer(from, to) });
  const rewrite = (name, fn) => {
    const x = book.get(name);
    if (x == null) return;
    const y = fn(x);
    if (y !== x) book.put(name, y);
  };
  rewrite(book.wbName, (x) => rewriteText(x.replace(/<sheet\b[^>]*>/g, (tag) => (attrOf(tag, 'name') === from ? setAttr(tag, 'name', to) : tag)),
    'definedName', inFormula));
  for (const s of book.sheets) {
    if (s.kind !== 'worksheet' || !s.file) continue;
    rewrite(s.file, (x) => rewriteText(x, '(?:\\w+:)?(?:f|formula|formula1|formula2)', inFormula).replace(/<hyperlink\b[^>]*>/g, (tag) => {
      const loc = attrOf(tag, 'location');
      const n = loc == null ? loc : inFormula(loc);
      return n === loc ? tag : setAttr(tag, 'location', n);
    }));
  }
  for (const name of book.names) {
    if (/^xl\/charts\/[^/]+\.xml$/.test(name)) rewrite(name, (x) => rewriteText(x, '(?:\\w+:)?f', inFormula));
    else if (/^xl\/tables\/[^/]+\.xml$/.test(name)) rewrite(name, (x) => rewriteText(x, '(?:\\w+:)?(?:calculatedColumnFormula|totalsRowFormula)', inFormula));
    else if (/^xl\/pivotCache\/[^/]+\.xml$/.test(name)) {
      rewrite(name, (x) => x.replace(/<worksheetSource\b[^>]*>/g, (tag) => {
        const s = attrOf(tag, 'sheet');
        return s != null && s.toUpperCase() === from.toUpperCase() ? setAttr(tag, 'sheet', to) : tag;
      }));
    }
  }
  const app = book.rels('').find((r) => r.type === 'extended-properties' && !r.external);
  if (app) {
    rewrite(app.target, (x) => x.replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/, (seg) => rewriteText(seg, '(?:\\w+:)?lpstr',
      (t) => (t === from ? to : inFormula(t)))));
  }
  sh.name = to;
}

// ---------- after the operations ----------
function dropCalcChain(book) {
  const rel = book.rels(book.wbName).find((r) => r.type === 'calcChain' && !r.external);
  if (!rel) return;
  book.remove(rel.target);
  const relsName = relsPath(book.wbName);
  book.put(relsName, book.get(relsName).replace(/<Relationship\b[^>]*?(?:\/>|>\s*<\/Relationship>)/g, (tag) => (attrOf(tag, 'Id') === rel.id ? '' : tag)));
  const types = book.get('[Content_Types].xml');
  if (types) {
    book.put('[Content_Types].xml', types.replace(/<Override\b[^>]*?(?:\/>|>\s*<\/Override>)/g,
      (tag) => ((attrOf(tag, 'PartName') || '').toLowerCase() === '/' + rel.target.toLowerCase() ? '' : tag)));
  }
}
const WB_ORDER = ['fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews', 'sheets', 'functionGroups',
  'externalReferences', 'definedNames', 'calcPr', 'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
  'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'];
function setFullCalcOnLoad(book) {
  const xml = book.get(book.wbName);
  const top = parseXml(xml, 'Excel').children[0];
  const pr = child(top, 'calcPr');
  if (pr) {
    const tag = setAttr(openTag(xml, pr), 'fullCalcOnLoad', '1');
    book.put(book.wbName, xml.slice(0, pr.start) + (pr.self ? tag.slice(0, -1) + '/>' : tag) + xml.slice(pr.self ? pr.end : pr.openEnd));
  } else {
    const at = insertAt(top, 'calcPr', WB_ORDER);
    book.put(book.wbName, xml.slice(0, at) + '<calcPr fullCalcOnLoad="1"/>' + xml.slice(at));
  }
}
const hasFormulas = (book) => book.sheets.some((s) => s.kind === 'worksheet' && s.file && /<f[\s>/]/.test(book.get(s.file) || ''));

const OPS = { set_cells: setCells, clear: clearCells, format: formatCells, column_width: columnWidth, rename_sheet: renameSheet };

/** applies the operations in order -> the new .xlsx; throws "opération N (op) : …" and writes nothing on failure */
function xlsxEdit(buf, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('aucune opération à appliquer');
  const book = openBook(buf);
  const ctx = { book, models: new Map(), styles: undefined, cells: 0, values: false, formulas: false };
  ops.forEach((op, k) => {
    const name = op && typeof op.op === 'string' ? op.op : '?';
    try {
      if (!Object.prototype.hasOwnProperty.call(OPS, name)) throw new Bad(`opération inconnue (attendu : ${Object.keys(OPS).join(', ')})`);
      OPS[name](ctx, op);
    } catch (e) {
      throw new Error(`opération ${k + 1} (${name}) : ${e.message}`);
    }
  });
  flush(ctx);
  if (ctx.styles) saveStyles(book, ctx.styles);
  if (ctx.formulas) dropCalcChain(book);
  if (ctx.formulas || (ctx.values && hasFormulas(book))) setFullCalcOnLoad(book);
  return patchZip(buf, book.changes());
}

module.exports = { xlsxOutline, xlsxGrid, xlsxEdit };
