/* Cortex page — open and save a note.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- open / save ----------------
// What is on screen is saved and its editors are closed. False when the user stays on it: a Word, Excel
// or PowerPoint document, or a note, whose edits could not be written (the address goes back to it).
async function leaveCurrent(nextId = null) {
  rememberScroll();
  let stay = null;
  while (state.current?.dirty && stay == null) if (!await save()) stay = state.current?.id ?? null; // what was typed is not on the disk: nothing leaves the screen
  if (stay != null) toast('Pas encore enregistrée : la note reste ouverte, avec ton texte.', 4000);
  else if (!await closeDocEditor()) stay = docState.id; // a Word document being left: its edits are saved first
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
  for (;;) {
    try { note = await api('/api/note?id=' + encodeURIComponent(id)); }
    catch (e) {
      if (e.status !== 404) { if (seq === openSeq) { toastError(e, () => openNote(id, { push, pin })); renderTabs(); } return; } // Cortex ne répond pas : elle existe peut-être, son onglet reste
      toast(`Introuvable : « ${swItemOf(id)?.title || id.split('/').pop()} »`, 4000);
      if (seq === openSeq) dropTab(id); // a tab that leads nowhere goes away
      return;
    }
    if (seq !== openSeq) return; // another one was asked for meanwhile: the last click wins
    if (!state.current?.dirty) break; // typed while it was loading: saved too, then asked again (it may be the same note)
    if (!await leaveCurrent(id)) return;
  }
  const cur = state.current = { id: note.id, ...onDisk(note), dirty: false, data: note };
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
  $('#editor').value = cur.saved;
  $('#title').value = item ? note.title : note.id.split('/').pop(); // a mail, an event, a Drive file: its own title, not the technical id
  const crumbParts = note.folder ? note.folder.split('/') : [];
  if (crumbParts[0]?.startsWith('@')) crumbParts[0] = spaceName(crumbParts[0]);
  $('#crumb').textContent = crumbParts.join(' / ');
  setSaveState('saved');
  if (!note.kind || note.kind === 'md') takeNoteDraft(cur, note);
  drawBand();
  renderPreview();
  restoreScroll(note.id); // back on a tab: where it was left ; a new one: the top
  renderTabs();
  renderSidePanels(note);
  renderTree();
  renderRecent();
  setTitle(item ? note.title : note.id.split('/').pop());
  aiState.useNote = true;
  renderAiCtx();
}
function setSaveState(s) {
  const el = $('#saveState');
  const text = s === 'dirty' ? 'Modifiée' : s === 'saving' ? 'Enregistrement…' : 'Enregistrée';
  if (el.textContent !== text) el.textContent = text;
}
// ---------- écrire la note, sans jamais perdre un texte ----------
// Une écriture à la fois. cur.saved et cur.mtime : la version du disque dont on part ; si elle a changé (un autre PC,
// une tâche cochée ailleurs), les deux textes sont réunis (public/note-merge.js), ou l'utilisateur choisit (cur.clash).
// Un texte qui n'est pas sur le disque est aussi gardé dans le localStorage de ce PC, jusqu'à ce qu'il y soit.
let saveTimer;
let writing = null;
const unixText = (s) => String(s ?? '').replace(/\r\n/g, '\n'); // ce que rend un <textarea>
const onDisk = ({ content, mtime }) => ({ saved: unixText(content), mtime, crlf: /\r\n/.test(content) && !/[^\r]\n/.test(content) });
const noteDraftKey = (id) => `noteDraft|${state.vaultPath}|${id}`;
function keepNoteDraft(cur) { store.set(noteDraftKey(cur.id), { text: $('#editor').value, saved: cur.saved, mtime: cur.mtime, crlf: cur.crlf }); }
function dropNoteDraft(id) { try { localStorage.removeItem('cortex.' + noteDraftKey(id)); } catch { /* rien à effacer */ } }
async function locked(fn) { // rien ne s'écrit pendant fn
  while (writing) await writing.catch(() => {});
  const p = writing = fn();
  try { return await p; } finally { writing = null; }
}
// true : ce qui était à l'écran est sur le disque
async function save() {
  clearTimeout(saveTimer);
  return locked(async () => {
    const cur = state.current;
    if (!cur || !cur.dirty) return true;
    if (cur.clash) { keepNoteDraft(cur); return false; }
    keepTab(cur.id); // whatever changed it (typing, a ticked box, the toolbar): no longer a preview
    setSaveState('saving');
    for (;;) {
      const content = $('#editor').value;
      try {
        const r = await api('/api/note', { method: 'PUT', body: { id: cur.id, content: cur.crlf ? content.replace(/\n/g, '\r\n') : content, baseMtime: cur.mtime, aside: cur.aside } });
        Object.assign(cur, { saved: content, mtime: r.mtime, failed: '', aside: undefined });
        dropNoteDraft(cur.id);
        cur.dirty = $('#editor').value !== content;
        setSaveState(cur.dirty ? 'dirty' : 'saved');
        drawBand();
        return true;
      } catch (e) {
        if (e.status === 409 && e.data?.conflict) {
          if (takeOther(cur, e.data)) continue;
          return false;
        }
        cur.failed = e.message;
        keepNoteDraft(cur);
        setSaveState('dirty');
        drawBand();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 5000);
        return false;
      }
    }
  });
}
// la version du disque a changé pendant qu'on tapait : réunie avec ce qui est à l'écran, ou à l'utilisateur de choisir
function takeOther(cur, other) {
  const theirs = onDisk(other);
  const text = cur.clash ? null : CortexMerge.merge(cur.saved, $('#editor').value, theirs.saved);
  if (text == null) {
    cur.clash = theirs;
    cur.failed = '';
    keepNoteDraft(cur);
    setSaveState('dirty');
    drawBand();
    return false;
  }
  putText(text);
  Object.assign(cur, theirs, { dirty: text !== theirs.saved || cur.aside != null });
  return true;
}
// un texte mis dans l'éditeur sans que le curseur change de place
function putText(text) {
  const ed = $('#editor');
  const old = ed.value;
  if (old === text) return;
  let same = 0;
  while (same < old.length && old[same] === text[same]) same++;
  const at = (p) => (p <= same ? p : Math.max(same, text.length - (old.length - p)));
  const [from, to, top] = [at(ed.selectionStart), at(ed.selectionEnd), ed.scrollTop];
  ed.value = text;
  ed.setSelectionRange(from, to);
  ed.scrollTop = top;
  renderPreview();
}
// la page a été fermée avant que ce texte soit sur le disque : il revient
function takeNoteDraft(cur, note) {
  const d = store.get(noteDraftKey(cur.id), null);
  if (!d || typeof d.text !== 'string') return;
  if (d.text === cur.saved) return dropNoteDraft(cur.id);
  $('#editor').value = d.text;
  Object.assign(cur, { saved: d.saved, mtime: d.mtime, crlf: d.crlf, dirty: true });
  keepTab(cur.id);
  setSaveState('dirty');
  if (note.mtime === d.mtime || takeOther(cur, note)) { toast('Ton texte pas encore enregistré est revenu.', 4000); save(); }
}
// la note ouverte a changé sur le disque (boot.js)
async function followDisk(cur) {
  let note;
  do { // jamais une réponse plus vieille que ce que la page vient d'écrire
    while (writing) await writing.catch(() => {});
    cur.read = cur.mtime;
    note = await api('/api/note?id=' + encodeURIComponent(cur.id));
    if (state.current !== cur) return null;
  } while (writing || cur.read !== cur.mtime);
  const theirs = onDisk(note);
  if (cur.clash) { cur.clash = theirs; drawBand(); } else if (theirs.saved === cur.saved) cur.mtime = theirs.mtime;
  else if (cur.dirty) { if (takeOther(cur, note)) save(); } else {
    putText(theirs.saved);
    Object.assign(cur, theirs);
    toast('Note mise à jour depuis le disque');
  }
  return note;
}
// Sous le titre : pas encore enregistrée, changée ailleurs au même endroit, ou une copie laissée par un autre PC
function drawBand() {
  const cur = state.current;
  const box = $('#noteBand');
  const copy = cur && cfState.list.find((c) => c.original === cur.id);
  const say = (what, more, acts) => `<div class="c-say ${cur.failed ? 'bad' : ''}">${icon('warn')}<div class="c-grow"><b>${what}</b> ${more}</div><div class="nb-acts">${acts}</div></div>`;
  const b = (k, label, cls = '') => `<button type="button" class="c-b ${cls}" data-nb="${k}">${label}</button>`;
  const html = !cur ? '' : cur.clash
    ? say('Cette note a changé ailleurs, au même endroit que toi.', `Rien n'est écrasé : choisis. Le texte laissé de côté reste dans l'historique.<details><summary>Voir l'autre version</summary><pre>${cfPre(cur.clash.saved, $('#editor').value)}</pre></details>`, b('mine', 'Garder mon texte') + b('theirs', 'Prendre l\'autre') + b('both', 'Garder les deux', 'main'))
    : cur.failed ? say('Pas encore enregistrée.', `${esc(cur.failed)} Ton texte est gardé ici, Cortex réessaie tout seul.`, b('drop', 'Abandonner', 'text') + b('retry', 'Réessayer'))
      : copy ? say('Cette note a deux versions.', `« ${esc(copy.machine)} » l'a changée de son côté.`, b('copy', 'Choisir')) : '';
  if (box.dataset.html === html) return; // le focus d'un bouton reste
  box.dataset.html = html;
  box.innerHTML = html;
}
$('#noteBand').addEventListener('click', (e) => {
  const k = e.target.closest('[data-nb]')?.dataset.nb;
  const cur = state.current;
  if (!k || !cur) return;
  if (k === 'copy') return openConflictOf(cur.id);
  if (k === 'retry') return save();
  if (k === 'drop') {
    if (!confirm('Abandonner ce que tu viens de taper et revenir à la dernière version enregistrée ?')) return;
    dropNoteDraft(cur.id);
    clearTimeout(saveTimer);
    Object.assign(cur, { dirty: false, failed: '' });
    putText(cur.saved);
    setSaveState('saved');
    drawBand();
    return;
  }
  const mine = $('#editor').value;
  const { saved: theirs } = cur.clash;
  Object.assign(cur, cur.clash, { clash: null, dirty: true, aside: k === 'mine' ? theirs : k === 'theirs' ? mine : undefined });
  if (k !== 'mine') putText(k === 'theirs' ? theirs : CortexMerge.both(mine, theirs));
  $('#editor').focus();
  drawBand();
  save();
});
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
  if (state.current?.dirty) { keepNoteDraft(state.current); save(); e.preventDefault(); }
  if (docState.dirty || docState.saving) { flushDocSave(); e.preventDefault(); }
  if (window.OfficeEdit?.isDirty()) { OfficeEdit.save(); e.preventDefault(); }
});

async function refreshCurrentMeta() {
  if (!state.current) return;
  const id = state.current.id;
  try {
    const note = await api('/api/note?id=' + encodeURIComponent(id));
    if (state.current?.id !== id) return; // another note was opened meanwhile: this answer is not about it
    state.current.data = note;
    renderSidePanels(note);
  } catch { /* deleted */ }
}
