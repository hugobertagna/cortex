// Cortex sur téléphone : l'assistant, à l'écrit ou à la voix (dictée du navigateur, réponse lue à voix haute),
// la vue « Aujourd'hui », les notes (chercher, lire, cocher, note rapide) et les conversations. Même serveur, même
// assistant et mêmes cartes d'action que la version complète.
'use strict';
const { parseEvents, speakable, pickVoice, speechCut, chunks } = window.CortexVoice;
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

function empty() {
  log.innerHTML = `<div class="empty"><b>Demande à ton cerveau</b>Écris, dicte avec 🎙, ou parle-lui comme à quelqu'un :
    <button type="button" class="vgo" data-voice>Parler avec Cortex</button>
    <div class="chips">
      <button data-q="Qu'est-ce que j'ai de prévu cette semaine ?">Qu'est-ce que j'ai de prévu cette semaine ?</button>
      <button data-q="Suis-je éligible à une aide pour mon logement ?">Suis-je éligible à une aide pour mon logement ?</button>
      <button data-q="Prépare un mail pour décaler mon prochain rendez-vous">Prépare un mail pour décaler mon prochain rendez-vous</button>
    </div><div class="recent" hidden></div></div>`;
  recentChats();
}
// the last conversations, under the welcome of the assistant: one tap opens one again (all in « Conversations »)
async function recentChats() {
  let r;
  try { r = await fetch('/api/ai/chats?q=').then((x) => (x.ok ? x.json() : null)); } catch { return; }
  const box = log.querySelector('.empty .recent');
  const list = (r?.chats || []).slice(0, 4);
  if (!box || !list.length) return;
  box.innerHTML = `<h2>Reprendre une conversation</h2>${list.map((c) => `<button type="button" data-open="${esc(c.id)}"><b>${esc(c.title)}</b><small>${esc(dayTime(c.updated))}</small></button>`).join('')}<button type="button" class="all" data-allchats>Toutes les conversations</button>`;
  box.hidden = false;
}

// ---------- voix : lecture des réponses ----------
function setSpeak(on) {
  state.speak = on;
  store.set('cortexSpeak', on ? '1' : '0');
  $('#speak .mi').textContent = on ? '🔊' : '🔈';
  $('#speak').setAttribute('aria-checked', String(on));
  if (!on) stopSpeaking();
}
// ---------- la voix de Cortex : Piper sur le serveur (lib/tts.js) si elle est là, sinon la voix du téléphone ----------
// Chaque morceau est demandé au serveur tout de suite (le suivant se prépare pendant que l'autre est lu) et joué dans
// l'ordre. Une erreur du serveur : ce morceau et les suivants passent à la voix du téléphone.
const vout = { piper: null, queue: [], playing: false, gen: 0, audio: new Audio() };
async function checkPiper() {
  try { const r = await fetch('/api/tts'); vout.piper = r.ok && (await r.json()).available === true; } catch { vout.piper = false; }
  // l'oreille de Cortex (Whisper sur le serveur) : bien plus fiable que la reconnaissance du téléphone
  try { const r = await fetch('/api/stt'); vout.stt = r.ok && (await r.json()).available === true; } catch { vout.stt = false; }
  return vout.piper;
}
function synthSpeak(text) {
  if (!text || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR';
  const v = pickVoice(speechSynthesis.getVoices());
  if (v) u.voice = v;
  u.rate = 1.05;
  speechSynthesis.speak(u);
}
function speakText(text) {
  for (const piece of chunks(text)) {
    if (!vout.piper) { synthSpeak(piece); continue; }
    const wav = fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ text: piece }) })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('voix ' + r.status))));
    wav.catch(() => {}); // lue plus tard, dans pump
    vout.queue.push({ text: piece, wav });
  }
  pump();
}
function playWav(blob) {
  return new Promise((resolve) => {
    const a = vout.audio;
    const url = URL.createObjectURL(blob);
    const end = () => { a.onended = a.onerror = null; URL.revokeObjectURL(url); resolve(); };
    a.onended = end;
    a.onerror = end;
    a.src = url;
    a.play().catch(end);
  });
}
async function pump() {
  if (vout.playing || !vout.queue.length) return;
  const gen = vout.gen;
  const job = vout.queue.shift();
  vout.playing = true;
  try {
    const blob = await job.wav;
    if (gen === vout.gen) await playWav(blob);
  } catch {
    if (gen === vout.gen) { vout.piper = false; synthSpeak(job.text); for (const j of vout.queue.splice(0)) synthSpeak(j.text); }
  }
  if (gen !== vout.gen) return;
  vout.playing = false;
  pump();
}
const talking = () => vout.playing || vout.queue.length > 0 || ('speechSynthesis' in window && (speechSynthesis.speaking || speechSynthesis.pending));
function stopSpeaking() {
  vout.gen++;
  vout.queue = [];
  vout.playing = false;
  try { vout.audio.pause(); } catch { /* rien à couper */ }
  try { speechSynthesis.cancel(); } catch { /* pas de synthèse */ }
}
function say(md) {
  if (!state.speak) return;
  const text = speakable(md);
  if (!text) return;
  stopSpeaking();
  speakText(text);
}
// iOS ne joue un son qu'après un geste de l'utilisateur : au premier appui, un énoncé vide et un son muet débloquent
// la voix du téléphone et le lecteur de la voix du serveur
let unlocked = false;
function silentWav() {
  const n = 800;
  const b = new DataView(new ArrayBuffer(44 + n));
  const w = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}
function unlockVoice() {
  if (unlocked) return;
  unlocked = true;
  try { if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* rien */ }
  try { vout.audio.src = silentWav(); vout.audio.play().catch(() => {}); } catch { /* rien */ }
}

// ---------- voix : dictée ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let autoMic = false; // ouverte par le raccourci Siri, sans geste : un refus du navigateur demande juste de toucher le micro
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
  rec.onerror = (e) => {
    if (e.error !== 'not-allowed' && e.error !== 'service-not-allowed') return;
    toast(autoMic ? 'Touche le micro pour parler.' : "Autorise le micro pour Cortex dans les réglages du navigateur.", 4000);
  };
  rec.onend = () => {
    rec = null;
    autoMic = false;
    $('#mic').classList.remove('live');
    if (heard.trim() && q.value.trim()) submit(q.value); // parlé = envoyé, comme un assistant vocal
  };
  $('#mic').classList.add('live');
  rec.start();
}

// ---------- discussion ----------
function grow() { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 140) + 'px'; }

