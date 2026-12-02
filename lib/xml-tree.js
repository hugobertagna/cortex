'use strict';
// A small XML tree with offsets (no text nodes, no namespaces), shared by the Word, Excel and PowerPoint
// edit engines.

// ---------- a small XML tree with offsets (no text nodes, no namespaces) ----------
const NAME_RE = /[^\s/>]+/y;
function parseXml(xml, what) {
  const root = { name: '#root', children: [], start: 0, end: xml.length, parent: null };
  const stack = [root];
  const fail = () => new Error('XML illisible dans le document ' + (what || 'Word'));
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
      else throw new Error('document ' + (what || 'Word') + ' non géré (DOCTYPE)');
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
// replaces [start, end) ranges (from the same original string), refusing overlaps
function splice(s, edits) {
  edits.sort((a, b) => b[0] - a[0]);
  let limit = Infinity;
  for (const [start, end, str] of edits) {
    if (end > limit) throw new Error('passage pris dans une structure imbriquée : non modifiable');
    s = s.slice(0, start) + str + s.slice(end);
    limit = start;
  }
  return s;
}

// children order helper: known names in order, then other-namespace extensions, then the trailing records
const rankOf = (list, last) => {
  const m = new Map(list.map((n, k) => [n, k]));
  last.forEach((n, k) => m.set(n, 1001 + k));
  return (name) => (m.has(name) ? m.get(name) : name.startsWith('w:') ? -1 : 1000);
};
// sets children of a properties element (w:rPr / w:pPr): entries [name, xml | null | (old) => xml|null]
// what: the format named in an error ('Excel', 'PowerPoint'; Word by default), as in parseXml
function setChildren(elXml, entries, rank, what) {
  const el = parseXml(elXml, what).children[0];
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

module.exports = { parseXml, raw, openTag, child, descendants, ancestor, attrOf, decodeText, escText, splice, rankOf, setChildren };
