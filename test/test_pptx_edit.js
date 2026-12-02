// PowerPoint edit engine (lib/pptx-edit.js): outline of the slides, shapes and paragraphs, and the
// operations the assistant applies to a .pptx. Buffer in, Buffer out; the untouched parts stay byte
// for byte the same. The deck is test/fixtures/docs/Deck.pptx, written by test/fixtures/make-deck.js.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { readZip } = require(repo + '/lib/ooxml');
const { parseXml } = require(repo + '/lib/xml-tree');
const { extractDoc } = require(repo + '/lib/docs');
const { pptxOutline, pptxEdit } = require(repo + '/lib/pptx-edit');

const src = fs.readFileSync(path.join(__dirname, 'fixtures/docs/Deck.pptx'));
const PRES = 'ppt/presentation.xml', PRES_RELS = 'ppt/_rels/presentation.xml.rels', TYPES = '[Content_Types].xml';
const S = (n) => `ppt/slides/slide${n}.xml`;
const SR = (n) => `ppt/slides/_rels/slide${n}.xml.rels`;
const part = (buf, name) => readZip(buf).read(name);
const textOf = (buf) => {
  const dir = fs.mkdtempSync(path.join(scratch, 'ppt-'));
  fs.writeFileSync(path.join(dir, 'x.pptx'), buf);
  return extractDoc(path.join(dir, 'x.pptx')).text;
};
const throwsWith = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
// every part of a zip as its stored (compressed) bytes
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
// the parts not named are identical; returns the names that differ, appeared or disappeared
const sameExcept = (a, b, changed) => {
  const pa = rawParts(a), pb = rawParts(b);
  for (const [name, data] of pa) {
    if (changed.includes(name)) continue;
    assert.ok(pb.has(name), name + ' disparu');
    assert.ok(pb.get(name).equals(data), name + ' modifié');
  }
  for (const name of pb.keys()) if (!pa.has(name)) assert.ok(changed.includes(name), name + ' ajouté');
};
// every XML part of the result reads back
const wellFormed = (buf) => {
  const zip = readZip(buf);
  for (const n of zip.names) parseXml(zip.read(n), 'PowerPoint');
};
const slideIds = (buf) => [...part(buf, PRES).match(/<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/)[1].matchAll(/<p:sldId id="(\d+)"/g)].map((m) => Number(m[1]));
const sectionIds = (buf, name) => {
  const m = part(buf, PRES).match(new RegExp(`<p14:section name="${name}"[^>]*>([\\s\\S]*?)</p14:section>`));
  return [...m[1].matchAll(/<p14:sldId id="(\d+)"/g)].map((x) => Number(x[1]));
};

