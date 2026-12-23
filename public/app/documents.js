/* Cortex page — PDF notes, documents (read-only), faithful preview of Excel and PowerPoint.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- PDF notes ----------------
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const infoLine = (first, ...rest) => [`<b>${esc(first)}</b>`, ...rest.filter(Boolean)].join(' · ');
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(b / 1024)) + ' Ko');
function showPdf(note) {
  renderReview(note); // « Réviser ce document » (public/app/review.js)
  const pdf = note.kind === 'pdf';
  const file = pdf || ['doc', 'mail', 'event', 'remote', 'drive'].includes(note.kind);
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive'; // read-only, not a file of the vault
  $('#title').readOnly = item;
  if (item) $('#title').value = note.title; // the subject / event title, not the technical id
  $('#btnDelete').classList.toggle('hidden', item);
  $('#btnBrain').classList.toggle('hidden', item);
  $('#pdfPane').classList.toggle('hidden', !pdf);
  showDoc(note);
  ['#btnCopy', '#btnPrint', '#btnHistory'].forEach((s) => $(s).classList.toggle('hidden', file));
  setMode(state.mode); // hides the editor panes for a PDF
  if (!pdf) { if ($('#pdfFrame').getAttribute('src')) $('#pdfFrame').setAttribute('src', 'about:blank'); return; }
  // online only: the server gives no address to load; « Lire ce fichier » downloads it when the user asks
  const cloud = !note.fileUrl;
  $('#pdfFrame').classList.toggle('hidden', cloud);
  $('#pdfCloud').classList.toggle('hidden', !cloud);
  if (cloud) {
    if ($('#pdfFrame').getAttribute('src')) $('#pdfFrame').setAttribute('src', 'about:blank');
    $('#pdfCloud').innerHTML = docHtml({ ...note, textStatus: 'cloud' });
  } else $('#pdfFrame').setAttribute('src', note.fileUrl + '#view=FitH');
  renderPdfInfo(note);
}
function renderPdfInfo(note) {
  const status = {
    pending: '<span class="warn">extraction du texte en cours…</span>',
    empty: '<span class="warn">PDF scanné, sans texte</span>',
    error: '<span class="warn">texte illisible</span>',
    cloud: '<span class="warn">en ligne uniquement</span>',
  }[note.textStatus] || (note.fileUrl ? '' : '<span class="warn">en ligne uniquement</span>');
  // text recognition (public/app/ocr.js): pages read on this PC, or « Reconnaître le texte » for a scan
  const ocr = ocrPdfInfo(note);
  $('#pdfInfo').innerHTML = infoLine(note.numPages ? plural(note.numPages, 'page') : 'PDF', fmtSize(note.size || 0), ocr.status || status);
  $('#pdfOcr').classList.toggle('hidden', !ocr.button);
  if (ocr.button) $('#pdfOcr').textContent = ocr.button;
  $('#sbWords').textContent = '';
}
$('#pdfAsk').addEventListener('click', () => {
  aiState.useNote = true;
  setPanel(true);
  setRightTab('ai');
  renderAiCtx();
  $('#aiInput').placeholder = 'Ex : résume ce PDF, explique la p. 12, fais-moi des fiches…';
  $('#aiInput').focus();
});
$('#pdfReveal').addEventListener('click', () => {
  const f = state.current?.data?.filePath;
  if (!f) return;
  if (desktop) desktop.reveal(f); // Explorer opens on its folder, the file selected
  else toast(f.replace(/[\\/][^\\/]+$/, ''), 4000);
});

// ---------------- documents: Word, Excel, PowerPoint, LibreOffice, text (read-only) ----------------
const DOC_APP = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', odt: 'LibreOffice', ods: 'LibreOffice', odp: 'LibreOffice', txt: 'le bloc-notes', csv: 'Excel' };
function docHtml(note) {
  if (note.textStatus === 'cloud') {
    return `<div class="doc-cloud"><div class="big">${icon('cloud')}</div><b>Fichier en ligne uniquement</b>
      Il est dans ton OneDrive / Google Drive mais pas sur ce PC. Cortex ne télécharge rien sans te le demander.
      <br><button class="btn-primary" data-cloud-read>Lire ce fichier (le télécharger)</button>
      <small>Pour tout un dossier OneDrive : clic droit dessus dans l'Explorateur Windows → « Toujours conserver sur cet appareil ». Cortex le lira tout seul. Sur Google Drive, Cortex lit les fichiers un par un, quand tu le demandes ici.</small></div>`;
  }
  if (note.textStatus === 'pending') return '<div class="doc-cloud"><b>Lecture du document…</b>Quelques secondes.</div>';
  if (note.textStatus === 'error') return `<div class="doc-cloud"><b>Document illisible</b>${esc(note.textError || '')}</div>`;
  if (note.ocr?.image) return ocrImageHtml(note); // a picture: itself, then the text recognized on this PC (public/app/ocr.js)
  if (note.textStatus === 'empty' || !note.content) return '<div class="doc-cloud"><b>Aucun texte dans ce document</b>(images seulement ?)</div>';
  const t = note.docType;
  if (t === 'xlsx' || t === 'ods' || t === 'csv' || t === 'txt') {
    // spreadsheets: one block per sheet, columns aligned by tabs
    return note.content.split(/\n?--- feuille (.+?) ---\n/).map((part, i, all) => (i % 2 === 1 ? `<div class="doc-sheet-title">${esc(part)}</div>` : part.trim() || (all.length === 1) ? `<pre class="doc-sheet">${esc(part)}</pre>` : '')).join('');
  }
  // Word / PowerPoint / LibreOffice text: headings and lists were kept as Markdown
  // the document's own "<" are text, not HTML (else "ACME <SAS>" would lose "<SAS>")
  // one line of the document = one paragraph (Markdown would glue single lines together), list items stay grouped
  const md = note.content.replace(/</g, '&lt;').replace(/\n(?!- )/g, '\n\n').replace(/^--- diapo (\d+) ---$/gm, '\n---\n\n<small>Diapo $1</small>\n').replace(/^\s*---\n/, '');
  return renderMarkdown(md, { formulas: false });
}
function showDoc(note) {
  if (pvState.id && pvState.id !== note.id) closeDocPreview(); // another note: the Excel / PowerPoint file is left
  if (note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive') return showItem(note);
  const doc = note.kind === 'doc';
  $('#docPane').classList.toggle('hidden', !doc);
  $('#docReveal').classList.remove('hidden');
  window.OfficeEdit?.toolbar(note);
  if (!doc) return;
  $('#docView').textContent = pvState.view === 'pdf' ? 'Tableau' : 'Aperçu';
  $('#docView').title = pvState.view === 'pdf' ? 'Revenir à la grille, pour modifier les cellules' : "Voir le classeur comme Excel l'imprimerait (graphiques, mise en page)";
  renderDocInfo(note);
  $('#docOpen').textContent = 'Ouvrir dans ' + (DOC_APP[note.docType] || 'son application');
  $('#docOpen').classList.toggle('hidden', !desktop?.openFile || note.docType === 'excalidraw'); // a drawing: drawn here
  const word = note.docType === 'docx';
  const office = word || PREVIEW_TYPES.includes(note.docType); // versions kept, PDF export
  const drawn = note.docType === 'excalidraw'; // a drawing: versions kept, no PDF
  $('#docHistory').classList.toggle('hidden', !office && !drawn);
  $('#docExport').classList.toggle('hidden', !office || note.textStatus === 'cloud');
  $('#sbWords').textContent = '';
  // a drawing: in its editor (public/app/drawing.js), except a file still online only (« Lire ce fichier »)
  if (drawn && note.textStatus !== 'cloud') {
    if (drawState.id === note.id && (drawState.handle || drawState.loading)) return; // already open (or opening)
    openDrawing(note);
    return;
  }
  // Word: in the editor, except a file still online only (its text view and « Lire ce fichier »)
  if (word && note.textStatus !== 'cloud') {
    if (docState.id === note.id && (docState.handle || docState.loading)) return; // already open (or opening)
    openDocEditor(note);
    return;
  }
  // Excel: the grid, where cells are typed in (or the faithful preview, by « Aperçu »). PowerPoint: the faithful preview.
  // Online only: the text view and « Lire ce fichier », nothing is converted
  if (PREVIEW_TYPES.includes(note.docType)) {
    pvState.id = note.id; // Claude may edit it while it is open: released when it is left
    if (window.OfficeEdit?.isOpen(note.id)) { OfficeEdit.onDiskChange(note); return; } // in its editor: it stays, and takes the disk's version if it can
    if (note.textStatus !== 'cloud' && note.docType === 'xlsx' && pvState.view !== 'pdf' && window.SheetGrid) { showSheetGrid(note); return; }
    if (note.textStatus !== 'cloud') { showDocPreview(note); return; }
    pvState.gen++;
    Object.assign(pvState, { mtime: 0, mode: 'cloud', notice: '' });
  }
  showDocText(docHtml(note), note);
}
function renderDocInfo(note) {
  const status = { pending: '<span class="warn">lecture en cours…</span>', cloud: '<span class="warn">en ligne uniquement</span>', error: '<span class="warn">illisible</span>', empty: note.docType === 'excalidraw' ? '' : 'sans texte' }[note.textStatus] || '';
  const said = note.ocr?.image ? '<span class="warn">texte reconnu sur ce PC, peut contenir des erreurs</span>' : status;
  $('#docInfo').innerHTML = infoLine(note.typeLabel || note.docType, fmtSize(note.size || 0), note.words && plural(note.words, 'mot'), said);
}
// the text view (all documents but Word, Excel and PowerPoint, and those while they cannot be shown otherwise)
function showDocText(html, note) {
  $('#docEditor').classList.add('hidden');
  $('#drawHost').classList.add('hidden');
  window.SheetGrid?.hide();
  $('#docBanner').classList.toggle('hidden', !(pvState.claudeBusy && note?.id === pvState.id)); // Claude may be editing the Excel / PowerPoint file shown as text
  hideDocPreviewFrame();
  const body = $('#docBody');
  body.classList.remove('hidden');
  body.className = 'doc-body' + (note && ['docx', 'odt', 'pptx', 'odp'].includes(note.docType) ? ' markdown preview' : '');
  body.innerHTML = html;
  body.scrollTop = 0;
}

// ---------------- Excel / PowerPoint: faithful preview (the file converted to PDF on this PC) ----------------
// id: the .xlsx / .pptx shown (Claude may edit it); mtime: the state of the file previewed; gen: the latest load
// mode: 'grid' (a workbook in its grid, public/sheet-grid.js), 'pdf' (the preview), 'text' (no converter: the text with a notice),
// 'cloud' (online only), null while loading; view: 'pdf' when the preview of a workbook was asked for instead of its grid
// notice: why the text is shown; claudeBusy: the assistant is answering about it (reloaded when it is done)
const PREVIEW_TYPES = ['xlsx', 'pptx'];
const pvState = { id: null, mtime: 0, gen: 0, mode: null, view: null, notice: '', claudeBusy: false };
// a workbook in its grid: the cells are typed in there, each one written to the file at once
function showSheetGrid(note) {
  pvState.gen++; // a preview being made is dropped
  Object.assign(pvState, { mtime: 0, mode: 'grid', notice: '' });
  $('#docEditor').classList.add('hidden');
  $('#docBody').classList.add('hidden');
  hideDocPreviewFrame();
  $('#docBanner').classList.toggle('hidden', !pvState.claudeBusy);
  SheetGrid.show(note);
}
// « Aperçu » / « Tableau »: the workbook as Excel would print it, or back to its grid
$('#docView').addEventListener('click', async () => {
  const id = pvState.id;
  if (!id || state.current?.id !== id) return;
  await window.SheetGrid?.settle(); // what was typed is in the file the preview is made from
  if (pvState.id !== id || state.current?.id !== id) return;
  pvState.view = pvState.view === 'pdf' ? 'grid' : 'pdf';
  showDoc(state.current.data);
});
const previewUrl = (id, q) => '/api/office/preview?id=' + encodeURIComponent(id) + '&' + q;
function hideDocPreviewFrame() {
  const f = $('#docPreview');
  f.classList.add('hidden');
  if (f.getAttribute('src')) f.setAttribute('src', 'about:blank');
  $('#docPreviewBanner').classList.add('hidden');
}
const previewNotice = (msg) => `<div class="doc-notice">${esc(msg)}</div>`;
// the PDF is made first (a fetch: a 501 or a 409 is JSON, not something to show in the viewer), then the viewer
// loads the same URL, which the server answers from its cache. A change of the file -> a new mtime -> a new URL
async function showDocPreview(note) {
  const same = pvState.id === note.id && pvState.mtime === note.mtime && pvState.mode !== 'cloud';
  if (same && pvState.mode === 'text') { showDocText(previewNotice(pvState.notice) + docHtml(note), note); return; } // its text may just have been read
  if (same) return; // shown or being made
  window.SheetGrid?.hide();
  if (pvState.claudeBusy && pvState.mtime) return; // Claude is answering: reloaded once it is done
  const shown = pvState.mode; // a reload keeps what is shown under the banner meanwhile
  const gen = ++pvState.gen;
  Object.assign(pvState, { id: note.id, mtime: note.mtime, mode: null, notice: '' });
  $('#docEditor').classList.add('hidden');
  $('#docPreviewBanner').classList.remove('hidden');
  if (!shown) { // first load: nothing under the banner yet
    $('#docBody').innerHTML = '';
    $('#docBody').classList.add('hidden');
  }
  const url = previewUrl(note.id, 'v=' + encodeURIComponent(note.mtime));
  let res = null;
  let data = {};
  try {
    res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) data = await res.json().catch(() => ({}));
  } catch (e) { data = { error: e.message }; }
  if (gen !== pvState.gen) { if (res?.ok) res.body?.cancel().catch(() => {}); return; } // another file or another state meanwhile
  $('#docPreviewBanner').classList.add('hidden');
  if (res?.ok) {
    res.body?.cancel().catch(() => {}); // the viewer reads it below
    pvState.mode = 'pdf';
    $('#docBody').classList.add('hidden');
    const frame = $('#docPreview');
    frame.setAttribute('src', url + '#view=FitH');
    frame.classList.remove('hidden');
    return;
  }
  if (data.cloud) { // online only (the attributes say so even if its text was read): « Lire ce fichier »
    pvState.mode = 'cloud';
    showDocText(docHtml({ ...note, textStatus: 'cloud' }), note);
    return;
  }
  // no Office nor LibreOffice (501), or the conversion failed: the text, with why
  Object.assign(pvState, { mode: 'text', notice: data.fallback === 'text' ? data.error : 'Aperçu impossible : ' + (data.error || res?.statusText || 'erreur inconnue') });
  showDocText(previewNotice(pvState.notice) + docHtml(note), note);
}
// the Excel / PowerPoint file is left (another note, none, deleted): Claude may not edit it any more
function closeDocPreview() {
  const id = pvState.id;
  if (!id) return;
  window.OfficeEdit?.drop(); // its editor goes with it (what it had to write was written by OfficeEdit.leave)
  window.SheetGrid?.close(); // its grid too: what was typed in it is sent
  api('/api/office/release', { method: 'POST', body: { chatId: aiState.chatId, id } }).catch(() => {});
  pvState.gen++;
  Object.assign(pvState, { id: null, mtime: 0, mode: null, view: null, notice: '', claudeBusy: false });
  hideDocPreviewFrame();
  $('#docBanner').classList.add('hidden');
}
