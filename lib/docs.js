// Text of office documents, so they join the brain like PDFs: Word (.docx), Excel (.xlsx),
// PowerPoint (.pptx), LibreOffice (.odt/.ods/.odp) and plain text (.txt/.csv).
// Office files are zip archives of XML: read with Node's zlib, no extra dependency.
// Old binary formats (.doc/.xls/.ppt) are not supported.
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const DOC_EXT = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.txt', '.csv']);
const MAX_DOC_BYTES = 40 * 1024 * 1024;
const MAX_TEXT_BYTES = 8 * 1024 * 1024; // .txt / .csv
const MAX_CHARS = 600000; // text kept per document
const MAX_ROWS = 3000; // per sheet
const MAX_COLS = 60;

const ext = (file) => (String(file).match(/\.[^./\\]+$/) || [''])[0].toLowerCase();
const isDoc = (file) => DOC_EXT.has(ext(file));

// ---------- minimal zip reader (central directory; stored or deflated entries) ----------
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('fichier abîmé ou pas un document Office');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let k = 0; k < count && p + 46 <= buf.length; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    entries.set(name, { method, csize, local, encrypted: (flags & 1) === 1 });
    p += 46 + nlen + xlen + clen;
  }
  const read = (name) => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.encrypted) throw new Error('document protégé par mot de passe');
    const lp = e.local;
    const start = lp + 30 + buf.readUInt16LE(lp + 26) + buf.readUInt16LE(lp + 28);
    const data = buf.subarray(start, start + e.csize);
    if (e.method === 0) return data.toString('utf8');
    if (e.method === 8) return zlib.inflateRawSync(data).toString('utf8');
    throw new Error('compression non gérée');
  };
  return { names: [...entries.keys()], read };
}

// ---------- XML helpers ----------
const decode = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|amp|quot|apos));/gi, (_, d, h, n) => (
  d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[n.toLowerCase()]));
const stripTags = (s) => decode(s.replace(/<[^>]+>/g, ''));
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`)); return m ? decode(m[1]) : null; };
const tidy = (s) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// ---------- Word ----------
function docxText(zip) {
  const xml = zip.read('word/document.xml');
  if (xml == null) throw new Error('pas de texte Word');
  const out = [];
  const body = xml.replace(/<w:(?:tab|ptab)\b[^>]*\/>/g, '\t').replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    // a table row becomes one line: "cell | cell | cell"
    .replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (row) => {
      const cells = [...row.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((c) => [...c[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(' ').trim());
      return cells.some(Boolean) ? `<w:p><w:r><w:t>${cells.join(' | ')}</w:t></w:r></w:p>` : '';
    });
  for (const m of body.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g)) {
    const p = m[1] || '';
    const text = [...p.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|(\t|\n)/g)].map((t) => (t[1] != null ? decode(t[1]) : t[2])).join('');
    const style = (p.match(/<w:pStyle\s+w:val="([^"]+)"/) || [])[1] || '';
    const level = (style.match(/^(?:heading|titre|title)\s*(\d)?$/i) || [])[1];
    const isTitle = /^(?:heading|titre)\s*\d$/i.test(style) || /^title$/i.test(style);
    const isList = /<w:numPr>/.test(p) || /^(?:list|liste)/i.test(style);
    if (!text.trim()) { out.push(''); continue; }
    out.push(isTitle ? '#'.repeat(Math.min(Number(level) || 1, 6)) + ' ' + text.trim() : isList ? '- ' + text.trim() : text);
  }
  return tidy(out.join('\n'));
}

// ---------- PowerPoint ----------
function pptxText(zip) {
  const num = (n) => Number((n.match(/(\d+)\.xml$/) || [])[1] || 0);
  const slides = zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  if (!slides.length) throw new Error('pas de diapositive');
  const paras = (xml) => [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
    .map((m) => [...m[1].replace(/<a:br\b[^>]*\/>/g, '<a:t>\n</a:t>').matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => decode(t[1])).join(''))
    .filter((t) => t.trim());
  const parts = [];
  for (const s of slides) {
    const n = num(s);
    const lines = paras(zip.read(s) || '');
    const notesXml = zip.read(`ppt/notesSlides/notesSlide${n}.xml`);
    // speaker notes: skip the slide number placeholder
    const notes = notesXml ? paras(notesXml).filter((t) => !/^\d+$/.test(t.trim())) : [];
    parts.push(`--- diapo ${n} ---\n` + (lines.length ? `## ${lines[0]}\n` + lines.slice(1).join('\n') : '') + (notes.length ? `\nNotes : ${notes.join(' ')}` : ''));
  }
  return tidy(parts.join('\n\n'));
}

