// Cortex sur téléphone (public/m.html) : la base des scripts de public/m/, chargée la première. L'état, les demandes
// au serveur (post, getJson), les couches du bouton Retour, les vues (setView, BOX), le menu ⋯ et le clavier.
// Même serveur, même assistant et mêmes cartes d'action que la version complète. Règle de chargement : comme
// public/app/core.js, ce qui s'exécute au chargement n'utilise que ce qu'un script chargé avant déclare ; le reste va
// dans boot.js, le dernier (vérifié par test/test_load_order.js).
'use strict';
const { parseEvents, speakable } = window.CortexVoice;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };

const VIEWS = ['chat', 'day', 'notes'];
const state = { chatId: newId(), busy: false, ctrl: null, speak: store.get('cortexSpeak') === '1', actions: [], view: VIEWS.includes(store.get('cortexView')) ? store.get('cortexView') : 'chat' };
const log = $('#log');
const q = $('#q');

// ---------- le geste ou le bouton Retour du téléphone : il ferme ce qui est ouvert au lieu de quitter Cortex ----------
// chaque « couche » (une vue au-dessus de l'assistant, l'historique, la révision, le menu, une photo, le mode vocal)
// ajoute une entrée à l'historique ; Retour la ferme. Fermée par un bouton de la page, son entrée part aussi.
// chaque ouverture a son numéro (tok) : une vieille entrée du même nom, laissée derrière, n'est jamais prise pour elle
const layers = new Map(); // nom -> { close, tok }, dans l'ordre d'ouverture
let quietPop = 0; // les retours en arrière faits par la page elle-même, à ne pas traiter
// une entrée ajoutée pendant qu'un de ces retours est en route (fermer le menu, puis ouvrir ce qu'il propose) : le retour,
// asynchrone, l'enlèverait aussitôt ; elle est ajoutée une fois le retour fait
const afterPop = [];
const newTok = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function openLayer(name, close) {
  const known = layers.get(name);
  if (known) { known.close = close; return; }
  // already on top (the page reloaded on it): its entry is kept, not doubled
  if (history.state?.layer === name && history.state.tok) { layers.set(name, { close, tok: history.state.tok }); return; }
  const tok = newTok();
  layers.set(name, { close, tok });
  const push = () => { if (layers.get(name)?.tok === tok) history.pushState({ layer: name, tok, depth: (history.state?.depth || 0) + 1 }, ''); };
  if (quietPop) afterPop.push(push); else push();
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

const post = (url, body, opts = {}) => fetch(url, { ...opts, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, data: j }); return j; });
const getJson = async (url, opts) => {
  const r = await fetch(url, opts);
  if (r.status === 401) { location.replace('/login.html'); throw Object.assign(new Error('login'), { name: 'AbortError' }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
};
const submit = (text) => (state.view === 'day' ? addTask(text) : state.view === 'notes' ? (isLink(text) ? keepPage(text) : capture(text)) : send(text));
// what the box at the bottom does in each view: [placeholder, its name, the button, the button's name, the mic's name]
const BOX = {
  chat: ['Demande à ton cerveau…', 'Ta question', '↑', 'Envoyer', 'Dicter ta question'],
  day: ['Ajouter une tâche…', 'Nouvelle tâche', '＋', 'Ajouter la tâche', 'Dicter une tâche'],
  notes: ['Note rapide…', 'Note rapide, ajoutée à ton journal du jour', '＋', 'Ajouter au journal du jour', 'Dicter une note rapide'],
};
// the button of the box waits for what the view on screen is doing: an answer of the assistant does not hold a quick note
function sendState() {
  $('#send').disabled = state.view === 'chat' ? state.busy : state.view === 'notes' ? Boolean(state.capturing || state.keeping) : false;
  keepState();
}
// the tabs at the bottom: the one on screen lit (« Conversations » while the list of conversations is open)
function markTabs() {
  const on = convState.open ? 'chats' : { chat: 'chatTab', day: 'today', notes: 'notesBtn' }[state.view];
  for (const id of ['chatTab', 'today', 'notesBtn', 'chats']) {
    $('#' + id).classList.toggle('on', id === on);
    $('#' + id).setAttribute('aria-pressed', String(id === on));
  }
}
function setView(v) {
  closeConvs();
  closeReview();
  state.view = VIEWS.includes(v) ? v : 'chat';
  if (state.view !== 'day') added.close();
  store.set('cortexView', state.view);
  // « Aujourd'hui » and « Notes » sit above the assistant: the phone's back gesture comes back to it
  if (state.view === 'chat') dropLayer('view'); else openLayer('view', () => setView('chat'));
  day.hidden = state.view !== 'day';
  log.hidden = state.view !== 'chat';
  notes.hidden = state.view !== 'notes';
  markTabs();
  const [ph, name, btn, btnName, mic] = BOX[state.view];
  q.placeholder = ph;
  q.setAttribute('aria-label', name);
  $('#send').textContent = btn;
  $('#send').setAttribute('aria-label', btnName);
  $('#mic').setAttribute('aria-label', mic);
  $('#cam').hidden = $('#gal').hidden = state.view !== 'notes'; // a photo goes to the journal, like a quick note
  sendState();
  if (state.view === 'day') { if (!day.innerHTML) day.innerHTML = '<p class="dnote">Chargement…</p>'; loadDay(); }
  if (state.view === 'notes') notesShown();
}
// ---------- le menu ⋯ : lecture à voix haute, version complète ----------
const menu = $('#menu');
function closeMenu() {
  if (menu.hidden) return;
  menu.hidden = true;
  $('#more').setAttribute('aria-expanded', 'false');
  dropLayer('menu');
}
$('#more').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!menu.hidden) { closeMenu(); return; }
  menu.hidden = false;
  $('#more').setAttribute('aria-expanded', 'true');
  openLayer('menu', closeMenu);
  menu.querySelector('button').focus();
});
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ---------- le clavier ouvert : la barre d'onglets se cache, la case reste au-dessus du clavier ----------
const typing = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search)$/.test(el.type)));
document.addEventListener('focusin', (e) => { if (typing(e.target)) document.body.classList.add('kbd'); });
document.addEventListener('focusout', () => setTimeout(() => { if (!typing(document.activeElement)) document.body.classList.remove('kbd'); }, 120));

