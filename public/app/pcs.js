/* « Mes PC » de Réglages (section #prefsPcs) : les PC qui envoient à ce Cortex leurs fichiers OneDrive et les mails
   de leur Outlook (lib/relay.js ; fenêtre « Copies de ce PC » de l'appli Windows). Ce que chacun copie, son dernier
   passage, « Arrêter les copies de ce PC » (le PC l'apprend à son passage suivant ; il reprend par « Activer » sur
   ce PC), « Oublier » un PC arrêté, et les mails écrits par Cortex qui ne sont pas partis (« Réessayer »,
   « Abandonner »). Seulement sur le Cortex qui reçoit les copies : ailleurs la route répond 404 et la section reste
   cachée. A classic script of public/index.html (see public/app/core.js). */
'use strict';

const pcSize = (n) => (n >= 1024 * 1024 * 1024 ? (n / 1024 / 1024 / 1024).toFixed(1).replace('.', ',') + ' Go' : n >= 1024 * 1024 ? Math.round(n / 1024 / 1024) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko');
// une copie d'un PC : « à jour, il y a 3 min », « en panne … », « pas encore passée »
function pcCopyLine(label, e) {
  if (!e || !e.at) return `<li>${esc(label)} : <span class="pc-wait">pas encore passée</span></li>`;
  const when = CortexHealth.ago(e.at);
  if (e.ok !== false && e.detail === 'Outlook fermé') return `<li>${esc(label)} : <span class="pc-wait">Outlook fermé sur ce PC</span>, vu ${esc(when)}</li>`; // rien à lire tant qu'il est fermé
  const more = [e.detail, e.files ? `${e.files} fichier${e.files > 1 ? 's' : ''} (${pcSize(e.bytes || 0)}) au dernier envoi` : '', e.skipped ? `${e.skipped} de plus de 2 Go sauté${e.skipped > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  return e.ok === false
    ? `<li>${esc(label)} : <span class="pc-bad">en panne, ${esc(when)}</span>${e.detail ? ' · ' + esc(e.detail) : ''}</li>`
    : `<li>${esc(label)} : à jour, ${esc(when)}${more ? ' · ' + esc(more) : ''}</li>`;
}
function pcCard(pc) {
  const lines = Object.entries(pc.onedrive || {}).map(([org, e]) => pcCopyLine(`OneDrive – ${org}`, e) + (e && e.held && !pc.stopped
    ? `<li class="pc-held">${e.held} fichiers ont disparu de ce PC d'un coup. Sur le serveur, ils sont encore là. <button type="button" class="btn-ghost small" data-held="keep" data-pc="${esc(pc.id)}" data-org="${esc(org)}" data-count="${e.held}">Les garder</button> <button type="button" class="btn-ghost small" data-held="remove" data-pc="${esc(pc.id)}" data-org="${esc(org)}" data-count="${e.held}">Les supprimer aussi</button></li>` : ''));
  if (pc.outlook) lines.push(pcCopyLine(`Outlook – ${(pc.outlook.addresses || []).join(', ') || 'aucune boîte'}`, pc.outlook));
  const state = pc.stopped ? '<span class="pc-bad">arrêté</span>' : pc.last ? `vu ${esc(CortexHealth.ago(pc.last))}` : '';
  const button = pc.stopped
    ? `<button type="button" class="btn-ghost small" data-pc-forget="${esc(pc.id)}">Oublier</button>`
    : `<button type="button" class="btn-ghost small" data-pc-stop="${esc(pc.id)}" data-pc-name="${esc(pc.name)}">Arrêter les copies de ce PC</button>`;
  return `<div class="pc-card"><div class="pc-head"><b>${esc(pc.name)}</b><span class="pc-state">${state}</span>${button}</div>
    <ul>${lines.join('') || '<li class="pc-wait">ne copie rien</li>'}</ul></div>`;
}
function pcMail(u) {
  const why = u.state === 'failed' ? u.detail || 'erreur inconnue' : u.state === 'waiting' ? "aucun PC n'est venu le chercher : ouvre Outlook et Cortex sur un PC qui a cette boîte" : "le PC ne l'a pas confirmé envoyé : regarde les éléments envoyés d'Outlook avant de réessayer";
  return `<div class="pc-mail"><div><b>« ${esc(u.subject || 'sans objet')} »</b> · ${esc(u.from)} · ${esc(u.pcName || '')}${u.at ? ' · ' + esc(CortexHealth.ago(u.at)) : ''}<br><span class="pc-bad">${esc(why)}</span></div>
    ${u.state === 'waiting' ? '' : `<button type="button" class="btn-ghost small" data-mail-retry="${esc(u.name)}">Réessayer</button>`}<button type="button" class="btn-ghost small" data-mail-drop="${esc(u.name)}">Abandonner</button></div>`;
}

async function drawPcs(section) {
  await state.known;
  if (!state.relayHere) { section.innerHTML = ''; return; } // ce Cortex ne reçoit pas de copies : rien à montrer, rien à demander
  let data;
  try { data = await api('/api/relay/pcs'); } catch (e) {
    section.innerHTML = e.status === 404 ? '' : `<h4>Mes PC</h4><p class="prefs-help">${esc(e.message)}</p>`; // 404 : ce Cortex ne reçoit pas de copies
    return;
  }
  section.innerHTML = `<h4>Mes PC</h4>
    <p class="prefs-help">Les PC qui envoient à ce Cortex leurs fichiers OneDrive et les mails de leur Outlook. Pour en ajouter un : ouvre l'appli Cortex sur ce PC, puis « Copies de ce PC… » (clic droit sur l'icône près de l'horloge).</p>
    ${data.pcs.length ? data.pcs.map(pcCard).join('') : '<p class="pc-wait">Aucun PC n\'envoie de copies pour l\'instant.</p>'}
    ${data.unsent.length ? `<h4 class="pc-sub">Mails non partis</h4>${data.unsent.map(pcMail).join('')}` : ''}`;
}

onPrefsOpen('#prefsPcs', async (section) => {
  if (!section.dataset.wired) { // un seul écouteur : la section est redessinée après chaque geste
    section.dataset.wired = '1';
    section.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const d = b.dataset;
      let call = null;
      if (d.pcStop && confirm(`Arrêter les copies de « ${d.pcName} » ? Ce qu'il a déjà envoyé reste dans Cortex. Pour reprendre : « Activer » dans « Copies de ce PC » sur ce PC.`)) call = ['/api/relay/stop', { id: d.pcStop, stopped: true }];
      else if (d.pcForget) call = ['/api/relay/forget', { id: d.pcForget }];
      else if (d.held === 'keep' || (d.held === 'remove' && confirm(`Supprimer aussi ces ${d.count} fichiers du serveur ? Ils ne pourront pas être récupérés depuis Cortex.`))) call = ['/api/relay/onedrive/held', { id: d.pc, org: d.org, count: Number(d.count), remove: d.held === 'remove' }];
      else if (d.mailRetry) call = ['/api/relay/mail/retry', { name: d.mailRetry }];
      else if (d.mailDrop && confirm('Abandonner ce mail ? Il ne sera pas envoyé.')) call = ['/api/relay/mail/drop', { name: d.mailDrop }];
      if (!call) return;
      b.disabled = true;
      try { await api(call[0], { method: 'POST', body: call[1] }); } catch (err) { toastError(err); }
      await drawPcs(section);
    });
  }
  await drawPcs(section);
});
