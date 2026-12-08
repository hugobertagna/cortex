/* Cortex page — open and save a note.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- open / save ----------------
// What is on screen is saved and its editors are closed. False when the user stays on it: a Word, Excel
// or PowerPoint document whose edits could not be written (the address goes back to it).
async function leaveCurrent(nextId = null) {
  rememberScroll();
  if (state.current?.dirty) await save();
  let stay = null;
  if (!await closeDocEditor()) stay = docState.id; // a Word document being left: its edits are saved first
  else if (drawState.id && drawState.id !== nextId && !await closeDrawing()) stay = drawState.id; // a drawing: the same
  else if (window.OfficeEdit && OfficeEdit.current() !== nextId && !await OfficeEdit.leave()) stay = OfficeEdit.current(); // the same for an Excel / PowerPoint file in its editor
  if (stay == null) return true;
  const back = '#/' + encodeURI(stay);
  if (location.hash !== back) history.replaceState(null, '', back);
  return false;
}
let openSeq = 0;
// `pin`: the tab stays (a note just created, picked by name, double-clicked); otherwise it opens as a
// preview, replaced by the next one until it is edited or kept.
async function openNote(id, { push = true, pin = false } = {}) {
  const seq = ++openSeq;
  if (!await leaveCurrent(id)) return;
  let note;
  try { note = await api('/api/note?id=' + encodeURIComponent(id)); }
  catch {
    toast('Note introuvable : ' + id);
    if (seq === openSeq) dropTab(id); // a tab that leads nowhere goes away
    return;
  }
  if (seq !== openSeq) return; // another one was asked for meanwhile: the last click wins
  state.current = { id: note.id, saved: note.content, dirty: false, data: note };
  const item = note.kind === 'mail' || note.kind === 'event' || note.kind === 'remote' || note.kind === 'drive';
  Tabs.open(tabs, note.id, { pin, title: item ? note.title : '' });
  if (tabState.keep === note.id) Tabs.pin(tabs, note.id); // double-clicked while it was opening: it took the preview's place, and stays
  tabState.keep = null;
  if (push && location.hash !== '#/' + encodeURI(note.id)) history.pushState(null, '', '#/' + encodeURI(note.id));
  state.recent = [note.id, ...state.recent.filter((x) => x !== note.id)].slice(0, 20);
  if (state.scope && inScope(note.id, state.scope)) revealInTree(note.id);
  store.set('recent', state.recent);
  showView('note');
  showPdf(note);
  $('#editor').value = note.content;
  $('#title').value = item ? note.title : note.id.split('/').pop(); // a mail, an event, a Drive file: its own title, not the technical id
  const crumbParts = note.folder ? note.folder.split('/') : [];
  if (crumbParts[0]?.startsWith('@')) crumbParts[0] = spaceName(crumbParts[0]);
  $('#crumb').textContent = crumbParts.join(' / ');
  setSaveState('saved');
  renderPreview();
  restoreScroll(note.id); // back on a tab: where it was left ; a new one: the top
  renderTabs();
  renderSidePanels(note);
  renderTree();
  renderRecent();
  document.title = (item ? note.title : note.id.split('/').pop()) + ' — Cortex';
  aiState.useNote = true;
  renderAiCtx();
}
function setSaveState(s) {
  const el = $('#saveState');
  el.className = 'save-state ' + (s === 'dirty' ? 'dirty' : '');
  el.textContent = s === 'dirty' ? '●' : s === 'saving' ? '…' : '';
  el.title = s === 'dirty' ? 'Modifié, sauvegarde auto' : '';
}
let saveTimer;
async function save() {
  clearTimeout(saveTimer);
  const cur = state.current;
  if (!cur || !cur.dirty) return;
  keepTab(cur.id); // whatever changed it (typing, a ticked box, the toolbar): no longer a preview
  const content = $('#editor').value;
  setSaveState('saving');
  try {
    await api('/api/note', { method: 'PUT', body: { id: cur.id, content } });
    cur.saved = content;
    cur.dirty = $('#editor').value !== content;
    setSaveState(cur.dirty ? 'dirty' : 'saved');
  } catch (e) { setSaveState('dirty'); toastError(e, () => { if (state.current === cur) save(); }, 'Note pas encore enregistrée : '); }
}
let previewTimer;
$('#editor').addEventListener('input', () => {
  if (!state.current) return;
  state.current.dirty = true;
  keepTab(state.current.id); // edited: no longer a preview
  setSaveState('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 700);
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 120);
  updateAutocomplete();
  updateWordCount();
});
window.addEventListener('beforeunload', (e) => {
  if (state.current?.dirty) { save(); e.preventDefault(); }
  if (docState.dirty || docState.saving) { flushDocSave(); e.preventDefault(); }
  if (window.OfficeEdit?.isDirty()) { OfficeEdit.save(); e.preventDefault(); }
});

async function refreshCurrentMeta() {
  if (!state.current) return;
  try {
    const note = await api('/api/note?id=' + encodeURIComponent(state.current.id));
    state.current.data = note;
    renderSidePanels(note);
  } catch { /* deleted */ }
}