async function send(text, { retry = false, voice = null } = {}) {
  text = String(text || '').trim();
  if (!text || state.busy) return null;
  const chatId = state.chatId;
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
  let wrote = false; // a task added or a card prepared by this answer: no « Réessayer » (it would be done twice)
  state.busy = true;
  sendState();
  state.ctrl = new AbortController();
  remember(); // known before its answer: a page discarded meanwhile (phone locked) finds it again
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: state.chatId, text, context: voice ? { voice: true } : {}, useProfile: true, mode: 'chat', retry }),
      signal: state.ctrl.signal,
    });
    if (res.status === 401) { location.replace('/login.html'); return null; }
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
          voice?.onText(answer);
        } else if (ev.type === 'tool') {
          needBreak = true;
          if (ev.write) wrote = true;
          steps.insertAdjacentHTML('beforeend', `<div class="step">· ${esc(ev.label)}</div>`);
        } else if (ev.type === 'tool_error') {
          steps.insertAdjacentHTML('beforeend', `<div class="step err">· ${esc(ev.label)} : ${esc(ev.message)}</div>`); // said in French by Cortex
        } else if (ev.type === 'sources' && Array.isArray(ev.items)) {
          // what it read: a web page or a Drive file opens in the browser; the rest is in Cortex on the PC
          bot.querySelector('.srcs')?.remove();
          bot.insertAdjacentHTML('beforeend', `<div class="srcs">${ev.items.map((s) => (s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>` : `<span>${esc(s.label)}</span>`)).join('')}</div>`);
        } else if (ev.type === 'error') {
          // already said in French by Cortex: not translated again
          body.insertAdjacentHTML('beforeend', `<div class="error">${esc(ev.message)}${ev.retry ? ' <button type="button" class="again">Réessayer</button>' : ''}</div>`);
        }
        stick();
      }
    }
    if (!answer.trim() && !body.querySelector('.error')) body.innerHTML = '<span class="typing">(pas de réponse)</span>';
    if (!voice) say(answer); // le mode vocal lit lui-même, phrase par phrase
  } catch (e) {
    // cut off: asked again only if nothing was written yet
    if (e.name !== 'AbortError') body.innerHTML = `<div class="error">${esc(said(e).message)}${wrote ? ' ' + esc(window.CortexErrors.WROTE) : ' <button type="button" class="again">Réessayer</button>'}</div>`;
  } finally {
    state.busy = false;
    sendState();
    stick();
    if (state.chatId === chatId) remember(); // kept on the PC (lib/chats.js): back when the phone wakes up
  }
  // « Réessayer » : the failed question and its answer go, the same question is asked again in their place
  bot.querySelector('.again')?.addEventListener('click', () => {
    if (state.busy) { toast('Attends la fin de la réponse en cours.'); return; }
    if (bot.previousElementSibling?.classList.contains('me')) bot.previousElementSibling.remove();
    bot.remove();
    send(text, { retry: true }); // the PC replaces the failed answer it kept, as here
  });
  return { answer, error: body.querySelector('.error')?.textContent.replace(/\s*Réessayer$/, '') || '' };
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
    // every change, as on the PC's card: what was there, what it becomes (a new end or new notes included)
    const row = (label, from, to) => (to === undefined || to === from ? '' : `<div class="chg">${label} : <s>${esc(from || '—')}</s> → <b>${esc(to || '—')}</b></div>`);
    const changes = del ? '' : row('Titre', a.current.title, a.title) + row('Début', when(a.current.start), a.start && when(a.start))
      + row('Fin', when(a.current.end), a.end && when(a.end)) + row('Lieu', a.current.place, a.place) + (a.notes !== undefined ? row('Notes', '…', a.notes) : '');
    const once = a.current.recurring && !a.blocked;
    return `${open}<div class="k">${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'}${a.current.calendar ? ` · ${esc(a.current.calendar)}` : ''}</div><b>${esc(a.current.title)}</b> · ${esc(when(a.current.start))}${changes}${once ? '<div>Il se répète : seule cette fois change.</div>' : ''}${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? (once ? 'Supprimer cette fois' : 'Supprimer') : (once ? 'Modifier cette fois' : 'Modifier')}</button>`}${ignore}</div></div>`;
  }
  // le navigateur du serveur : une réservation à valider, un site où te connecter toi-même
  if (a.type === 'web_booking') {
    return `${open}<div class="k">Réservation · ${esc(a.site)}</div><b>${esc(a.what)}</b> · ${esc(when(a.when))}${a.details ? `<div style="white-space:pre-wrap;margin-top:4px">${esc(a.details)}</div>` : ''}
      <div class="row"><button data-act="web" class="go">Oui, réserve</button>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Voir la page</a>` : ''}${ignore}</div></div>`;
  }
  if (a.type === 'site_login') {
    return `${open}<div class="k">Connexion · ${esc(a.site)}</div><b>${esc(a.site)} : connecte-toi pour que je continue.</b>${a.reason ? `<div>${esc(a.reason)}</div>` : ''}
      <div>Je ne tape jamais tes mots de passe : connecte-toi dans le navigateur du serveur (Bitwarden peut remplir), puis touche « C'est fait » : je reprends tout seul.</div>
      <div class="row"><a class="go" href="/bureau?a=${encodeURIComponent(a.id)}&amp;c=${encodeURIComponent(state.chatId)}" data-desk>Ouvrir le navigateur du serveur</a><button data-act="web">C'est fait</button>${ignore}</div></div>`;
  }
  if (a.type === 'note') {
    return `${open}<div class="k">Note · ${esc(a.folder || 'dossier de notes')}</div><b>${esc(a.renamed ? a.target.split('/').pop() : a.title)}</b>
      <div class="note-text">${esc(a.body)}</div>${a.renamed ? '<div>Une note porte déjà ce nom : l\'autre ne change pas.</div>' : ''}
      <div class="row"><button data-act="note" class="go">Enregistrer dans mes notes</button><button data-act="copy-note">Copier</button>${ignore}</div></div>`;
  }
  if (a.type === 'mail_tidy') {
    return `${open}<div class="k">${TIDY[a.op]} · ${a.items.length} mail${a.items.length > 1 ? 's' : ''}</div>
      <div class="list">${a.items.slice(0, 30).map((it) => `<div><b>${esc(String(it.from || '').replace(/<[^>]*>/, '').trim())}</b> ${esc(it.subject)}</div>`).join('')}${a.items.length > 30 ? `<div>… et ${a.items.length - 30} autres</div>` : ''}</div>${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="tidy" class="${a.op === 'trash' ? 'danger' : 'go'}">${TIDY[a.op]}</button>`}${ignore}</div></div>`;
  }
  return `${open}<div class="k">${a.reply ? 'Réponse' : 'Mail'}${a.from ? ` · depuis ${esc(a.from)}` : ''}</div>À : ${esc(a.to)}${a.cc ? `<br>Copie : ${esc(a.cc)}` : ''}<br><b>${esc(a.subject)}</b><div style="white-space:pre-wrap;margin-top:4px">${esc(a.body)}</div>
      ${a.files && a.files.length ? `<div class="k" style="margin-top:6px">Joint : ${a.files.map((f) => esc(f.name)).join(', ')}</div>` : ''}
      ${a.unknown && a.unknown.length ? `<div class="warn">⚠ Tu n'as jamais écrit à ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${blocked}${a.autoAt ? `<div class="warn">Envoi demandé : il part dans <b data-left="${a.autoAt}">${Math.max(0, Math.ceil((a.autoAt - Date.now()) / 1000))}</b> s.</div>` : ''}${a.autoError ? `<div class="warn">L'envoi direct a échoué : ${esc(a.autoError)}</div>` : ''}
      <div class="row">${a.autoAt ? '<button data-act="cancel-auto" class="go">Annuler l\'envoi</button>' : a.canSend ? '<button data-act="send" class="go">Envoyer</button><button data-act="draft">Brouillon</button>' : ''}<button data-act="copy">Copier</button>${ignore}</div></div>`;
}
// plusieurs changements d'agenda (les horaires des matchs d'une saison…) : un appui les valide tous
const readyUpdates = () => state.actions.filter((a) => a.type === 'event_update' && !a.blocked);
let allBusy = false; // « Tout modifier » under way: the bar, redrawn meanwhile, stays disabled
const eventSent = new Set(); // cards already posted to /api/actions/event (released if it fails)
function allBarHtml() {
  const ready = readyUpdates();
  if (ready.length < 2 && !allBusy) return '';
  return `<div class="card" data-aid="all"><div class="k">Agenda · ${allBusy ? 'modification en cours' : `${ready.length} changements prêts`}</div>Relis les cartes ci-dessous, puis valide-les une par une ou toutes d'un coup.
      <div class="row"><button data-act-all="event_update" class="go"${allBusy ? ' disabled' : ''}>${allBusy ? 'Modification…' : `Tout modifier (${ready.length})`}</button></div></div>`;
}
// le compte à rebours d'un envoi direct (data-left = l'heure du départ)
setInterval(() => { for (const el of document.querySelectorAll('[data-left]')) el.textContent = String(Math.max(0, Math.ceil((Number(el.dataset.left) - Date.now()) / 1000))); }, 500);
function renderActions() {
  // une carte en train de compter avant l'envoi reste en place
  const counting = new Map([...log.querySelectorAll('.card[data-sending]')].map((c) => [c.dataset.aid, c]));
  log.querySelectorAll('.card').forEach((c) => { if (!counting.has(c.dataset.aid) || !state.actions.some((a) => a.id === c.dataset.aid)) c.remove(); });
  log.insertAdjacentHTML('beforeend', allBarHtml());
  for (const a of state.actions) if (!counting.has(a.id)) log.insertAdjacentHTML('beforeend', cardHtml(a));
  stick(true);
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, data: j }); return j; });
// « Envoyer » laisse quelques secondes pour annuler ; un destinataire à qui l'on n'a jamais écrit demande un second appui
function sendCard(card, a, b) {
  const reset = () => { clearInterval(card._tick); delete card.dataset.sending; b.textContent = 'Envoyer'; b.classList.remove('wait'); };
  if (card.dataset.sending) return reset();
  let left = SEND_DELAY;
  card.dataset.sending = '1';
  b.classList.add('wait');
  const show = () => { b.textContent = `Annuler (${left} s)`; };
  show();
  card._tick = setInterval(async () => {
    // the card gone from the screen (another conversation, redrawn without it): nothing leaves
    if (!card.isConnected || !card.getClientRects().length) { reset(); return; }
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
      toast(said(err).message, 6000);
    }
  }, 1000);
}
log.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-q]');
  if (chip) return send(chip.dataset.q);
  if (e.target.closest('[data-voice]')) return openVoice();
  const old = e.target.closest('.recent [data-open]');
  if (old) return openChat(old.dataset.open);
  if (e.target.closest('[data-allchats]')) return showConvs();
  const all = e.target.closest('button[data-act-all]');
  if (all) {
    if (allBusy) return;
    allBusy = true;
    all.disabled = true;
    all.textContent = 'Modification…';
    let done = 0;
    const failed = [];
    try {
      for (const a of readyUpdates()) {
        if (eventSent.has(a.id)) continue; // already sent by its own button
        eventSent.add(a.id);
        try { await post('/api/actions/event', { id: a.id }); done++; } catch (err) { eventSent.delete(a.id); failed.push(`« ${a.current.title} » : ${err.message}`); }
      }
    } finally { allBusy = false; }
    toast(failed.length ? `${done} modifié${done > 1 ? 's' : ''}, ${failed.length} en échec. ${failed[0]}` : `${done} événement${done > 1 ? 's' : ''} modifié${done > 1 ? 's' : ''}`, failed.length ? 9000 : 3500);
    renderActions(); // what failed is still there, with the bar to try again
    return;
  }
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const card = b.closest('[data-aid]');
  const a = state.actions.find((x) => x.id === card.dataset.aid);
  if (!a) return;
  const act = b.dataset.act;
  if (allBusy && a.type === 'event_update') return; // « Tout modifier » is already writing it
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
    else if (act === 'cancel-auto') { // l'envoi direct arrêté : la carte reste, à valider au doigt
      b.disabled = true;
      await post('/api/actions/cancel-send', { id: a.id });
      toast("Envoi annulé : le mail attend sur la carte.");
    }
    else if (act === 'note') {
      b.disabled = true;
      const r = await post('/api/actions/note', { id: a.id });
      toast(`Note « ${r.id.split('/').pop()} » enregistrée`, 3500);
    } else if (act === 'copy-note') {
      await navigator.clipboard.writeText(a.body);
      toast('Copié');
    } else if (act === 'draft') {
      b.disabled = true;
      const r = await post('/api/actions/draft', { id: a.id });
      toast(`Brouillon enregistré dans « ${r.box} »`, 3500);
    } else if (act === 'tidy') {
      b.disabled = true;
      const r = await post('/api/actions/tidy', { id: a.id });
      toast(`${TIDY[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 3500);
    } else if (act === 'cal' || act === 'event') {
      if (eventSent.has(a.id)) return;
      b.disabled = true;
      eventSent.add(a.id);
      await post('/api/actions/event', { id: a.id, accountId: b.dataset.acct });
      toast(a.type === 'event' ? 'Ajouté à ton agenda' : a.type === 'event_delete' ? 'Événement supprimé' : 'Événement modifié', 3500);
    } else if (act === 'web') { // réservation validée, connexion faite : l'assistant reprend
      b.disabled = true;
      const r = await post('/api/actions/web', { id: a.id });
      if (r.resume) send(r.resume);
    } else if (act === 'dismiss') {
      clearInterval(card._tick);
      delete card.dataset.sending;
      await post('/api/actions/dismiss', { id: a.id });
    }
  } catch (err) { eventSent.delete(a.id); b.disabled = false; toast(said(err).message, 5000); }
});
// ---------- Aujourd'hui : tâches, devoirs et agenda (les cases à cocher des notes, lib/tasks.js) ----------
const T = window.CortexTasks;
const day = $('#day');
let dayRows = [];
let dayExams = []; // the tests on screen, by data-plan / data-quiz / data-cards
let dayDecks = []; // the decks of flashcards on screen, by data-deck
let dayAside = []; // the decks set aside, by data-fc-back
const lessonsOpen = new Set(); // the days whose lessons are shown, kept when the view is drawn again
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
const hueOf = (name) => { let h = 7; for (const c of T.plain(name || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function eventDays(e) { // les jours (heure du téléphone) que couvre un événement
  const s = new Date(e.start);
  let end = new Date(e.end || e.start);
  if (e.allDay && end > s) end = new Date(end - 1);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= end && out.length < 60; d.setDate(d.getDate() + 1)) out.push(T.ymd(d));
  return out;
}
// an account that no longer updates (public/errors.js troubles): said here; a new sign-in or password is given on the PC
function warnings(list) {
  return window.CortexErrors.troubles(list).map((t) => `<div class="dwarn"><div><b>${esc(t.label)}</b> ${esc(t.text)}`
    + (t.action === 'sync' ? `<button type="button" data-sync="${esc(t.id)}">Réessayer</button>` : '<small style="display:block;margin-top:4px;color:var(--fg3)">À réparer dans Cortex sur ton PC (fenêtre Comptes).</small>')
    + '</div></div>').join('');
}
// « Mois »: the calendar of the daily notes (public/journal-cal.js, GET /api/journal/month), read only: a day with a note
// opens it in the view Notes; the phone never creates the note of another day (it writes one line in today's)
const monthView = { open: false, month: null, days: null };
function monthHtml() {
  if (!monthView.open) return '';
  const C = window.CortexCal;
  const m = monthView.month;
  return `<div class="dmonth" id="dmonth"><div class="dmnav"><button type="button" data-mshift="-1" aria-label="Mois précédent">‹</button>`
    + `<b aria-live="polite">${esc(C.monthLabel(m))}</b><button type="button" data-mshift="1" aria-label="Mois suivant">›</button></div>`
    + (monthView.days ? `<div class="dmgrid" role="group" aria-label="Notes du jour de ${esc(C.monthLabel(m))}">${C.gridHtml({ month: m, days: monthView.days, today: T.ymd(new Date()) })}</div>`
      : `<p class="dnote">${monthView.error ? esc(monthView.error) : 'Chargement…'}</p>`)
    + '<p class="dmlegend"><i class="nd"></i>note du jour <i class="hw"></i>devoir <i class="ex"></i>contrôle <i class="off"></i>férié, vacances</p></div>';
}
const drawMonth = () => { const box = day.querySelector('.dmonth'); if (box) box.outerHTML = monthHtml(); };
async function loadMonth() {
  const m = monthView.month;
  try {
    const r = await getJson('/api/journal/month?month=' + m, { headers: { 'X-Cortex': '1' } });
    if (monthView.month !== m) return;
    monthView.days = r.days || {};
    monthView.error = '';
  } catch (e) {
    if (e.name === 'AbortError' || monthView.month !== m) return;
    monthView.error = said(e).message;
  }
  drawMonth();
}
async function loadDay() {
  // une carte de Mes Dépenses en cours de saisie n'est pas redessinée sous les doigts de l'utilisateur
  if (document.activeElement?.closest?.('.sp-card') && day.contains(document.activeElement)) return;
  const td = T.ymd(new Date());
  let d;
  const accounts = fetch('/api/accounts', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  // Mes Dépenses (lib/spending.js) : les dépenses des mails, ajoutées au clic
  const spend = fetch('/api/spending', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const shared = fetch('/api/tricount', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null); // Tricount (lib/tricount-cards.js)
  try {
    const r = await fetch('/api/dashboard?days=7&from=' + td, { headers: { 'X-Cortex': '1' } });
    d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'erreur ' + r.status);
  } catch (e) {
    day.innerHTML = `<p class="dnote">Tes tâches ne se chargent pas. ${esc(said(e).message)} <button type="button" data-retry>Réessayer</button></p>`;
    return;
  }
  const now = new Date();
  dayRows = [];
  const task = (t, { due = false } = {}) => {
    const i = dayRows.push(t) - 1;
    const label = due && t.due ? `<small class="${t.due < td && !t.done ? 'late' : ''}">${esc(T.dueLabel(t.due))}</small>` : '';
    return `<label class="drow${t.done ? ' done' : ''}"><input type="checkbox" data-i="${i}"${t.done ? ' checked' : ''}><span class="tx">${t.subject ? `<b style="--h:${hueOf(t.subject)}">${esc(t.subject)}</b>` : ''}${esc(t.text)}${t.project ? `<small>${esc(t.project)}</small>` : ''}${label}</span></label>`;
  };
  const event = (e, ymd) => {
    const past = ymd === td && !e.allDay && new Date(e.end || e.start) < now;
    return `<div class="drow${past ? ' past' : ''}"><span class="tm">${e.allDay ? 'jour' : T.ymd(new Date(e.start)) === ymd ? hm(e.start) : 'suite'}</span><span class="tx">${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span></div>`;
  };
  const tasks = d.tasks || [];
  const open = tasks.filter((t) => !t.done);
  const late = open.filter((t) => t.due && t.due < td);
  const byDay = new Map();
  for (const e of d.events || []) for (const k of eventDays(e)) { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  const holidays = new Map((d.holidays || []).map((h) => [h.date, h.name]));
  // the lessons of a timetable (Pronote) in one line that opens; a test written there stays on its own
  const S = window.CortexSchool;
  const isLesson = (e) => e.lesson && !e.allDay && !S.isExam(e.title, { lesson: true });
  const lessons = (list, ymd) => {
    if (list.length < 2) return list.map((e) => event(e, ymd)).join('');
    const end = list.reduce((m, x) => (new Date(x.end || x.start) > new Date(m) ? x.end || x.start : m), list[0].end || list[0].start);
    const names = [...new Set(list.map((x) => x.title))];
    return `<details class="dles" data-day="${ymd}"${lessonsOpen.has(ymd) ? ' open' : ''}><summary class="drow"><span class="tm">${hm(list[0].start)}</span><span class="tx">${list.length} cours jusqu'à ${hm(end)}<small>${esc(names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : ''))}</small></span></summary>`
      + list.map((e) => event(e, ymd)).join('') + '</details>';
  };
  let html = `<div class="dhead"><h2>${esc(now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>`
    + `<button type="button" class="dmbtn" data-month aria-expanded="${monthView.open}" aria-controls="dmonth">Mois</button></div>${monthHtml()}`;
  const dueToday = open.filter((t) => t.due === td).length;
  const ferie = holidays.get(td);
  html += `<p class="sum">${ferie ? `<span class="hol">Férié · ${esc(ferie)}</span> · ` : ''}${[late.length ? `${late.length} en retard` : '', dueToday ? `${dueToday} à faire aujourd'hui` : ''].filter(Boolean).join(' · ') || (open.length ? `${open.length} tâche${open.length > 1 ? 's' : ''} en attente` : 'Rien à faire pour l\'instant')}</p>`;
  html += warnings(await accounts);
  const money = await spend;
  if (money?.account?.connected) html += '<button type="button" class="dmbtn" data-spend-add aria-haspopup="dialog">Ajouter une dépense</button>';
  // Sunday and Monday morning: the weekly review (lib/weekly.js), shown in the conversation on a « Note » card
  if (now.getDay() === 0 || (now.getDay() === 1 && now.getHours() < 12)) {
    html += '<div class="drow fcd"><span class="tx">Bilan de la semaine<small>Ce que tu as fait, ce qui reste, ce qui vient</small></span><button type="button" data-weekly>Voir</button></div>';
  }
  // the tests of the next three weeks (lib/school.js): when, revisions, « Interroge-moi »
  dayExams = d.exams || [];
  if (dayExams.length) {
    html += '<h3>Contrôles</h3>' + dayExams.map((x, i) => {
      const todo = x.revisions.filter((k) => !x.planned.includes(k));
      return `<div class="drow xm"><span class="tm x${x.date === td ? ' now' : ''}">${esc(x.countdown)}</span><span class="tx">${x.subject ? `<b style="--h:${hueOf(x.subject)}">${esc(x.subject)}</b>` : ''}${esc(x.title)}<small>${esc(new Date(x.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}${x.time ? ' · ' + hm(x.time) : ''}</small></span>`
        + `<span class="xb">${todo.length ? `<button type="button" data-plan="${i}">Prévoir les révisions</button>` : x.revisions.length ? '<small>Révisions prévues</small>' : ''}<button type="button" data-quiz="${i}">Interroge-moi</button><button type="button" data-cards="${i}">Créer des fiches</button></span></div>`;
    }).join('');
  }
  // the flashcards of the notes (#flashcards, lib/flashcards.js): what waits today, deck by deck
  const fc = d.flashcards;
  dayDecks = fc?.decks || [];
  dayAside = fc?.aside || []; // set aside on the home page of the PC: not proposed here either, « Reprendre » brings one back
  if (dayDecks.length || dayAside.length) {
    html += `<h3>Révisions</h3><p class="dnote fcsum">${esc(F.countText(fc.due + fc.fresh))}</p>` + dayDecks.map((k, i) => `<div class="drow fcd"><span class="tx">${esc(k.name)}<small>${esc(F.deckLine(k))}</small></span>`
      + `<button type="button" data-deck="${i}"${k.due + k.fresh ? '' : ' disabled'}>Réviser</button></div>`).join('');
    if (dayAside.length) {
      html += `<p class="dnote fcaside">${esc(F.asideText(dayAside.length))} : ` + dayAside.map((k, i) => `${esc(k.name)} · <button type="button" data-fc-back="${i}" aria-label="Reprendre le paquet ${esc(k.name)}">Reprendre</button>`).join(', ') + '</p>';
    }
  }
  html += spendHtml(money) + tricountHtml(await shared);
  if (late.length) html += '<h3 class="late">En retard</h3>' + late.map((t) => task(t, { due: true })).join('');
  let last = td;
  for (let i = 0; i < 7; i++) {
    const date = T.addDays(now, i);
    const ymd = T.ymd(date);
    last = ymd;
    const evs = (byDay.get(ymd) || []).slice().sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
    const mine = tasks.filter((t) => t.due === ymd).sort((a, b) => Number(a.done) - Number(b.done));
    const hol = holidays.get(ymd);
    if (!evs.length && !mine.length && !hol && i) continue;
    html += `<h3${i ? '' : ' class="now"'}>${i === 0 ? "Aujourd'hui" : i === 1 ? 'Demain' : esc(date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' }))}${hol ? ` <span class="hol">· ${esc(hol)}, férié</span>` : ''}</h3>`;
    const les = evs.filter(isLesson);
    const at = les.length ? evs.indexOf(les[0]) : -1;
    html += evs.map((e, k) => (isLesson(e) ? (k === at ? lessons(les, ymd) : '') : event(e, ymd))).join('') + mine.map((t) => task(t)).join('');
    if (!evs.length && !mine.length) html += '<p class="dnote" style="margin-top:4px">Rien de prévu.</p>';
  }
  const later = open.filter((t) => t.due && t.due > last);
  const undated = open.filter((t) => !t.due);
  if (later.length) html += '<h3>Plus tard</h3>' + later.slice(0, 12).map((t) => task(t, { due: true })).join('') + (later.length > 12 ? `<p class="dnote">et ${later.length - 12} de plus</p>` : '');
  if (undated.length) html += '<h3>Sans date</h3>' + undated.slice(0, 12).map((t) => task(t)).join('') + (undated.length > 12 ? `<p class="dnote">et ${undated.length - 12} de plus</p>` : '');
  if (!tasks.length && !(d.events || []).length) html += '<p class="dnote">Écris ou dicte ta première tâche en bas : « DM de maths pour jeudi », « appeler mamie demain ».</p>';
  const top = day.scrollTop;
  day.innerHTML = html;
  day.scrollTop = top;
  markDay();
}
async function addTask(text) {
  text = String(text || '').trim();
  if (!text || state.adding) return;
  state.adding = true;
  const was = q.value;
  try {
    const { task } = await post('/api/tasks', { quick: text });
    if (q.value === was) { q.value = ''; grow(); } // else the next one is being typed: it stays
    dayFresh = { note: task.note, line: task.line, raw: task.raw, until: Date.now() + 30000 };
    tellAdded('done', window.CortexAdded.task(task), async () => {
      try { await post('/api/tasks/remove', { note: task.note, line: task.line, raw: task.raw }); } catch (e) {
        throw Object.assign(new Error(e.status === 409 ? 'La tâche a changé entre-temps : elle reste dans ta liste.' : said(e).message), { status: e.status });
      }
      if (state.view === 'day') loadDay();
    });
    if (state.view === 'day') loadDay();
  } catch (e) { tellAdded('fail', window.CortexAdded.failure(Object.assign(new Error(said(e).message), { status: e.status, data: e.data }))); }
  state.adding = false;
}
// what the box just added, above it (public/added.js); another view meanwhile: said by the toast
const added = window.CortexAdded.mount($('#dadded'), { say: (t) => toast(t, 6000) });
let dayFresh = null; // the task just added, marked in the list for a moment
function tellAdded(kind, v, undo) {
  if (state.view === 'day') return added[kind](v, undo);
  toast([v.head, v.title, ...v.lines].filter(Boolean).join(' · '), 8000);
}
function markDay() {
  if (!dayFresh || Date.now() > dayFresh.until) { dayFresh = null; return; }
  const f = dayFresh;
  const row = [...day.querySelectorAll('.drow')].find((r) => { const c = r.querySelector('input[data-i]'); const t = c && dayRows[c.dataset.i]; return t && t.note === f.note && t.line === f.line && t.raw === f.raw; });
  if (!row) return;
  row.classList.add('fresh-add');
  if (!f.seen) { f.seen = true; row.scrollIntoView({ block: 'nearest' }); setTimeout(() => { if (dayFresh === f) dayFresh = null; for (const r of day.querySelectorAll('.fresh-add')) r.classList.remove('fresh-add'); }, 4000); }
}
// ---------- Mes Dépenses : les cartes des dépenses des mails (public/spending-view.js, lib/routes/spending.js) ----------
let daySpend = null;
let spendAll = false;
const SPEND_PHONE = 3;
function spendHtml(d) {
  daySpend = d && d.account?.connected ? d : null;
  if (!daySpend || (!d.cards.length && !d.likely.length && !d.error)) return '';
  const S = window.CortexSpending;
  const shown = spendAll ? d.cards : d.cards.slice(0, SPEND_PHONE);
  return `<h3>Dépenses à ajouter</h3>${d.error || d.account.error ? `<p class="dnote">${esc(d.error || d.account.error)}</p>` : ''}`
    + `<div class="sp-list">${shown.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div>`
    + (d.cards.length > shown.length ? `<button type="button" class="dmbtn" data-spall>Voir les ${d.cards.length - shown.length} autres</button>` : '')
    + (d.likely.length ? `<details class="sp-likely"><summary>Probablement déjà dans Mes Dépenses (${d.likely.length})</summary><div class="sp-list">${d.likely.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div></details>` : '');
}
// celles de Tricount : les mêmes cartes ; brancher un tricount se fait dans Comptes
let dayTri = null;
function tricountHtml(d) {
  dayTri = d && d.account?.connected && d.lists.length ? d : null;
  if (!dayTri) return '';
  const S = window.CortexSpending;
  const err = d.stopped?.message || d.error || d.lists.find((l) => l.error)?.error;
  const cards = (list) => `<div class="sp-list">${list.map((c) => S.cardHtml(c, d, { phone: true })).join('')}</div>`;
  const more = (title, list) => (list.length ? `<details class="sp-likely"><summary>${title} (${list.length})</summary>${cards(list)}</details>` : '');
  const body = (err ? `<p class="dnote">${esc(err)}</p>` : '') + d.changes.map(S.changeHtml).join('') + (d.cards.length ? cards(d.cards) : '')
    + more('Probablement déjà dans Mes Dépenses', d.likely) + more('Remboursements et montants à vérifier', d.apart);
  return body && `<h3>Dépenses de Tricount</h3>${body}`;
}
window.CortexSpending.wire(day, () => dayTri || daySpend || {}); // les deux listes portent les mêmes catégories et budgets
// « Ajouter une dépense » : tapée à la main, avec la photo du ticket (public/spend-add.js) ; une saisie pas partie reste
const spendBox = $('#spendBox');
let spendAdd = null;
function spendShow() { spendBox.hidden = false; openLayer('spend', spendClose); }
function spendClose() { if (spendBox.hidden) return; spendBox.hidden = true; dropLayer('spend'); }
function spendOpen() {
  spendAdd = spendAdd || window.CortexSpendAdd.mount($('#spendBody'), {
    phone: true, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message,
    toast, shrink: shrinkPhoto, show: spendShow, close: spendClose, changed: () => { navigator.vibrate?.(18); loadDay(); },
  });
  spendShow();
  spendAdd.open();
}
$('#spendClose').addEventListener('click', spendClose);
day.addEventListener('submit', async (e) => {
  const form = e.target.closest('.sp-card');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  const f = window.CortexSpending.fields(form);
  try {
    await post(form.dataset.spFrom === 'tricount' ? '/api/tricount/send' : '/api/spending/send', f);
    toast(`« ${f.desc} » ajoutée à Mes Dépenses`, 3000);
    navigator.vibrate?.(18);
    document.activeElement?.blur();
    loadDay();
  } catch (err) {
    btn.disabled = false;
    toast(said(err).message, 5000);
    if (err.data?.maybe?.length && form.isConnected) window.CortexSpending.showMaybe(form, err.data.maybe);
  }
});
day.addEventListener('click', async (e) => {
  if (e.target.closest('[data-spend-add]')) { spendOpen(); return; }
  if (e.target.closest('[data-spall]')) { spendAll = true; loadDay(); return; }
  const seen = e.target.closest('[data-sp-seen]');
  const form = e.target.closest('.sp-card');
  if (!form && !seen) return;
  const key = seen ? seen.dataset.spSeen : form.dataset.sp;
  const from = form?.dataset.spFrom === 'tricount' ? '/api/tricount/' : '/api/spending/';
  const act = seen ? ['/api/tricount/seen', { key }, 'Vu'] : e.target.closest('[data-sp-ignore]') ? [from + 'ignore', { key }, 'Dépense ignorée']
    : e.target.closest('[data-sp-same]') ? [from + 'same', { key, remoteId: e.target.closest('[data-sp-same]').dataset.spSame }, 'Notée comme déjà dans Mes Dépenses']
      : e.target.closest('[data-sp-read]') ? ['/api/spending/read', { key }, null] : null;
  if (!act) return;
  e.target.closest('button').disabled = true;
  try {
    const r = await post(act[0], act[1]);
    toast(act[2] || (r.amount == null ? 'Pas de montant trouvé dans le PDF : tape-le' : 'Montant lu dans le PDF'), 3000);
  } catch (err) { toast(said(err).message, 5000); }
  document.activeElement?.blur();
  loadDay();
});
day.addEventListener('change', async (e) => {
  const t = dayRows[e.target.dataset?.i];
  if (!t) return;
  e.target.closest('.drow').classList.toggle('done', e.target.checked);
  if (e.target.checked) navigator.vibrate?.(18); // un petit retour sous le doigt, sur Android
  try { await post('/api/tasks/toggle', { note: t.note, line: t.line, raw: t.raw, done: e.target.checked }); } catch (err) { toast(said(err).message, 4000); }
  loadDay();
});
// the lessons of a day stay shown when the view is drawn again (a task ticked, a sync): 'toggle' does not bubble
day.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d.matches?.('details.dles')) return;
  if (d.open) lessonsOpen.add(d.dataset.day); else lessonsOpen.delete(d.dataset.day);
}, true);
day.addEventListener('click', async (e) => {
  if (e.target.closest('[data-retry]')) loadDay();
  if (e.target.closest('[data-month]')) {
    monthView.open = !monthView.open;
    e.target.closest('[data-month]').setAttribute('aria-expanded', String(monthView.open));
    if (monthView.open && !monthView.month) monthView.month = window.CortexCal.monthOf(new Date());
    const box = day.querySelector('.dmonth');
    if (box) box.remove(); else e.target.closest('.dhead').insertAdjacentHTML('afterend', monthHtml());
    if (monthView.open) loadMonth();
    return;
  }
  const shift = e.target.closest('[data-mshift]');
  if (shift) {
    monthView.month = window.CortexCal.shiftMonth(monthView.month, Number(shift.dataset.mshift));
    monthView.days = null;
    drawMonth();
    loadMonth();
    return;
  }
  const md = e.target.closest('.dmgrid [data-day]');
  if (md) {
    const d = md.dataset.day;
    const id = monthView.days?.[d]?.note;
    if (id) { setView('notes'); openNoteView(id); return; }
    if (d === T.ymd(new Date())) { setView('notes'); $('#ntoday').click(); return; } // today: « Pas encore de journal », a quick note begins it
    toast(`Pas de note du jour le ${window.CortexCal.dayShort(d)}.`, 2500);
    return;
  }
  const plan = e.target.closest('[data-plan]');
  if (plan) {
    const x = dayExams[plan.dataset.plan];
    plan.disabled = true;
    try {
      const r = await post('/api/school/revisions', { key: x.key });
      toast(r.added ? `Révisions ajoutées : ${r.days.map((k) => T.dueLabel(k).toLowerCase()).join(' et ')}` : 'Les révisions étaient déjà prévues.', 3500);
    } catch (err) { toast(said(err).message, 5000); }
    loadDay();
    return;
  }
  const deck = e.target.closest('[data-deck]');
  if (deck) { const k = dayDecks[deck.dataset.deck]; if (k) openReview(k.key, k.name); return; }
  const fback = e.target.closest('[data-fc-back]');
  if (fback) { // a deck set aside, taken back (POST /api/flashcards/aside): proposed again here and on the PC
    const k = dayAside[fback.dataset.fcBack];
    if (!k) return;
    fback.disabled = true;
    try { await post('/api/flashcards/aside', { deck: k.key, aside: false }); toast(`« ${k.name} » est de nouveau proposé.`, 3500); } catch (err) { toast(said(err).message, 5000); }
    loadDay();
    return;
  }
  const weekly = e.target.closest('[data-weekly]');
  if (weekly) {
    // the week that ends (Monday morning: the one before), on a card of this conversation: read here, saved by its button
    const n = new Date();
    const week = T.ymd(T.addDays(n, n.getDay() === 1 && n.getHours() < 12 ? -7 : 0));
    weekly.disabled = true;
    try {
      const r = await post('/api/weekly/card', { week, chat: state.chatId });
      if (!state.actions.some((a) => a.id === r.action.id)) state.actions = [r.action, ...state.actions];
      setView('chat');
      renderActions();
    } catch (err) { toast(said(err).message, 5000); }
    weekly.disabled = false;
    return;
  }
  const quiz = e.target.closest('[data-quiz], [data-cards]');
  if (quiz) {
    const S = window.CortexSchool;
    const x = dayExams[quiz.dataset.quiz ?? quiz.dataset.cards];
    const text = quiz.dataset.quiz ? S.quizPrompt(x, T.ymd(new Date())) : S.cardsPrompt(x, T.ymd(new Date()));
    if (q.value.trim() && q.value.trim() !== text) { toast(state.view === 'day' ? 'Ajoute d\'abord la tâche en cours, ou efface-la.' : 'Envoie d\'abord ta question en cours, ou efface-la.', 3500); return; }
    setView('chat');
    // the assistant still answers: the question waits in the box (send() would drop it)
    if (state.busy) { q.value = text; grow(); toast("L'assistant répond encore : ta demande t'attend dans la case.", 3500); return; }
    send(text);
    return;
  }
  const s = e.target.closest('[data-sync]');
  if (s) {
    s.disabled = true;
    s.textContent = 'Synchronisation…';
    try { await post('/api/accounts/sync', { id: s.dataset.sync }); } catch (err) { toast(said(err).message, 5000); s.disabled = false; s.textContent = 'Réessayer'; }
  }
});

// ---------- fiches de révision : la même révision que sur le PC (public/app/flashcards.js), au doigt ----------
// each answer is written in its note at once (POST /api/flashcards/review): leaving loses nothing
const F = window.CortexFlash;
const rv = { seq: 0, deck: null, name: '', cards: [], i: 0, shown: false, busy: false, counts: {}, error: null, loading: false };
const review = $('#review');
async function openReview(deck, name) {
  const seq = ++rv.seq;
  Object.assign(rv, { deck, name, cards: [], i: 0, shown: false, busy: false, counts: {}, error: null });
  closeConvs();
  log.hidden = true; day.hidden = true; notes.hidden = true; $('#f').hidden = true;
  review.hidden = false;
  openLayer('review', closeReview);
  $('#rtitle').textContent = name ? `Révision · ${name}` : 'Révision';
  await loadReview(seq);
}
async function loadReview(seq = rv.seq) {
  rv.loading = true;
  renderReview();
  try {
    const r = await getJson('/api/flashcards/session' + (rv.deck === null ? '' : '?deck=' + encodeURIComponent(rv.deck)), { headers: { 'X-Cortex': '1' } });
    if (seq !== rv.seq) return;
    Object.assign(rv, { cards: r.cards || [], i: 0, shown: false, error: null });
  } catch (e) {
    if (seq !== rv.seq || e.name === 'AbortError') return;
    rv.error = said(e).message;
  }
  rv.loading = false;
  renderReview();
}
function closeReview() {
  if (review.hidden) return;
  rv.seq++;
  review.hidden = true;
  dropLayer('review');
  $('#f').hidden = false;
  log.hidden = state.view !== 'chat';
  day.hidden = state.view !== 'day';
  notes.hidden = state.view !== 'notes';
  if (state.view === 'day') loadDay();
}
function renderReview() {
  const c = rv.loading || rv.error ? null : rv.cards[rv.i];
  const end = !c && !rv.loading;
  $('#rcard').hidden = end;
  $('#rend').hidden = !end;
  $('#rshow').hidden = !c || rv.shown;
  $('#rgrades').hidden = !c || !rv.shown;
  $('#rprog').textContent = c ? `${rv.i + 1} / ${rv.cards.length}` : '';
  if (rv.loading) { $('#rmeta').textContent = ''; $('#rq').innerHTML = '<p class="dnote">Chargement des fiches…</p>'; $('#ra').hidden = true; return; }
  if (end) {
    const done = Object.values(rv.counts).reduce((s, n) => s + n, 0);
    $('#rend').innerHTML = rv.error ? `<p>Les fiches ne se chargent pas : ${esc(rv.error)}</p><button type="button" data-rretry>Réessayer</button>`
      : done ? `<b>Terminé</b><p>${esc(F.summary(rv.counts))}</p><p class="dnote">Chaque fiche reviendra au bon moment : plus tôt celles que tu as trouvées difficiles.</p><button type="button" data-rdone>Retour à aujourd'hui</button>`
        : `<b>Rien à revoir</b><p class="dnote">Aucune fiche n'attend aujourd'hui${rv.name ? ' dans ce paquet' : ''}. Reviens demain !</p><button type="button" data-rdone>Retour à aujourd'hui</button>`;
    return;
  }
  $('#rmeta').innerHTML = `${esc(c.deckName || '')}${c.isNew ? ' · <span class="rnew">nouvelle</span>' : ''} · ${esc(c.note.split('/').pop())}`;
  $('#rq').innerHTML = F.toHtml(c.question);
  $('#ra').innerHTML = rv.shown ? F.toHtml(c.answer) : '';
  $('#ra').hidden = !rv.shown;
  $('#rgrades').innerHTML = F.GRADES.map((g) => `<button type="button" class="g-${g.id}" data-grade="${g.id}"${rv.busy ? ' disabled' : ''}><b>${esc(g.label)}</b><small>${esc(F.inDays(c.next[g.id]))}</small></button>`).join('');
}
function revealCard() {
  if (!rv.cards[rv.i] || rv.shown || rv.loading) return;
  rv.shown = true;
  renderReview();
}
async function answerCard(grade) {
  const c = rv.cards[rv.i];
  if (!c || !rv.shown || rv.busy) return;
  const seq = rv.seq;
  rv.busy = true;
  review.querySelectorAll('#rgrades button').forEach((b) => { b.disabled = true; });
  try {
    await post('/api/flashcards/review', { note: c.note, key: c.key, grade });
    if (seq !== rv.seq) return;
    rv.counts[grade] = (rv.counts[grade] || 0) + 1;
    rv.i++;
    rv.shown = false;
  } catch (err) {
    if (seq !== rv.seq) return;
    rv.busy = false;
    if (err.status === 409 && /en ligne/.test(err.message)) { toast(err.message, 5000); rv.i++; rv.shown = false; } // this card waits for its note
    else if (err.status === 409 || err.status === 404) { toast('Une fiche a changé entre-temps : les fiches du jour sont relues.', 4000); return loadReview(seq); }
    else toast(said(err).message, 5000);
  }
  rv.busy = false;
  renderReview();
}
// a touch on the card shows the answer too (the button « Voir la réponse » is what a screen reader says); a link of a
// card opens in another tab, never in place of the review
$('#rcard').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a) {
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener');
    return;
  }
  if (!e.target.closest('button')) revealCard();
});
$('#rshow').addEventListener('click', revealCard);
$('#rgrades').addEventListener('click', (e) => { const b = e.target.closest('[data-grade]'); if (b) answerCard(b.dataset.grade); });
$('#rend').addEventListener('click', (e) => {
  if (e.target.closest('[data-rretry]')) loadReview();
  if (e.target.closest('[data-rdone]')) closeReview();
});
$('#rclose').addEventListener('click', closeReview);

