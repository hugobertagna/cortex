// Text of office documents, so they join the brain like PDFs: Word (.docx), Excel (.xlsx),
// PowerPoint (.pptx), LibreOffice (.odt/.ods/.odp) and plain text (.txt/.csv).
// Office files are zip archives of XML: read with Node's zlib, no extra dependency.
// Old binary formats (.doc/.xls/.ppt) are not supported. Drawings (.excalidraw, lib/drawing.js) join the same way:
// their text elements are their text.
'use strict';
const fs = require('fs');
const { readZip } = require('./ooxml');

const DOC_EXT = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.txt', '.csv', '.excalidraw']);
const MAX_DOC_BYTES = 40 * 1024 * 1024;
const MAX_TEXT_BYTES = 8 * 1024 * 1024; // .txt / .csv
const MAX_CHARS = 600000; // text kept per document
const MAX_ROWS = 3000; // per sheet
const MAX_COLS = 60;

const ext = (file) => (String(file).match(/\.[^./\\]+$/) || [''])[0].toLowerCase();
const isDoc = (file) => DOC_EXT.has(ext(file));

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
    return { text: capText(plainText(fs.readFileSync(file))) };
  }
  if (st.size > MAX_DOC_BYTES) throw new Error('document trop gros');
  return { text: docText(fs.readFileSync(file), e) };
}
const capText = (text) => (text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '\n[… texte coupé]' : text);
function docText(buf, e) {
  if (e === '.excalidraw') return require('./drawing').fileText(buf);
  const zip = readZip(buf);
  let text;
  if (e === '.docx') text = docxText(zip);
  else if (e === '.pptx') text = pptxText(zip);
  else if (e === '.xlsx') text = xlsxText(zip);
  else text = odfText(zip, e);
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '\n[… document coupé : trop long]' : text;
}

// ---------- a file held in memory (a Google Drive file, a mail's attachment) ----------
// the extension of a file known by its MIME type
const MIME_EXT = {
  'application/pdf': '.pdf', 'text/csv': '.csv', 'text/plain': '.txt', 'text/markdown': '.md', 'text/html': '.html', 'application/json': '.json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods', 'application/vnd.oasis.opendocument.presentation': '.odp',
};
const TEXT_EXT = new Set(['.txt', '.csv', '.md', '.json', '.html', '.htm']);
const READABLE_EXT = new Set(['.pdf', ...DOC_EXT, ...TEXT_EXT]);
/**
 * -> { text, note? } of a file held in memory, by its extension e (lower case); never written in the notes folder:
 * a PDF alone goes through tmpDir for the time its text is read. { text: '' } for a kind without text.
 * Throws a short French message when the file can't be read.
 */
async function bufferText(buf, e, { tmpDir } = {}) {
  if (TEXT_EXT.has(e)) {
    if (buf.length > MAX_TEXT_BYTES) throw new Error('fichier texte trop gros');
    const text = plainText(buf);
    return { text: capText(e === '.html' || e === '.htm' ? require('./mail').htmlToText(text, { max: MAX_TEXT_BYTES }) : text) }; // linear: the whole file
  }
  if (DOC_EXT.has(e)) {
    if (buf.length > MAX_DOC_BYTES) throw new Error('document trop gros');
    return { text: docText(buf, e) };
  }
  if (e !== '.pdf') return { text: '' };
  const path = require('path');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, require('crypto').randomBytes(8).toString('hex') + '.pdf');
  try {
    fs.writeFileSync(tmp, buf);
    const { pages = [], error } = await require('./pdf').extractPages(tmp);
    if (error) throw new Error(error);
    return { text: pages.map((t, i) => `--- page ${i + 1} ---\n${t}`).join('\n\n'), note: pages.join('').trim() ? undefined : 'PDF scanné (images seulement) : pas de texte lisible.' };
  } finally { try { fs.unlinkSync(tmp); } catch { /* gone */ } }
}

// the kind of a mail's attachment, one rule for the server and the page (attExt of public/app/mail-attachments.js): the end of its name
// when Cortex knows it, else its MIME type (« Convocation M. Dupont », application/pdf -> .pdf), else the end of its name
function attachmentExt(name, type) {
  const e = ext(name);
  return READABLE_EXT.has(e) ? e : MIME_EXT[String(type || '').toLowerCase()] || e;
}

// do these bytes really hold what their extension says? Checked before a file from a mail joins the notes: a
// « .docx » that is an old binary Office file (macros), a program, or a « PDF » that is something else stays out.
const ZIP_EXT = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp']);
function looksLike(buf, e) {
  const head = buf.subarray(0, 8);
  const starts = (sig) => head.subarray(0, sig.length).equals(Buffer.from(sig));
  if (starts([0xd0, 0xcf, 0x11, 0xe0]) || starts([0x4d, 0x5a])) return false; // binary Office (OLE), a Windows program (MZ)
  if (e === '.pdf') return buf.subarray(0, 1024).includes('%PDF-');
  if (ZIP_EXT.has(e)) return starts([0x50, 0x4b, 0x03, 0x04]);
  if (TEXT_EXT.has(e) || e === '.excalidraw') return starts([0xff, 0xfe]) || starts([0xfe, 0xff]) || (!starts([0x50, 0x4b, 0x03, 0x04]) && !buf.subarray(0, 65536).includes(0)); // UTF-16 has zeros
  return false;
}

const TYPE_LABEL = { '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint', '.odt': 'Texte LibreOffice', '.ods': 'Classeur LibreOffice', '.odp': 'Présentation LibreOffice', '.txt': 'Texte', '.csv': 'CSV', '.excalidraw': 'Schéma' };

module.exports = { extractDoc, isDoc, DOC_EXT, TYPE_LABEL, MAX_DOC_BYTES, ext, bufferText, MIME_EXT, READABLE_EXT, attachmentExt, looksLike };
