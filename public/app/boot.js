/* Cortex page — global shortcuts and buttons, live updates from the disk, boot.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- global shortcuts & buttons ----------------
async function openDaily() {
  let id;
  try { ({ id } = await api('/api/daily', { method: 'POST' })); } catch (e) { return toastError(e, openDaily); }
  await loadNotes();
  openNote(id, { pin: true });
}
$('#btnSwitcher').addEventListener('click', () => openSwitcher());
$('#btnNew').addEventListener('click', () => openNewModal());
$('#btnDaily').addEventListener('click', openDaily);
const showMap = (go) => ($('#graphView').classList.contains('hidden') ? go() : $('#gClose').click());
$('#btnGraph').addEventListener('click', () => showMap(() => useExtra('map', openGraph))); // le menu de l'application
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
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); if (state.terminal !== false) extraKey('term', toggleTerminal); return; }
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
    s: () => { save(); flushDocSave(); }, p: () => findInAccount() || openSwitcher(), o: () => openSwitcher(), n: () => goScreen('add', { kind: 'note' }), g: () => extraKey('map', () => showMap(openGraph)), j: openDaily,
    e: () => setMode(state.mode === 'edit' ? 'split' : state.mode === 'split' ? 'read' : 'edit'),
    l: () => togglePanel('links'),
    ',': () => openPrefs(),
  };
  if (k === 'w' && !e.shiftKey && !e.altKey) { e.preventDefault(); closeActiveTab(); return; }
  if (k === 't' && e.shiftKey && !e.altKey) { e.preventDefault(); reopenTab(); return; }
  if (e.key === 'Tab' && !e.altKey) { e.preventDefault(); const id = Tabs.next(tabs, e.shiftKey ? -1 : 1); if (id != null && id !== tabs.active) activateTab(id); return; }
  if (e.shiftKey && k === 'f') { e.preventDefault(); openSwitcher(); return; }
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
// first : la fin du démarrage ; un écran déjà choisi pendant qu'il se faisait reste, l'accueil n'en prend pas la place
async function route({ first = false } = {}) {
  const id = decodeURI(location.hash.replace(/^#\/?/, ''));
  if (id) openNote(id, { push: false });
  else {
    if (!await leaveCurrent()) return;
    if (first && screenState.name !== 'today' && !state.current) { tabs.active = null; renderTabs(); renderTree(); return; }
    closeDocPreview();
    state.current = null; showHome(); renderTree();
  }
}

// ---------------- live updates from disk (AI edits) ----------------
function connectEvents() {
  window.CortexLive.connect({ // public/live.js : se rebranche tout seul
    message: onLive,
    open: (again) => { if (again) { readAgain(); return; } pendingChanged(); readCards().catch(() => {}); }, // une question posée avant a pu préparer une carte
    lost: (yes) => { $('#sbLive').textContent = yes ? 'Cortex se rebranche…' : ''; },
    // rien n'est quitté d'office : ce qui est tapé reste à l'écran. Reconnecté dans un autre onglet, la page repart seule
    signIn: () => { $('#sbLive').innerHTML = 'Ta session est finie. <button type="button" class="c-b" id="sbSignIn">Se reconnecter</button>'; },
  });
}
$('#sbLive').addEventListener('click', (e) => { if (e.target.closest('#sbSignIn')) location.reload(); }); // la page de connexion, puis ici
// de nouveau branché : ce qui a pu changer sans être dit est relu, comme si chaque événement arrivait. Ce qui est en train
// d'être tapé reste : les mêmes chemins que les événements, et la note ouverte seulement si son fichier a changé
function readAgain() {
  spendReload();
  window.CortexAutoAdd.load();
  moneyEvent();
  bankChanged();
  siriChanged();
  groupsChanged({ type: 'groups' });
  spendState.batch?.load();
  if (screenState.name === 'pending') waitMany().load();
  pendingChanged(0);
  loadProfile();
  loadMailCards();
  ruleLine.load();
  api('/api/accounts').then(onAccountsEvent, () => {});
  cortexNeeds.soon();
  window.Dashboard?.changed();
  refreshReminders();
  refreshQueries();
  journalChanged({ school: true });
  loadLearn();
  if (deduceSt.running) loadDeduce();
  readCards().catch(() => {}); // sans onActionsEvent, qui dirait « Mail envoyé » d'une carte partie
  if (chatsState.open) renderChats();
  diskChanged(null).catch(() => {}); // coupé de nouveau : relu au prochain branchement
}
async function onLive(msg) {
  if (['actions', 'mail-actions', 'mail-rules', 'profile', 'spending', 'tricount', 'bank', 'bank-cards', 'accounts', 'tasks'].includes(msg.type)) pendingChanged(); // « À valider »
  groupsChanged(msg); // l'onglet « Groupes » de l'écran Argent, s'il est ouvert
  // réparé, ou tombé en panne : le message de l'accueil suit ; Mes Dépenses parle souvent, seulement si sa clé attend
  if (msg.type === 'bank' || msg.type === 'onedrive' || (msg.type === 'spending' && cortexNeeds.needs().some((n) => n.id === 'money'))) cortexNeeds.soon();
  if (msg.type === 'mail-rules') { mailsChanged(); ruleLine.load(); if (!$('#prefsMailRules').hidden) window.CortexMailRules.load(); return; } // des mails rangés, une règle arrêtée
  if (msg.type === 'semantic') { onSemanticEvent(msg.status); return; }
  if (msg.type === 'spending' || msg.type === 'bank') window.CortexAssistantMoney.changed();
  if (msg.type === 'assistant-money') { window.CortexAssistantMoney.event(msg); return; }
  if (msg.type === 'auto-sort') { window.CortexAutoSort.event(msg); return; }
  if (msg.type === 'auto-add') { window.CortexAutoAdd.load(); return; }
  if (msg.type === 'spend-batch') { spendBatchEvent(msg); return; } // « Envoyer plusieurs », d'ici ou d'un autre écran
  if (msg.type === 'profile') { onProfileEvent(msg.suggestions, msg.sorts, msg.sorting); return; }
  if (msg.type === 'mail-actions') { onMailActionsEvent(msg); return; }
  if (['spending', 'tricount', 'bank-cards', 'bank'].includes(msg.type)) spendState.lots?.changed(); // les lots suivent les listes
  if (msg.type === 'spending') { spendingBlock(); moneyEvent(); return; } // une carte de Mes Dépenses envoyée ou ignorée ailleurs
  if (msg.type === 'tricount') { triChanged(); return; } // une carte envoyée ailleurs, un tricount relu
  if (msg.type === 'subscriptions') { loadSubs(); return; } // répondu ailleurs : « Récurrentes »
  if (msg.type === 'bank-cards') { bankBlock(); return; } // une opération traitée ailleurs
  if (msg.type === 'siri') { siriChanged(); return; }
  if (msg.type === 'bank') { bankChanged(); bankBlock(); spendingBlock(); return; } // la banque relue, reliée ou débranchée : les mails suivent
  if (msg.type === 'actions') { onActionsEvent(msg); return; }
  if (msg.type === 'deduce') { onDeduceEvent(msg); return; }
  if (msg.type === 'learn') { onLearnEvent(msg); return; }
  if (msg.type === 'accounts') { onAccountsEvent(msg.accounts); window.Dashboard?.changed(); refreshReminders(); return; }
  if (msg.type === 'tasks') { window.Dashboard?.changed(); refreshReminders(); journalChanged({ school: true }); refreshQueries(); return; }
  if (msg.type === 'reminders') { refreshReminders(); return; } // set from another page of this PC
  if (msg.type === 'onlyoffice') { window.OfficeEdit?.onEvent(msg); return; }
  if (msg.type === 'ocr') { onOcrEvent(msg); reviewOnOcr(msg); return; } // text recognition: its download, the file being read (public/app/ocr.js)
  if (msg.type === 'change') await diskChanged(msg.ids);
}
// des notes ont changé sur le disque ; ids : null, on ne sait pas lesquelles, l'index d'avant et le nouveau le disent
async function diskChanged(ids) {
  window.Dashboard?.changed();
  refreshReminders(); // a task written by hand in a note
  refreshQueries(); // the automatic lists on screen (public/app/markdown.js)
  const was = state.byId;
  await loadNotes();
  if (!ids) ids = [...new Set([...was.keys(), ...state.byId.keys()])].filter((id) => was.get(id)?.mtime !== state.byId.get(id)?.mtime);
  clearTimeout(cfState.timer);
  cfState.timer = setTimeout(refreshConflicts, 1500); // OneDrive may just have dropped a conflict copy
  if (ids.includes('Moi')) loadProfile(); // the profile note was edited
  refreshGraph();
  if (sideState.id && ids.includes(sideState.id)) openSide(sideState.id, { keep: true }); // the note beside changed on the disk
  const cur = state.current;
  if (!cur) return;
  if (ids.includes(cur.id)) {
    let note;
    try { note = await followDisk(cur); } catch { if (state.current === cur) toast('La note ouverte a été supprimée sur le disque'); return; }
    if (!note || state.current !== cur) return; // another note was opened meanwhile: never show (nor convert) the old one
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
    cur.data = note;
    renderSidePanels(note);
  } else refreshCurrentMeta();
}

// l'adresse ne dit que la panne ; le geste vient de Cortex, et seulement si elle est encore là
async function repairFrom(id, accounts) {
  const [needs] = await Promise.all([cortexNeeds.load(), accounts]);
  const n = needs.find((x) => x.id === id);
  if (n) cortexNeeds.repair(n.act, n.id); else openHealth();
}

// ---------------- boot ----------------
(async function boot() {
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
  state.tellKnown(); // Réglages, ouvert avant cette réponse, se remplit
  const savedTermH = store.get('termH', '');
  if (savedTermH) $('.main').style.setProperty('--term-h', savedTermH);
  $('#vaultName').textContent = baseName(info.vault);
  $('#vaultBtn').title = info.vault;
  await loadNotes();
  drawExtras(); // les modèles du dossier de notes sont connus (public/app/extras.js)
  const savedTabs = store.get('tabs', null); // the tabs of last time, for this folder of notes only
  tabs = Tabs.restore(savedTabs?.vault === info.vault ? savedTabs.list : [], (id) => state.byId.has(id));
  tabState.ready = true;
  renderTabs();
  const savedSide = store.get('side', null); // the note that was beside, and its width
  if (store.get('sideW', '')) $('#sideView').style.setProperty('--side-w', store.get('sideW', ''));
  if (savedSide?.vault === info.vault && state.byId.has(savedSide.id)) openSide(savedSide.id);
  if (screenState.name !== 'mails') sideView(store.get('view', 'files') === 'journal' ? 'journal' : 'files');
  setRightTab(store.get('rpTab', 'links'));
  connectEvents();
  loadMailCards(); // what the mails held (public/app/pending.js)
  ruleLine.load(); // a sender to put apart: known before the screen « Mails » opens (public/app/mails.js)
  startReminders(); // the notifications of this PC (public/app/reminders.js)
  startUpdates(); // the application only: a new version of Cortex (public/app/updates.js)
  const accounts = api('/api/accounts').then(onAccountsEvent, () => {}); // an account to repair: the dot on « Réglages », the line on the home page
  senseStatus().then(renderAiSense); // the invitation of the assistant's panel
  // le téléphone (« Ce que voit Cortex » → Ajouter ou reconnecter un compte) ouvre la page complète sur les comptes
  const rub = { '#comptes': 'mail', '#argent': 'money', '#sante': 'health' }[location.hash];
  const fix = location.hash.startsWith('#reparer=') ? decodeURIComponent(location.hash.slice(9)) : ''; // « Reconnecter », « Changer le mot de passe » touchés sur le téléphone
  if (rub || fix) history.replaceState(null, '', location.pathname);
  // back from the server's screen (« C'est fait », public/bureau.js): the assistant goes on where it was
  const desk = new URLSearchParams(location.search);
  if (desk.get('web')) history.replaceState(null, '', location.pathname + location.hash);
  route({ first: true }).then(() => {
    if (rub) openPrefs(rub);
    if (fix) repairFrom(fix, accounts);
    if (desk.get('web')) deskBack(desk.get('web'), desk.get('c'));
    if (screenState.name !== 'today' || location.hash.replace(/^#\/?/, '')) window.Dashboard?.money(); // not on the home page: is there anything for « Argent » ?
  });
  refreshConflicts();
  moneyLinked.load(); // « Argent » and « Groupes », shown once something is linked (public/app/account.js)
  readHealth(); // what Cortex asks: the home page, the dot on « Réglages »
})();
