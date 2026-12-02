// PowerPoint edit engine for the assistant: the outline of a .pptx (slides in presentation order,
// their shapes and paragraphs with a stable ref, visible formatting, speaker notes, sections) and a
// list of operations applied to it. Buffer in, Buffer out: only the parts that change are rewritten
// (lib/ooxml.js copies the others byte for byte), and inside a slide only the paragraphs touched.
//
// Refs. A slide is named after its part: "slide3" for ppt/slides/slide3.xml (stable when slides are
// reordered); its position comes from <p:sldIdLst> of presentation.xml, never from the file number.
// A shape is "slide3:5", 5 being the id of its <p:cNvPr> (shapes of groups included; those inside
// mc:AlternateContent are not listed). A paragraph is "slide3:5:0", its rank in the shape's text
// body; in a table, "slide3:7:r1c2:0" (row and column from 0, every a:tc counted) and "slide3:7:r1c2"
// for the cell. replace_text and format take a paragraph, a cell or a whole shape.
//
// Visible text of a paragraph: the a:t of its runs (a:r) and fields (a:fld), and "\n" for a line
// break (a:br). `find` matches that text exactly and acts on every occurrence. A passage that covers
// a field (slide number, date) or a line break is refused, and no text may hold a line break, except
// set_notes (one paragraph per line). The replaced passage takes the a:rPr of the first run touched.
//
// Order. Text operations (replace_text, set_paragraph_text, insert_paragraph, delete_paragraph,
// format, set_notes) are resolved against the original file and applied first; several on one
// paragraph follow the list. Slide operations (duplicate_slide, delete_slide, move_slide) then apply
// in the order of the list, on the edited slides (a copy carries the edits). A text operation on a
// slide deleted in the same call is refused. Any failure throws "opération N (op) : …" and nothing
// is produced.
//
// Slides. duplicate_slide writes slide<max+1>.xml next to the original with the same layout and
// images (same targets), copies its notes page, and adds the content type, the relationship of
// presentation.xml, a <p:sldId> (max + 1, at least 256) right after the original and the id in the
// original's section; a slide with a chart, an OLE object, a SmartArt, a sound or a video, or any
// relationship Cortex does not know how to copy, is refused. delete_slide removes the <p:sldId>, the
// relationship, the part and its rels, its notes page, their content types, and its id from the
// sections and custom shows; media left without a user stay. It is refused for the last slide or
// when another slide links to it. move_slide reorders <p:sldIdLst>; with sections, the slide joins
// the section of the slide before it at its new place (of the one after when it becomes first), and
// an emptied section is kept.
'use strict';
const path = require('path');
const crypto = require('crypto');
const { readZip, patchZip, escXml } = require('./ooxml');
const { parseXml, raw, openTag, child, descendants, attrOf, decodeText, escText, splice, rankOf, setChildren } = require('./xml-tree');

const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const P_STRICT = 'http://purl.oclc.org/ooxml/presentationml/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_SLIDE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const CT_NOTES = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';
const TYPES = '[Content_Types].xml';
const SECTIONS_URI = '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="${P_NS}"`;

// a reason without the "opération N" prefix, added by pptxEdit
class Bad extends Error {}

