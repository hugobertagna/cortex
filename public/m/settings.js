// Cortex sur téléphone : la page « Réglages » (⋯), les feuilles qu'elle ouvre (ce que voit Cortex, santé, voix) et le
// serveur verrouillé.
'use strict';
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

// ---------- la page ⋯ : chaque ligne dit où en est ce qu'elle ouvre ----------
const moreBox = $('#moreBox');
const line = (id, text, bad = false) => { const el = $(id); el.textContent = text; el.classList.toggle('late', bad); };
const count = (n, one, many) => (n ? `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}` : '');
function moreShow() {
  drawTheme();
  $('#speak').checked = state.speak;
  autoSortShow($('#moreAuto'), { report: false });
  window.CortexTricountPart.mount($('#moreTriPart'), autoSortHost);
  if ($('#moreMoney').firstChild) window.CortexAssistantMoney.load(); else window.CortexAssistantMoney.mount($('#moreMoney'), autoSortHost);
  for (const s of ['#lockBtn', '#hubSwitch']) unsure($(s));
  getJson('/api/health').then((r) => line('#healthLine', window.CortexHealth.summary(r.items), r.items.some((i) => i.level === 'bad'))).catch(() => {});
  getJson('/api/sources').then((r) => {
    const sum = (k) => r.accounts.reduce((n, a) => n + (a[k] || 0), 0);
    line('#seeingLine', [count(sum('mails'), 'mail', 'mails'), count(r.notes, 'note', 'notes'), count(r.accounts.filter((a) => a.events != null).length, 'agenda', 'agendas')].filter(Boolean).join(', ') || 'Notes, mails, agendas');
    $('#pushRow').hidden = !r.server; // seul un serveur, toujours allumé, prévient un téléphone
    if (r.server) renderPush();
  }).catch(() => {});
  getJson('/api/voice').then((r) => line('#voiceLine', { elevenlabs: 'Brian (ElevenLabs)', narrateur: 'Le narrateur du serveur', piper: 'La voix du serveur' }[r.voice] || 'Celle du téléphone')).catch(() => {});
  getJson('/api/remote').then((r) => { $('#lockBtn').hidden = !r.remote; }).catch(() => {}); // une session à distance seulement
}
function moreOpen() { openPanel('more', moreBox, moreClose); moreShow(); }
function moreClose() { closePanel('more', moreBox); }
$('#more').addEventListener('click', moreOpen);
$('#moreBack').addEventListener('click', moreClose);
$('#speak').addEventListener('change', (e) => { unlockVoice(); setSpeak(e.target.checked); });
// partir d'ici exprès : ce qui n'est pas envoyé est effacé du téléphone (kept.js), dit avant, au premier toucher
function sureToLeave(b) {
  if (b.dataset.sure || !typedLeft()) return true;
  b.dataset.sure = '1';
  const small = b.querySelector('small');
  b.dataset.was = small.textContent;
  small.textContent = 'Tes textes pas envoyés seront effacés d\'ici. Touche encore.';
  return false;
}
const unsure = (b) => { if (b.dataset.sure) { b.querySelector('small').textContent = b.dataset.was; delete b.dataset.sure; } };
$('#lockBtn').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  if (!sureToLeave(b)) return;
  b.disabled = true;
  state.leaving = true; // rien n'est plus gardé
  try { await post('/api/remote/logout', {}); } catch (err) {
    if (err.status !== 401) { state.leaving = false; b.disabled = false; toast(said(err).message, 5000); return; }
  }
  forgetTyped();
  location.replace('/login.html');
});
// le thème : celui du téléphone, sinon clair ou sombre (public/theme.js, gardé sur ce téléphone)
const Theme = window.CortexTheme;
function drawTheme() {
  const auto = Theme.choice() === 'system';
  $('#themeSw').checked = auto;
  $('#themePick').hidden = auto;
  for (const b of document.querySelectorAll('[data-theme-set]')) b.setAttribute('aria-pressed', String(b.dataset.themeSet === Theme.choice()));
}
$('#themeSw').addEventListener('change', (e) => { Theme.set(e.target.checked ? 'system' : Theme.current()); drawTheme(); });
$('#themePick').addEventListener('click', (e) => { const b = e.target.closest('[data-theme-set]'); if (b) { Theme.set(b.dataset.themeSet); drawTheme(); } });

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
    return li(a.error ? 'bad' : '', `${esc(a.label)} <small>${esc(a.kind || '')}</small>`, `${what ? what + ' · ' : ''}${a.lastSync ? `mis à jour ${ago(a.lastSync)}` : 'pas encore mis à jour'}${a.error ? ` · ⚠ ${esc(a.error)}` : ''}`);
  }).join('');
  const here = r.mounts.filter((x) => x.here); const away = r.mounts.filter((x) => !x.here);
  box.innerHTML = `
    ${r.locked ? '<div class="now">⚠ Verrouillé depuis son redémarrage : entre ton mot de passe dans le bandeau en haut pour que les comptes reprennent.</div>' : `<div class="now">${r.server ? 'Ton serveur' : 'Ce PC'} est ouvert et à jour.</div>`}
    <h3>Notes</h3><ul>${li('', `${r.notes} notes`, r.onedrive ? `copiées depuis OneDrive ${ago(r.onedrive.lastSync)}${r.onedrive.error ? ` · ⚠ ${esc(r.onedrive.error)}` : ''}` : '')}</ul>
    ${r.onedriveMount ? `<h3>Ton OneDrive</h3><ul>${li(r.onedriveMount.error ? 'bad' : '', r.onedriveMount.mounted ? 'Branché sur le serveur, en lecture seule' : 'Pas encore branché', r.onedriveMount.mounted ? `depuis ${ago(r.onedriveMount.since).replace('il y a ', '')} · un document est téléchargé quand Cortex le lit` : r.onedriveMount.error ? `⚠ ${esc(r.onedriveMount.error)}` : 'en attente du déverrouillage')}</ul>` : ''}
    <h3>Mails et agendas</h3><ul>${accs || li('', 'Aucun compte branché')}</ul>
    <button type="button" class="seenlink" data-accounts>Ajouter ou reconnecter un compte (Gmail, Google, Outlook, iCloud)</button>
    <h3>Dossiers branchés</h3><ul>${here.map((x) => li('', esc(x.label), `${x.files} fichiers lus ici`)).join('')}${away.map((x) => li('away', esc(x.label), `sur ${esc(x.machine || 'un autre PC')} seulement : ${r.server ? 'le serveur ne le voit pas' : 'pas sur ce PC'}`)).join('') || (here.length ? '' : li('', 'Aucun'))}</ul>
    <h3>Lecture des mails (rendez-vous, tâches, dépenses)</h3><ul>${r.mailReading ? `<li class="toggle${r.mailReading.error ? ' bad' : ''}"><span>${
  r.mailReading.elsewhere ? "Faite par ton serveur, pas par ce PC" : r.mailReading.enabled ? `Faite ${r.server ? 'par ton serveur, toujours allumé' : 'par ce PC'}` : `Pas faite ${r.server ? 'par le serveur' : 'ici'}`}<small>${
  r.mailReading.enabled && !r.mailReading.elsewhere ? `dernière lecture ${ago(r.mailReading.lastRun)} · ${r.mailReading.seen} mails utiles lus${r.mailReading.error ? ` · ⚠ ${esc(r.mailReading.error)}` : ''}` : r.server ? 'Le serveur lira tes nouveaux mails, et tes PC arrêteront de le faire' : ''}</small></span>${
  r.server ? `<button type="button" data-mail="${r.mailReading.enabled ? 'off' : 'on'}">${r.mailReading.enabled ? 'Arrêter' : 'Confier au serveur'}</button>` : ''}</li>` : ''}</ul>
    ${r.keep !== undefined ? `<h3>Redémarrages du serveur</h3><ul><li class="toggle"><span>${r.keep ? 'Reste déverrouillé' : 'Se verrouille à chaque redémarrage'}<small>${r.keep
      ? 'Après une mise à jour ou une panne, tes comptes et mails repartent tout seuls. La clé des secrets est gardée sur le disque de la VM.'
      : 'Il faut ton mot de passe après chaque redémarrage, sinon mails et agendas s\'arrêtent. Les mises à jour automatiques attendent aussi. Plus sûr si quelqu\'un copiait le disque de la VM.'}</small></span><button type="button" data-keep="${r.keep ? 'off' : 'on'}">${r.keep ? 'Verrouiller' : 'Rester ouvert'}</button></li></ul>` : ''}
    ${r.backup ? `<h3>Sauvegardes</h3><ul>${li(r.backup.error ? 'bad' : r.backup.latest ? '' : 'off', r.backup.latest ? `Dernière : ${esc(r.backup.latest)} · ${r.backup.count} gardée${r.backup.count > 1 ? 's' : ''}` : 'Pas encore de sauvegarde',
    r.backup.error ? `⚠ ${esc(r.backup.error)}` : 'Chaque jour, chiffrée, dans ton OneDrive (dossier de notes, .cortex-serveur)')}</ul>` : ''}`;
}
// les notifications du serveur (lib/push.js, public/sw.js) : ce téléphone abonné ou non
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushSub() { const reg = await navigator.serviceWorker.register('/sw.js'); return { reg, sub: await reg.pushManager.getSubscription() }; }
async function renderPush() {
  const sw = $('#pushSw');
  if (!pushOk()) {
    sw.disabled = true;
    line('#pushState', /iPhone|iPad/.test(navigator.userAgent) ? 'Sur iPhone : Partager, « Sur l\'écran d\'accueil », puis ouvre Cortex depuis son icône.' : 'Pas dans ce navigateur : ouvre Cortex dans Chrome, ou installe-le sur l\'écran d\'accueil.');
    return;
  }
  let on = false;
  try { const { sub } = await pushSub(); on = Boolean(sub) && (await post('/api/push/state', { endpoint: sub.endpoint })).on; } catch { /* pas de réponse : montré éteint */ }
  sw.checked = on;
  line('#pushState', !on && Notification.permission === 'denied' ? 'Refusé dans les réglages du téléphone : autorise-le pour Cortex.' : 'Seulement quand Cortex a besoin de toi');
}
$('#pushSw').addEventListener('change', async (e) => {
  const sw = e.target;
  sw.disabled = true;
  try { await setPush(sw.checked); } catch (err) { toast(said(err).message, 5000); }
  sw.disabled = false;
  renderPush();
});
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
// brancher quelque chose : la page complète, sur ses comptes (ou l'argent)
function openFull(rub = 'comptes') {
  try { sessionStorage.setItem('cortexFull', '1'); } catch { /* navigation privée */ }
  location.href = '/#' + rub;
}
$('#moneyWire').addEventListener('click', () => openFull('argent'));
$('#seenBody').addEventListener('click', async (e) => {
  if (e.target.closest('[data-accounts]')) { openFull(); return; }
  const b = e.target.closest('button[data-mail], button[data-keep]');
  if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.mail) await post('/api/deduce/enable', { enabled: b.dataset.mail === 'on' });
    else await post('/api/remote/keep', { on: b.dataset.keep === 'on' });
  } catch (err) { toast(said(err).message, 4000); }
  seenShow();
});
function seenOpen() { openPanel('seen', seen, seenClose); seenShow(); }
function seenClose() { closePanel('seen', seen); }
$('#seeing').addEventListener('click', seenOpen);
// plusieurs personnes sur ce serveur (lib/hub.js) : qui est connecté, et changer
fetch('/hub/me').then((r) => (r.status === 200 ? r.json() : null)).then((me) => {
  if (!me) return;
  const b = $('#hubSwitch');
  b.hidden = false;
  $('#hubLine').textContent = me.label;
  b.addEventListener('click', () => { if (!sureToLeave(b)) return; state.leaving = true; forgetTyped(); location.href = '/hub/switch'; });
}).catch(() => {});
$('#seenClose').addEventListener('click', seenClose);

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
function healthOpen() { openPanel('health', healthBox, healthClose); healthShow(); }
function healthClose() { closePanel('health', healthBox); }
$('#healthBtn').addEventListener('click', healthOpen);
$('#healthClose').addEventListener('click', healthClose);
healthBox.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-health-act]');
  if (!b) return;
  const act = b.dataset.healthAct;
  if (act === 'tidy') {
    if (!window.confirm(window.CortexHealth.TIDY_ASK)) return;
    b.disabled = true;
    try { toast(window.CortexHealth.tidied(await post('/api/health/tidy', {})), 4000); await healthShow(); } catch (err) { toast(err.message); b.disabled = false; }
    return;
  }
  if (act === 'bank') return bankOpen();
  if (act === 'claude') return toast('Reconnecte Claude depuis ton PC (panneau de l\'assistant).', 4000);
  if (act === 'sync') {
    b.disabled = true;
    try { await post('/api/accounts/sync', { id: b.dataset.id.replace(/^account:/, '') }); await healthShow(); } catch (err) { toast(err.message); b.disabled = false; }
    return;
  }
  openFull();
});
// l'adresse d'une notification : #sante, #jour ou #argent (server.js). La page déjà ouverte la reçoit sans se recharger (hashchange)
function goHash() {
  const to = location.hash;
  if (!['#sante', '#jour', '#argent'].includes(to)) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  if (to === '#sante') healthOpen(); else goScreen(to === '#argent' ? 'account' : 'day');
}
window.addEventListener('hashchange', goHash);

