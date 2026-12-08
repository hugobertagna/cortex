// The grid of a workbook: public/sheet-calc.js (formulas typed in French, formats, typing, the display-only calculator),
// xlsxGrid of the engine, and the routes GET / POST /api/office/grid (a cell typed in the page is written to the file).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const C = require(repo + '/public/sheet-calc');
const { xlsxGrid, xlsxEdit, xlsxOutline } = require(repo + '/lib/xlsx-edit');

const ventes = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Ventes.xlsx'));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };
const sp = (s) => s.replace(/[  ]/g, ' '); // the thousands separator, whatever the space

// ---------- addresses, dates ----------
assert.strictEqual(C.colName(1), 'A');
assert.strictEqual(C.colName(27), 'AA');
assert.strictEqual(C.colName(16384), 'XFD');
assert.strictEqual(C.colNum('xfd'), 16384);
assert.deepStrictEqual(C.parseRef('$B$12'), { r: 12, c: 2 });
assert.strictEqual(C.parseRef('B'), null);
assert.deepStrictEqual(C.parseRange('C3:A1'), { r1: 1, c1: 1, r2: 3, c2: 3 });
assert.strictEqual(C.isoToSerial('2026-01-05'), 46027);
assert.strictEqual(C.serialToIso(46027), '2026-01-05');
assert.strictEqual(C.serialToIso(46027.5), '2026-01-05 12:00:00');
assert.strictEqual(C.serialToIso(0.5), '12:00:00');
assert.strictEqual(C.isoToSerial('12:00:00'), 0.5);
assert.strictEqual(C.isoToSerial('1900-01-01'), 1, 'Excel counts a 29 February 1900');
assert.strictEqual(C.isoToSerial('2026-01-05', true), 46027 - 1462, 'the 1904 calendar');

// ---------- formulas: French typing <-> the English of the file ----------
assert.strictEqual(C.toEnglish('SOMME(A1:A3;2,5)*si(b2>1,5;"a;b";VRAI)'), 'SUM(A1:A3,2.5)*IF(B2>1.5,"a;b",TRUE)');
assert.strictEqual(C.toEnglish("NB.SI('Feuille; une'!A:A;\">1,5\")"), "COUNTIF('Feuille; une'!A:A,\">1,5\")", 'texts and sheet names are kept');
assert.strictEqual(C.toEnglish('$A$1+A$2*1,5'), '$A$1+A$2*1.5');
assert.strictEqual(C.toEnglish('abs(a1)'), 'ABS(A1)', 'a name without a French one is kept, in capitals');
assert.strictEqual(C.toFrench('ROUND(SUM($A$1:A3,2.5),1)&"x,y"'), 'ARRONDI(SOMME($A$1:A3;2,5);1)&"x,y"');
assert.strictEqual(C.toFrench('IF(TRUE,VLOOKUP(A1,B:C,2,FALSE),0)'), 'SI(VRAI;RECHERCHEV(A1;B:C;2;FAUX);0)');
for (const f of ['SUM(A1:B2,3.25)', 'IF(A1>=2,"oui, non",COUNTIF(B:B,"<>0"))', 'ROUNDUP(A1/1.2,2)']) assert.strictEqual(C.toEnglish(C.toFrench(f)), f, 'round trip ' + f);
// a formula copied elsewhere: addresses without $ follow
assert.strictEqual(C.shiftFormula('SUM(A1:$B$2)+C3*LOG10(2)+$D4+E$5', 2, 1), 'SUM(B3:$B$2)+D5*LOG10(2)+$D6+F$5');
assert.strictEqual(C.shiftFormula('"A1"&A1', 1, 0), '"A1"&A2', 'a text is not an address');
assert.strictEqual(C.shiftFormula('A1+B2', -1, 0), '#REF!+B1');

