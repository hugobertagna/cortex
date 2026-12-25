// Cortex sur téléphone : l'assistant, à l'écrit ou à la dictée ; sa réponse lue à voix haute, ses cartes d'action, les
// conversations gardées.
'use strict';
registerScreen('chat', {
  el: log, title: 'Assistant', box: ['Demande à l\'assistant', 'Ta question', 'Envoyer', 'Dicter ta question'],
  again: () => { if (!convs.hidden) closeConvs(); else stick(true); },
  open: () => { if (log.querySelector('.empty')) noEngine(); },
});
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.9 5.4 4.1 8.6 9.5 9.5-5.4.9-8.6 4.1-9.5 9.5-.9-5.4-4.1-8.6-9.5-9.5 5.4-.9 8.6-4.1 9.5-9.5z"/></svg>';
function empty() {
  log.innerHTML = `<div class="empty"><button type="button" class="vgo c-seyes c-on-ink" data-voice>${STAR}<span><b>Parler avec Cortex</b>Mains libres, il te répond à voix haute</span></button>
    <div class="chips">
      ${["Qu'est-ce que je dois faire avant vendredi ?", 'Interroge-moi sur mon prochain contrôle', 'Résume les mails de cette semaine'].map((x) => `<button type="button" data-q="${esc(x)}">${esc(x)}</button>`).join('')}
    </div><div class="recent" hidden></div></div>`;
  recentChats();
  if (state.view === 'chat') noEngine();
}
// aucun compte Claude : dit avant la question, jamais après l'envoi. La connexion ne se fait que sur l'ordinateur de Cortex.
async function noEngine() {
  const s = await getJson('/api/ai/status').catch(() => null);
  const box = log.querySelector('.empty');
  if (!s || !box) return;
  const said = box.querySelector('.c-void');
  if (s.engine) { if (said) empty(); return; } // connecté depuis
  if (said) return;
  box.querySelector('.vgo').remove();
  box.querySelector('.chips').remove();
  box.insertAdjacentHTML('afterbegin', `<div class="c-void">${STAR.replace('<svg', '<svg class="star"')}<b>L'assistant a besoin d'un compte Claude</b><p>Il se connecte sur l'ordinateur où Cortex tourne : Réglages, Assistant. Tes notes et ton agenda marchent sans lui.</p></div>`);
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
  text = String(text).trim(); // as submit() compares it with what the box holds
  goScreen('chat');
  if (q.value.trim() && q.value.trim() !== text) { toast('Envoie d\'abord ta question en cours, ou efface-la.', 3500); return; }
  // the assistant still answers: the question waits in the box (send() would drop it)
  state.asked = text; // written by the page: sent from the box later, it is still not his own words
  if (state.busy) { q.value = text; grow(); toast("L'assistant répond encore : ta demande t'attend dans la case.", 3500); return; }
  send(text);
}
// the last conversations, under the welcome of the assistant: one tap opens one again (all in « Conversations »)
async function recentChats() {
  let r;
  try { r = await fetch('/api/ai/chats?q=').then((x) => (x.ok ? x.json() : null)); } catch { return; }
  const box = log.querySelector('.empty .recent');
  const list = (r?.chats || []).slice(0, 3);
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

// ---------- une réponse : ses [[liens]] et ses sources s'ouvrent ici, Retour ramène à la conversation ----------
const WIKI = /\[\[([^[\]|#\n]{1,300})(#[^[\]|\n]{0,300})?(?:\|([^[\]\n]{1,300}))?\]\]/g;
function answerHtml(md) {
  const tpl = document.createElement('template'); // un document inerte : rien ne s'y charge
  tpl.innerHTML = render(md);
  const own = tpl.content.ownerDocument;
  const link = (target, label) => { const a = own.createElement('a'); a.href = '#'; a.className = 'wl'; a.dataset.wl = target; a.textContent = label; return a; };
  const texts = [];
  const walk = own.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (walk.currentNode.data.includes('[[') && !walk.currentNode.parentElement?.closest('a, code, pre')) texts.push(walk.currentNode);
  for (const t of texts) {
    const parts = [];
    let at = 0;
    for (const m of t.data.matchAll(WIKI)) { const to = m[1].trim(); if (!to) continue; parts.push(t.data.slice(at, m.index), link(to, m[3]?.trim() || to.split('/').pop())); at = m.index + m[0].length; }
    if (at) t.replaceWith(...parts, t.data.slice(at));
  }
  for (const a of tpl.content.querySelectorAll('a[href]:not(.wl)')) {
    const href = a.getAttribute('href');
    if (/^(https?|mailto|tel):/i.test(href)) { a.target = '_blank'; a.rel = 'noopener'; continue; }
    let to = href.split('#')[0].replace(/\.md$/i, ''); // [une note](Dossier/Note.md)
    try { to = decodeURIComponent(to); } catch { /* laissé tel quel */ }
    if (to) a.replaceWith(link(to, a.textContent)); else a.removeAttribute('href');
  }
  return tpl.innerHTML;
}
// la réponse mise en forme (public/answer.js) : l'essentiel, le reste plié ; sous elle, la capture du navigateur et les
// réponses à toucher (la dernière réponse seulement)
const fillShown = (body, md) => window.CortexAnswer.fill(body, md, answerHtml);
const extraHtml = (chatId, parts, shots = []) => {
  const html = shots.map((id) => window.CortexAnswer.shotHtml(chatId, id)).join('') + (parts ? window.CortexAnswer.sayHtml(parts) : '');
  return html && `<div class="ans-extra">${html}</div>`;
};
const SRC_ICON = { note: 'note', mail: 'mail', event: 'cal', attachment: 'clip', web: 'globe', drive: 'folder', money: 'coin' };
const srcsHtml = (items) => `<div class="srcs">${items.map((s) => {
  const inside = `${window.CortexIcons.icon(SRC_ICON[s.kind] || 'note')}<span class="c-cut">${esc(s.label)}</span>`;
  if (s.go?.set) return window.CortexAssistantMoney.offer();
  if (s.kind === 'money') return `<button type="button" class="c-chip src" ${window.CortexAssistantMoney.attr(s)}>${inside}</button>`;
  return s.url ? `<a class="c-chip src" href="${esc(s.url)}" target="_blank" rel="noopener">${inside}</a>` : s.id ? `<button type="button" class="c-chip src" data-src="${esc(s.id)}">${inside}</button>` : `<span class="c-chip src">${inside}</span>`;
}).join('')}</div>`;
// un mail s'ouvre par-dessus ; une note va dans Notes, et Retour revient à la conversation
function openFrom(id) {
  if (/^Mail\//.test(id)) { openMail(id); return; }
  goScreen('notes');
  const mark = () => { if (history.state?.tok && history.state.tok === layers.get('view')?.tok) history.replaceState({ ...history.state, view: 'chat' }, ''); };
  if (quietPop) afterPop.push(mark); else mark();
  openNoteView(id);
}
window.addEventListener('popstate', (e) => { if (!quietPop && e.state?.view === 'chat' && !e.state.note && state.view === 'notes' && e.state.tok && e.state.tok === layers.get('view')?.tok) goScreen('chat'); });
// « Allumer et répondre » : il laisse l'assistant lire son argent → { text, retry, drop } la même question à reposer, ou { error }
async function moneyOn(b) {
  const wait = { error: 'Attends la fin de la réponse en cours.' };
  if (state.busy) return wait;
  unlockVoice(); // pendant le geste : la réponse peut être lue à voix haute
  b.disabled = true;
  try { await window.CortexAssistantMoney.turnOn(autoSortHost); } catch (e) { return { error: said(e).message }; } finally { b.disabled = false; }
  if (state.busy) return wait;
  const bot = b.closest('.bot');
  const mine = bot.previousElementSibling;
  // une tâche ajoutée ne l'est pas deux fois ; une réponse plus ancienne reste à sa place
  const retry = !bot.dataset.wrote && bot === [...log.querySelectorAll('.bot')].at(-1);
  return { text: bot.dataset.wrote ? 'C\'est allumé : réponds à ma question sur mon argent.' : mine.textContent, retry, own: !bot.dataset.wrote && Boolean(bot.dataset.said), drop: () => { if (retry) { mine.remove(); bot.remove(); } else b.closest('.am-offer').remove(); } };
}
function linkTap(e) {
  const money = window.CortexAssistantMoney.goOf(e.target); // l'écran Argent
  if (money) { goScreen('account', money); return true; }
  const yes = e.target.closest('[data-money-yes]');
  if (yes) { moneyOn(yes).then((r) => { if (r.error) { toast(r.error, 5000); return; } r.drop(); send(r.text, { retry: r.retry, said: r.own }); }); return true; }
  const a = e.target.closest('a.wl, [data-src]');
  if (!a) return false;
  e.preventDefault();
  openFrom(a.dataset.wl || a.dataset.src);
  return true;
}
// ce qui n'a pas marché : la phrase est dans .msg (le mode vocal la redit)
const errorHtml = (text, { title = '', again = false } = {}) => `<div class="error c-say bad">${window.CortexIcons.icon('warn')}<div class="grow">${title ? `<b>${title}</b> ` : ''}<span class="msg">${esc(text)}</span>${again ? `<button type="button" class="c-b again"${again === 'kept' ? ' data-kept' : ''}>Réessayer</button>` : ''}</div></div>`;
const STOPPED = '<p class="stopped">Réponse arrêtée.</p>';
// la réponse finie, ce qu'il a fait tient en une ligne à déplier
// steps : { label, err? } ; ce qui a échoué en route y est aussi
const didHtml = (steps) => {
  const n = steps.filter((s) => !s.err).length || steps.length;
  return n ? `<details class="did"><summary>${n} étape${n > 1 ? 's' : ''}</summary>${steps.map((s) => (s.err ? `<div class="step err">${esc(s.label)} : ${esc(s.err)}</div>` : `<div class="step">${esc(s.label)}</div>`)).join('')}</details>` : '';
};

// ---------- discussion ----------
function grow() { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 140) + 'px'; }

// said: typed, dictated or touched by the user, not written by the page: only such words may write at once (lib/direct-run.js)
async function send(text, { retry = false, voice = null, said: own = false } = {}) {
  text = String(text || '').trim();
  if (!text || state.busy) return null;
  const chatId = state.chatId;
  unlockVoice();
  stopSpeaking();
  if (log.querySelector('.empty')) log.innerHTML = '';
  log.querySelectorAll('.ans-acts').forEach((x) => x.remove()); // les réponses proposées à la question d'avant
  if (q.value.trim() === text) q.value = ''; // une question dite, ou proposée, n'efface pas celle qui s'écrit
  grow();
  direct.clear();
  log.insertAdjacentHTML('beforeend', `<div class="me">${esc(text)}</div>`);
  const bot = document.createElement('div');
  if (own) bot.dataset.said = '1';
  bot.className = 'bot';
  bot.setAttribute('aria-busy', 'true'); // lue une fois finie, pas mot à mot
  bot.innerHTML = '<div class="steps"></div><div class="body ans-box"></div><div class="doing" role="status"><i class="c-spin"></i><span>Je réfléchis…</span></div>';
  log.appendChild(bot);
  stick(true);
  const steps = bot.querySelector('.steps');
  const body = bot.querySelector('.body');
  const doing = bot.querySelector('.doing');
  const did = [];
  const shots = [];
  let answer = '';
  let needBreak = false;
  let wrote = false; // a task added or a card prepared by this answer: no « Réessayer » (it would be done twice)
  state.busy = true;
  state.since = Date.now();
  sendState();
  state.unsent = { text, said: own, who: $('#hubLine').textContent }; // until Cortex has it: a page discarded meanwhile offers it again (restoreChat)
  state.ctrl = new AbortController();
  remember(); // known before its answer: a page discarded meanwhile (phone locked) finds it again
  state.asking = text; // pas encore reçue par Cortex : la session finie, elle revient dans la case (kept.js)
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' },
      body: JSON.stringify({ chatId: state.chatId, text, context: { ...(voice ? { voice: true } : {}), ...(state.about ? { note: state.about.id } : {}) }, useProfile: true, mode: 'chat', retry, said: own, cards: voice ? [] : cardsSeen() }),
      signal: state.ctrl.signal,
    });
    if (res.status === 401) { signIn(); return null; }
    state.asking = null;
    if (res.status < 500) { state.unsent = null; remember(); } // Cortex keeps it from here (lib/chats-open.js)
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const r = parseEvents(buf + dec.decode(value, { stream: true }));
      buf = r.rest;
      const low = atBottom(); // the view follows what comes, however tall it is (a capture, the choices)
      for (const ev of r.events) {
        if (ev.type === 'text' && ev.delta) {
          if (needBreak && answer.trim()) answer = answer.replace(/\s*$/, '\n\n');
          needBreak = false;
          answer += ev.delta;
          fillShown(body, answer);
          doing.hidden = true;
          voice?.onText(window.CortexAnswer.spoken(answer));
        } else if (ev.type === 'say') {
          voice?.onSay(ev.more ? 'La suite est à l\'écran.' : ev.text);
        } else if (ev.type === 'leaves') { // heard here: a mail about to leave may count (lib/send-seen.js)
          if (voice && talk.isOpen()) for (const id of ev.ids) post('/api/actions/shown', { id, said: true }).catch(() => {});
        } else if (ev.type === 'tool') {
          needBreak = true;
          if (ev.write) { wrote = true; bot.dataset.wrote = '1'; }
          voice?.onStep(ev.label);
          if (!ev.quiet) did.push({ label: ev.label });
          doing.querySelector('span').textContent = ev.label;
          doing.hidden = false;
        } else if (ev.type === 'tool_error') {
          did.push({ label: ev.label, err: ev.message }); // said in French by Cortex
        } else if (ev.type === 'shot') {
          shots.push(ev.id);
        } else if (ev.type === 'sources' && Array.isArray(ev.items)) {
          // what it read: a web page or a Drive file opens in the browser, the rest here
          bot.querySelector('.srcs')?.remove();
          bot.insertAdjacentHTML('beforeend', srcsHtml(ev.items));
        } else if (ev.type === 'error') {
          // already said in French by Cortex: not translated again
          body.insertAdjacentHTML('beforeend', errorHtml(ev.message, { again: ev.retry }));
        }
        stick(low);
      }
    }
    if (!answer.trim() && !body.querySelector('.error')) body.innerHTML = '<span class="typing">(pas de réponse)</span>';
    if (!voice) say(window.CortexAnswer.spoken(answer)); // le mode vocal lit lui-même, phrase par phrase
  } catch (e) {
    state.asking = null;
    if (e.name === 'AbortError') state.unsent = null;
    // cut off: asked again only if nothing was written yet
    body.insertAdjacentHTML('beforeend', e.name === 'AbortError' ? STOPPED : errorHtml(said(e).message + (wrote ? ' ' + window.CortexErrors.WROTE : ''), { title: 'L\'assistant n\'a pas répondu.', again: !wrote }));
  } finally {
    state.busy = false;
    const low = atBottom();
    doing.remove();
    steps.innerHTML = didHtml(did);
    body.insertAdjacentHTML('afterend', extraHtml(chatId, answer && !body.querySelector('.error, .stopped') ? window.CortexAnswer.parse(answer) : null, shots));
    bot.removeAttribute('aria-busy');
    if (state.chatId === chatId) direct.check(); // cut off: what was written is said there
    sendState();
    stick(low);
    if (state.chatId === chatId) remember(); // kept on the PC (lib/chats.js): back when the phone wakes up
  }
  // « Réessayer » : the failed question and its answer go, the same question is asked again in their place
  const drop = () => { if (bot.previousElementSibling?.classList.contains('me')) bot.previousElementSibling.remove(); bot.remove(); };
  bot.querySelector('.again')?.addEventListener('click', () => {
    if (state.busy) { toast('Attends la fin de la réponse en cours.'); return; }
    drop();
    send(text, { retry: true, said: own }); // the PC replaces the failed answer it kept, as here
  });
  const yes = bot.querySelector('[data-money-yes]');
  // offer: « Allumer et répondre », shown by the voice screen too; again: the voice asks the same question once more (never after something was written)
  return { answer: window.CortexAnswer.spoken(answer), say: answer ? window.CortexAnswer.sayHtml(window.CortexAnswer.parse(answer)) : '', error: body.querySelector('.error .msg')?.textContent || '', again: !wrote && (bot.querySelector('.again') || !answer.trim()) ? drop : null, offer: yes && (() => moneyOn(yes)) };
}

// ---------- cartes d'action (mail, rangement de mails, agenda) : rien ne se fait sans ton doigt ou ton « ok » ----------
const TIDY = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
const SEND_DELAY = 5; // secondes pour changer d'avis après « Envoyer »
const when = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
// ce que l'utilisateur a changé sur la carte ; rien si elle n'est pas ouverte
const typedIn = (card) => Object.fromEntries([...card.querySelectorAll('[data-f]')].map((x) => [x.dataset.f, x.value]));
const field = (f, label, value) => `<label class="c-fld">${label}${f === 'body' ? `<textarea class="c-in" data-f="body" rows="7">${esc(value)}</textarea>` : `<input class="c-in" data-f="${f}" value="${esc(value || '')}" autocomplete="off">`}</label>`;
// en bas : Ignorer, « Plus » (tout le reste, replié), puis le geste principal
const rowOf = (main, rest = '', ignore = '<button data-act="dismiss" class="no">Ignorer</button>') => `${rest ? `<div class="row rest" hidden>${rest}</div>` : ''}<div class="row">${ignore}${rest ? '<button data-act="more" class="plus" aria-expanded="false">Plus</button>' : ''}${main}</div></div>`;
const LOGIN_ASK = { code: 'Tape le code reçu pour que je continue', look: 'Regarde l\'écran pour que je continue' };
const deskHost = (a) => (window.CortexDesk.host(a) ? `<div class="k">Site : ${esc(window.CortexDesk.host(a))}</div>` : '');
const dayLong = (iso) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
function cardHtml(a, edit = false) {
  const open = `<div class="card" data-aid="${esc(a.id)}"${edit ? ' data-edit' : ''}>`;
  const ignore = '<button data-act="dismiss" class="no">Ignorer</button>';
  const modify = edit ? '' : '<button data-act="edit">Modifier</button>';
  const blocked = a.blocked ? `<div class="warn">${esc(a.blocked)}</div>` : '';
  const single = a.once ? `<div class="warn">${esc(a.once)}</div>` : ''; // « tous les mardis » : écrit une fois
  if (a.type === 'event') {
    const [first, ...others] = a.targets || [];
    const add = (t, cls) => `<button data-act="cal" data-acct="${esc(t.id)}" data-cal="${esc(t.calendarId || '')}" class="${cls}">Ajouter à ${esc(t.label)}</button>`;
    const web = (cls) => `<a href="${esc(a.google)}" class="${cls}" target="_blank" rel="noopener">Ouvrir Google Agenda sur le web</a>`;
    return `${open}<div class="k">Agenda, ${esc(a.allDay ? `${dayLong(a.start)}, toute la journée` : when(a.start))}</div><b>${esc(a.title)}</b>${a.place ? `, ${esc(a.place)}` : ''}${single}
      ${rowOf(first ? add(first, 'go') : web('go'), others.map((t) => add(t, '')).join('') + (first ? web('') : '') + '<button data-act="ics">Fichier .ics</button>')}`;
  }
  if (a.type === 'event_update' || a.type === 'event_delete') {
    const del = a.type === 'event_delete';
    // every change, as on the PC's card: what was there, what it becomes (a new end or new notes included)
    const row = (label, from, to) => (to === undefined || to === from ? '' : `<div class="chg">${label} : <s>${esc(from || '—')}</s> → <b>${esc(to || '—')}</b></div>`);
    const changes = del ? '' : row('Titre', a.current.title, a.title) + row('Début', when(a.current.start), a.start && when(a.start))
      + row('Fin', when(a.current.end), a.end && when(a.end)) + row('Lieu', a.current.place, a.place) + (a.notes !== undefined ? row('Notes', '…', a.notes) : '');
    const once = a.current.recurring && !a.blocked;
    return `${open}<div class="k">${del ? 'Supprimer de l\'agenda' : 'Modifier l\'agenda'}${a.current.calendar ? ` dans ${esc(a.current.calendar)}` : ''}</div><b>${esc(a.current.title)}</b> ${esc(when(a.current.start))}${changes}${once ? '<div>Il se répète : seule cette fois change.</div>' : ''}${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="event" class="${del ? 'danger' : 'go'}">${del ? (once ? 'Supprimer cette fois' : 'Supprimer') : (once ? 'Modifier cette fois' : 'Modifier')}</button>`}${ignore}</div></div>`;
  }
  // le navigateur du serveur : une réservation à valider, un site où te connecter toi-même
  if (a.type === 'web_booking' || a.type === 'web_cancel') {
    const off = a.type === 'web_cancel';
    return `${open}<div class="k">${off ? 'Annuler la réservation' : 'Réservation'}, ${esc(a.site)}</div><b>${esc(a.what)}</b> ${esc(when(a.when))}${a.details ? `<div style="white-space:pre-wrap;margin-top:4px">${esc(a.details)}</div>` : ''}${a.fee ? `<div class="warn">Frais d'annulation : ${esc(String(a.fee).replace('.', ','))} €</div>` : ''}${a.event ? `<div>« ${esc(a.event.title)} » s'en va aussi de ton agenda.</div>` : ''}${off ? '' : '<div>Confirmée, elle ira aussi dans ton agenda.</div>'}
      <div class="row"><button data-act="web" class="${off ? 'danger' : 'go'}">${off ? 'Oui, annule' : 'Oui, réserve'}</button>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Voir la page</a>` : ''}${ignore}</div></div>`;
  }
  if (a.type === 'site_login') {
    return `${open}<div class="k">${esc(a.site)}</div><b>${LOGIN_ASK[a.need] || 'Connecte-toi pour que je continue'}</b>${a.reason ? `<div>${esc(a.reason)}</div>` : ''}
      <div>Je ne tape jamais tes mots de passe. Sur l'écran du serveur, touche « C'est fait » quand tu as fini : je reprends tout seul.</div>
      <div class="row">${ignore}<button data-act="web">C'est fait</button><a class="go" href="${esc(window.CortexDesk.href(a, state.chatId))}" data-desk>${esc(window.CortexDesk.label(a))}</a></div>${deskHost(a)}</div>`;
  }
  if (a.type === 'note') {
    return `${open}${edit ? field('title', 'Titre', a.title) + field('body', 'Texte', a.body) : `<b>${esc(a.renamed ? a.target.split('/').pop() : a.title)}</b><div class="k">Note dans ${esc(a.folder || 'ton dossier de notes')}</div>
      <div class="note-text">${esc(a.body)}</div>`}${a.renamed ? '<div class="k">Une note porte déjà ce nom : l\'autre ne change pas.</div>' : ''}
      ${rowOf('<button data-act="note" class="go">Enregistrer</button>', `${modify}<button data-act="copy-note">Copier</button>`)}`;
  }
  // un ajout à une note, une tâche : ce que l'assistant n'a pas osé écrire sans ton oui (lib/direct.js)
  if (a.type === 'note_add') {
    return `${open}${edit ? field('body', 'Texte', a.body) : `<b>${esc(a.title)}</b><div class="k">Ajouter à la fin de cette note</div><div class="note-text">${esc(a.body)}</div>`}
      ${rowOf('<button data-act="note" class="go">Ajouter</button>', `${modify}<button data-act="copy-note">Copier</button>`)}`;
  }
  if (a.type === 'task') return `${open}<div class="k">Tâche${a.due ? `, pour ${esc(dayLong(a.due + 'T12:00:00'))}` : ''}</div><b>${esc(a.text)}</b>${single}${rowOf('<button data-act="task" class="go">Ajouter</button>')}`;
  if (a.type === 'mail_tidy') {
    return `${open}<div class="k">${TIDY[a.op]}, ${a.items.length} mail${a.items.length > 1 ? 's' : ''}</div>
      <div class="list">${a.items.slice(0, 30).map((it) => `<div><b>${esc(String(it.from || '').replace(/<[^>]*>/, '').trim())}</b> ${esc(it.subject)}</div>`).join('')}${a.items.length > 30 ? `<div>… et ${a.items.length - 30} autres</div>` : ''}</div>${blocked}
      <div class="row">${a.blocked ? '' : `<button data-act="tidy" class="${a.op === 'trash' ? 'danger' : 'go'}">${TIDY[a.op]}</button>`}${ignore}</div></div>`;
  }
  const text = edit ? field('to', 'À', a.to) + (a.cc ? field('cc', 'Copie', a.cc) : '') + field('subject', 'Objet', a.subject) + field('body', 'Texte', a.body)
    : `<b>${esc(a.subject)}</b><div class="k">à ${esc(a.to)}${a.cc ? `, copie à ${esc(a.cc)}` : ''}${a.from ? `, depuis ${esc(a.from)}` : ''}</div><div class="note-text">${esc(a.body)}</div>`;
  return `${open}${text}
      ${a.files && a.files.length ? `<div class="k">Joint : ${a.files.map((f) => esc(f.name)).join(', ')}</div>` : ''}
      ${a.unknown && a.unknown.length ? `<div class="warn">Tu n'as jamais écrit à ${esc(a.unknown.join(', '))}. Vérifie l'adresse.</div>` : ''}${blocked}${a.autoAt ? `<div class="warn">${window.CortexSendSeen.leavesHtml(a)}</div>` : a.autoLate ? `<div class="warn">${window.CortexSendSeen.LATE}</div>` : ''}${a.autoError ? `<div class="warn">L'envoi direct a échoué : ${esc(a.autoError)}</div>` : ''}
      ${a.autoAt ? rowOf('<button data-act="cancel-auto" class="go">Annuler l\'envoi</button>')
    : !a.canSend ? rowOf('<button data-act="copy" class="go">Copier</button>', modify)
      : rowOf('<button data-act="send" class="go">Envoyer</button>', `${modify}<button data-act="draft">Brouillon</button><button data-act="copy">Copier</button>`)}`;
}
// plusieurs changements d'agenda (les horaires des matchs d'une saison…) : un appui les valide tous
const readyUpdates = () => state.actions.filter((a) => a.type === 'event_update' && !a.blocked);
let allBusy = false; // « Tout modifier » under way: the bar, redrawn meanwhile, stays disabled
const eventSent = new Set(); // cards already posted to /api/actions/event (released if it fails)
function allBarHtml() {
  const ready = readyUpdates();
  if (ready.length < 2 && !allBusy) return '';
  return `<div class="card" data-aid="all"><div class="k">Agenda, ${allBusy ? 'modification en cours' : `${ready.length} changements prêts`}</div>Relis les cartes ci-dessous, puis valide-les une par une ou toutes d'un coup.
      <div class="row"><button data-act-all="event_update" class="go"${allBusy ? ' disabled' : ''}>${allBusy ? 'Modification…' : `Tout modifier (${ready.length})`}</button></div></div>`;
}
// le compte à rebours d'un envoi direct (data-left = l'heure du départ)
setInterval(() => { for (const el of document.querySelectorAll('[data-left]')) el.textContent = String(Math.max(0, Math.ceil((Number(el.dataset.left) - Date.now()) / 1000))); }, 500);
// what he has under his eyes when he answers « ok » (lib/assent-run.js); a card he is changing waits for its button.
// The voice screen covers them: there, Cortex reads them aloud
const cardsSeen = () => state.actions.filter((a) => cardOf(a.id)).map((a) => ({ id: a.id, rev: a.rev, edited: cardOf(a.id).matches('[data-edit]') && Boolean(changedIn(cardOf(a.id))) }));
const cardOf = (id) => log.querySelector(`.card[data-aid="${CSS.escape(id)}"]`);
let cardsBack = {}; // id -> ses champs modifiés, en attendant que Cortex rende la carte
registerKept('cards', {
  save() {
    const now = [...log.querySelectorAll('.card[data-edit]')].map((c) => [c.dataset.aid, changedIn(c)]).filter(([, v]) => v);
    const all = { ...cardsBack, ...Object.fromEntries(now) };
    return Object.keys(all).length ? all : null;
  },
  restore(v) { cardsBack = v; if (state.actions.length) renderActions(); },
});
// what the assistant did at once, and its question (public/direct.js): right under its answer, before the cards
const directBox = Object.assign(document.createElement('div'), { id: 'direct', className: 'big', hidden: true });
const direct = window.CortexDirect.mount(directBox, {
  post, say: (e) => said(e).message, open: (id) => openNoteView(id),
  answer: () => (state.busy ? null : [...log.querySelectorAll('.bot .body')].pop()?.textContent ?? null),
  reader: () => { const p = '/api/actions?chat=' + encodeURIComponent(state.chatId); return () => getJson(p); },
  async send(text) { const chat = state.chatId; while (state.busy) await new Promise((r) => setTimeout(r, 60)); if (state.chatId === chat) send(text, { said: true }); },
});
// un mail parti seul (« envoie-le ») : la ligne que la conversation garde (lib/direct-run.js)
function sentLine(text) { [...log.querySelectorAll('.bot .body')].pop()?.append(Object.assign(document.createElement('p'), { textContent: text })); stick(true); }
function drawDirect(v) { direct.set(v); wrongShow(); if (!directBox.hidden) { placeDirect(); stick(true); } }
function placeDirect() { const last = [...log.children].filter((x) => x.matches('.bot, .me')).pop(); if (last && last.nextElementSibling !== directBox) last.after(directBox); }
// the cards of the conversation on screen, read from Cortex. Said live meanwhile, they are newer than this answer, which
// may have been written before a card: it would take away the card and its « Annuler l'envoi »
let cardsTold = 0;
async function readCards() {
  const chat = state.chatId; const told = cardsTold;
  const r = await getJson('/api/actions?chat=' + encodeURIComponent(chat));
  if (state.chatId !== chat || cardsTold !== told) return;
  state.actions = r.actions || []; renderActions(); drawDirect(r);
}
// a mail about to leave by itself counts once its card is under his eyes (public/send-seen.js)
const sendSeen = window.CortexSendSeen.watch({
  cards: () => state.actions.filter((a) => a.autoAt).map((a) => ({ a, stop: cardOf(a.id)?.querySelector('[data-act=cancel-auto]') })),
  post, changed: () => renderActions(),
});
function renderActions() {
  sendSeen.look();
  // une carte en train de compter avant l'envoi, ou modifiée au doigt, reste en place
  const counting = new Map([...log.querySelectorAll('.card:is([data-sending], [data-edit])')].map((c) => [c.dataset.aid, c]));
  const leaving = [...log.querySelectorAll('[data-act=cancel-auto]')].map((b) => b.closest('.card').dataset.aid);
  log.querySelectorAll('.card').forEach((c) => { if (!counting.has(c.dataset.aid) || !state.actions.some((a) => a.id === c.dataset.aid)) c.remove(); });
  log.insertAdjacentHTML('beforeend', allBarHtml());
  for (const a of state.actions) if (!counting.has(a.id)) log.insertAdjacentHTML('beforeend', cardHtml(a));
  for (const id of leaving) if (state.actions.some((a) => a.id === id && !a.autoAt)) window.CortexPile.hold(cardOf(id)?.querySelector('[data-act=send]')); // « Envoyer » à la place d'« Annuler l'envoi »
  // revenu de la connexion : une carte modifiée l'est encore
  for (const a of state.actions) {
    if (!cardsBack[a.id]) continue;
    cardOf(a.id).outerHTML = cardHtml(a, true);
    fillIn(cardOf(a.id), cardsBack[a.id]);
    delete cardsBack[a.id];
  }
  stick(true);
  deskShow(); // le même bouton, dans le mode vocal
}
// « Envoyer » laisse quelques secondes pour annuler ; un destinataire à qui l'on n'a jamais écrit demande un second appui
function sendCard(card, a, b) {
  const lock = (on) => { for (const x of card.querySelectorAll('[data-f]')) x.readOnly = on; };
  const reset = () => { clearInterval(card._tick); delete card.dataset.sending; lock(false); b.textContent = 'Envoyer'; b.classList.remove('wait'); };
  // le second appui d'un double appui tombe sur ce même bouton : il ne compte pas (public/pile.js)
  window.CortexPile.hold(b);
  if (card.dataset.sending) { reset(); toast('Envoi annulé : le mail attend sur la carte.', 4000); return; }
  let left = SEND_DELAY;
  card.dataset.sending = '1';
  b.classList.add('wait');
  lock(true); // ce qui part est ce qui est à l'écran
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
      const r = await post('/api/actions/send', { id: a.id, ...typedIn(card), confirmUnknown: b.dataset.confirm === '1' });
      delete card.dataset.sending;
      delete card.dataset.edit;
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
log.addEventListener('input', (e) => { // une autre adresse : elle se confirme à son tour
  const b = e.target.matches('[data-f]') && e.target.closest('.card').querySelector('[data-act=send][data-confirm]');
  if (b) { delete b.dataset.confirm; b.textContent = 'Envoyer'; }
});
log.addEventListener('click', async (e) => {
  if (linkTap(e)) return;
  const chip = e.target.closest('[data-q], [data-say]');
  if (chip) return send(chip.dataset.q || chip.dataset.say); // ses mots ne sont pas les tiens (said) : une carte, jamais une écriture seule
  const shot = e.target.closest('.ans-shot');
  if (shot) return showPhoto(shot.querySelector('img'));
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
    } else if (act === 'more') {
      const on = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(on)); b.textContent = on ? 'Moins' : 'Plus';
      card.querySelector('.rest').hidden = !on;
      if (on) card.querySelector('.rest').firstElementChild.focus();
    } else if (act === 'task') {
      b.disabled = true;
      const r = await post('/api/actions/task', { id: a.id });
      toast(`« ${r.text} » : dans tes tâches`, 3500);
    } else if (act === 'edit') {
      card.outerHTML = cardHtml(a, true);
      log.querySelector(`.card[data-aid="${CSS.escape(a.id)}"] [data-f=body]`).focus();
    } else if (act === 'copy') {
      const m = { ...a, ...typedIn(card) };
      await navigator.clipboard.writeText(`À : ${m.to}\nObjet : ${m.subject}\n\n${m.body}`);
      toast('Copié');
    } else if (act === 'send') sendCard(card, a, b);
    else if (act === 'cancel-auto') { // l'envoi direct arrêté : la carte reste, à valider au doigt
      b.disabled = true;
      await post('/api/actions/cancel-send', { id: a.id });
      toast("Envoi annulé : le mail attend sur la carte.");
    }
    else if (act === 'note') {
      b.disabled = true;
      const r = await post('/api/actions/note', { id: a.id, ...typedIn(card) });
      delete card.dataset.edit;
      toast(a.type === 'note_add' ? `Ajouté à la note « ${a.title} »` : `Note « ${r.id.split('/').pop()} » enregistrée`, 3500);
    } else if (act === 'copy-note') {
      await navigator.clipboard.writeText(typedIn(card).body ?? a.body);
      toast('Copié');
    } else if (act === 'draft') {
      b.disabled = true;
      const r = await post('/api/actions/draft', { id: a.id, ...typedIn(card) });
      delete card.dataset.edit;
      toast(`Brouillon enregistré dans « ${r.box} »`, 3500);
    } else if (act === 'tidy') {
      b.disabled = true;
      const r = await post('/api/actions/tidy', { id: a.id });
      toast(`${TIDY[a.op]} : ${r.done} mail${r.done > 1 ? 's' : ''}`, 3500);
    } else if (act === 'cal' || act === 'event') {
      if (eventSent.has(a.id)) return;
      b.disabled = true;
      eventSent.add(a.id);
      await post('/api/actions/event', { id: a.id, accountId: b.dataset.acct, calendarId: b.dataset.cal || undefined, anyway: b.anyway });
      toast(a.type === 'event' ? 'Ajouté à ton agenda' : a.type === 'event_delete' ? 'Événement supprimé' : 'Événement modifié', 3500);
    } else if (act === 'web') { // réservation validée, connexion faite : l'assistant reprend
      b.disabled = true;
      const r = await post('/api/actions/web', { id: a.id });
      if (r.resume) send(r.resume);
    } else if (act === 'dismiss') {
      clearInterval(card._tick);
      delete card.dataset.sending;
      delete card.dataset.edit;
      await post('/api/actions/dismiss', { id: a.id });
    }
  } catch (err) {
    eventSent.delete(a.id); b.disabled = false;
    const dup = err.data?.dup;
    if (!dup) return toast(said(err).message, 5000);
    // déjà dans un agenda : la carte dit lequel, le même bouton l'ajoute quand même
    b.anyway = { uid: dup.uid, start: dup.start }; b.textContent = 'Ajouter quand même'; CortexPile.hold(b.parentElement);
    const why = card.querySelector('[data-dup]') || Object.assign(document.createElement('div'), { className: 'warn' });
    why.dataset.dup = ''; why.setAttribute('role', 'status'); why.textContent = err.message; card.querySelector('.row').before(why);
  }
});
// ---------- conversations kept on the PC (lib/chats.js): the last one back when the page comes back, the list ----------
const BACK_MS = 6 * 3600e3; // a locked phone may reload the page: the conversation of the last hours comes back
const convs = $('#convs');
// busy : une réponse est en cours (la page rouverte à ce moment-là montre l'assistant : boot.js)
function remember() { store.set('cortexChat', JSON.stringify({ id: state.chatId, at: Date.now(), ...(state.busy ? { busy: true } : {}), ...(state.unsent ? { unsent: state.unsent } : {}) })); }
const lastChat = () => { try { return JSON.parse(store.get('cortexChat') || 'null'); } catch { return null; } };
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7M10 11v5.5M14 11v5.5"/></svg>';
function turnHtml(t, i, all) {
  const steps = didHtml(t.steps || []);
  const box = document.createElement('template').content.ownerDocument.createElement('div'); // inerte : rien ne s'y charge
  const parts = t.a ? fillShown(box, t.a) : null;
  const srcs = t.sources?.length ? srcsHtml(t.sources) : '';
  // the last question had no answer, and nothing was written: it can be asked again, once (its place is taken)
  const again = i === all.length - 1 && !t.wrote && !t.unread && Boolean(t.error || (t.stopped && !t.a));
  const err = t.error ? errorHtml(t.error + (t.wrote && i === all.length - 1 ? ' ' + window.CortexErrors.WROTE : ''), { again: again && 'kept' }) : again ? errorHtml('La réponse a été coupée.', { again: 'kept' }) : t.stopped ? STOPPED : '';
  return `<div class="me">${esc(t.q)}</div><div class="bot"${t.wrote ? ' data-wrote="1"' : ''}${t.said ? ' data-said="1"' : ''}><div class="steps">${steps}</div><div class="body ans-box">${box.innerHTML}${err}</div>${extraHtml(state.chatId, i === all.length - 1 && !err ? parts : null, t.shots)}${srcs}</div>`;
}
const dayTime = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function openChat(id, { quiet = false } = {}) {
  // the one on screen: only back to it, its answer still coming and its cards untouched
  if (!quiet && id === state.chatId && log.querySelector('.me')) { goScreen('chat'); return true; }
  const was = state.chatId;
  let c;
  try { c = await getJson('/api/ai/chat?id=' + encodeURIComponent(id)); } catch (e) {
    if (quiet) { if (e.status === 404) store.set('cortexChat', ''); else if (e.name !== 'AbortError') return null; } else if (e.name !== 'AbortError') toast(said(e).message, 4000);
    return false;
  }
  if (quiet && c?.running && lastChat()?.unsent) return null; // it was received after all: what became of it is known in a moment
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
  direct.clear();
  // the cards it prepared and not yet validated, while Cortex keeps them
  readCards().catch(() => {});
  // brought back by itself, the view stays as chosen (« Aujourd'hui » too): the conversation waits behind it
  if (!quiet) { goScreen('chat'); }
  log.setAttribute('aria-live', 'off'); // an old conversation is shown, not read aloud by a screen reader
  log.innerHTML = `<div class="resumed">Conversation commencée le ${esc(dayTime(c.created || c.updated))}</div>` + c.turns.map(turnHtml).join('');
  setTimeout(() => log.setAttribute('aria-live', 'polite'), 1000); // the next answers are read again
  stick(true);
  state.unsent = null;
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
  const now = new Date();
  const days = (t) => Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(new Date(t).setHours(0, 0, 0, 0))) / 864e5);
  let head = '';
  list.innerHTML = all.length ? `<div class="c-page">${all.map((c) => {
    const n = days(c.updated);
    const sec = n < 1 ? 'Aujourd\'hui' : n < 7 ? 'Ces derniers jours' : 'Plus tôt';
    const at = n < 1 ? new Date(c.updated).toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit' }) : new Date(c.updated).toLocaleDateString('fr-FR', n < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' });
    const h = sec === head ? '' : `<h3 class="c-sec">${sec}</h3>`;
    head = sec;
    return `${h}<div class="citem${c.id === state.chatId ? ' on' : ''}"><button type="button" class="open c-ln" data-open="${esc(c.id)}"${c.id === state.chatId ? ' aria-current="true"' : ''}><span class="w">${esc(at)}</span><span class="t">${esc(c.title)}<small>${c.turns} ${c.turns > 1 ? 'questions' : 'question'}</small></span></button>`
      + `<button type="button" class="del" data-del="${esc(c.id)}" aria-label="Supprimer la conversation « ${esc(c.title)} »">${TRASH}</button></div>`;
  }).join('')}</div>`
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
    if (del.dataset.del === state.chatId) { state.chatId = newId(); state.unsent = null; state.actions = []; renderActions(); store.set('cortexChat', ''); empty(); }
    toast('Conversation supprimée');
    loadConvs();
  } catch (err) { if (err.name !== 'AbortError') toast(said(err).message, 4000); }
});
async function restoreChat() {
  const last = lastChat();
  if (!last?.id || Date.now() - (last.at || 0) > BACK_MS) return;
  const was = state.chatId;
  const mine = last.unsent?.text ? last.unsent : null;
  if (mine) state.unsent = mine; // the session over meanwhile: it goes back in the box (kept.js)
  let r = await openChat(last.id, { quiet: true });
  // Cortex restarts: null = no answer yet
  for (let i = 0; r === null && i < 20 && state.chatId === was && !state.busy; i++) { await new Promise((ok) => { setTimeout(ok, 3000); }); r = await openChat(last.id, { quiet: true }); }
  if (r === null || !mine || state.leaving) return;
  if (state.unsent === mine) state.unsent = null;
  if (state.busy || convState.open) return;
  // several people on this server: given back to the same one only
  if (mine.who && (await getJson('/hub/me').catch(() => null))?.label !== mine.who) return;
  // a question that never reached Cortex (it would be in the conversation): shown again, sent by his finger only
  const shown = log.querySelectorAll('.me');
  if (state.chatId !== last.id && (state.chatId !== was || shown.length)) return;
  if (shown.length && shown[shown.length - 1].textContent === mine.text) return;
  state.chatId = last.id;
  if (!shown.length) log.innerHTML = '';
  log.insertAdjacentHTML('beforeend', `<div class="me">${esc(mine.text)}</div><div class="bot"${mine.said ? ' data-said="1"' : ''}><div class="steps"></div><div class="body ans-box">${errorHtml('Cortex ne l\'a pas reçue.', { again: 'kept' })}</div></div>`);
  state.unsent = mine;
  remember();
  stick(true);
}
// « Réessayer » under a question brought back: its place is taken by the same one, asked again
log.addEventListener('click', (e) => {
  const b = e.target.closest('.again[data-kept]');
  if (!b) return;
  if (state.busy) { toast('Attends la fin de la réponse en cours.'); return; }
  const bot = b.closest('.bot');
  const me = bot.previousElementSibling;
  const text = me.textContent;
  me.remove(); bot.remove();
  send(text, { retry: true, said: Boolean(bot.dataset.said) });
});

// ---------- le navigateur du serveur, ouvert depuis une carte « Connexion » : au retour, la conversation reprend ----------
log.addEventListener('click', (e) => { if (e.target.closest('a[data-desk]')) { stopSpeaking(); remember(); } });
async function deskBack(aid, chat, aloud) { // aloud : parti du mode vocal, il y revient
  const back = async () => {
    try {
      if (chat) await openChat(chat, { quiet: true });
      if (chat && state.chatId !== chat) throw new Error('Je n\'ai pas retrouvé notre conversation.');
      const r = await post('/api/actions/web', { id: aid });
      return { text: r.resume };
    } catch (err) { return { error: said(err).message, again: err.status !== 404 }; }
  };
  if (aloud && openVoice(back)) return;
  const r = await back();
  if (r.text) send(r.text); else toast(r.error, 5000);
}

