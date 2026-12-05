// Cortex sur téléphone : l'assistant seul, à l'écrit ou à la voix (dictée du navigateur, réponse lue à
// voix haute). Même serveur, même assistant et mêmes cartes d'action que la version complète.
'use strict';
const { parseEvents, speakable, pickVoice } = window.CortexVoice;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };

const state = { chatId: newId(), busy: false, ctrl: null, speak: store.get('cortexSpeak') === '1', actions: [] };
const log = $('#log');
const q = $('#q');

function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}
const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
const stick = (force) => { if (force || atBottom()) log.scrollTop = log.scrollHeight; };
const render = (md) => neutralizeRemote(DOMPurify.sanitize(marked.parse(String(md || ''))));

function empty() {
  log.innerHTML = `<div class="empty"><b>Demande à ton cerveau</b>Écris ou appuie sur 🎙 pour parler.
    <div class="chips">
      <button data-q="Qu'est-ce que j'ai de prévu cette semaine ?">Qu'est-ce que j'ai de prévu cette semaine ?</button>
      <button data-q="Suis-je éligible à une aide pour mon logement ?">Suis-je éligible à une aide pour mon logement ?</button>
      <button data-q="Prépare un mail pour décaler mon prochain rendez-vous">Prépare un mail pour décaler mon prochain rendez-vous</button>
    </div></div>`;
}

// ---------- voix : lecture des réponses ----------
function setSpeak(on) {
  state.speak = on;
  store.set('cortexSpeak', on ? '1' : '0');
  $('#speak').classList.toggle('on', on);
  $('#speak').textContent = on ? '🔊' : '🔈';
  $('#speak').setAttribute('aria-pressed', String(on));
  if (!on) stopSpeaking();
}
function stopSpeaking() { try { speechSynthesis.cancel(); } catch { /* pas de synthèse */ } }
function say(md) {
  if (!state.speak || !('speechSynthesis' in window)) return;
  const text = speakable(md);
  if (!text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR';
  const v = pickVoice(speechSynthesis.getVoices());
  if (v) u.voice = v;
  stopSpeaking();
  speechSynthesis.speak(u);
}
// iOS ne parle qu'après un geste de l'utilisateur : un énoncé vide au premier appui débloque la voix
let unlocked = false;
function unlockVoice() {
  if (unlocked || !('speechSynthesis' in window)) return;
  unlocked = true;
  try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* rien */ }
}

// ---------- voix : dictée ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function startMic() {
  unlockVoice();
  stopSpeaking();
  if (!Rec) { toast('Dictée indisponible ici : utilise le micro du clavier.'); q.focus(); return; }
  if (rec) { rec.stop(); return; }
  rec = new Rec();
  rec.lang = 'fr-FR';
  rec.interimResults = true;
  rec.continuous = false;
  const before = q.value ? q.value.replace(/\s*$/, ' ') : '';
  let heard = '';
  rec.onresult = (e) => {
    heard = Array.from(e.results).map((r) => r[0].transcript).join('');
    q.value = before + heard;
    grow();
  };
  rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast("Autorise le micro pour Cortex dans les réglages du navigateur."); };
  rec.onend = () => {
    rec = null;
    $('#mic').classList.remove('live');
    if (heard.trim() && q.value.trim()) send(q.value); // parlé = envoyé, comme un assistant vocal
  };
  $('#mic').classList.add('live');
  rec.start();
}

// ---------- discussion ----------
function grow() { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 140) + 'px'; }

async function send(text) {
  text = String(text || '').trim();
  if (!text || state.busy) return;
  unlockVoice();
  stopSpeaking();
  if (log.querySelector('.empty')) log.innerHTML = '';
  q.value = '';
  grow();
  log.insertAdjacentHTML('beforeend', `<div class="me">${esc(text)}</div>`);
  const bot = document.createElement('div');
  bot.className = 'bot';
  bot.innerHTML = '<div class="steps"></div><div class="body"><span class="typing">Je réfléchis…</span></div>';
  log.appendChild(bot);
  stick(true);
  const steps = bot.querySelector('.steps');
  const body = bot.querySelector('.body');
  let answer = '';
  let needBreak = false;
  state.busy = true;
  $('#send').disabled = true;
  state.ctrl = new AbortController();
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: state.chatId, text, context: {}, useProfile: true, mode: 'chat' }),
      signal: state.ctrl.signal,
    });
    if (res.status === 401) { location.replace('/login.html'); return; }
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const r = parseEvents(buf + dec.decode(value, { stream: true }));
      buf = r.rest;
      for (const ev of r.events) {
        if (ev.type === 'text' && ev.delta) {
          if (needBreak && answer.trim()) answer = answer.replace(/\s*$/, '\n\n');
          needBreak = false;
          answer += ev.delta;
          body.innerHTML = render(answer);
        } else if (ev.type === 'tool') {
          needBreak = true;
          steps.insertAdjacentHTML('beforeend', `<div class="step">· ${esc(ev.label)}</div>`);
        } else if (ev.type === 'tool_error') {
          steps.insertAdjacentHTML('beforeend', `<div class="step err">· ${esc(ev.label)} : ${esc(ev.message)}</div>`);
        } else if (ev.type === 'error') {
          body.insertAdjacentHTML('beforeend', `<div class="error">${esc(ev.message)}</div>`);
        }
        stick();
      }
    }
    if (!answer.trim() && !body.querySelector('.error')) body.innerHTML = '<span class="typing">(pas de réponse)</span>';
    say(answer);
  } catch (e) {
    if (e.name !== 'AbortError') body.innerHTML = `<div class="error">${esc(e.message || 'Serveur Cortex injoignable.')}</div>`;
  } finally {
    state.busy = false;
    $('#send').disabled = false;
    stick();
  }
}

