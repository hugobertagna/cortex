// Word edit engine for the assistant: the outline of a .docx (paragraphs with a stable ref, style,
// text and visible formatting) and a list of operations applied to it. Buffer in, Buffer out: only
// the parts that change are rewritten (lib/ooxml.js copies the others byte for byte), and inside
// them only the paragraphs touched, so what Cortex does not understand stays as it was.
//
// Refs. "<part>#<index>", e.g. "word/document.xml#12": the rank, from 0, of the <w:p> opening tag
// in the part (document, header*.xml, footer*.xml). Every <w:p> counts, in document order: those
// of tables, of text boxes (w:txbxContent, numbered after the paragraph that anchors the box), and
// both copies of a text box inside mc:AlternateContent. A ref is stable while the file is unchanged.
//
// Text boxes in mc:AlternateContent are stored twice (mc:Choice for Word, mc:Fallback for older
// readers). The outline lists the mc:Choice copy only; every operation on it is applied to the
// matching mc:Fallback paragraph too (same rank inside the box), so both copies stay in step. When
// the copies differ (count or text), or the box sits in another one, the paragraph is refused.
//
// Visible text of a paragraph: the w:t, w:tab, w:ptab (\t), w:br, w:cr (\n) of its own runs, in
// order; not those of nested paragraphs (text boxes), deleted runs (w:del, w:moveFrom) or
// mc:Fallback. `find` matches that text exactly and acts on every occurrence in the paragraph.
// Operations are resolved against the original file; several on one paragraph follow the list
// (a find sees the text left by the previous ones). Any failure throws "opération N (op) : …" and
// nothing is produced.
'use strict';
const { readZip, patchZip, escXml } = require('./ooxml');

const DOC = 'word/document.xml';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const PART_RE = /^word\/(?:document|header\d*|footer\d*)\.xml$/;

// a reason without the "opération N" prefix, added by docxEdit
class Bad extends Error {}

// ---------- a small XML tree with offsets (no text nodes, no namespaces) ----------
const NAME_RE = /[^\s/>]+/y;
function parseXml(xml) {
  const root = { name: '#root', children: [], start: 0, end: xml.length, parent: null };
  const stack = [root];
  const fail = () => new Error('XML illisible dans le document Word');
  const n = xml.length;
  let i = 0;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    const c = xml[lt + 1];
    if (c === '?' || c === '!') {
      let e;
      if (c === '?') e = xml.indexOf('?>', lt + 2) + 2;
      else if (xml.startsWith('<!--', lt)) e = xml.indexOf('-->', lt + 4) + 3;
      else if (xml.startsWith('<![CDATA[', lt)) e = xml.indexOf(']]>', lt + 9) + 3;
      else throw new Error('document Word non géré (DOCTYPE)');
      if (e < 3) throw fail();
      i = e;
      continue;
    }
    if (c === '/') {
      const e = xml.indexOf('>', lt);
      const top = stack.pop();
      if (e < 0 || !stack.length || top.name !== xml.slice(lt + 2, e).trim()) throw fail();
      top.closeStart = lt;
      top.end = e + 1;
      i = e + 1;
      continue;
    }
    // an opening tag; '>' may appear inside a quoted attribute value
    let j = lt + 1, q = '';
    for (; j < n; j++) {
      const ch = xml[j];
      if (q) { if (ch === q) q = ''; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break;
    }
    NAME_RE.lastIndex = lt + 1;
    const m = NAME_RE.exec(xml);
    if (j >= n || !m) throw fail();
    const parent = stack[stack.length - 1];
    const node = { name: m[0], start: lt, openEnd: j + 1, parent, children: [] };
    parent.children.push(node);
    if (xml[j - 1] === '/') { node.self = true; node.closeStart = node.end = j + 1; } else stack.push(node);
    i = j + 1;
  }
  if (stack.length !== 1) throw fail();
  return root;
}

const raw = (xml, node) => xml.slice(node.start, node.end);
const openTag = (xml, node) => (node.self ? xml.slice(node.start, node.openEnd - 2).trimEnd() + '>' : xml.slice(node.start, node.openEnd));
const child = (node, name) => node.children.find((k) => k.name === name) || null;
const descendants = (node, name, out = []) => {
  for (const k of node.children) { if (k.name === name) out.push(k); descendants(k, name, out); }
  return out;
};
const ancestor = (node, name) => { for (let a = node.parent; a; a = a.parent) if (a.name === name) return a; return null; };
const attrOf = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? decodeText(m[1] != null ? m[1] : m[2]) : null;
};

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decodeText(s) {
  return s.replace(/<!--[\s\S]*?-->/g, '').split(/<!\[CDATA\[([\s\S]*?)\]\]>/).map((x, k) => (k % 2 ? x
    : x.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|amp|quot|apos));/g, (_, d, h, e) => (
      d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[e])))).join('');
}
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// characters XML 1.0 cannot hold are dropped; line ends become \n
const cleanText = (s) => s.replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');

