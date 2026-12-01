#!/usr/bin/env node
// Writes test/fixtures/docs/Ventes.xlsx, the workbook of test/test_xlsx_edit.js (run once, the
// result is committed): every part written by hand, so the test knows each byte. It is a real
// workbook Excel opens: shared strings, a shared formula, a calcChain, a merge, a table, a chart,
// a defined name and a second sheet that refers to the first.
'use strict';
const fs = require('fs');
const path = require('path');
const { patchZip } = require('../../lib/ooxml');

const EMPTY = Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)]);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = R_NS + '/';
const CT = 'application/vnd.openxmlformats-officedocument.';

const rels = (list) => HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('') + '</Relationships>';

const strings = ['Produit', 'Quantité', 'Prix', 'Montant', 'Stylo', 'Cahier', 'Classeur', 'Total des ventes', 'Total général'];
const sst = HEAD + `<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">`
  + strings.map((s) => `<si><t>${s}</t></si>`).join('') + '</sst>';

const s = (ref, i, style) => `<c r="${ref}"${style ? ` s="${style}"` : ''} t="s"><v>${i}</v></c>`;
const n = (ref, v, style) => `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${v}</v></c>`;
const row = (r, cells) => `<row r="${r}" spans="1:4">${cells.join('')}</row>`;

const sheet1 = HEAD + `<worksheet xmlns="${MAIN}" xmlns:r="${R_NS}">`
  + '<dimension ref="A1:D6"/>'
  + '<sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews>'
  + '<sheetFormatPr defaultRowHeight="15"/>'
  + '<cols><col min="1" max="4" width="14.7109375" customWidth="1"/></cols>'
  + '<sheetData>'
  + row(1, [s('A1', 0), s('B1', 1), s('C1', 2), s('D1', 3)])
  + row(2, [s('A2', 4), n('B2', 10), n('C2', 1.5, 2), '<c r="D2" s="2"><f t="shared" ref="D2:D4" si="0">B2*C2</f><v>15</v></c>'])
  + row(3, [s('A3', 5), n('B3', 4), n('C3', 3.2, 2), '<c r="D3" s="2"><f t="shared" si="0"/><v>12.8</v></c>'])
  + row(4, [s('A4', 6), n('B4', 2), n('C4', 6, 2), '<c r="D4" s="2"><f t="shared" si="0"/><v>12</v></c>'])
  + row(5, ['<c r="D5" s="2"><f>SUM(D2:D4)</f><v>39.8</v></c>'])
  + row(6, [s('A6', 7, 1), '<c r="B6" s="1"/>'])
  + '</sheetData>'
  + '<mergeCells count="1"><mergeCell ref="A6:B6"/></mergeCells>'
  + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
  + '<drawing r:id="rId2"/>'
  + '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>'
  + '</worksheet>';

const sheet2 = HEAD + `<worksheet xmlns="${MAIN}" xmlns:r="${R_NS}">`
  + '<dimension ref="A1:B1"/>'
  + '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
  + '<sheetFormatPr defaultRowHeight="15"/>'
  + '<sheetData><row r="1" spans="1:2">' + s('A1', 8) + '<c r="B1" s="2"><f>SUM(\'Ventes 2026\'!D2:D4)</f><v>39.8</v></c></row></sheetData>'
  + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
  + '</worksheet>';

const workbook = HEAD + `<workbook xmlns="${MAIN}" xmlns:r="${R_NS}">`
  + '<workbookPr/>'
  + '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16384" windowHeight="8192"/></bookViews>'
  + '<sheets><sheet name="Ventes 2026" sheetId="1" r:id="rId1"/><sheet name="Résumé" sheetId="2" r:id="rId2"/></sheets>'
  + '<definedNames><definedName name="Total">\'Ventes 2026\'!$D$5</definedName></definedNames>'
  + '<calcPr calcId="191029"/>'
  + '</workbook>';

const styles = HEAD + `<styleSheet xmlns="${MAIN}">`
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts>'
  + '<fonts count="2">'
  + '<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>'
  + '</fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '<dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>'
  + '</styleSheet>';

const calcChain = HEAD + `<calcChain xmlns="${MAIN}"><c r="D2" i="1"/><c r="D3"/><c r="D4"/><c r="D5"/><c r="B1" i="2"/></calcChain>`;

const table = HEAD + `<table xmlns="${MAIN}" id="1" name="TabVentes" displayName="TabVentes" ref="A1:D4" totalsRowShown="0">`
  + '<autoFilter ref="A1:D4"/>'
  + '<tableColumns count="4"><tableColumn id="1" name="Produit"/><tableColumn id="2" name="Quantité"/>'
  + '<tableColumn id="3" name="Prix"/><tableColumn id="4" name="Montant"/></tableColumns>'
  + '<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>'
  + '</table>';

const drawing = HEAD + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
  + '<xdr:twoCellAnchor><xdr:from><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
  + '<xdr:to><xdr:col>13</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
  + '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Graphique 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>'
  + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
  + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
  + `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${R_NS}" r:id="rId1"/>`
  + '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>';