function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let ev;
    try { ev = JSON.parse(m.data); } catch { return; }
    if (ev.type === 'actions' && ev.chatId === state.chatId) { state.actions = ev.actions || []; renderActions(); }
    if ((ev.type === 'tasks' || ev.type === 'change' || ev.type === 'accounts') && state.view === 'day') { clearTimeout(listen.t); listen.t = setTimeout(loadDay, 300); }
    if ((ev.type === 'tasks' || ev.type === 'change') && state.view === 'notes') notesChanged(ev.ids);
  };
}

// ---------- conversations kept on the PC (lib/chats.js): the last one back when the page comes back, the list ----------
const BACK_MS = 6 * 3600e3; // a locked phone may reload the page: the conversation of the last hours comes back
const convs = $('#convs');
function remember() { store.set('cortexChat', JSON.stringify({ id: state.chatId, at: Date.now() })); }
const lastChat = () => { try { return JSON.parse(store.get('cortexChat') || 'null'); } catch { return null; } };
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7M10 11v5.5M14 11v5.5"/></svg>';
function turnHtml(t) {
  const steps = (t.steps || []).map((s) => `<div class="step${s.err ? ' err' : ''}">· ${esc(s.label)}${s.err ? ` : ${esc(s.err)}` : ''}</div>`).join('');
  const srcs = t.sources?.length ? `<div class="srcs">${t.sources.map((s) => (s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>` : `<span>${esc(s.label)}</span>`)).join('')}</div>` : '';
  const err = t.error ? `<div class="error">${esc(t.error)}</div>` : t.stopped && !t.a ? '<div class="error">Réponse arrêtée.</div>' : '';
  return `<div class="me">${esc(t.q)}</div><div class="bot"><div class="steps">${steps}</div><div class="body">${t.a ? render(t.a) : ''}${err}</div>${srcs}</div>`;
}
const dayTime = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const getJson = async (url, opts) => {
  const r = await fetch(url, opts);
  if (r.status === 401) { location.replace('/login.html'); throw Object.assign(new Error('login'), { name: 'AbortError' }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
};
async function openChat(id, { quiet = false } = {}) {
  // the one on screen: only back to it, its answer still coming and its cards untouched
  if (!quiet && id === state.chatId && log.querySelector('.me')) { if (state.view !== 'chat') setView('chat'); else closeConvs(); return true; }
  const was = state.chatId;
  let c;
  try { c = await getJson('/api/ai/chat?id=' + encodeURIComponent(id)); } catch (e) {
    if (quiet) store.set('cortexChat', ''); else if (e.name !== 'AbortError') toast(said(e).message, 4000);
    return false;
  }
  if (!c?.turns?.length) return false;
  // brought back by itself: never over what was done meanwhile (a question, ＋, the list opened)
  if (quiet && (state.busy || convState.open || state.chatId !== was || log.querySelector('.me'))) return false;
  if (state.ctrl) state.ctrl.abort();
  stopSpeaking();
  if (state.chatId !== id) post('/api/ai/reset', { chatId: state.chatId }).catch(() => {});
  state.chatId = id;
  state.actions = [];
  renderActions();
  // the cards it prepared and not yet validated, while Cortex keeps them
  getJson('/api/actions?chat=' + encodeURIComponent(id)).then((r) => { if (state.chatId === id) { state.actions = r.actions || []; renderActions(); } }).catch(() => {});
  // brought back by itself, the view stays as chosen (« Aujourd'hui » too): the conversation waits behind it
  if (!quiet) { if (state.view !== 'chat') setView('chat'); else closeConvs(); }
  log.setAttribute('aria-live', 'off'); // an old conversation is shown, not read aloud by a screen reader
  log.innerHTML = `<div class="resumed">Conversation commencée le ${esc(dayTime(c.created || c.updated))}</div>` + c.turns.map(turnHtml).join('');
  setTimeout(() => log.setAttribute('aria-live', 'polite'), 1000); // the next answers are read again
  stick(true);
  remember();
  return true;
}
const convState = { open: false, timer: null, del: null };
function closeConvs() {
  if (!convState.open) return;
  convState.open = false;
  convs.hidden = true;
  dropLayer('convs');
  $('#f').hidden = false;
  markTabs();
  log.hidden = state.view !== 'chat';
  day.hidden = state.view !== 'day';
  notes.hidden = state.view !== 'notes';
}
async function loadConvs() {
  const text = $('#cq').value.trim();
  const list = $('#clist');
  let r;
  try { r = await getJson('/api/ai/chats?q=' + encodeURIComponent(text)); } catch (e) { if (e.name !== 'AbortError') list.innerHTML = `<p class="dnote">${esc(said(e).message)}</p>`; return; }
  if ($('#cq').value.trim() !== text) return;
  const all = r.chats || [];
  list.innerHTML = all.length ? all.map((c) => `<div class="citem${c.id === state.chatId ? ' on' : ''}"><button type="button" class="open" data-open="${esc(c.id)}"><b>${esc(c.title)}</b>`
    + `<small>${esc(dayTime(c.updated))} · ${c.turns} ${c.turns > 1 ? 'questions' : 'question'}</small><span>${esc(c.preview)}</span></button>`
    + `<button type="button" class="del" data-del="${esc(c.id)}" aria-label="Supprimer la conversation « ${esc(c.title)} »">${TRASH}</button></div>`).join('')
    : `<p class="dnote">${text ? 'Aucune conversation ne contient ces mots.' : 'Pas encore de conversation gardée : tes échanges avec l\'assistant apparaîtront ici.'}</p>`;
}
function showConvs() {
  closeReview();
  convState.open = true;
  convState.del = null;
  log.hidden = true;
  day.hidden = true;
  notes.hidden = true;
  $('#f').hidden = true; // a question goes in a conversation: chosen first, or « ＋ »
  convs.hidden = false;
  openLayer('convs', closeConvs);
  markTabs();
  $('#cq').value = '';
  $('#clist').innerHTML = '<p class="dnote">Chargement…</p>';
  loadConvs();
}
$('#chats').addEventListener('click', () => (convState.open ? closeConvs() : showConvs()));
$('#cq').addEventListener('input', () => { clearTimeout(convState.timer); convState.timer = setTimeout(loadConvs, 250); });
$('#clist').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { await openChat(open.dataset.open); return; }
  const del = e.target.closest('[data-del]');
  if (!del) return;
  // a second tap confirms: deleted for good, on the PC (never in the folder of notes)
  if (convState.del !== del.dataset.del) {
    convState.del = del.dataset.del;
    del.classList.add('sure');
    del.textContent = 'Supprimer ?';
    setTimeout(() => { if (convState.del === del.dataset.del) { convState.del = null; del.classList.remove('sure'); del.innerHTML = TRASH; } }, 4000);
    return;
  }
  convState.del = null;
  try {
    // the one on screen still answering: stopped first, and not read aloud (the PC drops it too)
    if (del.dataset.del === state.chatId && state.busy) { state.ctrl?.abort(); stopSpeaking(); }
    await getJson('/api/ai/chat?id=' + encodeURIComponent(del.dataset.del), { method: 'DELETE', headers: { 'X-Cortex': '1' } });
    if (del.dataset.del === state.chatId) { state.chatId = newId(); state.actions = []; renderActions(); store.set('cortexChat', ''); empty(); }
    toast('Conversation supprimée');
    loadConvs();
  } catch (err) { if (err.name !== 'AbortError') toast(said(err).message, 4000); }
});
async function restoreChat() {
  const last = lastChat();
  if (!last?.id || Date.now() - (last.at || 0) > BACK_MS) return;
  await openChat(last.id, { quiet: true });
}

// ---------- Notes : chercher, lire, cocher une case, note rapide dans le journal du jour ----------
// Only what Cortex has already read on the PC comes here: a file « en ligne uniquement » stays where it is (no route
// that would read it is ever called), a PDF or a document shows its text, nothing is loaded from the internet.
const notes = $('#notes');
const nq = $('#nq');
const nlist = $('#nlist');
const nbody = $('#nbody');
const Review = window.CortexReview; // « Réviser ce document » (public/review.js)
const nrev = { st: null }; // where the note on screen stands for it (lib/review.js)
const nstate = { timer: null, mails: false, recent: false, seq: 0, read: 0, open: null, lines: [], busy: false, live: null, today: null, queries: [], qcache: new Map() };
const KIND = { pdf: 'PDF', mail: 'Mail', event: 'Agenda', drive: 'Google Drive', remote: 'Sur ton autre PC' };
const DOC_KIND = { docx: 'Word', doc: 'Word', odt: 'Texte', rtf: 'Texte', xlsx: 'Excel', xls: 'Excel', ods: 'Tableur', pptx: 'PowerPoint', ppt: 'PowerPoint', odp: 'Présentation', txt: 'Texte', csv: 'Tableau', png: 'Image', jpg: 'Image', jpeg: 'Image', webp: 'Image' }; // a picture: its text recognized on the PC (lib/ocr.js)
const kindLabel = (kind, id) => (kind === 'doc' ? DOC_KIND[(/\.(\w+)$/.exec(id) || [])[1]?.toLowerCase()] || 'Document' : KIND[kind] || '');
const folderOf = (id) => (String(id).includes('/') ? String(id).slice(0, String(id).lastIndexOf('/')) : '');
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const TICK = ''; // a task line's number travels through Markdown between these two private characters
const TICK_END = '';
const TICK_RE = new RegExp(`${TICK}(\\d+)${TICK_END}`);
const QMARK = '\uE002'; // an automatic list of the note: its number, alone on a line, between these two
const QMARK_END = '\uE003';

// an excerpt of the search, its words highlighted: every piece of text escaped, only <mark> is ours
function hiHtml(h) {
  let out = '';
  let at = 0;
  for (const [a, b] of h.ranges || []) {
    if (a < at || b > h.text.length) continue;
    out += esc(h.text.slice(at, a)) + '<mark>' + esc(h.text.slice(a, b)) + '</mark>';
    at = b;
  }
  return out + esc(h.text.slice(at));
}
function itemHtml(r, snippet) {
  const where = [kindLabel(r.kind || 'md', r.id), folderOf(r.id) || 'dossier de notes'].filter(Boolean).join(' · ');
  return `<button type="button" class="nitem" data-nid="${esc(r.id)}"><b>${esc(r.title || r.id.split('/').pop())}</b><small>${esc(where)}${r.when ? ' · ' + esc(r.when) : ''}</small>${snippet ? `<span>${snippet}</span>` : ''}</button>`;
}
// typed: what /api/search finds (notes, PDF, documents, mails, events); empty: the notes changed last
async function findNotes() {
  const text = nq.value.trim();
  const { mails, recent } = nstate;
  const seq = ++nstate.seq;
  let html;
  let head;
  try {
    if (text || mails) { // nothing typed with « Mails »: the last ones
      const found = await getJson('/api/search?hits=1&limit=30&q=' + encodeURIComponent(text) + (mails ? '&type=mail' : '') + (recent || !text ? '&sort=date' : ''));
      html = found.length ? found.map((r) => itemHtml(r.kind === 'mail' ? { ...r, when: dayTime(r.mtime) } : r, (r.hits || []).slice(0, 2).map(hiHtml).join(' '))).join('') : `<p class="dnote">${!text ? 'Aucun mail dans ton cerveau.' : mails ? 'Aucun mail ne contient ces mots.' : 'Rien ne contient ces mots dans ton cerveau.'}</p>`;
      head = !text ? 'Derniers mails' : found.length ? `${found.length}${found.length === 30 ? '+' : ''} résultat${found.length > 1 ? 's' : ''}` : 'Aucun résultat';
    } else {
      const r = await getJson('/api/notes?recent=30');
      html = r.notes.length ? r.notes.map((n) => itemHtml({ ...n, when: dayTime(n.mtime) })).join('') : '<p class="dnote">Pas encore de note : écris une note rapide en bas, elle ira dans ton journal du jour.</p>';
      head = 'Modifiées récemment';
    }
  } catch (e) {
    if (seq !== nstate.seq || e.name === 'AbortError') return;
    $('#nhead').textContent = text ? 'Recherche impossible' : 'Notes récentes indisponibles'; // not the count of the search before
    nlist.innerHTML = info('Cortex ne répond pas', said(e).message, ' <button type="button" data-nretry>Réessayer</button>');
    return;
  }
  if (seq !== nstate.seq) return; // a newer search is on its way
  $('#nhead').textContent = head;
  nlist.innerHTML = html;
}
const reading = () => !$('#nread').hidden;
function showList() {
  nstate.open = null;
  nstate.read++; // a note still loading does not come back over the list
  $('#nread').hidden = true;
  $('#nfind').hidden = false;
}
// the view comes on screen: the note being read stays; the list is drawn again (the notes may have changed)
function notesShown() {
  if (!reading()) findNotes();
}
// a note changed on the PC (or a task ticked): the one being read and the list follow
function notesChanged(ids) {
  clearTimeout(nstate.live);
  nstate.live = setTimeout(() => {
    if (!reading()) { if (!nq.value.trim()) findNotes(); return; }
    nstate.qcache.clear(); // the automatic lists are asked again
    if (nstate.open && !nstate.busy && (!ids || !ids.length || ids.includes(nstate.open.id) || nstate.queries.length)) openNoteView(nstate.open.id, { push: false, quiet: true });
  }, 400);
}

// ---------- a note, rendered like the assistant's answers (marked + DOMPurify + no remote content) ----------
const info = (title, text, extra = '') => `<div class="ninfo"><b>${esc(title)}</b>${esc(text)}${extra}</div>`;
// [[wiki links]] open in this view; an image of the brain (![[x.png]], ![](img/x.png)) is named here, then shown by
// noteImages through /api/note-image (never a file online only); an image of the internet is only named
const localImage = (src) => IMG.test(src) && !/\.svg$/i.test(src) && !/^[a-z][\w+.-]*:|^\/\/|\\/i.test(src);
function wikify(text) {
  return text.split(/(`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part
    .replace(/(!?)\[\[([^\]|#\n]+)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g, (_, bang, target, anchor, alias) => {
      target = target.trim();
      if (bang && IMG.test(target)) return `<span class="nimg"${localImage(target) ? ` data-img="${esc(target)}"` : ''}>Image : ${esc(target.split('/').pop())}</span>`;
      const label = alias ? alias.slice(1).trim() : target + (anchor || '');
      return `<a href="#" class="wl" data-wl="${esc(target)}">${bang ? '↳ ' : ''}${esc(label)}</a>`;
    })
    .replace(/!\[([^\]\n]*)\]\(\s*<?([^)\s>]*)[^)\n]*\)/g, (_, alt, src) => `<span class="nimg"${localImage(src) ? ` data-img="${esc(src)}"` : ''}>Image${alt.trim() ? ' : ' + esc(alt.trim()) : ''}</span>`))).join('');
}
// the images named by wikify, in the inert copy of the note: a picture that opens at full screen on a tap
function noteImages(box, id) {
  const own = box.ownerDocument;
  box.querySelectorAll('.nimg[data-img]').forEach((s) => {
    const b = own.createElement('button');
    b.type = 'button';
    b.className = 'nphoto';
    b.setAttribute('aria-label', 'Agrandir : ' + s.textContent);
    const img = own.createElement('img');
    img.alt = s.textContent;
    img.loading = 'lazy';
    img.src = '/api/note-image?from=' + encodeURIComponent(id) + '&src=' + encodeURIComponent(s.dataset.img);
    b.appendChild(img);
    s.replaceWith(b);
  });
}
// no tag or attribute that would fetch something by itself (a file of the brain by the routes that read files, which would
// download it if it is « en ligne uniquement », or an address of the internet): <table background>, <input src>…
const NOTE_FORBID = {
  FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'source', 'track', 'iframe', 'frame', 'object', 'embed', 'svg', 'math', 'style', 'link', 'form', 'button', 'textarea', 'select', 'image', 'meta', 'base'],
  FORBID_ATTR: ['style', 'background', 'src', 'srcset', 'poster', 'data', 'action', 'formaction', 'ping', 'lowsrc', 'dynsrc', 'longdesc', 'usemap'],
};
function noteHtml(n) {
  const lines = String(n.content || '').split(/\r?\n/);
  let start = 0;
  if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) start = end + 1; } // the properties are not shown
  const out = [];
  const queries = []; // the automatic lists (```dataview, ```tasks): a mark here, drawn by fillQueries
  let fence = ''; // the code block open: its fence
  for (let i = start; i < lines.length; i++) {
    let l = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    const lang = f && !fence ? /^\s*(?:`{3,}|~{3,})\s*(\w+)\s*$/.exec(l)?.[1] : null;
    const close = lang && CortexQuery.LANGS.includes(lang) ? lines.findIndex((x, j) => j > i && x.trim().startsWith(f[1])) : -1;
    if (close > 0) {
      queries.push({ lang, source: lines.slice(i + 1, close).join('\n') });
      out.push('', `${QMARK}${queries.length - 1}${QMARK_END}`, '');
      i = close;
      continue;
    }
    if (f && (!fence || f[1].startsWith(fence))) { fence = fence ? '' : f[1]; out.push(l); continue; }
    if (fence) { out.push(l); continue; }
    // a task the user may tick (lib/tasks.js: a note of the folder of notes): its line number goes with it
    if (n.tasks && T.parseLine(l)) l = l.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+)/, `$1${TICK}${i}${TICK_END}`);
    out.push(wikify(l));
  }
  if (fence) out.push(fence); // a text cut in a code block (a long note): closed
  // parsed in an inert document (a <template>): nothing in it loads, an <input type="image"> is gone before it is live
  const tpl = document.createElement('template');
  tpl.innerHTML = neutralizeRemote(DOMPurify.sanitize(marked.parse(out.join('\n')), NOTE_FORBID));
  const box = tpl.content;
  const own = box.ownerDocument;
  if (n.id) noteImages(box, n.id);
  box.querySelectorAll('p').forEach((para) => {
    const m = new RegExp(`^${QMARK}(\\d+)${QMARK_END}$`).exec(para.textContent.trim());
    if (!m || !queries[Number(m[1])]) return;
    const q = own.createElement('div');
    q.className = 'qbox';
    q.dataset.q = m[1];
    q.innerHTML = CortexQuery.html(null);
    para.replaceWith(q);
  });
  nstate.queries = queries;
  box.querySelectorAll('input').forEach((cb) => {
    if (cb.type !== 'checkbox') { cb.remove(); return; }
    const t = cb.nextSibling;
    const m = t && t.nodeType === 3 && TICK_RE.exec(t.data);
    const line = m ? Number(m[1]) : -1;
    const task = line >= 0 ? T.parseLine(lines[line]) : null;
    const tick = own.createElement('label'); // the box's touch area: 40 px around a 22 px square
    tick.className = 'tick';
    cb.replaceWith(tick);
    tick.appendChild(cb);
    if (task) {
      cb.removeAttribute('disabled');
      cb.dataset.line = String(line);
      cb.setAttribute('aria-label', task.text || 'Tâche');
    } else {
      cb.disabled = true; // in a plugged folder, a quote…: shown, not ticked from here
      tick.classList.add('off');
    }
  });
  const walk = own.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data.includes(TICK)) t.data = t.data.replace(new RegExp(`${TICK}\\d*${TICK_END}?`, 'g'), '');
  const gone = new Set((n.outgoing || []).filter((o) => !o.id).map((o) => o.target)); // links to a note that does not exist (yet)
  box.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (a.classList.contains('wl')) { if (gone.has(a.dataset.wl)) a.classList.add('miss'); return; }
    if (/^(https?:|mailto:|tel:)/i.test(href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; return; }
    if (href.startsWith('#')) { a.dataset.anchor = href.slice(1); return; } // a heading of this note: scrolled to, no new page
    if (/^[a-z][\w+.-]*:/i.test(href)) return;
    // [texte](autre note.md): another note of the brain, opened here
    let target = href.split('#')[0];
    try { target = decodeURIComponent(target); } catch { /* as written */ }
    a.classList.add('wl');
    a.dataset.wl = target.replace(/^\.?\//, '').replace(/\.md$/i, '');
    a.setAttribute('href', '#');
  });
  // boxes that are not the user's to tick from here (lib/tasks.js): a plugged folder, a template…
  const fixed = !n.tasks && box.querySelector('.tick.off') ? '<p class="dnote nfixed">Les cases de cette note ne se cochent pas d\'ici (dossier branché ou modèle) : ouvre-la sur le PC.</p>' : '';
  return fixed + (tpl.innerHTML.trim() || '<p class="dnote">Cette note est vide.</p>');
}
// the text Cortex read from a PDF (its pages) or a document; a mail, an event: their text
function textHtml(text, pdf) {
  if (!pdf) return `<div class="ntext">${esc(text)}</div>`;
  return String(text).split(/^--- page (\d+) ---$/m).map((part, i, all) => (i % 2 ? '' : (i ? `<h3 class="npage">Page ${esc(all[i - 1])}</h3>` : '') + (part.trim() ? `<div class="ntext">${esc(part.trim())}</div>` : ''))).join('');
}
// a mail (public/mail-view.js), its attachments by name: they are read on the PC
function mailHtml(n) {
  const att = n.mail?.att || [];
  return `<article class="mv mv-phone">${CortexMail.head(n.mail, n.content)}${att.length ? `<ul class="mv-files" aria-label="Pièces jointes">${att.map((a) => `<li>${esc(a.name)}</li>`).join('')}</ul>` : ''}${CortexMail.body(n.content, { subject: n.mail?.subject })}</article>`;
}
function bodyHtml(n) {
  const kind = n.kind || 'md';
  const onPc = 'Ouvre-le sur le PC.';
  if (n.textStatus === 'cloud') return info('Fichier « en ligne uniquement »', `Il est sur OneDrive ou Google Drive mais pas encore sur le PC : Cortex ne le télécharge pas depuis ton téléphone. ${onPc}`);
  if (n.textStatus === 'pending') return info('Lecture en cours', 'Cortex lit encore ce fichier sur le PC : réessaie dans un instant.', ' <button type="button" data-nreload>Réessayer</button>');
  const more = n.truncated ? '<p class="dnote">Le texte est long : la suite est dans Cortex sur le PC.</p>' : '';
  if (kind === 'md') return noteHtml(n) + more;
  if (kind === 'pdf' || kind === 'doc') {
    if (n.textStatus === 'ok' && n.content) return textHtml(n.content, kind === 'pdf') + more;
    if (n.textStatus === 'error') return info('Fichier illisible', `${n.textError ? n.textError + ' ' : ''}${onPc}`);
    return info('Pas de texte à afficher', `${kind === 'pdf' ? 'Ce PDF ne contient que des images (scanné ?).' : 'Cortex n\'a trouvé aucun texte dans ce fichier.'} ${onPc}`);
  }
  if (kind === 'mail') return mailHtml(n) + more;
  const link = kind === 'drive' && /^https:\/\//i.test(n.drive?.link || '') ? `<p><a class="nout" href="${esc(n.drive.link)}" target="_blank" rel="noopener noreferrer">Ouvrir dans Google Drive</a></p>` : '';
  return textHtml(n.content || '', false) + link + more;
}
const slug = (s) => String(s).toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const NO_JOURNAL = info('Pas encore de journal aujourd\'hui', 'Écris une note rapide dans la case du bas : elle crée ta note du jour.');
const missing = (id) => info('Note introuvable', `« ${id} » n'existe pas (encore) dans ton cerveau, ou elle a été déplacée.`);
async function openNoteView(id, { push = true, quiet = false, absent = false } = {}) {
  if (push) history.pushState({ note: id, under: layers.get('view')?.tok, depth: (history.state?.depth || 0) + 1, ...(absent ? { absent } : {}) }, '');
  const seq = ++nstate.read;
  $('#nfind').hidden = true;
  $('#nread').hidden = false;
  if (!quiet || absent) { $('#nrev').hidden = true; $('#nrevNote').hidden = true; nrev.st = null; } // « Réviser » comes back with this note's state
  if (!quiet) {
    $('#ntitle').textContent = String(id).split('/').pop();
    $('#nwhere').textContent = '';
    nbody.innerHTML = '<p class="dnote">Chargement…</p>';
  }
  // a link Cortex could not resolve, today's journal not written yet: not asked again
  if (absent) { nstate.open = null; nbody.dataset.id = id; nbody.innerHTML = absent === 'today' ? NO_JOURNAL : missing(id); return; }
  let n;
  try { n = await getJson('/api/note?text=1&id=' + encodeURIComponent(id)); } catch (e) {
    if (seq !== nstate.read || e.name === 'AbortError') return;
    nstate.open = null;
    nbody.dataset.id = id;
    $('#nrev').hidden = true; $('#nrevNote').hidden = true; nrev.st = null;
    nbody.innerHTML = e.status === 404 ? (id === nstate.today ? NO_JOURNAL : missing(id)) : info('Cette note ne se charge pas', said(e).message, ' <button type="button" data-nreload>Réessayer</button>');
    return;
  }
  if (seq !== nstate.read) return; // another note was asked for meanwhile
  const top = $('#nread').scrollTop;
  nstate.open = n;
  nstate.lines = String(n.content || '').split(/\r?\n/);
  nbody.dataset.id = n.id;
  $('#ntitle').textContent = n.title || n.id.split('/').pop();
  $('#nwhere').textContent = [kindLabel(n.kind || 'md', n.id), folderOf(n.id) || 'dossier de notes', n.mtime && n.kind !== 'event' && n.kind !== 'mail' ? 'modifiée ' + dayTime(n.mtime) : ''].filter(Boolean).join(' · ');
  nstate.queries = [];
  nbody.innerHTML = bodyHtml(n);
  if (n.kind === 'mail') CortexMail.wire(nbody, n.content);
  phoneReview(n, seq);
  fillQueries(n.id);
  if (quiet) $('#nread').scrollTop = top; // drawn again in place (a box ticked, a change on the PC)
  else { $('#nread').scrollTop = 0; $('#ntitle').focus({ preventScroll: true }); }
}
// « Réviser ce document », « Interroge-moi » (public/review.js): only when the PC already has its text (lib/review.js
// says where it stands); the recognition of a scan and « Lire ce fichier » are done on the PC, never from here
async function phoneReview(n, seq) {
  const hide = () => { nrev.st = null; $('#nrev').hidden = true; $('#nrevNote').hidden = true; };
  if (!['md', 'pdf', 'doc'].includes(n.kind || 'md')) { hide(); return; }
  let st = null;
  try { st = await getJson('/api/flashcards/document?id=' + encodeURIComponent(n.id)); } catch { /* no button */ }
  if (seq !== nstate.read) return; // another note meanwhile
  if (!st) { hide(); return; }
  nrev.st = st;
  $('#nrev').hidden = st.state !== 'ready';
  const say = Review.phoneNote(st);
  $('#nrevNote').hidden = !say;
  $('#nrevNote').textContent = say;
}
$('#nrev').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  const st = nrev.st;
  if (!b || !st || st.state !== 'ready') return;
  const text = b.id === 'nquiz' ? Review.quizPrompt(st) : Review.reviewPrompt(st);
  if (q.value.trim() && q.value.trim() !== text) { toast('Envoie d\'abord ta question en cours, ou efface-la.', 3500); return; }
  setView('chat');
  // the assistant still answers: the request waits in the box (send() would drop it)
  if (state.busy) { q.value = text; grow(); toast("L'assistant répond encore : ta demande t'attend dans la case.", 3500); return; }
  send(text);
});
// a link of the note: the note it points to, as Cortex resolved it from the note's own folder (else asked by its name)
nbody.addEventListener('click', (e) => {
  const ph = e.target.closest('.nphoto');
  if (ph) { showPhoto(ph.querySelector('img')); return; }
  const qa = e.target.closest('.qbox [data-qnote]');
  if (qa) { e.preventDefault(); openNoteView(qa.dataset.qnote); return; }
  const a = e.target.closest('a.wl');
  if (a) {
    e.preventDefault();
    const hit = (nstate.open?.outgoing || []).find((o) => o.target === a.dataset.wl);
    openNoteView(hit?.id || a.dataset.wl, { absent: Boolean(hit && !hit.id) });
    return;
  }
  // [voir](#Une section): its heading, in this page (no step in the history: « ‹ » and the back gesture stay right)
  const anchor = e.target.closest('a[data-anchor]');
  if (anchor) {
    e.preventDefault();
    let want = anchor.dataset.anchor;
    try { want = decodeURIComponent(want); } catch { /* as written */ }
    const h = [...nbody.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((x) => slug(x.textContent) === slug(want) || x.id === want);
    if (h) h.scrollIntoView({ block: 'start' });
    return;
  }
  if (e.target.closest('[data-nreload]')) openNoteView(nbody.dataset.id, { push: false });
});
// the automatic lists of the note (```dataview, ```tasks: lib/query.js), computed on the PC (POST /api/query: the
// notes it has already read) and drawn by public/query-view.js; kept until a change on the PC (notesChanged)
function fillQueries(from) {
  const seq = nstate.read;
  nbody.querySelectorAll('.qbox[data-q]').forEach(async (box) => {
    const q = nstate.queries[Number(box.dataset.q)];
    if (!q) return;
    const key = [q.lang, from, q.source].join('\u0000');
    let r = nstate.qcache.get(key);
    if (!r) {
      try { r = await post('/api/query', { lang: q.lang, source: q.source, from }); nstate.qcache.set(key, r); } catch (e) {
        if (e.status === 401) { location.replace('/login.html'); return; }
        r = { ok: false, message: said(e).message };
      }
    }
    if (seq !== nstate.read || !box.isConnected) return;
    box.qresult = r;
    box.innerHTML = CortexQuery.html(r, { tick: true, today: T.ymd(new Date()) });
  });
}
// a box ticked: the same route as « Aujourd'hui » (lib/tasks.js checks that the line has not changed meanwhile)
nbody.addEventListener('change', async (e) => {
  const qcb = e.target.closest('.qbox input[data-qtask]');
  if (qcb) { tickQuery(qcb); return; }
  const cb = e.target.closest('input[data-line]');
  const n = nstate.open;
  if (!cb || !n || nstate.busy) return;
  nstate.busy = true;
  nbody.querySelectorAll('input[data-line]').forEach((x) => { x.disabled = true; });
  const line = Number(cb.dataset.line);
  try {
    await post('/api/tasks/toggle', { note: n.id, line, raw: nstate.lines[line], done: cb.checked });
    toast(cb.checked ? 'Tâche cochée' : 'Tâche décochée', 1200);
  } catch (err) {
    if (err.status === 401) { location.replace('/login.html'); return; }
    toast(said(err).message, 5000);
  }
  nstate.busy = false;
  openNoteView(n.id, { push: false, quiet: true }); // the line as written now (its ✅ date), or as it is after a change on the PC
});
// a task of an automatic list: ticked in its own note
async function tickQuery(cb) {
  const box = cb.closest('.qbox');
  const t = CortexQuery.tasksOf(box.qresult)[Number(cb.dataset.qtask)];
  const n = nstate.open;
  if (!t || !n || nstate.busy) return;
  nstate.busy = true;
  nbody.querySelectorAll('input[data-line], input[data-qtask]').forEach((x) => { x.disabled = true; });
  try {
    await post('/api/tasks/toggle', { note: t.note, line: t.line, raw: t.raw, done: cb.checked });
    toast(cb.checked ? 'Tâche cochée' : 'Tâche décochée', 1200);
  } catch (err) {
    if (err.status === 401) { location.replace('/login.html'); return; }
    toast(said(err).message, 5000);
  }
  nstate.busy = false;
  nstate.qcache.clear();
  openNoteView(n.id, { push: false, quiet: true });
}
nlist.addEventListener('click', (e) => {
  const it = e.target.closest('[data-nid]');
  if (it) { openNoteView(it.dataset.nid); return; }
  if (e.target.closest('[data-nretry]')) findNotes();
});
for (const [sel, key] of [['#nmails', 'mails'], ['#nrecent', 'recent']]) {
  $(sel).addEventListener('click', () => {
    nstate[key] = !nstate[key];
    $(sel).setAttribute('aria-pressed', String(nstate[key]));
    clearTimeout(nstate.timer);
    findNotes();
  });
}
nq.addEventListener('input', () => { clearTimeout(nstate.timer); nstate.timer = setTimeout(findNotes, 250); });
nq.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(nstate.timer); findNotes(); nq.blur(); } });
// today on the PC (its clock dates the quick notes), not on the phone: another time zone, or around midnight
$('#ntoday').addEventListener('click', async () => {
  let r;
  try { r = await getJson('/api/capture'); } catch (e) {
    if (e.status === 401) { location.replace('/login.html'); return; }
    if (e.name !== 'AbortError') toast(said(e).message, 5000);
    return;
  }
  nstate.today = r.id;
  openNoteView(r.id, { absent: r.exists ? false : 'today' }); // not written yet: said, not asked for
});
// « ‹ » and the phone's own back gesture do the same: the page before (a note, the list)
$('#nback').addEventListener('click', () => { if (history.state?.note) history.back(); else showList(); });
window.addEventListener('popstate', (e) => {
  if (quietPop) { quietPop--; if (!quietPop) afterPop.splice(0).forEach((f) => f()); return; }
  // ce qui a été ouvert après l'entrée où l'on revient se ferme (le menu, la photo, le mode vocal, une vue…)
  const keep = e.state?.tok || e.state?.under; // a note read is inside the view « Notes » it was opened in
  const wasNotes = state.view === 'notes';
  for (const [name, l] of [...layers].reverse()) { if (l.tok === keep) break; layers.delete(name); l.close(); }
  const id = e.state?.note;
  // an entry left behind (a note read before going elsewhere, a view closed by its tab): skipped, one more step back
  const open = (tok) => [...layers.values()].some((l) => l.tok === tok);
  if ((id && (!wasNotes || (e.state.under && !open(e.state.under)))) || (e.state?.tok && !open(e.state.tok))) { history.back(); return; }
  if (id) { if (state.view !== 'notes') setView('notes'); openNoteView(id, { push: false, absent: e.state.absent || false }); } else if (reading()) showList();
});
if (!history.state) history.replaceState({ depth: 0 }, '');