// ---------- outline ----------
const outline = pptxOutline(src);
assert.deepStrictEqual(outline.slides.map((s) => s.slide), ['slide1', 'slide3', 'slide2', 'slide4']);
assert.deepStrictEqual(outline.slides.map((s) => s.index), [1, 2, 3, 4]);
assert.deepStrictEqual(outline.slides.map((s) => s.section), ['Intro', 'Intro', 'Suite', 'Suite']);
assert.ok(outline.slides.every((s) => s.hidden === undefined));
const [o1, o2, o3, o4] = outline.slides;
assert.strictEqual(o1.notes, 'Penser à remercier l\'équipe.');
assert.strictEqual(o2.notes, null);
const shape = (sl, name) => {
  const sh = sl.shapes.find((s) => s.name === name);
  assert.ok(sh, `forme ${name} absente de ${sl.slide}`);
  return sh;
};
const title1 = shape(o1, 'Titre 1');
assert.strictEqual(title1.ref, 'slide1:2');
assert.strictEqual(title1.kind, 'title');
assert.deepStrictEqual(title1.paragraphs, [{ ref: 'slide1:2:0', text: 'Bilan 2026', level: 0, runs: [{ text: 'Bilan 2026', bold: true, color: '1F4E79' }] }]);
const body1 = shape(o1, 'Espace réservé du contenu 2');
assert.strictEqual(body1.kind, 'body');
assert.deepStrictEqual(body1.paragraphs.map((p) => [p.ref, p.text, p.level, p.bullet]), [
  ['slide1:3:0', 'Chiffre d\'affaires en hausse', 0, true],
  ['slide1:3:1', 'Ventes en ligne : +12 %', 1, true],
  ['slide1:3:2', 'Nouveaux clients', 0, true],
]);
const box1 = shape(o1, 'ZoneTexte 3');
assert.strictEqual(box1.kind, 'text');
assert.strictEqual(box1.paragraphs[0].text, 'Diapositive 1');
assert.strictEqual(box1.paragraphs[0].bullet, undefined);
const table = shape(o2, 'Tableau 3');
assert.strictEqual(table.kind, 'table');
assert.deepStrictEqual(table.paragraphs.map((p) => [p.ref, p.text]), [
  ['slide3:4:r0c0:0', 'Région'], ['slide3:4:r0c1:0', 'CA'], ['slide3:4:r1c0:0', 'Nord'], ['slide3:4:r1c1:0', '120'],
]);
assert.strictEqual(shape(o4, 'Graphique 4').kind, 'other');
assert.deepStrictEqual(shape(o4, 'Graphique 4').paragraphs, []);
assert.strictEqual(o3.shapes[0].paragraphs[0].text, 'Perspectives');

// ---------- replace_text ----------
const special = 'Q4 <2027> & "plus"';
let out = pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:2:0', find: '2026', replace: special }]);
assert.ok(textOf(out).includes('Bilan ' + special));
const t1 = part(out, S(1));
assert.ok(t1.includes('<a:r><a:rPr lang="fr-FR" b="1" dirty="0"><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill></a:rPr><a:t>Bilan Q4 &lt;2027&gt; &amp; "plus"</a:t></a:r>'), t1);
assert.deepStrictEqual(pptxOutline(out).slides[0].shapes[0].paragraphs[0].runs, [{ text: 'Bilan ' + special, bold: true, color: '1F4E79' }]);
sameExcept(src, out, [S(1)]);
wellFormed(out);
// on a whole shape (every paragraph where the text is), and in a table cell
out = pptxEdit(src, [
  { op: 'replace_text', ref: 'slide1:3', find: 'en', replace: 'EN' },
  { op: 'replace_text', ref: 'slide3:4:r1c0:0', find: 'Nord', replace: 'Nord-Est' },
]);
const ol = pptxOutline(out);
assert.deepStrictEqual(ol.slides[0].shapes[1].paragraphs.map((p) => p.text), ['Chiffre d\'affaires EN hausse', 'VENtes EN ligne : +12 %', 'Nouveaux cliENts']);
assert.strictEqual(ol.slides[1].shapes[1].paragraphs[2].text, 'Nord-Est');
sameExcept(src, out, [S(1), S(3)]);

// ---------- set_paragraph_text, insert_paragraph, delete_paragraph ----------
out = pptxEdit(src, [
  { op: 'insert_paragraph', ref: 'slide1:3:1', position: 'after', text: 'Magasins : +3 %' },
  { op: 'set_paragraph_text', ref: 'slide1:3:2', text: 'Clients fidèles' },
  { op: 'delete_paragraph', ref: 'slide1:3:0' },
]);
const body = pptxOutline(out).slides[0].shapes[1].paragraphs;
assert.deepStrictEqual(body.map((p) => [p.ref, p.text, p.level]), [
  ['slide1:3:0', 'Ventes en ligne : +12 %', 1],
  ['slide1:3:1', 'Magasins : +3 %', 1],
  ['slide1:3:2', 'Clients fidèles', 0],
]);
assert.ok(part(out, S(1)).includes('<a:p><a:pPr lvl="1"/><a:r><a:rPr lang="fr-FR" dirty="0"/><a:t>Magasins : +3 %</a:t></a:r></a:p>'));
// a:endParaRPr stays last
assert.ok(part(out, S(1)).includes('<a:t>Clients fidèles</a:t></a:r><a:endParaRPr lang="fr-FR" dirty="0"/></a:p>'));
sameExcept(src, out, [S(1)]);
wellFormed(out);