// spaces at the ends or doubled would be collapsed without xml:space="preserve"
const tEl = (s) => `<w:t${/^\s|\s$|\s\s/.test(s) ? ' xml:space="preserve"' : ''}>${escText(s)}</w:t>`;
// run content for a text: \t -> <w:tab/>, \n -> <w:br/>
const runContent = (s) => s.split(/(\t|\n)/).map((x) => (x === '\t' ? '<w:tab/>' : x === '\n' ? '<w:br/>' : x ? tEl(x) : '')).join('');

// replaces [start, end) ranges (from the same original string), refusing overlaps
function splice(s, edits) {
  edits.sort((a, b) => b[0] - a[0]);
  let limit = Infinity;
  for (const [start, end, str] of edits) {
    if (end > limit) throw new Bad('passage pris dans une structure imbriquée : non modifiable');
    s = s.slice(0, start) + str + s.slice(end);
    limit = start;
  }
  return s;
}

// ---------- schema order of w:rPr and w:pPr (Word refuses children out of order) ----------
// known children in order, then extensions of other namespaces (w14:…), then the change records;
// an unknown w: child is never used as an anchor (-1)
const rankOf = (list, last) => {
  const m = new Map(list.map((n, k) => [n, k]));
  last.forEach((n, k) => m.set(n, 1001 + k));
  return (name) => (m.has(name) ? m.get(name) : name.startsWith('w:') ? -1 : 1000);
};
const RPR_RANK = rankOf(['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs',
  'w:caps', 'w:smallCaps', 'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof',
  'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing', 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs',
  'w:highlight', 'w:u', 'w:effect', 'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang',
  'w:eastAsianLayout', 'w:specVanish', 'w:oMath'], ['w:rPrChange']);
const PPR_RANK = rankOf(['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr', 'w:widowControl',
  'w:numPr', 'w:suppressLineNumbers', 'w:pBdr', 'w:shd', 'w:tabs', 'w:suppressAutoHyphens', 'w:kinsoku', 'w:wordWrap',
  'w:overflowPunct', 'w:topLinePunct', 'w:autoSpaceDE', 'w:autoSpaceDN', 'w:bidi', 'w:adjustRightInd', 'w:snapToGrid',
  'w:spacing', 'w:ind', 'w:contextualSpacing', 'w:mirrorIndents', 'w:suppressOverlap', 'w:jc', 'w:textDirection',
  'w:textAlignment', 'w:textboxTightWrap', 'w:outlineLvl', 'w:divId', 'w:cnfStyle', 'w:rPr'], ['w:sectPr', 'w:pPrChange']);

// sets children of a properties element (w:rPr / w:pPr): entries [name, xml | null | (old) => xml|null]
function setChildren(elXml, entries, rank) {
  const el = parseXml(elXml).children[0];
  let kids = el.children.map((k) => ({ name: k.name, xml: raw(elXml, k) }));
  for (const [name, value] of entries) {
    const old = kids.find((k) => k.name === name);
    const xml = typeof value === 'function' ? value(old ? old.xml : null) : value;
    kids = kids.filter((k) => k.name !== name);
    if (xml == null) continue;
    const r = rank(name);
    let at = kids.findIndex((k) => rank(k.name) > r);
    if (at < 0) at = kids.length;
    kids.splice(at, 0, { name, xml });
  }
  return openTag(elXml, el) + kids.map((k) => k.xml).join('') + `</${el.name}>`;
}
const REVISIONS = ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rPrChange'].map((n) => [n, null]);
const cleanRPr = (r) => setChildren(r, REVISIONS, RPR_RANK);

