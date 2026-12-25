// Cortex sur téléphone (public/m.html) : la base des scripts de public/m/, chargée la première. L'état, les demandes
// au serveur (post, getJson), les couches du bouton Retour, les écrans (registerScreen, goScreen), les panneaux (openPanel)
// et le clavier.
// Même serveur, même assistant et mêmes cartes d'action que la version complète. Règle de chargement : comme
// public/app/core.js, ce qui s'exécute au chargement n'utilise que ce qu'un script chargé avant déclare ; le reste va
// dans boot.js, le dernier (vérifié par test/test_load_order.js).
'use strict';
const { parseEvents, speakable } = window.CortexVoice;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };

const state = { chatId: newId(), busy: false, ctrl: null, speak: store.get('cortexSpeak') === '1', actions: [], view: 'day', drafts: {} };
const log = $('#log');
const q = $('#q');

// ---------- le geste ou le bouton Retour du téléphone : il ferme ce qui est ouvert au lieu de quitter Cortex ----------
// chaque « couche » (un écran au-dessus d'Aujourd'hui, les conversations, la révision, ＋, ⋯, une photo, le mode vocal)
// ajoute une entrée à l'historique ; Retour la ferme. Fermée par un bouton de la page, son entrée part aussi.
// chaque ouverture a son numéro (tok) : une vieille entrée du même nom, laissée derrière, n'est jamais prise pour elle
const layers = new Map(); // nom -> { close, tok }, dans l'ordre d'ouverture
let quietPop = 0; // les retours en arrière faits par la page elle-même, à ne pas traiter
// une entrée ajoutée pendant qu'un de ces retours est en route (fermer le menu, puis ouvrir ce qu'il propose) : le retour,
// asynchrone, l'enlèverait aussitôt ; elle est ajoutée une fois le retour fait
const afterPop = [];
// chaque entrée dit l'écran où elle a été faite (view) : la page rechargée y revient
function pushEntry(make) {
  const push = () => { const e = make(); if (e) history.pushState({ ...e, view: state.view, depth: (history.state?.depth || 0) + 1 }, ''); };
  if (quietPop) afterPop.push(push); else push();
}
const newTok = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function openLayer(name, close) {
  const known = layers.get(name);
  if (known) { known.close = close; return; }
  // already on top (the page reloaded on it): its entry is kept, not doubled
  if (history.state?.layer === name && history.state.tok) { layers.set(name, { close, tok: history.state.tok }); return; }
  const tok = newTok();
  layers.set(name, { close, tok });
  pushEntry(() => layers.get(name)?.tok === tok && { layer: name, tok });
}
function dropLayer(name) {
  const l = layers.get(name);
  if (!l) return;
  layers.delete(name);
  if (history.state?.tok === l.tok) { quietPop++; history.back(); }
}

// a longer text stays longer: long enough to be read
function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), Math.min(Math.max(ms, 1200 + String(text).length * 45), 12000));
}
const said = (e) => window.CortexErrors.explain(e, { where: 'phone' }); // « Failed to fetch » -> what to do, in French
const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
const stick = (force) => { if (force || atBottom()) log.scrollTop = log.scrollHeight; };
const render = (md) => neutralizeRemote(DOMPurify.sanitize(marked.parse(String(md || ''))));