// ---------- format ----------
out = pptxEdit(src, [{ op: 'format', ref: 'slide1:3:1', find: '+12 %', bold: true, color: 'C00000' }]);
assert.deepStrictEqual(pptxOutline(out).slides[0].shapes[1].paragraphs[1].runs, [
  { text: 'Ventes en ligne : ' },
  { text: '+12 %', bold: true, color: 'C00000' },
]);
assert.ok(part(out, S(1)).includes('<a:r><a:rPr lang="fr-FR" dirty="0"/><a:t>Ventes en ligne : </a:t></a:r>'
  + '<a:r><a:rPr lang="fr-FR" dirty="0" b="1"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:rPr><a:t>+12 %</a:t></a:r>'));
sameExcept(src, out, [S(1)]);
// a whole paragraph: size, font, italic, underline, alignment; the colour replaces the old fill
out = pptxEdit(src, [{ op: 'format', ref: 'slide1:2:0', size: 40, font: 'Arial', italic: true, underline: true, color: '00FF00', align: 'center' }]);
const tp = part(out, S(1)).match(/<p:txBody>[\s\S]*?<\/p:txBody>/)[0];
assert.ok(tp.includes('<a:pPr algn="ctr"/>'), tp);
assert.ok(tp.includes('<a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:latin typeface="Arial"/><a:cs typeface="Arial"/>'), tp);
assert.ok(!tp.includes('1F4E79'), tp);
assert.deepStrictEqual(pptxOutline(out).slides[0].shapes[0].paragraphs[0].runs, [{ text: 'Bilan 2026', bold: true, italic: true, underline: true, color: '00FF00', size: 40, font: 'Arial' }]);
wellFormed(out);
// a whole shape without find: every run, the field included, and the end marks
out = pptxEdit(src, [{ op: 'format', ref: 'slide1:4', bold: true }, { op: 'format', ref: 'slide1:3', find: 'clients', italic: true }]);
const box = part(out, S(1)).match(/<p:sp><p:nvSpPr><p:cNvPr id="4"[\s\S]*?<\/p:sp>/)[0];
assert.ok(box.includes('<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="fr-FR" b="1"/><a:t>1</a:t></a:fld><a:endParaRPr lang="fr-FR" dirty="0" b="1"/>'), box);
assert.deepStrictEqual(pptxOutline(out).slides[0].shapes[2].paragraphs[0].runs, [{ text: 'Diapositive 1', bold: true }]);
assert.deepStrictEqual(pptxOutline(out).slides[0].shapes[1].paragraphs[2].runs, [{ text: 'Nouveaux ' }, { text: 'clients', italic: true }]);
wellFormed(out);

// ---------- set_notes ----------
out = pptxEdit(src, [{ op: 'set_notes', slide: 'slide3', text: 'Première ligne\nSeconde ligne' }]);
const notesName = readZip(out).names.find((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n) && n !== 'ppt/notesSlides/notesSlide1.xml');
assert.ok(notesName, 'page de notes créée');
const notesBase = path.posix.basename(notesName);
assert.match(part(out, SR(3)), new RegExp(`Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/${notesBase}"`));
const notesRels = part(out, `ppt/notesSlides/_rels/${notesBase}.rels`);
assert.ok(notesRels.includes('Target="../slides/slide3.xml"'), notesRels);
assert.ok(notesRels.includes('Target="../notesMasters/notesMaster1.xml"'), notesRels);
assert.ok(part(out, TYPES).includes(`<Override PartName="/${notesName}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`));
assert.match(part(out, notesName), /<p:ph type="sldImg"\/>[\s\S]*<p:ph type="body" idx="1"\/>/);
assert.strictEqual(pptxOutline(out).slides[1].notes, 'Première ligne\nSeconde ligne');
sameExcept(src, out, [SR(3), TYPES, notesName, `ppt/notesSlides/_rels/${notesBase}.rels`]);
wellFormed(out);
// existing notes are replaced
out = pptxEdit(src, [{ op: 'set_notes', slide: 'slide1', text: 'Nouvelles notes' }]);
assert.strictEqual(pptxOutline(out).slides[0].notes, 'Nouvelles notes');
sameExcept(src, out, ['ppt/notesSlides/notesSlide1.xml']);