// characters XML 1.0 cannot hold are dropped; line ends become \n
const cleanText = (s) => s.replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
const tEl = (s) => `<a:t>${escText(s)}</a:t>`;
const local = (name) => name.slice(name.indexOf(':') + 1);
const prefix = (name) => name.slice(0, name.indexOf(':'));
// the r:id of a tag, whatever the prefix of the relationships namespace
const relIdOf = (tag) => { const m = tag.match(/\s[\w.-]+:id\s*=\s*"([^"]*)"/); return m ? m[1] : null; };
const relPrefix = (tag) => { const m = tag.match(/\s([\w.-]+):id\s*=/); return m ? m[1] : 'r'; };
// sets (or, with null, removes) an attribute of an opening tag "<x …>" or "<x …/>", in place when present
function setAttr(tag, name, value) {
  const re = new RegExp(`\\s${name.replace(/:/g, '\\:')}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
  if (re.test(tag)) return tag.replace(re, () => (value == null ? '' : ` ${name}="${escXml(value)}"`));
  if (value == null) return tag;
  const end = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
  return `${tag.slice(0, end)} ${name}="${escXml(value)}"${tag.slice(end)}`;
}
// the opening tag of a serialized element (no '>' in the attributes of the elements it serves)
const headTag = (x) => x.slice(0, x.indexOf('>') + 1);

// ---------- DrawingML run properties: schema order of the children of a:rPr ----------
const FILLS = ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'];
const RPR_RANK = rankOf(['a:ln', ...FILLS, 'a:effectLst', 'a:effectDag', 'a:highlight', 'a:uLnTx', 'a:uLn', 'a:uFillTx', 'a:uFill',
  'a:latin', 'a:ea', 'a:cs', 'a:sym', 'a:hlinkClick', 'a:hlinkMouseOver', 'a:rtl'], ['a:extLst']);
// a copied a:rPr does not carry a link
const noLinks = (x) => (/<a:hlink/.test(x) ? setChildren(x, [['a:hlinkClick', null], ['a:hlinkMouseOver', null]], RPR_RANK, 'PowerPoint') : x);
// a:endParaRPr <-> a:rPr (same type)
const renameEl = (x, from, to) => x.replace(new RegExp(`^<${from}\\b`), `<${to}`).replace(new RegExp(`</${from}>$`), `</${to}>`);

// ---------- one paragraph (a:p) ----------
const FIELD = (type) => (type === 'slidenum' ? 'le numéro de diapo' : /^datetime/.test(type || '') ? 'la date' : `le champ ${type || ''}`.trim());
// the atoms of the visible text: runs, fields, line breaks, and anything else in the paragraph (an
// equation…) as an empty protected atom
function analyze(xml, p) {
  const atoms = [];
  let pos = 0;
  for (const k of p.children) {
    if (k.name === 'a:pPr' || k.name === 'a:endParaRPr') continue;
    let at;
    if (k.name === 'a:r' || k.name === 'a:fld') {
      const t = child(k, 'a:t');
      const text = t && !t.self ? decodeText(xml.slice(t.openEnd, t.closeStart)) : '';
      at = { node: k, kind: k.name === 'a:r' ? 'run' : 'field', t, rPr: child(k, 'a:rPr'), text,
        protect: k.name === 'a:fld' ? FIELD(attrOf(openTag(xml, k), 'type')) : null };
    } else if (k.name === 'a:br') at = { node: k, kind: 'br', rPr: child(k, 'a:rPr'), text: '\n', protect: 'un saut de ligne' };
    else at = { node: k, kind: 'other', rPr: null, text: '', protect: 'un objet inséré dans le texte' };
    at.start = pos;
    at.end = pos += at.text.length;
    atoms.push(at);
  }
  return { p, atoms, text: atoms.map((a) => a.text).join(''), pPr: child(p, 'a:pPr'), endRPr: child(p, 'a:endParaRPr') };
}
function parsePara(s) {
  const p = parseXml(s, 'PowerPoint').children[0];
  if (!p || p.name !== 'a:p') throw new Bad('paragraphe illisible');
  return analyze(s, p);
}
// an atom inside [a, b): overlapping, or an empty one strictly inside
const within = (at, a, b) => (at.start < b && at.end > a) || (at.start === at.end && at.start > a && at.start < b);
const excerpt = (t) => (t.length > 200 ? t.slice(0, 200) + '…' : t);
function positions(text, find) {
  const at = [];
  for (let k = text.indexOf(find); k >= 0; k = text.indexOf(find, k + find.length)) at.push(k);
  return at;
}
function occurrences(info, find) {
  const at = positions(info.text, find);
  if (!at.length) throw new Bad(`texte « ${find} » introuvable dans le paragraphe (son texte : « ${excerpt(info.text)} »)`);
  return at;
}
// xml added before a:endParaRPr (which stays last) or before </a:p>; or right after the opening tag
function addInside(s, info, x, atEnd) {
  const { p } = info;
  if (p.self) return openTag(s, p) + x + '</a:p>';
  if (!atEnd) return s.slice(0, p.openEnd) + x + s.slice(p.openEnd);
  const at = info.endRPr ? info.endRPr.start : p.closeStart;
  return s.slice(0, at) + x + s.slice(at);
}

// [a, b) of the visible text becomes repl, in the first run touched (so with its a:rPr)
function replaceRange(s, a, b, repl) {
  const info = parsePara(s);
  const blocked = info.atoms.find((at) => at.protect && within(at, a, b));
  if (blocked) throw new Bad(`le passage touche ${blocked.protect}, qui ne peut pas être réécrit : changez seulement le texte autour`);
  let first = true;
  const edits = info.atoms.filter((at) => at.kind === 'run' && within(at, a, b)).map((at) => {
    const head = at.text.slice(0, Math.max(0, a - at.start));
    const tail = at.text.slice(Math.min(at.text.length, b - at.start));
    const text = head + (first ? repl : '') + tail;
    first = false;
    // a run left without text goes
    return text ? [at.t.start, at.t.end, tEl(text)] : [at.node.start, at.node.end, ''];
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
  // empty paragraph: a new run, formatted like the end of the paragraph (what PowerPoint types with)
  const rPr = info.endRPr ? noLinks(renameEl(raw(s, info.endRPr), 'a:endParaRPr', 'a:rPr')) : '';
  return addInside(s, info, `<a:r>${rPr}${tEl(text)}</a:r>`, true);
}
// a new paragraph like `like`: its a:pPr (level, bullet), the a:rPr of its first run, its a:endParaRPr
function newParagraph(like, text) {
  const info = parsePara(like);
  const pPr = info.pPr ? raw(like, info.pPr) : '';
  const run = info.atoms.find((at) => at.kind === 'run' && at.rPr);
  const rPr = run ? noLinks(raw(like, run.rPr)) : info.endRPr ? noLinks(renameEl(raw(like, info.endRPr), 'a:endParaRPr', 'a:rPr')) : '';
  const end = info.endRPr ? noLinks(raw(like, info.endRPr)) : '';
  return `<a:p>${pPr}${text ? `<a:r>${rPr}${tEl(text)}</a:r>` : ''}${end}</a:p>`;
}

// ---------- formatting ----------
// (old a:rPr / a:endParaRPr xml or null, name of a new element) -> the element with the formatting
function runProps(f) {
  return (old, name = 'a:rPr') => {
    let x = old || `<${name}/>`;
    const e = [];
    if (f.color != null) e.push(...FILLS.map((n) => [n, null]), ['a:solidFill', `<a:solidFill><a:srgbClr val="${f.color}"/></a:solidFill>`]);
    if (f.font != null) {
      const font = escXml(f.font);
      e.push(['a:latin', `<a:latin typeface="${font}"/>`], ['a:cs', `<a:cs typeface="${font}"/>`]);
    }
    if (e.length) x = setChildren(x, e, RPR_RANK, 'PowerPoint');
    let head = headTag(x);
    const rest = x.slice(head.length);
    if (f.bold != null) head = setAttr(head, 'b', f.bold ? '1' : '0');
    if (f.italic != null) head = setAttr(head, 'i', f.italic ? '1' : '0');
    if (f.underline != null) head = setAttr(head, 'u', f.underline ? 'sng' : 'none');
    if (f.size != null) head = setAttr(head, 'sz', String(f.size));
    return head + rest;
  };
}
function setAlign(s, algn) {
  const info = parsePara(s);
  if (info.pPr) {
    const tag = openTag(s, info.pPr);
    const fixed = setAttr(info.pPr.self ? tag.slice(0, -1) + '/>' : tag, 'algn', algn);
    return s.slice(0, info.pPr.start) + fixed + s.slice(info.pPr.self ? info.pPr.end : info.pPr.openEnd);
  }
  return addInside(s, info, `<a:pPr algn="${algn}"/>`, false);
}
// the new formatting of an atom's a:rPr, in place or added first in the atom
const rPrEdit = (s, at, rp) => (at.rPr ? [at.rPr.start, at.rPr.end, rp(raw(s, at.rPr))] : [at.node.openEnd, at.node.openEnd, rp(null)]);
// the runs over [a, b) are cut at the boundaries; the middle pieces get the new formatting
function formatRange(s, a, b, rp) {
  const info = parsePara(s);
  const edits = [];
  for (const at of info.atoms) {
    if (at.kind === 'other' || !within(at, a, b)) continue;
    if (at.node.self) continue;
    if (at.start >= a && at.end <= b) { edits.push(rPrEdit(s, at, rp)); continue; }
    if (at.kind !== 'run') throw new Bad(`le passage coupe ${at.protect} : mettez en forme le champ entier ou seulement le texte autour`);
    const lo = Math.max(0, a - at.start), hi = Math.min(at.text.length, b - at.start);
    const rPr = at.rPr ? raw(s, at.rPr) : '';
    const open = openTag(s, at.node);
    const xml = [at.text.slice(0, lo), at.text.slice(lo, hi), at.text.slice(hi)]
      .map((t, i) => (t ? open + (i === 1 ? rp(rPr || null) : rPr) + tEl(t) + '</a:r>' : '')).join('');
    edits.push([at.node.start, at.node.end, xml]);
  }
  return splice(s, edits);
}
// every run, field and break of the paragraph, and its end mark
function formatAll(s, rp) {
  const info = parsePara(s);
  const edits = info.atoms.filter((at) => at.kind !== 'other' && !at.node.self).map((at) => rPrEdit(s, at, rp));
  if (info.endRPr) edits.push([info.endRPr.start, info.endRPr.end, rp(raw(s, info.endRPr))]);
  s = splice(s, edits);
  return info.endRPr ? s : addInside(s, parsePara(s), rp(null, 'a:endParaRPr'), true);
}
function formatPara(s, f) {
  if (f.find != null) {
    const at = occurrences(parsePara(s), f.find);
    if (f.rp) for (const k of at.reverse()) s = formatRange(s, k, k + f.find.length, f.rp);
  } else if (f.rp) s = formatAll(s, f.rp);
  return f.algn ? setAlign(s, f.algn) : s;
}

// ---------- the package: parts, relationships, content types ----------
function loadText(zip, name) {
  const buf = zip.readRaw(name);
  if (!buf) return null;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error(name + ' : encodage UTF-16 non géré');
  const xml = buf.toString('utf8');
  const enc = xml.match(/^﻿?<\?xml[^>]*?encoding\s*=\s*["']([^"']+)/);
  if (enc && !/^utf-?8$/i.test(enc[1])) throw new Error(`${name} : encodage ${enc[1]} non géré`);
  return xml;
}
const relsPath = (part) => path.posix.join(path.posix.dirname(part), '_rels', path.posix.basename(part) + '.rels');
const resolveTarget = (from, target) => (target.startsWith('/') ? target.slice(1)
  : path.posix.normalize(path.posix.join(path.posix.dirname(from), target)));
const relTarget = (from, to) => path.posix.relative(path.posix.dirname(from), to);
const REL_TAG = /<Relationship\b[^>]*?(?:\/>|>\s*<\/Relationship>)/g;

// parts are read once and kept as text; put/remove record the new state, changes() what differs
function openDeck(buf) {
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
  const deck = {
    get,
    put(name, text) { get(name); cur.set(name, text); },
    remove(name) { get(name); cur.set(name, null); },
    names() {
      const s = new Set(zip.names);
      for (const [n, t] of cur) { if (t == null) s.delete(n); else s.add(n); }
      return [...s];
    },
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
  const doc = deck.rels('').find((r) => r.type === 'officeDocument' && !r.external);
  deck.presName = doc ? doc.target : 'ppt/presentation.xml';
  const xml = get(deck.presName);
  if (xml == null) throw new Error('pas une présentation PowerPoint');
  const top = parseXml(xml, 'PowerPoint').children[0];
  const ns = top ? attrOf(openTag(xml, top), 'xmlns:p') : null;
  if (ns === P_STRICT || (top && attrOf(openTag(xml, top), 'xmlns') === P_STRICT)) throw new Error('présentation au format « PowerPoint strict » non gérée : il faut l\'enregistrer en « Présentation PowerPoint (.pptx) »');
  if (!top || top.name !== 'p:presentation' || ns !== P_NS) throw new Error(`${deck.presName} : format PowerPoint non géré (espace de noms inattendu)`);
  return deck;
}
function addRel(deck, part, type, target) {
  const name = relsPath(part);
  let xml = deck.get(name) || HEAD + `<Relationships xmlns="${PKG_RELS}"></Relationships>`;
  const ids = new Set([...xml.matchAll(/<Relationship\b[^>]*>/g)].map((m) => attrOf(m[0], 'Id')));
  let n = 1;
  for (const id of ids) { const m = /^rId(\d+)$/.exec(id || ''); if (m) n = Math.max(n, Number(m[1]) + 1); }
  while (ids.has('rId' + n)) n++;
  const id = 'rId' + n;
  const tag = `<Relationship Id="${id}" Type="${type}" Target="${escXml(target)}"/>`;
  const self = xml.match(/<Relationships\b[^>]*?\/>/);
  if (self) xml = xml.replace(self[0], self[0].slice(0, -2).trimEnd() + '>' + tag + '</Relationships>');
  else { const at = xml.lastIndexOf('</Relationships>'); xml = xml.slice(0, at) + tag + xml.slice(at); }
  deck.put(name, xml);
  return id;
}
const editRels = (xml, fn) => xml.replace(REL_TAG, (tag) => fn(tag, attrOf(tag, 'Id')));
function removeRel(deck, part, id) {
  const name = relsPath(part);
  const xml = deck.get(name);
  if (xml != null) deck.put(name, editRels(xml, (tag, rid) => (rid === id ? '' : tag)));
}
const retarget = (xml, id, target) => editRels(xml, (tag, rid) => (rid === id ? setAttr(tag.replace(/\s*\/>$/, '/>'), 'Target', target) : tag));
function addOverride(deck, name, type) {
  const xml = deck.get(TYPES);
  if (xml == null) throw new Error(TYPES + ' absent');
  const at = xml.lastIndexOf('</Types>');
  deck.put(TYPES, xml.slice(0, at) + `<Override PartName="/${escXml(name)}" ContentType="${type}"/>` + xml.slice(at));
}
function removeOverride(deck, name) {
  const xml = deck.get(TYPES);
  if (xml == null) return;
  deck.put(TYPES, xml.replace(/<Override\b[^>]*?(?:\/>|>\s*<\/Override>)/g,
    (tag) => ((attrOf(tag, 'PartName') || '').toLowerCase() === '/' + name.toLowerCase() ? '' : tag)));
}
// a part, its relationships and its content type
function removePart(deck, name) {
  deck.remove(name);
  if (deck.get(relsPath(name)) != null) deck.remove(relsPath(name));
  removeOverride(deck, name);
}
// first free "<dir>/<base><N>.xml": N itself when free, else one more than the highest
function freeName(deck, dir, base, n) {
  const re = new RegExp(`^${base}(\\d+)\\.xml$`, 'i');
  const taken = deck.names().filter((x) => path.posix.dirname(x) === dir).map((x) => re.exec(path.posix.basename(x))).filter(Boolean).map((m) => Number(m[1]));
  if (n && !taken.includes(n)) return `${dir}/${base}${n}.xml`;
  return `${dir}/${base}${Math.max(0, ...taken) + 1}.xml`;
}

// ---------- presentation.xml: slides in order, sections ----------
function presInfo(deck) {
  const xml = deck.get(deck.presName);
  const top = parseXml(xml, 'PowerPoint').children[0];
  const rels = new Map(deck.rels(deck.presName).map((r) => [r.id, r]));
  const lst = child(top, 'p:sldIdLst');
  const slides = (lst ? lst.children.filter((k) => k.name === 'p:sldId') : []).map((k) => {
    const tag = openTag(xml, k);
    const rid = relIdOf(tag);
    const rel = rid && rels.get(rid);
    if (!rel || rel.external || rel.type !== 'slide') throw new Error(`présentation abîmée : la diapo ${attrOf(tag, 'id')} n'a pas de partie`);
    return { node: k, id: Number(attrOf(tag, 'id')), rid, file: rel.target, name: path.posix.basename(rel.target).replace(/\.xml$/i, '') };
  });
  const sections = [];
  const ext = child(top, 'p:extLst');
  for (const e of ext ? ext.children : []) {
    if (e.name !== 'p:ext' || attrOf(openTag(xml, e), 'uri') !== SECTIONS_URI) continue;
    const list = e.children.find((k) => local(k.name) === 'sectionLst');
    for (const sec of list ? list.children.filter((k) => local(k.name) === 'section') : []) {
      const ids = sec.children.find((k) => local(k.name) === 'sldIdLst');
      sections.push({
        name: attrOf(openTag(xml, sec), 'name') || '',
        items: (ids ? ids.children.filter((k) => local(k.name) === 'sldId') : []).map((k) => ({ id: Number(attrOf(openTag(xml, k), 'id')), node: k })),
      });
    }
  }
  return { xml, top, slides, sections };
}
const sectionItem = (info, id) => {
  for (const sec of info.sections) { const item = sec.items.find((x) => x.id === id); if (item) return { sec, item }; }
  return null;
};