// ---------- what is typed ----------
const now = new Date(2026, 11, 6);
const typed = (s, cell) => C.parseInput(s, cell, { now });
assert.deepStrictEqual(typed(''), { value: null });
assert.deepStrictEqual(typed('  '), { value: null });
assert.deepStrictEqual(typed('12,5'), { value: 12.5 });
assert.deepStrictEqual(typed('-3'), { value: -3 });
assert.deepStrictEqual(typed('1 234,5'), { value: 1234.5 });
assert.deepStrictEqual(typed('1 234,5'), { value: 1234.5 });
assert.deepStrictEqual(typed('1.5'), { value: 1.5 });
assert.deepStrictEqual(typed('15%'), { value: 0.15, numFmt: '0%' });
assert.deepStrictEqual(typed('12,5 %'), { value: 0.125, numFmt: '0.00%' });
assert.deepStrictEqual(typed('15%', { numFmt: '0.0%' }), { value: 0.15 }, 'a percent cell keeps its format');
assert.deepStrictEqual(typed('3 €'), { value: 3, numFmt: '#,##0.00\\ "€"' });
assert.deepStrictEqual(typed('3 €', { numFmt: '0.00' }), { value: 3 });
assert.deepStrictEqual(typed('0612345678'), { value: '0612345678' }, 'a phone number is not a number');
assert.deepStrictEqual(typed('01000'), { value: '01000' });
assert.deepStrictEqual(typed('0,5'), { value: 0.5 });
assert.deepStrictEqual(typed('0'), { value: 0 });
assert.deepStrictEqual(typed('06/12'), { value: { date: '2026-12-06' } }, 'no year: this one');
assert.deepStrictEqual(typed('1/2/27'), { value: { date: '2027-02-01' } });
assert.deepStrictEqual(typed('12.03.2027'), { value: { date: '2027-03-12' } });
assert.deepStrictEqual(typed('2027-03-12'), { value: { date: '2027-03-12' } });
assert.deepStrictEqual(typed('30/02/2026'), { value: '30/02/2026' }, 'not a date: a text');
assert.deepStrictEqual(typed('3-5'), { value: '3-5' });
assert.deepStrictEqual(typed('vrai'), { value: true });
assert.deepStrictEqual(typed('FAUX'), { value: false });
assert.deepStrictEqual(typed('=somme(a1;b2)'), { value: '=SUM(A1,B2)' });
assert.deepStrictEqual(typed('='), { value: '=' });
assert.deepStrictEqual(typed("'12"), { value: '12' }, 'an apostrophe forces a text');
assert.deepStrictEqual(typed(' bonjour'), { value: ' bonjour' });
// what the formula bar shows, and what is written back as it was
assert.strictEqual(C.editText({ formula: 'SUM(D2:D4)*1.2', value: 3, type: 'n' }), '=SOMME(D2:D4)*1,2');
assert.strictEqual(C.editText({ value: 0.125, type: 'n', numFmt: '0.0%' }), '12,5%');
assert.strictEqual(C.editText({ value: 1234.5, type: 'n', numFmt: '#,##0.00\\ "€"' }), '1234,5');
assert.strictEqual(C.editText({ value: '2026-01-05', type: 'd' }), '05/01/2026');
assert.strictEqual(C.editText({ value: '2026-01-05 14:07:00', type: 'd' }), '05/01/2026 14:07:00');
assert.strictEqual(C.editText({ value: true, type: 'b' }), 'VRAI');
assert.strictEqual(C.editText(undefined), '');
assert.strictEqual(C.rawValue({ formula: 'B2*C2', value: 15, type: 'n' }), '=B2*C2');
assert.strictEqual(C.rawValue({ value: '2026-01-05 12:00:00', type: 'd' }), 46027.5, 'a date goes back as its number: the cell keeps its format');
assert.strictEqual(C.rawValue({ value: 'x', type: 's' }), 'x');
assert.strictEqual(C.rawValue(undefined), null);
// typing a cell again as the bar shows it changes nothing
for (const cell of [{ value: 0.125, type: 'n', numFmt: '0.0%' }, { value: 1234.5, type: 'n' }, { value: true, type: 'b' }, { value: 'texte', type: 's' }]) {
  assert.deepStrictEqual(typed(C.editText(cell), cell).value, cell.value);
}
assert.deepStrictEqual(typed(C.editText({ value: '2026-01-05', type: 'd' })).value, { date: '2026-01-05' });