// ---------- duplicate_slide ----------
out = pptxEdit(src, [{ op: 'duplicate_slide', slide: 'slide1' }]);
let o = pptxOutline(out);
assert.strictEqual(o.slides.length, 5);
assert.deepStrictEqual(o.slides.map((s) => s.slide), ['slide1', 'slide5', 'slide3', 'slide2', 'slide4']);
assert.strictEqual(o.slides[1].section, 'Intro');
assert.strictEqual(o.slides[1].notes, 'Penser à remercier l\'équipe.');
assert.deepStrictEqual(o.slides[1].shapes.map((s) => s.paragraphs.map((p) => p.text)), o.slides[0].shapes.map((s) => s.paragraphs.map((p) => p.text)));
assert.deepStrictEqual(slideIds(out), [256, 260, 257, 258, 259]);
assert.deepStrictEqual(sectionIds(out, 'Intro'), [256, 260, 257]);
assert.strictEqual(part(out, S(5)), part(src, S(1)));
const s5rels = part(out, SR(5));
assert.ok(s5rels.includes('Target="../slideLayouts/slideLayout1.xml"'), s5rels);
const copyNotes = s5rels.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/)[1];
assert.notStrictEqual(copyNotes, 'notesSlide1.xml');
assert.ok(part(out, `ppt/notesSlides/_rels/${copyNotes}.rels`).includes('Target="../slides/slide5.xml"'));
assert.ok(part(out, 'ppt/notesSlides/_rels/notesSlide1.xml.rels').includes('Target="../slides/slide1.xml"'));
assert.ok(part(out, TYPES).includes('<Override PartName="/ppt/slides/slide5.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'));
assert.ok(part(out, TYPES).includes(`<Override PartName="/ppt/notesSlides/${copyNotes}"`));
assert.match(part(out, PRES_RELS), /<Relationship Id="rId11" Type="http:\/\/schemas.openxmlformats.org\/officeDocument\/2006\/relationships\/slide" Target="slides\/slide5.xml"\/>/);
sameExcept(src, out, [PRES, PRES_RELS, TYPES, S(5), SR(5), `ppt/notesSlides/${copyNotes}`, `ppt/notesSlides/_rels/${copyNotes}.rels`]);
wellFormed(out);
// text edits come first, so the copy has them
out = pptxEdit(src, [{ op: 'duplicate_slide', slide: 'slide3' }, { op: 'replace_text', ref: 'slide3:2:0', find: 'région', replace: 'zone' }]);
o = pptxOutline(out);
assert.deepStrictEqual(o.slides.map((s) => s.slide), ['slide1', 'slide3', 'slide5', 'slide2', 'slide4']);
assert.strictEqual(o.slides[2].shapes[0].paragraphs[0].text, 'Résultats par zone');
assert.strictEqual(o.slides[2].notes, null);

// ---------- move_slide ----------
out = pptxEdit(src, [{ op: 'move_slide', slide: 'slide1', to: 4 }]);
o = pptxOutline(out);
assert.deepStrictEqual(o.slides.map((s) => s.slide), ['slide3', 'slide2', 'slide4', 'slide1']);
assert.deepStrictEqual(sectionIds(out, 'Intro'), [257]);
assert.deepStrictEqual(sectionIds(out, 'Suite'), [258, 259, 256]);
assert.deepStrictEqual(o.slides.map((s) => s.section), ['Intro', 'Suite', 'Suite', 'Suite']);
sameExcept(src, out, [PRES]);
// to the front: joins the section of the slide that follows; an emptied section is kept
out = pptxEdit(src, [{ op: 'move_slide', slide: 'slide2', to: 1 }, { op: 'move_slide', slide: 'slide4', to: 2 }]);
o = pptxOutline(out);
assert.deepStrictEqual(o.slides.map((s) => s.slide), ['slide2', 'slide4', 'slide1', 'slide3']);
assert.deepStrictEqual(sectionIds(out, 'Intro'), [258, 259, 256, 257]);
assert.deepStrictEqual(sectionIds(out, 'Suite'), []);
wellFormed(out);

