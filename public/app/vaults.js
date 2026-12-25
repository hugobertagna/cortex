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
    if (prefsShown('folders')) drawFolders();
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}
async function removeSource(name) {
  if (!confirm(`Débrancher « ${spaceName(name)} » du cerveau ?\nLes fichiers ne sont pas touchés.`)) return;
  try {
    await api('/api/mounts?name=' + encodeURIComponent(name), { method: 'DELETE' });
    if (spaceOf(state.scope) === name) setScope('');
    await loadNotes();
    drawFolders();
    toast('Dossier débranché');
  } catch (e) { toast('Impossible : ' + e.message, 3500); }
}

// the menu of the folder of notes, at the bottom of the column (public/app/notes-menus.js)
async function vaultMenu() {
  let rec = { current: state.vaultPath, recent: [{ path: state.vaultPath, exists: true }] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  openFrameMenu($('#vaultBtn'), 'Dossier de notes', [
    ...rec.recent.slice(0, 6).map((v) => ({ icon: v.path === rec.current ? 'check' : 'folder', label: baseName(v.path), sub: v.path === rec.current ? 'Ouvert' : v.path, run: () => { if (v.path !== state.vaultPath && desktop) desktop.openVault(v.path); } })),
    { icon: 'folder', label: 'Ouvrir un autre dossier de notes…', run: () => chooseVaultFolder() },
    { icon: 'plug', label: 'Brancher un dossier…', run: () => addFolderToBrain() },
    { icon: 'disk', label: 'Gérer les dossiers…', run: () => openVaultManager() },
    { icon: 'trash', label: 'Corbeille…', run: () => openTrash() },
    state.terminal && extraOn('term') && { icon: 'term', label: 'Terminal', run: () => toggleTerminal() },
    { icon: 'lock', label: 'Accès à distance…', run: () => openRemote() },
    { icon: 'gear', label: 'Réglages…', run: () => openPrefs() },
    state.selfUpdate && { icon: 'update', label: 'Mise à jour…', run: () => openSelfUpdate() }, // only run from the code (public/app/self-update.js)
  ].filter(Boolean));
}

// ---------- mode serveur : réglé depuis ce PC seulement ----------
function openRemote() { return openPrefs('pc', { to: '#prefsRemote' }); }
async function drawRemote() {
  await state.known;
  $('#prefsSelfRow').hidden = !state.selfUpdate; // seulement lancé depuis le code (public/app/self-update.js)
  try { renderRemote(await api('/api/remote')); } catch (e) { $('#remoteState').textContent = e.message; }
}
function renderRemote(s) {
  const st = $('#remoteState');
  const remoteHere = Boolean(s.remote);
  $('#remoteOn').checked = Boolean(s.enabled);
  for (const id of ['#remoteOn', '#remotePw', '#remotePwSave']) $(id).disabled = remoteHere;
  st.classList.toggle('warn', remoteHere || (s.enabled && !s.hasPassword) || s.enabled !== s.active);
  st.textContent = remoteHere ? 'Tu es connecté à distance : ces réglages se changent sur le PC serveur.'
    : !s.hasPassword ? (s.account?.enabled ? 'Tape ton mot de passe Cortex (celui de tes comptes partagés) pour ouvrir ce PC à tes appareils.' : 'Pas encore de compte Cortex : le mot de passe que tu choisis ici le crée.')
    : s.enabled !== s.active ? 'Redémarre Cortex pour appliquer ce changement.'
    : s.active ? `Accès à distance actif · ${s.sessions} appareil${s.sessions > 1 ? 's connectés' : ' connecté'}.` : "Accès à distance désactivé : Cortex ne répond qu'à ce PC.";
}
$('#remoteOn').addEventListener('change', async () => {
  try { renderRemote({ ...(await api('/api/remote/enable', { method: 'POST', body: { enabled: $('#remoteOn').checked } })), remote: false }); } catch (e) { toastError(e); }
});
$('#remoteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/remote/password', { method: 'POST', body: { password: $('#remotePw').value } });
    $('#remotePw').value = '';
    toast('Mot de passe Cortex enregistré (les autres appareils doivent se reconnecter)', 3500);
    renderRemote(await api('/api/remote'));
  } catch (e) { toastError(e); }
});

