// Cortex sur téléphone : l'assistant, à l'écrit ou à la dictée ; sa réponse lue à voix haute, ses cartes d'action, les
// conversations gardées.
'use strict';
registerScreen('chat', {
  el: log, title: 'Assistant', box: ['Demande à l\'assistant', 'Ta question', 'Envoyer', 'Dicter ta question'],
  again: () => { if (!convs.hidden) closeConvs(); else stick(true); },
});
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.9 5.4 4.1 8.6 9.5 9.5-5.4.9-8.6 4.1-9.5 9.5-.9-5.4-4.1-8.6-9.5-9.5 5.4-.9 8.6-4.1 9.5-9.5z"/></svg>';
function empty() {
  log.innerHTML = `<div class="empty"><button type="button" class="vgo c-seyes c-on-ink" data-voice>${STAR}<span><b>Parler avec Cortex</b>Mains libres, il te répond à voix haute</span></button>
    <div class="chips">
      <button type="button" data-q="Qu'est-ce que je dois faire avant vendredi ?">Qu'est-ce que je dois faire avant vendredi ?</button>
      <button type="button" data-q="Résume les mails de cette semaine">Résume les mails de cette semaine</button>
      <button type="button" data-q="Prépare un mail pour décaler mon prochain rendez-vous">Prépare un mail pour décaler mon prochain rendez-vous</button>
    </div><div class="recent" hidden></div></div>`;
  recentChats();
}
// une demande faite depuis un autre écran (réviser une note, « Interroge-moi »)
// « Demander » d'un mail : les questions portent sur lui jusqu'à ×, ou une autre conversation
function aboutMail(m) {
  state.about = m;
  $('#aboutText').textContent = m ? m.title : '';
  drawBox();
}
$('#aboutX').addEventListener('click', () => { aboutMail(null); q.focus(); });
function askHere(text) {
  goScreen('chat');
  if (q.value.trim() && q.value.trim() !== text) { toast('Envoie d\'abord ta question en cours, ou efface-la.', 3500); return; }
  // the assistant still answers: the question waits in the box (send() would drop it)
  if (state.busy) { q.value = text; grow(); toast("L'assistant répond encore : ta demande t'attend dans la case.", 3500); return; }
  send(text);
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
  $('#speak').checked = on;
  if (!on) stopSpeaking();
}
// la voix de Cortex : celle du serveur (lib/tts.js) si elle est là, sinon celle du téléphone (public/voice-mode.js)
const vout = window.CortexTalk.voiceOut();
const stopSpeaking = () => vout.stop();
const unlockVoice = () => vout.unlock();
function say(md) {
  if (!state.speak) return;
  const text = speakable(md);
  if (!text) return;
  stopSpeaking();
  vout.say(text);
}