// ---------- one paragraph ----------
const SKIP = new Set(['w:p', 'mc:Fallback', 'w:del', 'w:moveFrom']);
const ATOM = { 'w:t': 't', 'w:tab': '\t', 'w:ptab': '\t', 'w:br': '\n', 'w:cr': '\n' };
// what a text edit may not rewrite: anything but a plain <w:tab/> or line break (a <w:br/> becomes
// "\n" in the text, so a page break would come back as a line break)
function special(xml, k) {
  const tag = openTag(xml, k);
  if (k.name === 'w:ptab') return 'une tabulation positionnelle';
  if (k.name === 'w:cr') return 'un retour chariot';
  if (k.name === 'w:tab') return /\s[\w:]+\s*=/.test(tag) ? 'une tabulation spéciale' : null;
  if (k.name !== 'w:br') return null;
  const type = attrOf(tag, 'w:type');
  if (type === 'page') return 'un saut de page';
  if (type === 'column') return 'un saut de colonne';
  const clear = attrOf(tag, 'w:clear');
  return (type && type !== 'textWrapping') || (clear && clear !== 'none') ? 'un saut de ligne spécial' : null;
}
const fieldName = (instr) => 'le champ ' + ((instr || '').trim().split(/\s+/)[0] || '').toUpperCase();
// runs of the paragraph p (offsets into xml) and the atoms of its visible text. An atom gets
// `protect` (what it is) when a text edit may not take it: a typed break or positional tab, or the
// result of a field (complex fldChar begin/separate/end, possibly opened in an earlier paragraph,
// or w:fldSimple): its text belongs to the field, which Word may recompute.
function analyze(xml, p) {
  const runs = [], atoms = [];
  const fields = []; // open complex fields: { instr }
  let pos = 0;
  const walk = (node, inChoice, simple) => {
    for (const c of node.children) {
      if (SKIP.has(c.name)) continue;
      if (c.name !== 'w:r') {
        const inner = c.name === 'w:fldSimple' ? { instr: attrOf(openTag(xml, c), 'w:instr') } : simple;
        walk(c, inChoice || c.name === 'mc:Choice', inner);
        continue;
      }
      const run = { node: c, inChoice, atoms: [], rPr: child(c, 'w:rPr') };
      runs.push(run);
      for (const k of c.children) {
        if (k.name === 'w:fldChar') {
          const type = attrOf(openTag(xml, k), 'w:fldCharType');
          if (type === 'begin') fields.push({ instr: '' });
          else if (type === 'end' && !fields.pop()) {
            // the field began before this paragraph: what came so far is its result
            for (const at of atoms) if (!at.protect) at.protect = 'un champ commencé plus haut';
          }
          continue;
        }
        if (k.name === 'w:instrText' && fields.length && !k.self) fields[fields.length - 1].instr += decodeText(xml.slice(k.openEnd, k.closeStart));
        const kind = ATOM[k.name];
        if (!kind) continue;
        const text = kind === 't' ? (k.self ? '' : decodeText(xml.slice(k.openEnd, k.closeStart))) : kind;
        const atom = { node: k, kind: kind === 't' ? 't' : 'char', text, start: pos, end: pos + text.length, run, protect: null, field: null };
        if (fields.length) atom.field = fields[0];
        else if (simple) atom.field = simple;
        else atom.protect = kind === 't' ? null : special(xml, k);
        pos = atom.end;
        run.atoms.push(atom);
        atoms.push(atom);
      }
      walk(c, inChoice, simple);
    }
  };
  walk(p, false, null);
  // the instruction of a field is known once its runs are read
  for (const at of atoms) if (at.field && !at.protect) at.protect = fieldName(at.field.instr);
  return { p, runs, atoms, text: atoms.map((a) => a.text).join(''), pPr: child(p, 'w:pPr') };
}
function parsePara(s) {
  const p = parseXml(s).children[0];
  if (!p || p.name !== 'w:p') throw new Bad('paragraphe illisible');
  return analyze(s, p);
}
const excerpt = (t) => (t.length > 200 ? t.slice(0, 200) + '…' : t);
function occurrences(info, find) {
  const at = [];
  for (let k = info.text.indexOf(find); k >= 0; k = info.text.indexOf(find, k + find.length)) at.push(k);
  if (!at.length) throw new Bad(`texte « ${find} » introuvable dans le paragraphe (son texte : « ${excerpt(info.text)} »)`);
  return at;
}
function touchedRuns(info, a, b) {
  const runs = [];
  for (const at of info.atoms) if (at.start < b && at.end > a && !runs.includes(at.run)) runs.push(at.run);
  if (runs.some((r) => r.inChoice)) throw new Bad('passage dans un contenu en double (mc:AlternateContent) : non modifiable');
  return runs;
}
// the paragraph with xml added right after its opening tag, or before its closing tag
const addInside = (s, p, x, atEnd) => (p.self ? openTag(s, p) + x + '</w:p>'
  : atEnd ? s.slice(0, p.closeStart) + x + s.slice(p.closeStart) : s.slice(0, p.openEnd) + x + s.slice(p.openEnd));

