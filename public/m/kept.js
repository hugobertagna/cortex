// Cortex sur téléphone : la session du serveur se termine (401) pendant une saisie. La page de connexion s'ouvre, et ce qui
// était tapé ou dit revient après, là où l'on était. Chaque saisie s'inscrit depuis son script (registerKept) ; boot.js
// rend le tout (restoreTyped). Règles : gardé sur ce téléphone seulement, de la fin de la session à la connexion suivante,
// 6 h au plus (public/login.js l'efface aussi) ; jamais un mot de passe, une clé ni un jeton ; jamais renvoyé tout seul :
// un envoi repart au toucher, avec son numéro d'avant, que le serveur ne prend pas deux fois. Une photo n'est pas gardée :
// c'est dit. Les réponses aux mails et les notes ont leur propre garde (cortexReplies, reply.js ; cortexNotes, note-edit.js).
'use strict';
const TYPED = 'cortexTyped'; // et public/login.js
const TYPED_MS = 6 * 3600e3;
// registerKept(nom, { save() → ce qui est tapé, en JSON, ou rien ; restore(v) → une phrase à dire, ou rien })
const keepers = new Map();
const registerKept = (name, k) => { keepers.set(name, k); };
const forgetKey = (k) => { try { localStorage.removeItem(k); } catch { /* navigation privée */ } };

// ce qui est tapé dans les cases, et dans chaque saisie inscrite
function typedNow() {
  const drafts = { ...state.drafts };
  if (onScreen().box) drafts[state.view] = q.value;
  const asked = state.asking || state.unsent?.text;
  if (asked) drafts.chat = [asked, drafts.chat].filter((x) => x?.trim()).join('\n'); // une question partie sans réponse
  const parts = {};
  for (const [name, k] of keepers) {
    let v = null;
    try { v = k.save(); } catch { /* les autres sont gardées quand même */ }
    if (v) parts[name] = v;
  }
  return { drafts: Object.fromEntries(Object.entries(drafts).filter(([, t]) => t?.trim())), parts };
}
function keepTyped() {
  const v = { at: Date.now(), who: $('#hubLine').textContent, view: state.view, ...typedNow() };
  if (reading()) v.note = { id: nbody.dataset.id, absent: history.state?.absent, today: nstate.today };
  if (v.drafts.chat && state.about) v.about = state.about;
  const put = () => localStorage.setItem(TYPED, JSON.stringify(v));
  try { put(); } catch { // plus de place : le son d'une phrase dite est le seul gros morceau
    if (v.parts.voice) v.parts.voice = { lost: true };
    try { put(); } catch { /* navigation privée */ }
  }
}
// la session finie : la page de connexion. Une fois : une autre demande refusée entre-temps ne change rien
function signIn() {
  if (state.leaving) return;
  state.leaving = true;
  keepTyped();
  dropUnsent(); // it comes back in the box, once
  location.replace('/login.html');
}
// rendue telle quelle par Retour depuis la page de connexion : relue, sinon elle n'écouterait plus aucun refus
window.addEventListener('pageshow', (e) => { if (e.persisted && state.leaving) location.reload(); });
// « Verrouiller », « Changer de personne » : tout ce qui n'est pas parti est effacé de ce téléphone
function forgetTyped() {
  forgetKey(TYPED);
  forgetKey(REPLIES);
  forgetKey(NOTES_KEPT); // note-edit.js
  drawKept();
  live.clear();
  dropUnsent();
}
// la question que Cortex n'a pas reçue (chat.js) : plus gardée ici
function dropUnsent() { if (state.unsent || lastChat()?.unsent) { state.unsent = null; remember(); } }
const typedLeft = () => { const v = typedNow(); return Boolean(keptReplies().length || Object.keys(keptNotes()).length || Object.keys(v.drafts).length || Object.keys(v.parts).length); };

// rendu une fois, puis effacé ; trop vieux : effacé seulement
function takeTyped() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(TYPED)); } catch { /* rien de lisible */ }
  forgetKey(TYPED);
  return v && Date.now() - v.at < TYPED_MS && v.parts && v.drafts ? v : null;
}
// un texte remis dans la case d'un écran, devant ce qui y est déjà
function putBack(view, text) {
  const here = state.view === view;
  const all = [text, here ? q.value : state.drafts[view]].filter((x) => x?.trim()).join('\n');
  if (here) { q.value = all; grow(); keepState(); } else state.drafts[view] = all;
}
// chatBack : la dernière conversation revient (restoreChat), et oublierait le mail dont on parlait
async function restoreTyped(v, chatBack) {
  if (v.who) { // plusieurs personnes sur ce serveur : rendu à la même seulement
    let me;
    try { me = await fetch('/hub/me').then((r) => (r.status === 200 ? r.json() : null)); } catch { store.set(TYPED, JSON.stringify(v)); return; }
    if (me?.label !== v.who) { forgetTyped(); return; }
  }
  if (state.view !== v.view) goScreen(v.view);
  if (v.note) { nstate.today = v.note.today || nstate.today; openNoteView(v.note.id, { absent: v.note.absent || false }); }
  for (const [view, text] of Object.entries(v.drafts)) putBack(view, text);
  const say = [];
  for (const [name, k] of keepers) if (v.parts[name]) { const x = k.restore(v.parts[name], v); if (x) say.push(x); }
  if (v.about) { aboutMail(v.about); chatBack.then(() => { if (!state.about && q.value.trim()) aboutMail(v.about); }); }
  if (say.length || Object.keys(v.drafts).length || Object.keys(v.parts).length) toast(['Ce que tu tapais est revenu : relis, puis envoie.', ...say].join(' '), say.length ? 8000 : 3000); // il couvre la saisie : court
}

// ce que l'utilisateur a changé dans une carte ou un formulaire, puis remis ; jamais « Première fois que tu lui écris »
const fieldsIn = (el) => [...el.querySelectorAll('input, textarea, select')].map((x) => [x.name || x.dataset.f || x.dataset.mid, x]).filter(([n, x]) => n && n !== 'known' && !['password', 'file'].includes(x.type));
function changedIn(el) {
  const out = {};
  for (const [n, x] of fieldsIn(el)) {
    if (x.type === 'checkbox') { if (x.checked !== x.defaultChecked) out[n] = x.checked; continue; }
    const first = x.tagName === 'SELECT' ? ([...x.options].find((o) => o.defaultSelected) || x.options[0])?.value : x.defaultValue;
    if (x.value !== first) out[n] = x.value;
  }
  return Object.keys(out).length ? out : null;
}
function fillIn(el, v) {
  for (const [n, x] of fieldsIn(el)) {
    if (!(n in v)) continue;
    if (x.type === 'checkbox') x.checked = v[n]; else x.value = v[n];
    x.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