// ---------- what a cell shows ----------
assert.strictEqual(sp(C.formatNumber(1234.5, '#,##0.00')), '1 234,50');
assert.strictEqual(sp(C.formatNumber(1234.5, '#,##0.00\\ "€"')), '1 234,50 €');
assert.strictEqual(sp(C.formatNumber(-1234.5, '#,##0.00\\ "€"')), '-1 234,50 €');
assert.strictEqual(C.formatNumber(0.256, '0%'), '26%');
assert.strictEqual(C.formatNumber(-0.256, '0.0%'), '-25,6%');
assert.strictEqual(C.formatNumber(1234567, '0.00E+00'), '1,23E+06');
assert.strictEqual(C.formatNumber(-5, '#,##0 ;(#,##0)'), '(5)');
assert.strictEqual(C.formatNumber(1.005, '0.00'), '1,01');
assert.strictEqual(C.formatNumber(3, '0.00'), '3,00');
assert.strictEqual(C.formatNumber(3.14159, '0.0#'), '3,14');
assert.strictEqual(C.formatNumber(0.1 + 0.2), '0,3');
assert.strictEqual(C.formatNumber(42, 'General'), '42');
assert.strictEqual(C.formatNumber(1234567, '#,##0,'), sp('1 235').replace(' ', ' '));
assert.strictEqual(sp(C.formatNumber(5, '[$€-40C] #,##0')), '€ 5');
assert.strictEqual(sp(C.formatNumber(0, '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-')), '- €');
assert.strictEqual(C.formatDate('2026-01-05', 'mm-dd-yy'), '05/01/2026', 'the short date follows the language');
assert.strictEqual(C.formatDate('2026-01-05', 'dd/mm/yyyy'), '05/01/2026');
assert.strictEqual(C.formatDate('2026-01-05', 'd-mmm-yy'), '5-janv.-26');
assert.strictEqual(C.formatDate('2026-01-05', 'dddd d mmmm yyyy'), 'lundi 5 janvier 2026');
assert.strictEqual(C.formatDate('2026-01-05 14:07:00', 'dd/mm/yyyy hh:mm'), '05/01/2026 14:07');
assert.strictEqual(C.formatDate('14:07:09', 'h:mm:ss'), '14:07:09');
assert.strictEqual(C.formatDate('14:07:09', 'mm:ss'), '07:09');
assert.strictEqual(C.formatDate('14:07:00', 'h:mm AM/PM'), '2:07 PM');
assert.deepStrictEqual(C.display(null), { text: '', align: 'left' });
assert.deepStrictEqual(C.display('x', 's'), { text: 'x', align: 'left' });
assert.deepStrictEqual(C.display(true, 'b'), { text: 'VRAI', align: 'center' });
assert.deepStrictEqual(C.display({ error: '#DIV/0!' }, 'n'), { text: '#DIV/0!', align: 'center', error: true });
assert.deepStrictEqual(C.display('#N/A', 'e'), { text: '#N/A', align: 'center', error: true });
assert.deepStrictEqual(C.display(46027, 'd', 'dd/mm/yyyy'), { text: '05/01/2026', align: 'right' }, 'a date calculated here');
assert.deepStrictEqual(C.display('2026-01-05', 'd', null), { text: '05/01/2026', align: 'right' });
assert.deepStrictEqual(C.display(12, 'e'), { text: '12', align: 'right' }, 'a formula that was in error, calculated now');

