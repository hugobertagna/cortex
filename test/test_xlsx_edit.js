// Excel edit engine (lib/xlsx-edit.js): outline of the sheets and cells, and the operations the
// assistant applies to an .xlsx. Buffer in, Buffer out; the untouched parts stay byte for byte the same.
// The workbook is test/fixtures/docs/Ventes.xlsx, written by test/fixtures/make-ventes.js.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { readZip, patchZip } = require(repo + '/lib/ooxml');
const { extractDoc } = require(repo + '/lib/docs');
const { xlsxOutline, xlsxEdit } = require(repo + '/lib/xlsx-edit');

const src = fs.readFileSync(path.join(__dirname, 'fixtures/docs/Ventes.xlsx'));
const S1 = 'xl/worksheets/sheet1.xml', S2 = 'xl/worksheets/sheet2.xml';
const WB = 'xl/workbook.xml', WB_RELS = 'xl/_rels/workbook.xml.rels', TYPES = '[Content_Types].xml';
const STYLES = 'xl/styles.xml', CHAIN = 'xl/calcChain.xml';
const V = 'Ventes 2026';
const part = (buf, name) => readZip(buf).read(name);
const textOf = (buf) => {
  const dir = fs.mkdtempSync(path.join(scratch, 'xl-'));
  fs.writeFileSync(path.join(dir, 'x.xlsx'), buf);
  return extractDoc(path.join(dir, 'x.xlsx')).text;
};
const cellXml = (buf, file, ref) => {
  const m = part(buf, file).match(new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`));
  return m ? m[0] : null;
};
const styleOf = (buf, file, ref) => Number((cellXml(buf, file, ref).match(/ s="(\d+)"/) || [0, 0])[1]);
const xfs = (buf) => part(buf, STYLES).match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)[1].match(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g);
const countOf = (buf, list) => Number(part(buf, STYLES).match(new RegExp(`<${list} count="(\\d+)"`))[1]);
const edit = (ops, buf) => xlsxEdit(buf || src, ops);
const set = (ref, values, sheet) => ({ op: 'set_cells', sheet: sheet || V, ref, values });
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
const sameExcept = (a, b, changed) => {
  const pa = rawParts(a), pb = rawParts(b);
  for (const [name, data] of pa) {
    if (changed.includes(name)) continue;
    assert.ok(pb.has(name), name + ' disparu');
    assert.ok(pb.get(name).equals(data), name + ' modifié');
  }
};

// ---------- outline ----------
const outline = xlsxOutline(src);
assert.deepStrictEqual(outline.sheets.map((s) => s.name), [V, 'Résumé']);
const ventes = outline.sheets[0];
assert.strictEqual(ventes.used, 'A1:D6');
assert.deepStrictEqual(ventes.merged, ['A6:B6']);
assert.deepStrictEqual(ventes.tables, [{ name: 'TabVentes', ref: 'A1:D4' }]);
assert.strictEqual(ventes.charts, 1);
assert.strictEqual(ventes.hidden, undefined);
assert.strictEqual(ventes.truncated, undefined);
const cell = (sheet, ref) => {
  const c = sheet.cells.find((x) => x.ref === ref);
  assert.ok(c, 'cellule ' + ref + ' absente du plan');
  return c;
};
// the shared formula is expanded for each cell of its range
assert.deepStrictEqual(cell(ventes, 'D3'), { ref: 'D3', value: 12.8, formula: 'B3*C3', type: 'n', numFmt: '#,##0.00\\ "€"' });
assert.strictEqual(cell(ventes, 'D2').formula, 'B2*C2');
assert.strictEqual(cell(ventes, 'D4').formula, 'B4*C4');
assert.strictEqual(cell(ventes, 'D5').formula, 'SUM(D2:D4)');
assert.deepStrictEqual(cell(ventes, 'A1'), { ref: 'A1', value: 'Produit', type: 's' });
assert.deepStrictEqual(cell(ventes, 'B2'), { ref: 'B2', value: 10, type: 'n' });
assert.deepStrictEqual(cell(ventes, 'A6'), { ref: 'A6', value: 'Total des ventes', type: 's', bold: true });
// empty cells (B6, formatted only) are not listed; order is by rows
assert.ok(!ventes.cells.some((c) => c.ref === 'B6'));
assert.deepStrictEqual(ventes.cells.slice(0, 5).map((c) => c.ref), ['A1', 'B1', 'C1', 'D1', 'A2']);
// only the first visible sheet has its cells without `sheet`
assert.strictEqual(outline.sheets[1].cells, undefined);
assert.strictEqual(outline.sheets[1].used, 'A1:B1');
const resume = xlsxOutline(src, { sheet: 'Résumé' }).sheets.find((s) => s.name === 'Résumé');
assert.deepStrictEqual(cell(resume, 'B1'), { ref: 'B1', value: 39.8, formula: "SUM('Ventes 2026'!D2:D4)", type: 'n', numFmt: '#,##0.00\\ "€"' });
const part2 = xlsxOutline(src, { sheet: V, range: 'B2:C3' }).sheets[0];
assert.deepStrictEqual(part2.cells.map((c) => c.ref), ['B2', 'C2', 'B3', 'C3']);
throwsWith(() => xlsxOutline(src, { sheet: 'Inconnue' }), /feuille « Inconnue » introuvable.*Ventes 2026, Résumé/);
throwsWith(() => xlsxOutline(src, { sheet: V, range: 'B2:' }), /plage « B2: » invalide/);
// shared formulas move their relative references only, not $-fixed ones, strings or functions
const tricky = patchZip(src, new Map([[S1, part(src, S1)
  .replace('<f t="shared" ref="D2:D4" si="0">B2*C2</f>', `<f t="shared" ref="D2:D4" si="0">$B2*C$2+SUM('Résumé'!A1:A2)+B:B+2:2+LOG10(B2)&amp;"B2"</f>`)
  .replace('<row r="5" spans="1:4">', '<row r="5" spans="1:4"><c r="B5"><f t="array" ref="B5:C5">B2:C2*2</f><v>20</v></c><c r="C5"><v>3</v></c>')]]));
const trickyCells = xlsxOutline(tricky).sheets[0];
assert.strictEqual(cell(trickyCells, 'D4').formula, `$B4*C$2+SUM('Résumé'!A3:A4)+B:B+4:4+LOG10(B4)&"B2"`);
assert.strictEqual(cell(trickyCells, 'B5').formula, 'B2:C2*2');
assert.strictEqual(cell(trickyCells, 'C5').formula, undefined);
// an array formula is written or emptied whole only
throwsWith(() => edit([set('C5', [[1]])], tricky), /^opération 1 \(set_cells\) : C5 .*formule matricielle de B5:C5/);
assert.match(part(edit([{ op: 'clear', sheet: V, ref: 'B5:C5' }], tricky), S1), /<row r="5"><c r="D5" s="2">/);
// a sheet is found through workbook.xml and its relationship, not by the number of its file
const swapped = patchZip(src, new Map([[WB_RELS, part(src, WB_RELS).replace('worksheets/sheet1.xml', 'X').replace('worksheets/sheet2.xml', 'worksheets/sheet1.xml').replace('X', 'worksheets/sheet2.xml')]]));
assert.strictEqual(xlsxOutline(swapped).sheets[0].used, 'A1:B1');
assert.match(part(edit([set('C1', [[5]])], swapped), S2), /<c r="C1"><v>5<\/v><\/c>/);
// a hidden sheet is said so, and the cells shown are those of the first visible sheet
const hidden = xlsxOutline(patchZip(src, new Map([[WB, part(src, WB).replace('sheetId="1"', 'sheetId="1" state="hidden"')]])));
assert.strictEqual(hidden.sheets[0].hidden, true);
assert.strictEqual(hidden.sheets[0].cells, undefined);
assert.deepStrictEqual(hidden.sheets[1].cells.map((c) => c.ref), ['A1', 'B1']);
// at most 500 non-empty cells per call, cut at whole rows
const bigRows = [];
for (let r = 1; r <= 300; r++) bigRows.push(`<row r="${r}"><c r="A${r}"><v>${r}</v></c><c r="B${r}"><v>${r * 2}</v></c></row>`);
const big = patchZip(src, new Map([[S1, part(src, S1).replace(/<sheetData>[\s\S]*<\/sheetData>/, `<sheetData>${bigRows.join('')}</sheetData>`)]]));
const page1 = xlsxOutline(big, { sheet: V }).sheets[0];
assert.strictEqual(page1.cells.length, 500);
assert.strictEqual(page1.cells[499].ref, 'B250');
assert.deepStrictEqual(page1.truncated, { next: 'A251:B300' });
const page2 = xlsxOutline(big, { sheet: V, range: page1.truncated.next }).sheets[0];
assert.strictEqual(page2.cells.length, 100);
assert.strictEqual(page2.truncated, undefined);

// ---------- set_cells: values ----------
const written = edit([set('B3:C3', [[12, 'Stylo <bleu> & "rouge"']])]);
assert.match(textOf(written), /Cahier\t12\tStylo <bleu> & "rouge"\t12\.8/);
// text goes inline, the shared strings never change; the style of the cell is kept
assert.ok(rawParts(written).get('xl/sharedStrings.xml').equals(rawParts(src).get('xl/sharedStrings.xml')));
assert.strictEqual(cellXml(written, S1, 'C3'), '<c r="C3" s="2" t="inlineStr"><is><t>Stylo &lt;bleu&gt; &amp; "rouge"</t></is></c>');
assert.strictEqual(cellXml(written, S1, 'B3'), '<c r="B3"><v>12</v></c>');
// the touched row loses its spans, the others keep them
assert.match(part(written, S1), /<row r="3">/);
assert.match(part(written, S1), /<row r="2" spans="1:4">/);
// a value changed in a workbook with formulas: Excel recomputes them on opening (fullCalcOnLoad),
// the calcChain stays; every other part is identical byte for byte
assert.match(part(written, WB), /<calcPr calcId="191029" fullCalcOnLoad="1"\/>/);
assert.ok(readZip(written).names.includes(CHAIN));
sameExcept(src, written, [S1, WB]);
assert.deepStrictEqual(readZip(written).names, readZip(src).names);
// without any formula in the workbook, only the sheet changes
const noFormula = patchZip(src, new Map([
  [S1, part(src, S1).replace(/<f[^>]*\/>|<f[^>]*>[^<]*<\/f>/g, '')],
  [S2, part(src, S2).replace(/<f[^>]*\/>|<f[^>]*>[^<]*<\/f>/g, '')],
]));
sameExcept(noFormula, edit([set('B3', [[7]])], noFormula), [S1]);
// booleans, a value in a new row, null empties a cell (keeping its style), '' too
const kinds = edit([set('A8:C8', [[true, false, 'x']]), set('C2', [[null]]), set('B2', [['']])]);
assert.strictEqual(cellXml(kinds, S1, 'A8'), '<c r="A8" t="b"><v>1</v></c>');
assert.strictEqual(cellXml(kinds, S1, 'B8'), '<c r="B8" t="b"><v>0</v></c>');
assert.strictEqual(cellXml(kinds, S1, 'C2'), '<c r="C2" s="2"/>');
assert.strictEqual(cellXml(kinds, S1, 'B2'), null);
assert.match(part(kinds, S1), /<\/row><row r="8"><c r="A8"/);
assert.match(part(kinds, S1), /<dimension ref="A1:D8"\/>/);
const kindsOutline = xlsxOutline(kinds).sheets[0];
assert.deepStrictEqual(cell(kindsOutline, 'A8'), { ref: 'A8', value: true, type: 'b' });
assert.strictEqual(kindsOutline.used, 'A1:D8');
// spaces at the ends are kept
assert.strictEqual(cellXml(edit([set('E1', [[' a  b ']])]), S1, 'E1'), '<c r="E1" t="inlineStr"><is><t xml:space="preserve"> a  b </t></is></c>');

// ---------- set_cells: formulas ----------
const formula = edit([set('F2', [['=B2+1']])]);
const fz = readZip(formula);
assert.ok(!fz.names.includes(CHAIN), 'calcChain.xml encore là');
assert.doesNotMatch(fz.read(WB_RELS), /calcChain/);
assert.doesNotMatch(fz.read(TYPES), /calcChain/);
assert.match(fz.read(WB), /fullCalcOnLoad="1"/);
assert.strictEqual(cellXml(formula, S1, 'F2'), '<c r="F2"><f>B2+1</f></c>');
// cells stay in column order, the dimension grows
assert.match(part(formula, S1), /<c r="D2" s="2"><f t="shared" ref="D2:D4" si="0">B2\*C2<\/f><v>15<\/v><\/c><c r="F2">/);
assert.match(part(formula, S1), /<dimension ref="A1:F6"\/>/);
sameExcept(src, formula, [S1, WB, WB_RELS, TYPES, CHAIN]);
assert.deepStrictEqual(xlsxOutline(formula).sheets[0].cells.find((c) => c.ref === 'F2'), { ref: 'F2', value: null, formula: 'B2+1', type: 'n' });
// a formula replaced by a value, or emptied, drops the calcChain as well
assert.ok(!readZip(edit([set('D5', [[40]])])).names.includes(CHAIN));
const cleared = edit([{ op: 'clear', sheet: V, ref: 'D3:D5' }]);
assert.ok(!readZip(cleared).names.includes(CHAIN));
assert.strictEqual(cellXml(cleared, S1, 'D3'), '<c r="D3" s="2"/>');
assert.strictEqual(cellXml(cleared, S1, 'D5'), '<c r="D5" s="2"/>');
assert.match(cellXml(cleared, S1, 'D2'), /<f t="shared" ref="D2:D4" si="0">B2\*C2<\/f>/);
// a formula Excel could not read is refused (it would "repair" the file and drop it)
const badFormula = (f, re) => throwsWith(() => edit([set('F2', [[f]])]), new RegExp('^opération 1 \\(set_cells\\) : formule de F2 : .*' + re));
badFormula('=SOMME(B2;B3)', 'en anglais, avec des virgules, par ex\\. SUM\\(B2,B3\\)');
badFormula('=SUM(B2;B3)', 'virgules');
badFormula('=SOMME(B2,B3)', '« SOMME » est un nom de fonction en français');
badFormula('=SUM(B2,B3', '1 parenthèse \\( non fermée');
badFormula('=SUM(B2,B3))', 'parenthèse \\) en trop');
badFormula('="abc', 'texte entre guillemets');
badFormula("='Ventes 2026!A1", 'nom de feuille entre apostrophes');
badFormula('=SUM({1,2;3,4}', 'parenthèse');
badFormula('=FILTER(A2:A4,B2:B4>2)', 'fonction matricielle dynamique FILTER non gérée');
badFormula('=_xlfn._xlws.SORT(A2:A4)', 'fonction matricielle dynamique SORT');
badFormula('=LET(x,1,x+1)', 'fonction matricielle dynamique LET');
throwsWith(() => edit([set('F2', [['=  ']])]), /^opération 1 \(set_cells\) : formule vide en F2/);
// ; and ( inside a text, ; inside an array constant, are fine
assert.strictEqual(cellXml(edit([set('F2', [['="a;b("']])]), S1, 'F2'), '<c r="F2"><f>"a;b("</f></c>');
assert.strictEqual(cellXml(edit([set('F2', [['=SUM({1,2;3,4})']])]), S1, 'F2'), '<c r="F2"><f>SUM({1,2;3,4})</f></c>');
// functions newer than Excel 2007 get their _xlfn. prefix, shown without it in the outline
const xlookup = edit([set('F2:F3', [['=XLOOKUP(A2,A:A,B:B)'], ['=ifna(_xlfn.xmatch(1,B:B),"x(")']])]);
assert.strictEqual(cellXml(xlookup, S1, 'F2'), '<c r="F2"><f>_xlfn.XLOOKUP(A2,A:A,B:B)</f></c>');
assert.strictEqual(cellXml(xlookup, S1, 'F3'), '<c r="F3"><f>_xlfn.IFNA(_xlfn.XMATCH(1,B:B),"x(")</f></c>');
const xlookupCells = xlsxOutline(xlookup).sheets[0];
assert.strictEqual(cell(xlookupCells, 'F2').formula, 'XLOOKUP(A2,A:A,B:B)');
assert.strictEqual(cell(xlookupCells, 'F3').formula, 'IFNA(XMATCH(1,B:B),"x(")');
// the statistics, dates, maths and text functions of Excel 2010 and later too; those of Excel 2007 stay as they are
const newer = [
  ['=RANK.EQ(B2,B2:B4)', '_xlfn.RANK.EQ(B2,B2:B4)'],
  ['=PERCENTILE.INC(B2:B4,0.9)+QUARTILE.EXC(B2:B4,1)', '_xlfn.PERCENTILE.INC(B2:B4,0.9)+_xlfn.QUARTILE.EXC(B2:B4,1)'],
  ['=norm.s.inv(0.95)*T.DIST.2T(2,10)', '_xlfn.NORM.S.INV(0.95)*_xlfn.T.DIST.2T(2,10)'],
  ['=NETWORKDAYS.INTL(A2,A3,11)+ISOWEEKNUM(A2)', '_xlfn.NETWORKDAYS.INTL(A2,A3,11)+_xlfn.ISOWEEKNUM(A2)'],
  ['=CEILING.MATH(B2,5)+FLOOR.PRECISE(B3)', '_xlfn.CEILING.MATH(B2,5)+_xlfn.FLOOR.PRECISE(B3)'],
  ['=FORECAST.LINEAR(5,B2:B4,A2:A4)', '_xlfn.FORECAST.LINEAR(5,B2:B4,A2:A4)'],
  ['=TEXTBEFORE(A2,"-")&UNICHAR(9731)&BASE(B2,2)', '_xlfn.TEXTBEFORE(A2,"-")&_xlfn.UNICHAR(9731)&_xlfn.BASE(B2,2)'],
  ['=MEDIAN(B2:B4)+SUMIFS(B2:B4,A2:A4,"x")+IFERROR(1/0,0)+NETWORKDAYS(A2,A3)', 'MEDIAN(B2:B4)+SUMIFS(B2:B4,A2:A4,"x")+IFERROR(1/0,0)+NETWORKDAYS(A2,A3)'],
];
const newerBook = edit([set('F2:F' + (newer.length + 1), newer.map(([f]) => [f]))]);
const newerCells = xlsxOutline(newerBook).sheets[0];
newer.forEach(([f, stored], i) => {
  assert.strictEqual(cellXml(newerBook, S1, 'F' + (i + 2)), `<c r="F${i + 2}"><f>${stored.replace(/&/g, '&amp;')}</f></c>`, f);
  assert.strictEqual(cell(newerCells, 'F' + (i + 2)).formula, stored.replace(/_xlfn\./g, ''), 'outlined without the prefix: ' + f);
});
badFormula('=TEXTSPLIT(A2,",")', 'fonction matricielle dynamique TEXTSPLIT');
// a formula written over a cell that took the shared formula: only that cell changes
const overChild = edit([set('D3', [['=B3*C3*3']])]);
assert.strictEqual(cellXml(overChild, S1, 'D3'), '<c r="D3" s="2"><f>B3*C3*3</f></c>');
assert.strictEqual(cellXml(overChild, S1, 'D4'), cellXml(src, S1, 'D4'));
assert.strictEqual(cell(xlsxOutline(overChild).sheets[0], 'D4').formula, 'B4*C4');
assert.ok(!readZip(overChild).names.includes(CHAIN));
// a workbook without <calcPr> gets one, in schema order
const noCalcPr = patchZip(src, new Map([[WB, part(src, WB).replace('<calcPr calcId="191029"/>', '')]]));
assert.match(part(edit([set('F2', [['=B2+1']])], noCalcPr), WB), /<\/definedNames><calcPr fullCalcOnLoad="1"\/><\/workbook>/);
// rows and cells without an r attribute (allowed, positional)
const noRefs = patchZip(src, new Map([[S1, part(src, S1).replace(/<row r="1"[\s\S]*?(?=<row r="5")/, (seg) => seg.replace(/ r="[A-D]?\d+"/g, ''))]]));
assert.doesNotMatch(part(noRefs, S1).match(/<sheetData>([\s\S]*?)<row r="5"/)[1], / r="/);
const noRefsCells = xlsxOutline(noRefs).sheets[0];
assert.strictEqual(cell(noRefsCells, 'D3').formula, 'B3*C3');
assert.strictEqual(cell(noRefsCells, 'B2').value, 10);
const noRefsOut = part(edit([set('B3', [[12]])], noRefs), S1);
assert.match(noRefsOut, /<row r="2" spans="1:4"><c t="s"><v>4<\/v><\/c><c><v>10<\/v><\/c>/); // untouched: numbered, cells as they were
// touched: every cell gets its r (added after the attributes it had)
assert.match(noRefsOut, /<row r="3"><c t="s" r="A3"><v>5<\/v><\/c><c r="B3"><v>12<\/v><\/c><c s="2" r="C3"><v>3\.2<\/v><\/c><c s="2" r="D3"><f t="shared" si="0"\/>/);
// the whole shared formula written at once is allowed
const whole = edit([set('D2:D4', [['=B2*C2*2'], ['=B3*C3*2'], ['=B4*C4*2']])]);
assert.strictEqual(cellXml(whole, S1, 'D3'), '<c r="D3" s="2"><f>B3*C3*2</f></c>');

// ---------- set_cells: dates ----------
const dated = edit([set('A9', [[{ date: '2027-01-15' }]])]);
const a9 = cellXml(dated, S1, 'A9');
assert.match(a9, /^<c r="A9" s="(\d+)"><v>46402<\/v><\/c>$/);
assert.match(xfs(dated)[styleOf(dated, S1, 'A9')], /numFmtId="14"/);
assert.strictEqual(countOf(dated, 'cellXfs'), 4);
assert.deepStrictEqual(cell(xlsxOutline(dated).sheets[0], 'A9'), { ref: 'A9', value: '2027-01-15', type: 'd', numFmt: 'mm-dd-yy' });
// a cell already formatted as a date keeps its format; no new xf
const redated = edit([set('A9', [[{ date: '1900-02-28' }]])], dated);
assert.strictEqual(cellXml(redated, S1, 'A9'), a9.replace('46402', '59'));
assert.strictEqual(countOf(redated, 'cellXfs'), 4);
// the 1904 calendar
const b1904 = patchZip(src, new Map([[WB, part(src, WB).replace('<workbookPr/>', '<workbookPr date1904="1"/>')]]));
assert.match(cellXml(edit([set('A9', [[{ date: '2027-01-15' }]])], b1904), S1, 'A9'), /<v>44940<\/v>/);

// ---------- format ----------
const fmt = edit([{ op: 'format', sheet: V, ref: 'A1:D1', bold: true, fill: 'FFFF00' }]);
const s1 = styleOf(fmt, S1, 'A1');
assert.strictEqual(s1, 3);
for (const ref of ['B1', 'C1', 'D1']) assert.strictEqual(styleOf(fmt, S1, ref), s1);
assert.strictEqual(countOf(fmt, 'cellXfs'), 4);
assert.strictEqual(countOf(fmt, 'fills'), 3);
assert.strictEqual(countOf(fmt, 'fonts'), 2); // the bold Calibri already there is reused
assert.match(xfs(fmt)[s1], /fontId="1"/);
assert.match(part(fmt, STYLES), /<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"\/><bgColor indexed="64"\/><\/patternFill><\/fill><\/fills>/);
sameExcept(src, fmt, [S1, STYLES]);
// the same format again reuses the same xf
const fmt2 = edit([{ op: 'format', sheet: V, ref: 'A2', bold: true, fill: 'FFFF00' }], fmt);
assert.strictEqual(styleOf(fmt2, S1, 'A2'), s1);
assert.strictEqual(countOf(fmt2, 'cellXfs'), 4);
assert.deepStrictEqual(cell(xlsxOutline(fmt2).sheets[0], 'A2'), { ref: 'A2', value: 'Stylo', type: 's', bold: true, fill: 'FFFF00' });
// colour, italic, a new number format, alignment and borders; an empty cell gets created
const fmt3 = edit([{ op: 'format', sheet: V, ref: 'C2:C3', italic: true, color: 'c00000', numFmt: '0.000', align: 'center', border: 'thin' },
  { op: 'format', sheet: V, ref: 'F7', numFmt: '0.00%' }]);
const c2xf = xfs(fmt3)[styleOf(fmt3, S1, 'C2')];
assert.match(c2xf, /numFmtId="165"/);
assert.match(c2xf, /<alignment horizontal="center"\/>/);
assert.match(part(fmt3, STYLES), /<numFmts count="2">.*<numFmt numFmtId="165" formatCode="0\.000"\/><\/numFmts>/);
assert.match(part(fmt3, STYLES), /<font><i\/><sz val="11"\/><color rgb="FFC00000"\/><name val="Calibri"\/><family val="2"\/><\/font>/);
assert.match(part(fmt3, STYLES), /<border><left style="thin"><color indexed="64"\/><\/left>/);
assert.strictEqual(styleOf(fmt3, S1, 'C3'), styleOf(fmt3, S1, 'C2'));
assert.match(xfs(fmt3)[styleOf(fmt3, S1, 'F7')], /numFmtId="10"/); // built-in 0.00%
assert.match(cellXml(fmt3, S1, 'F7'), /^<c r="F7" s="\d+"\/>$/);
assert.deepStrictEqual(cell(xlsxOutline(fmt3).sheets[0], 'C2'), { ref: 'C2', value: 1.5, type: 'n', italic: true, color: 'C00000', numFmt: '0.000' });
// styles.xml without <numFmts>: it is created as the first child
const noFmts = patchZip(src, new Map([[STYLES, part(src, STYLES).replace(/<numFmts[\s\S]*?<\/numFmts>/, '').replace('numFmtId="164"', 'numFmtId="4"')]]));
assert.match(part(edit([{ op: 'format', sheet: V, ref: 'B2', numFmt: '0.000' }], noFmts), STYLES),
  /<styleSheet [^>]*><numFmts count="1"><numFmt numFmtId="164" formatCode="0\.000"\/><\/numFmts><fonts /);
// fill: null takes the fill away
const unfilled = edit([{ op: 'format', sheet: V, ref: 'A1', fill: null }], fmt);
assert.match(xfs(unfilled)[styleOf(unfilled, S1, 'A1')], /fillId="0"/);
throwsWith(() => edit([{ op: 'format', sheet: V, ref: 'A1', color: '#FF0000' }]), /^opération 1 \(format\) : .*couleur/);
throwsWith(() => edit([{ op: 'format', sheet: V, ref: 'A1', align: 'middle' }]), /^opération 1 \(format\) : .*alignement/);
throwsWith(() => edit([{ op: 'format', sheet: V, ref: 'A1' }]), /^opération 1 \(format\) : aucune mise en forme/);

// ---------- column_width ----------
const wide = edit([{ op: 'column_width', sheet: V, cols: 'B', width: 20 }]);
assert.match(part(wide, S1), /<cols><col min="1" max="1" width="14\.7109375" customWidth="1"\/><col min="2" max="2" width="20\.7109375" customWidth="1"\/><col min="3" max="4" width="14\.7109375" customWidth="1"\/><\/cols>/);
sameExcept(src, wide, [S1]);
const wide2 = edit([{ op: 'column_width', sheet: 'Résumé', cols: 'A:B', width: 30 }]);
assert.match(part(wide2, S2), /<sheetFormatPr defaultRowHeight="15"\/><cols><col min="1" max="2" width="30\.7109375" customWidth="1"\/><\/cols><sheetData>/);
const wide3 = edit([{ op: 'column_width', sheet: V, cols: 'C:F', width: 10 }]);
assert.match(part(wide3, S1), /<col min="1" max="2" width="14\.7109375" customWidth="1"\/><col min="3" max="4" width="10\.7109375" customWidth="1"\/><col min="5" max="6" width="10\.7109375" customWidth="1"\/><\/cols>/);
throwsWith(() => edit([{ op: 'column_width', sheet: V, cols: 'B2', width: 10 }]), /^opération 1 \(column_width\) : .*colonnes/);
throwsWith(() => edit([{ op: 'column_width', sheet: V, cols: 'B', width: 0 }]), /^opération 1 \(column_width\) : .*largeur/);

// ---------- rename_sheet ----------
const renamed = edit([{ op: 'rename_sheet', sheet: V, name: 'Ventes' }]);
assert.match(part(renamed, S2), /<f>SUM\(Ventes!D2:D4\)<\/f>/);
assert.match(part(renamed, WB), /<sheet name="Ventes" sheetId="1" r:id="rId1"\/>/);
assert.match(part(renamed, WB), /<definedName name="Total">Ventes!\$D\$5<\/definedName>/);
assert.match(part(renamed, 'xl/charts/chart1.xml'), /<c:f>Ventes!\$D\$2:\$D\$4<\/c:f>/);
assert.doesNotMatch(part(renamed, 'xl/charts/chart1.xml'), /Ventes 2026/);
assert.match(part(renamed, 'docProps/app.xml'), /<vt:lpstr>Ventes<\/vt:lpstr><vt:lpstr>Résumé<\/vt:lpstr>/);
assert.deepStrictEqual(xlsxOutline(renamed).sheets.map((s) => s.name), ['Ventes', 'Résumé']);
// no formula changed value: the calcChain and the cached values stay
assert.ok(readZip(renamed).names.includes(CHAIN));
sameExcept(src, renamed, [S2, WB, 'xl/charts/chart1.xml', 'docProps/app.xml']);
// a name that needs quotes; the next operations find the sheet by its new name
const quoted = edit([{ op: 'rename_sheet', sheet: V, name: "L'an 2027" }, set('B2', [[11]], "L'an 2027")]);
assert.match(part(quoted, S2), /<f>SUM\('L''an 2027'!D2:D4\)<\/f>/);
assert.match(part(quoted, WB), /<sheet name="L&apos;an 2027"/);
assert.strictEqual(cellXml(quoted, S1, 'B2'), '<c r="B2"><v>11</v></c>');
// hyperlinks, validations and conditional formats of other sheets follow; another book's sheet does not
const linked = patchZip(src, new Map([[S2, part(src, S2)
  .replace('</sheetData>', `</sheetData><conditionalFormatting sqref="B1"><cfRule type="expression" dxfId="0" priority="1"><formula>'Ventes 2026'!$D$5&gt;10</formula></cfRule></conditionalFormatting>`
    + `<dataValidations count="1"><dataValidation type="list" sqref="A2"><formula1>'Ventes 2026'!$A$2:$A$4</formula1></dataValidation></dataValidations>`
    + `<hyperlinks><hyperlink ref="A1" location="'Ventes 2026'!A1" display="Ventes"/></hyperlinks>`)
  .replace("SUM('Ventes 2026'!D2:D4)", "SUM('Ventes 2026'!D2:D4)+[1]'Ventes 2026'!A1+'[1]Ventes 2026'!A1")]]));
const linkedOut = part(edit([{ op: 'rename_sheet', sheet: V, name: 'Ventes' }], linked), S2);
assert.match(linkedOut, /<formula>Ventes!\$D\$5&gt;10<\/formula>/);
assert.match(linkedOut, /<formula1>Ventes!\$A\$2:\$A\$4<\/formula1>/);
assert.match(linkedOut, /<hyperlink ref="A1" location="Ventes!A1" display="Ventes"\/>/);
assert.match(linkedOut, /<f>SUM\(Ventes!D2:D4\)\+\[1\]'Ventes 2026'!A1\+'\[1\]Ventes 2026'!A1<\/f>/);
// only the case changes: allowed
assert.match(part(edit([{ op: 'rename_sheet', sheet: 'Résumé', name: 'RÉSUMÉ' }]), WB), /<sheet name="RÉSUMÉ"/);
throwsWith(() => edit([{ op: 'rename_sheet', sheet: V, name: 'résumé' }]), /^opération 1 \(rename_sheet\) : .*existe déjà/);
throwsWith(() => edit([{ op: 'rename_sheet', sheet: V, name: 'a'.repeat(32) }]), /^opération 1 \(rename_sheet\) : .*31 caractères/);
throwsWith(() => edit([{ op: 'rename_sheet', sheet: V, name: 'Ventes/2026' }]), /^opération 1 \(rename_sheet\) : .*caractères/);
throwsWith(() => edit([{ op: 'rename_sheet', sheet: V, name: '' }]), /^opération 1 \(rename_sheet\) : /);

// ---------- refusals ----------
throwsWith(() => edit([set('D2', [[1]])]), /^opération 1 \(set_cells\) : D2 .*formule partagée.*D2:D4/);
throwsWith(() => edit([{ op: 'clear', sheet: V, ref: 'D2' }]), /^opération 1 \(clear\) : D2 .*formule partagée/);
throwsWith(() => edit([set('B6', [['x']])]), /^opération 1 \(set_cells\) : B6 .*fusion A6:B6.*A6/);
throwsWith(() => edit([set('A1', [['Article']])]), /^opération 1 \(set_cells\) : A1 .*en-tête du tableau « TabVentes »/);
throwsWith(() => edit([set('A1', [['x']], 'Inconnue')]), /^opération 1 \(set_cells\) : feuille « Inconnue » introuvable/);
throwsWith(() => edit([set('B3', [[1]]), set('A1', [[1]], 'Inconnue')]), /^opération 2 \(set_cells\) : /);
throwsWith(() => edit([set('B0', [[1]])]), /^opération 1 \(set_cells\) : adresse « B0 » invalide/);
throwsWith(() => edit([set('XFE1', [[1]])]), /^opération 1 \(set_cells\) : adresse « XFE1 » invalide/);
throwsWith(() => edit([set('B2:C3', [[1, 2]])]), /^opération 1 \(set_cells\) : .*2 lignes de 2 valeurs/);
throwsWith(() => edit([set('B2:C2', [[1]])]), /^opération 1 \(set_cells\) : .*1 ligne de 2 valeurs/);
throwsWith(() => edit([set('B2', [[{ date: '2027-02-30' }]])]), /^opération 1 \(set_cells\) : .*date/);
throwsWith(() => edit([set('B2', [[NaN]])]), /^opération 1 \(set_cells\) : .*valeur/);
throwsWith(() => edit([{ op: 'clear', sheet: V, ref: 'A1:J1001' }]), /^opération 1 \(clear\) : .*10 000/);
throwsWith(() => edit([{ op: 'format', sheet: V, ref: 'A1:J600', bold: true }, { op: 'format', sheet: V, ref: 'A601:J1100', bold: true }]),
  /^opération 2 \(format\) : .*10 000/);
throwsWith(() => edit([{ op: 'delete_sheet', sheet: V }]), /^opération 1 \(delete_sheet\) : opération inconnue/);
throwsWith(() => edit([]), /aucune opération/);
throwsWith(() => xlsxEdit(fs.readFileSync(path.join(__dirname, 'fixtures/docs/Contrat.docx')), [set('A1', [[1]])]), /pas un classeur Excel/);

console.log('xlsx_edit OK');