function chooseVaultFolder() {
  if (desktop) return desktop.chooseVault();
  toast("Ouvrir un autre dossier de notes : disponible dans l'application Cortex, pas dans le navigateur", 3500);
}

function openVaultManager() { return openPrefs('folders'); }
async function drawFolders() {
  await state.known;
  $('#vmName').textContent = baseName(state.vaultPath);
  $('#vmCurrent').textContent = state.vaultPath || '';
  const n = cfState.list.length;
  $('#prefsConfRow').hidden = !n;
  $('#prefsConfText').textContent = `${n} note${n > 1 ? 's' : ''} : garde la bonne version, ou les deux.`;
  const away = await api('/api/remote').then((r) => Boolean(r.remote)).catch(() => false); // un autre appareil : les dossiers sont ceux du PC
  $('#volAway').hidden = !away;
  $('#volBox').hidden = away;
  $('#vmOpen').hidden = away || !desktop; // seule l'application ouvre un autre dossier de notes
  await Promise.all([renderVaultManager(away), away ? null : drawVolumes()]);
}
async function renderVaultManager(away = false) {
  let rec = { current: state.vaultPath, recent: [] };
  if (desktop) rec = (await desktop.recentVaults()) || rec;
  $('#vmVaults').innerHTML = rec.recent.filter((v) => v.path !== rec.current).map((v) => `<div class="opt ${v.exists ? '' : 'missing'}">${icon('folder')}
      <div class="c-grow"><b>${esc(baseName(v.path))}</b><p class="cut" title="${esc(v.path)}">${esc(v.path)}${v.exists ? '' : ' · introuvable'}</p></div>
      ${v.exists ? `<button type="button" class="c-b text" data-open="${esc(v.path)}">Ouvrir</button>` : ''}
      <button type="button" class="c-ib" data-forget="${esc(v.path)}" title="Retirer de la liste" aria-label="Retirer « ${esc(baseName(v.path))} » de la liste">${icon('x')}</button></div>`).join('');
  const mounts = await api('/api/mounts').catch(() => []);
  $('#vmMounts').innerHTML = mounts.length ? mounts.map((m) => {
    const name = m.label || spaceName(m.name);
    return `<div class="opt vm-mount ${m.exists ? '' : 'missing'}">
      <i class="vm-dot" style="background:${hashColor(m.name)}"></i>
      <div class="c-grow"><b>${esc(name)}</b><p class="cut" title="${esc(m.path)}">${esc(m.where || m.path)}${m.exists ? '' : m.machine ? ` · sur « ${esc(m.machine)} »` : ' · pas sur ce PC'} · ${m.notes} note${m.notes > 1 ? 's' : ''}</p></div>
      <button type="button" class="c-ib" data-view-space="${esc(m.name)}" title="Voir ses notes" aria-label="Voir les notes de « ${esc(name)} »">${icon('target')}</button>
      ${desktop && m.exists ? `<button type="button" class="c-ib" data-reveal="${esc(m.path)}" title="Ouvrir dans l'Explorateur Windows" aria-label="Ouvrir « ${esc(name)} » dans l'Explorateur Windows">${icon('folder')}</button>` : ''}
      ${away ? '' : `<button type="button" class="c-ib" data-unmount="${esc(m.name)}" title="Débrancher (les fichiers restent)" aria-label="Débrancher « ${esc(name)} »">${icon('x')}</button>`}
    </div>`;
  }).join('') : '<p class="prefs-help">Aucun dossier branché pour l\'instant.</p>';
  $('#vmHint').textContent = desktop || away ? '' : 'Ouvrir un autre dossier de notes se fait dans l\'application Cortex, pas dans le navigateur.';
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
  else if (b.dataset.viewSpace) switchView('files').then(() => setScope(b.dataset.viewSpace));
});
