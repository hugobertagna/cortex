#!/usr/bin/env node
// Writes test/fixtures/docs/Deck.pptx, the presentation of test/test_pptx_edit.js (run once, the
// result is committed): every part written by hand, so the test knows each byte. It is a real
// presentation PowerPoint opens: a slide master, a layout and their theme, a notes master and its
// theme, 4 slides whose files are not in presentation order (slide1, slide3, slide2, slide4), two
// sections, a title and a two-level bulleted body, a 2×2 table, a slide number field, speaker
// notes, a link from one slide to another and a chart.
'use strict';
const fs = require('fs');
const path = require('path');
const { patchZip } = require('../../lib/ooxml');

const EMPTY = Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)]);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS = `xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"`;
const REL = R_NS + '/';
const CT = 'application/vnd.openxmlformats-officedocument.';

const rels = (list) => HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('') + '</Relationships>';

// ---------- shapes ----------
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
  + '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const xfrm = (x, y, cx, cy) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const LANG = '<a:rPr lang="fr-FR" dirty="0"/>';
const END = '<a:endParaRPr lang="fr-FR" dirty="0"/>';
const run = (t, rPr) => `<a:r>${rPr || LANG}<a:t>${t}</a:t></a:r>`;
const para = (inner, pPr) => `<a:p>${pPr || ''}${inner}</a:p>`;
const body = (paras) => `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody>`;
// a placeholder of the layout: ph is the <p:ph …/> tag
const ph = (id, name, tag, paras, spPr) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>`
  + `<p:nvPr>${tag}</p:nvPr></p:nvSpPr>${spPr || '<p:spPr/>'}${body(paras)}</p:sp>`;
const textBox = (id, name, pos, paras) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
  + `<p:spPr>${xfrm(...pos)}${RECT}<a:noFill/></p:spPr>`
  + `<p:txBody><a:bodyPr wrap="square" rtlCol="0"><a:spAutoFit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
const slide = (shapes) => HEAD + `<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${shapes}</p:spTree></p:cSld>`
  + '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
const TITLE = '<p:ph type="title"/>';
const BODY = '<p:ph idx="1"/>';

// ---------- the slides (file name: position) ----------
// slide1.xml, position 1: a title, a two-level bulleted body, the slide number, notes
const slide1 = slide(
  ph(2, 'Titre 1', TITLE, para(run('Bilan 2026', '<a:rPr lang="fr-FR" b="1" dirty="0"><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill></a:rPr>') + END))
  + ph(3, 'Espace réservé du contenu 2', BODY,
    para(run('Chiffre d\'affaires en hausse'))
    + para(run('Ventes en ligne : +12 %'), '<a:pPr lvl="1"/>')
    + para(run('Nouveaux clients') + END))
  + textBox(4, 'ZoneTexte 3', [10287000, 6356350, 1600200, 369332],
    para(run('Diapositive ') + '<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="fr-FR"/><a:t>1</a:t></a:fld>' + END)));