// « Note rapide » : the text (typed, or dictated with the mic) goes under « ## Notes rapides » of today's note
const MAX_CAPTURE = 2000; // lib/capture.js: counted the same way, said before sending
async function capture(text) {
  text = String(text || '').trim();
  if (!text || state.capturing) return;
  const kept = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter(Boolean).join('\n');
  if (kept.length > MAX_CAPTURE) { toast(`Note rapide trop longue : ${MAX_CAPTURE} caractères au plus (${kept.length} ici). Écris le reste dans une note.`, 6000); return; }
  state.capturing = true;
  sendState();
  try {
    const r = await post('/api/capture', { text });
    q.value = '';
    grow();
    toast(`Noté à ${r.time} dans ton journal du jour`, 3000);
    journalWritten(r.id);
  } catch (e) {
    if (e.status === 401) { location.replace('/login.html'); return; }
    toast(said(e).message, 7000); // the text stays in the box
  } finally {
    state.capturing = false;
    sendState();
  }
}
// ---------- Lire plus tard : a link pasted in the box of the Notes view, the page kept in « Lire plus tard/ » (lib/read-later.js) ----------
// The PC fetches the page (never an address of its own network), writes it as a note and adds its line to the journal.
const isLink = (s) => /^https?:\/\/[^\s<>"]+$/i.test(String(s || '').trim());
function keepState() {
  const show = state.view === 'notes' && isLink(q.value);
  $('#keep').hidden = !show;
  $('#keepGo').disabled = $('#keepNote').disabled = Boolean(state.keeping || state.capturing);
  $('#keepGo').textContent = state.keeping ? 'Lecture de la page…' : 'Garder la page';
  $('#send').setAttribute('aria-label', show ? 'Garder la page' : BOX[state.view][3]);
}
async function keepPage(text) {
  const url = String(text || '').trim();
  if (!isLink(url) || state.keeping) return;
  state.keeping = true;
  sendState();
  try {
    const r = await post('/api/read-later', { url });
    q.value = '';
    grow();
    toast(`Page gardée dans « Lire plus tard » : ${r.title}`, 4000);
    if (r.journal) journalWritten(r.journal);
    else if (!reading() && !nq.value.trim()) findNotes();
  } catch (e) {
    if (e.status === 401) { location.replace('/login.html'); return; }
    toast(said(e).message, 7000); // the link stays in the box
  } finally {
    state.keeping = false;
    sendState();
  }
}
// shared from another app (Android, Cortex installed on the home screen: share_target of manifest.webmanifest): the link
// goes in the box of the Notes view, « Garder la page » proposed; nothing is fetched before the user's tap
function sharedLink() {
  const p = new URLSearchParams(location.search);
  if (!p.has('url') && !p.has('text')) return;
  history.replaceState(history.state, '', location.pathname); // a reload does not paste it again
  const found = [p.get('url'), ...String(p.get('text') || '').split(/\s+/)].map((x) => String(x || '').trim()).find(isLink);
  if (!found) return;
  if (state.view !== 'notes') setView('notes');
  q.value = found;
  grow();
  keepState();
}
$('#keepGo').addEventListener('click', () => keepPage(q.value));
$('#keepNote').addEventListener('click', () => capture(q.value)); // the link only, as a quick note

// a quick note or a photo just written: the journal on screen drawn again (created a moment ago or not), or the list
function journalWritten(id) {
  nstate.today = id;
  if (history.state?.note === id && history.state.absent) { const { absent, ...was } = history.state; history.replaceState(was, ''); } // it exists now
  if (reading() && nbody.dataset.id === id) openNoteView(id, { push: false, quiet: true });
  else if (!reading() && !nq.value.trim()) findNotes();
}

// ---------- Photo : un tableau, un polycopié, rangé avec le journal du jour (POST /api/capture/photo, lib/capture-photo.js) ----------
// Made smaller here first (2560 px, JPEG): fast on mobile data. Drawn on a canvas, turned upright by its EXIF
// orientation, and sent without any of its metadata (place, phone). The PC encodes it again anyway.
const PHOTO_SIDE = 2560;
const MAX_PHOTO = 15 * 1024 * 1024; // lib/capture-photo.js
const photos = { queue: [], busy: false, done: 0, total: 0 };
async function shrinkPhoto(file) {
  let pic = null;
  let url = null;
  try { pic = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    url = URL.createObjectURL(file); // a browser without this option: an <img> applies the orientation itself
    const img = new Image();
    img.src = url;
    try { await img.decode(); pic = img; } catch { pic = null; }
  }
  try {
    if (!pic) return file; // a format this browser does not draw (HEIC outside Safari): sent as it is, the PC says
    const w = pic.naturalWidth || pic.width;
    const h = pic.naturalHeight || pic.height;
    const k = Math.min(1, PHOTO_SIDE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // a transparent PNG: white, not black, in a JPEG
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(pic, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size ? blob : file;
  } finally {
    pic?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}
const dataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
// XMLHttpRequest, not fetch: the upload's progress
function uploadPhoto(data, caption, progress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/capture/photo');
    x.setRequestHeader('Content-Type', 'application/json');
    x.setRequestHeader('X-Cortex', '1');
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
    x.onload = () => {
      let j = {};
      try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) resolve(j);
      else reject(Object.assign(new Error(j.error || `Erreur ${x.status}`), { status: x.status }));
    };
    x.onerror = () => reject(new TypeError('Failed to fetch')); // said by CortexErrors: no network, the PC off
    x.send(JSON.stringify({ data, caption }));
  });
}
function photoStatus(text, part) {
  const box = $('#pup');
  box.hidden = !text;
  if (!text) return;
  $('#pupText').textContent = text;
  const bar = $('#pupBar');
  if (part == null) bar.removeAttribute('value'); else bar.value = Math.round(part * 100);
}
// the photos chosen (one from the camera, or several from the gallery): sent one after the other; the text of the box
// is the caption of the first one
function addPhotos(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  const caption = q.value.trim();
  const kept = caption.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter(Boolean).join('\n');
  if (kept.length > MAX_CAPTURE) { toast(`Légende trop longue : ${MAX_CAPTURE} caractères au plus (${kept.length} ici).`, 6000); return; }
  if (caption) { q.value = ''; grow(); }
  list.forEach((file, i) => photos.queue.push({ file, caption: i ? '' : caption }));
  photos.total += list.length;
  pumpPhotos();
}
async function pumpPhotos() {
  if (photos.busy) return;
  photos.busy = true;
  let item;
  while ((item = photos.queue.shift())) {
    const which = photos.total > 1 ? ` ${photos.done + 1} sur ${photos.total}` : '';
    try {
      photoStatus(`Préparation de la photo${which}…`, null);
      const blob = await shrinkPhoto(item.file);
      if (blob.size > MAX_PHOTO) throw new Error(`Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.`);
      const data = await dataUrl(blob);
      photoStatus(`Envoi de la photo${which}…`, 0);
      const r = await uploadPhoto(data, item.caption, (part) => photoStatus(`Envoi de la photo${which}… ${Math.round(part * 100)} %`, part));
      photos.done++;
      toast(photos.total > 1 ? `Photo ${photos.done} sur ${photos.total} ajoutée au journal du jour` : 'Photo ajoutée au journal du jour', 3000);
      journalWritten(r.id);
    } catch (e) {
      if (e.status === 401) { location.replace('/login.html'); return; }
      const left = photos.queue.length;
      photos.queue = [];
      if (item.caption && !q.value.trim()) { q.value = item.caption; grow(); } // the caption is not lost
      toast(said(e).message + (left ? ` ${left} autre${left > 1 ? 's' : ''} photo${left > 1 ? 's' : ''} non envoyée${left > 1 ? 's' : ''}.` : ''), 8000);
    }
  }
  photos.busy = false;
  photos.done = 0;
  photos.total = 0;
  photoStatus('');
}
for (const id of ['#camIn', '#galIn']) {
  $(id).addEventListener('change', (e) => { addPhotos(e.target.files); e.target.value = ''; }); // the same photo may be chosen again
}
$('#cam').addEventListener('click', () => $('#camIn').click());
$('#gal').addEventListener('click', () => $('#galIn').click());
// a photo of a note at full screen; a tap, « Fermer » or Échap closes it
function showPhoto(img) {
  if (!img || !img.complete || !img.naturalWidth) return; // not shown (online only, gone): nothing to enlarge
  const box = $('#nphoto');
  $('#nphotoImg').src = img.currentSrc || img.src;
  $('#nphotoImg').alt = img.alt;
  box.hidden = false;
  openLayer('photo', closePhoto);
  $('#nphotoClose').focus();
}
function closePhoto() { $('#nphoto').hidden = true; $('#nphotoImg').removeAttribute('src'); dropLayer('photo'); }
$('#nphoto').addEventListener('click', closePhoto);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#nphoto').hidden) closePhoto(); });
// an image the PC does not give (online only, not found): named, as before
nbody.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest('.nphoto')) return;
  const s = document.createElement('span');
  s.className = 'nimg';
  s.textContent = img.alt;
  img.closest('.nphoto').replaceWith(s);
}, true);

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

