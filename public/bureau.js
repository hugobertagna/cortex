// public/bureau.html : la vue du Chrome du serveur (noVNC, servi par Cortex), pensée pour le téléphone. Tu touches un
// champ dans l'image : le clavier du téléphone s'ouvre sur le champ du bas (Bitwarden peut remplir, mode 🔒) et chaque
// changement est retapé à distance. Un doigt qui glisse fait défiler la page, pincer agrandit le site, ← ⟳ et 🌐 sont
// les boutons du navigateur. Ouverte depuis une carte « Connexion » (?a=carte&c=conversation, v=1 : le mode vocal, pc=1 : la
// page du PC), elle ouvre la page de connexion du site, et « C'est fait » ramène à la conversation, qui reprend seule.
import RFB from '/vendor/novnc/core/rfb.js';
import keysymdef from '/vendor/novnc/core/input/keysymdef.js';
import { typed, keysFor, backTo, asScroll } from '/bureau-keys.js';

const $ = (id) => document.getElementById(id);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };
const state = (t, cls = '') => { $('state').textContent = t; $('state').className = cls; };
const veil = (t) => { $('veil').textContent = t || ''; $('veil').hidden = !t; };
const KEY = {
  Return: [0xff0d, 'Enter'], Tab: [0xff09, 'Tab'], BackSpace: [0xff08, 'Backspace'], Escape: [0xff1b, 'Escape'],
  Left: [0xff51, 'ArrowLeft'], Delete: [0xffff, 'Delete'], T: [0x74, 'KeyT'], F5: [0xffc2, 'F5'], L: [0x6c, 'KeyL'], Alt: [0xffe9, 'AltLeft'], Ctrl: [0xffe3, 'ControlLeft'],
};
const params = new URLSearchParams(location.search);
const fromCard = Boolean(params.get('a'));

// ---------- un doigt qui glisse fait défiler (ajusté à l'écran) ; en zoom 1:1 il déplace la vue ----------
// noVNC traduit déjà deux doigts en molette : le geste d'un doigt prend le même chemin, depuis là où il a commencé
const nativeGesture = RFB.prototype._handleGesture;
RFB.prototype._handleGesture = function (ev) {
  if (ev.detail?.type !== 'drag' || this.dragViewport) return nativeGesture.call(this, ev);
  if (ev.type === 'gesturestart') this._cortexStart = { x: ev.detail.clientX, y: ev.detail.clientY };
  const fake = asScroll(ev.type, ev.detail, this._cortexStart);
  if (ev.type === 'gestureend') this._cortexStart = null;
  return nativeGesture.call(this, fake);
};

let info = null;
let rfb = null;
let wait = 1000; // le délai avant de se reconnecter, doublé à chaque échec (10 s au plus)
let retry = null;
let leaving = false;

async function connect() {
  clearTimeout(retry);
  if (leaving) return;
  if (!info) {
    try {
      const r = await fetch('/api/desktop');
      if (r.status === 401) { location.replace('/login.html'); return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { state(j.error || 'Vue indisponible', 'ko'); veil(j.error || 'La vue du navigateur ne répond pas.'); return; }
      info = j;
    } catch { state('Hors ligne', 'ko'); veil('Pas de réseau : nouvel essai dans un instant…'); retry = setTimeout(connect, wait); wait = Math.min(wait * 2, 10000); return; }
  }
  state('Connexion…');
  rfb?.disconnect();
  rfb = new RFB($('screen'), `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/desktop/ws`, { credentials: { password: info.password } });
  rfb.focusOnClick = false; // le clavier vient du champ du bas, jamais du canevas (qui ne l'ouvre pas sur iPhone)
  rfb.resizeSession = false;
  fit(fitted);
  rfb.addEventListener('connect', () => { wait = 1000; state('Connecté', 'ok'); veil(''); openSite(); });
  rfb.addEventListener('disconnect', () => {
    if (leaving) return;
    state('Coupé · reconnexion…', 'ko');
    veil('La connexion au serveur a été coupée. Reconnexion…');
    retry = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 10000);
  });
  rfb.addEventListener('credentialsrequired', () => rfb.sendCredentials({ password: info.password }));
}
// le téléphone verrouillé puis rallumé : on se reconnecte tout de suite
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && $('state').classList.contains('ko')) { wait = 1000; connect(); }
});

// ---------- le bon onglet : la page de connexion du site, une fois par carte ----------
// Son adresse vient de la carte, relue chez Cortex, jamais de l'adresse de cette page : un lien piégé n'ouvre rien ici.
// Un nouvel onglet : celui de l'assistant garde sa page. Un code, une vérification : c'est sa page à lui qu'il faut voir.
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function readCard() {
  try {
    const j = await (await fetch('/api/actions?chat=' + encodeURIComponent(params.get('c') || ''))).json();
    return j.actions.find((x) => x.id === params.get('a') && x.type === 'site_login') || null;
  } catch { return null; }
}
const DONE = 'cortexDesk:' + params.get('a');
const opened = { get() { try { return sessionStorage.getItem(DONE); } catch { return null; } }, set() { try { sessionStorage.setItem(DONE, '1'); } catch { /* navigation privée */ } } };
let opening = false;
async function openSite() {
  if (!fromCard || opening || opened.get()) return;
  opening = true;
  const a = await readCard();
  const mine = rfb;
  if (a?.url && !a.need) {
    veil('J\'ouvre la page de connexion…');
    combo(KEY.Ctrl, KEY.T);
    await pause(500); // l'onglet neuf, son adresse prête à être tapée
    if (rfb === mine && $('state').classList.contains('ok') && !leaving) {
      opened.set();
      for (const sym of keysFor(a.url, keysymdef)) rfb.sendKey(sym);
      press(KEY.Delete); // ce que Chrome propose à la suite de l'adresse
      press(KEY.Return);
      veil('');
    }
  }
  opening = false;
}