// ---------- delete_slide ----------
out = pptxEdit(src, [{ op: 'delete_slide', slide: 'slide3' }]);
const names = readZip(out).names;
assert.ok(!names.includes(S(3)) && !names.includes(SR(3)));
assert.ok(!part(out, TYPES).includes('/ppt/slides/slide3.xml'));
assert.ok(!part(out, PRES_RELS).includes('slides/slide3.xml'));
assert.deepStrictEqual(slideIds(out), [256, 258, 259]);
assert.deepStrictEqual(sectionIds(out, 'Intro'), [256]);
assert.deepStrictEqual(pptxOutline(out).slides.map((s) => s.slide), ['slide1', 'slide2', 'slide4']);
sameExcept(src, out, [PRES, PRES_RELS, TYPES, S(3), SR(3)]);
wellFormed(out);
// with its notes
out = pptxEdit(src, [{ op: 'delete_slide', slide: 'slide1' }]);
assert.ok(!readZip(out).names.some((n) => n.includes('notesSlide1')));
assert.ok(!part(out, TYPES).includes('notesSlide1'));
assert.deepStrictEqual(sectionIds(out, 'Intro'), [257]);
// a custom show loses the slide; a hidden slide is flagged in the outline
const withShow = (() => {
  const { patchZip } = require(repo + '/lib/ooxml');
  const pres = part(src, PRES).replace('<p:defaultTextStyle>', '<p:custShowLst><p:custShow name="Court" id="0"><p:sldLst><p:sld r:id="rId4"/><p:sld r:id="rId2"/></p:sldLst></p:custShow></p:custShowLst><p:defaultTextStyle>');
  return patchZip(src, new Map([[PRES, pres], [S(2), part(src, S(2)).replace('<p:sld ', '<p:sld show="0" ')]]));
})();
assert.strictEqual(pptxOutline(withShow).slides[2].hidden, true);
out = pptxEdit(withShow, [{ op: 'delete_slide', slide: 'slide3' }]);
assert.ok(part(out, PRES).includes('<p:sldLst><p:sld r:id="rId2"/></p:sldLst>'), part(out, PRES));
wellFormed(out);
// a duplicate can be deleted in the same call
out = pptxEdit(src, [{ op: 'duplicate_slide', slide: 'slide1' }, { op: 'delete_slide', slide: 'slide1' }]);
assert.deepStrictEqual(pptxOutline(out).slides.map((s) => s.slide), ['slide5', 'slide3', 'slide2', 'slide4']);
wellFormed(out);