const pts = (list) => `<c:ptCount val="${list.length}"/>` + list.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('');
const axis = (pos) =>`<c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>`;
const chart = HEAD + `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R_NS}">`
  + '<c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>'
  + '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>'
  + '<c:ser><c:idx val="0"/><c:order val="0"/>'
  + `<c:tx><c:strRef><c:f>'Ventes 2026'!$D$1</c:f><c:strCache>${pts(['Montant'])}</c:strCache></c:strRef></c:tx>`
  + '<c:invertIfNegative val="0"/>'
  + `<c:cat><c:strRef><c:f>'Ventes 2026'!$A$2:$A$4</c:f><c:strCache>${pts(['Stylo', 'Cahier', 'Classeur'])}</c:strCache></c:strRef></c:cat>`
  + `<c:val><c:numRef><c:f>'Ventes 2026'!$D$2:$D$4</c:f><c:numCache><c:formatCode>General</c:formatCode>${pts([15, 12.8, 12])}</c:numCache></c:numRef></c:val>`
  + '</c:ser><c:gapWidth val="150"/><c:axId val="111111111"/><c:axId val="222222222"/></c:barChart>'
  + '<c:catAx><c:axId val="111111111"/>' + axis('b') + '<c:numFmt formatCode="General" sourceLinked="1"/>'
  + '<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="222222222"/>'
  + '<c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'
  + '<c:valAx><c:axId val="222222222"/>' + axis('l') + '<c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/>'
  + '<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111111111"/>'
  + '<c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>'
  + '</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';

const app = HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
  + '<Application>Microsoft Excel</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>'
  + '<HeadingPairs><vt:vector size="4" baseType="variant">'
  + '<vt:variant><vt:lpstr>Feuilles de calcul</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4></vt:variant>'
  + '<vt:variant><vt:lpstr>Plages nommées</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant>'
  + '</vt:vector></HeadingPairs>'
  + '<TitlesOfParts><vt:vector size="3" baseType="lpstr"><vt:lpstr>Ventes 2026</vt:lpstr><vt:lpstr>Résumé</vt:lpstr><vt:lpstr>Total</vt:lpstr></vt:vector></TitlesOfParts>'
  + '<LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0300</AppVersion>'
  + '</Properties>';

const core = HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
  + '<dc:creator>Cortex</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-01T00:00:00Z</dcterms:created>'
  + '<dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-01T00:00:00Z</dcterms:modified></cp:coreProperties>';

const override = (part, type) => `<Override PartName="${part}" ContentType="${type}"/>`;
const types = HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + override('/xl/workbook.xml', CT + 'spreadsheetml.sheet.main+xml')
  + override('/xl/worksheets/sheet1.xml', CT + 'spreadsheetml.worksheet+xml')
  + override('/xl/worksheets/sheet2.xml', CT + 'spreadsheetml.worksheet+xml')
  + override('/xl/styles.xml', CT + 'spreadsheetml.styles+xml')
  + override('/xl/sharedStrings.xml', CT + 'spreadsheetml.sharedStrings+xml')
  + override('/xl/calcChain.xml', CT + 'spreadsheetml.calcChain+xml')
  + override('/xl/tables/table1.xml', CT + 'spreadsheetml.table+xml')
  + override('/xl/drawings/drawing1.xml', CT + 'drawing+xml')
  + override('/xl/charts/chart1.xml', CT + 'drawingml.chart+xml')
  + override('/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml')
  + override('/docProps/app.xml', CT + 'extended-properties+xml')
  + '</Types>';

const parts = new Map([
  ['[Content_Types].xml', types],
  ['_rels/.rels', rels([
    ['rId1', REL + 'officeDocument', 'xl/workbook.xml'],
    ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
    ['rId3', REL + 'extended-properties', 'docProps/app.xml'],
  ])],
  ['docProps/app.xml', app],
  ['docProps/core.xml', core],
  ['xl/workbook.xml', workbook],
  ['xl/_rels/workbook.xml.rels', rels([
    ['rId1', REL + 'worksheet', 'worksheets/sheet1.xml'],
    ['rId2', REL + 'worksheet', 'worksheets/sheet2.xml'],
    ['rId3', REL + 'styles', 'styles.xml'],
    ['rId4', REL + 'sharedStrings', 'sharedStrings.xml'],
    ['rId5', REL + 'calcChain', 'calcChain.xml'],
  ])],
  ['xl/worksheets/sheet1.xml', sheet1],
  ['xl/worksheets/_rels/sheet1.xml.rels', rels([
    ['rId1', REL + 'table', '../tables/table1.xml'],
    ['rId2', REL + 'drawing', '../drawings/drawing1.xml'],
  ])],
  ['xl/worksheets/sheet2.xml', sheet2],
  ['xl/styles.xml', styles],
  ['xl/sharedStrings.xml', sst],
  ['xl/calcChain.xml', calcChain],
  ['xl/tables/table1.xml', table],
  ['xl/drawings/drawing1.xml', drawing],
  ['xl/drawings/_rels/drawing1.xml.rels', rels([['rId1', REL + 'chart', '../charts/chart1.xml']])],
  ['xl/charts/chart1.xml', chart],
]);

const out = path.join(__dirname, 'docs', 'Ventes.xlsx');
fs.writeFileSync(out, patchZip(EMPTY, parts));
console.log('écrit : ' + out);