// ---------- l'affichage : ajusté à l'écran, ou zoom 1:1 où l'on glisse pour se déplacer (un toucher reste un clic) ----------
let fitted = true;
function fit(on) {
  fitted = on;
  if (rfb) { rfb.scaleViewport = on; rfb.clipViewport = !on; rfb.dragViewport = !on; }
  $('zoom').classList.toggle('on', !on);
  $('zoom').setAttribute('aria-pressed', String(!on));
  $('zoom').title = on ? 'Zoom 1:1 (glisse pour te déplacer)' : "Ajuster à l'écran";
}
$('zoom').addEventListener('click', () => fit(!fitted));

// ---------- la saisie ----------
const txt = $('txt');
let sent = ''; // ce que le serveur a déjà reçu de ce champ
const press = ([sym, code]) => rfb?.sendKey(sym, code);
const combo = (mod, key) => { if (!rfb) return; rfb.sendKey(mod[0], mod[1], true); press(key); rfb.sendKey(mod[0], mod[1], false); };
const flush = () => {
  const d = typed(sent, txt.value);
  for (let i = 0; i < d.back; i++) press(KEY.BackSpace);
  for (const sym of keysFor(d.add, keysymdef)) rfb?.sendKey(sym);
  sent = txt.value;
};
const PLACE = 'Touche un champ là-haut, puis écris ici';
const reset = () => { txt.value = ''; sent = ''; if (txt.type !== 'password') txt.placeholder = PLACE; };
txt.addEventListener('input', flush);
// Entrée du clavier : validée à distance, et le champ repart vide (un mot de passe n'y reste pas)
txt.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  flush();
  press(KEY.Return);
  reset();
});
const pwMode = (on) => {
  reset();
  txt.type = on ? 'password' : 'text';
  txt.autocomplete = on ? 'current-password' : 'username';
  txt.placeholder = on ? 'Mot de passe (Bitwarden au-dessus du clavier)' : PLACE;
  $('pw').classList.toggle('on', on);
  $('pw').setAttribute('aria-pressed', String(on));
  txt.focus();
};
$('pw').addEventListener('click', () => pwMode(txt.type !== 'password'));
// les touches gardent le clavier ouvert (pointerdown sans perdre le focus du champ)
const keepFocus = (id) => $(id).addEventListener('pointerdown', (e) => e.preventDefault());
for (const [id, k] of [['enter', 'Return'], ['tab', 'Tab'], ['back', 'BackSpace'], ['esc', 'Escape']]) {
  keepFocus(id);
  $(id).addEventListener('click', () => {
    flush();
    press(KEY[k]);
    if (k === 'BackSpace') { const v = [...txt.value]; v.pop(); txt.value = v.join(''); sent = txt.value; } else reset();
  });
}
// « Coller » : ce que le téléphone a copié (un code reçu par SMS, une adresse) est tapé dans le champ choisi
keepFocus('paste');
$('paste').addEventListener('click', async () => {
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch { /* refusé, ou pas de presse-papiers */ }
  if (!t) { txt.focus(); txt.placeholder = 'Appui long ici → Coller'; return; }
  txt.value += t.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  flush();
  txt.focus();
});

// ---------- les boutons du navigateur ----------
for (const id of ['goBack', 'reload', 'addr']) keepFocus(id);
$('goBack').addEventListener('click', () => { reset(); combo(KEY.Alt, KEY.Left); });
$('reload').addEventListener('click', () => { reset(); press(KEY.F5); });
$('addr').addEventListener('click', () => {
  reset();
  combo(KEY.Ctrl, KEY.L); // la barre d'adresse du Chrome du serveur, son texte sélectionné : ce qu'on tape le remplace
  txt.placeholder = 'Adresse ou recherche, puis Entrée';
  txt.focus();
});

// ---------- toucher la page : le clic part, et le clavier s'ouvre sur le champ du bas ----------
let auto = store.get('cortexDeskKbd') !== '0';
const autoKbd = (on) => { auto = on; store.set('cortexDeskKbd', on ? '1' : '0'); $('kbd').classList.toggle('on', on); $('kbd').setAttribute('aria-pressed', String(on)); };
autoKbd(auto);
$('kbd').addEventListener('click', () => { autoKbd(!auto); if (!auto) txt.blur(); });
let down = null;
$('screen').addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now(), n: e.isPrimary }; }, true);
$('screen').addEventListener('pointerup', (e) => {
  const tap = down && down.n && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12 && Date.now() - down.t < 600;
  down = null;
  if (!tap) return;
  reset(); // un autre champ là-haut : on repart d'un champ vide en bas (rien n'est effacé à distance)
  if (auto) txt.focus({ preventScroll: true }); // dans le geste : iPhone ouvre le clavier
}, true);

// ---------- l'aide, une fois ----------
if (store.get('cortexDeskHint') !== '1') $('hint').hidden = false;
$('hintOk').addEventListener('click', () => { $('hint').hidden = true; store.set('cortexDeskHint', '1'); });

// ---------- sortir ----------
const done = $('done');
if (fromCard) { done.textContent = "C'est fait"; done.classList.add('go'); done.title = 'Retour à la conversation : Cortex reprend'; }
done.addEventListener('click', () => {
  leaving = true;
  reset();
  clearTimeout(retry);
  rfb?.disconnect();
  // depuis la carte : retour à la conversation, qui valide la carte et reprend
  if (fromCard) { location.replace(backTo(location.search)); return; }
  window.close();
  history.back();
});

connect();