// [a, b) of the visible text becomes repl, in the first run touched (so with its w:rPr)
function replaceRange(s, a, b, repl) {
  const info = parsePara(s);
  const blocked = info.atoms.find((at) => at.protect && at.start < b && at.end > a);
  if (blocked) throw new Bad(`le passage touche ${blocked.protect}, qui ne peut pas être réécrit : changez seulement le texte autour`);
  let first = true;
  const edits = touchedRuns(info, a, b).map((run) => {
    let out = '', cursor = run.node.openEnd;
    let kept = run.node.children.some((k) => k.name !== 'w:rPr' && !ATOM[k.name]);
    for (const at of run.atoms) {
      if (at.end <= a || at.start >= b) { kept = true; continue; }
      const head = at.kind === 't' ? at.text.slice(0, Math.max(0, a - at.start)) : '';
      const tail = at.kind === 't' ? at.text.slice(Math.min(at.text.length, b - at.start)) : '';
      const piece = runContent(head + (first ? repl : '') + tail);
      first = false;
      if (piece) kept = true;
      out += s.slice(cursor, at.node.start) + piece;
      cursor = at.node.end;
    }
    // a run left with nothing but its w:rPr goes
    const xml = kept ? openTag(s, run.node) + out + s.slice(cursor, run.node.end) : '';
    return [run.node.start, run.node.end, xml];
  });
  return splice(s, edits);
}
function replaceAll(s, find, repl) {
  for (const k of occurrences(parsePara(s), find).reverse()) s = replaceRange(s, k, k + find.length, repl);
  return s;
}
function setText(s, text) {
  const info = parsePara(s);
  const blocked = info.atoms.find((at) => at.protect);
  if (blocked) throw new Bad(`le paragraphe contient ${blocked.protect}, que set_paragraph_text effacerait : utilisez replace_text sur le texte seul`);
  if (info.text) return replaceRange(s, 0, info.text.length, text);
  if (!text) return s;
  // empty paragraph: a new run, formatted like the paragraph mark (what Word types with)
  const mark = info.pPr && child(info.pPr, 'w:rPr');
  const withRPr = info.runs.find((r) => r.rPr);
  const rPr = mark ? cleanRPr(raw(s, mark)) : withRPr ? cleanRPr(raw(s, withRPr.rPr)) : '';
  return addInside(s, info.p, `<w:r>${rPr}${runContent(text)}</w:r>`, true);
}

// a new paragraph formatted like `like`: its w:pPr (without section break nor tracked changes)
// and the w:rPr of its first run with text
function newParagraph(like, text) {
  const info = parsePara(like);
  const pPr = info.pPr ? setChildren(raw(like, info.pPr), [['w:sectPr', null], ['w:pPrChange', null],
    ['w:rPr', (r) => r && cleanRPr(r)]], PPR_RANK) : '';
  const run = info.runs.find((r) => r.atoms.length) || info.runs[0];
  const rPr = run && run.rPr ? setChildren(raw(like, run.rPr), [['w:rPrChange', null]], RPR_RANK) : '';
  return `<w:p>${pPr}${text ? `<w:r>${rPr}${runContent(text)}</w:r>` : ''}</w:p>`;
}

