/* Cortex page — folders of notes and sources (switcher, manager), server mode.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- vaults & sources (Obsidian-like switcher + manager) ----------------
const desktop = window.cortexApp || null; // bridge exposed by the desktop app (native folder picker)
const baseName = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();

async function addFolderToBrain() {
  let dir = null;
  if (desktop) dir = await desktop.pickFolder('Brancher un dossier au cerveau');
  else dir = await askText({ title: 'Brancher un dossier au cerveau', label: 'Chemin complet du dossier', ok: 'Brancher', placeholder: 'ex : D:\\Cours' });
  if (!dir) return;
  try {
    const r = await api('/api/mounts', { method: 'POST', body: { path: dir.trim() } });
    toast(`« ${spaceName(r.name)} » ajouté · ${r.notes} notes`, 8000, learnOffer(r.name));
    await loadNotes();
    if (!$('#vaultManager').classList.contains('hidden')) renderVaultManager();
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}
async function removeSource(name) {
  if (!confirm(`Débrancher « ${spaceName(name)} » du cerveau ?\nLes fichiers ne sont pas touchés.`)) return;
  try {
    await api('/api/mounts?name=' + encodeURIComponent(name), { method: 'DELETE' });
    if (spaceOf(state.scope) === name) setScope('');
    await loadNotes();
    renderVaultManager();
    toast('Dossier débranché');
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}

async function toggleVaultMenu() {
  const m = $('#vaultMenu');
  if (!m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
  let rec = { current: state.vaultPath, recent: [{ path: state.vaultPath, exists: true }] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  const items = rec.recent.slice(0, 6).map((v) => `<div class="vm-item ${v.path === rec.current ? 'current' : ''}" data-open="${esc(v.path)}" title="${esc(v.path)}">${esc(baseName(v.path))}</div>`).join('');
  m.innerHTML = `<div class="vm-label">Dossiers de notes</div>${items}<div class="vm-sep"></div>
    <div class="vm-item" data-act="open">Ouvrir un autre dossier de notes…</div>
    <div class="vm-item" data-act="add">Brancher un dossier…</div>
    <div class="vm-item" data-act="manage">Gérer les dossiers…</div>
    <div class="vm-item" data-act="trash">Corbeille…</div>
    <div class="vm-item" data-act="remote">Accès à distance…</div>
    <div class="vm-item" data-act="prefs">Réglages…</div>`;
  m.classList.remove('hidden');
}
$('#vaultBtn').addEventListener('click', toggleVaultMenu);
$('#btnManage').addEventListener('click', () => openVaultManager());
$('#vaultMenu').addEventListener('click', async (e) => {
  const it = e.target.closest('.vm-item');
  if (!it) return;
  $('#vaultMenu').classList.add('hidden');
  if (it.dataset.open) { if (it.dataset.open !== state.vaultPath && desktop) desktop.openVault(it.dataset.open); return; }
  if (it.dataset.act === 'open') return chooseVaultFolder();
  if (it.dataset.act === 'add') return addFolderToBrain();
  if (it.dataset.act === 'manage') return openVaultManager();
  if (it.dataset.act === 'trash') return openTrash();
  if (it.dataset.act === 'remote') return openRemote();
  if (it.dataset.act === 'prefs') return openPrefs();
});

// ---------- mode serveur : réglé depuis ce PC seulement ----------
async function openRemote() {
  $('#remoteBox').classList.remove('hidden');
  try { renderRemote(await api('/api/remote')); } catch (e) { toastError(e); }
}
// ---------- « sur mon téléphone » : the steps, with what this PC already has (lib/phone-setup.js) ----------
// asked on this PC only, when the window opens, after a change, and by « Revérifier »
async function loadRemoteSteps() {
  const box = $('#remoteSteps');
  let s;
  try { s = await api('/api/remote/setup'); } catch { box.hidden = true; return; }
  if ($('#remoteBox').classList.contains('hidden')) return;
  const ts = s.tailscale || {};
  const step = (ok, title, more = '') => `<li class="${ok ? 'ok' : ''}"><i aria-hidden="true"></i><span class="sr-only">${ok ? 'Fait : ' : 'À faire : '}</span><span><b>${title}</b>${more ? `<small>${more}</small>` : ''}</span></li>`;
  const cmd = `<code>${esc(s.command)}</code> <button type="button" class="btn-ghost small" data-copy="${esc(s.command)}">Copier</button>`;
  box.innerHTML = '<h4><span>Sur mon téléphone, pas à pas</span><button type="button" class="btn-ghost small" data-steps-again>Revérifier</button></h4><ol>'
    + step(s.password, 'Un mot de passe Cortex', s.password ? '' : 'Tape-le dans la case ci-dessus, puis « Enregistrer ».')
    + step(s.enabled, 'L\'accès autorisé', s.enabled ? '' : 'Coche « Autoriser l\'accès depuis un autre appareil » : c\'est pris en compte tout de suite.')
    + step(ts.running && ts.name, 'Tailscale sur ce PC', !ts.installed ? 'Pas trouvé sur ce PC. Installe Tailscale ici et sur ton téléphone, avec le même compte : il relie tes appareils sans ouvrir ta box.'
      : !ts.running ? 'Installé, mais pas connecté : ouvre Tailscale et connecte-toi.' : !ts.name ? 'Connecté, mais ce PC n\'a pas encore de nom en .ts.net (active MagicDNS et HTTPS dans le site de Tailscale).' : esc(ts.name))
    + step(ts.serving === true, 'Tailscale renvoie vers Cortex', ts.serving === true ? '' : `${ts.serving === false ? 'Pas encore.' : 'À faire une fois.'} Dans le terminal de ce PC : ${cmd}`)
    + step(s.ready, 'Ouvrir l\'adresse sur le téléphone', s.url ? `<a class="remote-url">${esc(s.url)}</a> <button type="button" class="btn-ghost small" data-copy="${esc(s.url)}">Copier</button>` : 'Elle s\'affichera ici, avec son QR code, quand les étapes du dessus seront faites.')
    + '</ol>' + (s.qr ? `<div class="remote-qr">${qrSvg(s.qr)}<p>Vise ce code avec l'appareil photo du téléphone (Tailscale allumé dessus), puis tape ton mot de passe Cortex. Le code ne contient que l'adresse.</p></div>` : '');
  box.hidden = false;
}
// a QR code as one SVG path: dark squares on white, whatever the theme (a phone reads nothing else)
function qrSvg({ size, rows }) {
  let d = '';
  rows.forEach((row, y) => { for (let x = 0; x < size; x++) if (row[x] === '1') d += `M${x + 2} ${y + 2}h1v1h-1z`; });
  const n = size + 4;
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="QR code de l'adresse de ce PC" shape-rendering="crispEdges"><rect class="qr-bg" width="${n}" height="${n}"/><path class="qr-fg" d="${d}"/></svg>`;
}
$('#remoteSteps').addEventListener('click', async (e) => {
  if (e.target.closest('[data-steps-again]')) return loadRemoteSteps();
  const c = e.target.closest('[data-copy]');
  if (!c) return;
  try { await navigator.clipboard.writeText(c.dataset.copy); toast('Copié', 1500); } catch { toast('La copie n\'a pas marché : sélectionne le texte à la main.', 4000); }
});
function renderRemote(s) {
  const st = $('#remoteState');
  const remoteHere = Boolean(s.remote);
  $('#remoteOn').checked = Boolean(s.enabled);
  for (const id of ['#remoteOn', '#remotePw', '#remotePwSave']) $(id).disabled = remoteHere;
  st.classList.toggle('warn', remoteHere || (s.enabled && !s.hasPassword));
  st.textContent = remoteHere ? 'Tu es connecté à distance : ces réglages se changent sur le PC serveur.'
    : !s.hasPassword ? (s.account?.enabled ? 'Tape ton mot de passe Cortex (celui de tes comptes partagés) pour ouvrir ce PC à tes appareils.' : 'Pas encore de compte Cortex : le mot de passe que tu choisis ici le crée.')
    : s.active ? `Accès à distance actif · ${s.sessions} appareil(s) connecté(s).` : "Accès à distance désactivé : Cortex ne répond qu'à ce PC.";
  $('#remoteLogout').hidden = !remoteHere;
  if (remoteHere) $('#remoteSteps').hidden = true; else loadRemoteSteps();
  // the devices that hold a session, on this PC only: a lost phone is signed out from here
  const devs = remoteHere ? [] : s.devices || [];
  const box = $('#remoteDevices');
  box.hidden = !devs.length;
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  box.innerHTML = devs.length ? `<h4><span>Appareils connectés</span>${devs.length > 1 ? '<button type="button" class="btn-ghost small" data-revoke-all>Tout déconnecter</button>' : ''}</h4>`
    + devs.map((d) => `<div class="remote-dev"><span>${esc(d.device)}<small>Connecté le ${esc(day(d.created))}${d.seen ? ` · vu ${esc(remoteAgo(d.seen))}` : ''} · jusqu'au ${esc(day(d.expires))}</small></span><button type="button" class="btn-ghost small" data-revoke="${esc(d.key)}">Déconnecter</button></div>`).join('') : '';
}
function remoteAgo(t) {
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  return min < 2 ? "à l'instant" : min < 60 ? `il y a ${min} min` : min < 1440 ? `il y a ${Math.round(min / 60)} h` : `il y a ${Math.round(min / 1440)} j`;
}
$('#remoteDevices').addEventListener('click', async (e) => {
  const one = e.target.closest('[data-revoke]');
  const all = e.target.closest('[data-revoke-all]');
  if (!one && !all) return;
  try {
    renderRemote(await api('/api/remote/revoke', { method: 'POST', body: all ? { all: true } : { key: one.dataset.revoke } }));
    toast(all ? 'Tous les appareils sont déconnectés' : 'Appareil déconnecté', 2500);
  } catch (err) { toastError(err); try { renderRemote(await api('/api/remote')); } catch { /* la liste reste */ } }
});
// from another device: end its own session, back to the sign-in page
$('#remoteLogout').addEventListener('click', async () => {
  try { await api('/api/remote/logout', { method: 'POST' }); location.replace('/login.html'); } catch (e) { toastError(e); }
});
$('#remoteOn').addEventListener('change', async () => {
  try { renderRemote({ ...(await api('/api/remote/enable', { method: 'POST', body: { enabled: $('#remoteOn').checked } })), remote: false }); } catch (e) { toastError(e); }
});
$('#remotePwSave').addEventListener('click', async () => {
  try {
    await api('/api/remote/password', { method: 'POST', body: { password: $('#remotePw').value } });
    $('#remotePw').value = '';
    toast('Mot de passe Cortex enregistré (les autres appareils doivent se reconnecter)', 3500);
    renderRemote(await api('/api/remote'));
  } catch (e) { toastError(e); }
});
$('#remoteClose').addEventListener('click', () => $('#remoteBox').classList.add('hidden'));
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#vaultMenu, #vaultBtn')) $('#vaultMenu').classList.add('hidden'); });