// ---------- one slide: shapes and paragraphs ----------
const SHAPES = new Set(['p:sp', 'p:graphicFrame', 'p:pic', 'p:cxnSp', 'p:contentPart']);
function loadSlide(deck, e) {
  const xml = deck.get(e.file);
  if (xml == null) throw new Error(`partie ${e.file} absente`);
  const root = parseXml(xml, 'PowerPoint');
  const top = root.children[0];
  if (!top || top.name !== 'p:sld' || attrOf(openTag(xml, top), 'xmlns:p') !== P_NS) throw new Error(`${e.file} : format PowerPoint non géré (espace de noms inattendu)`);
  const cSld = child(top, 'p:cSld');
  const tree = cSld && child(cSld, 'p:spTree');
  const shapes = [];
  const walk = (node) => {
    for (const k of node.children) {
      if (k.name === 'p:grpSp') { walk(k); continue; }
      if (!SHAPES.has(k.name)) continue;
      const nv = k.children[0];
      const c = nv && child(nv, 'p:cNvPr');
      if (!c) continue;
      const tag = openTag(xml, c);
      const sh = { id: attrOf(tag, 'id'), name: attrOf(tag, 'name') || '', kind: 'other', bullets: false, paras: [] };
      sh.ref = `${e.name}:${sh.id}`;
      if (k.name === 'p:sp') {
        const nvPr = child(nv, 'p:nvPr');
        const ph = nvPr && child(nvPr, 'p:ph');
        const tb = child(k, 'p:txBody');
        if (ph) {
          const type = attrOf(openTag(xml, ph), 'type') || 'body';
          sh.kind = type === 'title' || type === 'ctrTitle' ? 'title' : ['body', 'subTitle', 'obj'].includes(type) ? 'body' : 'text';
          sh.bullets = type === 'body' || type === 'obj';
        } else if (tb) sh.kind = 'text';
        if (tb) tb.children.filter((x) => x.name === 'a:p').forEach((p, i) => sh.paras.push({ node: p, body: tb, ref: `${sh.ref}:${i}` }));
      } else if (k.name === 'p:graphicFrame') {
        const tbl = descendants(k, 'a:tbl')[0];
        if (tbl) {
          sh.kind = 'table';
          tbl.children.filter((x) => x.name === 'a:tr').forEach((tr, r) => tr.children.filter((x) => x.name === 'a:tc').forEach((tc, c) => {
            const tb = child(tc, 'a:txBody');
            const cell = `r${r}c${c}`;
            if (tb) tb.children.filter((x) => x.name === 'a:p').forEach((p, i) => sh.paras.push({ node: p, body: tb, cell, ref: `${sh.ref}:${cell}:${i}` }));
          }));
        }
      }
      shapes.push(sh);
    }
  };
  if (tree) walk(tree);
  const show = attrOf(openTag(xml, top), 'show');
  return { name: e.name, file: e.file, xml, shapes, hidden: show === '0' || show === 'false' };
}

