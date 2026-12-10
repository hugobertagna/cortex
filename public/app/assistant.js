/* Cortex page — the assistant: context chips, new conversation, the question, the answer and its sources.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- a passage selected in the open note (the editor or the preview): sent with the next question ----------
const SEL_MAX = 8000; // as the server keeps (lib/third-party.js)
const SEL_ASKS = ['Explique-moi ce passage simplement', 'Résume ce passage', 'Fais des fiches de révision de ce passage', 'Interroge-moi sur ce passage'];
// the selection, while the note it was taken in is still the open one
const aiSelection = () => (aiState.selection && state.current && aiState.selection.note === state.current.id ? aiState.selection : null);
const selWords = (t) => t.split(/\s+/).filter(Boolean).length;
function aiSelectionChanged() {
  renderAiCtx();
  const box = $('#aiLog .ai-empty .ai-sugg');
  if (box) box.innerHTML = aiSuggHtml(aiSuggestions());
}
// read where the user has just selected: the textarea keeps its own range, the preview uses the page's selection
function aiTakeSelection(e) {
  const ed = $('#editor');
  let text = '';
  if (e.currentTarget === ed) text = ed.value.slice(ed.selectionStart, ed.selectionEnd);
  else {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && $('#preview').contains(sel.anchorNode) && $('#preview').contains(sel.focusNode)) text = sel.toString();
  }
  text = text.trim();
  const before = aiState.selection?.text || '';
  aiState.selection = state.current && text.length > 1 ? { note: state.current.id, text: text.slice(0, SEL_MAX), cut: text.length > SEL_MAX } : null;
  if ((aiState.selection?.text || '') !== before) aiSelectionChanged();
  // the button next to the pointer: the way in when the assistant is not on screen
  const btn = $('#selAsk');
  const show = Boolean(aiState.selection) && e.type === 'mouseup';
  btn.classList.toggle('hidden', !show);
  if (show) {
    btn.style.left = Math.max(8, Math.min(e.clientX + 8, window.innerWidth - 220)) + 'px';
    btn.style.top = Math.max(8, Math.min(e.clientY + 14, window.innerHeight - 44)) + 'px';
  }
}
for (const el of [$('#editor'), $('#preview')]) for (const ev of ['mouseup', 'keyup']) el.addEventListener(ev, aiTakeSelection);
$('#selAsk').addEventListener('mousedown', (e) => e.preventDefault()); // the selection of the preview stays
$('#selAsk').addEventListener('click', () => {
  $('#selAsk').classList.add('hidden');
  setPanel(true);
  setRightTab('ai');
  closeChats();
  aiSelectionChanged();
  $('#aiInput').focus();
});
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#selAsk')) $('#selAsk').classList.add('hidden'); });
document.addEventListener('scroll', () => $('#selAsk').classList.add('hidden'), true);

const aiSuggestions = () => (aiSelection() ? SEL_ASKS.slice() : window.CortexSchool.suggestions(aiState.day, { note: Boolean(state.current), today: window.CortexTasks.ymd(new Date()) }));
const aiSuggHtml = (list) => list.map((s) => `<button data-q="${esc(s)}">${esc(s)}</button>`).join('');
// the figures of the day, read at most every five minutes; the suggestions on screen follow when they arrive
async function aiDayFresh() {
  if (aiState.dayAt && Date.now() - aiState.dayAt < 300e3) return;
  aiState.dayAt = Date.now();
  try { aiState.day = await api(`/api/dashboard?from=${window.CortexTasks.ymd(new Date())}&days=7`); } catch { return; }
  const box = $('#aiLog .ai-sugg');
  if (box && !state.current) box.innerHTML = aiSuggHtml(aiSuggestions());
}
function renderAiEmpty() {
  // from the day of the user (a test soon, late tasks), never a title: CortexSchool.suggestions
  const sugg = aiSuggestions();
  if (!state.current) aiDayFresh();
  const intro = profileState.filled
    ? `<div class="ai-profile-intro"><div class="row"><button class="btn-ghost small" data-interview="1" title="L'assistant te pose des questions sur ce qui manque à ton profil et note tes réponses">Compléter mon profil</button><button class="btn-ghost small" data-q="${esc(PROFILE_PROMPTS.brain)}" title="${DEDUCE_TIP}">Déduire de mon cerveau</button><button class="btn-ghost small" data-pcheck="1" title="Claude relit ton profil et ses fiches : doublons, contradictions, lignes dépassées. Il propose chaque correction, tu acceptes ou non.">Vérifier mon profil</button></div></div>`
    : `<div class="ai-profile-intro"><b>Apprends-lui qui tu es</b>Ta note « Moi » dit à l'assistant ce que tu sais faire, ce que tu as, tes projets et tes objectifs : il s'en sert pour te répondre. Il propose des ajouts, tu décides.
      <div class="row"><button class="btn-ghost small" data-interview="1">Compléter mon profil</button><button class="btn-ghost small" data-q="${esc(PROFILE_PROMPTS.brain)}" title="${DEDUCE_TIP}">Déduire de mon cerveau</button></div></div>`;
  $('#aiLog').innerHTML = `<div class="ai-empty"><b>Demande à ton cerveau</b>Claude cherche dans tes notes, les lit et répond en citant ses sources.
    <div class="ai-sugg">${aiSuggHtml(sugg)}</div>${intro}</div>`;
}
function renderAiCtx() {
  const chips = [];
  const sel = aiSelection();
  if (sel) chips.push(`<span title="${esc(sel.cut ? 'Seul le début du passage est envoyé (8 000 caractères)' : 'Le passage sélectionné dans la note part avec ta question')}">Sélection <b>${selWords(sel.text)} mot${selWords(sel.text) > 1 ? 's' : ''}${sel.cut ? ' (début)' : ''}</b><button data-drop="selection" title="Ne pas l'envoyer">✕</button></span>`);
  if (state.current && aiState.useNote) chips.push(`<span title="${esc(state.current.id)}">Note <b>${esc(state.current.id.split('/').pop())}</b><button data-drop="note" title="Ne pas l'utiliser">✕</button></span>`);
  if (state.scope && aiState.useScope) chips.push(`<span title="${esc(state.scope)}">Dossier <b>${esc(scopeTitle(state.scope))}</b><button data-drop="scope" title="Chercher partout">✕</button></span>`);
  if (profileState.filled && aiState.useProfile) chips.push('<span title="Ta note « Moi » est envoyée à Claude avec tes questions">Profil <b>Moi</b><button data-drop="profile" title="Ne pas l\'utiliser dans cette conversation">✕</button></span>');
  $('#aiCtx').innerHTML = chips.join('');
}
$('#aiCtx').addEventListener('click', (e) => {
  const b = e.target.closest('[data-drop]');
  if (!b) return;
  if (b.dataset.drop === 'selection') { aiState.selection = null; return aiSelectionChanged(); }
  if (b.dataset.drop === 'note') aiState.useNote = false; else if (b.dataset.drop === 'profile') aiState.useProfile = false; else aiState.useScope = false;
  renderAiCtx();
});
$('#aiNew').addEventListener('click', () => {
  if (aiState.busy) aiState.ctrl?.abort();
  api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
  aiState.chatId = newChatId();
  aiActions = []; renderActions();
  aiState.mode = 'chat';
  aiState.useNote = true;
  aiState.useScope = true;
  aiState.useProfile = true;
  store.set(lastChatKey(), null); // the one left stays in « Conversations »
  closeChats();
  renderAiEmpty();
  renderAiCtx();
  $('#aiInput').focus();
});

const aiInput = $('#aiInput');
aiInput.addEventListener('input', () => { aiInput.style.height = 'auto'; aiInput.style.height = Math.min(aiInput.scrollHeight, 160) + 'px'; });
aiInput.addEventListener('focus', renderAiCtx);
aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); aiSubmit(); }
});
$('#aiSend').addEventListener('click', () => (aiState.busy ? aiState.ctrl?.abort() : aiSubmit()));
$('#aiLog').addEventListener('keydown', (e) => { // a source is opened with Enter too
  if (e.key === 'Enter' && e.target.matches('.ai-sources [role="link"]')) { e.preventDefault(); e.target.click(); }
});
$('#aiLog').addEventListener('click', (e) => {
  if (e.target.closest('[data-interview]')) {
    if (aiState.busy) return;
    // on a new id, never on a kept conversation's: the interview is not kept, and its rights stay with it
    api('/api/ai/reset', { method: 'POST', body: { chatId: aiState.chatId } }).catch(() => {});
    aiState.chatId = newChatId(); aiActions = []; renderActions();
    aiState.mode = 'interview'; aiInput.value = PROFILE_PROMPTS.interview; aiSubmit(); return;
  }
  const chk = e.target.closest('[data-pcheck]');
  if (chk) { checkMyProfile(chk); return; }
  const q = e.target.closest('[data-q]');
  if (q) { aiInput.value = q.dataset.q; aiSubmit(); return; }
  const page = e.target.closest('.ai-sources [data-url]');
  if (page) { window.open(page.dataset.url, '_blank', 'noopener'); return; } // the app opens it in the browser
  const link = e.target.closest('.wikilink, [data-note]');
  if (link) {
    e.preventDefault();
    const target = link.dataset.note || link.dataset.target;
    const id = state.byId.has(target) ? target : resolve(target);
    if (id) openNote(id); else if (/^(Mail|Agenda|Drive)\//.test(target)) openNote(target); else toast('Note introuvable : ' + target);
  }
  const tag = e.target.closest('.tag');
  if (tag) searchFor('#' + tag.dataset.tag);
});

// an answer that failed: what happened, in French, and the way out (« Réessayer » asks the same question again)
function aiShowError(bot, message, { update = false, again = null } = {}) {
  const box = document.createElement('div');
  box.className = 'ai-error';
  box.textContent = message;
  if (update) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ai-update', textContent: 'Mettre à jour Claude Code' });
    b.addEventListener('click', async () => {
      try { const r = await api('/api/ai/update', { method: 'POST' }); await termRun(r.cmd); toast('Mise à jour lancée dans le terminal : repose ta question quand elle est finie', 4000); } catch (e) { toastError(e); }
    });
    box.append(' ', b);
  }
  if (again) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ai-retry', textContent: 'Réessayer' });
    b.addEventListener('click', () => {
      if (aiState.busy) { toast('Attends la fin de la réponse en cours, ou arrête-la.'); return; }
      // the failed question and its answer go: the same question is asked again in their place
      const mine = bot.previousElementSibling;
      if (mine?.classList.contains('user')) mine.remove();
      bot.remove();
      aiAsk(again, { retry: true }); // the server replaces the failed answer it kept, as here
    });
    box.append(' ', b);
  }
  bot.append(box);
}

function aiSubmit() {
  const text = aiInput.value.trim();
  if (!text || aiState.busy) return;
  aiInput.value = '';
  aiInput.style.height = 'auto';
  aiState.waiting = null;
  aiAsk(text);
}
// a question asked from elsewhere in the page (« Interroge-moi » of a test, on the home page): the assistant opens
// and answers, without touching what the user is typing in its box; not set up yet, or busy, the question waits in
// the box (aiState.waiting) when it is empty or holds an older question put there the same way
async function askAssistant(text) {
  setPanel(true);
  setRightTab('ai');
  closeChats(); // the list of conversations steps aside: the question, its answer and the box must show
  const s = aiState.configured === null ? await aiStatus() : aiState.status || {};
  if (aiState.busy && text === aiState.asked) return; // the second click of a double click: already being answered
  if (aiState.mode === 'interview') { // never inside the profile interview, even while it answers (stopped then)
    $('#aiNew').click();
    for (let i = 0; aiState.busy && i < 250; i++) await new Promise((r) => setTimeout(r, 20));
  }
  const draft = aiInput.value.trim();
  const mine = Boolean(draft) && draft !== text && draft !== aiState.waiting; // typed by the user: never touched
  const clear = () => { aiInput.value = ''; aiInput.dispatchEvent(new Event('input')); };
  if (s.engine && !aiState.busy) {
    if (draft && !mine) clear(); // the question that waited goes now: out of the box, Entrée would send it again
    aiState.waiting = null;
    aiState.asked = text;
    aiAsk(text);
    return;
  }
  if (mine) {
    toast(!s.engine ? "Connecte d'abord l'assistant, puis redemande : ta question en cours est restée dans sa case."
      : "L'assistant répond encore et ta question en cours est dans sa case : redemande quand il aura fini.", 4500);
    return;
  }
  aiInput.value = text;
  aiState.waiting = text;
  aiInput.dispatchEvent(new Event('input'));
  if (!s.engine) toast("Connecte d'abord l'assistant : ta demande t'attendra dans sa case.", 4000);
  else toast("L'assistant répond encore : ta demande t'attend dans sa case.", 3500);
}
window.askAssistant = askAssistant;

// what the assistant read, under its answer: a click opens it (a note or an item here, a page in the browser)
const SOURCE_KIND = {
  note: ['note', 'Note'], mail: ['mail', 'Mail'], event: ['calendar', 'Agenda'], drive: ['folder', 'Google Drive'],
  attachment: ['clip', 'Pièce jointe'], web: ['globe', 'Page web'],
};
function sourceChip(s) {
  const [ic, what] = SOURCE_KIND[s.kind] || SOURCE_KIND.note;
  const tip = s.url ? `${what} · ${s.url}` : s.kind === 'attachment' ? `${what} du mail « ${s.of || ''} »` : s.kind === 'note' ? prettyPath(s.id) : `${what} · ${s.label}`;
  const open = s.url ? `data-url="${esc(s.url)}"` : `data-note="${esc(s.id)}"`;
  return `<span ${open} class="src-${esc(s.kind)}" title="${esc(tip)}" role="link" tabindex="0">${icon(ic)}<span>${esc(s.label)}</span></span>`;
}

// an answer of the assistant, written in Markdown: nothing loads from the internet by itself (public/safe-html.js),
// note names shown rather than full paths (the path stays in the tooltip)
function fillAnswer(body, answer) {
  body.innerHTML = neutralizeRemote(renderMarkdown(answer, { tex: true }));
  body.querySelectorAll('.wikilink').forEach((a) => {
    if (a.textContent.includes('/') && a.textContent === a.dataset.target) {
      a.title = prettyPath(a.textContent);
      a.textContent = a.textContent.split('/').pop();
    }
  });
}

async function aiAsk(text, { retry = false } = {}) {
  const chatId = aiState.chatId;
  const log = $('#aiLog');
  if (log.querySelector('.ai-empty')) log.innerHTML = '';
  log.insertAdjacentHTML('beforeend', `<div class="ai-msg user">${esc(text)}</div>`);
  const bot = document.createElement('div');
  bot.className = 'ai-msg bot';
  bot.innerHTML = '<div class="ai-steps"></div><div class="ai-body markdown"><div class="ai-thinking"><span></span><span></span><span></span></div></div><div class="ai-sources"></div>';
  log.appendChild(bot);
  const steps = bot.querySelector('.ai-steps');
  const body = bot.querySelector('.ai-body');
  const stick = () => { if (log.scrollHeight - log.scrollTop - log.clientHeight < 120) log.scrollTop = log.scrollHeight; };
  log.scrollTop = log.scrollHeight;

  let answer = '';
  let needBreak = false; // text written after a tool call starts a new paragraph
  let wrote = false; // a task added or a card prepared by this answer: no « Réessayer » (it would be done twice)
  let renderTimer = null;
  const renderAnswer = () => {
    renderTimer = null;
    fillAnswer(body, answer);
    stick();
  };
  const picked = aiState.mode === 'chat' ? aiSelection() : null; // never in the profile interview
  const context = {
    note: (aiState.useNote || picked) && state.current ? state.current.id : null, // a passage is always sent with its note
    scope: aiState.useScope && state.scope ? state.scope : null,
    ...(picked ? { selection: picked.text } : {}),
  };
  let failed = false; // the passage stays for « Réessayer », and leaves once it has been answered

  aiState.busy = true;
  aiState.ctrl = new AbortController();
  // known before its answer: the window reloaded meanwhile finds it again (the server keeps the turn, even cut)
  if (aiState.mode === 'chat') rememberChat();
  $('#aiSend').classList.add('stop');
  $('#aiSend').title = 'Arrêter';
  // the open Word, Excel or PowerPoint file goes with the message: Claude may edit it. Word is saved, then read-only
  // until the answer ends; all three show the banner and the new state at the end
  let docClaude = false;
  try {
    docClaude = !!(context.note && await docClaudeStart(context.note));
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: aiState.chatId, text, context, model: aiCurrentModel()?.id, effort: aiCurrentEffort()?.id, useProfile: aiState.useProfile, mode: aiState.mode, retry }),
      signal: aiState.ctrl.signal,
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (!chunk.startsWith('data: ')) continue;
        const ev = JSON.parse(chunk.slice(6));
        if (ev.type === 'text') {
          if (!ev.delta) continue;
          if (needBreak && answer.trim()) answer = answer.replace(/\s*$/, '\n\n');
          needBreak = false;
          answer += ev.delta;
          if (!renderTimer) renderTimer = setTimeout(renderAnswer, 60);
        } else if (ev.type === 'tool') {
          needBreak = true;
          if (ev.write) wrote = true;
          steps.insertAdjacentHTML('beforeend', `<div class="ai-step" ${ev.id ? `data-note="${esc(ev.id)}"` : ''}><i></i>${esc(ev.label)}</div>`);
          stick();
        } else if (ev.type === 'tool_error') {
          steps.insertAdjacentHTML('beforeend', `<div class="ai-step err"><i></i>${esc(ev.label)} — ${esc(ev.message)}</div>`); // said in French by Cortex
        } else if (ev.type === 'sources') {
          bot.querySelector('.ai-sources').innerHTML = (ev.items || ev.ids.map((id) => ({ kind: 'note', id, label: id.split('/').pop() }))).map(sourceChip).join('');
        } else if (ev.type === 'error') {
          failed = true;
          if (['no-key', 'bad-key', 'login', 'no-cli'].includes(ev.code)) aiStatus().then(() => showAISetup(true));
          aiShowError(bot, ev.message, { update: ev.code === 'update', again: ev.retry ? text : null }); // already said in French by Cortex
          if (docClaude) docClaudeEnd();
        } else if (ev.type === 'done') {
          if (docClaude) docClaudeEnd();
        }
      }
    }
  } catch (e) {
    // cut off: asked again only if nothing was written yet (a task added twice otherwise)
    failed = true;
    if (e.name !== 'AbortError') aiShowError(bot, CortexErrors.explain(e, { where: 'page' }).message + (wrote ? ' ' + CortexErrors.WROTE : ''), { again: wrote ? null : text });
  } finally {
    if (picked && !failed && aiState.selection === picked) { aiState.selection = null; aiSelectionChanged(); }
    clearTimeout(renderTimer);
    if (answer) renderAnswer(); else body.querySelector('.ai-thinking')?.remove();
    aiState.busy = false;
    aiState.asked = null; // the double-click guard of askAssistant holds only while that question is answered
    aiState.ctrl = null;
    if (aiState.mode === 'chat' && aiState.chatId === chatId) rememberChat(); // kept by the server (lib/chats.js): back after a restart
    if (docClaude) docClaudeEnd(); // stopped, or the stream ended without 'done'
    $('#aiSend').classList.remove('stop');
    $('#aiSend').title = 'Envoyer (Entrée)';
    stick();
  }
}