// ---------- la voix de Cortex : la voix du serveur (Piper) ou la voix « narrateur » (ElevenLabs, ta clé) ----------
const vset = $('#vsetBox');
async function vsetShow() {
  $('#vsetErr').textContent = '';
  $('#vsetKey').value = '';
  let r = null;
  try { r = await getJson('/api/voice'); } catch { /* serveur ancien */ }
  // ElevenLabs en panne (crédit épuisé…) : la voix du serveur parle, mais la clé est toujours là, à retirer si on veut
  const key = r?.key ?? r?.voice === 'elevenlabs';
  const own = r?.voice === 'narrateur' ? 'le narrateur du serveur (voix générée, rien ne sort de ton serveur).' : 'la voix d\'homme du serveur (Piper, rien ne sort de ton serveur).';
  $('#vsetNow').textContent = r?.voice === 'elevenlabs' ? 'Voix actuelle : Brian (ElevenLabs).' : `Voix actuelle : ${own}${key ? ' ElevenLabs ne répond pas : je le réessaie dans quelques minutes.' : ''}`;
  $('#vsetPiper').hidden = !key || r?.fromEnv;
}
function vsetOpen() { openPanel('voiceset', vset, vsetClose); vsetShow(); }
function vsetClose() { closePanel('voiceset', vset); }
const sample = () => { unlockVoice(); stopSpeaking(); vout.check().then(() => vout.say("Salut, c'est Cortex. Voilà comment je parle.")); };
$('#voiceset').addEventListener('click', vsetOpen);
$('#vsetClose').addEventListener('click', vsetClose);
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