const on = (v) => !/^(0|false|off)$/i.test(v);
function runView(xml, rPr) {
  const props = {};
  if (!rPr) return props;
  const tag = openTag(xml, rPr);
  const b = attrOf(tag, 'b'), i = attrOf(tag, 'i'), u = attrOf(tag, 'u'), sz = attrOf(tag, 'sz');
  if (b != null) props.bold = on(b);
  if (i != null) props.italic = on(i);
  if (u != null) props.underline = u !== 'none';
  const fill = child(rPr, 'a:solidFill');
  const rgb = fill && child(fill, 'a:srgbClr');
  if (rgb) props.color = (attrOf(openTag(xml, rgb), 'val') || '').toUpperCase();
  if (Number(sz)) props.size = Number(sz) / 100;
  const latin = child(rPr, 'a:latin');
  const font = latin && attrOf(openTag(xml, latin), 'typeface');
  if (font && !font.startsWith('+')) props.font = font;
  return props;
}
function describePara(xml, sh, para) {
  const info = analyze(xml, para.node);
  const pTag = info.pPr ? openTag(xml, info.pPr) : '';
  const out = { ref: para.ref, text: info.text, level: Number(attrOf(pTag, 'lvl')) || 0 };
  const bu = info.pPr ? info.pPr.children.map((k) => k.name) : [];
  const bullet = bu.some((n) => ['a:buChar', 'a:buAutoNum', 'a:buBlip'].includes(n)) ? true : bu.includes('a:buNone') ? false : sh.bullets;
  if (bullet && info.text) out.bullet = true;
  const runs = [];
  for (const at of info.atoms) {
    if (!at.text) continue;
    const props = runView(xml, at.rPr);
    // neighbours with the same visible formatting are one run for the reader
    const last = runs[runs.length - 1];
    if (last && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ text: '', ...props })) last.text += at.text;
    else runs.push({ text: at.text, ...props });
  }
  out.runs = runs;
  return out;
}