// ---------- the calculator (display only) ----------
const base = [
  { ref: 'A1', value: 2, type: 'n' }, { ref: 'A2', value: 3, type: 'n' }, { ref: 'A3', value: 'x', type: 's' },
  { ref: 'B1', value: '2026-01-05', type: 'd' }, { ref: 'B2', value: true, type: 'b' }, { ref: 'B3', value: '#N/A', type: 'e' },
  { ref: 'C1', value: 'Stylo', type: 's' }, { ref: 'C2', value: 'Cahier', type: 's' }, { ref: 'C3', value: 'stylo', type: 's' },
];
const calc = (f, extra = []) => { const m = C.calc([...base, ...extra, { ref: 'Z9', formula: f, type: 'n' }], { now }); return m.has('Z9') ? m.get('Z9').value : undefined; };
assert.strictEqual(calc('SUM(A1:A3)'), 5, 'texts of a range are skipped');
assert.strictEqual(calc('SUM(A1:A2,"4",TRUE)'), 10, 'direct arguments are converted');
assert.strictEqual(calc('AVERAGE(A1:A3)'), 2.5);
assert.strictEqual(calc('MIN(A1:A3)+MAX(A1:A3)*PRODUCT(A1:A2)'), 20);
assert.strictEqual(calc('COUNT(A1:B3)'), 3, 'a date is a number');
assert.strictEqual(calc('COUNTA(A1:A5)'), 3);
assert.strictEqual(calc('COUNTBLANK(A1:A5)'), 2);
assert.strictEqual(calc('COUNTIF(A1:A3,">2")'), 1);
assert.strictEqual(calc('COUNTIF(C1:C3,"stylo")'), 2, 'texts are compared without case');
assert.strictEqual(calc('COUNTIF(C1:C3,"s*")'), 2);
assert.strictEqual(calc('SUMIF(C1:C3,"stylo",A1:A3)'), 2);
assert.strictEqual(calc('SUMIF(A1:A3,">=2")'), 5);
assert.strictEqual(calc('AVERAGEIF(A1:A3,"<>2")'), 3);
assert.strictEqual(calc('-A1^2'), 4, 'as Excel: the minus first');
assert.strictEqual(calc('2+3*4^2/8-1'), 7);
assert.strictEqual(calc('10%*A1'), 0.2);
assert.strictEqual(calc('A1&"-"&A2&C1'), '2-3Stylo');
assert.strictEqual(calc('IF(A1>1,"oui","non")'), 'oui');
assert.strictEqual(calc('IF(A9="",1,2)'), 1, 'an empty cell');
assert.strictEqual(calc('IF(AND(A1=2,OR(A2>5,NOT(B2))),1,0)'), 0);
assert.strictEqual(calc('ROUND(2.675,2)'), 2.68);
assert.strictEqual(calc('ROUNDUP(2.001,1)+ROUNDDOWN(2.99,1)+INT(-1.5)+TRUNC(-1.5)'), 2.1 + 2.9 - 2 - 1);
assert.strictEqual(calc('MOD(-1,3)+ABS(-2)+SQRT(16)+POWER(2,3)'), 16);
assert.strictEqual(calc('LEN(C1)&UPPER(C1)&LOWER(C1)&LEFT(C2,2)&RIGHT(C2,2)&MID(C2,2,3)'), '5STYLOstyloCaerahi');
assert.strictEqual(calc('CONCATENATE(A1," ",TRIM("  a   b "))'), '2 a b');
assert.strictEqual(calc('B1+1'), 46028, 'a date is its number');
assert.strictEqual(calc('YEAR(B1)*10000+MONTH(B1)*100+DAY(B1)'), 20260105);
assert.strictEqual(calc('TODAY()'), C.isoToSerial('2026-12-06'));
assert.strictEqual(calc('MEDIAN(A1:A2,10)'), 3);
assert.deepStrictEqual(calc('A1/0'), { error: '#DIV/0!' });
assert.deepStrictEqual(calc('A3+1'), { error: '#VALUE!' });
assert.deepStrictEqual(calc('B3+1'), { error: '#N/A' }, 'an error of the file goes through');
assert.strictEqual(calc('IFERROR(A1/0,"n")'), 'n');
assert.strictEqual(calc('IFERROR(A1/1,"n")'), 2);
assert.strictEqual(calc('0.1+0.2'), 0.3, 'no binary noise');
// what it cannot calculate is left to the value of the file
assert.strictEqual(calc('VLOOKUP(1,A1:A3,1)'), undefined, 'a function it does not know');
assert.strictEqual(calc("Feuil2!A1+1"), undefined, 'another sheet');
assert.strictEqual(calc("'Ventes 2026'!A1"), undefined);
assert.strictEqual(calc('Total*2'), undefined, 'a defined name');
assert.strictEqual(calc('Z9+1'), undefined, 'a loop');
assert.strictEqual(calc('SUM(A:A)'), undefined, 'a whole column');
assert.strictEqual(calc('SUM('), undefined);
assert.strictEqual(calc('Y1+1', [{ ref: 'Y1', formula: 'XLOOKUP(1,A:A,B:B)', value: 7, type: 'n' }]), undefined, 'it depends on one');
// formulas chain, whatever their order in the list
const chain = C.calc([{ ref: 'A3', formula: 'A2*2', type: 'n' }, { ref: 'A2', formula: 'A1+1', type: 'n' }, { ref: 'A1', value: 1, type: 'n' }]);
assert.strictEqual(chain.get('A3').value, 4);
assert.strictEqual(chain.get('A2').value, 2);