// ---------- mode vocal : une vraie conversation à voix haute, mains libres ----------
// Tu parles, Cortex envoie dès que tu te tais, lit sa réponse phrase par phrase pendant qu'elle arrive, puis réécoute.
// Toucher la bulle : t'écouter tout de suite (et couper la parole à Cortex), ou envoyer ce que tu as dit. Les
// échanges restent dans la conversation à l'écrit ; une carte préparée (mail, agenda…) attend ton doigt, jamais ta voix.
const vo = { open: false, cap: null, tick: 0, rec: null, heard: '', misses: 0, gen: 0, spoken: 0, until: 0, lock: null, watch: null, hands: store.get('cortexHands') !== '0' };
const vEl = $('#voice');
const PHASE = { idle: 'Touche pour parler', listen: "Je t'écoute…", think: 'Je réfléchis…', speak: 'Je réponds… touche pour me couper' };
const ORB = { idle: 'Parler', listen: "J'ai fini de parler", think: 'Annuler la question', speak: 'Couper la parole et parler' };
function vPhase(p, text) {
  vEl.dataset.phase = p;
  $('#vstate').textContent = text || PHASE[p];
  $('#vorb').setAttribute('aria-label', ORB[p]);
}
function vHands(on) {
  vo.hands = on;
  store.set('cortexHands', on ? '1' : '0');
  $('#vhands').setAttribute('aria-pressed', String(on));
  $('#vhands').textContent = on ? 'Mains libres : oui' : 'Mains libres : non';
  $('#vmode').textContent = on ? 'Mains libres : je réécoute après chaque réponse' : 'Touche la bulle pour chaque question';
}
function vLock() { if (vo.open && navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { vo.lock = l; }).catch(() => {}); }
const micOk = () => Boolean(vout.stt && window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
function openVoice() {
  if (!Rec && !micOk()) { toast('Le mode vocal a besoin de la reconnaissance de la parole : Chrome sur Android, Safari sur iPhone.', 5000); return; }
  if (vo.open) return;
  closeMenu();
  unlockVoice();
  if (state.view !== 'chat') setView('chat'); else closeConvs();
  vo.open = true;
  vo.misses = 0;
  vEl.hidden = false;
  openLayer('voice', closeVoice);
  $('#vyou').textContent = '';
  $('#vbot').innerHTML = '';
  $('#vcards').hidden = true;
  vLock();
  if (state.busy) { vPhase('think', 'Je finis la réponse en cours…'); return; }
  vListen();
}
function closeVoice() {
  if (!vo.open) return;
  vo.open = false;
  vo.gen++;
  clearInterval(vo.watch);
  if (vo.rec) { vo.rec.onend = null; try { vo.rec.abort(); } catch { /* déjà arrêtée */ } vo.rec = null; }
  capStop(false);
  micClose();
  stopSpeaking();
  vo.lock?.release().catch(() => {});
  vo.lock = null;
  vEl.hidden = true;
  dropLayer('voice');
  stick(true);
}
// ----- l'écoute par Whisper : le micro reste ouvert toute la conversation, la page repère quand tu parles puis quand
// tu te tais, et envoie l'enregistrement au serveur (lib/stt.js). Pendant que Cortex parle, rien n'est enregistré.
const mic = { stream: null, ctx: null, an: null, buf: null };
async function micOpen() {
  if (mic.stream?.active) { mic.ctx?.resume?.(); return; }
  mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const AC = window.AudioContext || window.webkitAudioContext;
  mic.ctx = new AC();
  mic.an = mic.ctx.createAnalyser();
  mic.an.fftSize = 1024;
  mic.ctx.createMediaStreamSource(mic.stream).connect(mic.an);
  mic.buf = new Float32Array(mic.an.fftSize);
  mic.ctx.resume?.();
}
function micClose() {
  for (const t of mic.stream?.getTracks() || []) t.stop();
  mic.ctx?.close?.().catch(() => {});
  Object.assign(mic, { stream: null, ctx: null, an: null, buf: null });
}
function micLevel() {
  if (!mic.an) return 0;
  mic.an.getFloatTimeDomainData(mic.buf);
  let sum = 0;
  for (const v of mic.buf) sum += v * v;
  return Math.sqrt(sum / mic.buf.length);
}
// arrêter l'enregistrement en cours : keep = l'envoyer pour la transcription, sinon le jeter
function capStop(keep) {
  clearInterval(vo.tick);
  $('#vorb').style.removeProperty('--lvl');
  const c = vo.cap;
  if (!c) return;
  vo.cap = null;
  c.keep = keep;
  try { c.rec.stop(); } catch { /* déjà arrêté */ }
}
const blobB64 = (blob) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(blob);
});
function vMiss(text) {
  if (vo.hands && ++vo.misses < 3) vListen(); else vPhase('idle', text);
}
async function vListenMic(gen) {
  try { await micOpen(); } catch (err) {
    if (gen !== vo.gen) return;
    vPhase('idle', err?.name === 'NotAllowedError' ? 'Autorise le micro pour Cortex (réglages du navigateur), puis touche la bulle.' : 'Micro indisponible. Touche pour réessayer.');
    return;
  }
  if (gen !== vo.gen || !vo.open || vo.cap) return;
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
  let rec;
  try { rec = new MediaRecorder(mic.stream, type ? { mimeType: type } : undefined); } catch { vPhase('idle', "Le téléphone refuse d'enregistrer. Touche pour réessayer."); return; }
  const chunks = [];
  const cap = { rec, keep: false, speech: false };
  vo.cap = cap;
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  rec.onstop = async () => {
    if (!cap.keep || gen !== vo.gen || !vo.open) return;
    if (!cap.speech) { vMiss("Je n'ai rien entendu. Touche pour parler."); return; }
    vPhase('think', 'Je t\'ai entendu, je transcris…');
    let text = '';
    try {
      const audio = await blobB64(new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' }));
      text = (await post('/api/stt', { audio })).text || '';
    } catch (err) {
      if (gen !== vo.gen) return;
      if (err.status === 503) { vout.stt = false; vPhase('idle', 'Reconnaissance du serveur indisponible : je passe à celle du téléphone. Touche pour parler.'); return; }
      vPhase('idle', `${said(err).message} Touche pour réessayer.`);
      return;
    }
    if (gen !== vo.gen || !vo.open) return;
    if (!text.trim()) { vMiss("Je n'ai pas compris. Touche pour répéter."); return; }
    $('#vyou').textContent = text;
    vAsk(text.trim());
  };
  try { rec.start(250); } catch {
    vo.cap = null;
    micClose(); // un micro coupé entre-temps : rouvert au prochain toucher
    vPhase('idle', 'Le micro s\'est coupé. Touche pour parler.');
    return;
  }
  vPhase('listen');
  $('#vyou').textContent = '';
  // le bruit de fond mesuré au début, puis : la parole = au-dessus du bruit plus de ~150 ms ; la fin = 1,2 s de silence
  const t0 = Date.now();
  let noise = 0;
  let samples = 0;
  let loud = 0;
  let last = 0;
  vo.tick = setInterval(() => {
    if (vo.cap !== cap) { clearInterval(vo.tick); return; }
    const lvl = micLevel();
    const now = Date.now();
    $('#vorb').style.setProperty('--lvl', String(Math.min(1, lvl * 12).toFixed(2)));
    if (!cap.speech && (now - t0 < 400 || lvl < noise * 1.5)) { noise = (noise * samples + lvl) / (samples + 1); samples = Math.min(samples + 1, 40); }
    const over = lvl > Math.max(0.012, noise * 2.6);
    if (over) { loud++; last = now; } else loud = 0;
    if (!cap.speech && loud >= 3 && now - t0 > 300) { cap.speech = true; vPhase('listen', "Je t'écoute… (je réponds quand tu te tais)"); }
    if (cap.speech && now - last > 1200) capStop(true);
    else if (!cap.speech && now - t0 > 20000) capStop(true); // personne ne parle : on s'arrête
    else if (now - t0 > 60000) capStop(true);
  }, 50);
}
function vListen() {
  if (!vo.open) return;
  stopSpeaking();
  clearInterval(vo.watch);
  const gen = ++vo.gen;
  if (micOk()) { if (!vo.cap) vListenMic(gen); return; }
  if (!Rec) { vPhase('idle', 'Reconnaissance de la parole indisponible.'); return; }
  if (vo.rec) return;
  const r = new Rec();
  vo.rec = r;
  r.lang = 'fr-FR';
  r.interimResults = true;
  r.continuous = false;
  vo.heard = '';
  let refused = false;
  r.onresult = (e) => {
    vo.heard = Array.from(e.results).map((x) => x[0].transcript).join('');
    $('#vyou').textContent = vo.heard;
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { refused = true; vPhase('idle', 'Touche la bulle pour parler (autorise le micro si le téléphone le demande).'); }
    else if (e.error === 'network') { refused = true; vPhase('idle', 'La reconnaissance de la parole a besoin d\'internet. Touche pour réessayer.'); }
  };
  r.onend = () => {
    vo.rec = null;
    if (!vo.open || refused) return;
    const text = vo.heard.trim();
    if (text) { vAsk(text); return; }
    // rien entendu : une seconde chance en mains libres, puis on attend un toucher
    if (vo.hands && ++vo.misses < 2) vListen(); else vPhase('idle', "Je n'ai rien entendu. Touche pour parler.");
  };
  vPhase('listen');
  $('#vyou').textContent = '';
  try { r.start(); } catch { vo.rec = null; vPhase('idle'); }
}
// la réponse lue pendant qu'elle arrive : chaque phrase finie part dans la file de la synthèse vocale
function vFeed(answer, final) {
  const rest = answer.slice(vo.spoken);
  const cut = speechCut(rest, final);
  if (!cut) return;
  vo.spoken += cut;
  vSay(speakable(rest.slice(0, cut)));
}
function vSay(text) {
  if (!text) return;
  // la durée attendue (~14 caractères par seconde, plus la préparation par le serveur) : une voix bloquée ne fige
  // pas la conversation
  vo.until = Math.max(vo.until || 0, Date.now()) + (vout.piper ? 4000 : 1500) + text.length * 72;
  speakText(text);
  if (vEl.dataset.phase === 'think') vPhase('speak');
}
async function vAsk(text) {
  vo.misses = 0;
  const gen = ++vo.gen;
  vo.spoken = 0;
  vo.until = 0;
  const toValidate = () => state.actions.filter((a) => !a.autoAt).length; // un mail qui part seul n'attend pas ton doigt
  const cards = toValidate();
  $('#vbot').innerHTML = '';
  $('#vcards').hidden = true;
  vPhase('think');
  const r = await send(text, { voice: { onText: (a) => { if (gen !== vo.gen) return; $('#vbot').innerHTML = render(a); $('#vbot').scrollTop = $('#vbot').scrollHeight; vFeed(a, false); } } });
  if (gen !== vo.gen || !vo.open) return;
  if (r?.answer) vFeed(r.answer, true);
  if (r?.error) { $('#vbot').textContent = r.error; vSay(r.error); }
  if (!r) { vPhase('idle', 'Une réponse est déjà en cours. Touche pour parler.'); return; }
  // la voix finie (vérifié à intervalles : la fin d'un énoncé n'est pas toujours signalée sur Android)
  let quiet = 0;
  clearInterval(vo.watch);
  vo.watch = setInterval(() => {
    if (gen !== vo.gen || !vo.open) { clearInterval(vo.watch); return; }
    let busy = talking();
    if (busy && Date.now() > (vo.until || 0) + 4000) { stopSpeaking(); busy = false; } // bloquée : on passe
    quiet = busy ? 0 : quiet + 1;
    if (quiet < 2) return;
    clearInterval(vo.watch);
    const added = toValidate() - cards;
    if (added > 0) {
      // une carte à valider : elle se valide au doigt, on s'arrête là
      $('#vcardsText').textContent = added > 1 ? `${added} cartes attendent ta validation.` : 'Une carte attend ta validation.';
      $('#vcards').hidden = false;
      vPhase('idle', 'Touche pour continuer à parler');
    } else if (vo.hands && !r.error) setTimeout(() => { if (gen === vo.gen && vo.open) vListen(); }, 350); // le haut-parleur libéré d'abord
    else vPhase('idle');
  }, 350);
}
$('#vorb').addEventListener('click', () => {
  unlockVoice();
  const p = vEl.dataset.phase;
  if (p === 'listen') { // envoyé tel quel
    if (vo.cap) { vo.cap.speech = true; capStop(true); return; }
    try { vo.rec?.stop(); } catch { /* déjà arrêtée */ }
    return;
  }
  if (p === 'think' && state.busy) state.ctrl?.abort();
  vo.misses = 0;
  vListen();
});
$('#vclose').addEventListener('click', closeVoice);
$('#vhands').addEventListener('click', () => vHands(!vo.hands));
$('#vtype').addEventListener('click', () => { closeVoice(); if (state.view !== 'chat') setView('chat'); q.focus(); });
$('#vcardsGo').addEventListener('click', closeVoice);
$('#talk').addEventListener('click', openVoice);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') vLock(); });
vHands(vo.hands);

// ---------- le navigateur du serveur, ouvert depuis une carte « Connexion » : au retour, la conversation reprend ----------
log.addEventListener('click', (e) => { if (e.target.closest('a[data-desk]')) { stopSpeaking(); remember(); } });
async function deskBack(aid, chat) {
  if (chat) await openChat(chat, { quiet: true });
  try {
    const r = await post('/api/actions/web', { id: aid });
    if (r.resume) send(r.resume);
  } catch (err) { toast(said(err).message, 5000); }
}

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
// ---------- le serveur verrouillé (redémarré) : ses comptes attendent le mot de passe, la session seule ne suffit pas ----------
async function checkLock() {
  let r = null;
  try { r = await getJson('/api/remote'); } catch { return; }
  $('#lockbar').hidden = r?.locked !== true;
}
$('#lockForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#lockErr').textContent = '';
  try {
    await post('/api/auth/login', { user: $('#lockUser').value.trim(), password: $('#lockPw').value });
    $('#lockPw').value = '';
    if ($('#lockKeep').checked) await post('/api/remote/keep', { on: true }).catch(() => {});
    await checkLock();
    if ($('#lockbar').hidden) toast('Cortex est déverrouillé : tes mails et agendas reprennent.');
  } catch (err) { $('#lockErr').textContent = said(err).message; }
});
checkLock();
setInterval(checkLock, 120000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkLock(); });

