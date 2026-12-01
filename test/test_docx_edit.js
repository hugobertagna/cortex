// Word edit engine (lib/docx-edit.js): outline of the paragraphs and the operations the assistant
// applies to a .docx. Buffer in, Buffer out; the untouched parts stay byte for byte the same.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { readZip, patchZip } = require(repo + '/lib/ooxml');
const { extractDoc } = require(repo + '/lib/docs');
const { docxOutline, docxEdit } = require(repo + '/lib/docx-edit');

const src = fs.readFileSync(path.join(__dirname, 'fixtures/docs/Contrat.docx'));
const DOC = 'word/document.xml';
const docXml = (buf) => readZip(buf).read(DOC);
const textOf = (buf) => {
  const dir = fs.mkdtempSync(path.join(scratch, 'dx-'));
  fs.writeFileSync(path.join(dir, 'x.docx'), buf);
  return extractDoc(path.join(dir, 'x.docx')).text;
};
const withBody = (body, extra) => patchZip(src, new Map([
  [DOC, docXml(src).replace(/<w:body>[\s\S]*<\/w:body>/, () => `<w:body>${body}<w:sectPr/></w:body>`)], ...(extra || [])]));
const para = (outline, start) => {
  const p = outline.paragraphs.find((x) => x.text.startsWith(start));
  assert.ok(p, 'paragraphe « ' + start + ' » absent du plan');
  return p;
};
const throwsWith = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

// ---------- outline ----------
const outline = docxOutline(src);
const engage = para(outline, 'Le prestataire s’engage');
assert.match(engage.ref, /^word\/document\.xml#\d+$/);
assert.strictEqual(engage.part, DOC);
assert.strictEqual(engage.style, null);
assert.deepStrictEqual(engage.runs, [{ text: engage.text }]);
const acme = para(outline, 'ACME <SAS>');
assert.strictEqual(acme.inTable, true);
assert.strictEqual(engage.inTable, undefined);
assert.strictEqual(para(outline, 'Tarifs').style, 'Heading2');
assert.strictEqual(para(outline, 'Signature').text, 'Signature\tDate');
assert.deepStrictEqual(outline.headers, []);
assert.deepStrictEqual(outline.footers, []);
// refs are the rank of <w:p> in the part, from 0, in document order
assert.deepStrictEqual(outline.paragraphs.map((p) => p.ref), outline.paragraphs.map((_, i) => DOC + '#' + i));

// ---------- replace_text ----------
const replaced = docxEdit(src, [{ op: 'replace_text', ref: engage.ref, find: '15 janvier 2027', replace: '20 février 2027' }]);
assert.match(textOf(replaced), /avant le 20 février 2027\./);
assert.doesNotMatch(textOf(replaced), /15 janvier/);
// same run, same (absent) w:rPr: only the text changed
assert.strictEqual(docXml(replaced), docXml(src).replace('15 janvier 2027', '20 février 2027'));
// every other part identical byte for byte, compressed bytes included
const rawParts = (buf) => {
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const out = new Map();
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < buf.readUInt16LE(eocd + 10); k++) {
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const csize = buf.readUInt32LE(p + 20), local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(buf.toString('utf8', p + 46, p + 46 + nlen), buf.subarray(start, start + csize));
    p += 46 + nlen + xlen + clen;
  }
  return out;
};
const before = rawParts(src), after = rawParts(replaced);
assert.deepStrictEqual([...after.keys()], [...before.keys()]);
for (const [name, data] of before) {
  if (name !== DOC) assert.ok(after.get(name).equals(data), name + ' modifié');
}

// a passage over several runs, with proofErr / bookmarks between them and attributes everywhere
const multi = withBody(
  '<w:p w14:paraId="1A2B3C4D" w:rsidR="00AB12CD"><w:pPr><w:jc w:val="both"/></w:pPr>'
  + '<w:r w:rsidR="00AB12CD"><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Livraison avant le 15 </w:t></w:r>'
  + '<w:proofErr w:type="spellStart"/><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>jan</w:t></w:r>'
  + '<w:bookmarkStart w:id="0" w:name="d"/><w:r><w:rPr><w:b/></w:rPr><w:t>vier</w:t><w:tab/><w:t xml:space="preserve">2027 ok</w:t></w:r>'
  + '<w:bookmarkEnd w:id="0"/><w:proofErr w:type="spellEnd"/></w:p>');