// ---------- notes ----------
function notesBody(xml, top) {
  return descendants(top, 'p:sp').find((sp) => {
    const nv = child(sp, 'p:nvSpPr');
    const nvPr = nv && child(nv, 'p:nvPr');
    const ph = nvPr && child(nvPr, 'p:ph');
    return ph && attrOf(openTag(xml, ph), 'type') === 'body';
  }) || null;
}
function notesText(deck, slideFile) {
  const rel = deck.rels(slideFile).find((r) => r.type === 'notesSlide' && !r.external);
  const xml = rel && deck.get(rel.target);
  if (!xml) return null;
  const top = parseXml(xml, 'PowerPoint').children[0];
  const sp = top && notesBody(xml, top);
  const tb = sp && child(sp, 'p:txBody');
  if (!tb) return null;
  const text = tb.children.filter((k) => k.name === 'a:p').map((p) => analyze(xml, p).text).join('\n');
  return text.trim() ? text : null;
}
const notesParas = (lines, rPr) => lines.map((l) => (l ? `<a:p><a:r>${rPr}${tEl(l)}</a:r></a:p>`
  : rPr ? `<a:p>${renameEl(rPr, 'a:rPr', 'a:endParaRPr')}</a:p>` : '<a:p/>')).join('');
function setNotes(deck, e, text) {
  const lines = text.split('\n');
  const rel = deck.rels(e.file).find((r) => r.type === 'notesSlide' && !r.external);
  if (rel) {
    const xml = deck.get(rel.target);
    if (xml == null) throw new Bad(`page de notes ${rel.target} absente`);
    const top = parseXml(xml, 'PowerPoint').children[0];
    const sp = top && notesBody(xml, top);
    if (!sp) throw new Bad('la page de notes de cette diapo n\'a pas de zone de notes : écrivez la note dans PowerPoint');
    const tb = child(sp, 'p:txBody');
    const paras = tb ? tb.children.filter((k) => k.name === 'a:p') : [];
    const firstRun = paras.flatMap((p) => p.children.filter((k) => k.name === 'a:r' && child(k, 'a:rPr')))[0];
    const body = notesParas(lines, firstRun ? noLinks(raw(xml, child(firstRun, 'a:rPr'))) : '');
    let edit;
    if (paras.length) edit = [paras[0].start, paras[paras.length - 1].end, body];
    else if (tb) {
      const after = child(tb, 'a:lstStyle') || child(tb, 'a:bodyPr');
      const at = after ? after.end : tb.openEnd;
      edit = [at, at, body];
    } else {
      const after = child(sp, 'p:style') || child(sp, 'p:spPr') || child(sp, 'p:nvSpPr');
      edit = [after.end, after.end, `<p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody>`];
    }
    deck.put(rel.target, splice(xml, [edit]));
    return;
  }
  if (!text.trim()) return;
  const master = deck.rels(deck.presName).find((r) => r.type === 'notesMaster' && !r.external);
  if (!master || deck.get(master.target) == null) throw new Bad('la présentation n\'a pas de masque des pages de notes (notesMaster) : ajoutez une première note dans PowerPoint');
  const num = Number((path.posix.basename(e.file).match(/(\d+)\.xml$/i) || [])[1]) || 0;
  const file = freeName(deck, path.posix.join(path.posix.dirname(path.posix.dirname(master.target)), 'notesSlides'), 'notesSlide', num);
  deck.put(file, HEAD + `<p:notes ${NS}><p:cSld><p:spTree>`
    + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    + '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Espace réservé de l\'image des diapositives 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>'
    + '<p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
    + '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Espace réservé des notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
    + `<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notesParas(lines, '')}</p:txBody></p:sp>`
    + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>');
  deck.put(relsPath(file), HEAD + `<Relationships xmlns="${PKG_RELS}">`
    + `<Relationship Id="rId1" Type="${REL}notesMaster" Target="${escXml(relTarget(file, master.target))}"/>`
    + `<Relationship Id="rId2" Type="${REL}slide" Target="${escXml(relTarget(file, e.file))}"/></Relationships>`);
  addOverride(deck, file, CT_NOTES);
  addRel(deck, e.file, REL + 'notesSlide', relTarget(e.file, file));
}

// ---------- slide operations ----------
const NO_COPY = {
  chart: 'un graphique', chartEx: 'un graphique', oleObject: 'un objet OLE', package: 'un objet incorporé',
  diagramData: 'un SmartArt', diagramLayout: 'un SmartArt', diagramQuickStyle: 'un SmartArt', diagramColors: 'un SmartArt', diagramDrawing: 'un SmartArt',
  audio: 'un son', video: 'une vidéo', media: 'un média',
};
const MARKS = [
  [/drawingml\/2006\/chart|<c:chart\b/, 'un graphique'], [/<p:oleObj\b/, 'un objet OLE'], [/drawingml\/2006\/diagram|<dgm:relIds\b/, 'un SmartArt'],
  [/<a:(?:videoFile|audioFile|wavAudioFile|quickTimeFile|audioCd)\b|<p14:media\b/, 'un son ou une vidéo'],
];
const DUPLICATE = 'duplique cette diapo dans PowerPoint';
function checkCopyable(xml, rels, safe, what) {
  for (const r of rels) if (NO_COPY[r.type]) throw new Bad(`${what} contient ${NO_COPY[r.type]} : ${DUPLICATE}`);
  for (const [re, label] of MARKS) if (re.test(xml)) throw new Bad(`${what} contient ${label} : ${DUPLICATE}`);
  for (const r of rels) if (!safe.has(r.type)) throw new Bad(`${what} contient un élément que Cortex ne sait pas copier (${r.type}) : ${DUPLICATE}`);
}
const SLIDE_SAFE = new Set(['slideLayout', 'image', 'hyperlink', 'slide', 'notesSlide']);
const NOTES_SAFE = new Set(['notesMaster', 'slide', 'image', 'hyperlink']);
// p14:creationId identifies a slide for co-authoring: a copy gets its own
const newCreationId = (xml) => xml.replace(/(<p14:creationId\b[^>]*?\bval=")(\d+)(")/, (_, a, v, c) => a + crypto.randomInt(1, 2 ** 32 - 1) + c);

function duplicateSlide(deck, info, e) {
  const xml = deck.get(e.file);
  const rels = deck.rels(e.file);
  checkCopyable(xml, rels, SLIDE_SAFE, 'la diapo');
  const notesRel = rels.find((r) => r.type === 'notesSlide' && !r.external);
  const notesXml = notesRel && deck.get(notesRel.target);
  const notesRels = notesRel ? deck.rels(notesRel.target) : [];
  if (notesXml != null && notesRel) checkCopyable(notesXml, notesRels, NOTES_SAFE, 'sa page de notes');
  const id = Math.max(255, ...info.slides.map((x) => x.id)) + 1;
  if (id >= 2147483648) throw new Bad('plus d\'identifiant de diapo libre');
  const file = freeName(deck, path.posix.dirname(e.file), 'slide', 0);
  let relsXml = deck.get(relsPath(e.file));
  if (notesXml != null && notesRel) {
    const nfile = freeName(deck, path.posix.dirname(notesRel.target), 'notesSlide', Number(file.match(/(\d+)\.xml$/)[1]));
    deck.put(nfile, notesXml);
    let nr = deck.get(relsPath(notesRel.target));
    if (nr != null) {
      for (const r of notesRels) if (r.type === 'slide' && !r.external && r.target === e.file) nr = retarget(nr, r.id, relTarget(nfile, file));
      deck.put(relsPath(nfile), nr);
    }
    addOverride(deck, nfile, CT_NOTES);
    relsXml = retarget(relsXml, notesRel.id, relTarget(file, nfile));
  }
  deck.put(file, newCreationId(xml));
  if (relsXml != null) deck.put(relsPath(file), relsXml);
  addOverride(deck, file, CT_SLIDE);
  const rid = addRel(deck, deck.presName, REL + 'slide', relTarget(deck.presName, file));
  const edits = [[e.node.end, e.node.end, `<p:sldId id="${id}" ${relPrefix(openTag(info.xml, e.node))}:id="${rid}"/>`]];
  const at = sectionItem(info, e.id);
  if (at) edits.push([at.item.node.end, at.item.node.end, `<${prefix(at.item.node.name)}:sldId id="${id}"/>`]);
  deck.put(deck.presName, splice(info.xml, edits));
}

function deleteSlide(deck, info, e) {
  if (info.slides.length <= 1) throw new Bad('c\'est la dernière diapo de la présentation, qui doit en garder au moins une');
  for (const o of info.slides) {
    if (o === e) continue;
    if (deck.rels(o.file).some((r) => r.type === 'slide' && !r.external && r.target === e.file)) {
      throw new Bad(`la diapo ${o.name} a un lien vers cette diapo : retirez d'abord ce lien`);
    }
  }
  const edits = [[e.node.start, e.node.end, '']];
  for (const sec of info.sections) for (const it of sec.items) if (it.id === e.id) edits.push([it.node.start, it.node.end, '']);
  const shows = child(info.top, 'p:custShowLst');
  if (shows) for (const s of descendants(shows, 'p:sld')) if (relIdOf(openTag(info.xml, s)) === e.rid) edits.push([s.start, s.end, '']);
  deck.put(deck.presName, splice(info.xml, edits));
  removeRel(deck, deck.presName, e.rid);
  // the outline view may list the slides by relationship
  const view = deck.rels(deck.presName).find((r) => r.type === 'viewProps' && !r.external);
  const vx = view && deck.get(view.target);
  if (vx) deck.put(view.target, vx.replace(/<p:sld\b[^>]*?(?:\/>|>[\s\S]*?<\/p:sld>)/g, (tag) => (relIdOf(headTag(tag)) === e.rid ? '' : tag)));
  for (const r of deck.rels(e.file)) if (r.type === 'notesSlide' && !r.external && deck.get(r.target) != null) removePart(deck, r.target);
  removePart(deck, e.file);
}

function moveSlide(deck, info, e, to) {
  const count = info.slides.length;
  if (!Number.isInteger(to) || to < 1 || to > count) throw new Bad(`position « ${to} » invalide : un nombre entier de 1 à ${count}`);
  if (info.slides.indexOf(e) === to - 1) return;
  const order = info.slides.filter((x) => x !== e);
  order.splice(to - 1, 0, e);
  const first = info.slides[0].node, last = info.slides[count - 1].node;
  deck.put(deck.presName, splice(info.xml, [[first.start, last.end, order.map((x) => raw(info.xml, x.node)).join('')]]));
  if (!info.sections.length) return;
  let p = presInfo(deck);
  const cur = sectionItem(p, e.id);
  if (cur) {
    deck.put(deck.presName, splice(p.xml, [[cur.item.node.start, cur.item.node.end, '']]));
    p = presInfo(deck);
  }
  const next = to > 1 ? order[to - 2] : order[1];
  const at = sectionItem(p, next.id);
  if (!at) return;
  const pos = to > 1 ? at.item.node.end : at.item.node.start;
  deck.put(deck.presName, splice(p.xml, [[pos, pos, `<${prefix(at.item.node.name)}:sldId id="${e.id}"/>`]]));
}

// ---------- outline ----------
/** the slides in presentation order, with their shapes, paragraphs, notes and section */
function pptxOutline(buf) {
  const deck = openDeck(buf);
  const info = presInfo(deck);
  return {
    slides: info.slides.map((e, k) => {
      const sm = loadSlide(deck, e);
      const out = { slide: e.name, index: k + 1 };
      if (sm.hidden) out.hidden = true;
      const at = sectionItem(info, e.id);
      if (at) out.section = at.sec.name;
      out.shapes = sm.shapes.map((sh) => ({ ref: sh.ref, name: sh.name, kind: sh.kind, paragraphs: sh.paras.map((p) => describePara(sm.xml, sh, p)) }));
      out.notes = notesText(deck, e.file);
      return out;
    }),
  };
}

// ---------- edit ----------
const TEXT_OPS = ['replace_text', 'set_paragraph_text', 'insert_paragraph', 'delete_paragraph', 'format', 'set_notes'];
const SLIDE_OPS = ['duplicate_slide', 'delete_slide', 'move_slide'];
const ALIGN = { left: 'l', center: 'ctr', right: 'r', justify: 'just' };
const REF_RE = /^([^:\s]+):(\d+)(?::(r\d+c\d+))?(?::(\d+))?$/;

function formatOf(op, str) {
  const f = { find: op.find != null ? str(op.find, 'find', true) : null, rp: null, algn: null };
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
    if (typeof op.size !== 'number' || !Number.isFinite(op.size) || op.size < 1 || op.size > 4000) throw new Bad(`taille « ${op.size} » invalide : un nombre de points entre 1 et 4000, par ex. 18`);
    run.size = Math.round(op.size * 100); // sz is in hundredths of a point
  }
  if (op.font != null) {
    const font = typeof op.font === 'string' ? cleanText(op.font).trim() : '';
    if (!font || font.length > 100 || /[\t\n]/.test(font)) throw new Bad(`police « ${op.font} » invalide`);
    run.font = font;
  }
  if (op.align != null) {
    if (!Object.prototype.hasOwnProperty.call(ALIGN, op.align)) throw new Bad(`alignement « ${op.align} » invalide : left, center, right ou justify`);
    f.algn = ALIGN[op.align];
  }
  if (Object.keys(run).length) f.rp = runProps(run);
  if (!f.rp && !f.algn) throw new Bad('aucune mise en forme demandée (bold, italic, underline, color, size, font, align)');
  return f;
}

