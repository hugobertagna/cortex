// public/bureau.html : la vue du Chrome du serveur (noVNC, servi par Cortex), pensée pour le téléphone. Tu touches un
// champ dans l'image, puis tu écris dans le champ du bas : le clavier du téléphone s'affiche normalement et Bitwarden
// peut remplir (mode 🔒) ; chaque changement est retapé à distance. Ensuite « C'est fait » sur la carte de
// l'assistant le fait reprendre.
import RFB from '/vendor/novnc/core/rfb.js';
import keysymdef from '/vendor/novnc/core/input/keysymdef.js';
import { typed, keysFor } from '/bureau-keys.js';

const $ = (id) => document.getElementById(id);
const state = (t) => { $('state').textContent = t; };
const KEY = { Return: [0xff0d, 'Enter'], Tab: [0xff09, 'Tab'], BackSpace: [0xff08, 'Backspace'], Escape: [0xff1b, 'Escape'] };

const info = await fetch('/api/desktop').then((r) => (r.ok ? r.json() : Promise.reject(new Error('Connexion Cortex requise'))));
const rfb = new RFB($('screen'), `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/desktop/ws`, { credentials: { password: info.password } });
rfb.focusOnClick = false; // le clavier vient du champ du bas, jamais du canevas (qui ne l'ouvre pas sur iPhone)
rfb.resizeSession = false;
rfb.addEventListener('connect', () => state('Connecté'));
rfb.addEventListener('disconnect', () => state('Déconnecté'));
rfb.addEventListener('credentialsrequired', () => rfb.sendCredentials({ password: info.password }));

// ---------- l'affichage : ajusté à l'écran, ou zoom 1:1 où l'on glisse pour se déplacer (un toucher reste un clic) ----------
const fit = (on) => {
  rfb.scaleViewport = on;
  rfb.clipViewport = !on;
  rfb.dragViewport = !on;
  $('zoom').classList.toggle('on', !on);
  $('zoom').textContent = on ? 'Zoom' : 'Ajuster';
};
fit(true);
$('zoom').addEventListener('click', () => fit(!rfb.scaleViewport));

// ---------- la saisie ----------
const txt = $('txt');
let sent = ''; // ce que le serveur a déjà reçu de ce champ
const press = ([sym, code]) => rfb.sendKey(sym, code);
const flush = () => {
  const d = typed(sent, txt.value);
  for (let i = 0; i < d.back; i++) press(KEY.BackSpace);
  for (const sym of keysFor(d.add, keysymdef)) rfb.sendKey(sym);
  sent = txt.value;
};
const reset = () => { txt.value = ''; sent = ''; };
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
  txt.placeholder = on ? 'Mot de passe (Bitwarden au-dessus du clavier)' : 'Touche un champ là-haut, puis écris ici';
  $('pw').classList.toggle('on', on);
  $('pw').setAttribute('aria-pressed', String(on));
  txt.focus();
};
$('pw').addEventListener('click', () => pwMode(txt.type !== 'password'));
// les touches gardent le clavier ouvert (pointerdown sans perdre le focus du champ)
for (const [id, k] of [['enter', 'Return'], ['tab', 'Tab'], ['back', 'BackSpace'], ['esc', 'Escape']]) {
  $(id).addEventListener('pointerdown', (e) => e.preventDefault());
  $(id).addEventListener('click', () => {
    flush();
    press(KEY[k]);
    if (k === 'BackSpace') { const v = [...txt.value]; v.pop(); txt.value = v.join(''); sent = txt.value; } else reset();
  });
}
// changer de champ là-haut : on repart d'un champ vide en bas (rien n'est effacé à distance)
$('screen').addEventListener('pointerup', reset);
$('done').addEventListener('click', () => { reset(); rfb.disconnect(); window.close(); history.back(); });
