// Cortex sur téléphone : le dernier script. Les boutons de la case et des onglets, puis le démarrage.
'use strict';
// ---------- boutons ----------
$('#f').addEventListener('submit', (e) => { e.preventDefault(); submit(q.value); });
q.addEventListener('input', () => { grow(); keepState(); if (added.state() === 'bad') added.close(); });
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); submit(q.value); } });
$('#chatTab').addEventListener('click', () => { if (state.view !== 'chat') setView('chat'); else { closeConvs(); closeReview(); stick(true); } });
$('#today').addEventListener('click', () => { if (state.view !== 'day' || convState.open || !review.hidden) setView('day'); else day.scrollTo({ top: 0, behavior: 'smooth' }); });
// « Notes » again while a note is read: back to the list
$('#notesBtn').addEventListener('click', () => { if (state.view !== 'notes' || convState.open || !review.hidden) setView('notes'); else if (reading()) $('#nback').click(); });
$('#mic').addEventListener('click', startMic);
$('#speak').addEventListener('click', () => { closeMenu(); unlockVoice(); setSpeak(!state.speak); toast(state.speak ? 'Les réponses seront lues à voix haute' : 'Lecture à voix haute coupée'); });
$('#new').addEventListener('click', () => {
  if (state.ctrl) state.ctrl.abort();
  stopSpeaking();
  fetch('/api/ai/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ chatId: state.chatId }) }).catch(() => {});
  state.chatId = newId();
  state.actions = [];
  renderActions();
  store.set('cortexChat', ''); // the one left stays in « Conversations »
  if (state.view !== 'chat') setView('chat'); else closeConvs();
  empty();
});
$('#full').addEventListener('click', () => { closeMenu(); try { sessionStorage.setItem('cortexFull', '1'); } catch { /* sans stockage : la page complète renverra ici */ } location.href = '/'; });
if (!Rec) $('#mic').title = 'Dictée : utilise le micro du clavier';
setSpeak(state.speak);
vout.check();
empty();
setView(state.view);
sharedLink();
if (state.view === 'notes' && history.state?.note) openNoteView(history.state.note, { push: false, absent: history.state.absent || false }); // the page reloaded on a note
listen();
restoreChat();
const startParams = new URLSearchParams(location.search);
// retour du navigateur du serveur (« C'est fait ») : la carte validée, l'assistant reprend dans sa conversation
if (startParams.get('web')) {
  history.replaceState(history.state, '', location.pathname);
  if (state.view !== 'chat') setView('chat');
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
  if (state.view !== 'chat') setView('chat');
  autoMic = true;
  try { startMic(); } catch { autoMic = false; toast('Touche le micro pour parler.', 4000); }
}