/** applies the operations -> the new .pptx; throws "opération N (op) : …" and writes nothing on failure */
function pptxEdit(buf, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('aucune opération à appliquer');
  const deck = openDeck(buf);
  const info0 = presInfo(deck);
  const byName = new Map(info0.slides.map((e) => [e.name, e]));
  const models = new Map();
  const model = (e) => {
    if (!models.has(e.name)) models.set(e.name, loadSlide(deck, e));
    return models.get(e.name);
  };
  const states = new Map(); // a:p node -> what happens to it
  const stateOf = (sm, para) => {
    if (!states.has(para.node)) states.set(para.node, { sm, para, steps: [], before: [], after: [], deletedBy: 0 });
    return states.get(para.node);
  };
  const counters = []; // replace_text / format with find on several paragraphs: found somewhere
  const touched = []; // text operations: { n, name, slide }
  const notes = [];
  const slideOps = [];
  const deletes = new Map(); // slide name -> first delete_slide of the list

  const str = (v, field, nonEmpty, lines) => {
    if (typeof v !== 'string') throw new Bad(`« ${field} » doit être un texte`);
    const s = cleanText(v);
    if (nonEmpty && !s) throw new Bad(`« ${field} » est vide`);
    if (!lines && s.includes('\n')) throw new Bad(`« ${field} » ne peut pas contenir de saut de ligne : un paragraphe par ligne, avec insert_paragraph`);
    return s;
  };
  const slideArg = (v) => {
    if (typeof v !== 'string' || !v) throw new Bad('« slide » doit être le nom d\'une diapo du plan, par ex. « slide3 »');
    return v;
  };
  const listSlides = () => [...byName.keys()].join(', ');
  const resolve = (ref) => {
    const m = typeof ref === 'string' && REF_RE.exec(ref);
    if (!m) throw new Bad(`ref « ${ref} » invalide : attendu un repère du plan, par ex. « slide3:5:0 » (paragraphe) ou « slide3:5 » (forme)`);
    const e = byName.get(m[1]);
    if (!e) throw new Bad(`ref « ${ref} » : diapo ${m[1]} introuvable ; diapos : ${listSlides()}`);
    const sm = model(e);
    const found = sm.shapes.filter((s) => s.id === m[2]);
    if (!found.length) throw new Bad(`forme ${m[1]}:${m[2]} introuvable ; formes de la diapo : ${sm.shapes.map((s) => s.ref).join(', ') || 'aucune'}`);
    if (found.length > 1) throw new Bad(`plusieurs formes portent l'identifiant ${m[2]} sur ${m[1]} : non modifiable`);
    const sh = found[0];
    let paras = sh.paras;
    if (m[3]) {
      paras = paras.filter((p) => p.cell === m[3]);
      if (!paras.length) throw new Bad(`cellule ${m[3]} introuvable dans ${sh.ref}`);
    } else if (sh.kind === 'table' && m[4] != null) throw new Bad(`${sh.ref} est un tableau : indiquez la cellule, par ex. « ${sh.ref}:r0c0:0 »`);
    if (m[4] == null) return { sm, sh, paras, single: null };
    const para = paras[Number(m[4])];
    if (!para) throw new Bad(`paragraphe ${ref} introuvable (${paras.length} paragraphe(s) à cet endroit)`);
    return { sm, sh, paras: [para], single: para };
  };

  ops.forEach((op, k) => {
    const n = k + 1;
    const name = op && typeof op.op === 'string' ? op.op : '?';
    try {
      if (!TEXT_OPS.includes(name) && !SLIDE_OPS.includes(name)) throw new Bad(`opération inconnue (attendu : ${[...TEXT_OPS, ...SLIDE_OPS].join(', ')})`);
      if (SLIDE_OPS.includes(name)) {
        const slide = slideArg(op.slide);
        if (name === 'move_slide' && !(Number.isInteger(op.to) && op.to >= 1)) throw new Bad(`position « ${op.to} » invalide : un nombre entier à partir de 1`);
        if (name === 'delete_slide' && !deletes.has(slide)) deletes.set(slide, n);
        slideOps.push({ n, name, op, slide });
        return;
      }
      if (name === 'set_notes') {
        const slide = slideArg(op.slide);
        const e = byName.get(slide);
        if (!e) throw new Bad(`diapo « ${slide} » introuvable ; diapos : ${listSlides()}`);
        notes.push({ n, name, e, text: str(op.text, 'text', false, true) });
        touched.push({ n, name, slide });
        return;
      }
      const t = resolve(op.ref);
      touched.push({ n, name, slide: t.sm.name });
      const step = (para, fn) => {
        const st = stateOf(t.sm, para);
        if (st.deletedBy) throw new Bad(`le paragraphe ${para.ref} a été supprimé par l'opération ${st.deletedBy}`);
        st.steps.push({ n, name, fn });
      };
      const needPara = () => {
        if (!t.single) throw new Bad(`ref « ${op.ref} » désigne une forme ou une cellule : cette opération attend un paragraphe, par ex. « ${t.paras[0] ? t.paras[0].ref : t.sh.ref + ':0'} »`);
        return t.single;
      };
      // on several paragraphs, a find must hit at least one of them
      const each = (find, fn) => {
        if (t.single) return step(t.single, fn);
        const counter = { n, name, ref: op.ref, find, hits: 0 };
        if (find != null) counters.push(counter);
        for (const para of t.paras) {
          if (stateOf(t.sm, para).deletedBy) continue;
          step(para, (s) => {
            if (find != null) {
              const c = positions(parsePara(s).text, find).length;
              if (!c) return s;
              counter.hits += c;
            }
            return fn(s);
          });
        }
      };
      if (name === 'replace_text') {
        const find = str(op.find, 'find', true), repl = str(op.replace, 'replace');
        each(find, (s) => replaceAll(s, find, repl));
      } else if (name === 'format') {
        const f = formatOf(op, str);
        each(f.find, (s) => formatPara(s, f));
      } else if (name === 'set_paragraph_text') {
        const para = needPara();
        const text = str(op.text, 'text');
        step(para, (s) => setText(s, text));
      } else if (name === 'insert_paragraph') {
        const para = needPara();
        if (op.position !== 'before' && op.position !== 'after') throw new Bad(`position « ${op.position} » invalide : before ou after`);
        const text = str(op.text, 'text');
        const st = stateOf(t.sm, para);
        if (st.deletedBy) throw new Bad(`le paragraphe ${para.ref} a été supprimé par l'opération ${st.deletedBy}`);
        st[op.position].push(newParagraph(raw(t.sm.xml, para.node), text));
      } else {
        const para = needPara();
        step(para, () => '');
        stateOf(t.sm, para).deletedBy = n;
      }
    } catch (e) {
      throw new Error(`opération ${n} (${name}) : ${e.message}`);
    }
  });

  for (const t of touched) {
    const by = deletes.get(t.slide);
    if (by) throw new Error(`opération ${t.n} (${t.name}) : la diapo ${t.slide} est supprimée par l'opération ${by}`);
  }

  // a text body keeps at least one paragraph
  for (const sm of models.values()) {
    for (const sh of sm.shapes) {
      const bodies = new Map();
      for (const para of sh.paras) {
        if (!bodies.has(para.body)) bodies.set(para.body, []);
        bodies.get(para.body).push(para);
      }
      for (const paras of bodies.values()) {
        let left = 0, by = 0;
        for (const para of paras) {
          const st = states.get(para.node);
          if (!st) { left++; continue; }
          left += st.before.length + st.after.length + (st.deletedBy ? 0 : 1);
          by = Math.max(by, st.deletedBy);
        }
        if (!left) {
          const where = paras[0].cell ? `de la cellule ${sh.ref}:${paras[0].cell}` : `de la forme ${sh.ref}`;
          throw new Error(`opération ${by} (delete_paragraph) : c'est le dernier paragraphe ${where}, qui doit en garder un ; videz plutôt son texte avec set_paragraph_text`);
        }
      }
    }
  }

  // the slides' text
  for (const sm of models.values()) {
    const list = [...states.values()].filter((st) => st.sm === sm);
    if (!list.length) continue;
    const edits = list.map((st) => {
      let cur = raw(sm.xml, st.para.node);
      for (const s of st.steps) {
        try {
          cur = s.fn(cur);
        } catch (e) {
          throw new Error(`opération ${s.n} (${s.name}) : ${e.message}`);
        }
      }
      return [st.para.node.start, st.para.node.end, st.before.join('') + cur + st.after.join('')];
    });
    deck.put(sm.file, splice(sm.xml, edits));
  }
  for (const c of counters) {
    if (!c.hits) throw new Error(`opération ${c.n} (${c.name}) : texte « ${c.find} » introuvable dans ${c.ref}`);
  }
  for (const x of notes) {
    try {
      setNotes(deck, x.e, x.text);
    } catch (e) {
      throw new Error(`opération ${x.n} (${x.name}) : ${e.message}`);
    }
  }

  // the slides themselves, in the order of the list
  const gone = new Map();
  for (const s of slideOps) {
    try {
      const info = presInfo(deck);
      const e = info.slides.find((x) => x.name === s.slide);
      if (!e) {
        const by = gone.get(s.slide);
        throw new Bad(by ? `la diapo ${s.slide} est supprimée par l'opération ${by}` : `diapo « ${s.slide} » introuvable ; diapos : ${info.slides.map((x) => x.name).join(', ')}`);
      }
      if (s.name === 'duplicate_slide') duplicateSlide(deck, info, e);
      else if (s.name === 'delete_slide') { deleteSlide(deck, info, e); gone.set(s.slide, s.n); }
      else moveSlide(deck, info, e, s.op.to);
    } catch (e) {
      throw new Error(`opération ${s.n} (${s.name}) : ${e.message}`);
    }
  }

  const changes = deck.changes();
  // never write a part that would not read back
  for (const [name, text] of changes) if (text != null) parseXml(text, 'PowerPoint (' + name + ')');
  return patchZip(buf, changes);
}

module.exports = { pptxOutline, pptxEdit };