// ---------- ce que voit Cortex : notes, comptes, dossiers, synchronisations ----------
const seen = $('#seenBox');
const ago = (t) => {
  if (!t) return 'jamais';
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
};
async function seenShow() {
  const box = $('#seenBody');
  let r;
  try { r = await getJson('/api/sources'); } catch (err) { box.textContent = said(err).message; return; }
  const li = (cls, title, sub) => `<li class="${cls}">${title}${sub ? `<small>${sub}</small>` : ''}</li>`;
  const accs = r.accounts.map((a) => {
    const what = [a.mails != null ? `${a.mails} mails` : '', a.events != null ? `${a.events} événements` : '', a.files != null ? `${a.files} fichiers` : ''].filter(Boolean).join(' · ');
    return li(a.error ? 'bad' : '', `${esc(a.label)} <small>${esc(a.kind || '')}</small>`, `${what ? what + ' · ' : ''}mis à jour ${ago(a.lastSync)}${a.error ? ` · ⚠ ${esc(a.error)}` : ''}`);
  }).join('');
  const here = r.mounts.filter((x) => x.here); const away = r.mounts.filter((x) => !x.here);
  box.innerHTML = `
    ${r.locked ? '<div class="now">⚠ Verrouillé depuis son redémarrage : entre ton mot de passe dans le bandeau en haut pour que les comptes reprennent.</div>' : `<div class="now">${r.server ? 'Ton serveur' : 'Ce PC'} est ouvert et à jour.</div>`}
    <h3>Notes</h3><ul>${li('', `${r.notes} notes`, r.onedrive ? `copiées depuis OneDrive ${ago(r.onedrive.lastSync)}${r.onedrive.error ? ` · ⚠ ${esc(r.onedrive.error)}` : ''}` : '')}</ul>
    ${r.onedriveMount ? `<h3>Ton OneDrive</h3><ul>${li(r.onedriveMount.error ? 'bad' : '', r.onedriveMount.mounted ? 'Branché sur le serveur, en lecture seule' : 'Pas encore branché', r.onedriveMount.mounted ? `depuis ${ago(r.onedriveMount.since).replace('il y a ', '')} · un document est téléchargé quand Cortex le lit` : r.onedriveMount.error ? `⚠ ${esc(r.onedriveMount.error)}` : 'en attente du déverrouillage')}</ul>` : ''}
    <h3>Comptes</h3><ul>${accs || li('', 'Aucun compte branché')}</ul>
    <button type="button" class="seenlink" data-accounts>Ajouter ou reconnecter un compte (Gmail, Google, Outlook, iCloud)</button>
    <h3>Dossiers branchés</h3><ul>${here.map((x) => li('', esc(x.label), `${x.files} fichiers lus ici`)).join('')}${away.map((x) => li('away', esc(x.label), `sur ${esc(x.machine || 'un autre PC')} seulement : ${r.server ? 'le serveur ne le voit pas' : 'pas sur ce PC'}`)).join('') || (here.length ? '' : li('', 'Aucun'))}</ul>
    <h3>Lecture des mails (rendez-vous, tâches, dépenses)</h3><ul>${r.mailReading ? `<li class="toggle${r.mailReading.error ? ' bad' : ''}"><span>${
  r.mailReading.elsewhere ? "Faite par ton serveur, pas par ce PC" : r.mailReading.enabled ? `Faite ${r.server ? 'par ton serveur, toujours allumé' : 'par ce PC'}` : `Pas faite ${r.server ? 'par le serveur' : 'ici'}`}<small>${
  r.mailReading.enabled && !r.mailReading.elsewhere ? `dernière lecture ${ago(r.mailReading.lastRun)} · ${r.mailReading.seen} mails utiles lus${r.mailReading.error ? ` · ⚠ ${esc(r.mailReading.error)}` : ''}` : r.server ? 'Le serveur lira tes nouveaux mails, et tes PC arrêteront de le faire' : ''}</small></span>${
  r.server ? `<button type="button" data-mail="${r.mailReading.enabled ? 'off' : 'on'}">${r.mailReading.enabled ? 'Arrêter' : 'Confier au serveur'}</button>` : ''}</li>` : ''}</ul>
    ${r.keep !== undefined ? `<h3>Redémarrages du serveur</h3><ul><li class="toggle"><span>${r.keep ? 'Reste déverrouillé' : 'Se verrouille à chaque redémarrage'}<small>${r.keep
      ? 'Après une mise à jour ou une panne, tes comptes et mails repartent tout seuls. La clé des secrets est gardée sur le disque de la VM.'
      : 'Il faut ton mot de passe après chaque redémarrage, sinon mails et agendas s\'arrêtent. Les mises à jour automatiques attendent aussi. Plus sûr si quelqu\'un copiait le disque de la VM.'}</small></span><button type="button" data-keep="${r.keep ? 'off' : 'on'}">${r.keep ? 'Verrouiller' : 'Rester ouvert'}</button></li></ul>` : ''}
    ${r.server ? `<h3>Notifications</h3><ul><li class="toggle"><span id="pushState">…</span><button type="button" data-push hidden></button></li></ul>` : ''}
    ${r.backup ? `<h3>Sauvegardes</h3><ul>${li(r.backup.error ? 'bad' : r.backup.latest ? '' : 'off', r.backup.latest ? `Dernière : ${esc(r.backup.latest)} · ${r.backup.count} gardée${r.backup.count > 1 ? 's' : ''}` : 'Pas encore de sauvegarde',
    r.backup.error ? `⚠ ${esc(r.backup.error)}` : 'Chaque jour, chiffrée, dans ton OneDrive (dossier de notes, .cortex-serveur)')}</ul>` : ''}`;
  renderPush();
}
// les notifications du serveur (lib/push.js, public/sw.js) : ce téléphone abonné ou non
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushSub() { const reg = await navigator.serviceWorker.register('/sw.js'); return { reg, sub: await reg.pushManager.getSubscription() }; }
async function renderPush() {
  const st = $('#seenBody').querySelector('#pushState'); const btn = $('#seenBody').querySelector('[data-push]');
  if (!st || !btn) return;
  if (!pushOk()) {
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    st.innerHTML = `Pas disponibles dans ce navigateur<small>${ios ? 'Sur iPhone : Partager → « Sur l\'écran d\'accueil », puis ouvre Cortex depuis son icône et reviens ici.' : 'Ouvre Cortex dans Chrome ou installe-le sur l\'écran d\'accueil.'}</small>`;
    return;
  }
  let on = false;
  try { const { sub } = await pushSub(); on = Boolean(sub) && (await post('/api/push/state', { endpoint: sub.endpoint })).on; } catch { /* */ }
  st.innerHTML = on ? 'Activées sur ce téléphone<small>Rendez-vous ajoutés, cartes à valider, serveur verrouillé, compte en panne</small>'
    : `Désactivées<small>${Notification.permission === 'denied' ? 'Refusées dans les réglages du téléphone : autorise-les pour Cortex.' : 'Le serveur te prévient même quand Cortex est fermé'}</small>`;
  btn.hidden = false; btn.dataset.push = on ? 'off' : 'on'; btn.textContent = on ? 'Désactiver' : 'Activer';
}
async function setPush(on) {
  const { reg, sub } = await pushSub();
  if (!on) {
    if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    return;
  }
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications refusées : autorise-les pour Cortex dans les réglages.');
  const { key } = await getJson('/api/push');
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const s = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  await post('/api/push/subscribe', { subscription: s.toJSON(), label: /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'navigateur' });
  await post('/api/push/test', {}).catch(() => {});
}
$('#seenBody').addEventListener('click', async (e) => {
  const pb = e.target.closest('button[data-push]');
  if (pb) {
    pb.disabled = true;
    try { await setPush(pb.dataset.push === 'on'); } catch (err) { toast(err.message); }
    pb.disabled = false;
    renderPush();
    return;
  }
  if (e.target.closest('[data-accounts]')) { try { sessionStorage.setItem('cortexFull', '1'); } catch { /* */ } location.href = '/#comptes'; return; }
  const b = e.target.closest('button[data-mail], button[data-keep]');
  if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.mail) await post('/api/deduce/enable', { enabled: b.dataset.mail === 'on' });
    else await post('/api/remote/keep', { on: b.dataset.keep === 'on' });
  } catch (err) { toast(said(err).message, 4000); }
  seenShow();
});
function seenOpen() { closeMenu(); seen.hidden = false; openLayer('seen', seenClose); seenShow(); }
function seenClose() { if (seen.hidden) return; seen.hidden = true; dropLayer('seen'); }
$('#seeing').addEventListener('click', seenOpen);
// plusieurs personnes sur ce serveur (lib/hub.js) : qui est connecté, et changer
fetch('/hub/me').then((r) => (r.status === 200 ? r.json() : null)).then((me) => {
  if (!me) return;
  const b = $('#hubSwitch');
  b.hidden = false;
  b.lastElementChild.textContent = `Changer de personne (${me.label})`;
  b.addEventListener('click', () => { location.href = '/hub/switch'; });
}).catch(() => {});
$('#seenClose').addEventListener('click', seenClose);
seen.addEventListener('click', (e) => { if (e.target === seen) seenClose(); });