// ---------- the engine: one sheet for the grid ----------
const g = xlsxGrid(ventes);
assert.deepStrictEqual(g.sheets, [{ name: 'Ventes 2026' }, { name: 'Résumé' }]);
assert.strictEqual(g.sheet, 'Ventes 2026');
assert.strictEqual(g.used, 'A1:D6');
assert.deepStrictEqual(g.merged, ['A6:B6']);
assert.deepStrictEqual(g.tables, [{ name: 'TabVentes', ref: 'A1:D4' }]);
assert.strictEqual(g.charts, 1);
assert.strictEqual(g.cols.length, 1);
assert.ok(g.cols[0].min === 1 && g.cols[0].max === 4 && g.cols[0].width > 10);
assert.deepStrictEqual(g.cells, xlsxOutline(ventes).sheets[0].cells, 'the same cells as the outline of the assistant');
assert.strictEqual(g.recalc, undefined);
assert.strictEqual(g.truncated, undefined);
assert.strictEqual(xlsxGrid(ventes, { sheet: 'Résumé' }).sheet, 'Résumé');
assert.strictEqual(xlsxGrid(ventes, { sheet: 'résumé' }).sheet, 'Résumé');
assert.strictEqual(xlsxGrid(ventes, { sheet: 'Disparue' }).sheet, 'Ventes 2026', 'a sheet that is gone: the first one');
// the grid shows what the page calculates from these cells: the cached results of Excel
const shown = C.calc(g.cells);
for (const c of g.cells.filter((x) => x.formula)) assert.strictEqual(shown.get(c.ref).value, c.value, c.ref);
// far more cells than the 500 of the outline, in one answer
const wide = Array.from({ length: 60 }, (_, i) => Array.from({ length: 20 }, (_, j) => i * 20 + j));
const big = xlsxEdit(ventes, [{ op: 'set_cells', sheet: 'Résumé', ref: 'A3:T62', values: wide }]);
const gb = xlsxGrid(big, { sheet: 'Résumé' });
assert.strictEqual(gb.cells.length, 1202);
assert.strictEqual(gb.truncated, undefined);
assert.strictEqual(gb.recalc, true, 'values written without Excel: its cached results may be old');
assert.ok(xlsxOutline(big, { sheet: 'Résumé' }).sheets[1].truncated, 'the outline of the assistant is still cut at 500');

