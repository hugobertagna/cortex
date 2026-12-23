/* Cortex page — le cadre : la barre à cinq, le bouton ＋, « À valider » et le menu Réglages (docs/refonte/DESIGN.md,
   « Cadre »). Un écran se déclare par registerScreen('mails', { open(args) {}, close() {} }) et s'ouvre par
   goScreen('mails', args), qui allume la barre et met le focus sur son titre. `over: true` : une fenêtre ou un panneau
   par-dessus l'écran en cours, qui reste allumé.
   Ce qui est au milieu (showView de side-view.js) dit l'écran allumé : une note ouverte depuis Aujourd'hui allume Notes,
   un mail allume Mails.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const screens = {};
const screenState = { name: 'today', side: 'files', last: { notes: null, mails: null } }; // last : ce qui y était ouvert
const RAIL = { today: '#actHome', mails: '#actMails', notes: '#actNotes' };
function registerScreen(name, def) { screens[name] = def; }
async function goScreen(name, args = {}) {
  const next = screens[name];
  if (!next) return false;
  const was = screens[screenState.name];
  if (!next.over && was && was !== next && was.close && await was.close() === false) return false; // ce qui attendait n'a pas pu s'enregistrer
  if (await next.open(args) === false) return false;
  if (!next.over && args.focus !== false) $(next.title?.() || 'body')?.focus({ preventScroll: true });
  return true;
}
function markScreen(name) {
  screenState.name = name;
  $('#layout').dataset.screen = name; // frame.css : la colonne de gauche, les onglets
  for (const [k, sel] of Object.entries(RAIL)) {
    $(sel).classList.toggle('active', k === name);
    if (k === name) $(sel).setAttribute('aria-current', 'page'); else $(sel).removeAttribute('aria-current');
  }
}
const isMail = (id) => typeof id === 'string' && id.startsWith('Mail/'); // lib/items.js
// appelé par showView : l'écran suit ce qui est au milieu
function syncScreen(v) {
  if (v === 'void') return; // showVoid a déjà dit lequel
  const name = v === 'empty' ? 'today' : v === 'note' && isMail(state.current?.id) ? 'mails' : 'notes';
  markScreen(name);
  if (v === 'note' && state.current) screenState.last[name] = state.current.id;
  if (name === 'mails') { if (screenState.side !== 'search') listMails(); } else if (name === 'notes' && screenState.side === 'search' && filters.mails) sideView('files');
}

// ---------- la colonne de gauche : dossiers, journal, ou les résultats d'une recherche ----------
function sideView(v, { focus = true } = {}) {
  screenState.side = v;
  if (v !== 'search') { filters.mails = false; store.set('view', v); }
  $('#viewFiles').classList.toggle('hidden', v !== 'files');
  $('#viewSearch').classList.toggle('hidden', v !== 'search');
  $('#viewJournal').classList.toggle('hidden', v !== 'journal');
  $$('#sideTabs [data-side]').forEach((b) => { // pendant une recherche aucun n'est choisi : les deux y ramènent
    b.setAttribute('aria-selected', String(b.dataset.side === v));
    b.tabIndex = b.dataset.side === (v === 'journal' ? 'journal' : 'files') ? 0 : -1;
  });
  if (v === 'journal') renderJournal();
  if (v === 'search') { renderSearchScope(); if (focus) setTimeout(() => $('#search').focus(), 0); }
}
// une vue de la colonne, demandée d'ailleurs (raccourci, étiquette, dossier trouvé) : l'écran Notes s'ouvre avec elle
function switchView(v) { return goScreen('notes', { view: v, focus: false }); }
$('#sideTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-side]'); if (b) sideView(b.dataset.side); });
$('#sideTabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const b = $$('#sideTabs [data-side]').find((x) => (e.key === 'Home' ? x.dataset.side === 'files' : e.key === 'End' ? x.dataset.side === 'journal' : x !== e.target));
  sideView(b.dataset.side);
  b.focus();
});
// les mails : la recherche, filtrée sur eux. Rien de tapé : les derniers
function listMails() {
  if (sense.on) { sense.on = false; store.set('searchSense', false); }
  filters.mails = true;
  $('#search').value = '';
  sideView('search', { focus: false });
  runSearch();
}

// ---------- les écrans ----------
// ce qui était ouvert en dernier dans cet écran : gardé même si son onglet d'aperçu a été remplacé par l'autre écran
function lastOpen(mail) {
  const last = screenState.last[mail ? 'mails' : 'notes'];
  if (last && (isMail(last) || state.byId.has(last))) return last;
  return lastTab(mail);
}
// le dernier onglet de cet écran encore ouvert
function lastTab(mail) {
  const open = Tabs.labels(tabs).map((l) => l.id);
  const mine = (id) => isMail(id) === mail && open.includes(id);
  return state.recent.find(mine) ?? open.findLast(mine) ?? null;
}
// rien d'ouvert dans Notes ou Mails : une phrase et par où commencer, à côté de la liste
async function showVoid(name) {
  if (state.current) {
    if (!await leaveCurrent()) return false;
    closeDocPreview();
    state.current = null;
    renderTree();
  }
  if (location.hash.replace(/^#\/?/, '')) history.pushState(null, '', '#/');
  tabs.active = null;
  screenState.last[name] = null;
  markScreen(name);
  drawVoid();
  showView('void');
  renderTabs();
  setTitle(name === 'mails' ? 'Mails' : 'Notes');
  return true;
}
// un onglet fermé (dropTab, closeTabs) ne revient pas de lui-même
function forgetOpen(gone) { for (const k of ['notes', 'mails']) if (gone(screenState.last[k])) screenState.last[k] = null; }
function reopen(id, name) {
  if (id == null) return showVoid(name);
  return Tabs.labels(tabs).some((l) => l.id === id) ? activateTab(id) : openNote(id);
}
const hasBox = () => accState.list.some((a) => ['gmail', 'imap', 'outlook', 'outlookpc'].includes(a.type)); // hasMail de lib/items.js
function drawVoid() {
  const mails = screenState.name === 'mails';
  const mine = state.notes.some((n) => isLocalId(n.id) && !n.id.startsWith('_'));
  const [head, text, acts] = mails
    ? hasBox() ? ['Mails', 'Choisis un mail dans la liste, ou cherche un mot, un nom, une adresse.', '']
      : ['Aucune boîte branchée', 'Branche ta boîte Gmail ou Outlook pour lire tes mails ici.', '<button type="button" class="c-b main" data-void="accounts">Brancher une boîte</button>']
    : [mine ? 'Notes' : 'Pas encore de note', mine ? 'Choisis une note dans la liste, ou commence ici.' : 'Écris la première, ou branche un dossier que tu as déjà.',
      '<button type="button" class="c-b main" data-void="new">Nouvelle note</button><button type="button" class="c-b" data-void="daily">Journal du jour</button>'];
  $('#voidView').innerHTML = `${icon(mails ? 'mail' : 'note')}<b>${head}</b><p>${text}</p>${acts ? `<div class="c-row">${acts}</div>` : ''}`;
}
$('#voidView').addEventListener('click', (e) => {
  const v = e.target.closest('[data-void]')?.dataset.void;
  if (v === 'new') openNewModal(); else if (v === 'daily') openDaily(); else if (v === 'accounts') openAccounts();
});

registerScreen('today', { open: () => goHome(), title: () => '#dashDate' });
registerScreen('notes', {
  title: () => ({ files: '#spaceTitle', journal: '#journalTitle' }[screenState.side] || '#searchTitle'),
  open({ view } = {}) {
    const from = screenState.name;
    const side = view || (screenState.side === 'search' ? store.get('view', 'files') : screenState.side);
    markScreen('notes');
    filters.mails = false;
    sideView(side === 'journal' || side === 'search' ? side : 'files');
    if (from === 'notes') return true;
    return reopen(lastOpen(false), 'notes');
  },
});
registerScreen('mails', {
  title: () => '#searchTitle',
  open({ id } = {}) {
    const from = screenState.name;
    markScreen('mails');
    if (from !== 'mails' || !filters.mails) listMails();
    if (id) return openNote(id);
    if (from === 'mails') return true;
    return reopen(lastOpen(true), 'mails');
  },
});
registerScreen('spend', {
  over: true,
  open() {
    $('#dashMoneyModal').classList.remove('hidden');
    $('#dashMoneyModal [data-close]').focus();
    spendingBlock();
    tricountBlock();
  },
});
registerScreen('add', { over: true, open: ({ kind, text } = {}) => openAdd(kind, text) });
registerScreen('assistant', { over: true, open: () => { setPanel(true); return setRightTab('ai'); } });
for (const [name, sel] of [...Object.entries(RAIL), ['spend', '#actSpend'], ['add', '#actAdd']]) $(sel).addEventListener('click', () => goScreen(name));

// ---------- le panneau de droite : l'assistant (rpTab « ai »), ou les liens de la note ----------
// Sous 1600 px l'assistant passe par-dessus la page ; les liens, sous 1100 (les mêmes seuils que frame.css).
const panelFloats = () => innerWidth < (store.get('rpTab', 'links') === 'ai' ? 1600 : 1100);
function markPanel() {
  const ai = store.get('rpTab', 'links') === 'ai';
  $('#layout').classList.toggle('no-panel', !state.panel);
  $('#layout').classList.toggle('ai-wide', state.panel && ai);
  $('#rightPanel').setAttribute('aria-label', ai ? 'Assistant' : 'Dans cette note');
  $('#actAI').classList.toggle('active', state.panel && ai);
  $('#actAI').setAttribute('aria-expanded', String(state.panel && ai));
  $('#btnPanel').classList.toggle('active', state.panel && !ai);
  $('#btnPanel').setAttribute('aria-expanded', String(state.panel && !ai));
}
// fermé : le focus revient au bouton qui l'ouvre, s'il était dedans
function closePanel() {
  const inside = $('#rightPanel').contains(document.activeElement);
  const ai = store.get('rpTab', 'links') === 'ai';
  setPanel(false);
  if (inside) $(ai || $('#layout').dataset.main !== 'note' ? '#actAI' : '#btnPanel').focus();
}
function togglePanel(tab) {
  if (state.panel && store.get('rpTab', 'links') === tab) return closePanel();
  if (tab === 'links' && $('#layout').dataset.main !== 'note') return; // les liens sont ceux d'une note ouverte
  setPanel(true);
  setRightTab(tab);
}
$('#actAI').addEventListener('click', () => togglePanel('ai'));
$('#btnPanel').addEventListener('click', () => togglePanel('links'));
$$('[data-panel-close]').forEach((b) => b.addEventListener('click', closePanel));
$('#rightPanel').addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !panelFloats() || !$('#aiModelMenu').classList.contains('hidden')) return;
  e.stopPropagation(); // ne ferme pas aussi la carte, dessous
  closePanel();
});

// ---------- un menu sous un bouton du cadre (À valider, Réglages) ----------
const menuState = { of: null, run: [], pressed: false };
// items : [{ icon, label, sub, count, alert, run }]
function openFrameMenu(anchor, label, items) {
  const m = $('#frameMenu');
  const again = menuState.of === anchor && m.matches(':popover-open'); // redessiné ouvert : le focus reste à sa ligne
  const at = again ? $$('[role="menuitem"]', m).indexOf(document.activeElement) : -1;
  menuState.of = anchor;
  menuState.run = items.map((i) => i.run);
  m.setAttribute('aria-label', label);
  m.innerHTML = items.map((i, n) => `<button type="button" role="menuitem" tabindex="-1" data-n="${n}">${icon(i.icon)}<span><b>${esc(i.label)}</b>${i.sub ? `<small${i.alert ? ' class="alert"' : ''}>${esc(i.sub)}</small>` : ''}</span>${i.count ? `<b class="c-num">${i.count}</b>` : ''}</button>`).join('');
  if (!m.matches(':popover-open')) m.showPopover();
  const a = anchor.getBoundingClientRect();
  const low = a.top > innerHeight / 2; // un bouton du bas : le menu monte
  m.style.left = Math.max(8, Math.min(low ? a.right + 8 : a.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, low ? innerHeight - m.offsetHeight - 12 : a.bottom + 6) + 'px';
  anchor.setAttribute('aria-expanded', 'true');
  $$('[role="menuitem"]', m)[Math.max(0, Math.min(at, items.length - 1))]?.focus();
}
// un clic sur le bouton d'un menu ouvert le ferme : le navigateur l'a déjà refermé quand le clic arrive
function menuButton(sel, open) {
  $(sel).addEventListener('pointerdown', () => { menuState.pressed = menuState.of === $(sel) && $('#frameMenu').matches(':popover-open'); });
  $(sel).addEventListener('click', () => { const was = menuState.pressed; menuState.pressed = false; if (was) $('#frameMenu').hidePopover(); else open(); });
}
$('#frameMenu').addEventListener('beforetoggle', (e) => {
  if (e.newState === 'closed') menuState.of?.setAttribute('aria-expanded', 'false');
});
$('#frameMenu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-n]');
  if (!b) return;
  $('#frameMenu').hidePopover(); // rend le focus au bouton, puis ce qui s'ouvre le prend
  menuState.run[Number(b.dataset.n)]();
});
$('#frameMenu').addEventListener('keydown', (e) => {
  const all = $$('#frameMenu [role="menuitem"]');
  const i = all.indexOf(document.activeElement);
  const j = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
  if (j !== undefined) { e.preventDefault(); all[j].focus(); } else if (e.key === 'Tab') $('#frameMenu').hidePopover();
});

// ---------- À valider : ce qui attend un oui (GET /api/pending), et où il se donne ----------
const pendState = { data: null, seq: 0, timer: null };
function pendingChanged(wait = 1200) { clearTimeout(pendState.timer); pendState.timer = setTimeout(readPending, wait); }
async function readPending() {
  const seq = ++pendState.seq;
  let d;
  try { d = await api('/api/pending?cards=1'); } catch { return; } // l'ancien compte reste
  if (seq !== pendState.seq) return;
  pendState.data = d;
  const b = $('#btnPending');
  b.classList.toggle('hidden', !d.total);
  $('#pendingN').textContent = d.total;
  b.setAttribute('aria-label', `À valider : ${d.total}`);
  if ($('#frameMenu').matches(':popover-open') && menuState.of === b) { if (d.total) pendingMenu(); else $('#frameMenu').hidePopover(); }
}
const PEND_KIND = { mail: ['mail', 'Mail préparé'], mail_tidy: ['archive', 'Rangement de ta boîte'], event: ['cal', 'Rendez-vous à ajouter'], event_update: ['cal', 'Rendez-vous à modifier'], event_delete: ['cal', 'Rendez-vous à supprimer'], note: ['note', 'Note à enregistrer'] };
function pendingMenu() {
  const d = pendState.data;
  if (!d) return;
  const n = (k, one, many) => `${k} ${k > 1 ? many : one}`;
  const cards = d.actions || [];
  const agenda = d.agenda - cards.filter((a) => a.type.startsWith('event')).length;
  const found = d.task + Math.max(0, agenda);
  const money = (d.spending || 0) + (d.tricount || 0);
  openFrameMenu($('#btnPending'), 'À valider', [
    money && { icon: 'coin', label: n(money, 'dépense', 'dépenses'), sub: 'Trouvées dans tes mails et Tricount', run: () => goScreen('spend') },
    ...cards.map((a) => ({ icon: PEND_KIND[a.type][0], label: a.subject || a.title || a.current?.title || PEND_KIND[a.type][1], sub: `${PEND_KIND[a.type][1]} par l'assistant`, run: () => showCard(a) })),
    found && { icon: 'cal', label: n(found, 'chose trouvée dans tes mails', 'choses trouvées dans tes mails'), sub: 'Rendez-vous et tâches', run: () => showInPanel('#aiMailSugg') },
    d.profile && { icon: 'user', label: n(d.profile, 'chose à retenir sur toi', 'choses à retenir sur toi'), sub: 'Pour ton profil', run: () => showInPanel('#aiProfileSugg') },
  ].filter(Boolean));
}
menuButton('#btnPending', () => { pendingMenu(); pendingChanged(0); });
async function showInPanel(sel) {
  await goScreen('assistant');
  closeChats();
  const box = $(sel);
  box.scrollIntoView({ block: 'nearest' });
  box.querySelector('button')?.focus();
}
// une carte de l'assistant : sa conversation. Si elle n'est plus gardée, la carte seule, dans une conversation du même nom
async function showCard(a) {
  await goScreen('assistant');
  const kept = await api('/api/ai/chat?id=' + encodeURIComponent(a.chatId)).then((c) => Boolean(c?.turns?.length), () => false);
  if (kept) await openChat(a.chatId);
  else if (a.chatId !== aiState.chatId) {
    if (aiState.busy) aiState.ctrl?.abort();
    $('#aiLog').innerHTML = '';
    aiState.mode = 'chat';
    aiState.chatId = a.chatId;
  }
  try { const r = await api('/api/actions?chat=' + encodeURIComponent(a.chatId)); if (aiState.chatId === a.chatId) { aiActions = r.actions || []; renderActions(); } } catch (e) { toastError(e); }
  closeChats();
  const card = $(`#aiActions [data-aid="${CSS.escape(a.id)}"]`);
  card?.scrollIntoView({ block: 'nearest' });
  card?.querySelector('button, input, textarea')?.focus();
}

// ---------- Réglages : le menu des fenêtres d'aujourd'hui, et son point rouge ----------
const alertState = { accounts: 0, health: 0, timer: null };
function markSettings() {
  const on = alertState.accounts + alertState.health > 0;
  $('#actPrefs').classList.toggle('alert', on);
  if (on) $('#actPrefs').setAttribute('aria-label', 'Réglages : quelque chose est à réparer'); else $('#actPrefs').removeAttribute('aria-label');
}
async function readHealth() { // le carnet de santé, toutes les 10 min comme le serveur
  clearTimeout(alertState.timer);
  alertState.timer = setTimeout(readHealth, 600e3);
  try { alertState.health = ((await api('/api/health')).items || []).filter((i) => i.level === 'bad').length; } catch { return; }
  markSettings();
}
function settingsMenu() {
  const acc = alertState.accounts;
  openFrameMenu($('#actPrefs'), 'Réglages', [
    { icon: 'sun', label: 'Ce PC', sub: 'Apparence, rappels, mises à jour', run: () => openPrefs() },
    { icon: 'mail', label: 'Mails et agendas', sub: acc ? `${acc} ${acc > 1 ? 'comptes ont' : 'compte a'} besoin de toi` : 'École, Mes Dépenses, Tricount aussi', alert: acc > 0, run: () => openAccounts() },
    { icon: 'folder', label: 'Dossiers de notes', sub: 'Changer, brancher, débrancher', run: () => openVaultManager() },
    cfState.list.length && { icon: 'warn', label: 'Notes modifiées sur deux PC', sub: `${cfState.list.length} à choisir`, alert: true, run: () => $('#conflictBar').click() },
    { icon: 'star', label: 'Assistant', sub: 'Compte Claude, web, ce qu\'il apprend', run: async () => { await goScreen('assistant'); showAISetup(true); } },
    { icon: 'heart', label: 'Santé de Cortex', sub: alertState.health ? `${alertState.health} à réparer` : 'Ce qui marche, ce qui est à réparer', alert: alertState.health > 0, run: () => openHealth() },
    { icon: 'trash', label: 'Corbeille', run: () => openTrash() },
    { icon: 'lock', label: 'Accès à distance', run: () => openRemote() },
    state.selfUpdate && { icon: 'update', label: 'Mise à jour', run: () => openSelfUpdate() },
    { icon: 'help', label: 'Aide et raccourcis', sub: 'F1', run: () => toggleHelp(true) },
  ].filter(Boolean));
}
menuButton('#actPrefs', settingsMenu);

// ---------- ＋ : la case unique (public/add-box.js) par-dessus l'écran en cours ----------
const addState = { box: null, back: null, readAt: 0 };
const addIds = new Map(); // l'id d'une phrase jusqu'à son ajout : renvoyée après une réponse perdue, elle ne s'écrit pas deux fois
function addId(key) {
  const was = addIds.get(key);
  if (was && Date.now() - was.at < 12 * 3600e3) return was.id;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  addIds.set(key, { id, at: Date.now() });
  return id;
}
async function openAdd(kind = null, text = null) {
  if (!addState.box) {
    addState.box = CortexAdd.mount($('#addBox'), {
      id: 'addInput', always: true, photo: true, submit: addSubmit,
      label: 'Ajouter une tâche, un rendez-vous, une dépense ou une note',
      placeholder: 'Écris comme tu parles : « coiffeur vendredi 15h30 »', hint: 'Entrée ajoute, Échap ferme',
      connect: () => { closeAdd(); openAccounts(); },
      openBig: async (name) => { closeAdd(); await openNewModal(); $('#newName').value = String(name || '').split('\n')[0].slice(0, 100); },
    });
  }
  const box = addState.box;
  if ($('#addModal').classList.contains('hidden')) addState.back = document.activeElement;
  $('#addModal').classList.remove('hidden');
  if (!box.busy()) { if (text != null || kind) box.set(text ?? box.text(), kind); else if (!box.failed()) box.refresh(); }
  box.focus();
  if (Date.now() - addState.readAt < 60e3) return;
  addState.readAt = Date.now();
  const ctx = await CortexAddParse.context(api).catch(() => null);
  if (!ctx || ctx.canEvent === null) addState.readAt = 0; // pas de réponse : redemandé la prochaine fois
  if (ctx) box.context(ctx);
}
function closeAdd() {
  $('#addModal').classList.add('hidden'); // ce qui est tapé reste
  const b = addState.back;
  (b?.isConnected && b !== document.body && b.getClientRects().length ? b : $('#actAdd')).focus();
}
// l'envoi seul, partagé avec la case d'Aujourd'hui (public/dashboard.js)
async function addSend(kind, value) {
  const { photo, marks, ...v } = value;
  const key = kind + ' ' + v.raw;
  const id = addId(key);
  const { path, body } = CortexAddParse.request(kind, v, id);
  const r = await api(path, { method: 'POST', body }).catch((e) => { if (e.data?.maybe) e.maybe = e.data.maybe; throw e; });
  addIds.delete(key);
  return { r, id, v, photo };
}
async function addSubmit(kind, value) {
  const { r, id, v, photo } = await addSend(kind, value);
  if (!$('#addModal').classList.contains('hidden')) closeAdd();
  if (kind === 'spend' && photo) await addPhoto(id, photo, v.title); else toast(...addTold(kind, v, r));
  if (kind === 'event') setTimeout(() => window.Dashboard?.changed(), 2500); // l'agenda est relu après l'écriture
  if (kind === 'spend') spendingBlock();
}
// « Rendez-vous ajouté · Coiffeur · vendredi 25 décembre, 15:30 », et de quoi l'annuler
function addTold(kind, v, r) {
  const A = CortexAdded;
  const line = (x) => [x.head, x.title, ...x.lines].filter(Boolean).join(' · ');
  const undo = (path, body) => ({ label: 'Annuler', run: async () => { try { await api(path, { method: 'POST', body }); toast('Ajout annulé'); setTimeout(() => window.Dashboard?.changed(), 1500); } catch (e) { toastError(e); } } });
  if (kind === 'event') {
    const start = new Date(`${v.date}T${v.time}:00`);
    const end = v.end ? new Date(`${v.date}T${v.end}:00`) : new Date(start.getTime() + 36e5);
    return [line(A.event({ title: r.title || v.title, start, end, calendar: v.calendar?.label || v.calendar?.calendar || 'agenda' })), 8000, r.undo ? undo('/api/calendar/event', { op: 'undo', undo: r.undo }) : null];
  }
  if (kind === 'spend') return [r.already ? `« ${v.title} » était déjà dans Mes Dépenses : rien n'est parti deux fois.` : `Dépense ajoutée à Mes Dépenses · ${v.title}`, 6000];
  if (kind === 'note' || (kind === 'link' && !v.keep)) return ['Noté dans le journal du jour', 4000];
  if (kind === 'link') return [`Page gardée · ${r.title}`, 6000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) }];
  const t = r.task;
  return [line(A.task(t)), 8000, undo('/api/tasks/remove', { note: t.note, line: t.line, raw: t.raw })];
}
// la photo du reçu part après la dépense : refusée, la dépense est ajoutée quand même
async function addPhoto(id, file, title) {
  try {
    const data = await new Promise((resolve, reject) => { const f = new FileReader(); f.onload = () => resolve(f.result); f.onerror = () => reject(f.error); f.readAsDataURL(file); });
    await api('/api/spending/photo', { method: 'POST', body: { id, data } });
    toast(`Dépense ajoutée à Mes Dépenses, avec sa photo · ${title}`, 6000);
  } catch (e) { toast(`Dépense ajoutée, mais sa photo n'est pas jointe : ${CortexErrors.explain(e, { where: 'page' }).message}`, 12000, { label: 'Réessayer', run: () => addPhoto(id, file, title) }); }
}
$('#addModal').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); if (!e.defaultPrevented) closeAdd(); return; } // la puce ouverte se ferme d'abord
  if (e.key !== 'Tab') return;
  const all = $$('#addModal :is(button, input, select, textarea)').filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length);
  const edge = e.shiftKey ? all[0] : all[all.length - 1];
  if (document.activeElement === edge) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
});