// ---------- formatting ----------
function runProps(f) {
  return (old) => {
    const e = [];
    const onOff = (name, on) => (on ? `<${name}/>` : `<${name} w:val="0"/>`);
    if (f.bold != null) e.push(['w:b', onOff('w:b', f.bold)], ['w:bCs', onOff('w:bCs', f.bold)]);
    if (f.italic != null) e.push(['w:i', onOff('w:i', f.italic)], ['w:iCs', onOff('w:iCs', f.italic)]);
    if (f.underline != null) e.push(['w:u', `<w:u w:val="${f.underline ? 'single' : 'none'}"/>`]);
    if (f.color != null) e.push(['w:color', `<w:color w:val="${f.color}"/>`]);
    if (f.size != null) e.push(['w:sz', `<w:sz w:val="${f.size}"/>`], ['w:szCs', `<w:szCs w:val="${f.size}"/>`]);
    if (f.font != null) {
      e.push(['w:rFonts', (prev) => {
        const keep = ['w:eastAsia', 'w:hint'].map((a) => [a, prev && attrOf(prev, a)]).filter(([, v]) => v != null);
        const font = escXml(f.font);
        return `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"${keep.map(([a, v]) => ` ${a}="${escXml(v)}"`).join('')}/>`;
      }]);
    }
    return setChildren(old || '<w:rPr/>', e, RPR_RANK);
  };
}
function setPPr(s, entries) {
  const { p, pPr } = parsePara(s);
  if (pPr) return s.slice(0, pPr.start) + setChildren(raw(s, pPr), entries, PPR_RANK) + s.slice(pPr.end);
  return addInside(s, p, setChildren('<w:pPr/>', entries, PPR_RANK), false);
}
// the runs over [a, b) are cut at the boundaries; the middle pieces get the new formatting
function formatRange(s, a, b, rp) {
  const info = parsePara(s);
  const edits = touchedRuns(info, a, b).map((run) => {
    const segs = [[], [], []];
    const atomOf = new Map(run.atoms.map((x) => [x.node, x]));
    const seg = (pos) => (pos < a ? 0 : pos < b ? 1 : 2);
    let pos = run.atoms[0].start;
    for (const k of run.node.children) {
      if (k === run.rPr) continue;
      const at = atomOf.get(k);
      if (!at) { segs[seg(pos)].push(raw(s, k)); continue; }
      if (at.end <= a || at.start >= b || (at.start >= a && at.end <= b)) segs[seg(at.start)].push(raw(s, k));
      else {
        const lo = Math.max(0, a - at.start), hi = Math.max(lo, Math.min(at.text.length, b - at.start));
        [at.text.slice(0, lo), at.text.slice(lo, hi), at.text.slice(hi)].forEach((t, i) => { if (t) segs[i].push(tEl(t)); });
      }
      pos = at.end;
    }
    const rPr = run.rPr ? raw(s, run.rPr) : '';
    const xml = segs.map((parts, i) => (parts.length ? openTag(s, run.node) + (i === 1 ? rp(rPr || null) : rPr) + parts.join('') + '</w:r>' : '')).join('');
    return [run.node.start, run.node.end, xml];
  });
  return splice(s, edits);
}
// every run of the paragraph, and the paragraph mark
function formatAll(s, rp) {
  const info = parsePara(s);
  const edits = [];
  for (const run of info.runs) {
    if (run.node.self) continue;
    if (run.inChoice) {
      if (run.atoms.length) throw new Bad('texte dans un contenu en double (mc:AlternateContent) : non modifiable');
      continue;
    }
    if (run.rPr) edits.push([run.rPr.start, run.rPr.end, rp(raw(s, run.rPr))]);
    else edits.push([run.node.openEnd, run.node.openEnd, rp(null)]);
  }
  return setPPr(splice(s, edits), [['w:rPr', rp]]);
}
function formatPara(s, f) {
  if (f.find != null) {
    const at = occurrences(parsePara(s), f.find);
    if (f.rp) for (const k of at.reverse()) s = formatRange(s, k, k + f.find.length, f.rp);
  } else if (f.rp) s = formatAll(s, f.rp);
  return f.para.length ? setPPr(s, f.para) : s;
}

// ---------- parts ----------
function loadPart(zip, name) {
  const buf = zip.readRaw(name);
  if (!buf) return null;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error(name + ' : encodage UTF-16 non géré');
  const xml = buf.toString('utf8');
  const enc = xml.match(/^﻿?<\?xml[^>]*?encoding\s*=\s*["']([^"']+)/);
  if (enc && !/^utf-?8$/i.test(enc[1])) throw new Error(`${name} : encodage ${enc[1]} non géré`);
  const root = parseXml(xml);
  const top = root.children[0];
  if (!top || attrOf(openTag(xml, top), 'xmlns:w') !== W_NS) throw new Error(name + ' : format Word non géré (espace de noms inattendu)');
  return { name, xml, root, paras: descendants(root, 'w:p') };
}
const partNames = (zip, kind) => zip.names.filter((n) => new RegExp(`^word/${kind}\\d*\\.xml$`).test(n))
  .sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));