// 401 : la session est finie, la page de connexion s'ouvre et ce qui était tapé revient après (signIn, kept.js)
const post = (url, body, opts = {}) => fetch(url, { ...opts, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (r.status === 401 && url !== '/api/auth/login') signIn(); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, data: j }); return j; });
const getJson = async (url, opts) => {
  const r = await fetch(url, opts);
  if (r.status === 401) { signIn(); throw Object.assign(new Error('login'), { name: 'AbortError' }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
};
const submit = (text) => (state.view === 'notes' ? (isLink(text) ? keepPage(text) : capture(text)) : send(text, { said: text.trim() !== state.asked }));

// ---------- les écrans : un par onglet ; chacun s'inscrit depuis son script, goScreen en change ----------
// registerScreen(nom, { el, tab, title, box, search, open(args), again(), close() })
//   el : sa <section> ; tab : l'id de son onglet ; title : son titre, un texte ou () => HTML déjà échappé ;
//   box : la case du bas, [exemple, son nom, le bouton, le micro], si l'écran en a une ; search() : la loupe ;
//   open(args) : à chaque arrivée, args.from : l'écran quitté ; again() : l'onglet touché quand on y est déjà ; close() : enregistre ce qui attend
const TABS = { day: 'today', mails: 'mailsTab', account: 'moneyTab', notes: 'notesBtn', chat: 'chatTab' };
const screens = new Map();
const registerScreen = (name, screen) => { screens.set(name, { tab: TABS[name], ...screen }); };
const onScreen = () => screens.get(state.view);
// au-dessus de l'écran, à sa place : les conversations ou la révision des fiches
const covered = () => !$('#convs').hidden || !$('#review').hidden;
function goScreen(name, args = {}) {
  if (!screens.has(name)) name = 'day';
  for (const [n, l] of [...layers].reverse()) if (n !== 'view') l.close(); // ＋, ⋯, une photo, la révision…
  const was = state.view;
  if (was !== name) {
    stopMic();
    onScreen().close?.();
    if (onScreen().box) state.drafts[was] = q.value; // ce qui est tapé reste dans son écran
    state.view = name;
    q.value = (onScreen().box && state.drafts[name]) || '';
    added.close();
  }
  // Aujourd'hui est à la base : Retour y ramène depuis les autres écrans
  if (name === 'day') dropLayer('view');
  else {
    // on part d'une note ouverte : une entrée neuve au-dessus d'elle ; les siennes sont sautées au retour (popstate)
    if (was !== name && !quietPop && layers.has('view') && history.state?.tok !== layers.get('view').tok) layers.delete('view');
    openLayer('view', () => goScreen('day'));
    const mark = () => { if (history.state?.tok && history.state.tok === layers.get('view')?.tok) history.replaceState({ ...history.state, view: state.view }, ''); };
    if (quietPop) afterPop.push(mark); else mark();
  }
  drawFrame();
  if (onScreen().box) grow();
  $('#title').focus({ preventScroll: true });
  onScreen().open?.({ from: was, ...args });
}
// l'en-tête, la case, les onglets et la section à l'écran, d'après l'état ; rappelé quand l'un d'eux change
function drawFrame() {
  const s = onScreen();
  const over = covered();
  const full = !$('#review').hidden || (s.el === notes && (reading() || nstate.find)); // une note, la recherche, des fiches : tout l'écran
  for (const x of screens.values()) x.el.hidden = x.el !== s.el || over;
  const top = $('#top');
  top.hidden = over || full || (s.el === notes && dirs.length > 0); // un dossier a sa propre barre
  top.className = state.view === 'day' ? 'c-seyes c-on-ink' : '';
  if (typeof s.title === 'function') $('#title').innerHTML = s.title(); else $('#title').textContent = s.title;
  $('#sub').hidden = state.view !== 'day';
  $('#more').hidden = state.view !== 'day';
  $('#find').hidden = !s.search;
  $('#chats').hidden = $('#new').hidden = state.view !== 'chat';
  $('#tabs').hidden = full;
  moneyPlace(); // public/m/account.js
  for (const [n, x] of screens) { const b = $('#' + x.tab); if (n === state.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  drawBox();
}
// la case : en bas dans l'assistant et le journal du jour ouvert, en haut de la liste dans Notes
function drawBox() {
  const { box } = onScreen();
  const journal = reading() && $('#nbody').dataset.id === nstate.today;
  const f = $('#f');
  $('#about').hidden = state.view !== 'chat' || !state.about || covered();
  f.hidden = !box || covered() || (state.view === 'notes' && reading() && !journal);
  if (!box) { keepState(); return; }
  const top = state.view === 'notes' && !reading();
  if (top !== (f.parentElement.id === 'nbox')) { if (top) $('#nbox').append(f, $('#keep')); else $('#dadded').before($('#keep'), f); }
  f.classList.toggle('note', state.view === 'notes');
  const [ph, name, btn, mic] = box;
  q.placeholder = ph;
  q.setAttribute('aria-label', name);
  $('#send').setAttribute('aria-label', btn);
  $('#mic').setAttribute('aria-label', mic);
  $('#talk').hidden = state.view !== 'chat';
  $('#cam').hidden = $('#gal').hidden = state.view !== 'notes'; // une photo va dans le journal, comme une note rapide
  sendState();
}
// le bouton de la case attend ce que fait l'écran affiché : une réponse de l'assistant ne retient pas une note rapide
function sendState() {
  const stop = state.view === 'chat' && state.busy; // pendant la réponse, le même bouton l'arrête
  const send = $('#send');
  send.disabled = state.view === 'notes' && Boolean(state.capturing || state.keeping);
  if (send.classList.contains('stop') !== stop) send.innerHTML = window.CortexIcons.icon(stop ? 'stop' : 'send');
  send.classList.toggle('stop', stop);
  keepState(); // remet le nom du bouton
  if (stop) send.setAttribute('aria-label', 'Arrêter la réponse');
}

// ---------- les panneaux : une feuille en bas (.vset) ou une page (.page), par-dessus tout le reste ----------
// Retour, Échap et le fond d'une feuille ferment celui du dessus ; le focus y reste, puis revient d'où il venait
const panels = [];
function holdFocus() {
  const top = panels[panels.length - 1]?.el;
  for (const el of document.body.children) if (el.id !== 'toast' && el.id !== 'dadded' && el.id !== 'mundo' && el.tagName !== 'SCRIPT') el.inert = Boolean(top) && el !== top;
}
function openPanel(name, el, close, focus = el.querySelector('h2')) {
  if (!el.hidden) return;
  panels.push({ el, close, from: document.activeElement });
  el.hidden = false;
  if (el.classList.contains('vset')) el.querySelector('.sheet').scrollTop = 0; // une feuille rouverte repart du haut
  holdFocus();
  openLayer(name, close);
  if (focus && !focus.matches('button, input, textarea, [tabindex]')) focus.tabIndex = -1;
  focus?.focus({ preventScroll: true });
}
function closePanel(name, el) {
  if (el.hidden) return;
  el.hidden = true;
  const [p] = panels.splice(panels.findIndex((x) => x.el === el), 1);
  holdFocus();
  document.body.classList.remove('kbd'); // les onglets reviennent tout de suite : le focus peut y retourner
  dropLayer(name);
  if (p.from?.isConnected) p.from.focus({ preventScroll: true });
}
// une feuille se ferme aussi du doigt : un toucher sur son fond, la glisser vers le bas, ou sa croix. L'écouteur est sur chaque
// feuille, pas sur le document : l'iPhone n'envoie aucun clic d'un fond que rien n'écoute
const shutTop = (el) => { const p = panels[panels.length - 1]; if (p?.el === el) p.close(); };
for (const el of document.querySelectorAll('.vset')) {
  const sheet = el.querySelector('.sheet');
  el.addEventListener('click', (e) => { if (e.target === el) shutTop(el); });
  if (!sheet.querySelector('button[id$="Close"]')) {
    sheet.querySelector('.grab').insertAdjacentHTML('afterend', '<button type="button" class="icon shut" aria-label="Fermer"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>');
    sheet.querySelector('.shut').addEventListener('click', () => shutTop(el));
  }
  let from = null; // le doigt posé, la feuille tout en haut
  let by = 0;
  const drop = () => { from = null; by = 0; sheet.style.transform = ''; };
  sheet.addEventListener('touchstart', (e) => {
    drop();
    const inner = e.target.closest('input, textarea, select, [contenteditable]');
    if (e.touches.length === 1 && !inner && sheet.scrollTop <= 0) from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!from) return;
    const dy = e.touches[0].clientY - from.y;
    if (!by && (dy < 0 || e.touches.length > 1 || Math.abs(e.touches[0].clientX - from.x) > Math.abs(dy))) { from = null; return; } // il défile, ou glisse de côté
    if (!by && dy < 5) return; // un toucher qui tremble reste un toucher
    e.preventDefault();
    by = Math.max(1, dy);
    sheet.style.transform = `translateY(${by}px)`;
  }, { passive: false });
  sheet.addEventListener('touchend', () => { const far = by > 90; drop(); if (far) shutTop(el); });
  sheet.addEventListener('touchcancel', drop);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) panels[panels.length - 1]?.close(); });
// la feuille suit ce que le clavier laisse voir (Safari ne réduit pas la page)
let fitted = 0;
function fitPanels() {
  const v = window.visualViewport;
  document.documentElement.style.setProperty('--vvh', v.height + 'px');
  document.documentElement.style.setProperty('--vvt', v.offsetTop + 'px');
  // le clavier vient de réduire la page : le champ où l'on écrit reste au-dessus de la barre des cartes (scroll-padding de .pend)
  if (typing(document.activeElement) && document.activeElement.closest('.pend') && fitted !== v.height) document.activeElement.scrollIntoView({ block: 'nearest' });
  fitted = v.height;
}
if (window.visualViewport) { for (const ev of ['resize', 'scroll']) window.visualViewport.addEventListener(ev, fitPanels); }

// ---------- le clavier ouvert : la barre d'onglets se cache, la case reste au-dessus du clavier ----------
const typing = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|email|number|password|tel|url)$/.test(el.type)));
document.addEventListener('focusin', (e) => { if (typing(e.target)) document.body.classList.add('kbd'); });
document.addEventListener('focusout', () => setTimeout(() => { if (!typing(document.activeElement)) document.body.classList.remove('kbd'); }, 120));

