// public/login.html : la connexion d'un autre appareil (mode serveur). Étape 1 : identifiant et mot de passe Cortex.
// Étape 2, quand un second facteur est réglé : clé d'accès (WebAuthn), code à 6 chiffres ou code de récupération.
// Après une connexion par code, l'appareil peut garder une clé d'accès (mot de passe redemandé par le serveur).
'use strict';
const $ = (id) => document.getElementById(id);
const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)).buffer;
const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Connexion impossible.');
  return j;
};
const say = (t) => { $('err').textContent = t || ''; };
// un brouillon du téléphone (public/m/kept.js) trop vieux est effacé, même si personne ne se reconnecte ; jamais montré ici
try { const kept = JSON.parse(localStorage.getItem('cortexTyped')); if (kept && !(Date.now() - kept.at < 6 * 3600e3)) localStorage.removeItem('cortexTyped'); } catch { /* rien */ }
let step = null; // { ticket, options } de l'étape 2
// le serveur a redémarré : la session de cet appareil ne suffit plus, la clé des secrets attend le mot de passe
const restarted = /[?&]verrou=1(&|$)/.test(String(location.search || ''));
if (restarted) { say('Cortex a redémarré : reconnecte-toi pour le rouvrir.'); $('keepRow').hidden = false; }

// « Rester déverrouillé » coché (serveur redémarré) : choisi dès la connexion, avant d'ouvrir Cortex
const done = async () => {
  if (restarted && $('keep').checked) { try { await post('/api/remote/keep', { on: true }); } catch { /* réglable ensuite dans Ce que voit Cortex */ } }
  location.replace('/');
};
const credJSON = (c) => ({
  id: c.id, rawId: toB64u(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
  response: Object.fromEntries(['clientDataJSON', 'authenticatorData', 'signature', 'userHandle', 'attestationObject']
    .filter((k) => c.response[k]).map((k) => [k, toB64u(c.response[k])])),
});

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (step) return;
  $('go').disabled = true; say('');
  try {
    const j = await post('/api/auth/login', { user: $('user').value, password: $('pw').value });
    if (j.step !== 'second') return done();
    step = j;
    $('go').hidden = true; $('second').hidden = false;
    $('usekey').hidden = !j.options;
    if (j.options) useKey(); else $('code').focus();
  } catch (err) { say(err.message); }
  $('go').disabled = false;
});

async function useKey() {
  say('');
  try {
    const o = step.options;
    const c = await navigator.credentials.get({ publicKey: { challenge: fromB64u(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification,
      allowCredentials: o.allowCredentials.map((a) => ({ type: 'public-key', id: fromB64u(a.id) })) } });
    await post('/api/auth/second', { ticket: step.ticket, passkey: credJSON(c) });
    done();
  } catch (err) { say(err.name === 'NotAllowedError' ? 'Clé d\'accès annulée : réessaie, ou tape un code.' : err.message); }
}
$('usekey').addEventListener('click', useKey);

$('sendcode').addEventListener('click', async () => {
  const v = $('code').value.trim();
  if (!v) return;
  say('');
  try {
    await post('/api/auth/second', /^[\d\s]{6,7}$/.test(v) ? { ticket: step.ticket, totp: v } : { ticket: step.ticket, recovery: v });
    if (!window.PublicKeyCredential) return done();
    $('second').hidden = true; $('addkey').hidden = false; // connecté par code : proposer une clé d'accès
  } catch (err) { say(err.message); if (/recommence/i.test(err.message)) setTimeout(() => location.reload(), 1500); } // ticket usé : retour à l'étape 1
});

$('addno').addEventListener('click', done);
$('addyes').addEventListener('click', async () => {
  say('');
  try {
    const o = await post('/api/remote/passkey/options', { password: $('pw').value });
    const c = await navigator.credentials.create({ publicKey: {
      challenge: fromB64u(o.challenge), rp: o.rp, timeout: o.timeout, attestation: o.attestation, authenticatorSelection: o.authenticatorSelection,
      user: { id: fromB64u(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: o.pubKeyCredParams, excludeCredentials: (o.excludeCredentials || []).map((x) => ({ type: 'public-key', id: fromB64u(x.id) })),
    } });
    await post('/api/remote/passkey', { response: { ...credJSON(c), response: { ...credJSON(c).response, transports: c.response.getTransports ? c.response.getTransports() : [] } }, name: /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Appareil' });
    done();
  } catch (err) { say(err.name === 'NotAllowedError' ? 'Ajout annulé.' : err.message); }
});
