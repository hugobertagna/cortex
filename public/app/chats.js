/* Cortex page — the conversations kept (lib/chats.js): the list, one reopened, the last one back.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- the conversations kept (lib/chats.js): the list, one reopened, the last one back after a restart ----------
const CHAT_BACK_MS = 6 * 3600e3; // reopened by itself when the page comes back within this time
// one per folder of notes, like `tabs` and `side`: its conversations are kept with its local data
const lastChatKey = () => 'lastChat:' + (state.vaultPath || '');
function rememberChat() { store.set(lastChatKey(), { id: aiState.chatId, at: Date.now() }); }
const chatWhen = (t) => {
  const d = new Date(t);
  const day = new Date(t).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  const hour = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (day === today) return `aujourd'hui à ${hour}`;
  if (today - day <= 864e5 + 3600e3) return `hier à ${hour}`; // a change of hour in between
  return 'le ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) + ` à ${hour}`;
};
function turnHtml(t) {
  const failed = t.error ? `<div class="c-say bad ai-error">${icon('warn')}<div class="c-grow">${esc(t.error)}</div></div>` : t.stopped ? AI_STOPPED : '';
  return `<div class="ai-msg user">${esc(t.q)}</div><div class="ai-msg bot"${t.wrote ? ' data-wrote="1"' : ''}><div class="ai-steps">${stepsHtml(t.steps || [])}</div><div class="ai-body markdown ans-box" data-answer="1"></div>`
    + `<div class="ai-sources">${(t.sources || []).map(sourceChip).join('')}</div>${failed}</div>`;
}
function renderChatTurns(c) {
  const log = $('#aiLog');
  log.setAttribute('aria-live', 'off'); // an old conversation is shown, not read aloud by a screen reader
  setTimeout(() => log.setAttribute('aria-live', 'polite'), 1000);
  log.innerHTML = `<div class="ai-resumed">Conversation commencée ${esc(chatWhen(c.created || c.updated))}</div>` + c.turns.map(turnHtml).join('');
  const bodies = log.querySelectorAll('[data-answer]');
  c.turns.forEach((t, i) => {
    if (!bodies[i]) return;
    const parts = fillAnswer(bodies[i], t.a || '');
    answerExtras(bodies[i].closest('.ai-msg'), c.id, parts, t.shots, { last: i === c.turns.length - 1 && !t.error });
  });
  aiMore();
  aiStick();
}
async function openChat(id, { quiet = false } = {}) {
  // the one on screen: only back to it, its answer still coming, its cards and what was left out untouched
  if (!quiet && id === aiState.chatId && $('#aiLog .ai-msg')) { closeChats(); return true; }
  let c;
  try { c = await api('/api/ai/chat?id=' + encodeURIComponent(id)); } catch (e) {
    if (quiet) store.set(lastChatKey(), null); else toastError(e);
    return false;
  }
  if (!c?.turns?.length) return false;
  // brought back by itself: never over a question asked meanwhile (« Interroge-moi » opens the assistant too)
  if (quiet && (aiState.busy || $('#aiLog .ai-msg') || aiState.mode !== 'chat')) return false;
  if (aiState.busy) aiState.ctrl?.abort();
  if (aiState.chatId !== id) api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
  aiState.chatId = id;
  aiState.mode = 'chat'; // never the profile interview: it is not kept
  aiState.useNote = true;
  aiState.useScope = true;
  aiState.useProfile = true;
  aiActions = []; renderActions(); aiDirect.clear();
  // the cards it prepared and not yet validated, while this run of Cortex keeps them
  api('/api/actions?chat=' + encodeURIComponent(id)).then((r) => { if (aiState.chatId === id) { aiActions = r.actions || []; renderActions(); aiDirect.set(r); } }).catch(() => {});
  closeChats();
  renderChatTurns(c);
  renderAiCtx();
  rememberChat();
  return true;
}
function closeChats() {
  if (!chatsState.open) return;
  chatsState.open = false;
  $('#aiChats').classList.add('hidden');
  $('#rpAI').classList.remove('listing');
  $('#aiConvs').setAttribute('aria-expanded', 'false');
}
async function renderChats() {
  const q = $('#aiChatsQ').value.trim();
  const list = $('#aiChatsList');
  let r;
  try { r = await api('/api/ai/chats?q=' + encodeURIComponent(q)); } catch (e) { list.innerHTML = `<p class="ai-chats-empty">${esc(CortexErrors.explain(e, { where: 'page' }).message)}</p>`; return; }
  if ($('#aiChatsQ').value.trim() !== q) return; // typed more meanwhile
  const chats = r.chats || [];
  const now = new Date().setHours(0, 0, 0, 0);
  let head = '';
  list.innerHTML = chats.length ? `<div class="c-page">${chats.map((c) => {
    const days = Math.round((now - new Date(c.updated).setHours(0, 0, 0, 0)) / 864e5);
    const sec = days < 1 ? 'Aujourd\'hui' : days < 7 ? 'Ces derniers jours' : 'Plus tôt';
    const at = days < 1 ? new Date(c.updated).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : new Date(c.updated).toLocaleDateString('fr-FR', days < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' });
    const title = sec === head ? '' : `<h3 class="c-sec">${sec}</h3>`;
    head = sec;
    const on = c.id === aiState.chatId;
    return `${title}<div class="ai-chat-item"><button type="button" class="c-ln${on ? ' cur' : ''}" data-open="${esc(c.id)}"${on ? ' aria-current="true"' : ''} title="${esc(chatWhen(c.updated))}"><span class="w">${esc(at)}</span><span class="t"><span class="c-cut">${esc(c.title)}</span><small class="c-cut">${c.turns} ${c.turns > 1 ? 'questions' : 'question'}${c.preview ? `, ${esc(c.preview)}` : ''}</small></span></button>`
      + `<button type="button" class="ai-chat-del" data-del="${esc(c.id)}" title="Supprimer cette conversation" aria-label="Supprimer la conversation « ${esc(c.title)} »">${icon('trash')}</button></div>`;
  }).join('')}</div>`
    : `<p class="ai-chats-empty">${q ? 'Aucune conversation ne contient ces mots.' : 'Pas encore de conversation gardée : tes échanges avec l\'assistant apparaîtront ici.'}</p>`;
}
$('#aiConvs').addEventListener('click', () => {
  if (chatsState.open) { closeChats(); return; }
  showAISetup(false); // its settings give way (the button is only there once it is connected)
  chatsState.open = true;
  chatsState.del = null;
  $('#aiChats').classList.remove('hidden');
  $('#rpAI').classList.add('listing'); // the conversation, its cards and the box step aside (assistant.css)
  $('#aiConvs').setAttribute('aria-expanded', 'true');
  $('#aiChatsQ').value = '';
  renderChats();
  $('#aiChatsQ').focus();
});
$('#aiChatsClose').addEventListener('click', () => { closeChats(); $('#aiConvs').focus(); });
$('#aiChatsQ').addEventListener('input', () => { clearTimeout(chatsState.timer); chatsState.timer = setTimeout(renderChats, 200); });
$('#aiChats').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeChats(); $('#aiConvs').focus(); } });
$('#aiChatsList').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { if (await openChat(open.dataset.open)) $('#aiInput').focus(); return; }
  const del = e.target.closest('[data-del]');
  if (!del) return;
  // a second click confirms: deleted for good, from this PC (never in the folder of notes)
  if (chatsState.del !== del.dataset.del) {
    chatsState.del = del.dataset.del;
    del.classList.add('sure');
    del.innerHTML = 'Supprimer ?';
    setTimeout(() => { if (chatsState.del === del.dataset.del) { chatsState.del = null; del.classList.remove('sure'); del.innerHTML = icon('trash'); } }, 4000);
    return;
  }
  chatsState.del = null;
  try {
    // the one on screen still answering: stopped first (the server drops it too, never kept after the deletion)
    if (del.dataset.del === aiState.chatId && aiState.busy) aiState.ctrl?.abort();
    await api('/api/ai/chat?id=' + encodeURIComponent(del.dataset.del), { method: 'DELETE' });
    if (del.dataset.del === aiState.chatId) { // the one on screen: a new one starts
      aiState.chatId = newChatId(); aiActions = []; renderActions(); aiDirect.clear(); store.set(lastChatKey(), null); renderAiEmpty();
    }
    toast('Conversation supprimée');
    renderChats();
  } catch (err) { toastError(err); }
});
// the page reopened (Cortex restarted, the window reloaded): the last conversation comes back if it is recent
async function restoreLastChat() {
  const last = store.get(lastChatKey(), null);
  if (!last?.id || Date.now() - (last.at || 0) > CHAT_BACK_MS) return;
  if ($('#aiLog .ai-msg')) return; // something asked meanwhile
  await openChat(last.id, { quiet: true });
}