const mo = docxOutline(multi);
assert.strictEqual(mo.paragraphs[0].text, 'Livraison avant le 15 janvier\t2027 ok');
assert.deepStrictEqual(mo.paragraphs[0].runs, [
  { text: 'Livraison avant le 15 ', italic: true },
  { text: 'jan', bold: true, color: 'FF0000' },
  { text: 'vier\t2027 ok', bold: true },
]);
const r0 = DOC + '#0';
const multiOut = docXml(docxEdit(multi, [{ op: 'replace_text', ref: r0, find: '15 janvier\t2027', replace: '20 février 2027' }]));
assert.ok(multiOut.includes(
  '<w:r w:rsidR="00AB12CD"><w:rPr><w:i/></w:rPr><w:t>Livraison avant le 20 février 2027</w:t></w:r>'
  + '<w:proofErr w:type="spellStart"/><w:bookmarkStart w:id="0" w:name="d"/>'
  + '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> ok</w:t></w:r><w:bookmarkEnd w:id="0"/>'), multiOut);
// every occurrence in the paragraph; a leading/trailing space gets xml:space="preserve"
const twice = docxEdit(src, [{ op: 'replace_text', ref: para(outline, 'Option pentest').ref, find: ' ', replace: '  ' }]);
assert.match(docXml(twice), /<w:t xml:space="preserve">Option {2}pentest {2}&amp; {2}rapport {2}: {2}1 {2}200 {2}€<\/w:t>/);
const spaced = docXml(docxEdit(src, [{ op: 'replace_text', ref: engage.ref, find: 'Le prestataire', replace: ' Le prestataire' }]));
assert.match(spaced, /<w:t xml:space="preserve"> Le prestataire s’engage/);

// ---------- set_paragraph_text ----------
const sig = para(outline, 'Signature');
const signed = docxEdit(src, [{ op: 'set_paragraph_text', ref: sig.ref, text: 'Fait à Lyon\tle 1er' }]);
assert.match(docXml(signed), /<w:p><w:r><w:t>Fait à Lyon<\/w:t><w:tab\/><w:t>le 1er<\/w:t><\/w:r><\/w:p>/);
assert.match(textOf(signed), /Fait à Lyon\tle 1er/);
// an empty paragraph gets a run
const empty = withBody('<w:p><w:pPr><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr></w:p><w:p/>');
const filled = docXml(docxEdit(empty, [
  { op: 'set_paragraph_text', ref: DOC + '#0', text: 'Grand' },
  { op: 'set_paragraph_text', ref: DOC + '#1', text: 'Petit' },
]));
assert.ok(filled.includes('<w:p><w:pPr><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t>Grand</w:t></w:r></w:p><w:p><w:r><w:t>Petit</w:t></w:r></w:p>'), filled);

// ---------- insert_paragraph ----------
const forfait = para(outline, 'Forfait audit');
const inserted = docxEdit(src, [{ op: 'insert_paragraph', ref: forfait.ref, position: 'after', text: 'Option <SSL> & "TLS" 🔒', like: forfait.ref }]);
assert.ok(textOf(inserted).includes('- Option <SSL> & "TLS" 🔒'), textOf(inserted));
assert.ok(readZip(inserted).read(DOC).includes('&lt;SSL&gt; &amp;'));
const io = docxOutline(inserted);
const forfaitAt = io.paragraphs.findIndex((p) => p.text.startsWith('Forfait audit'));
assert.strictEqual(io.paragraphs[forfaitAt + 1].text, 'Option <SSL> & "TLS" 🔒');
assert.strictEqual(io.paragraphs[forfaitAt + 1].style, 'ListBullet');
// before, like defaults to ref, several inserts keep the order of the list
const order = docxOutline(docxEdit(src, [
  { op: 'insert_paragraph', ref: engage.ref, position: 'before', text: 'A' },
  { op: 'insert_paragraph', ref: engage.ref, position: 'before', text: 'B' },
  { op: 'insert_paragraph', ref: engage.ref, position: 'after', text: 'C' },
  { op: 'insert_paragraph', ref: engage.ref, position: 'after', text: 'D' },
])).paragraphs.map((p) => p.text);
assert.deepStrictEqual(order.slice(1, 7), ['A', 'B', engage.text, 'C', 'D', 'Tarifs']);
// the clone never copies a section break nor tracked changes of the model paragraph
const sect = withBody('<w:p><w:pPr><w:pStyle w:val="Heading2"/><w:rPr><w:ins w:id="1" w:author="x" w:date="2026-01-01T00:00:00Z"/><w:b/></w:rPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr><w:pPrChange w:id="2" w:author="x" w:date="2026-01-01T00:00:00Z"><w:pPr/></w:pPrChange></w:pPr><w:r><w:rPr><w:b/><w:rPrChange w:id="3" w:author="x" w:date="2026-01-01T00:00:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t>Partie 1</w:t></w:r></w:p>');
const sectOut = docXml(docxEdit(sect, [{ op: 'insert_paragraph', ref: DOC + '#0', position: 'after', text: 'Suite' }]));
assert.ok(sectOut.includes('</w:p><w:p><w:pPr><w:pStyle w:val="Heading2"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Suite</w:t></w:r></w:p>'), sectOut);

