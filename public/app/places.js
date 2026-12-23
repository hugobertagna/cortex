/* Cortex page — « Dossiers branchés »: the OneDrive, disks and folders the brain can read.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------------- "Dossiers branchés": pick the OneDrive, disks and folders the brain can read ----------------
const VOL_ICON = { onedrive: icon('cloud'), gdrive: icon('cloud'), dropbox: icon('cloud'), icloud: icon('cloud'), folder: icon('folder'), picked: icon('folder'), disk: icon('disk'), removable: icon('plug'), network: icon('globe') };
const VOL_GROUPS = [['Cloud', ['onedrive', 'gdrive', 'dropbox', 'icloud']], ['Dossiers', ['folder']], ['Disques', ['disk', 'removable', 'network']], ['Dossiers choisis', ['picked']], ['Pas sur ce PC', ['away']]];
// a source saved by another PC (its disk), or in a cloud drive this PC does not have
function volAwayRow(p) {
  // a folder of this PC written in the folder of notes (another PC, someone the folder is shared with), never read
  // before this PC's user says so: « Brancher » plugs it in as one of theirs, « Ignorer » takes it out of the list
  if (p.status === 'proposed' || p.status === 'refused') {
    const sub = p.status === 'proposed' ? `Dossier proposé par le dossier de notes : ${esc(p.detail)}` : `Refusé (${esc(p.reason || 'chemin non sûr')}) : ${esc(p.detail)}`;
    return `<div class="vol-node"><div class="vol-row away"><span class="exp"></span><span class="ico">${icon('folder')}</span>
    <div class="main"><div class="name">${esc(p.label)}</div><div class="sub">${sub}</div></div>
    ${p.status === 'proposed' ? `<button class="btn-ghost small" data-vprop="${esc(p.name)}" data-path="${esc(p.detail)}">Brancher</button>` : ''}
    <button class="btn-ghost small" data-vign="${esc(p.name)}">Ignorer</button></div></div>`;
  }
  const why = p.status === 'other-pc' ? `sur « ${esc(p.machine || 'un autre PC')} » · ${esc(p.detail)}`
    : p.status === 'no-cloud' ? `${esc(p.detail)} · ce cloud n'est pas connecté sur ce PC`
      : `introuvable sur ce PC · ${esc(p.detail)}`;
  return `<div class="vol-node"><div class="vol-row away"><span class="exp"></span><span class="ico">${icon(p.status === 'other-pc' ? 'pc' : 'cloud')}</span>
    <div class="main"><div class="name">${esc(p.label)}</div><div class="sub">${why}</div></div>
    <button class="rm" data-vrm="${esc(p.name)}" title="Débrancher sur tous mes PC">✕</button></div></div>`;
}
async function volMachines() {
  const r = await api('/api/machines').catch(() => null);
  if (!r) return;
  $('#volPcName').textContent = r.me.name;
  const others = r.machines.filter((x) => !x.me);
  $('#volPcOthers').textContent = others.length ? 'Mes autres PC : ' + others.map((x) => x.name).join(', ') : 'Ouvre Cortex sur tes autres PC (même dossier de notes) : ils apparaîtront ici.';
}
function volSub(p) {
  const bits = [];
  if (p.mounted) {
    const n = state.notes.filter((x) => x.id.startsWith(p.mounted + '/')).length;
    bits.push(`<span class="on">branché · ${n.toLocaleString('fr-FR')} élément${n > 1 ? 's' : ''}</span>`);
    if (p.stats?.truncated) bits.push('<span class="warn">trop gros : lecture limitée, choisis des dossiers plus précis</span>');
  } else if (p.includedIn) bits.push(`dans « ${esc(p.includedIn)} » · coche pour l'avoir aussi comme dossier à part`);
  if (p.hasVault) bits.push('contient ton dossier de notes (ses notes restent à part)');
  if (p.contains?.length) bits.push(`contient ${p.contains.map((c) => '« ' + esc(c) + ' »').join(', ')}, affiché${p.contains.length > 1 ? 's' : ''} à part`);
  bits.push(esc(p.detail || p.path));
  return bits.join(' · ');
}
function volRow(p, lvl = 0) {
  return `<div class="vol-node" data-path="${esc(p.path)}" data-mounted="${esc(p.mounted || '')}"><div class="vol-row" style="--lvl:${lvl}">
    <button class="exp" data-vexp title="Voir les sous-dossiers">▸</button>
    <input type="checkbox" data-vchk ${p.mounted ? 'checked' : ''} aria-label="Brancher ${esc(p.label || p.name)}">
    <span class="ico">${VOL_ICON[p.kind] || icon('folder')}</span>
    <div class="main"><div class="name">${esc(p.label || p.name)}</div><div class="sub">${volSub(p)}</div></div></div>
    <div class="vol-children"></div></div>`;
}
const volState = { list: [], busy: false };
// a cloud this PC does not synchronise is not in the list: say why, and what to do (a mail account gives no access to its files)
const VOL_CLOUDS = { onedrive: 'OneDrive', gdrive: 'Google Drive', dropbox: 'Dropbox', icloud: 'iCloud Drive' };
function volCloudHelp(list) {
  const missing = Object.keys(VOL_CLOUDS).filter((k) => !list.some((p) => p.kind === k)).map((k) => VOL_CLOUDS[k]);
  if (!missing.length) return '';
  const names = missing.length > 1 ? missing.slice(0, -1).join(', ') + ' ou ' + missing[missing.length - 1] : missing[0];
  return `<details class="vol-help"><summary>${esc(names)} n'est pas dans la liste ?</summary>
    <p>Cortex lit les fichiers qui sont sur ce PC. Installe l'application du cloud (« Google Drive pour ordinateur », OneDrive, Dropbox, iCloud pour Windows) et connecte-toi : son dossier apparaît dans l'Explorateur de fichiers. Rouvre ensuite cette fenêtre et coche-le.</p>
    <p>Une adresse Gmail ou Outlook ajoutée dans Mails et agendas donne les mails et l'agenda, pas les fichiers du Drive.</p></details>`;
}
async function openVolumes(fresh = false) {
  $('#volModal').classList.remove('hidden');
  $('#volList').innerHTML = '<div class="acc-empty">Recherche de tes disques et de tes clouds…</div>';
  volMachines();
  volState.list = await api('/api/places' + (fresh ? '?fresh=1' : '')).catch(() => []);
  $('#volList').innerHTML = VOL_GROUPS.map(([title, kinds]) => {
    const items = volState.list.filter((p) => kinds.includes(p.kind));
    return items.length ? `<div class="vol-group">${title}</div>` + items.map((p) => (p.kind === 'away' ? volAwayRow(p) : volRow(p))).join('') : '';
  }).join('') || '<div class="acc-empty">Aucun disque ni cloud trouvé : utilise « Choisir un autre dossier… ».</div>';
  $('#volList').insertAdjacentHTML('beforeend', volCloudHelp(volState.list));
}
async function volExpand(node, force = false) {
  const box = node.querySelector(':scope > .vol-children');
  const btn = node.querySelector(':scope > .vol-row .exp');
  if (box.innerHTML && !force) { box.innerHTML = ''; btn.classList.remove('open'); return; }
  btn.classList.add('open');
  const lvl = Number(node.querySelector(':scope > .vol-row').style.getPropertyValue('--lvl') || 0) + 1;
  let kids;
  try { kids = await api('/api/places/children?path=' + encodeURIComponent(node.dataset.path)); } catch (e) { toastError(e); return; }
  box.innerHTML = kids.length ? kids.map((k) => volRow({ ...k, kind: 'folder', label: k.name, detail: ' ' }, lvl)).join('') : `<div class="vol-row" style="--lvl:${lvl}"><span class="sub">Pas de sous-dossier</span></div>`;
}
async function volToggle(input) {
  const node = input.closest('.vol-node');
  const dir = node.dataset.path;
  const label = node.querySelector('.name').textContent;
  const mounted = node.dataset.mounted; // name of the source when this row is plugged in
  if (!input.checked) {
    if (!mounted || !confirm(`Débrancher « ${label} » ?\nSes notes et documents sortent du cerveau ; les fichiers ne sont pas touchés.`)) { input.checked = true; return; }
    await api('/api/mounts?name=' + encodeURIComponent(mounted), { method: 'DELETE' }).catch((e) => toastError(e));
  } else {
    if (/^[A-Za-z]:[\\/]?$/.test(dir) && !confirm(`Brancher tout le disque ${dir} ?\nCortex lira tes notes, PDF et documents de tout le disque (hors dossiers système). Ça peut prendre un moment ; un dossier plus précis est souvent plus utile.`)) { input.checked = false; return; }
    $('#volBusy').textContent = `Lecture de « ${label} »…`;
    $$('#volList input').forEach((x) => { x.disabled = true; });
    try {
      const r = await api('/api/mounts', { method: 'POST', body: { path: dir, label } });
      toast(`« ${label} » branché · ${r.notes} élément${r.notes > 1 ? 's' : ''}${r.replaced?.length ? ' (remplace ' + r.replaced.map((n) => spaceName(n)).join(', ') + ')' : ''}${r.truncated ? ' · trop gros, lecture limitée' : ''}`, 8000, learnOffer(r.name));
    } catch (e) { toast('Impossible : ' + e.message, 4000); }
  }
  $('#volBusy').textContent = '';
  await loadNotes();
  await openVolumes();
}
$('#btnVolumes').addEventListener('click', () => openVolumes());
$('#spaces').addEventListener('click', (e) => { if (e.target.closest('[data-volumes]')) { e.stopPropagation(); openVolumes(); } }, true);
$('#volPcRename').addEventListener('click', async () => {
  const name = await askText({ title: 'Nom de ce PC', label: 'Affiché sur tes autres PC', value: $('#volPcName').textContent, ok: 'Enregistrer' });
  if (!name) return;
  try { await api('/api/machines', { method: 'POST', body: { name } }); volMachines(); } catch (e) { toastError(e); }
});
$('#volList').addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-vrm]');
  if (rm) {
    if (!confirm('Débrancher ce dossier sur tous tes PC ?\nLes fichiers ne sont pas touchés.')) return;
    await api('/api/mounts?name=' + encodeURIComponent(rm.dataset.vrm), { method: 'DELETE' }).catch((err) => toastError(err));
    await loadNotes();
    return openVolumes();
  }
  const prop = e.target.closest('[data-vprop]');
  const ign = e.target.closest('[data-vign]');
  if (prop || ign) {
    const name = (prop || ign).dataset.vprop || (prop || ign).dataset.vign;
    if (ign && !confirm('Retirer ce dossier de la liste ?\nIl n\'est pas lu, et ses fichiers ne sont pas touchés.')) return;
    if (prop && !confirm(`Brancher « ${prop.dataset.path} » ?\nCortex lira les notes, PDF et documents de ce dossier de ce PC.`)) return;
    try {
      await api('/api/mounts?name=' + encodeURIComponent(name), { method: 'DELETE' });
      if (prop) await api('/api/mounts', { method: 'POST', body: { path: prop.dataset.path, name: name.replace(/^@/, '') } });
    } catch (err) { toastError(err); }
    await loadNotes();
    return openVolumes();
  }
  const exp = e.target.closest('[data-vexp]');
  if (exp) volExpand(exp.closest('.vol-node'));
});
$('#volList').addEventListener('change', (e) => { const c = e.target.closest('[data-vchk]'); if (c) volToggle(c); });
$('#volPick').addEventListener('click', async () => {
  const dir = desktop ? await desktop.pickFolder('Brancher un dossier au cerveau') : await askText({ title: 'Brancher un dossier', label: 'Chemin complet du dossier', ok: 'Brancher', placeholder: 'ex : D:\\Cours' });
  if (!dir) return;
  $('#volBusy').textContent = 'Lecture du dossier…';
  try { const r = await api('/api/mounts', { method: 'POST', body: { path: dir.trim() } }); toast(`Branché · ${r.notes} éléments`, 8000, learnOffer(r.name)); } catch (err) { toast('Impossible : ' + err.message, 4000); }
  $('#volBusy').textContent = '';
  await loadNotes();
  openVolumes();
});
$('#volModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#volModal').classList.add('hidden'); });
$('#volModal').addEventListener('click', (e) => { if (e.target.id === 'volModal') $('#volModal').classList.add('hidden'); });
