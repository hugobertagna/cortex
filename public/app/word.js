/* Cortex page — the Word editor (.docx): autosave, changes from the disk, Claude, export, history.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- Word editor (.docx): autosave, changes from the disk, Claude, history ----------------
// handle: the CortexDocx instance; dirty: edits not written yet; saving: a PUT in progress;
// claudeBusy: the assistant is editing the file (read-only meanwhile); mtime: the file's as last read or written by this page
// conflict: the « Garder / Prendre » dialog is open; diskMtime: the mtime found on the disk then; lastError / lastConflict: why the last save failed
const docState = { id: null, handle: null, dirty: false, saving: false, claudeBusy: false, mtime: 0, loading: false, recheck: false, edits: 0, timer: null, retry: null, savingP: null, gen: 0, conflict: false, diskMtime: 0, lastError: '', lastConflict: false, reask: false, leaving: false };
let docxLib = null;
const DOCX_THEME = 'light';
// the editor bundle (~8 MB, an ES module) is loaded the first time a .docx opens, never at startup
function loadDocxEditor() {
  if (!docxLib) {
    if (!$('link[href="/vendor/docx-editor.css"]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/vendor/docx-editor.css">');
    docxLib = import('/vendor/docx-editor.js').then(() => {
      if (!window.CortexDocx) throw new Error('Éditeur Word indisponible');
      return window.CortexDocx;
    }).catch((e) => { docxLib = null; throw e; });
  }
  return docxLib;
}
function setDocSave(s) {
  const el = $('#docSave');
  el.className = 'doc-save' + (s ? ' ' + s : '');
  el.textContent = { saving: 'Enregistrement…', saved: 'Enregistré', error: 'Erreur', dirty: 'Modifié' }[s] || '';
}
const bufToB64 = (buf) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(new Blob([buf]));
});
async function fetchDocBytes(id) {
  const res = await fetch('/api/office?id=' + encodeURIComponent(id), { cache: 'no-store' });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw Object.assign(new Error(data.error || res.statusText), { status: res.status, data }); }
  return { bytes: await res.arrayBuffer(), mtime: Number(res.headers.get('X-Mtime')) || 0 };
}
async function openDocEditor(note) {
  const id = note.id;
  const gen = ++docState.gen;
  if (docState.handle) destroyDocEditor();
  Object.assign(docState, { id, dirty: false, saving: false, claudeBusy: false, loading: true, recheck: false, conflict: false, edits: 0, lastError: '', lastConflict: false, reask: false });
  setDocSave('');
  showDocText(`<div class="doc-cloud"><b>${docxLib ? 'Ouverture du document…' : 'Chargement de l\'éditeur Word…'}</b></div>`, null);
  let lib, file;
  try { [lib, file] = await Promise.all([loadDocxEditor(), fetchDocBytes(id)]); }
  catch (e) {
    if (gen !== docState.gen) return;
    docState.loading = false;
    if (e.data?.pending) { // the text is still being read: the 'change' event for this id opens it
      showDocText(docHtml({ ...note, textStatus: 'pending' }), note);
      if (docState.recheck) { docState.recheck = false; openDocEditor(note); }
      return;
    }
    if (e.data?.cloud) { showDocText(docHtml({ ...note, textStatus: 'cloud' }), note); return; }
    showDocText(`<div class="doc-cloud"><b>Impossible d'ouvrir ce document dans Cortex</b>${esc(e.message)}</div>`, note);
    return;
  }
  if (gen !== docState.gen) return; // another note was opened meanwhile
  $('#docBody').classList.add('hidden');
  const host = $('#docEditor');
  host.innerHTML = '<div class="doc-editor-host"></div>';
  host.classList.remove('hidden');
  Object.assign(docState, { loading: false, mtime: file.mtime });
  docState.handle = lib.mount(host.firstChild, file.bytes, { onChange: onDocEdit, onSave: () => flushDocSave(), title: id.split('/').pop(), colorMode: DOCX_THEME });
}
function destroyDocEditor() {
  clearTimeout(docState.timer);
  clearInterval(docState.retry);
  docState.retry = null;
  if (docState.handle) { try { docState.handle.destroy(); } catch { /* already gone */ } }
  docState.handle = null;
  $('#docEditor').innerHTML = '';
  $('#docEditor').classList.add('hidden');
  $('#docBanner').classList.add('hidden');
}
/// leaving the document: its edits are written, then the editor goes. false: not written and the user stays
async function closeDocEditor() {
  if (!docState.id) return true;
  docState.leaving = true; // a conflict found now is asked below, not in the dialog
  try {
    if (docState.conflict && docState.handle) { // left without choosing: « Garder ma version » (the disk's is in the history)
      $('#docConflict').classList.add('hidden');
      docState.conflict = false;
      docState.dirty = true;
      await putDoc({ typing: false, base: docState.diskMtime });
    }
    await flushDocSave();
    if (docState.handle && docState.dirty) { // never thrown away silently (open in Word, conflict, server error...)
      const name = docState.id.split('/').pop();
      const why = docState.lastConflict ? 'il a changé sur le disque' : docState.lastError;
      if (!confirm(`« ${name} » n'a pas pu être enregistré${why ? ' (' + why + ')' : ''}.\n\nQuitter sans enregistrer ? Tes dernières modifications seront perdues.\nAnnuler pour rester sur le document.`)) {
        if (docState.lastConflict) askDocConflict();
        return false;
      }
    }
  } finally { docState.leaving = false; }
  dropDocEditor();
  return true;
}
// the editor goes, edits included (after closeDocEditor, or the document was deleted)
function dropDocEditor() {
  // no longer open in Cortex: Claude may not edit it any more, even in an answer still running
  if (docState.id) api('/api/office/release', { method: 'POST', body: { chatId: aiState.chatId, id: docState.id } }).catch(() => {});
  docState.gen++;
  destroyDocEditor();
  $('#docConflict').classList.add('hidden');
  Object.assign(docState, { id: null, dirty: false, loading: false, claudeBusy: false, conflict: false, lastError: '', lastConflict: false, reask: false });
  setDocSave('');
}
function onDocEdit() {
  if (!docState.handle || docState.claudeBusy) return;
  docState.dirty = true;
  keepTab(docState.id);
  docState.edits++;
  setDocSave('dirty');
  clearTimeout(docState.timer);
  docState.timer = setTimeout(flushDocSave, 1000);
}
// write the pending edits now (also used before Claude edits, before an export, when leaving the document)
function flushDocSave() {
  clearTimeout(docState.timer);
  if (docState.savingP) return docState.savingP.then(() => (docState.dirty && !docState.savingP ? flushDocSave() : undefined));
  if (!docState.handle || !docState.dirty || docState.conflict) return Promise.resolve();
  docState.savingP = putDoc({ typing: true }).finally(() => { docState.savingP = null; });
  return docState.savingP;
}
// « Exporter en PDF »: CV.docx -> CV.pdf next to it (Word, else LibreOffice, else Cortex's own preview),
// Ventes.xlsx / Deck.pptx -> Ventes.pdf / Deck.pdf (Excel / PowerPoint, else LibreOffice). Opens nothing.
const EXPORT_HOW = { word: 'PDF créé avec Word', excel: 'PDF créé avec Excel', powerpoint: 'PDF créé avec PowerPoint', libreoffice: 'PDF créé avec LibreOffice', print: 'PDF créé depuis l’aperçu de Cortex' };
async function exportDocPdf() {
  const btn = $('#docExport');
  const id = docState.id || (pvState.id && pvState.id === state.current?.id ? pvState.id : null);
  if (!id || btn.disabled) return;
  const word = id === docState.id;
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Conversion en PDF… (jusqu’à une minute)';
  try {
    if (window.OfficeEdit?.isOpen(id) && !await OfficeEdit.save()) { toast('Export annulé : le fichier n’a pas pu être enregistré', 4000); return; }
    if (window.SheetGrid?.isOpen(id)) await SheetGrid.settle(); // the cell being typed in the grid is in the file
    if (word) { // the PDF shows what is on the screen (Excel / PowerPoint: the file, written just above if its editor is open)
      await flushDocSave();
      if (docState.dirty || docState.conflict) { toast('Export annulé : le document n’a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
    }
    const res = await fetch('/api/office/export-pdf', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { toast(EXPORT_HOW[data.method] || 'PDF créé', 3500); return; }
    if (data.fallback !== 'print') { toast('Export impossible : ' + (data.error || res.statusText), 4500); return; }
    if (desktop?.printDocx) { // the app: a hidden window prints the document and the PDF is saved through the server
      const r = await desktop.printDocx(id);
      toast(r?.ok ? EXPORT_HOW.print : 'Export impossible : ' + (r?.error || 'erreur inconnue'), r?.ok ? 3500 : 4500);
    } else { // the browser: the print dialog (Enregistrer au format PDF); nothing is saved in the brain
      window.open('/print-docx.html?id=' + encodeURIComponent(id) + '&print=1', '_blank');
    }
  } catch (e) {
    toast('Export impossible : ' + e.message, 4500);
  } finally { btn.disabled = false; btn.textContent = label; }
}
$('#docExport').addEventListener('click', exportDocPdf);
// the editor's bytes -> PUT /api/office, only over the file they come from (base: its mtime).
// Never throws: false when not written, the reason in #docSave, a toast or the conflict dialog
async function putDoc({ typing, base = docState.mtime }) {
  const { id, handle } = docState;
  const edits = docState.edits;
  docState.saving = true;
  setDocSave('saving');
  try {
    const data = await bufToB64(await handle.save());
    const r = await api('/api/office', { method: 'PUT', body: { id, data, typing, baseMtime: base } });
    if (docState.id !== id) return true;
    Object.assign(docState, { mtime: r.mtime, lastError: '', lastConflict: false });
    if (docState.edits === edits) docState.dirty = false; // else: typed during the save, the timer saves again
    clearInterval(docState.retry);
    docState.retry = null;
    setDocSave(docState.dirty ? 'dirty' : 'saved');
    return true;
  } catch (e) {
    if (docState.id !== id) return false;
    docState.lastError = e.message;
    if (e.status === 409 && e.data?.conflict) { // changed on the disk (Word, OneDrive...) since the editor read it: nothing written
      Object.assign(docState, { diskMtime: e.data.mtime, lastConflict: true });
      setDocSave('dirty');
      if (docState.conflict) docState.reask = true; // the dialog is being answered: asked again when done
      else if (!docState.leaving) askDocConflict();
      return false;
    }
    setDocSave('error');
    if (e.status === 423) { // open in Word: the edits stay here, saved again at the next edit or every 10 s
      toastError(e);
      if (!docState.retry) docState.retry = setInterval(() => { if (docState.dirty && !docState.claudeBusy) flushDocSave(); }, 10000);
    } else toast('Erreur d\'enregistrement : ' + e.message, 4000);
    return false;
  } finally { docState.saving = false; }
}
// reload the file into the editor (changed by Claude, Word, a sync...)
async function reloadDoc() {
  const id = docState.id;
  let file;
  try { file = await fetchDocBytes(id); } catch (e) { toast('Rechargement impossible : ' + e.message, 4000); return false; }
  if (docState.id !== id || !docState.handle) return false;
  docState.handle.load(file.bytes);
  Object.assign(docState, { mtime: file.mtime, dirty: false });
  setDocSave('');
  return true;
}
// a 'change' event for the open .docx: our own save (same mtime), or a change made elsewhere
async function onDocDiskChange(note) {
  if (!docState.handle || docState.id !== note.id || docState.conflict) return;
  if (docState.savingP) await docState.savingP;
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(note.id)); } catch { return; }
  if (docState.id !== note.id || !docState.handle || docState.conflict) return;
  renderDocInfo(fresh);
  if (fresh.mtime === docState.mtime) return; // written by this page
  if (fresh.textStatus === 'cloud') return; // went online only: nothing is read
  if (fresh.textStatus === 'pending') return; // being read: the server refuses it until then, another 'change' event follows
  if (!docState.dirty) {
    if (await reloadDoc() && !docState.claudeBusy) toast('Document mis à jour depuis le disque');
    return;
  }
  docState.diskMtime = fresh.mtime;
  if (docState.claudeBusy) return; // decided when Claude is done
  askDocConflict();
}
// edits waiting + the file changed on the disk: « Garder ma version / Prendre celle du disque »
// (the dialog cannot be dismissed: Escape and the backdrop leave it open, see data-sticky)
function askDocConflict() {
  docState.conflict = true;
  clearTimeout(docState.timer);
  $('#docConflictName').textContent = docState.id.split('/').pop();
  $('#docConflict').classList.remove('hidden');
}
$('#docConflict').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-doc-keep]');
  if (!b || !docState.handle) return;
  $('#docConflict').classList.add('hidden');
  // docState.conflict stays set until the writes below are done: their own 'change' events are not a new conflict
  try {
    if (b.dataset.docKeep === 'mine') { // over the disk's version, which is already in the history (the watcher kept it)
      docState.dirty = true;
      await putDoc({ typing: false, base: docState.diskMtime });
      return;
    }
    // take the disk's: the edits set aside are written first so that they stay in the history, then the disk's comes back
    let disk;
    try { disk = await fetchDocBytes(docState.id); } catch (err) { toast('Lecture impossible : ' + err.message, 4000); return; }
    if (!await putDoc({ typing: false, base: disk.mtime })) return; // not written (locked, changed again...): the edits stay
    try {
      const r = await api('/api/office', { method: 'PUT', body: { id: docState.id, data: await bufToB64(disk.bytes), typing: false, baseMtime: docState.mtime, fromDisk: true } });
      docState.mtime = r.mtime;
    } catch (err) {
      if (err.data?.conflict) { docState.diskMtime = err.data.mtime; docState.reask = true; return; }
      toast('Erreur d\'enregistrement : ' + err.message, 4000);
      return;
    }
    docState.handle.load(disk.bytes);
    docState.dirty = false;
    setDocSave('saved');
    toast('Version du disque reprise (la tienne est dans l\'historique)', 3200);
  } finally {
    docState.conflict = false;
    if (docState.reask) { docState.reask = false; if (docState.handle) askDocConflict(); } // it changed again meanwhile
  }
});
// Claude edits the open file (id: the note sent with the message). Word: edits saved first, read-only with a banner,
// reloaded when it is done. Excel / PowerPoint: nothing to save, the banner, then the preview of the new state
async function docClaudeStart(id) {
  if (id && window.OfficeEdit?.isOpen(id)) return OfficeEdit.claudeStart(); // in its editor: saved first, then read-only
  if (id && id === pvState.id) {
    if (pvState.mode === 'cloud') return false; // online only: Claude cannot edit it, no banner
    if (pvState.mode === 'grid') { await SheetGrid.settle(); SheetGrid.readonly(true); } // what was typed is written first, then no typing
    pvState.claudeBusy = true;
    $('#docBanner').classList.remove('hidden');
    return true;
  }
  if (!id || id !== docState.id) return false;
  await flushDocSave();
  if (!docState.handle) return false;
  docState.claudeBusy = true;
  docState.handle.setReadOnly(true);
  $('#docBanner').classList.remove('hidden');
  return true;
}
async function docClaudeEnd() {
  if (window.OfficeEdit?.isClaudeBusy()) return OfficeEdit.claudeEnd();
  if (pvState.claudeBusy) return previewClaudeEnd();
  if (!docState.claudeBusy) return;
  docState.claudeBusy = false;
  $('#docBanner').classList.add('hidden');
  if (!docState.handle) return;
  docState.handle.setReadOnly(false);
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(docState.id)); } catch { return; }
  if (!docState.handle || fresh.mtime === docState.mtime) return;
  renderDocInfo(fresh);
  if (fresh.textStatus === 'pending' || fresh.textStatus === 'cloud') return; // pending: its 'change' event reloads it
  if (docState.dirty) { docState.diskMtime = fresh.mtime; askDocConflict(); } else await reloadDoc();
}
async function previewClaudeEnd() {
  pvState.claudeBusy = false;
  window.SheetGrid?.readonly(false);
  $('#docBanner').classList.add('hidden');
  const id = pvState.id;
  let fresh;
  try { fresh = await api('/api/note?id=' + encodeURIComponent(id)); } catch { return; }
  if (pvState.id !== id || pvState.claudeBusy || state.current?.id !== id) return; // left, or asked again meanwhile
  state.current.data = fresh;
  showDoc(fresh); // a new mtime: the preview of the new state (the same: nothing to do)
}
// a mail or a calendar event: header + text, read-only
const driveTexts = new Map(); // id → what « Lire le contenu » returned, for this session only