// where a paragraph sits regarding mc:AlternateContent: { hidden } for a Fallback copy (with the
// ref of its editable copy if any), { error } when not editable, { twin } for a Choice copy
function placeOf(pt, p) {
  const acs = [];
  for (let a = p.parent, from = p; a; from = a, a = a.parent) if (a.name === 'mc:AlternateContent') acs.push({ ac: a, branch: from });
  if (!acs.length) return {};
  const { ac, branch } = acs[0];
  const choices = ac.children.filter((k) => k.name === 'mc:Choice');
  const fallback = child(ac, 'mc:Fallback');
  const ch = choices.length === 1 ? descendants(choices[0], 'w:p') : [];
  const fb = fallback ? descendants(fallback, 'w:p') : [];
  const same = ch.length === fb.length && ch.every((x, k) => analyze(pt.xml, x).text === analyze(pt.xml, fb[k]).text);
  if (ancestor(p, 'mc:Fallback')) {
    const twin = acs.length === 1 && branch === fallback && same ? ch[fb.indexOf(p)] : null;
    return { hidden: true, error: 'copie de secours d\'une zone de texte (mc:Fallback)' + (twin ? ` : utilisez ${pt.name}#${pt.paras.indexOf(twin)}` : ', non modifiable') };
  }
  if (acs.length > 1 || choices.length !== 1) return { error: 'zone de texte imbriquée dans une autre : non modifiable' };
  if (!fb.length) return {};
  if (!same) return { error: 'zone de texte en double (mc:AlternateContent) dont les deux copies diffèrent : non modifiable' };
  return { twin: fb[ch.indexOf(p)] };
}

function describe(pt, p) {
  const info = analyze(pt.xml, p);
  const styleEl = info.pPr && child(info.pPr, 'w:pStyle');
  const runs = [];
  for (const r of info.runs) {
    const text = r.atoms.map((a) => a.text).join('');
    if (!text) continue;
    const props = {};
    for (const k of r.rPr ? r.rPr.children : []) {
      const tag = openTag(pt.xml, k);
      const val = attrOf(tag, 'w:val');
      const on = val == null || !/^(0|false|off)$/i.test(val);
      if (k.name === 'w:b') props.bold = on;
      else if (k.name === 'w:i') props.italic = on;
      else if (k.name === 'w:u') props.underline = val !== 'none';
      else if (k.name === 'w:color' && val && val !== 'auto') props.color = val;
      else if (k.name === 'w:sz' && Number(val)) props.size = Number(val) / 2;
      else if (k.name === 'w:rFonts') {
        const font = attrOf(tag, 'w:ascii') || attrOf(tag, 'w:hAnsi') || attrOf(tag, 'w:eastAsia') || attrOf(tag, 'w:cs');
        if (font) props.font = font;
      }
    }
    // neighbours with the same visible formatting are one run for the reader
    const last = runs[runs.length - 1];
    if (last && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ text: '', ...props })) last.text += text;
    else runs.push({ text, ...props });
  }
  const out = { ref: `${pt.name}#${pt.paras.indexOf(p)}`, part: pt.name, style: styleEl ? attrOf(openTag(pt.xml, styleEl), 'w:val') : null, text: info.text, runs };
  if (ancestor(p, 'w:tbl')) out.inTable = true;
  if (ancestor(p, 'w:txbxContent')) out.inTextBox = true;
  return out;
}
const outlinePart = (pt) => pt.paras.filter((p) => !ancestor(p, 'mc:Fallback')).map((p) => describe(pt, p));

function docxOutline(buf) {
  const zip = readZip(buf);
  const doc = loadPart(zip, DOC);
  if (!doc) throw new Error('pas un document Word');
  const many = (kind) => partNames(zip, kind).flatMap((n) => outlinePart(loadPart(zip, n)));
  return { paragraphs: outlinePart(doc), headers: many('header'), footers: many('footer') };
}

// ---------- edit ----------
const OPS = ['replace_text', 'set_paragraph_text', 'insert_paragraph', 'delete_paragraph', 'format'];
const ALIGN = { left: 'left', center: 'center', right: 'right', justify: 'both' };
const KEEP_LAST = {
  'w:tc': 'une cellule de tableau', 'w:txbxContent': 'une zone de texte', 'w:hdr': 'un en-tête',
  'w:ftr': 'un pied de page', 'w:body': 'le document',
};

