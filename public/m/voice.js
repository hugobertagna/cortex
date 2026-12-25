// Cortex sur téléphone : l'écran du mode vocal ; sa logique est dans public/voice-mode.js.
'use strict';
// ---------- mode vocal : une vraie conversation à voix haute, mains libres ----------
// Tu parles, Cortex envoie dès que tu te tais, lit sa réponse phrase par phrase pendant qu'elle arrive, puis réécoute.
// Toucher la bulle : t'écouter tout de suite (et couper la parole à Cortex), ou envoyer ce que tu as dit. Les
// échanges restent dans la conversation à l'écrit ; une carte préparée (mail, agenda…) est lue à voix haute et attend ton doigt ou ton « ok ».
// Toute la logique est dans public/voice-mode.js ; ici, seulement l'affichage et la question posée à l'assistant.
const vEl = $('#voice');
let hands = store.get('cortexHands') !== '0';
const PHASE = { idle: 'Touche pour parler', listen: "Je t'écoute…", think: 'Je réfléchis…', speak: 'Je réponds… touche pour me couper' };
const ORB = { idle: 'Parler', listen: "J'ai fini de parler", think: 'Annuler la question', speak: 'Couper la parole et parler' };
function vHands(on) {
  hands = on;
  store.set('cortexHands', on ? '1' : '0');
  $('#vhands').setAttribute('aria-pressed', String(on));
  $('#vhands').textContent = on ? 'Mains libres : oui' : 'Mains libres : non';
  $('#vmode').textContent = on ? 'Mains libres : je réécoute après chaque réponse' : 'Touche la bulle pour chaque question';
}
// la dernière phrase dite, tant qu'elle n'est pas une question posée : ses mots, ou son enregistrement pas encore transcrit.
// La session finie, elle revient dans la case de l'assistant, jamais envoyée ; le son est effacé dès qu'il est compris.
let spoken = null; // { text } | { audio }
const hear = (audio, signal) => post('/api/stt', { audio }, { signal }); // { text, fixes }
registerKept('voice', {
  save: () => spoken,
  restore(v, all) {
    if (v.text) putBack('chat', v.text); else if (v.audio) hearBack(v.audio, all);
    return v.lost && 'Ta dernière phrase dite est à redire.';
  },
});
async function hearBack(audio, { at, who }) { // at : son âge ne repart pas de zéro
  spoken = { audio };
  let text = '';
  try { text = String((await hear(audio)).text || '').trim(); } catch (e) {
    if (e.status === 401) return; // la page de connexion : gardée encore
    if (!e.status) { toast('Cortex ne répond pas : ta dernière phrase dite reviendra quand tu rouvriras la page.', 6000); store.set(TYPED, JSON.stringify({ at, who, view: 'chat', drafts: {}, parts: { voice: { audio } } })); return; }
  }
  if (spoken?.audio === audio) spoken = null;
  if (text) putBack('chat', text); else toast('Ta dernière phrase dite est à redire.', 5000);
}
// ---------- qui écoute, sur un iPhone : l'oreille de Cortex. Apple, souvent sourde dans une page sans le dire, seulement choisie dans « Qui m'écoute » ----------
const APPLE = Boolean(window.webkitSpeechRecognition) && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const IOS = (/ OS (\d+(?:_\d+)*) like Mac/.exec(navigator.userAgent)?.[1] || '').replace(/_/g, '.'); // pour la trace
const EAR_WHY = { apple: 'L\'écoute de ton iPhone, celle d\'Apple, quand tu touches la bulle : ta voix peut passer par ses serveurs. Souvent, elle n\'entend rien ; Cortex prend alors la suite.', cortex: 'Ta voix reste entre ton téléphone et ton serveur : rien ne va chez Apple.' };
// un nouveau nom : l'ancien choix (cortexEar) disait Apple d'office
const earChoice = () => (APPLE ? (store.get('cortexEarPick') === 'apple' ? 'apple' : 'cortex') : '');
let earWho = ''; // qui écoute là
function earShow(who = earChoice()) {
  earWho = who;
  $('#earRow').hidden = $('#earPick').hidden = !APPLE;
  $('#vear').hidden = earChoice() !== 'apple'; // Cortex écoute toujours : rien à dire ni à changer là
  $('#vear').textContent = who === 'apple' ? 'Apple écoute' : 'Cortex écoute';
  $('#earWhy').textContent = EAR_WHY[earChoice()] || '';
  for (const b of document.querySelectorAll('[data-ear]')) b.setAttribute('aria-pressed', String(b.dataset.ear === earChoice()));
}
function earSet(who) {
  store.set('cortexEarPick', who);
  earShow();
}
// ---------- ce qui a été entendu : montré, corrigé, répété ----------
const vEdit = $('#vedit');
function heardShow(text, fixes = []) {
  editClose();
  $('#vyou').textContent = text;
  $('#vnames').textContent = fixes.map((f) => `${f.to} (entendu « ${f.from} »)`).join(', ');
  $('#vnames').hidden = !fixes.length;
}
function editClose() { vEdit.hidden = true; $('#vyou').hidden = false; }
// Cortex a déjà agi d'après la phrase mal entendue (12 € au lieu de 20) : la corriger ou la redire défait d'abord ce qu'il a
// fait, sinon il y en aurait deux. Dit avant, sur le bouton et sous la case.
let before = new Set(); // ce qui était fait avant cette phrase : jamais touché
const acted = new Map(); // id → ligne : ce que cette phrase a fait, même si Cortex, redémarré, ne sait plus l'annuler
const wrongDone = () => direct.did().filter((e) => !before.has(e.id));
function wrongShow() {
  for (const e of wrongDone()) acted.set(e.id, e.line);
  const lines = wrongDone().map((e) => `« ${e.line} »`);
  $('#vredo').textContent = $('#veditNo').textContent = lines.length ? 'Annuler et répéter' : 'Répéter';
  $('#veditWhy').textContent = lines.length ? `« Envoyer » annule d'abord : ${lines.join(', ')}.` : '';
  $('#veditWhy').hidden = !lines.length;
}
// → vrai : plus rien de faux derrière. Faux : dit pourquoi, et rien de nouveau ne part.
async function takeWrongBack() {
  const chat = state.chatId;
  try {
    let r;
    for (let i = 0; ; i++) { // la réponse coupée ici finit peut-être d'écrire là-bas
      r = await getJson('/api/actions?chat=' + encodeURIComponent(chat));
      if (state.chatId !== chat) return false;
      drawDirect(r);
      if (!r.running) break;
      if (i > 20) throw new Error('Cortex finit encore ce que tu as dit. Réessaie dans un instant.');
      await new Promise((ok) => setTimeout(ok, 250));
    }
    const known = new Set([...(r.done || []), ...(r.undone || [])].map((e) => e.id));
    const lost = [...acted].filter(([id]) => !known.has(id)).map(([, line]) => `« ${line} »`);
    if (lost.length) throw new Error(`Cortex ne peut plus annuler ${lost.join(', ')} : supprime-le toi-même.`);
    const wrong = wrongDone();
    if (!wrong.length) return true;
    const left = await direct.takeBack(wrong.map((e) => e.id));
    if (left) throw new Error(`Pas annulé : ${left}.`);
    toast(`Annulé : ${wrong.map((e) => e.line).join(', ')}`, 6000);
    return true;
  } catch (e) { toast(`${said(e).message} Rien de nouveau n'est parti.`, 8000); return false; }
}
async function repeat() {
  vout.unlock(); // pendant le geste
  talk.hold();
  if (await takeWrongBack()) { editClose(); talk.again(); }
}
let touched = ''; // la réponse proposée qu'on vient de toucher
const talk = window.CortexTalk.voiceTalk({
  phase: (p, text, trouble) => {
    vEl.dataset.phase = p;
    vEl.toggleAttribute('data-trouble', trouble);
    $('#vfix').hidden = p === 'listen' || !$('#vyou').textContent || !vEdit.hidden;
    $('#vstate').textContent = text || PHASE[p];
    $('#vorb').setAttribute('aria-label', trouble ? 'Réessayer' : ORB[p]);
  },
  heard: (text, fixes) => { before = new Set(direct.did().map((e) => e.id)); acted.clear(); if (text !== touched) touched = ''; heardShow(text, fixes); spoken = text ? { text } : null; },
  ear: earChoice,
  who: (who) => { if (APPLE) earShow(who); },
  trace: (t) => { post('/api/voice/trace', { ...t, ios: IOS, app: Boolean(navigator.standalone) }).catch(() => {}); }, // sans réseau : perdue, tant pis
  fix: (text, signal) => post('/api/stt/names', { text }, { signal }),
  answer: (md) => { $('#vbot').innerHTML = answerHtml(md); $('#vbot').scrollTop = $('#vbot').scrollHeight; },
  offer: (html) => { $('#vsay').innerHTML = html; $('#vsay').hidden = !html; },
  level: (n) => { $('#vorb').style.setProperty('--lvl', n.toFixed(2)); },
  waiting: (n) => { $('#vcardsText').textContent = n > 1 ? `${n} cartes attendent ton accord : dis « ok », ou touche-les.` : 'Une carte attend ton accord : dis « ok », ou touche-la.'; $('#vcards').hidden = !n; },
  money: (on) => { $('#vmoney').hidden = !on; },
  cards: () => state.actions.filter((a) => !a.autoAt && a.type !== 'site_login').length, // un mail qui part seul n'attend plus rien
  desk: (fresh) => { if (fresh) deskOld = deskCard()?.id; return deskShow(); },
  hands: () => hands,
  busy: () => state.busy,
  abort: () => state.ctrl?.abort(),
  // une réponse proposée puis touchée est écrite par l'assistant, pas dite par toi : elle prépare une carte, elle n'écrit rien seule
  ask: (text, { retry, onText, onSay, onStep }) => { spoken = null; return send(text, { retry, said: text !== touched, voice: { onText, onSay, onStep } }); },
  transcribe: (audio, signal) => { spoken = { audio }; return hear(audio, signal); },
  explain: (e) => said(e).message,
}, vout);
vout.onStart = talk.onStart;
vout.onIdle = talk.onIdle;
vout.onTrouble = (how) => { if (talk.isOpen()) talk.onTrouble(how); else toast(how === 'bloque' ? 'Le téléphone bloque le son : touche l\'écran, puis réessaie.' : 'Pas de voix disponible ici.', 4000); };
// ---------- un site attend (se connecter, un code) : un gros bouton vers l'écran du serveur, puis la voix reprend ----------
let deskOld = ''; // la carte d'une question d'avant : son bouton reste dans la conversation écrite
const deskCard = () => state.actions.find((a) => a.type === 'site_login');
function deskShow() {
  const a = deskCard();
  const on = Boolean(a && a.id !== deskOld);
  $('#vdesk').hidden = !on;
  if (on) { $('#vdeskGo').textContent = window.CortexDesk.label(a); $('#vdeskHost').textContent = window.CortexDesk.host(a); }
  return on;
}
// micro, voix et écran allumé rendus avant de partir ; la vue prend la place du mode vocal : Retour mène à la conversation
function deskGo() {
  const a = deskCard();
  if (!a) return;
  if (state.busy) state.ctrl?.abort();
  talk.close();
  vEl.hidden = true;
  layers.delete('voice');
  remember();
  location.replace(window.CortexDesk.href(a, state.chatId, { voice: true }));
}
$('#vdeskGo').addEventListener('click', deskGo);
// back : au retour de cet écran, ce qui rend la suite à demander ({ text } ou { error, again }) ; → vrai si l'écran vocal est ouvert
function openVoice(back) {
  if (!talk.supported()) { toast('Le mode vocal a besoin de la reconnaissance de la parole : Chrome sur Android, Safari sur iPhone.', 5000); return false; }
  if (talk.isOpen()) return true;
  goScreen('chat');
  vEl.hidden = false;
  openLayer('voice', closeVoice);
  // sa suite est écrite par Cortex, pas dite par toi (said) ; l'écran vocal fermé entre-temps, elle se lit
  talk.open(back && (async () => { const r = await back(); touched = r.text || ''; if (r.text && !talk.isOpen()) send(r.text); return r; }));
  return true;
}
function closeVoice() {
  if (!talk.isOpen()) return;
  talk.close();
  spoken = null;
  editClose();
  vEl.hidden = true;
  dropLayer('voice');
  stick(true);
}
$('#vorb').addEventListener('click', talk.tap);
$('#vsay').addEventListener('click', (e) => { const b = e.target.closest('[data-say]'); if (b) { touched = b.dataset.say; talk.say(touched); } });
$('#vredo').addEventListener('click', repeat);
$('#vedits').addEventListener('click', () => {
  talk.hold();
  $('#veditText').value = $('#vyou').textContent;
  $('#vyou').hidden = $('#vfix').hidden = true;
  vEdit.hidden = false;
  wrongShow();
  $('#veditText').focus();
});
vEdit.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#veditText').value.trim();
  const send = vEdit.querySelector('[type="submit"]');
  if (!text || send.disabled) return;
  send.disabled = true;
  vout.unlock();
  const wrong = wrongDone().length;
  const ok = await takeWrongBack().finally(() => { send.disabled = false; });
  if (!ok || !talk.isOpen()) return;
  editClose();
  // une carte, ou autre chose qui ne s'annule pas d'ici : dit à l'assistant. La phrase est alors de la page, pas de toi (said) : au plus une carte
  const wrote = !wrong && [...log.querySelectorAll('.bot')].at(-1)?.dataset.wrote;
  touched = wrote ? `Je corrige ce que tu as entendu : ${text}` : '';
  talk.say(touched || text);
});
$('#veditNo').addEventListener('click', repeat);
$('#vear').addEventListener('click', () => { earSet(earWho === 'apple' ? 'cortex' : 'apple'); toast(EAR_WHY[earChoice()], 6000); talk.again(); });
$('#earPick').addEventListener('click', (e) => { const b = e.target.closest('[data-ear]'); if (b) earSet(b.dataset.ear); });
$('#vclose').addEventListener('click', closeVoice);
$('#vbot').addEventListener('click', (e) => { if (e.target.closest('a.wl')) { closeVoice(); linkTap(e); } });
$('#vhands').addEventListener('click', () => vHands(!hands));
$('#vtype').addEventListener('click', () => { closeVoice(); goScreen('chat'); q.focus(); });
$('#vcardsGo').addEventListener('click', closeVoice);
$('#vmoneyWhy').textContent = window.CortexAssistantMoney.WHY;
$('#vmoneyGo').addEventListener('click', talk.accept);
$('#talk').addEventListener('click', () => openVoice());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') talk.show(); else talk.hide(); });
window.addEventListener('pagehide', talk.hide);
vHands(hands);
earShow();