(async () => {
  // ---------- the routes ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'sheet-grid-'));
  fs.writeFileSync(path.join(vaultDir, 'Ventes.xlsx'), ventes);
  fs.writeFileSync(path.join(vaultDir, 'Deck.pptx'), fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Deck.pptx')));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const H = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const api = (p, method = 'GET', body) => fetch(srv.url + p, { method, headers: method === 'GET' ? {} : H, body: body ? JSON.stringify(body) : undefined });
  const file = path.join(vaultDir, 'Ventes.xlsx');
  const cellOf = (data, ref) => data.cells.find((c) => c.ref === ref);
  try {
    await until(() => ['Ventes.xlsx', 'Deck.pptx'].every((id) => { const n = srv.vault.notes.get(id); return n && n.textStatus !== 'pending'; }), 'lecture des documents');

    // read: the first visible sheet, or the one asked for
    let r = await api('/api/office/grid?id=Ventes.xlsx');
    assert.strictEqual(r.status, 200);
    let data = await r.json();
    assert.strictEqual(data.sheet, 'Ventes 2026');
    assert.strictEqual(data.cells.length, 18);
    assert.strictEqual(data.mtime, srv.vault.notes.get('Ventes.xlsx').mtime, 'the page tells its own writes from changes made elsewhere');
    assert.strictEqual((await (await api('/api/office/grid?id=Ventes.xlsx&sheet=' + encodeURIComponent('Résumé'))).json()).sheet, 'Résumé');
    assert.strictEqual((await api('/api/office/grid?id=Nope.xlsx')).status, 404);
    assert.strictEqual((await api('/api/office/grid?id=Deck.pptx')).status, 404, 'workbooks only');
    assert.strictEqual((await api('/api/office/grid?id=Note')).status, 404);
    // opening it keeps a first version
    let h = await (await api('/api/history?id=Ventes.xlsx')).json();
    assert.strictEqual(h.versions.length, 1);

    // a cell typed in the page: written to the file, the answer is the sheet as the file has it now
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'B2', value: 25 }] });
    assert.strictEqual(r.status, 200);
    data = await r.json();
    assert.strictEqual(cellOf(data, 'B2').value, 25);
    assert.strictEqual(data.recalc, true);
    assert.strictEqual(data.mtime, srv.vault.notes.get('Ventes.xlsx').mtime);
    assert.ok(!fs.readFileSync(file).equals(ventes));
    assert.strictEqual(cellOf(xlsxGrid(fs.readFileSync(file)), 'B2').value, 25, 'on the disk');
    // the page shows the totals that follow, Excel will calculate them again when it opens the file
    const live = C.calc(data.cells);
    assert.strictEqual(live.get('D2').value, 37.5);
    assert.strictEqual(live.get('D5').value, 62.3);
    assert.strictEqual(cellOf(data, 'D5').value, 39.8, 'the cached result is not touched');

    // several cells at once (a paste): a formula, a text, a date, a percent with its format, a cell emptied
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [
      { ref: 'F1', value: '=SUM(B2:B4)*2' }, { ref: 'F2', value: 'Note' }, { ref: 'F3', value: { date: '2027-03-12' } },
      { ref: 'F4', value: 0.125, numFmt: '0.00%' }, { ref: 'C4', value: null }, { ref: 'F5', value: true },
    ] });
    assert.strictEqual(r.status, 200);
    data = await r.json();
    assert.strictEqual(cellOf(data, 'F1').formula, 'SUM(B2:B4)*2');
    assert.strictEqual(cellOf(data, 'F2').value, 'Note');
    assert.deepStrictEqual([cellOf(data, 'F3').value, cellOf(data, 'F3').type], ['2027-03-12', 'd']);
    assert.deepStrictEqual([cellOf(data, 'F4').value, cellOf(data, 'F4').numFmt], [0.125, '0.00%']);
    assert.strictEqual(cellOf(data, 'C4'), undefined);
    assert.strictEqual(cellOf(data, 'F5').value, true);
    assert.strictEqual(C.calc(data.cells).get('F1').value, 62);
    // what « annuler » sends: the value as it was; a date as its number, the cell keeps its format
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'F3', value: C.rawValue({ value: '2027-03-13 12:00:00', type: 'd' }) }, { ref: 'C4', value: 6 }] });
    data = await r.json();
    assert.deepStrictEqual([cellOf(data, 'F3').value, cellOf(data, 'F3').type], ['2027-03-13 12:00:00', 'd']);
    assert.deepStrictEqual([cellOf(data, 'C4').value, cellOf(data, 'C4').numFmt], [6, '#,##0.00\\ "€"'], 'the format of the cell stayed');
    // another sheet
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Résumé', edits: [{ ref: 'A2', value: 'Vu' }] });
    data = await r.json();
    assert.strictEqual(data.sheet, 'Résumé');
    assert.strictEqual(cellOf(data, 'A2').value, 'Vu');
    // typing leaves versions that can be gone back to, not one per cell
    h = await (await api('/api/history?id=Ventes.xlsx')).json();
    assert.ok(h.versions.length >= 2 && h.versions.length <= 3, 'versions : ' + h.versions.length);
    assert.strictEqual(h.versions[0].reason, 'edit');
    assert.strictEqual(h.versions[h.versions.length - 1].hash, require('crypto').createHash('sha1').update(ventes).digest('hex'), 'the file as it was before the first cell');
    // the same value again: nothing is written
    const before = fs.statSync(file).mtimeMs;
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Résumé', edits: [{ ref: 'A2', value: 'Vu' }] });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(fs.statSync(file).mtimeMs, before);

    // refused, with the reason in plain words, and nothing written
    const kept = fs.readFileSync(file);
    const refused = async (body, status, re) => {
      const x = await api('/api/office/grid', 'POST', body);
      assert.strictEqual(x.status, status, JSON.stringify(body));
      const err = (await x.json()).error;
      if (re) assert.match(err, re);
      assert.ok(!/^opération \d/.test(err) && !/assistant/.test(err), err);
      assert.ok(fs.readFileSync(file).equals(kept), 'nothing written');
    };
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'A1', value: 'Article' }] }, 400, /^A1 est dans la ligne d'en-tête du tableau « TabVentes »/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'B6', value: 1 }] }, 400, /^B6 fait partie de la fusion A6:B6/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'E1', value: 1 }, { ref: 'E2', value: '=SUM(' }] }, 400, /formule de E2/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Absente', edits: [{ ref: 'A1', value: 1 }] }, 400, /feuille « Absente » introuvable/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'A1:B2', value: 1 }] }, 400, /cellule « A1:B2 » invalide/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [] }, 400, /edits requis/);
    await refused({ id: 'Ventes.xlsx', edits: [{ ref: 'A1', value: 1 }] }, 400, /sheet requis/);
    await refused({ id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: Array.from({ length: 5001 }, (_, i) => ({ ref: 'G' + (i + 1), value: i })) }, 400, /Trop de cellules/);
    await refused({ id: 'Deck.pptx', sheet: 'x', edits: [{ ref: 'A1', value: 1 }] }, 404);
    // the workbook is open in Excel: said so, nothing lost
    const write = srv.vault.writeOffice;
    srv.vault.writeOffice = () => { throw Object.assign(new Error('Le fichier est ouvert dans une autre application'), { code: 'locked' }); };
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'E9', value: 1 }] });
    assert.strictEqual(r.status, 423);
    assert.match((await r.json()).error, /ouvert dans Excel/);
    srv.vault.writeOffice = write;
    // its text is still being read: the page waits for its « change » event
    srv.vault.notes.get('Ventes.xlsx').textStatus = 'pending';
    r = await api('/api/office/grid?id=Ventes.xlsx');
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).pending, true);
    // online only: never read, never written
    srv.vault.notes.get('Ventes.xlsx').textStatus = 'cloud';
    r = await api('/api/office/grid?id=Ventes.xlsx');
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).cloud, true);
    r = await api('/api/office/grid', 'POST', { id: 'Ventes.xlsx', sheet: 'Ventes 2026', edits: [{ ref: 'E9', value: 1 }] });
    assert.strictEqual(r.status, 409);
    assert.ok(fs.readFileSync(file).equals(kept));
    srv.vault.notes.get('Ventes.xlsx').textStatus = 'ok';
    // the file Excel will open is still a workbook the engine reads, with every edit in it
    const end = xlsxGrid(fs.readFileSync(file));
    assert.strictEqual(cellOf(end, 'B2').value, 25);
    assert.strictEqual(cellOf(end, 'F1').formula, 'SUM(B2:B4)*2');
  } finally {
    await srv.close();
  }

  // ---------- the page ----------
  const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
  const page = require('./env').pageScripts('/app/'); // the scripts of the page, public/app/
  const order = ['/sheet-calc.js', page[0].src, page[page.length - 1].src, '/sheet-grid.js'].map((s) => html.indexOf(`<script src="${s}"></script>`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2] && order[2] < order[3], 'sheet-calc before the page, the grid after');
  const grid = fs.readFileSync(path.join(repo, 'public', 'sheet-grid.js'), 'utf8');
  assert.ok(!/\bfetch\(/.test(grid.replace(/api\(/g, '')), 'the grid talks to the server through api() only');
  const app = page.map((s) => s.text).join('\n');
  assert.match(app, /note\.docType === 'xlsx' && pvState\.view !== 'pdf' && window\.SheetGrid\) \{ showSheetGrid\(note\)/, 'a workbook opens in its grid');
  console.log('test_sheet_grid OK');
})().catch((e) => { console.error(e); process.exit(1); });
