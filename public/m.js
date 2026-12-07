// Cortex sur téléphone : l'assistant seul, à l'écrit ou à la voix (dictée du navigateur, réponse lue à
// voix haute). Même serveur, même assistant et mêmes cartes d'action que la version complète.
'use strict';
const { parseEvents, speakable, pickVoice } = window.CortexVoice;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };

const state = { chatId: newId(), busy: false, ctrl: null, speak: store.get('cortexSpeak') === '1', actions: [], view: store.get('cortexView') === 'day' ? 'day' : 'chat' };
const log = $('#log');
const q = $('#q');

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
    if (heard.trim() && q.value.trim()) submit(q.value); // parlé = envoyé, comme un assistant vocal
  };
  $('#mic').classList.add('live');
  rec.start();
}

// ---------- discussion ----------
function grow() { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 140) + 'px'; }

async function send(text, { retry = false } = {}) {
  text = String(text || '').trim();
  if (!text || state.busy) return;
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
  $('#send').disabled = true;
  state.ctrl = new AbortController();
  remember(); // known before its answer: a page discarded meanwhile (phone locked) finds it again
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: state.chatId, text, context: {}, useProfile: true, mode: 'chat', retry }),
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
    say(answer);
  } catch (e) {
    // cut off: asked again only if nothing was written yet
    if (e.name !== 'AbortError') body.innerHTML = `<div class="error">${esc(said(e).message)}${wrote ? ' ' + esc(window.CortexErrors.WROTE) : ' <button type="button" class="again">Réessayer</button>'}</div>`;
  } finally {
    state.busy = false;
    $('#send').disabled = false;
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
    const once = a.current.recurring && !a.blocked;
    return `${open}<div class="k">${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'}</div><b>${esc(a.current.title)}</b> · ${esc(when(a.current.start))}${renamed}${moved}${place}${once ? '<div>Il se répète : seule cette fois change.</div>' : ''}${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? (once ? 'Supprimer cette fois' : 'Supprimer') : (once ? 'Modifier cette fois' : 'Modifier')}</button>`}${ignore}</div></div>`;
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
      ${a.unknown && a.unknown.length ? `<div class="warn">⚠ Jamais vu dans tes mails : ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${blocked}
      <div class="row">${a.canSend ? '<button data-act="send" class="go">Envoyer</button><button data-act="draft">Brouillon</button>' : ''}<button data-act="copy">Copier</button>${ignore}</div></div>`;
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
function renderActions() {
  // une carte en train de compter avant l'envoi reste en place
  const counting = new Map([...log.querySelectorAll('.card[data-sending]')].map((c) => [c.dataset.aid, c]));
  log.querySelectorAll('.card').forEach((c) => { if (!counting.has(c.dataset.aid) || !state.actions.some((a) => a.id === c.dataset.aid)) c.remove(); });
  log.insertAdjacentHTML('beforeend', allBarHtml());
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
      toast(said(err).message, 6000);
    }
  }, 1000);
}
log.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-q]');
  if (chip) return send(chip.dataset.q);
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
const lessonsOpen = new Set(); // the days whose lessons are shown, kept when the view is drawn again
const submit = (text) => (state.view === 'day' ? addTask(text) : send(text));
function setView(v) {
  closeConvs();
  closeReview();
  state.view = v === 'day' ? 'day' : 'chat';
  store.set('cortexView', state.view);
  const on = state.view === 'day';
  day.hidden = !on;
  log.hidden = on;
  $('#today').classList.toggle('on', on);
  $('#today').setAttribute('aria-pressed', String(on));
  q.placeholder = on ? 'Ajouter une tâche…' : 'Demande à ton cerveau…';
  q.setAttribute('aria-label', on ? 'Nouvelle tâche' : 'Ta question');
  $('#send').textContent = on ? '＋' : '↑';
  $('#send').setAttribute('aria-label', on ? 'Ajouter la tâche' : 'Envoyer');
  $('#mic').setAttribute('aria-label', on ? 'Dicter une tâche' : 'Dicter ta question');
  if (on) { if (!day.innerHTML) day.innerHTML = '<p class="dnote">Chargement…</p>'; loadDay(); }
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
async function loadDay() {
  const td = T.ymd(new Date());
  let d;
  const accounts = fetch('/api/accounts', { headers: { 'X-Cortex': '1' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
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
  let html = `<h2>${esc(now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>`;
  const dueToday = open.filter((t) => t.due === td).length;
  const ferie = holidays.get(td);
  html += `<p class="sum">${ferie ? `<span class="hol">Férié · ${esc(ferie)}</span> · ` : ''}${[late.length ? `${late.length} en retard` : '', dueToday ? `${dueToday} à faire aujourd'hui` : ''].filter(Boolean).join(' · ') || (open.length ? `${open.length} tâche${open.length > 1 ? 's' : ''} en attente` : 'Rien à faire pour l\'instant')}</p>`;
  html += warnings(await accounts);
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
  if (dayDecks.length) {
    html += `<h3>Révisions</h3><p class="dnote fcsum">${esc(F.countText(fc.due + fc.fresh))}</p>` + dayDecks.map((k, i) => `<div class="drow fcd"><span class="tx">${esc(k.name)}<small>${esc(F.deckLine(k))}</small></span>`
      + `<button type="button" data-deck="${i}"${k.due + k.fresh ? '' : ' disabled'}>Réviser</button></div>`).join('');
  }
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
}
async function addTask(text) {
  text = String(text || '').trim();
  if (!text || state.adding) return;
  state.adding = true;
  try {
    const { task } = await post('/api/tasks', { quick: text });
    q.value = ''; grow();
    toast(`Ajouté dans ${task.noteTitle || task.note}${task.subject ? ' · ' + task.subject : ''}${task.due ? ' · ' + T.dueLabel(task.due).toLowerCase() : ''}`, 3200);
    loadDay();
  } catch (e) { toast(said(e).message, 5000); }
  state.adding = false;
}
day.addEventListener('change', async (e) => {
  const t = dayRows[e.target.dataset?.i];
  if (!t) return;
  e.target.closest('.drow').classList.toggle('done', e.target.checked);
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
  log.hidden = true; day.hidden = true; $('#f').hidden = true;
  review.hidden = false;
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
  $('#f').hidden = false;
  log.hidden = state.view === 'day';
  day.hidden = state.view !== 'day';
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
  if (!quiet && id === state.chatId && log.querySelector('.me')) { if (state.view === 'day') setView('chat'); else closeConvs(); return true; }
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
  if (!quiet) { if (state.view === 'day') setView('chat'); else closeConvs(); }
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
  $('#f').hidden = false;
  $('#chats').classList.remove('on');
  $('#chats').setAttribute('aria-pressed', 'false');
  log.hidden = state.view === 'day';
  day.hidden = state.view !== 'day';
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
  $('#f').hidden = true; // a question goes in a conversation: chosen first, or « ＋ »
  convs.hidden = false;
  $('#chats').classList.add('on');
  $('#chats').setAttribute('aria-pressed', 'true');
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

// ---------- boutons ----------
$('#f').addEventListener('submit', (e) => { e.preventDefault(); submit(q.value); });
q.addEventListener('input', grow);
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); submit(q.value); } });
$('#today').addEventListener('click', () => setView(state.view === 'day' ? 'chat' : 'day'));
$('#mic').addEventListener('click', startMic);
$('#speak').addEventListener('click', () => { unlockVoice(); setSpeak(!state.speak); toast(state.speak ? 'Les réponses seront lues à voix haute' : 'Lecture à voix haute coupée'); });
$('#new').addEventListener('click', () => {
  if (state.ctrl) state.ctrl.abort();
  stopSpeaking();
  fetch('/api/ai/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ chatId: state.chatId }) }).catch(() => {});
  state.chatId = newId();
  state.actions = [];
  renderActions();
  store.set('cortexChat', ''); // the one left stays in « Conversations »
  if (state.view === 'day') setView('chat'); else closeConvs();
  empty();
});
$('#full').addEventListener('click', () => { store.set('cortexFull', '1'); location.href = '/'; });
if (!Rec) $('#mic').title = 'Dictée : utilise le micro du clavier';
setSpeak(state.speak);
empty();
setView(state.view);
listen();
restoreChat();
