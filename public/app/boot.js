/* Cortex page — global shortcuts and buttons, live updates from the disk, boot.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- global shortcuts & buttons ----------------
async function openDaily() { const { id } = await api('/api/daily', { method: 'POST' }); await loadNotes(); openNote(id, { pin: true }); }
$('#btnSwitcher').addEventListener('click', () => openSwitcher());
$('#btnNew').addEventListener('click', () => openNewModal());
$('#btnDaily').addEventListener('click', openDaily);
$('#btnGraph').addEventListener('click', () => ($('#graphView').classList.contains('hidden') ? openGraph() : $('#gClose').click()));
$('#emptyView').addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]')?.dataset.action;
  if (a === 'weekly') openWeekly();
});
function setPanel(on) {
  state.panel = on;
  store.set('panel', on);
  markPanel(); // public/app/screens.js
  if (on && state.current && store.get('rpTab', 'links') === 'links') renderLocalGraph();
}
$('#btnFormat').addEventListener('click', () => {
  state.format = !state.format;
  store.set('format', state.format);
  $('#btnFormat').classList.toggle('active', state.format);
  setMode(state.mode);
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); toggleTerminal(); return; }
  if (e.target.closest && e.target.closest('#termHost')) return; // the terminal keeps its own keys (Ctrl+L, Ctrl+R, Esc...)
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') { e.preventDefault(); goScreen('add'); return; } // a browser keeps Ctrl+N and Ctrl+Maj+N
  if (!e.ctrlKey && !e.metaKey) {
    if (e.key === 'Escape') {
      const open = $$('.modal:not([data-sticky])').filter((m) => !m.classList.contains('hidden'));
      const over = open.filter((m) => m.id === 'spendAddModal'); // opened from « Dépenses », which stays behind it
      if (open.length) (over.length ? over : open).forEach((m) => m.classList.add('hidden'));
      else if (!$('#graphView').classList.contains('hidden') && document.activeElement !== $('#graphFilter')) { if (state.brainSel && state.graph3d) state.graph3d.select(null); else closeGraph(); }
    }
    return;
  }
  const k = e.key.toLowerCase();
  const map = {
    s: () => { save(); flushDocSave(); }, p: openSwitcher, o: openSwitcher, n: () => goScreen('add', { kind: 'note' }), g: () => $('#btnGraph').click(), j: openDaily,
    e: () => setMode(state.mode === 'edit' ? 'split' : state.mode === 'split' ? 'read' : 'edit'),
    l: () => togglePanel('links'),
    ',': () => openPrefs(),
  };
  if (k === 'w' && !e.shiftKey && !e.altKey) { e.preventDefault(); closeActiveTab(); return; }
  if (k === 't' && e.shiftKey && !e.altKey) { e.preventDefault(); reopenTab(); return; }
  if (e.key === 'Tab' && !e.altKey) { e.preventDefault(); const id = Tabs.next(tabs, e.shiftKey ? -1 : 1); if (id != null && id !== tabs.active) activateTab(id); return; }
  if (e.shiftKey && k === 'f') { e.preventDefault(); switchView('search'); return; }
  if (e.shiftKey && k === 'n' && !e.altKey) { e.preventDefault(); goScreen('add'); return; }
  if (e.shiftKey && k === 'e') { e.preventDefault(); goScreen('notes', { view: 'files' }); return; }
  if (e.shiftKey && k === 'j') { e.preventDefault(); goScreen('notes', { view: 'journal' }); return; }
  if (e.shiftKey && k === 'd') { e.preventDefault(); goScreen('today'); return; }
  if (e.altKey && k === 'f') { e.preventDefault(); openFind(); return; }
  if (e.shiftKey && k === 'm') { e.preventDefault(); openVaultManager(); return; }
  if (e.shiftKey && k === 'a') { e.preventDefault(); goScreen('assistant'); return; }
  if (map[k] && !e.shiftKey && !e.altKey) { e.preventDefault(); map[k](); }
});
window.addEventListener('popstate', route);
// help: a page of Réglages; F1 again goes back
function toggleHelp(on = !prefsShown('help')) { return on ? openPrefs('help') : closePrefs(); }
document.addEventListener('keydown', (e) => { if (e.key === 'F1') { e.preventDefault(); toggleHelp(); } });
// back to the dashboard: the open note is left like with the browser's Back, the tabs stay
function goHome() {
  if (location.hash.replace(/^#\/?/, '')) { history.pushState(null, '', '#/'); route(); } else showHome();
}
async function route() {
  const id = decodeURI(location.hash.replace(/^#\/?/, ''));
  if (id) openNote(id, { push: false });
  else {
    if (!await leaveCurrent()) return;
    closeDocPreview();
    state.current = null; showHome(); renderTree();
  }
}

// ---------------- live updates from disk (AI edits) ----------------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onopen = () => { $('#sbLive').textContent = ''; pendingChanged(); };
  es.onerror = () => { $('#sbLive').textContent = 'Cortex ne répond plus, nouvel essai…'; };
  es.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data);
    if (['actions', 'mail-actions', 'profile', 'spending', 'tricount'].includes(msg.type)) pendingChanged(); // « À valider »
    if (msg.type === 'semantic') { onSemanticEvent(msg.status); return; }
    if (msg.type === 'profile') { onProfileEvent(msg.suggestions, msg.sorts, msg.sorting); return; }
    if (msg.type === 'mail-actions') { onMailActionsEvent(msg); return; }
    if (msg.type === 'spending') { spendingBlock(); return; } // une carte de Mes Dépenses envoyée ou ignorée ailleurs
    if (msg.type === 'tricount') { tricountBlock(); return; } // une carte envoyée ailleurs, un tricount relu
    if (msg.type === 'actions') { onActionsEvent(msg); return; }
    if (msg.type === 'deduce') { onDeduceEvent(msg); return; }
    if (msg.type === 'learn') { onLearnEvent(msg); return; }
    if (msg.type === 'accounts') { onAccountsEvent(msg.accounts); window.Dashboard?.changed(); refreshReminders(); return; }
    if (msg.type === 'tasks') { window.Dashboard?.changed(); refreshReminders(); journalChanged({ school: true }); refreshQueries(); return; }
    if (msg.type === 'reminders') { refreshReminders(); return; } // set from another page of this PC
    if (msg.type === 'onlyoffice') { window.OfficeEdit?.onEvent(msg); return; }
    if (msg.type === 'ocr') { onOcrEvent(msg); reviewOnOcr(msg); return; } // text recognition: its download, the file being read (public/app/ocr.js)
    if (msg.type !== 'change') return;
    window.Dashboard?.changed();
    refreshReminders(); // a task written by hand in a note
    refreshQueries(); // the automatic lists on screen (public/app/markdown.js)
    await loadNotes();
    clearTimeout(cfState.timer);
    cfState.timer = setTimeout(refreshConflicts, 1500); // OneDrive may just have dropped a conflict copy
    if (msg.ids.includes('Moi')) loadProfile(); // the profile note was edited
    refreshGraph();
    if (sideState.id && msg.ids.includes(sideState.id)) openSide(sideState.id, { keep: true }); // the note beside changed on the disk
    const cur = state.current;
    if (!cur) return;
    if (msg.ids.includes(cur.id)) {
      let note;
      try { note = await api('/api/note?id=' + encodeURIComponent(cur.id)); } catch { if (state.current === cur) toast('La note ouverte a été supprimée sur le disque'); return; }
      if (state.current !== cur) return; // another note was opened meanwhile: never show (nor convert) the old one
      if (note.kind === 'doc' && docState.id === cur.id) { // the Word document in the editor
        cur.data = note;
        if (docState.handle) onDocDiskChange(note);
        else if (docState.loading) docState.recheck = true; // its bytes are being asked for: ask again if the answer is « pending »
        else showPdf(note); // was waiting for its text to be read: opens in the editor now
        return;
      }
      if (note.kind === 'doc' && drawState.id === cur.id) { // the drawing in its editor (public/app/drawing.js)
        cur.data = note;
        if (drawState.handle) onDrawDiskChange(note); else if (!drawState.loading) showPdf(note);
        return;
      }
      if (note.kind === 'doc' || note.kind === 'pdf') { cur.data = note; showPdf(note); return; }
      if (note.content !== $('#editor').value && note.content !== cur.saved) {
        if (!cur.dirty) {
          const pos = $('#editor').selectionStart;
          $('#editor').value = note.content;
          $('#editor').setSelectionRange(pos, pos);
          cur.saved = note.content;
          renderPreview();
          toast('Note mise à jour depuis le disque');
        } else toast('⚠ Note modifiée ailleurs — tes changements locaux seront sauvegardés par-dessus');
      }
      cur.data = note;
      renderSidePanels(note);
    } else refreshCurrentMeta();
  };
}

// ---------------- boot ----------------
(async function boot() {
  state.format = store.get('format', false);
  $('#btnFormat').classList.toggle('active', state.format);
  setMode(state.mode);
  setPanel(state.panel && !panelFloats()); // over the page, it opens only when asked
  const info = await api('/api/info');
  state.relayHere = Boolean(info.relay);
  if (info.title) { const was = state.appName; state.appName = info.title; if (document.title.endsWith(was)) document.title = document.title.slice(0, -was.length) + info.title; }
  state.vaultPath = info.vault;
  state.selfUpdate = Boolean(info.selfUpdate); // le code est un dépôt git : « Mise à jour… » dans le menu du dossier de notes
  loadLearn(); // the volumes Cortex may learn from: proposed on the home page (public/app/ai-settings.js)
  state.termToken = info.termToken;
  state.terminal = Boolean(info.terminal);
  const savedTermH = store.get('termH', '');
  if (savedTermH) $('.main').style.setProperty('--term-h', savedTermH);
  $('#vaultName').textContent = baseName(info.vault);
  $('#vaultBtn').title = info.vault;
  await loadNotes();
  const savedTabs = store.get('tabs', null); // the tabs of last time, for this folder of notes only
  tabs = Tabs.restore(savedTabs?.vault === info.vault ? savedTabs.list : [], (id) => state.byId.has(id));
  tabState.ready = true;
  renderTabs();
  const savedSide = store.get('side', null); // the note that was beside, and its width
  if (store.get('sideW', '')) $('#sideView').style.setProperty('--side-w', store.get('sideW', ''));
  if (savedSide?.vault === info.vault && state.byId.has(savedSide.id)) openSide(savedSide.id);
  sideView(store.get('view', 'files') === 'journal' ? 'journal' : 'files');
  setRightTab(store.get('rpTab', 'links'));
  connectEvents();
  startReminders(); // the notifications of this PC (public/app/reminders.js)
  startUpdates(); // the application only: a new version of Cortex (public/app/updates.js)
  api('/api/accounts').then(onAccountsEvent, () => {}); // an account to repair: the dot on « Réglages », the line on the home page
  senseStatus().then(renderAiSense); // the invitation of the assistant's panel
  // le téléphone (« Ce que voit Cortex » → Ajouter ou reconnecter un compte) ouvre la page complète sur les comptes
  const rub = { '#comptes': 'mail', '#sante': 'health' }[location.hash];
  if (rub) history.replaceState(null, '', location.pathname);
  route().then(() => { if (rub) openPrefs(rub); });
  refreshConflicts();
  setTimeout(readHealth, 4000); // the dot on « Réglages »
  if (location.hash.replace(/^#\/?/, '')) window.Dashboard?.money(); // opened on a note: is there anything for « Dépenses » ?
})();
