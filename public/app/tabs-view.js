/* Cortex page — the tabs of the main area (the model is public/tabs.js).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- tabs ----------------
// What is open in the main area ; public/tabs.js holds the model. One content is loaded at a time:
// going to a tab opens its note again, where it was left. No tab on screen: the dashboard.
const TAB_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
function rememberScroll() {
  const cur = state.current;
  if (!cur || $('#noteView').classList.contains('hidden')) return;
  tabState.scroll.set(cur.id, { ed: $('#editor').scrollTop, pv: $('#preview').scrollTop });
}
function restoreScroll(id) {
  const s = tabState.scroll.get(id);
  $('#editor').scrollTop = s?.ed || 0;
  $('#preview').scrollTop = s?.pv || 0;
}
function renderTabs() {
  for (const id of [...tabState.scroll.keys()]) if (!Tabs.has(tabs, id)) tabState.scroll.delete(id);
  const list = $('#tabList');
  const focused = list.contains(document.activeElement) ? document.activeElement.closest('.tab')?.dataset.id : null;
  const rows = Tabs.labels(tabs);
  const stop = rows.some((l) => l.active) ? null : rows[0]?.id; // the keyboard always reaches one tab
  $('#tabBar').classList.toggle('hidden', !rows.length);
  list.innerHTML = rows.map((l) => {
    const where = l.id === Tabs.GRAPH ? 'Carte du cerveau' : Tabs.find(tabs, l.id).title || l.id;
    const tip = l.preview ? where + ' · aperçu : double-clic pour le garder ouvert' : where;
    return `<div class="tab${l.active ? ' active' : ''}${l.preview ? ' tab-preview' : ''}" role="tab" aria-selected="${l.active}" tabindex="${l.active || l.id === stop ? 0 : -1}" data-id="${esc(l.id)}" title="${esc(tip)}" draggable="true">`
      + `<span class="tab-name">${esc(l.text)}</span>${l.hint ? `<span class="tab-hint">${esc(l.hint)}</span>` : ''}`
      + `<button class="tab-x" tabindex="-1" aria-label="Fermer ${esc(l.text)}" title="Fermer (Ctrl+W)">${TAB_X}</button></div>`;
  }).join('');
  const el = (id) => [...list.children].find((x) => x.dataset.id === id);
  el(tabs.active)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focused != null) (el(focused) || el(tabs.active) || list.firstElementChild)?.focus();
  if (tabState.ready) store.set('tabs', { vault: state.vaultPath, list: Tabs.serialize(tabs) });
}
// the preview becomes a tab that stays (edited, double-clicked). `later`: asked while it is still opening
function keepTab(id, { later = false } = {}) {
  if (Tabs.pin(tabs, id)) renderTabs();
  else if (later && !Tabs.has(tabs, id)) tabState.keep = id;
}
function activateTab(id) {
  if (id === Tabs.GRAPH) return openGraph();
  if (id !== state.current?.id) return openNote(id);
  Tabs.open(tabs, id); // still loaded under the map: shown as it was
  showView('note');
  restoreScroll(id);
  renderTabs();
  setTitle(id.split('/').pop());
}
function showHome() { // the dashboard ; the tabs stay open, none is on screen
  tabs.active = null;
  showView('empty');
  renderTabs();
  setTitle();
}
const setHash = (id) => { const h = '#/' + encodeURI(id || ''); if (location.hash !== h && (id || location.hash.replace(/^#\/?/, ''))) history.replaceState(null, '', h); };
// after a tab went away: its neighbour comes on screen; nothing left: Notes and Mails stay, with their list
function landOn(next) {
  if (next == null) {
    setHash(''); renderTree();
    if (FULL.includes(screenState.name)) return undefined; // Dépenses, À valider : un onglet fermé derrière n'y change rien
    return screenState.name === 'today' ? showHome() : showVoid(screenState.name);
  }
  // closing the last mail stays in Mails, it does not jump to a note (and the other way round)
  if (next !== Tabs.GRAPH && screenState.name !== 'today' && isMail(next) !== (screenState.name === 'mails')) return reopen(lastTab(screenState.name === 'mails'), screenState.name);
  if (next === Tabs.GRAPH) { if (!state.current) { setHash(''); renderTree(); } return openGraph(); }
  if (next === state.current?.id) return activateTab(next);
  setHash(next); // in the place of the closed one, so that Back does not open it again
  return openNote(next, { push: false });
}
// the tab goes away without a question: its note was deleted, or cannot be found
function dropTab(id, { gone = true } = {}) {
  if (!Tabs.has(tabs, id)) return;
  const shown = tabs.active === id;
  const loaded = state.current?.id === id;
  if (loaded) { closeDocPreview(); state.current = null; }
  forgetOpen((x) => x === id);
  const next = Tabs.close(tabs, id, { gone });
  if (shown) return landOn(next);
  if (loaded) { setHash(''); renderTree(); }
  renderTabs();
}
async function closeTab(id) {
  if (!Tabs.has(tabs, id)) return;
  if (state.current?.id === id && !await leaveCurrent()) return; // edits that could not be written: it stays open
  dropTab(id, { gone: false }); // closed by hand: Ctrl+Shift+T brings it back
}
function reopenTab() { // the last closed tab, back in its row (a kept one: it was asked for)
  const id = Tabs.reopen(tabs);
  if (id == null) return toast('Aucun onglet fermé à rouvrir');
  if (id === Tabs.GRAPH) return openGraph();
  return openNote(id, { pin: true });
}
function closeActiveTab() { if (tabs.active != null) closeTab(tabs.active); } // Ctrl+W, and the application's menu
async function closeTabs(keep = null) { // all of them, or all but one
  const cur = state.current?.id;
  if (cur && cur !== keep) {
    if (!await leaveCurrent()) return;
    closeDocPreview();
    state.current = null;
  }
  if (keep == null) Tabs.closeAll(tabs); else Tabs.closeOthers(tabs, keep);
  forgetOpen((x) => x !== keep);
  landOn(keep);
}
$('#tabList').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  if (e.target.closest('.tab-x')) return closeTab(tab.dataset.id);
  if (tab.dataset.id !== tabs.active) activateTab(tab.dataset.id);
});
$('#tabList').addEventListener('dblclick', (e) => { const tab = e.target.closest('.tab'); if (tab && !e.target.closest('.tab-x')) keepTab(tab.dataset.id); });
$('#tabList').addEventListener('mousedown', (e) => { if (e.button === 1 && e.target.closest('.tab')) e.preventDefault(); }); // the wheel click closes, it does not scroll
$('#tabList').addEventListener('auxclick', (e) => { const tab = e.target.closest('.tab'); if (tab && e.button === 1) closeTab(tab.dataset.id); });
$('#tabList').addEventListener('contextmenu', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  e.preventDefault();
  const id = tab.dataset.id;
  showCtx(e, [
    ...(Tabs.find(tabs, id)?.preview ? [['Garder ouvert', () => keepTab(id)]] : []),
    ...(id !== Tabs.GRAPH ? [['Ouvrir à côté', () => openSide(id)]] : []),
    ['Fermer', () => closeTab(id)],
    ...(tabs.list.length > 1 ? [['Fermer les autres', () => closeTabs(id)], ['Tout fermer', () => closeTabs()]] : []),
    ...(tabs.closed.length ? [['Rouvrir l\'onglet fermé', () => reopenTab()]] : []),
  ]);
});
$('#tabList').addEventListener('keydown', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { ArrowRight: tab.nextElementSibling, ArrowLeft: tab.previousElementSibling, Home: tab.parentElement.firstElementChild, End: tab.parentElement.lastElementChild }[e.key];
  if (go) { e.preventDefault(); go.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (tab.dataset.id !== tabs.active) activateTab(tab.dataset.id); }
  else if (e.key === 'Delete') { e.preventDefault(); closeTab(tab.dataset.id); }
});
// drag a tab to another place in the row: a line shows where it will land
const tabDrag = { id: null };
const tabDropSpot = (e) => { // the tab before which it lands (null: at the end)
  const over = e.target.closest('.tab');
  if (!over) return null;
  const r = over.getBoundingClientRect();
  return e.clientX < r.left + r.width / 2 ? over.dataset.id : over.nextElementSibling?.dataset.id ?? null;
};
const tabDropMark = (before) => {
  const list = $('#tabList');
  for (const x of list.children) x.classList.remove('drop-before', 'drop-after');
  if (before === undefined) return;
  const el = before == null ? list.lastElementChild : [...list.children].find((x) => x.dataset.id === before);
  el?.classList.add(before == null ? 'drop-after' : 'drop-before');
};
$('#tabList').addEventListener('dragstart', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  tabDrag.id = tab.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', tab.querySelector('.tab-name').textContent);
});
$('#tabList').addEventListener('dragover', (e) => {
  if (tabDrag.id == null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  tabDropMark(tabDropSpot(e));
});
$('#tabList').addEventListener('dragleave', (e) => { if (!e.currentTarget.contains(e.relatedTarget)) tabDropMark(); });
$('#tabList').addEventListener('drop', (e) => {
  if (tabDrag.id == null) return;
  e.preventDefault();
  if (Tabs.move(tabs, tabDrag.id, tabDropSpot(e))) renderTabs(); else tabDropMark();
});
$('#tabList').addEventListener('dragend', () => { tabDrag.id = null; tabDropMark(); });
$('#tabList').addEventListener('wheel', (e) => { // the wheel moves along the tabs
  const list = e.currentTarget;
  if (list.scrollWidth <= list.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  list.scrollLeft += e.deltaY;
}, { passive: false });