// ---------- refusals ----------
throwsWith(() => pptxEdit(src, [{ op: 'delete_slide', slide: 'slide2' }]), /^opération 1 \(delete_slide\) : .*lien/);
throwsWith(() => pptxEdit(src, [{ op: 'duplicate_slide', slide: 'slide4' }]), /^opération 1 \(duplicate_slide\) : .*graphique.*duplique cette diapo dans PowerPoint/);
throwsWith(() => pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:4:0', find: 'Diapositive 1', replace: 'x' }]), /^opération 1 \(replace_text\) : .*numéro de diapo/);
throwsWith(() => pptxEdit(src, [{ op: 'set_paragraph_text', ref: 'slide1:4:0', text: 'x' }]), /^opération 1 \(set_paragraph_text\) : /);
throwsWith(() => pptxEdit(src, [{ op: 'delete_paragraph', ref: 'slide1:2:0' }]), /^opération 1 \(delete_paragraph\) : .*dernier paragraphe/);
throwsWith(() => pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:2:0', find: 'Bilan', replace: 'Bilan' }, { op: 'replace_text', ref: 'slide1:2:0', find: 'absent', replace: 'x' }]),
  /^opération 2 \(replace_text\) : .*introuvable/);
throwsWith(() => pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:3', find: 'absent', replace: 'x' }]), /^opération 1 \(replace_text\) : .*introuvable/);
throwsWith(() => pptxEdit(src, [{ op: 'set_paragraph_text', ref: 'slide1:2:0', text: 'a\nb' }]), /^opération 1 \(set_paragraph_text\) : .*saut de ligne/);
throwsWith(() => pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:2:0', find: 'Bilan', replace: 'x' }, { op: 'delete_slide', slide: 'slide1' }]),
  /^opération 1 \(replace_text\) : .*supprimée par l'opération 2/);
throwsWith(() => pptxEdit(src, [{ op: 'delete_slide', slide: 'slide1' }, { op: 'set_notes', slide: 'slide1', text: 'x' }]),
  /^opération 2 \(set_notes\) : .*supprimée par l'opération 1/);
throwsWith(() => pptxEdit(src, [{ op: 'delete_slide', slide: 'slide1' }, { op: 'move_slide', slide: 'slide1', to: 1 }]),
  /^opération 2 \(move_slide\) : .*supprimée par l'opération 1/);
throwsWith(() => pptxEdit(src, [{ op: 'move_slide', slide: 'slide1', to: 5 }]), /^opération 1 \(move_slide\) : .*position/);
throwsWith(() => pptxEdit(src, [{ op: 'move_slide', slide: 'slide9', to: 1 }]), /^opération 1 \(move_slide\) : .*introuvable/);
throwsWith(() => pptxEdit(src, [{ op: 'format', ref: 'slide1:2:0', color: '#C00000' }]), /^opération 1 \(format\) : .*couleur/);
throwsWith(() => pptxEdit(src, [{ op: 'format', ref: 'slide1:2:0' }]), /^opération 1 \(format\) : /);
throwsWith(() => pptxEdit(src, [{ op: 'insert_paragraph', ref: 'slide1:2', position: 'after', text: 'x' }]), /^opération 1 \(insert_paragraph\) : .*paragraphe/);
throwsWith(() => pptxEdit(src, [{ op: 'insert_paragraph', ref: 'slide1:2:0', position: 'dessous', text: 'x' }]), /^opération 1 \(insert_paragraph\) : .*position/);
throwsWith(() => pptxEdit(src, [{ op: 'replace_text', ref: 'slide1:9:0', find: 'a', replace: 'b' }]), /^opération 1 \(replace_text\) : .*slide1:9/);
throwsWith(() => pptxEdit(src, [{ op: 'merge', ref: 'slide1:2:0' }]), /^opération 1 \(merge\) : /);
throwsWith(() => pptxEdit(src, []), /opération/);
// the last slide stays
let one = src;
for (const s of ['slide3', 'slide4', 'slide1']) one = pptxEdit(one, [{ op: 'delete_slide', slide: s }]);
assert.deepStrictEqual(pptxOutline(one).slides.map((s) => s.slide), ['slide2']);
throwsWith(() => pptxEdit(one, [{ op: 'delete_slide', slide: 'slide2' }]), /^opération 1 \(delete_slide\) : .*dernière diapo/);
// no notes master: set_notes cannot create a notes page
const zipNoMaster = (() => {
  const { patchZip } = require(repo + '/lib/ooxml');
  const relsXml = part(src, PRES_RELS).replace(/<Relationship Id="rId6"[^>]*\/>/, '');
  const pres = part(src, PRES).replace(/<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/, '');
  return patchZip(src, new Map([[PRES_RELS, relsXml], [PRES, pres]]));
})();
throwsWith(() => pptxEdit(zipNoMaster, [{ op: 'set_notes', slide: 'slide3', text: 'x' }]), /^opération 1 \(set_notes\) : .*masque des pages de notes/);

console.log('pptx_edit OK');