// ---------- delete_paragraph ----------
const tarifs = para(outline, 'Tarifs');
const deleted = docxEdit(src, [{ op: 'delete_paragraph', ref: tarifs.ref }]);
assert.doesNotMatch(textOf(deleted), /Tarifs/);
assert.match(textOf(deleted), /Forfait audit/);
// a table cell must keep a paragraph at its end
throwsWith(() => docxEdit(src, [{ op: 'delete_paragraph', ref: acme.ref }]), /^opération 1 \(delete_paragraph\) : .*cellule/);
const nested = withBody('<w:tbl><w:tr><w:tc><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Dedans</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Fin de cellule</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>');
assert.strictEqual(docxOutline(nested).paragraphs[0].inTable, true);
throwsWith(() => docxEdit(nested, [{ op: 'delete_paragraph', ref: DOC + '#1' }]), /cellule/);
// nor a section break
throwsWith(() => docxEdit(sect, [{ op: 'delete_paragraph', ref: DOC + '#0' }]), /section/);
// an operation on a paragraph deleted earlier in the list
throwsWith(() => docxEdit(src, [{ op: 'delete_paragraph', ref: tarifs.ref }, { op: 'set_paragraph_text', ref: tarifs.ref, text: 'x' }]),
  /^opération 2 \(set_paragraph_text\) : .*supprimé par l'opération 1/);

// ---------- format ----------
const formatted = docXml(docxEdit(src, [{ op: 'format', ref: forfait.ref, find: '4 500 €', bold: true, color: '808080' }]));
assert.ok(formatted.includes('<w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr><w:r><w:t xml:space="preserve">Forfait audit : </w:t></w:r>'
  + '<w:r><w:rPr><w:b/><w:bCs/><w:color w:val="808080"/></w:rPr><w:t>4 500 €</w:t></w:r></w:p>'), formatted);
// across runs: split at the boundaries, the schema order of w:rPr kept
const multiFmt = docXml(docxEdit(multi, [{ op: 'format', ref: r0, find: 'janvier', italic: true }]));
assert.ok(multiFmt.includes('<w:r><w:rPr><w:b/><w:i/><w:iCs/><w:color w:val="FF0000"/></w:rPr><w:t>jan</w:t></w:r>'
  + '<w:bookmarkStart w:id="0" w:name="d"/><w:r><w:rPr><w:b/><w:i/><w:iCs/></w:rPr><w:t>vier</w:t></w:r>'
  + '<w:r><w:rPr><w:b/></w:rPr><w:tab/><w:t xml:space="preserve">2027 ok</w:t></w:r>'), multiFmt);
// whole paragraph: every run and the paragraph mark; size in points, font, alignment in w:pPr order
const whole = docXml(docxEdit(src, [
  { op: 'format', ref: sig.ref, size: 10.5, font: 'Arial', underline: true },
  { op: 'format', ref: forfait.ref, align: 'center', style: 'heading 2' },
]));
assert.ok(whole.includes('<w:p><w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:u w:val="single"/></w:rPr></w:pPr>'
  + '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:u w:val="single"/></w:rPr><w:t>Signature</w:t><w:tab/><w:t>Date</w:t></w:r></w:p>'), whole);
assert.ok(whole.includes('<w:pPr><w:pStyle w:val="Heading2"/><w:jc w:val="center"/></w:pPr><w:r><w:t>Forfait audit'), whole);
// operations on one paragraph follow the list: the new text can be formatted
const chain = docxOutline(docxEdit(src, [
  { op: 'replace_text', ref: engage.ref, find: '15 janvier', replace: '3 mars' },
  { op: 'format', ref: engage.ref, find: '3 mars', bold: false },
])).paragraphs.find((p) => p.ref === engage.ref);
assert.deepStrictEqual(chain.runs.map((r) => [r.text, !!r.bold]), [
  ['Le prestataire s’engage à livrer l’audit de sécurité avant le ', false], ['3 mars', false], [' 2027.', false]]);
assert.match(docXml(docxEdit(src, [{ op: 'format', ref: engage.ref, find: 'audit', bold: false }])), /<w:b w:val="0"\/><w:bCs w:val="0"\/>/);

// ---------- errors: nothing is produced, the message names the operation ----------
throwsWith(() => docxEdit(src, [
  { op: 'replace_text', ref: engage.ref, find: '15 janvier', replace: '16 janvier' },
  { op: 'replace_text', ref: engage.ref, find: 'introuvable', replace: 'x' },
]), /^opération 2 \(replace_text\) : .*introuvable/);
throwsWith(() => docxEdit(src, [{ op: 'format', ref: engage.ref, color: '#808080' }]), /^opération 1 \(format\) : .*couleur/);
throwsWith(() => docxEdit(src, [{ op: 'format', ref: engage.ref, size: -2 }]), /^opération 1 \(format\) : .*taille/);
throwsWith(() => docxEdit(src, [{ op: 'format', ref: engage.ref, align: 'middle' }]), /^opération 1 \(format\) : .*alignement/);
throwsWith(() => docxEdit(src, [{ op: 'format', ref: engage.ref, style: 'Inexistant' }]), /^opération 1 \(format\) : .*style/);
throwsWith(() => docxEdit(src, [{ op: 'format', ref: engage.ref }]), /^opération 1 \(format\) : /);
throwsWith(() => docxEdit(src, [{ op: 'merge', ref: engage.ref }]), /^opération 1 \(merge\) : /);
throwsWith(() => docxEdit(src, [{ op: 'delete_paragraph', ref: DOC + '#999' }]), /^opération 1 \(delete_paragraph\) : .*#999/);
throwsWith(() => docxEdit(src, [{ op: 'delete_paragraph', ref: 'word/styles.xml#0' }]), /^opération 1 \(delete_paragraph\) : /);
throwsWith(() => docxEdit(src, [{ op: 'insert_paragraph', ref: engage.ref, position: 'dessous', text: 'x' }]), /^opération 1 \(insert_paragraph\) : .*position/);
throwsWith(() => docxEdit(src, []), /opération/);

// ---------- headers and footers: same refs, same operations ----------
const hdrXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Confidentiel</w:t></w:r></w:p></w:hdr>';
const ftrXml = hdrXml.replace(/w:hdr/g, 'w:ftr').replace('Confidentiel', 'Page');
const withHf = patchZip(src, new Map([['word/header1.xml', hdrXml], ['word/footer2.xml', ftrXml]]));
const hf = docxOutline(withHf);
assert.deepStrictEqual(hf.headers.map((p) => [p.ref, p.text]), [['word/header1.xml#0', 'Confidentiel']]);
assert.deepStrictEqual(hf.footers.map((p) => [p.ref, p.text]), [['word/footer2.xml#0', 'Page']]);
const hfOut = docxEdit(withHf, [{ op: 'replace_text', ref: 'word/header1.xml#0', find: 'Confidentiel', replace: 'Public' }]);
assert.strictEqual(readZip(hfOut).read('word/header1.xml'), hdrXml.replace('Confidentiel', 'Public'));
assert.ok(readZip(hfOut).readRaw(DOC).equals(readZip(withHf).readRaw(DOC)));
// the last paragraph of a header cannot go
throwsWith(() => docxEdit(withHf, [{ op: 'delete_paragraph', ref: 'word/header1.xml#0' }]), /^opération 1 \(delete_paragraph\) : /);

// ---------- text boxes in mc:AlternateContent: both copies edited together ----------
const box = (choice, fallback) => withBody(
  '<w:p><w:r><w:t>Avant</w:t></w:r></w:p>'
  + '<w:p><w:r><w:rPr><w:noProof/></w:rPr><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>'
  + choice.map((t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('')
  + '</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>'
  + fallback.map((t) => `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${t}</w:t></w:r></w:p>`).join('')
  + '</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>Ancre</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t>Après</w:t></w:r></w:p>');
const tb = box(['Paris', '2020'], ['Paris', '2020']);
const tbo = docxOutline(tb).paragraphs;
// the Fallback copies (#4, #5) are not listed; the anchor paragraph's text leaves the box out
assert.deepStrictEqual(tbo.map((p) => [p.ref.split('#')[1], p.text, !!p.inTextBox]),
  [['0', 'Avant', false], ['1', 'Ancre', false], ['2', 'Paris', true], ['3', '2020', true], ['6', 'Après', false]]);
const tbOut = docXml(docxEdit(tb, [
  { op: 'replace_text', ref: DOC + '#2', find: 'Paris', replace: 'Lyon' },
  { op: 'insert_paragraph', ref: DOC + '#3', position: 'after', text: '2021' },
  { op: 'replace_text', ref: DOC + '#1', find: 'Ancre', replace: 'Point' },
  { op: 'format', ref: DOC + '#1', bold: true },
]));
assert.doesNotMatch(tbOut, /Paris/);
assert.strictEqual(tbOut.match(/<w:t>Lyon<\/w:t>/g).length, 2);
assert.strictEqual(tbOut.match(/<w:t>2021<\/w:t>/g).length, 2);
assert.ok(tbOut.includes('<w:r><w:rPr><w:b/></w:rPr><w:t>Lyon</w:t></w:r>'), tbOut); // the Fallback copy keeps its own w:rPr
assert.ok(tbOut.includes('<w:r><w:rPr><w:b/><w:bCs/><w:noProof/></w:rPr><mc:AlternateContent>'), tbOut);
assert.ok(tbOut.includes('<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t>Point</w:t></w:r>'), tbOut);
assert.deepStrictEqual(docxOutline(patchZip(tb, new Map([[DOC, tbOut]]))).paragraphs.map((p) => p.text),
  ['Avant', 'Point', 'Lyon', '2020', '2021', 'Après']);
// a ref to the Fallback copy points to the editable one
throwsWith(() => docxEdit(tb, [{ op: 'delete_paragraph', ref: DOC + '#4' }]), /^opération 1 \(delete_paragraph\) : .*word\/document\.xml#2/);
// copies that differ are refused rather than desynchronised
throwsWith(() => docxEdit(box(['Paris', '2020'], ['Lille', '2020']), [{ op: 'replace_text', ref: DOC + '#2', find: 'Paris', replace: 'Lyon' }]),
  /^opération 1 \(replace_text\) : .*zone de texte/);
// the last paragraph of a text box stays
throwsWith(() => docxEdit(box(['Seul'], ['Seul']), [{ op: 'delete_paragraph', ref: DOC + '#2' }]), /zone de texte/);
// the anchor of a text box is not deleted with it
throwsWith(() => docxEdit(tb, [{ op: 'delete_paragraph', ref: DOC + '#1' }]), /image ou une zone de texte/);

// ---------- breaks, positional tabs and fields are never rewritten nor half deleted ----------
// a page break: set_paragraph_text would turn it into a line break, so it is refused
const pageBreak = withBody('<w:p><w:r><w:t>Titre</w:t></w:r><w:r><w:br w:type="page"/></w:r></w:p><w:p/>');
assert.strictEqual(docxOutline(pageBreak).paragraphs[0].text, 'Titre\n');
throwsWith(() => docxEdit(pageBreak, [{ op: 'set_paragraph_text', ref: DOC + '#0', text: 'Titre 2\n' }]),
  /^opération 1 \(set_paragraph_text\) : .*saut de page.*replace_text/);
throwsWith(() => docxEdit(pageBreak, [{ op: 'replace_text', ref: DOC + '#0', find: 'Titre\n', replace: 'Titre 2\n' }]),
  /^opération 1 \(replace_text\) : .*saut de page/);
// the text around it can change, the break stays as it was
const pbOut = docXml(docxEdit(pageBreak, [{ op: 'replace_text', ref: DOC + '#0', find: 'Titre', replace: 'Titre 2' }]));
assert.ok(pbOut.includes('<w:p><w:r><w:t>Titre 2</w:t></w:r><w:r><w:br w:type="page"/></w:r></w:p>'), pbOut);
// formatting keeps it too
assert.ok(docXml(docxEdit(pageBreak, [{ op: 'format', ref: DOC + '#0', find: 'Titre\n', bold: true }])).includes('<w:br w:type="page"/>'));
// column break, carriage return, positional tab: same rule; a plain <w:br/> / <w:tab/> stays editable
for (const [el, what] of [['<w:br w:type="column"/>', 'saut de colonne'], ['<w:cr/>', 'retour chariot'],
  ['<w:ptab w:relativeTo="margin" w:alignment="right" w:leader="none"/>', 'tabulation positionnelle']]) {
  const doc = withBody(`<w:p><w:r><w:t>Gauche</w:t>${el}<w:t>Droite</w:t></w:r></w:p>`);
  const t = docxOutline(doc).paragraphs[0].text;
  throwsWith(() => docxEdit(doc, [{ op: 'replace_text', ref: DOC + '#0', find: t, replace: 'x' }]), new RegExp(what));
  throwsWith(() => docxEdit(doc, [{ op: 'set_paragraph_text', ref: DOC + '#0', text: 'x' }]), new RegExp(what));
  assert.ok(docXml(docxEdit(doc, [{ op: 'replace_text', ref: DOC + '#0', find: 'Droite', replace: 'D' }])).includes(`<w:t>Gauche</w:t>${el}<w:t>D</w:t>`));
}
const plain = docXml(docxEdit(withBody('<w:p><w:r><w:t>a</w:t><w:br/><w:t>b</w:t></w:r></w:p>'), [{ op: 'set_paragraph_text', ref: DOC + '#0', text: 'c\td' }]));
assert.ok(plain.includes('<w:r><w:t>c</w:t><w:tab/><w:t>d</w:t></w:r>'), plain);

// a PAGE field in a footer: its result is not part of the text an edit may take
const PAGE = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
  + '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}"><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r>${PAGE}</w:p></w:ftr>`;
const withPage = patchZip(src, new Map([['word/footer1.xml', footer]]));
const F = 'word/footer1.xml#0';
assert.strictEqual(docxOutline(withPage).footers[0].text, 'Page 3');
throwsWith(() => docxEdit(withPage, [{ op: 'replace_text', ref: F, find: 'Page 3', replace: 'P. 3' }]),
  /^opération 1 \(replace_text\) : .*champ PAGE/);
throwsWith(() => docxEdit(withPage, [{ op: 'replace_text', ref: F, find: '3', replace: '4' }]), /champ PAGE/);
throwsWith(() => docxEdit(withPage, [{ op: 'set_paragraph_text', ref: F, text: 'P. 3' }]), /^opération 1 \(set_paragraph_text\) : .*champ PAGE/);
// the text before the field can change, the field stays whole
const pageOut = readZip(docxEdit(withPage, [{ op: 'replace_text', ref: F, find: 'Page ', replace: 'P. ' }])).read('word/footer1.xml');
assert.strictEqual(pageOut, footer.replace('<w:t xml:space="preserve">Page </w:t>', '<w:t xml:space="preserve">P. </w:t>'));
// formatting over the field result keeps every piece of the field
const pageBold = readZip(docxEdit(withPage, [{ op: 'format', ref: F, find: 'Page 3', bold: true }])).read('word/footer1.xml');
assert.ok(pageBold.includes('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'), pageBold);
// simple fields, and a field that began in an earlier paragraph (a table of contents)
throwsWith(() => docxEdit(withBody('<w:p><w:r><w:t xml:space="preserve">sur </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>5</w:t></w:r></w:fldSimple></w:p>'),
  [{ op: 'replace_text', ref: DOC + '#0', find: 'sur 5', replace: 'de 5' }]), /champ NUMPAGES/);
const toc = withBody('<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\o "1-3" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Intro</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t>Tarifs</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p><w:p><w:r><w:t>Hors champ</w:t></w:r></w:p>');
throwsWith(() => docxEdit(toc, [{ op: 'replace_text', ref: DOC + '#0', find: 'Intro', replace: 'X' }]), /champ TOC/);
throwsWith(() => docxEdit(toc, [{ op: 'replace_text', ref: DOC + '#1', find: 'Tarifs', replace: 'X' }]), /champ/);
assert.match(docXml(docxEdit(toc, [{ op: 'replace_text', ref: DOC + '#2', find: 'Hors', replace: 'En dehors du' }])), /En dehors du champ/);

console.log('docx_edit OK');
