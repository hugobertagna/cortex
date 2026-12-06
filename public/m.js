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

// ---------- cartes d'action (mail, rangement de mails, agenda) : rien ne se fait sans ton doigt ----------
const TIDY = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
const SEND_DELAY = 5; // secondes pour changer d'avis après « Envoyer »
const when = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
function cardHtml(a) {
  const open = `<div class="card" data-aid="${esc(a.id)}">`;
  const ignore = '<button data-act="dismiss">Ignorer</button>';
  const blocked = a.blocked ? `<div class="warn">${esc(a.blocked)}</div>` : '';
  if (a.type === 'event') {
    return `${open}<div class="k">Agenda · ${esc(when(a.start))}</div><b>${esc(a.title)}</b>${a.place ? ` · ${esc(a.place)}` : ''}
      <div class="row">${(a.targets || []).map((t) => `<button data-act="cal" data-acct="${esc(t.id)}" class="go">Ajouter à ${esc(t.label)}</button>`).join('')}<a href="${esc(a.google)}" target="_blank" rel="noopener">Google Agenda</a><button data-act="ics">Fichier .ics</button>${ignore}</div></div>`;
  }
  if (a.type === 'event_update' || a.type === 'event_delete') {
    const del = a.type === 'event_delete';
    const moved = !del && a.start ? `<div>Nouveau début : <b>${esc(when(a.start))}</b></div>` : '';
    const renamed = !del && a.title ? `<div>Nouveau titre : <b>${esc(a.title)}</b></div>` : '';
    const place = !del && a.place !== undefined ? `<div>Nouveau lieu : <b>${esc(a.place || '—')}</b></div>` : '';
    return `${open}<div class="k">${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'}</div><b>${esc(a.current.title)}</b> · ${esc(when(a.current.start))}${renamed}${moved}${place}${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? 'Supprimer' : 'Modifier'}</button>`}${ignore}</div></div>`;
  }
  if (a.type === 'mail_tidy') {
    return `${open}<div class="k">${TIDY[a.op]} · ${a.items.length} mail${a.items.length > 1 ? 's' : ''}</div>
      <div class="list">${a.items.slice(0, 30).map((it) => `<div><b>${esc(String(it.from || '').replace(/<[^>]*>/, '').trim())}</b> ${esc(it.subject)}</div>`).join('')}${a.items.length > 30 ? `<div>… et ${a.items.length - 30} autres</div>` : ''}</div>${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="tidy" class="${a.op === 'trash' ? 'danger' : 'go'}">${TIDY[a.op]}</button>`}${ignore}</div></div>`;
  }
  return `${open}<div class="k">${a.reply ? 'Réponse' : 'Mail'}${a.from ? ` · depuis ${esc(a.from)}` : ''}</div>À : ${esc(a.to)}${a.cc ? `<br>Copie : ${esc(a.cc)}` : ''}<br><b>${esc(a.subject)}</b><div style="white-space:pre-wrap;margin-top:4px">${esc(a.body)}</div>
      ${a.files && a.files.length ? `<div class="k" style="margin-top:6px">Joint : ${a.files.map((f) => esc(f.name)).join(', ')}</div>` : ''}
      ${a.unknown && a.unknown.length ? `<div class="warn">⚠ Jamais vu dans tes mails : ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${blocked}
      <div class="row">${a.canSend ? '<button data-act="send" class="go">Envoyer</button><button data-act="draft">Brouillon</button>' : ''}<button data-act="copy">Copier</button>${ignore}</div></div>`;
}
function renderActions() {
  // une carte en train de compter avant l'envoi reste en place
  const counting = new Map([...log.querySelectorAll('.card[data-sending]')].map((c) => [c.dataset.aid, c]));
  log.querySelectorAll('.card').forEach((c) => { if (!counting.has(c.dataset.aid) || !state.actions.some((a) => a.id === c.dataset.aid)) c.remove(); });
  for (const a of state.actions) if (!counting.has(a.id)) log.insertAdjacentHTML('beforeend', cardHtml(a));
  stick(true);
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; });
// « Envoyer » laisse quelques secondes pour annuler ; un destinataire jamais vu demande un second appui
function sendCard(card, a, b) {
  const reset = () => { clearInterval(card._tick); delete card.dataset.sending; b.textContent = 'Envoyer'; b.classList.remove('wait'); };
  if (card.dataset.sending) return reset();
  let left = SEND_DELAY;
  card.dataset.sending = '1';
  b.classList.add('wait');
  const show = () => { b.textContent = `Annuler (${left} s)`; };
  show();
  card._tick = setInterval(async () => {
    if (--left > 0) return show();
    clearInterval(card._tick);
    b.textContent = 'Envoi…';
    b.disabled = true;
    try {
      const r = await post('/api/actions/send', { id: a.id, confirmUnknown: b.dataset.confirm === '1' });
      delete card.dataset.sending;
      toast(`Mail envoyé à ${r.to}`, 4000);
      renderActions();
    } catch (err) {
      b.disabled = false;
      reset();
      if (err.status === 409) { b.textContent = 'Confirmer l\'envoi'; b.dataset.confirm = '1'; }
      toast(err.message, 6000);
    }
  }, 1000);
}
log.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-q]');
  if (chip) return send(chip.dataset.q);
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const card = b.closest('[data-aid]');
  const a = state.actions.find((x) => x.id === card.dataset.aid);
  if (!a) return;
  const act = b.dataset.act;
  // « Brouillon » or « Ignorer » during the countdown: the mail must not leave afterwards
  if (card.dataset.sending && (act === 'draft' || act === 'dismiss')) { clearInterval(card._tick); delete card.dataset.sending; }
  try {
    if (act === 'ics') {
      const r = await fetch('/api/actions/ics?id=' + encodeURIComponent(a.id)).then((x) => x.json());
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
      link.download = 'evenement.ics';
      link.click();
    } else if (act === 'copy') {
      await navigator.clipboard.writeText(`À : ${a.to}\nObjet : ${a.subject}\n\n${a.body}`);
      toast('Copié');
    } else if (act === 'send') sendCard(card, a, b);
    else if (act === 'draft') {
      b.disabled = true;
      const r = await post('/api/actions/draft', { id: a.id });
      toast(`Brouillon enregistré dans « ${r.box} »`, 3500);
    } else if (act === 'tidy') {
      b.disabled = true;
      const r = await post('/api/actions/tidy', { id: a.id });
      toast(`${TIDY[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 3500);
    } else if (act === 'cal' || act === 'event') {
      b.disabled = true;
      await post('/api/actions/event', { id: a.id, accountId: b.dataset.acct });
      toast(a.type === 'event' ? 'Ajouté à ton agenda' : a.type === 'event_delete' ? 'Événement supprimé' : 'Événement modifié', 3500);
    } else if (act === 'dismiss') {
      clearInterval(card._tick);
      delete card.dataset.sending;
      await post('/api/actions/dismiss', { id: a.id });
    }
  } catch (err) { b.disabled = false; toast(err.message, 5000); }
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