// ---------- cartes d'action (rendez-vous, brouillon de mail) ----------
function renderActions() {
  log.querySelectorAll('.card').forEach((c) => c.remove());
  for (const a of state.actions) {
    const when = a.start ? new Date(a.start).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    log.insertAdjacentHTML('beforeend', a.type === 'event'
      ? `<div class="card" data-aid="${esc(a.id)}"><div class="k">Agenda · ${esc(when)}</div><b>${esc(a.title)}</b>${a.place ? ` · ${esc(a.place)}` : ''}
          <div class="row"><a href="${esc(a.google)}" target="_blank" rel="noopener">Google Agenda</a><button data-act="ics">Fichier .ics</button><button data-act="dismiss">Ignorer</button></div></div>`
      : `<div class="card" data-aid="${esc(a.id)}"><div class="k">Brouillon de mail</div>À : ${esc(a.to)}<br><b>${esc(a.subject)}</b><div style="white-space:pre-wrap;margin-top:4px">${esc(a.body)}</div>
          ${a.unknown ? '<div class="warn">⚠ Destinataire jamais vu dans tes mails : vérifie l\'adresse.</div>' : ''}
          <div class="row">${a.accountId ? '<button data-act="draft">Créer le brouillon</button>' : ''}<button data-act="copy">Copier</button><button data-act="dismiss">Ignorer</button></div></div>`);
  }
  stick(true);
}
log.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-q]');
  if (chip) return send(chip.dataset.q);
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const a = state.actions.find((x) => x.id === b.closest('[data-aid]').dataset.aid);
  if (!a) return;
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j; });
  try {
    if (b.dataset.act === 'ics') {
      const r = await fetch('/api/actions/ics?id=' + encodeURIComponent(a.id)).then((x) => x.json());
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
      link.download = 'evenement.ics';
      link.click();
    } else if (b.dataset.act === 'copy') {
      await navigator.clipboard.writeText(`À : ${a.to}\nObjet : ${a.subject}\n\n${a.body}`);
      toast('Copié');
    } else if (b.dataset.act === 'draft') {
      b.disabled = true;
      const r = await post('/api/actions/draft', { id: a.id });
      toast(`Brouillon enregistré dans « ${r.box} »`, 3500);
    } else if (b.dataset.act === 'dismiss') await post('/api/actions/dismiss', { id: a.id });
  } catch (err) { b.disabled = false; toast(err.message, 4000); }
});
function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let ev;
    try { ev = JSON.parse(m.data); } catch { return; }
    if (ev.type === 'actions' && ev.chatId === state.chatId) { state.actions = ev.actions || []; renderActions(); }
  };
}

// ---------- boutons ----------
$('#f').addEventListener('submit', (e) => { e.preventDefault(); send(q.value); });
q.addEventListener('input', grow);
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(q.value); } });
$('#mic').addEventListener('click', startMic);
$('#speak').addEventListener('click', () => { unlockVoice(); setSpeak(!state.speak); toast(state.speak ? 'Les réponses seront lues à voix haute' : 'Lecture à voix haute coupée'); });
$('#new').addEventListener('click', () => {
  if (state.ctrl) state.ctrl.abort();
  stopSpeaking();
  fetch('/api/ai/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ chatId: state.chatId }) }).catch(() => {});
  state.chatId = newId();
  state.actions = [];
  empty();
});
$('#full').addEventListener('click', () => { store.set('cortexFull', '1'); location.href = '/'; });
if (!Rec) $('#mic').title = 'Dictée : utilise le micro du clavier';
setSpeak(state.speak);
empty();
listen();