// ---------- le carnet de santé (GET /api/health, lib/health.js, public/health-view.js) : ce qui marche, ce qui est
// à réparer ; ouvert aussi par la notification « Cortex a besoin de toi » (/m.html#sante). Un compte se répare sur la
// page complète (comme « Ajouter ou reconnecter un compte ») ; « Réessayer » relance sa synchro d'ici.
const healthBox = $('#healthBox');
async function healthShow() {
  $('#healthList').innerHTML = '<p class="health-empty">Chargement…</p>';
  try {
    const r = await getJson('/api/health');
    $('#healthSum').textContent = window.CortexHealth.summary(r.items);
    $('#healthList').innerHTML = window.CortexHealth.html(r.items);
  } catch (e) { $('#healthSum').textContent = ''; $('#healthList').innerHTML = `<p class="health-empty">${esc(e.message)}</p>`; }
}
function healthOpen() { closeMenu(); healthBox.hidden = false; openLayer('health', healthClose); healthShow(); }
function healthClose() { if (healthBox.hidden) return; healthBox.hidden = true; dropLayer('health'); }
$('#healthBtn').addEventListener('click', healthOpen);
$('#healthClose').addEventListener('click', healthClose);
healthBox.addEventListener('click', async (e) => {
  if (e.target === healthBox) return healthClose();
  const b = e.target.closest('[data-health-act]');
  if (!b) return;
  const act = b.dataset.healthAct;
  if (act === 'tidy') {
    if (!window.confirm(window.CortexHealth.TIDY_ASK)) return;
    b.disabled = true;
    try { toast(window.CortexHealth.tidied(await post('/api/health/tidy', {})), 4000); await healthShow(); } catch (err) { toast(err.message); b.disabled = false; }
    return;
  }
  if (act === 'claude') return toast('Reconnecte Claude depuis ton PC (panneau de l\'assistant).', 4000);
  if (act === 'sync') {
    b.disabled = true;
    try { await post('/api/accounts/sync', { id: b.dataset.id.replace(/^account:/, '') }); await healthShow(); } catch (err) { toast(err.message); b.disabled = false; }
    return;
  }
  try { sessionStorage.setItem('cortexFull', '1'); } catch { /* */ }
  location.href = '/#comptes';
});
// la page déjà ouverte reçoit #sante sans se recharger (notification touchée) : hashchange
function healthFromHash() { if (location.hash !== '#sante') return; history.replaceState(history.state, '', location.pathname + location.search); healthOpen(); }
healthFromHash();
window.addEventListener('hashchange', healthFromHash);