function chooseVaultFolder() {
  if (desktop) return desktop.chooseVault();
  toast("Ouvrir un autre dossier de notes : disponible dans l'application Cortex, pas dans le navigateur", 3500);
}

function openVaultManager() {
  $('#vaultManager').classList.remove('hidden');
  renderVaultManager();
}
async function renderVaultManager() {
  $('#vmCurrent').textContent = state.vaultPath || '';
  // left: vaults
  let rec = { current: state.vaultPath, recent: [{ path: state.vaultPath, exists: true }] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  $('#vmVaults').innerHTML = rec.recent.map((v) => `
    <div class="vm-vault ${v.path === rec.current ? 'current' : ''} ${v.exists ? '' : 'missing'}" data-open="${esc(v.path)}" title="${esc(v.path)}">
      <b>${esc(baseName(v.path))}</b><small>${esc(v.path)}</small>
      ${desktop && v.path !== rec.current ? `<button class="head-btn vm-forget" data-forget="${esc(v.path)}" title="Retirer de la liste">✕</button>` : ''}
    </div>`).join('');
  // right: mounted sources
  const mounts = await api('/api/mounts');
  $('#vmMounts').innerHTML = mounts.length ? mounts.map((m) => `
    <div class="vm-mount ${m.exists ? '' : 'missing'}">
      <i style="background:${hashColor(m.name)};box-shadow:0 0 6px ${hashColor(m.name)}"></i>
      <div><b>${esc(m.label || spaceName(m.name))}</b><small title="${esc(m.path)}">${esc(m.where || m.path)}${m.exists ? '' : m.machine ? ` · sur « ${esc(m.machine)} »` : ' · pas sur ce PC'}</small></div>
      <span class="count">${m.notes} notes</span>
      <button class="head-btn" data-view-space="${esc(m.name)}" title="Afficher dans l'explorateur">${icon('target')}</button>
      ${desktop && m.exists ? `<button class="head-btn" data-reveal="${esc(m.path)}" title="Ouvrir dans l'Explorateur Windows">↗</button>` : ''}
      <button class="head-btn" data-unmount="${esc(m.name)}" title="Débrancher (les fichiers restent)">✕</button>
    </div>`).join('') : '<div class="vm-hint">Aucun dossier branché pour l\'instant.</div>';
  $('#vmHint').textContent = desktop ? '' : 'Dans le navigateur, « Ouvrir un autre dossier de notes » n\'est pas disponible : passe par l\'application Cortex.';
}
$('#vmOpen').addEventListener('click', () => { chooseVaultFolder(); });
$('#vmAdd').addEventListener('click', addFolderToBrain);
$('#vmVaults').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-forget]');
  if (f) { e.stopPropagation(); await desktop.forgetVault(f.dataset.forget); return renderVaultManager(); }
  const v = e.target.closest('[data-open]');
  if (v && v.dataset.open !== state.vaultPath && desktop) desktop.openVault(v.dataset.open);
});
$('#vmMounts').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.unmount) removeSource(b.dataset.unmount);
  else if (b.dataset.reveal) desktop?.reveal(b.dataset.reveal);
  else if (b.dataset.viewSpace) { $('#vaultManager').classList.add('hidden'); switchView('files'); setScope(b.dataset.viewSpace); }
});
