/* Cortex page — le cadre : la barre à cinq, le bouton ＋, « À valider » et le point de Réglages (docs/refonte/DESIGN.md,
   « Cadre »). Un écran se déclare par registerScreen('mails', { open(args) {}, close() {} }) et s'ouvre par
   goScreen('mails', args), qui allume la barre et met le focus sur son titre. `over: true` : une fenêtre ou un panneau
   par-dessus l'écran en cours, qui reste allumé.
   Ce qui est au milieu (showView de side-view.js) dit l'écran allumé : une note ouverte depuis Aujourd'hui allume Notes,
   un mail allume Mails.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const screens = {};
const screenState = { name: 'today', side: 'files', last: { notes: null, mails: null } }; // last : ce qui y était ouvert
const RAIL = { today: '#actHome', mails: '#actMails', notes: '#actNotes', spend: '#actSpend', pending: '#btnPending', prefs: '#actPrefs' };
const FULL = ['spend', 'pending', 'prefs']; // sur toute la largeur, sans note ouverte : leur liste et leur pile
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
  const left = screenState.name === 'spend' && name !== 'spend';
  screenState.name = name;
  $('#layout').dataset.screen = name; // frame.css : la colonne de gauche, les onglets
  for (const [k, sel] of Object.entries(RAIL)) {
    $(sel).classList.toggle('active', k === name);
    if (k === name) $(sel).setAttribute('aria-current', 'page'); else $(sel).removeAttribute('aria-current');
  }
  drawPendingCount(); // « À valider » reste là tant que son écran est ouvert
  if (left) moneyChanged(); // « Argent » aussi : rien de relié, il s'en va avec son écran (public/app/spending.js)
}
const isMail = (id) => typeof id === 'string' && id.startsWith('Mail/'); // lib/items.js
// appelé par showView : l'écran suit ce qui est au milieu
function syncScreen(v) {
  if (v === 'void') return; // showVoid a déjà dit lequel
  if (FULL.includes(v)) return markScreen(v);
  const name = v === 'empty' ? 'today' : v === 'note' && isMail(state.current?.id) ? 'mails' : 'notes';
  markScreen(name);
  if (v === 'note' && state.current) screenState.last[name] = state.current.id;
  if (name === 'mails') { if (screenState.side !== 'mails') sideView('mails'); } else if (name === 'notes' && screenState.side === 'mails') sideView(store.get('view', 'files'));
}

// ---------- la colonne de gauche : dossiers, journal, ou les mails (public/app/mails.js) ----------
function sideView(v) {
  screenState.side = v;
  if (v === 'files' || v === 'journal') store.set('view', v);
  $('#viewFiles').classList.toggle('hidden', v !== 'files');
  $('#viewJournal').classList.toggle('hidden', v !== 'journal');
  $('#viewMails').classList.toggle('hidden', v !== 'mails');
  $$('#sideTabs [data-side]').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.side === v));
    b.tabIndex = b.dataset.side === (v === 'journal' ? 'journal' : 'files') ? 0 : -1;
  });
  if (v === 'journal') renderJournal();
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
// ce qui est au milieu s'en va, enregistré ; les onglets restent
async function leaveStage() {
  if (state.current) {
    if (!await leaveCurrent()) return false;
    closeDocPreview();
    state.current = null;
    renderTree();
  }
  if (location.hash.replace(/^#\/?/, '')) history.pushState(null, '', '#/');
  tabs.active = null;
  return true;
}
// Dépenses, À valider : un écran entier
async function showFull(name, title) {
  if (screenState.name !== name && !await leaveStage()) return false;
  showView(name);
  renderTabs();
  setTitle(title);
  return true;
}
// une liste à gauche d'une pile : ↑ ↓ Début Fin, un seul arrêt de tabulation ; `at` : la clé de la carte à l'écran
function listStops(box, at) {
  const rows = $$('[data-k]', box);
  const focused = rows.find((r) => r === document.activeElement);
  let stop = focused;
  for (const r of rows) {
    const on = r.dataset.k === at;
    if (on) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current');
    r.classList.toggle('cur', on);
    r.tabIndex = -1;
    if (on && !stop) stop = r;
  }
  if (stop || rows[0]) (stop || rows[0]).tabIndex = 0;
}
// du titre d'un écran, ↓ entre dans sa liste
for (const [title, list] of [['#mailsTitle', '#mlList'], ['#spendTitle', '#spList'], ['#pendTitle', '#pvList']]) {
  $(title)?.addEventListener('keydown', (e) => { const row = e.key === 'ArrowDown' && $(list + ' [tabindex="0"]'); if (row) { e.preventDefault(); row.focus(); } });
}
function listKeys(box) {
  box.addEventListener('keydown', (e) => {
    const row = e.target.closest('[data-k]');
    if (!row || e.ctrlKey || e.metaKey || e.altKey || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const rows = $$('[data-k]', box);
    const i = rows.indexOf(row);
    const to = rows[{ ArrowDown: Math.min(i + 1, rows.length - 1), ArrowUp: Math.max(i - 1, 0), Home: 0, End: rows.length - 1 }[e.key]];
    row.tabIndex = -1; to.tabIndex = 0; to.focus();
  });
}
// redessinée : le focus reste sur sa ligne
function paintList(box, html, at) {
  if (box.drawnHtml === html) { listStops(box, at); return; } // rien de neuf : un clic en cours n'est pas perdu
  box.drawnHtml = html;
  const k = box.contains(document.activeElement) ? document.activeElement.dataset.k ?? '' : null;
  box.innerHTML = html;
  if (k !== null) ($$('[data-k]', box).find((r) => r.dataset.k === k) || $$('[data-k]', box).find((r) => r.dataset.k === at) || $('button', box))?.focus({ preventScroll: true });
  listStops(box, at);
}
// rien d'ouvert dans Notes ou Mails : une phrase et par où commencer, à côté de la liste
async function showVoid(name) {
  if (!await leaveStage()) return false;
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
  if (mails && !ml.boxes.length) { $('#voidView').innerHTML = ''; return; } // aucune boîte, ou pas encore lue : la colonne de gauche le dit, une fois
  const mine = state.notes.some((n) => isLocalId(n.id) && !n.id.startsWith('_'));
  const [head, text, acts] = mails
    ? ['Mails', 'Un mail choisi dans la liste s\'ouvre ici.', '']
    : [mine ? 'Notes' : 'Pas encore de note', mine ? 'Choisis une note dans la liste, ou commence ici.' : 'Écris la première, ou branche un dossier que tu as déjà.',
      '<button type="button" class="c-b main" data-void="new">Nouvelle note</button><button type="button" class="c-b" data-void="daily">Journal du jour</button>'];
  $('#voidView').innerHTML = `${icon(mails ? 'mail' : 'note')}<b>${head}</b><p>${text}</p>${acts ? `<div class="c-row">${acts}</div>` : ''}`;
}
$('#voidView').addEventListener('click', (e) => {
  const v = e.target.closest('[data-void]')?.dataset.void;
  if (v === 'new') openNewModal(); else if (v === 'daily') openDaily();
});

registerScreen('today', { open: () => goHome(), title: () => '#dashDate' });
registerScreen('notes', {
  title: () => (screenState.side === 'journal' ? '#journalTitle' : '#spaceTitle'),
  open({ view } = {}) {
    const from = screenState.name;
    const side = view || (screenState.side === 'mails' ? store.get('view', 'files') : screenState.side);
    markScreen('notes');
    sideView(side === 'journal' ? side : 'files');
    if (from === 'notes') return true;
    return reopen(lastOpen(false), 'notes');
  },
});
registerScreen('prefs', { open: (args) => showPrefs(args), title: () => '#prefsH-' + prefsState.rub }); // public/app/prefs.js
registerScreen('add', { over: true, open: ({ kind, text } = {}) => openAdd(kind, text) });
registerScreen('assistant', { over: true, open: () => { setPanel(true); return setRightTab('ai'); } });
for (const [name, sel] of [...Object.entries(RAIL), ['add', '#actAdd']]) $(sel).addEventListener('click', () => goScreen(name));

// ---------- le panneau de droite : l'assistant (rpTab « ai »), ou les liens de la note ----------
// Sous 1600 px l'assistant passe par-dessus la page ; les liens, sous 1100 (les mêmes seuils que frame.css).
const panelFloats = () => innerWidth < (store.get('rpTab', 'links') === 'ai' ? 1600 : 1100);
function markPanel() {
  const ai = store.get('rpTab', 'links') === 'ai';
  $('#layout').classList.toggle('no-panel', !state.panel);
  $('#layout').classList.toggle('ai-wide', state.panel && ai);
  $('#rightPanel').setAttribute('aria-label', ai ? 'Assistant' : 'Plan et liens');
  $('#actAI').classList.toggle('active', state.panel && ai);
  $('#actAI').setAttribute('aria-expanded', String(state.panel && ai));
  $('#btnPanel').classList.toggle('on', state.panel && !ai);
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

// ---------- une fenêtre fermée rend le clavier à ce qui l'avait, sinon à ce que dit son `back`, ou au titre de l'écran ----------
const winState = { back: null };
document.addEventListener('focusin', (e) => { if (!e.target.closest('.modal, #toast')) winState.back = e.target; });
const winWatch = new MutationObserver((list) => {
  for (const { target: m, oldValue } of list) {
    if (!m.classList.contains('hidden') || String(oldValue).split(' ').includes('hidden')) continue;
    const at = document.activeElement;
    if (at !== document.body && !m.contains(at)) continue; // ce qui s'ouvre ensuite l'a déjà pris
    const b = winState.back;
    (b?.isConnected && b.getClientRects().length ? b : m.back?.() || $(screens[screenState.name]?.title?.() || '#actHome'))?.focus({ preventScroll: true });
  }
});
$$('.modal').forEach((m) => winWatch.observe(m, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));

// ---------- un menu sous un bouton du cadre (Réglages, les boîtes) ----------
const menuState = { of: null, run: [], pressed: false };
// items : [{ icon, label, sub, count, alert, danger, run }] ; at : { x, y }, le menu d'un clic droit (showCtx d'explorer.js)
function openFrameMenu(anchor, label, items, at = null) {
  const m = $('#frameMenu');
  const again = menuState.of === anchor && m.matches(':popover-open'); // redessiné ouvert : le focus reste à sa ligne
  const line = again ? $$('[role="menuitem"]', m).indexOf(document.activeElement) : -1;
  menuState.of = at ? null : anchor;
  menuState.run = items.map((i) => i.run);
  m.setAttribute('aria-label', label);
  m.innerHTML = items.map((i, n) => `<button type="button" role="menuitem" tabindex="-1" data-n="${n}"${i.danger ? ' class="danger"' : ''}>${i.icon ? icon(i.icon) : ''}<span><b>${esc(i.label)}</b>${i.sub ? `<small${i.alert ? ' class="alert"' : ''}>${esc(i.sub)}</small>` : ''}</span>${i.count ? `<b class="c-num">${i.count}</b>` : ''}</button>`).join('');
  if (!m.matches(':popover-open')) m.showPopover();
  m.classList.toggle('ctx', Boolean(at));
  const a = at ? { top: at.y, bottom: at.y - 6, right: at.x + m.offsetWidth } : anchor.getBoundingClientRect();
  const low = !at && a.top > innerHeight / 2; // un bouton du bas : le menu monte
  m.style.left = Math.max(8, Math.min(low ? a.right + 8 : a.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, low ? innerHeight - m.offsetHeight - 12 : Math.min(a.bottom + 6, innerHeight - m.offsetHeight - 8)) + 'px';
  menuState.of?.setAttribute('aria-expanded', 'true');
  $$('[role="menuitem"]', m)[Math.max(0, Math.min(line, items.length - 1))]?.focus();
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

// ---------- À valider : combien attendent un oui (GET /api/pending) ; l'écran est dans public/app/pending.js ----------
const pendState = { data: null, seq: 0, timer: null, here: null, bad: false }; // here : les questions que l'écran Argent montre en ce moment ; bad : il voit une panne
function pendingChanged(wait = 1200) { clearTimeout(pendState.timer); pendState.timer = setTimeout(readPending, wait); }
async function readPending() {
  const seq = ++pendState.seq;
  let d;
  try { d = await api('/api/pending?cards=1'); } catch { return; } // l'ancien compte reste
  if (seq !== pendState.seq) return;
  pendState.data = d;
  drawPendingCount();
  drawPending();
}
function drawPendingCount() {
  let n = pendState.data?.total || 0;
  const why = pendState.data?.down?.text; // l'argent ne se lit pas : la pastille reste, avec le dernier nombre connu ou sans nombre
  if (screenState.name === 'spend' && pendState.here !== null) n += pendState.here - (waitMoney() - waitHeld()); // la pastille suit chaque réponse, sans attendre le serveur
  $('#btnPending').classList.toggle('hidden', !n && !why && screenState.name !== 'pending');
  $('#btnPending').title = why || 'Ce qui attend ton oui';
  $('#pendingN').textContent = n || '';
  $('#btnPending').setAttribute('aria-label', `À valider${n || !why ? ` : ${n}` : ''}${why ? `. ${why}` : ''}`);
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
  try { await readCards(); } catch (e) { toastError(e); }
  closeChats();
  aiCards.pile?.go('a:' + a.id);
  const card = $('#aiActions .c-card');
  card?.scrollIntoView({ block: 'nearest' });
  card?.focus();
}

// ---------- Réglages : le point rouge de l'engrenage ----------
const alertState = { accounts: 0, health: 0, timer: null };
function markSettings() {
  const on = alertState.accounts + alertState.health > 0;
  $('#actPrefs').classList.toggle('alert', on);
  if (on) $('#actPrefs').setAttribute('aria-label', 'Réglages : quelque chose est à réparer'); else $('#actPrefs').removeAttribute('aria-label');
  if (screenState.name === 'prefs') drawRubrics(); // la même pastille sur la rubrique
}
async function readHealth() { // le carnet de santé, toutes les 10 min comme le serveur
  clearTimeout(alertState.timer);
  alertState.timer = setTimeout(readHealth, 600e3);
  await cortexNeeds.load(); // public/app/health.js
}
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
async function openAdd(kind = null, text = null, day = null) { // day : celui touché dans le calendrier (public/dashboard.js)
  if (!kind && text == null) { const el = homeBox(); if (el) { el.focus(); return; } }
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
  if (!box.busy()) box.on(day);
  if (!box.busy()) box.usual(screenState.name === 'spend' ? 'spend' : null); // ouvert depuis Argent : une dépense
  if (!box.busy()) { if (text != null || kind) box.set(text ?? box.text(), kind); else if (!box.failed()) box.refresh(); }
  box.focus();
  if (Date.now() - addState.readAt < 60e3) return;
  addState.readAt = Date.now();
  const asked = CortexAddParse.context(api).catch(() => null);
  box.context(asked);
  const ctx = await asked;
  if (!ctx || ctx.canEvent === null) addState.readAt = 0; // pas de réponse : redemandé la prochaine fois
}
// ＋ sur Aujourd'hui : la même case est déjà là, le curseur y va (pas une seconde par-dessus), sauf si l'assistant la couvre
function homeBox() {
  if (screenState.name !== 'today') return null;
  const el = $('#dashInput');
  el.scrollIntoView({ block: 'nearest' });
  const r = el.getBoundingClientRect();
  return [r.left + 4, r.right - 4].every((x) => $('#dashAdd').contains(document.elementFromPoint(x, r.top + r.height / 2))) ? el : null;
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
// « Rendez-vous ajouté : Coiffeur, vendredi 25 décembre, 15:30 », et de quoi l'annuler
function addTold(kind, v, r) {
  const A = CortexAdded;
  const line = (x) => `${x.head} : ${[x.title, ...x.lines.map((l) => l[0].toLowerCase() + l.slice(1))].filter(Boolean).join(', ')}`;
  const undo = (path, body) => ({ label: 'Annuler', run: async () => { try { await api(path, { method: 'POST', body }); toast('Ajout annulé'); setTimeout(() => window.Dashboard?.changed(), 1500); } catch (e) { toastError(e); } } });
  if (kind === 'event') {
    const start = new Date(`${v.date}T${v.time}:00`);
    const end = v.end ? new Date(`${v.date}T${v.end}:00`) : new Date(start.getTime() + 36e5);
    return [line(A.event({ title: r.title || v.title, start, end, calendar: v.calendar?.label || v.calendar?.calendar || 'agenda' })), 8000, r.undo ? undo('/api/calendar/event', { op: 'undo', undo: r.undo }) : null];
  }
  if (kind === 'spend') return [r.already ? `« ${v.title} » était déjà dans Mes Dépenses : rien n'est parti deux fois.` : `Dépense ajoutée à Mes Dépenses : ${v.title}`, 6000];
  if (kind === 'note' || (kind === 'link' && !v.keep)) return ['Noté dans le journal du jour', 4000];
  if (kind === 'link') return [`Page gardée : ${r.title}`, 6000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) }];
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