// slide3.xml, position 2: a title and a 2×2 table
const cell = (t) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(run(t))}</a:txBody><a:tcPr/></a:tc>`;
const slide3 = slide(
  ph(2, 'Titre 1', TITLE, para(run('Résultats par région')))
  + '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Tableau 3"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>'
  + '<p:xfrm><a:off x="838200" y="1825625"/><a:ext cx="8128000" cy="741680"/></p:xfrm>'
  + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>'
  + '<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>'
  + '<a:tblGrid><a:gridCol w="4064000"/><a:gridCol w="4064000"/></a:tblGrid>'
  + `<a:tr h="370840">${cell('Région')}${cell('CA')}</a:tr>`
  + `<a:tr h="370840">${cell('Nord')}${cell('120')}</a:tr>`
  + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>');

// slide2.xml, position 3: the target of the link of position 4
const slide2 = slide(
  ph(2, 'Titre 1', TITLE, para(run('Perspectives')))
  + ph(3, 'Espace réservé du contenu 2', BODY, para(run('Ouverture de deux magasins'))));

// slide4.xml, position 4: a link to position 3 (slide2.xml) and a chart
const slide4 = slide(
  ph(2, 'Titre 1', TITLE, para(run('Annexes')))
  + textBox(3, 'ZoneTexte 2', [838200, 1825625, 4000000, 369332],
    para(run('Voir les perspectives', '<a:rPr lang="fr-FR" dirty="0"><a:hlinkClick r:id="rId2" action="ppaction://hlinksldjump"/></a:rPr>')))
  + '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Graphique 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
  + '<p:xfrm><a:off x="838200" y="2500000"/><a:ext cx="6000000" cy="3500000"/></p:xfrm>'
  + `<a:graphic><a:graphicData uri="${C_NS}"><c:chart xmlns:c="${C_NS}" r:id="rId3"/></a:graphicData></a:graphic></p:graphicFrame>`);

// notes of position 1
const notes1 = HEAD + `<p:notes ${NS}><p:cSld><p:spTree>${GROUP}`
  + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Espace réservé de l\'image des diapositives 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>'
  + '<p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
  + '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Espace réservé des notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
  + `<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>${body(para(run('Penser à remercier l\'équipe.')))}</p:sp>`
  + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>';

// ---------- chart (literal values: no embedded workbook) ----------
const pts = (list) => `<c:ptCount val="${list.length}"/>` + list.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('');
const axis = (pos) => `<c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>`;
const chart = HEAD + `<c:chartSpace xmlns:c="${C_NS}" xmlns:a="${A_NS}" xmlns:r="${R_NS}">`
  + '<c:date1904 val="0"/><c:lang val="fr-FR"/><c:roundedCorners val="0"/>'
  + '<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>'
  + '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>'
  + '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>CA</c:v></c:tx><c:invertIfNegative val="0"/>'
  + `<c:cat><c:strLit>${pts(['Nord', 'Sud'])}</c:strLit></c:cat>`
  + `<c:val><c:numLit><c:formatCode>General</c:formatCode>${pts([120, 95])}</c:numLit></c:val>`
  + '</c:ser><c:gapWidth val="150"/><c:axId val="111111111"/><c:axId val="222222222"/></c:barChart>'
  + '<c:catAx><c:axId val="111111111"/>' + axis('b') + '<c:numFmt formatCode="General" sourceLinked="1"/>'
  + '<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="222222222"/>'
  + '<c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'
  + '<c:valAx><c:axId val="222222222"/>' + axis('l') + '<c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/>'
  + '<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111111111"/>'
  + '<c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>'
  + '</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';

// ---------- masters, layout, themes ----------
const scheme = (v) => `<a:solidFill><a:schemeClr val="${v}"/></a:solidFill>`;
const fonts = (kind) => `<a:latin typeface="+${kind}-lt"/><a:ea typeface="+${kind}-ea"/><a:cs typeface="+${kind}-cs"/>`;
const LVL = 'algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"';
const defRPr = (sz, kind) => `<a:defRPr sz="${sz}" kern="1200">${scheme('tx1')}${fonts(kind || 'mn')}</a:defRPr>`;
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
  + 'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const BULLET = '<a:buFont typeface="Arial" panose="020B0604020202020204" pitchFamily="34" charset="0"/><a:buChar char="•"/>';

const master = HEAD + `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}`
  + ph(2, 'Espace réservé du titre 1', TITLE, para(run('Modifiez le style du titre', '<a:rPr lang="fr-FR"/>') + '<a:endParaRPr lang="fr-FR"/>'),
    `<p:spPr>${xfrm(838200, 365125, 10515600, 1325563)}${RECT}</p:spPr>`)
  + ph(3, 'Espace réservé du texte 2', '<p:ph type="body" idx="1"/>',
    para(run('Modifiez les styles du texte du masque', '<a:rPr lang="fr-FR"/>'), '<a:pPr lvl="0"/>')
    + para(run('Deuxième niveau', '<a:rPr lang="fr-FR"/>'), '<a:pPr lvl="1"/>'),
    `<p:spPr>${xfrm(838200, 1825625, 10515600, 4351338)}${RECT}</p:spPr>`)
  + `</p:spTree></p:cSld>${CLR_MAP}`
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
  + '<p:txStyles>'
  + `<p:titleStyle><a:lvl1pPr ${LVL}><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>${defRPr(4400, 'mj')}</a:lvl1pPr></p:titleStyle>`
  + '<p:bodyStyle>'
  + `<a:lvl1pPr marL="228600" indent="-228600" ${LVL}><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="1000"/></a:spcBef>${BULLET}${defRPr(2800)}</a:lvl1pPr>`
  + `<a:lvl2pPr marL="685800" indent="-228600" ${LVL}><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="500"/></a:spcBef>${BULLET}${defRPr(2400)}</a:lvl2pPr>`
  + '</p:bodyStyle>'
  + `<p:otherStyle><a:defPPr><a:defRPr lang="fr-FR"/></a:defPPr><a:lvl1pPr marL="0" ${LVL}>${defRPr(1800)}</a:lvl1pPr></p:otherStyle>`
  + '</p:txStyles></p:sldMaster>';

const layout = HEAD + `<p:sldLayout ${NS} type="obj" preserve="1"><p:cSld name="Titre et contenu"><p:spTree>${GROUP}`
  + ph(2, 'Titre 1', TITLE, para(run('Modifiez le style du titre', '<a:rPr lang="fr-FR"/>') + '<a:endParaRPr lang="fr-FR"/>'))
  + ph(3, 'Espace réservé du contenu 2', BODY,
    para(run('Modifiez les styles du texte du masque', '<a:rPr lang="fr-FR"/>'), '<a:pPr lvl="0"/>')
    + para(run('Deuxième niveau', '<a:rPr lang="fr-FR"/>'), '<a:pPr lvl="1"/>'))
  + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';

const notesMaster = HEAD + `<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}`
  + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Espace réservé de l\'image des diapositives 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>'
  + `<p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(685800, 1143000, 5486400, 3086100)}${RECT}<a:noFill/>`
  + '<a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>'
  + ph(3, 'Espace réservé des notes 2', '<p:ph type="body" sz="quarter" idx="3"/>',
    para(run('Modifiez les styles du texte du masque', '<a:rPr lang="fr-FR"/>'), '<a:pPr lvl="0"/>'),
    `<p:spPr>${xfrm(685800, 4400550, 5486400, 3600450)}${RECT}</p:spPr>`)
  + `</p:spTree></p:cSld>${CLR_MAP}`
  + `<p:notesStyle><a:lvl1pPr marL="0" ${LVL}>${defRPr(1200)}</a:lvl1pPr></p:notesStyle></p:notesMaster>`;

const srgb = (name, v) => `<a:${name}><a:srgbClr val="${v}"/></a:${name}>`;
const line = (w) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
const phFill = (mod) => `<a:solidFill><a:schemeClr val="phClr">${mod}</a:schemeClr></a:solidFill>`;
const theme = (name) => HEAD + `<a:theme xmlns:a="${A_NS}" name="${name}"><a:themeElements>`
  + '<a:clrScheme name="Office">'
  + '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>'
  + srgb('dk2', '44546A') + srgb('lt2', 'E7E6E6') + srgb('accent1', '4472C4') + srgb('accent2', 'ED7D31') + srgb('accent3', 'A5A5A5')
  + srgb('accent4', 'FFC000') + srgb('accent5', '5B9BD5') + srgb('accent6', '70AD47') + srgb('hlink', '0563C1') + srgb('folHlink', '954F72')
  + '</a:clrScheme>'
  + '<a:fontScheme name="Office">'
  + '<a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
  + '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>'
  + '</a:fontScheme>'
  + '<a:fmtScheme name="Office">'
  + `<a:fillStyleLst>${phFill('')}${phFill('<a:tint val="50000"/>')}${phFill('<a:shade val="80000"/>')}</a:fillStyleLst>`
  + `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>`
  + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
  + `<a:bgFillStyleLst>${phFill('')}${phFill('<a:tint val="95000"/>')}${phFill('<a:shade val="80000"/>')}</a:bgFillStyleLst>`
  + '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

// ---------- presentation ----------
const section = (name, guid, ids) => `<p14:section name="${name}" id="${guid}"><p14:sldIdLst>${ids.map((id) => `<p14:sldId id="${id}"/>`).join('')}</p14:sldIdLst></p14:section>`;
const presentation = HEAD + `<p:presentation ${NS} saveSubsetFonts="1">`
  + '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
  + '<p:notesMasterIdLst><p:notesMasterId r:id="rId6"/></p:notesMasterIdLst>'
  + '<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId4"/><p:sldId id="258" r:id="rId3"/><p:sldId id="259" r:id="rId5"/></p:sldIdLst>'
  + '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>'
  + `<p:defaultTextStyle><a:defPPr><a:defRPr lang="fr-FR"/></a:defPPr><a:lvl1pPr marL="0" ${LVL}>${defRPr(1800)}</a:lvl1pPr></p:defaultTextStyle>`
  + '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}">'
  + '<p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">'
  + section('Intro', '{8E5C9A0F-3E36-4E4B-9C5B-1B2E6C1D7A01}', [256, 257])
  + section('Suite', '{8E5C9A0F-3E36-4E4B-9C5B-1B2E6C1D7A02}', [258, 259])
  + '</p14:sectionLst></p:ext></p:extLst></p:presentation>';

const app = HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
  + '<Application>Microsoft Office PowerPoint</Application><PresentationFormat>Grand écran</PresentationFormat>'
  + '<Slides>4</Slides><Notes>1</Notes><HiddenSlides>0</HiddenSlides><AppVersion>16.0000</AppVersion></Properties>';

const core = HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
  + '<dc:title>Bilan 2026</dc:title><dc:creator>Cortex</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-01T00:00:00Z</dcterms:created>'
  + '<dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-01T00:00:00Z</dcterms:modified></cp:coreProperties>';

const PML = CT + 'presentationml.';
const override = (part, type) => `<Override PartName="${part}" ContentType="${type}"/>`;
const types = HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + override('/ppt/presentation.xml', PML + 'presentation.main+xml')
  + override('/ppt/slideMasters/slideMaster1.xml', PML + 'slideMaster+xml')
  + override('/ppt/slideLayouts/slideLayout1.xml', PML + 'slideLayout+xml')
  + [1, 2, 3, 4].map((n) => override(`/ppt/slides/slide${n}.xml`, PML + 'slide+xml')).join('')
  + override('/ppt/notesMasters/notesMaster1.xml', PML + 'notesMaster+xml')
  + override('/ppt/notesSlides/notesSlide1.xml', PML + 'notesSlide+xml')
  + override('/ppt/presProps.xml', PML + 'presProps+xml')
  + override('/ppt/viewProps.xml', PML + 'viewProps+xml')
  + override('/ppt/tableStyles.xml', PML + 'tableStyles+xml')
  + override('/ppt/theme/theme1.xml', CT + 'theme+xml')
  + override('/ppt/theme/theme2.xml', CT + 'theme+xml')
  + override('/ppt/charts/chart1.xml', CT + 'drawingml.chart+xml')
  + override('/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml')
  + override('/docProps/app.xml', CT + 'extended-properties+xml')
  + '</Types>';

const parts = new Map([
  ['[Content_Types].xml', types],
  ['_rels/.rels', rels([
    ['rId1', REL + 'officeDocument', 'ppt/presentation.xml'],
    ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
    ['rId3', REL + 'extended-properties', 'docProps/app.xml'],
  ])],
  ['docProps/app.xml', app],
  ['docProps/core.xml', core],
  ['ppt/presentation.xml', presentation],
  ['ppt/_rels/presentation.xml.rels', rels([
    ['rId1', REL + 'slideMaster', 'slideMasters/slideMaster1.xml'],
    ['rId2', REL + 'slide', 'slides/slide1.xml'],
    ['rId3', REL + 'slide', 'slides/slide2.xml'],
    ['rId4', REL + 'slide', 'slides/slide3.xml'],
    ['rId5', REL + 'slide', 'slides/slide4.xml'],
    ['rId6', REL + 'notesMaster', 'notesMasters/notesMaster1.xml'],
    ['rId7', REL + 'presProps', 'presProps.xml'],
    ['rId8', REL + 'viewProps', 'viewProps.xml'],
    ['rId9', REL + 'theme', 'theme/theme1.xml'],
    ['rId10', REL + 'tableStyles', 'tableStyles.xml'],
  ])],
  ['ppt/presProps.xml', HEAD + `<p:presentationPr ${NS}/>`],
  ['ppt/viewProps.xml', HEAD + `<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>`
    + '<p:gridSpacing cx="72008" cy="72008"/></p:viewPr>'],
  ['ppt/tableStyles.xml', HEAD + `<a:tblStyleLst xmlns:a="${A_NS}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`],
  ['ppt/theme/theme1.xml', theme('Thème Office')],
  ['ppt/theme/theme2.xml', theme('Thème Office')],
  ['ppt/slideMasters/slideMaster1.xml', master],
  ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([
    ['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['rId2', REL + 'theme', '../theme/theme1.xml'],
  ])],
  ['ppt/slideLayouts/slideLayout1.xml', layout],
  ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', REL + 'slideMaster', '../slideMasters/slideMaster1.xml']])],
  ['ppt/notesMasters/notesMaster1.xml', notesMaster],
  ['ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', REL + 'theme', '../theme/theme2.xml']])],
  ['ppt/slides/slide1.xml', slide1],
  ['ppt/slides/_rels/slide1.xml.rels', rels([
    ['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['rId2', REL + 'notesSlide', '../notesSlides/notesSlide1.xml'],
  ])],
  ['ppt/slides/slide2.xml', slide2],
  ['ppt/slides/_rels/slide2.xml.rels', rels([['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
  ['ppt/slides/slide3.xml', slide3],
  ['ppt/slides/_rels/slide3.xml.rels', rels([['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
  ['ppt/slides/slide4.xml', slide4],
  ['ppt/slides/_rels/slide4.xml.rels', rels([
    ['rId1', REL + 'slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['rId2', REL + 'slide', 'slide2.xml'],
    ['rId3', REL + 'chart', '../charts/chart1.xml'],
  ])],
  ['ppt/notesSlides/notesSlide1.xml', notes1],
  ['ppt/notesSlides/_rels/notesSlide1.xml.rels', rels([
    ['rId1', REL + 'notesMaster', '../notesMasters/notesMaster1.xml'],
    ['rId2', REL + 'slide', '../slides/slide1.xml'],
  ])],
  ['ppt/charts/chart1.xml', chart],
]);

const out = path.join(__dirname, 'docs', 'Deck.pptx');
fs.writeFileSync(out, patchZip(EMPTY, parts));
console.log('écrit : ' + out);