// ---------- la voix de Cortex : la voix du serveur (Piper) ou la voix « narrateur » (ElevenLabs, ta clé) ----------
const vset = $('#vsetBox');
async function vsetShow() {
  $('#vsetErr').textContent = '';
  $('#vsetKey').value = '';
  let r = null;
  try { r = await getJson('/api/voice'); } catch { /* serveur ancien */ }
  $('#vsetNow').textContent = r?.voice === 'elevenlabs' ? 'Voix actuelle : Brian (ElevenLabs).' : 'Voix actuelle : la voix d\'homme du serveur (Piper, rien ne sort de ton serveur).';
  $('#vsetPiper').hidden = r?.voice !== 'elevenlabs' || r?.fromEnv;
}
function vsetOpen() { closeMenu(); vset.hidden = false; openLayer('voiceset', vsetClose); vsetShow(); }
function vsetClose() { if (vset.hidden) return; vset.hidden = true; dropLayer('voiceset'); }
const sample = () => { unlockVoice(); stopSpeaking(); checkPiper().then(() => speakText("Salut, c'est Cortex. Voilà comment je parle.")); };
$('#voiceset').addEventListener('click', vsetOpen);
$('#vsetClose').addEventListener('click', vsetClose);
vset.addEventListener('click', (e) => { if (e.target === vset) vsetClose(); });
$('#vsetHear').addEventListener('click', sample);
$('#vsetSave').addEventListener('click', async () => {
  const key = $('#vsetKey').value.trim();
  if (!key) { $('#vsetErr').textContent = 'Colle d\'abord ta clé ElevenLabs.'; return; }
  const b = $('#vsetSave');
  b.disabled = true;
  b.textContent = 'J\'essaie…';
  try {
    await post('/api/voice', { key });
    $('#vsetKey').value = '';
    toast('Voix « narrateur » activée.');
    await vsetShow();
    sample();
  } catch (err) { $('#vsetErr').textContent = said(err).message; } finally { b.disabled = false; b.textContent = 'Essayer et garder'; }
});
$('#vsetPiper').addEventListener('click', async () => {
  try { await post('/api/voice', { key: '' }); toast('Retour à la voix du serveur.'); await vsetShow(); sample(); } catch (err) { $('#vsetErr').textContent = said(err).message; }
});

$('#full').addEventListener('click', () => { closeMenu(); try { sessionStorage.setItem('cortexFull', '1'); } catch { /* sans stockage : la page complète renverra ici */ } location.href = '/'; });
if (!Rec) $('#mic').title = 'Dictée : utilise le micro du clavier';
setSpeak(state.speak);
checkPiper();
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
