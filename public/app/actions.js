/* Cortex page — the profile « Moi » (its prompts, its check) and the cards of the conversation on screen: what the
   assistant prepared there, one at a time (public/pending-view.js, the same cards as « À valider »). What Cortex found in
   the mails and what it proposes to remember wait in « À valider » only (public/app/pending.js).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- "Moi": the user's profile note; the assistant proposes facts, the user decides ----------
const PROFILE_PROMPTS = {
  interview: "Complète mon profil : regarde ce que tu sais déjà de moi et pose-moi une question à la fois sur ce qui manque.",
  // everything Cortex knows, not only the notes: the mailboxes, calendars and Drive connected since the profile was written
  brain: "Complète mon profil avec tout ce que tu peux lire de moi, source par source : 1) mes notes et mes dossiers branchés (vue d'ensemble, recherches, lectures ciblées) ; 2) mes mails, boîte par boîte (list_mails, puis search_notes avec type:mail sur les sujets qui reviennent : inscriptions, abonnements, école, clubs, achats) ; 3) mon agenda (list_events sur les trois derniers mois et les trois prochains : ce qui revient chaque semaine, clubs, cours, engagements) ; 4) mon Google Drive s'il est connecté (search_drive sur mes études, mes projets, mes activités, puis read_drive_file avec query sur les documents utiles). Le profil joint te dit ce qui est déjà noté : ne propose rien en double. Propose avec propose_profile_update les faits durables que tu trouves (études et compétences, matériel et outils, projets en cours, objectifs, activités et clubs, logement, habitudes, préférences), chacun avec sa source dans reason ; quand une source récente contredit une ligne du profil, propose la correction avec replaces. Au plus 15 propositions, les plus sûres d'abord, rien sur d'autres personnes. Termine par un court résumé : ce que tu as proposé, d'où ça vient, et ce que tu n'as pas pu lire.",
};
async function loadProfile() {
  const p = await api('/api/profile').catch(() => null);
  if (!p) return;
  Object.assign(profileState, { exists: p.exists, filled: p.filled, suggestions: p.suggestions || [], sorts: p.sorts || [], sorting: Boolean(p.sorting) });
  drawPending();
  renderProfileBox();
}
// « Vérifier mon profil »: Claude rereads Moi and its sheets, each correction comes as a card of « À valider »
async function checkMyProfile(btn) {
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Vérification…';
  try {
    const r = await api('/api/profile/check', { method: 'POST' });
    await loadProfile();
    if (r.proposed) toast(`${r.proposed} correction${r.proposed > 1 ? 's' : ''} proposée${r.proposed > 1 ? 's' : ''} : accepte ou ignore chacune`, 8000, { label: 'Voir', run: () => goScreen('pending') });
    else toast(!r.checked ? 'Ton profil est encore vide' : 'Rien à corriger : ton profil est propre', 4000);
  } catch (err) { toastError(err); }
  btn.disabled = false;
  btn.textContent = label;
}
async function openProfile() {
  try { if (!profileState.exists) { await api('/api/profile/create', { method: 'POST' }); await loadNotes(); profileState.exists = true; } } catch (e) { toastError(e); return; }
  openNote('Moi');
}

// ---------- the cards of this conversation (a mail, mails to tidy, an agenda event, a note, a booking): the user decides ----------
let aiActions = [];
const aiCards = { chat: null, pile: null, all: false, seen: new Set(), told: 0 }; // all: « Tout modifier » under way; told: how many times Cortex has said them live
const eventSent = new Set(); // cards already posted to /api/actions/event (released if it fails)
async function eventOnce(id, accountId, calendarId, anyway) {
  if (eventSent.has(id)) throw new Error('Cette carte est déjà en cours.');
  eventSent.add(id);
  try { return await api('/api/actions/event', { method: 'POST', body: { id, accountId, calendarId, anyway } }); } catch (e) { eventSent.delete(id); throw e; }
}
// le compte à rebours d'un envoi direct (data-left = l'heure du départ)
setInterval(() => { for (const el of document.querySelectorAll('[data-left]')) el.textContent = String(Math.max(0, Math.ceil((Number(el.dataset.left) - Date.now()) / 1000))); }, 500);
// what the user has had under his eyes when he answers « ok » (lib/assent-run.js): the pile shows one card at a time;
// one he is changing waits for its button
const aiCardsSeen = () => aiActions.filter((a) => aiCards.seen.has(a.rev)).map((a) => ({ id: a.id, rev: a.rev, edited: aiCards.pile?.edited() === 'a:' + a.id }));
function aiPile(box) {
  return CortexPending.pile(box, {
    onShow: (it) => { if (it?.a?.rev) aiCards.seen.add(it.a.rev); },
    post: (path, body) => (path === '/api/actions/event' ? eventOnce(body.id, body.accountId, body.calendarId, body.anyway) : api(path, { method: 'POST', body })), get: (path) => api(path),
    say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
    reload: () => pendingChanged(600), resume: (text) => askAssistant(text), changed: noteSaved,
  });
}
// une note enregistrée depuis sa carte, ici ou dans « À valider »
function noteSaved(what, r) {
  if (what !== 'note') return;
  loadNotes();
  toast(`Note « ${r.id.split('/').pop()} » enregistrée`, 7000, { label: 'Ouvrir', run: () => openNote(r.id, { pin: true }) });
}
// several changes of the agenda (the times of a season's matches…): all listed, then one click may validate them all
const readyUpdates = () => aiActions.filter((a) => a.type === 'event_update' && !a.blocked);
function drawAll() {
  const ready = readyUpdates();
  const box = $('#aiAll');
  box.classList.toggle('hidden', ready.length < 2 && !aiCards.all);
  box.innerHTML = ready.length < 2 && !aiCards.all ? '' : `<div class="ai-all-list" tabindex="0" role="group" aria-label="Ce qui change">${ready.map((a) => `<div><b>${esc(a.current.title)}</b>${CortexPending.changes(a)}</div>`).join('')}</div>
    <div class="c-row"><span class="c-grow">${ready.length > 1 ? `${ready.length} rendez-vous à modifier` : ''}</span><button type="button" class="c-b" data-act-all${aiCards.all ? ' disabled' : ''}>${aiCards.all ? 'Modification…' : `Tout modifier (${ready.length})`}</button></div>`;
}
// what the assistant did at once, and its question: under its answer (public/direct.js)
const aiDirect = CortexDirect.mount($('#aiDirect'), {
  post: (path, body) => api(path, { method: 'POST', body }), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
  open: (id) => openNote(id, { pin: true }),
  answer: () => (aiState.busy ? null : [...$$('#aiLog .ai-msg.bot .ai-body')].at(-1)?.textContent ?? null),
  reader: () => { const p = '/api/actions?chat=' + encodeURIComponent(aiState.chatId); return () => api(p); },
  // touched while the answer still ends: said right after it
  async send(text) { const chat = aiState.chatId; while (aiState.busy) await new Promise((r) => setTimeout(r, 60)); if (aiState.chatId === chat) aiAsk(text, { said: true }); },
});
// a mail about to leave by itself counts once its card is under his eyes (public/send-seen.js)
const aiSeen = CortexSendSeen.watch({
  cards: () => aiActions.filter((a) => a.autoAt).map((a) => ({ a, stop: $(`#aiActions [data-mail="${CSS.escape(a.id)}"]`) })),
  post: (path, body) => api(path, { method: 'POST', body }), changed: () => renderActions(),
});
function renderActions() {
  aiSeen.look();
  const box = $('#aiActions');
  // another conversation: its cards leave the page, and a mail counting down with them does not leave
  if (aiCards.chat !== aiState.chatId) { box.replaceChildren(); aiCards.pile = null; aiCards.chat = aiState.chatId; }
  const list = CortexPending.items({ actions: aiActions, chat: true });
  drawAll();
  if (!aiCards.pile && !list.length) return;
  if (!aiCards.pile) { box.innerHTML = '<div class="sorts-pile"></div>'; aiCards.pile = aiPile(box.firstElementChild); }
  aiCards.pile.set(list);
  if (list[0]?.a.autoAt) aiCards.pile.go(list[0].key); // it leaves by itself: always on screen, with « Annuler l'envoi »
}
// the cards of the conversation on screen, read from Cortex. Said live meanwhile, they are newer than this answer, which
// may have been written before a card: it would take away the card and its « Annuler l'envoi »
async function readCards() {
  const chat = aiState.chatId; const { told } = aiCards;
  const r = await api('/api/actions?chat=' + encodeURIComponent(chat));
  if (aiState.chatId !== chat || aiCards.told !== told) return;
  aiActions = r.actions || []; renderActions(); aiDirect.set(r);
}
function onActionsEvent(msg) {
  if (msg.chatId !== aiState.chatId) return;
  aiCards.told++;
  const was = aiActions;
  aiDirect.set(msg);
  aiActions = msg.actions || [];
  if (msg.sent) toast(msg.sent, 4000); // it left by itself, maybe with the panel closed
  const more = aiActions.some((a) => !was.some((x) => x.id === a.id));
  if (msg.sent) [...document.querySelectorAll('#aiLog .ai-msg.bot .ai-body')].pop()?.append(Object.assign(document.createElement('p'), { textContent: msg.sent })); // the line kept with the conversation
  renderActions();
  if (more || msg.sent || msg.ask || msg.done?.length) aiStick(more);
}
// « Se connecter à … » (public/desk-link.js): the server's screen in this same window (the application opens no other), and
// back here by « C'est fait ». What is typed is saved first
$('#aiActions').addEventListener('click', async (e) => {
  const link = e.target.closest('a[data-desk]');
  if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  rememberChat();
  if (await leaveCurrent()) location.assign(link.href);
});
async function deskBack(aid, chat) {
  try {
    if (chat && aiState.chatId !== chat) await openChat(chat);
    setPanel(true); setRightTab('ai');
    if (chat && aiState.chatId !== chat) throw new Error('Je n\'ai pas retrouvé notre conversation.');
    const r = await api('/api/actions/web', { method: 'POST', body: { id: aid } });
    if (r.resume) askAssistant(r.resume);
  } catch (err) { toastError(err); }
}
$('#aiAll').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-act-all]') || aiCards.all) return;
  aiCards.all = true;
  drawAll();
  let done = 0;
  const failed = [];
  try {
    for (const a of readyUpdates()) {
      if (eventSent.has(a.id)) continue; // already sent by its own button
      try { await eventOnce(a.id); done++; } catch (err) { failed.push(`« ${a.current.title} » : ${err.message}`); }
    }
  } finally { aiCards.all = false; }
  toast(failed.length ? `${done} modifié${done > 1 ? 's' : ''}, ${failed.length} en échec. ${failed[0]}` : `${done} événement${done > 1 ? 's' : ''} modifié${done > 1 ? 's' : ''}`, failed.length ? 9000 : 3500);
  renderActions(); // what failed is still there, with the button to try again
});
