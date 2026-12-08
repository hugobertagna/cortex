/* Cortex page — buttons of the open document, PDF dropped, create / rename / delete, the trash.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
$('#docAsk').addEventListener('click', () => {
  aiState.useNote = true;
  setPanel(true);
  setRightTab('ai');
  renderAiCtx();
  $('#aiInput').placeholder = { // Claude edits the open Word, Excel or PowerPoint file
    docx: 'Ex : raccourcis mon expérience chez X, mets les dates en gris…',
    xlsx: 'Ex : mets la colonne C en euros, ajoute un total en bas…',
    pptx: 'Ex : résume la diapo 3 en trois puces, corrige les fautes…',
  }[state.current?.data?.docType] || 'Ex : résume ce document, quels montants y figurent, qu\'est-ce que je dois faire…';
  $('#aiInput').focus();
});
$('#docOpen').addEventListener('click', () => { const f = state.current?.data?.filePath; if (f && desktop?.openFile) desktop.openFile(f); });
$('#docReveal').addEventListener('click', () => {
  const f = state.current?.data?.filePath;
  if (!f) return;
  if (desktop) desktop.reveal(f); // Explorer opens on its folder, the file selected
  else toast(f.replace(/[\\/][^\\/]+$/, ''), 4000);
});
async function readCloudFile(id) {
  try { await api('/api/cloud-read', { method: 'POST', body: { id } }); } catch (e) { toastError(e); return; }
  toast('Téléchargement et lecture en cours… (le texte arrive tout seul)', 3000);
}
// an image of a note that is « en ligne uniquement »: the server refuses it (409, nothing downloaded), its place says so
document.addEventListener('error', async (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !/^\/api\/file\?/.test(img.getAttribute('src') || '') || img.dataset.cloudChecked) return;
  img.dataset.cloudChecked = '1';
  const mark = document.createComment(''); // its place, even once the renderer has put « Image introuvable » there
  img.before(mark);
  const r = await fetch(img.getAttribute('src')).catch(() => null);
  const there = img.isConnected ? img : mark.nextSibling;
  mark.remove();
  if (r?.status !== 409 || !there) return;
  const span = document.createElement('span');
  span.className = 'img-cloud';
  span.textContent = `Image « en ligne uniquement » (${decodeURIComponent((img.getAttribute('src').match(/[?&]src=([^&]*)/) || [])[1] || '').split('/').pop() || 'image'}) : ouvre son dossier pour la télécharger.`;
  there.replaceWith(span);
}, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cloud-read]');
  if (b && state.current) { b.disabled = true; b.textContent = 'Téléchargement…'; readCloudFile(state.current.id); }
});

// drop a PDF anywhere (except on the editor) -> added to the folder you're looking at
async function importFiles(files) {
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name)) { toast('Seuls les PDF s\'importent ici (les images se collent dans une note)'); continue; }
    if (file.size > 60 * 1024 * 1024) { toast(`${file.name} : trop gros (max 60 Mo)`); continue; }
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
    try {
      const r = await api('/api/import', { method: 'POST', body: { folder: currentFolder(), name: file.name, data } });
      toast(`« ${file.name} » ajouté au cerveau`);
      await loadNotes();
      openNote(r.id);
    } catch (e) { toast('Import impossible : ' + e.message, 3500); }
  }
}
const hasPdf = (e) => [...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file' && (i.type === 'application/pdf' || i.type === ''));
document.addEventListener('dragover', (e) => {
  if (!hasPdf(e) || e.target.closest?.('#editor')) return;
  e.preventDefault();
  document.body.classList.add('drop-pdf');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop-pdf'); });
document.addEventListener('drop', (e) => {
  document.body.classList.remove('drop-pdf');
  if (e.defaultPrevented || e.target.closest?.('#editor')) return;
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  importFiles(files);
});
$$('#modeSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
async function renderStats() {
  const s = await api('/api/stats');
  const mine = state.notes.filter((n) => !n.isTemplate && !HIDDEN_LOCAL.has(n.id.split('/')[0])).length; // without the index pages Cortex writes
  $('#stats').innerHTML = mine ? `<span><b>${mine}</b> note${mine > 1 ? 's' : ''}</span><span><b>${s.links}</b> lien${s.links > 1 ? 's' : ''}</span><span><b>${s.tags.length}</b> tag${s.tags.length > 1 ? 's' : ''}</span>` : '';
}

// sync scroll editor -> preview in split mode
$('#editor').addEventListener('scroll', () => {
  if (state.mode !== 'split') return;
  const ed = $('#editor');
  const pv = $('#preview');
  const ratio = ed.scrollTop / Math.max(1, ed.scrollHeight - ed.clientHeight);
  pv.scrollTop = ratio * (pv.scrollHeight - pv.clientHeight);
});

// ---------------- create / rename / delete ----------------
async function createNote(name, { folder = null, template = null } = {}) {
  let id = name.trim().replace(/\.md$/i, '');
  if (!id.includes('/') && folder) id = folder + '/' + id;
  try {
    await api('/api/note', { method: 'POST', body: { id, template } });
  } catch (e) {
    if (!/existe/.test(e.message)) return toastError(e);
  }
  await loadNotes();
  await openNote(id, { pin: true });
  const ed = $('#editor');
  if (state.current?.id === id && state.mode !== 'read' && ed.offsetParent) { // a new note: the caret is in it, ready to type
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
  }
}
async function openNewModal(folder) {
  state.templates = await api('/api/templates');
  const curFolder = folder ?? state.current?.data?.folder ?? '';
  $('#newFolder').innerHTML = ['', ...state.folders.filter((f) => !f.startsWith('_'))].map((f) => `<option value="${esc(f)}" ${f === curFolder ? 'selected' : ''}>${f ? esc(f) : 'Mes notes (sans dossier)'}</option>`).join('');
  $('#newTemplate').innerHTML = '<option value="">— Aucun —</option>' + state.templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  $('#newTemplate').closest('label').classList.toggle('hidden', !state.templates.length); // no template yet: one field less
  $('#newName').value = '';
  $('#newModal').classList.remove('hidden');
  $('#newName').focus();
}
$('#newForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#newModal').classList.add('hidden');
  await createNote($('#newName').value, { folder: $('#newFolder').value, template: $('#newTemplate').value || null });
});
$$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('.modal').classList.add('hidden')));
$$('.modal:not([data-sticky])').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) m.classList.add('hidden'); })); // data-sticky: a choice is required

// A name to type. The application (Electron) shows no prompt(): it returns nothing and the button seems dead,
// so the page asks itself. Resolves to the trimmed text, or null (Annuler, Échap, click beside).
let askDone = null;
// type: 'password' for a secret (emptied when the window closes), 'url'
function askText({ title, label = '', value = '', ok = 'OK', hint = '', placeholder = '', type = 'text' }) {
  if (askDone) askDone(null); // one question at a time
  $('#askHeading').textContent = title;
  $('#askLabel').textContent = label;
  $('#askLabel').classList.toggle('hidden', !label);
  $('#askHint').textContent = hint;
  $('#askHint').classList.toggle('hidden', !hint);
  $('#askOk').textContent = ok;
  const input = $('#askInput');
  input.type = type;
  input.autocomplete = type === 'password' ? 'new-password' : 'off';
  input.value = value;
  input.placeholder = placeholder;
  const back = document.activeElement;
  $('#askModal').classList.remove('hidden');
  input.focus();
  // the name is selected, not the folder before it nor an extension after it
  const start = value.lastIndexOf('/') + 1;
  const ext = /\.[A-Za-z0-9]{2,5}$/.exec(value.slice(start));
  if (type !== 'url') input.setSelectionRange(start, value.length - (ext ? ext[0].length : 0)); // (a url field has no selection)
  return new Promise((resolve) => {
    askDone = (v) => {
      askDone = null;
      $('#askModal').classList.add('hidden');
      input.value = ''; // a password typed here does not stay in the page
      input.type = 'text';
      if (back && back !== document.body && document.contains(back)) back.focus();
      resolve(v);
    };
  });
}
$('#askForm').addEventListener('submit', (e) => { e.preventDefault(); askDone?.($('#askInput').value.trim() || null); });
$('#askCancel').addEventListener('click', () => askDone?.(null));
$('#askModal').addEventListener('mousedown', (e) => { if (e.target.id === 'askModal') askDone?.(null); });
$('#askModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); askDone?.(null); } }); // the window behind stays open

async function renameNote(from, to) {
  try {
    if (state.current?.id === from && state.current.dirty) await save();
    if (docState.id === from) { // a Word document: its edits go to the file before it moves
      await flushDocSave();
      if (docState.dirty) { toast('Renommage annulé : le document n\'a pas pu être enregistré' + (docState.lastError ? ' (' + docState.lastError + ')' : ''), 4000); return; }
    }
    if (drawState.id === from) { // a drawing: the same, then its editor goes (it reopens under its new name)
      await flushDrawSave();
      if (drawState.dirty) { toast('Renommage annulé : le schéma n\'a pas pu être enregistré' + (drawState.lastError ? ' (' + drawState.lastError + ')' : ''), 4000); return; }
    }
    const r = await api('/api/rename', { method: 'POST', body: { from, to } });
    toast(`Renommé${r.updated.length ? ` · ${r.updated.length} lien(s) mis à jour` : ''}`);
    Tabs.rename(tabs, from, to); // its tab follows it
    if (sideState.id === from) openSide(to);
    await loadNotes();
    if (state.current?.id === from) openNote(to, { push: true }); else renderTabs();
  } catch (e) { toast('Erreur : ' + e.message); }
}
async function promptRename(id) {
  const to = await askText({ title: 'Renommer ou déplacer', label: 'Dossier et nom', value: id, ok: 'Renommer', hint: 'Pour la déplacer, écris le dossier devant son nom : « Cours/Maths/Exercices ».' });
  if (to && to !== id) renameNote(id, to.replace(/\.md$/i, ''));
}
$('#title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#title').blur(); }
  if (e.key === 'Escape') { if (!$('#title').readOnly) $('#title').value = state.current.id.split('/').pop(); $('#title').blur(); }
});
$('#title').addEventListener('blur', () => {
  if ($('#title').readOnly) return; // a mail, an event, a Drive file: nothing to rename
  const cur = state.current;
  const name = $('#title').value.trim().replace(/[\\/:*?"<>|]/g, '-');
  if (!cur || !name || name === cur.id.split('/').pop()) { if (cur) $('#title').value = cur.id.split('/').pop(); return; }
  renameNote(cur.id, (cur.data.folder ? cur.data.folder + '/' : '') + name);
});
// to the trash at once, without a question: « Annuler » in the message puts it back, and so does the trash
// (menu of the folder of notes → Corbeille)
async function deleteNote(id) {
  // what was typed and not written yet goes into the file first: the trash and « Annuler » give it back
  let unsaved = false;
  if (state.current?.id === id && state.current.dirty) { await save(); unsaved = Boolean(state.current?.dirty); }
  if (docState.id === id) { await flushDocSave(); unsaved ||= Boolean(docState.dirty); }
  if (drawState.id === id) { await flushDrawSave(); unsaved ||= Boolean(drawState.dirty); } // a drawing (public/app/drawing.js)
  if (window.OfficeEdit?.isOpen(id) && OfficeEdit.isDirty()) unsaved ||= !(await OfficeEdit.save());
  if (pvState.id === id) await window.SheetGrid?.settle();
  if (unsaved && !confirm(`« ${id.split('/').pop()} » n'a pas pu être enregistré. Le mettre quand même à la corbeille ? Tes dernières modifications seront perdues, même avec « Annuler ».`)) return;
  let r;
  try { r = await api('/api/note?id=' + encodeURIComponent(id), { method: 'DELETE' }); } catch (e) { toastError(e, null, 'Pas supprimée : '); return; }
  if (docState.id === id) dropDocEditor(); // nothing more to save into a deleted document
  if (drawState.id === id) dropDrawing();
  if (pvState.id === id) closeDocPreview();
  dropTab(id); // its tab goes with it: the next one comes on screen, or the dashboard
  if (sideState.id === id) closeSide();
  await loadNotes();
  toast(`« ${id.split('/').pop()} » est dans la corbeille.`, 8000, r.key ? { label: 'Annuler', run: () => restoreFromTrash(r.key) } : null);
}
async function restoreFromTrash(key) {
  try {
    const r = await api('/api/trash/restore', { method: 'POST', body: { key } });
    await loadNotes();
    if (!$('#trashModal').classList.contains('hidden')) renderTrash();
    const name = r.id.split('/').pop();
    const where = r.id.includes('/') ? ` dans ${prettyPath(r.id.slice(0, r.id.lastIndexOf('/')))}` : '';
    toast(r.renamed ? `Remise${where} sous le nom « ${name} » (le nom était repris).` : `« ${name} » est revenue à sa place${where}.`, 6000, { label: 'Ouvrir', run: () => openNote(r.id) });
  } catch (e) { toastError(e); }
}

// ---------- the trash ----------
async function openTrash() {
  $('#trashModal').classList.remove('hidden');
  await renderTrash();
  $('#trashModal [data-close]').focus();
}
async function renderTrash() {
  const list = $('#trashList');
  let items;
  try { items = (await api('/api/trash')).items; } catch (e) { list.innerHTML = `<p class="trash-empty">${esc(e.message)}</p>`; return; }
  $('#trashCount').textContent = items.length ? `${items.length} élément${items.length > 1 ? 's' : ''}` : '';
  $('#trashEmpty').hidden = !items.length;
  if (!items.length) { list.innerHTML = '<p class="trash-empty">La corbeille est vide.</p>'; return; }
  list.innerHTML = items.map((it) => {
    const where = it.placeKnown ? (it.folder ? `dans ${esc(prettyPath(it.folder))}` : 'dans tes notes') : "à la racine (dossier d'origine inconnu)";
    const kind = it.ext && it.ext !== '.md' ? ` · ${esc(it.ext.slice(1).toUpperCase())}` : '';
    return `<div class="trash-row" data-key="${esc(it.key)}">
      ${icon('note')}
      <div class="trash-text"><b title="${esc(it.id)}">${esc(it.name)}</b><small>${ago(it.deleted)} · ${where}${kind}</small></div>
      <button type="button" class="btn-ghost small" data-restore>${icon('restore')}Remettre à sa place</button>
      <button type="button" class="icon-btn small danger" data-forever title="Supprimer définitivement" aria-label="Supprimer définitivement « ${esc(it.name)} »">${icon('trash')}</button>
    </div>`;
  }).join('');
}
$('#trashList').addEventListener('click', async (e) => {
  const row = e.target.closest('.trash-row');
  if (!row) return;
  const key = row.dataset.key;
  if (e.target.closest('[data-restore]')) return restoreFromTrash(key);
  if (e.target.closest('[data-forever]')) {
    const name = row.querySelector('b').textContent;
    if (!confirm(`Supprimer définitivement « ${name} » ?\nCe n'est pas annulable.`)) return;
    try { await api('/api/trash/delete', { method: 'POST', body: { key } }); } catch (err) { toastError(err); }
    renderTrash();
  }
});
$('#trashEmpty').addEventListener('click', async () => {
  const n = $$('#trashList .trash-row').length;
  if (!confirm(`Vider la corbeille ?\n${n > 1 ? `Les ${n} éléments seront supprimés` : "L'élément sera supprimé"} définitivement. Ce n'est pas annulable.`)) return;
  try { const r = await api('/api/trash/delete', { method: 'POST', body: { all: true } }); toast(`Corbeille vidée (${r.deleted} élément${r.deleted > 1 ? 's' : ''}).`); } catch (err) { toastError(err); }
  renderTrash();
});
async function newFolder(parent = '') {
  const name = await askText({ title: parent ? `Nouveau dossier dans « ${parent.split('/').pop()} »` : 'Nouveau dossier', label: 'Nom du dossier', value: parent ? parent + '/' : '', ok: 'Créer', placeholder: 'ex : Cours/Maths' });
  const path = name && name.replace(/\/+$/, '');
  if (!path || path === parent) return;
  try { await api('/api/folder', { method: 'POST', body: { path } }); } catch (e) { toast('Impossible : ' + e.message, 4000); return; }
  await loadNotes();
  toast(`Dossier « ${path.split('/').pop()} » créé`);
}
$('#btnNewFolder').addEventListener('click', () => newFolder());
$('#btnDelete').addEventListener('click', () => state.current && deleteNote(state.current.id));