// ---------- voix : dictée ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null; // { btn, r, drop } : une dictée à la fois
let autoMic = false; // ouverte par le raccourci Siri, sans geste : un refus du navigateur demande juste de toucher le micro
// btn : son micro ; text : ce qui est déjà tapé ; show(texte) pendant qu'il entend ; done(texte) quand il a fini
function dictate(btn, text, show, done) {
  unlockVoice();
  stopSpeaking();
  if (!Rec) { toast('Dictée indisponible ici : utilise le micro du clavier.'); return false; }
  if (rec) { rec.r.stop(); return true; }
  const r = new Rec();
  const mine = { btn, r, drop: false };
  r.lang = 'fr-FR';
  r.interimResults = true;
  r.continuous = false;
  const before = text ? text.replace(/\s*$/, ' ') : '';
  let heard = '';
  r.onresult = (e) => {
    if (mine.drop) return;
    heard = Array.from(e.results).map((x) => x[0].transcript).join('');
    show(before + heard);
  };
  r.onerror = (e) => {
    if (e.error === 'network' || e.error === 'audio-capture') { toast(e.error === 'network' ? 'La dictée du téléphone a besoin d\'Internet.' : 'Le micro est pris par une autre appli.', 4000); return; }
    if (e.error !== 'not-allowed' && e.error !== 'service-not-allowed') return;
    toast(autoMic ? 'Touche le micro pour parler.' : "Autorise le micro pour Cortex dans les réglages du navigateur.", 4000);
  };
  r.onend = () => {
    if (rec === mine) rec = null;
    autoMic = false;
    btn.classList.remove('live');
    if (!mine.drop && heard.trim()) done(before + heard);
  };
  rec = mine;
  btn.classList.add('live');
  r.start();
  return true;
}
// l'écran ou la feuille change : ce qui est encore dit n'écrit plus rien
function stopMic() { if (rec) { rec.drop = true; rec.r.stop(); } }
// la case du bas : parlé = envoyé, comme un assistant vocal
function startMic() {
  if (!dictate($('#mic'), q.value, (t) => { q.value = t; grow(); }, () => { if (q.value.trim()) submit(q.value); })) q.focus();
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
      body: JSON.stringify({ chatId: state.chatId, text, context: { ...(voice ? { voice: true } : {}), ...(state.about ? { note: state.about.id } : {}) }, useProfile: true, mode: 'chat', retry }),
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
          voice?.onStep(ev.label);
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
  const drop = () => { if (bot.previousElementSibling?.classList.contains('me')) bot.previousElementSibling.remove(); bot.remove(); };
  bot.querySelector('.again')?.addEventListener('click', () => {
    if (state.busy) { toast('Attends la fin de la réponse en cours.'); return; }
    drop();
    send(text, { retry: true }); // the PC replaces the failed answer it kept, as here
  });
  // again: the voice asks the same question once more (never after something was written)
  return { answer, error: body.querySelector('.error')?.textContent.replace(/\s*Réessayer$/, '') || '', again: !wrote && (bot.querySelector('.again') || !answer.trim()) ? drop : null };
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
// ---------- conversations kept on the PC (lib/chats.js): the last one back when the page comes back, the list ----------
const BACK_MS = 6 * 3600e3; // a locked phone may reload the page: the conversation of the last hours comes back
const convs = $('#convs');
// busy : une réponse est en cours (la page rouverte à ce moment-là montre l'assistant : boot.js)
function remember() { store.set('cortexChat', JSON.stringify({ id: state.chatId, at: Date.now(), ...(state.busy ? { busy: true } : {}) })); }
const lastChat = () => { try { return JSON.parse(store.get('cortexChat') || 'null'); } catch { return null; } };
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7M10 11v5.5M14 11v5.5"/></svg>';
function turnHtml(t) {
  const steps = (t.steps || []).map((s) => `<div class="step${s.err ? ' err' : ''}">· ${esc(s.label)}${s.err ? ` : ${esc(s.err)}` : ''}</div>`).join('');
  const srcs = t.sources?.length ? `<div class="srcs">${t.sources.map((s) => (s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>` : `<span>${esc(s.label)}</span>`)).join('')}</div>` : '';
  const err = t.error ? `<div class="error">${esc(t.error)}</div>` : t.stopped && !t.a ? '<div class="error">Réponse arrêtée.</div>' : '';
  return `<div class="me">${esc(t.q)}</div><div class="bot"><div class="steps">${steps}</div><div class="body">${t.a ? render(t.a) : ''}${err}</div>${srcs}</div>`;
}
const dayTime = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function openChat(id, { quiet = false } = {}) {
  // the one on screen: only back to it, its answer still coming and its cards untouched
  if (!quiet && id === state.chatId && log.querySelector('.me')) { goScreen('chat'); return true; }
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
  aboutMail(null);
  state.actions = [];
  renderActions();
  // the cards it prepared and not yet validated, while Cortex keeps them
  getJson('/api/actions?chat=' + encodeURIComponent(id)).then((r) => { if (state.chatId === id) { state.actions = r.actions || []; renderActions(); } }).catch(() => {});
  // brought back by itself, the view stays as chosen (« Aujourd'hui » too): the conversation waits behind it
  if (!quiet) { goScreen('chat'); }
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
  drawFrame();
  $('#chats').focus({ preventScroll: true });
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
  if (convState.open) return;
  convState.open = true;
  convState.del = null;
  convs.hidden = false;
  openLayer('convs', closeConvs);
  drawFrame(); // the box goes too: a question goes in a conversation, chosen first
  $('#convsTitle').focus({ preventScroll: true });
  $('#cq').value = '';
  $('#clist').innerHTML = '<p class="dnote">Chargement…</p>';
  loadConvs();
}
$('#chats').addEventListener('click', showConvs);
$('#convsBack').addEventListener('click', closeConvs);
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

// ---------- le navigateur du serveur, ouvert depuis une carte « Connexion » : au retour, la conversation reprend ----------
log.addEventListener('click', (e) => { if (e.target.closest('a[data-desk]')) { stopSpeaking(); remember(); } });
async function deskBack(aid, chat) {
  if (chat) await openChat(chat, { quiet: true });
  try {
    const r = await post('/api/actions/web', { id: aid });
    if (r.resume) send(r.resume);
  } catch (err) { toast(said(err).message, 5000); }
}