// ---------- Excel ----------
function colIndex(ref) {
  const letters = (ref.match(/^[A-Z]+/) || ['A'])[0];
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}
function xlsxText(zip) {
  const shared = [];
  const sst = zip.read('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push([...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join(''));
  const wb = zip.read('xl/workbook.xml') || '';
  const rels = zip.read('xl/_rels/workbook.xml.rels') || '';
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const sheets = [...wb.matchAll(/<sheet\b[^>]*\/?>/g)].map((m) => {
    let t = target.get(attr(m[0], 'r:id')) || '';
    t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    return { name: attr(m[0], 'name') || 'Feuille', file: t };
  });
  if (!sheets.length) throw new Error('pas de feuille');
  const parts = [];
  for (const sh of sheets) {
    const xml = zip.read(sh.file);
    if (!xml) continue;
    const rows = [];
    let more = 0;
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= MAX_ROWS) { more++; continue; }
      const cells = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], 'r') || '';
        const type = attr(c[1], 't');
        const inner = c[2] || '';
        let v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (type === 's') v = shared[Number(v)];
        else if (type === 'inlineStr') v = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join('');
        else if (type === 'b') v = v === '1' ? 'VRAI' : 'FAUX';
        else if (v != null) v = decode(v);
        if (v == null || v === '') continue;
        const i = ref ? colIndex(ref) : cells.length;
        if (i < MAX_COLS) cells[i] = String(v).replace(/[\t\n\r]+/g, ' ');
      }
      if (cells.length) rows.push(Array.from(cells, (x) => x ?? '').join('\t'));
    }
    parts.push(`--- feuille ${sh.name} ---\n` + rows.join('\n') + (more ? `\n[… ${more} lignes de plus non lues]` : ''));
  }
  return tidy(parts.join('\n\n'));
}

// ---------- LibreOffice (OpenDocument) ----------
function odfText(zip, kind) {
  let xml = zip.read('content.xml');
  if (xml == null) throw new Error('pas de contenu OpenDocument');
  xml = xml.replace(/<text:tab\b[^>]*\/>/g, '\t').replace(/<text:line-break\b[^>]*\/>/g, '\n')
    .replace(/<text:s\b([^>]*)\/>/g, (_, a) => ' '.repeat(Math.min(Number(attr(a, 'text:c')) || 1, 20)));
  if (kind === '.ods') {
    const parts = [];
    for (const t of xml.matchAll(/<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/g)) {
      const rows = [];
      for (const r of t[2].matchAll(/<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/g)) {
        if (rows.length >= MAX_ROWS) break;
        const cells = [];
        for (const c of r[1].matchAll(/<table:(?:covered-)?table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
          const rep = Math.min(Number(attr(c[1], 'table:number-columns-repeated')) || 1, MAX_COLS);
          const v = [...(c[2] || '').matchAll(/<text:p\b[^>]*>([\s\S]*?)<\/text:p>/g)].map((p) => stripTags(p[1])).join(' ');
          for (let k = 0; k < rep && cells.length < MAX_COLS; k++) cells.push(v);
        }
        while (cells.length && !cells[cells.length - 1]) cells.pop(); // repeated empty cells to the edge of the sheet
        if (cells.length) rows.push(cells.join('\t'));
      }
      parts.push(`--- feuille ${attr(t[1], 'table:name') || 'Feuille'} ---\n` + rows.join('\n'));
    }
    return tidy(parts.join('\n\n'));
  }
  const lines = [];
  const pages = kind === '.odp' ? [...xml.matchAll(/<draw:page\b[^>]*>([\s\S]*?)<\/draw:page>/g)].map((m) => m[1]) : [xml];
  pages.forEach((page, i) => {
    if (kind === '.odp') lines.push(`--- diapo ${i + 1} ---`);
    for (const m of page.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/g)) {
      const t = stripTags(m[3]);
      if (!t.trim()) { lines.push(''); continue; }
      lines.push(m[1] === 'h' ? '#'.repeat(Math.min(Number(attr(m[2], 'text:outline-level')) || 1, 6)) + ' ' + t.trim() : t);
    }
  });
  return tidy(lines.join('\n'));
}

// ---------- plain text ----------
function plainText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  if (/�/.test(s.slice(0, 4000))) s = buf.toString('latin1'); // old Windows files (ANSI)
  return s;
}

/** -> { text } ; throws a short French message when the file can't be read */
function extractDoc(file) {
  const e = ext(file);
  const st = fs.statSync(file);
  if (e === '.txt' || e === '.csv') {
    if (st.size > MAX_TEXT_BYTES) throw new Error('fichier texte trop gros');
    const text = plainText(fs.readFileSync(file));
    return { text: text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '\n[… texte coupé]' : text };
  }
  if (st.size > MAX_DOC_BYTES) throw new Error('document trop gros');
  const zip = readZip(fs.readFileSync(file));
  let text;
  if (e === '.docx') text = docxText(zip);
  else if (e === '.pptx') text = pptxText(zip);
  else if (e === '.xlsx') text = xlsxText(zip);
  else text = odfText(zip, e);
  return { text: text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '\n[… document coupé : trop long]' : text };
}

const TYPE_LABEL = { '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint', '.odt': 'Texte LibreOffice', '.ods': 'Classeur LibreOffice', '.odp': 'Présentation LibreOffice', '.txt': 'Texte', '.csv': 'CSV' };

module.exports = { extractDoc, isDoc, DOC_EXT, TYPE_LABEL, MAX_DOC_BYTES, ext };