function docxEdit(buf, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('aucune opération à appliquer');
  const zip = readZip(buf);
  const parts = new Map();
  const part = (name) => {
    if (!parts.has(name)) parts.set(name, loadPart(zip, name));
    return parts.get(name);
  };
  if (!part(DOC)) throw new Error('pas un document Word');
  const states = new Map(); // w:p node -> what happens to it
  const stateOf = (pt, node) => {
    if (!states.has(node)) states.set(node, { pt, node, steps: [], before: [], after: [], deletedBy: 0 });
    return states.get(node);
  };
  let styles = null;
  const styleId = (v) => {
    if (!styles) {
      const pt = part('word/styles.xml');
      styles = pt ? descendants(pt.root, 'w:style').map((st) => {
        const tag = openTag(pt.xml, st);
        const nameEl = child(st, 'w:name');
        return { type: attrOf(tag, 'w:type'), id: attrOf(tag, 'w:styleId'), name: nameEl ? attrOf(openTag(pt.xml, nameEl), 'w:val') : null };
      }).filter((st) => st.type === 'paragraph' && st.id) : [];
    }
    const low = v.toLowerCase();
    const hit = styles.find((st) => st.id === v) || styles.find((st) => st.id.toLowerCase() === low || (st.name || '').toLowerCase() === low);
    if (!hit) throw new Bad(`style « ${v} » inconnu ; styles de paragraphe du document : ${styles.slice(0, 40).map((st) => st.id).join(', ') || 'aucun'}`);
    return hit.id;
  };
  const resolve = (ref, field) => {
    const m = typeof ref === 'string' && /^(.+)#(\d+)$/.exec(ref);
    if (!m || !PART_RE.test(m[1])) throw new Bad(`${field} « ${ref} » invalide : attendu un repère du plan, par ex. « word/document.xml#3 »`);
    const pt = part(m[1]);
    if (!pt) throw new Bad(`${field} « ${ref} » : la partie ${m[1]} n'existe pas dans ce document`);
    const node = pt.paras[Number(m[2])];
    if (!node) throw new Bad(`paragraphe ${ref} introuvable (la partie en a ${pt.paras.length})`);
    const place = placeOf(pt, node);
    if (place.error) throw new Bad(`paragraphe ${ref} : ${place.error}`);
    return { pt, node, twin: place.twin || null };
  };
  const str = (v, field, nonEmpty) => {
    if (typeof v !== 'string') throw new Bad(`« ${field} » doit être un texte`);
    const s = cleanText(v);
    if (nonEmpty && !s) throw new Bad(`« ${field} » est vide`);
    return s;
  };
  const formatOf = (op) => {
    const f = { find: op.find != null ? str(op.find, 'find', true) : null, rp: null, para: [] };
    const run = {};
    for (const key of ['bold', 'italic', 'underline']) {
      if (op[key] == null) continue;
      if (typeof op[key] !== 'boolean') throw new Bad(`« ${key} » doit valoir true ou false`);
      run[key] = op[key];
    }
    if (op.color != null) {
      if (typeof op.color !== 'string' || !/^[0-9a-fA-F]{6}$/.test(op.color)) throw new Bad(`couleur « ${op.color} » invalide : 6 chiffres hexadécimaux sans #, par ex. 808080`);
      run.color = op.color.toUpperCase();
    }
    if (op.size != null) {
      if (typeof op.size !== 'number' || !Number.isFinite(op.size) || op.size < 1 || op.size > 1638) throw new Bad(`taille « ${op.size} » invalide : un nombre de points entre 1 et 1638, par ex. 11`);
      run.size = Math.round(op.size * 2); // w:sz is in half-points
    }
    if (op.font != null) {
      const font = typeof op.font === 'string' ? cleanText(op.font).trim() : '';
      if (!font || font.length > 100 || /[\t\n]/.test(font)) throw new Bad(`police « ${op.font} » invalide`);
      run.font = font;
    }
    if (op.align != null) {
      if (!Object.prototype.hasOwnProperty.call(ALIGN, op.align)) throw new Bad(`alignement « ${op.align} » invalide : left, center, right ou justify`);
      f.para.push(['w:jc', `<w:jc w:val="${ALIGN[op.align]}"/>`]);
    }
    if (op.style != null) {
      if (typeof op.style !== 'string' || !op.style) throw new Bad('« style » doit être un nom de style');
      f.para.push(['w:pStyle', `<w:pStyle w:val="${escXml(styleId(op.style))}"/>`]);
    }
    if (Object.keys(run).length) f.rp = runProps(run);
    if (!f.rp && !f.para.length) throw new Bad('aucune mise en forme demandée (bold, italic, underline, color, size, font, align, style)');
    return f;
  };

  ops.forEach((op, k) => {
    const n = k + 1;
    const name = op && typeof op.op === 'string' ? op.op : '?';
    try {
      if (!OPS.includes(name)) throw new Bad(`opération inconnue (attendu : ${OPS.join(', ')})`);
      const t = resolve(op.ref, 'ref');
      const copies = t.twin ? [t.node, t.twin] : [t.node];
      const step = (fn) => copies.forEach((node) => {
        const st = stateOf(t.pt, node);
        if (st.deletedBy) throw new Bad(`le paragraphe ${op.ref} a été supprimé par l'opération ${st.deletedBy}`);
        st.steps.push({ n, name, fn });
      });
      if (name === 'replace_text') {
        const find = str(op.find, 'find', true), repl = str(op.replace, 'replace');
        step((s) => replaceAll(s, find, repl));
      } else if (name === 'set_paragraph_text') {
        const text = str(op.text, 'text');
        step((s) => setText(s, text));
      } else if (name === 'format') {
        const f = formatOf(op);
        step((s) => formatPara(s, f));
      } else if (name === 'insert_paragraph') {
        if (op.position !== 'before' && op.position !== 'after') throw new Bad(`position « ${op.position} » invalide : before ou after`);
        const text = str(op.text, 'text');
        const like = op.like != null ? resolve(op.like, 'like') : t;
        copies.forEach((node, i) => {
          const model = i && like.twin ? like.twin : like.node;
          stateOf(t.pt, node)[op.position === 'before' ? 'before' : 'after'].push(newParagraph(raw(like.pt.xml, model), text));
        });
      } else {
        const pRaw = raw(t.pt.xml, t.node);
        const pPr = child(t.node, 'w:pPr');
        if (pPr && child(pPr, 'w:sectPr')) throw new Bad('le paragraphe porte un saut de section : le supprimer changerait la mise en page');
        if (/<(?:w:drawing|w:pict|w:object|w:txbxContent)\b/.test(pRaw)) throw new Bad('le paragraphe contient une image ou une zone de texte : videz plutôt son texte avec set_paragraph_text');
        const count = (type) => (pRaw.match(new RegExp(`<w:fldChar\\b[^>]*w:fldCharType="${type}"`, 'g')) || []).length;
        if (count('begin') !== count('end')) throw new Bad('le paragraphe contient une partie d\'un champ (sommaire, renvoi…) qui continue ailleurs');
        step(() => '');
        copies.forEach((node) => { stateOf(t.pt, node).deletedBy = n; });
      }
    } catch (e) {
      throw new Error(`opération ${n} (${name}) : ${e.message}`);
    }
  });

  // a cell, text box, header, footer or body keeps a paragraph at its end
  const parents = new Set([...states.values()].filter((st) => st.deletedBy).map((st) => st.node.parent));
  for (const parent of parents) {
    const kinds = [];
    let by = 0;
    for (const c of parent.children) {
      if (c.name === 'w:tbl') kinds.push('tbl');
      else if (c.name === 'w:sdt' || c.name === 'w:customXml') kinds.push('other');
      else if (c.name === 'w:p') {
        const st = states.get(c);
        if (!st) { kinds.push('p'); continue; }
        kinds.push(...st.before.map(() => 'p'), ...(st.deletedBy ? [] : ['p']), ...st.after.map(() => 'p'));
        by = Math.max(by, st.deletedBy);
      }
    }
    if (!kinds.length || kinds[kinds.length - 1] === 'tbl') {
      const what = KEEP_LAST[parent.name] || 'ce bloc';
      throw new Error(`opération ${by} (delete_paragraph) : ${what} doit garder un paragraphe à la fin ; videz plutôt son texte avec set_paragraph_text`);
    }
  }

  const changes = new Map();
  for (const [name, pt] of parts) {
    const list = [...states.values()].filter((st) => st.pt === pt).sort((a, b) => b.node.start - a.node.start);
    if (!list.length) continue;
    let xml = pt.xml;
    const applied = []; // [original start, length change], to find the current end of a paragraph
    for (const st of list) {
      const { start, end } = st.node;
      let curEnd = end;
      for (const [at, delta] of applied) if (at > start && at < end) curEnd += delta;
      let cur = xml.slice(start, curEnd);
      for (const s of st.steps) {
        try {
          cur = s.fn(cur);
        } catch (e) {
          throw new Error(`opération ${s.n} (${s.name}) : ${e.message}`);
        }
      }
      const out = st.before.join('') + cur + st.after.join('');
      xml = xml.slice(0, start) + out + xml.slice(curEnd);
      applied.push([start, out.length - (curEnd - start)]);
    }
    parseXml(xml); // never write a part that would not read back
    changes.set(name, xml);
  }
  return patchZip(buf, changes);
}

module.exports = { docxOutline, docxEdit };
