/* Cortex page — « Mise à jour » d'un Cortex lancé depuis le code (menu du dossier de notes → Mise à jour…) : la
   version, la branche, les commits à récupérer, et le bouton qui fait le `git pull` (lib/self-update.js, routes
   /api/self-update*). Le menu ne montre l'entrée que si le code est un dépôt git (state.selfUpdate, de /api/info) :
   l'application installée et la portable se mettent à jour par Réglages (public/app/updates.js).
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const suState = { seq: 0, busy: false, status: null };

const suPlural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const suCommitsHtml = (list, total) => (list.length ? `<ul class="su-list">${list.map((c) => `<li><code>${esc(c.id)}</code> ${esc(c.title)}</li>`).join('')}${total > list.length ? `<li class="su-more">… et ${total - list.length} de plus</li>` : ''}</ul>` : '');

function suDraw(s) {
  suState.status = s;
  $('#suInfo').innerHTML = `Cortex <b>${esc(s.version || '?')}</b> · branche <b>${esc(s.branch === 'HEAD' ? 'aucune' : s.branch || '?')}</b> · commit <code>${esc(s.commit || '?')}</code>`;
  const st = $('#suStatus');
  st.classList.toggle('warn', Boolean(s.blocked));
  st.textContent = s.blocked ? s.blocked.message
    : s.behind ? `${suPlural(s.behind, 'commit', 'commits')} à récupérer.`
    : s.checked ? 'Cortex est à jour.' : 'Rien de nouveau connu pour l’instant.';
  $('#suCommits').innerHTML = s.behind ? suCommitsHtml(s.commits || [], s.behind) : '';
  $('#suPull').disabled = suState.busy || Boolean(s.blocked) || !s.behind;
  $('#suCheck').disabled = suState.busy;
}
function suBusy(on, text) {
  suState.busy = on;
  $('#suCheck').disabled = on;
  if (on) { $('#suPull').disabled = true; $('#suStatus').classList.remove('warn'); $('#suStatus').textContent = text; }
}
function suFail(e) {
  $('#suStatus').classList.add('warn');
  $('#suStatus').textContent = CortexErrors.explain(e, { where: 'page' }).message;
  $('#suPull').disabled = true;
}

async function openSelfUpdate() {
  const seq = ++suState.seq;
  $('#selfUpdModal').classList.remove('hidden');
  $('#selfUpdModal [data-close]').focus();
  $('#suResult').hidden = true;
  try {
    suDraw(await api('/api/self-update'));
    if (seq === suState.seq) await suCheck();
  } catch (e) { if (seq === suState.seq) suFail(e); }
}
// demande au dépôt distant ce qui est nouveau (git fetch)
async function suCheck() {
  if (suState.busy) return;
  const seq = suState.seq;
  suBusy(true, 'Recherche de mises à jour…');
  try {
    const s = await api('/api/self-update/check', { method: 'POST', body: {} });
    suState.busy = false;
    if (seq === suState.seq) suDraw(s);
  } catch (e) {
    suState.busy = false;
    $('#suCheck').disabled = false;
    if (seq === suState.seq) suFail(e);
  }
}
// ce qui a changé, et ce qu'il reste à faire
function suResultHtml(r) {
  if (!r.updated) return '<p>Cortex était déjà à jour : rien n’a changé.</p>';
  const n = r.needs || {};
  const steps = [];
  if (r.built) steps.push('L’éditeur Word et les schémas ont été reconstruits.');
  if (r.buildError) steps.push(`L’éditeur n’a pas pu être reconstruit (${esc(r.buildError)}) : lance <code>npm run build:editor</code> dans le dossier du code.`);
  if (n.install) steps.push('Les modules ont changé : ferme Cortex, lance <code>npm install</code> dans le dossier du code, puis relance Cortex.');
  else if (n.restart) steps.push('Ferme Cortex et relance-le pour utiliser la nouvelle version.');
  else if (n.reload) steps.push('Seule la page a changé : recharge-la. <button type="button" class="btn-primary" id="suReload">Recharger</button>');
  else steps.push('Rien à relancer.');
  const total = r.total || r.commits.length;
  return `<p><b>Cortex est à jour</b> : <code>${esc(r.from)}</code> → <code>${esc(r.to)}</code>, ${suPlural(total, 'commit', 'commits')}, ${suPlural(r.fileCount || 0, 'fichier changé', 'fichiers changés')}.</p>
    ${suCommitsHtml(r.commits || [], total)}
    <ul class="su-steps">${steps.map((t) => `<li>${t}</li>`).join('')}</ul>`;
}
async function suPull() {
  if (suState.busy) return;
  const seq = suState.seq;
  suBusy(true, 'Mise à jour en cours…');
  try {
    const r = await api('/api/self-update/pull', { method: 'POST', body: {} });
    suState.busy = false;
    if (seq !== suState.seq) return;
    suDraw({ ...r.status, checked: true });
    if (r.updated) $('#suStatus').textContent = '';
    $('#suResult').innerHTML = suResultHtml(r);
    $('#suResult').hidden = false;
  } catch (e) {
    suState.busy = false;
    $('#suCheck').disabled = false;
    if (seq === suState.seq) suFail(e);
  }
}
$('#suCheck').addEventListener('click', suCheck);
$('#suPull').addEventListener('click', suPull);
$('#suResult').addEventListener('click', (e) => { if (e.target.closest('#suReload')) location.reload(); });
