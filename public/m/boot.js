// Cortex sur téléphone : le dernier script. Les boutons de la case et des onglets, puis le démarrage.
'use strict';
// ---------- boutons ----------
// « Arrêter » ; un double toucher sur « Envoyer » n'arrête pas ce qui vient de partir
$('#send').addEventListener('click', (e) => { if (state.view !== 'chat' || !state.busy) return; e.preventDefault(); if (Date.now() - state.since > 600) { state.ctrl?.abort(); stopSpeaking(); } });
$('#f').addEventListener('submit', (e) => { e.preventDefault(); submit(q.value); });
q.addEventListener('input', () => { grow(); keepState(); });
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); submit(q.value); } });
for (const [name, x] of screens) $('#' + x.tab).addEventListener('click', () => { if (name === state.view && !covered()) onScreen().again?.(); else goScreen(name); });
$('#find').addEventListener('click', () => onScreen().search?.());
$('#mic').addEventListener('click', startMic);
$('#new').addEventListener('click', () => {
  if (state.ctrl) state.ctrl.abort();
  stopSpeaking();
  fetch('/api/ai/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ chatId: state.chatId }) }).catch(() => {});
  state.chatId = newId();
  aboutMail(null);
  state.actions = [];
  renderActions();
  store.set('cortexChat', ''); // the one left stays in « Conversations »
  goScreen('chat');
  empty();
});
if (!Rec) $('#mic').title = 'Dictée : utilise le micro du clavier';
setSpeak(state.speak);
vout.check();
empty();
// Aujourd'hui d'abord ; rechargée, la page revient à l'écran où elle était ; une réponse en cours : l'assistant
const was = history.state;
const left = lastChat();
if (screens.has(was?.view)) state.view = was.view;
else if (left?.busy && Date.now() - left.at < 10 * 60e3) state.view = 'chat';
if (was?.note && was.under) layers.set('view', { close: () => goScreen('day'), tok: was.under }); // rechargée sur une note : son écran est déjà dessous
// revenu de la page de connexion : ce qui était tapé (signIn, core.js)
let typed = null;
try { typed = JSON.parse(sessionStorage.getItem('cortexTyped')); sessionStorage.removeItem('cortexTyped'); } catch { /* rien de gardé */ }
if (typed) {
  if (screens.has(typed.view)) state.view = typed.view;
  state.drafts = typed.drafts || {};
  if (onScreen().box) q.value = state.drafts[state.view] || '';
  if (typed.add) adder.set(typed.add);
}
goScreen(state.view);
if (was?.note && onScreen().el === notes) openNoteView(was.note, { push: false, absent: was.absent || false });
sharedLink();
goHash();
listen();
restoreChat();
const startParams = new URLSearchParams(location.search);
// retour du navigateur du serveur (« C'est fait ») : la carte validée, l'assistant reprend dans sa conversation
if (startParams.get('web')) {
  history.replaceState(history.state, '', location.pathname);
  goScreen('chat');
  deskBack(startParams.get('web'), startParams.get('c'));
}
// « Dis Siri, parle à Cortex » : /m.html?vocal=1 ouvre le mode vocal (un toucher le lance si le navigateur l'exige)
if (startParams.get('vocal') === '1') {
  history.replaceState(history.state, '', location.pathname);
  openVoice();
}
// « Dis Siri, Cortex » : le raccourci iPhone ouvre /m.html?dicter=1 → la dictée démarre une fois, dans une
// conversation neuve ; l'adresse perd le paramètre (un rechargement ne la relance pas)
if (new URLSearchParams(location.search).get('dicter') === '1') {
  history.replaceState(history.state, '', location.pathname);
  $('#new')?.click();
  goScreen('chat');
  autoMic = true;
  try { startMic(); } catch { autoMic = false; toast('Touche le micro pour parler.', 4000); }
}
