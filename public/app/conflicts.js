/* Cortex page — OneDrive conflict copies: keep one version or merge.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// ---------- OneDrive conflict copies ("Note-NOMDUPC.md"): keep one version or merge ----------
const cfState = { list: [] };
async function refreshConflicts() {
  cfState.list = await api('/api/conflicts').catch(() => []);
  const n = cfState.list.length;
  $('#conflictBar').classList.toggle('hidden', !n);
  $('#conflictBar').textContent = n ? `⚠ ${n} note${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''} sur deux PC à la fois : choisir la bonne version` : '';
  if (!$('#cfModal').classList.contains('hidden') && !cfState.open) renderConflictList();
  drawBand(); // said on the note too, when it is the one open (public/app/editor.js)
}
function renderConflictList() {
  cfState.open = null;
  const when = (ms) => new Date(ms).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  $('#cfBody').innerHTML = cfState.list.length ? `<p class="cf-intro">OneDrive a gardé deux versions de ces notes, modifiées sur deux PC avant d'avoir pu se synchroniser. Rien n'est perdu : la version écartée reste dans l'historique de la note.</p>
    <div class="cf-list">${cfState.list.map((c) => `<div class="cf-item" data-cf="${esc(c.id)}"><span>${icon('note')}</span><div><div>${esc(c.original)}</div>
      <div class="sub">copie de « ${esc(c.machine)} » · ${when(c.mtime)}${c.same ? ' · identique à l\'originale' : ''}</div></div></div>`).join('')}</div>`
    : '<p class="cf-intro">Aucun conflit : tout est synchronisé.</p>';
}
// the lines one side has and the other does not, highlighted
function cfPre(text, other) {
  const have = new Set(other.split('\n').map((l) => l.trim()));
  return text.split('\n').map((l) => (l.trim() && !have.has(l.trim()) ? `<span class="only">${esc(l) || ' '}</span>` : esc(l))).join('\n');
}
async function openConflict(id) {
  let c;
  try { c = await api('/api/conflicts/one?id=' + encodeURIComponent(id)); } catch (e) { toastError(e); return refreshConflicts(); }
  cfState.open = c;
  const when = (ms) => new Date(ms).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  $('#cfBody').innerHTML = `<button class="link-btn" data-cfback>‹ Tous les conflits</button>
    <h4 style="margin:6px 0 0">${esc(c.original)}</h4>
    <div class="cf-cols"><div><h4>Version A<small>${when(c.originalMtime)}</small></h4><pre>${cfPre(c.originalContent, c.copyContent)}</pre></div>
      <div><h4>Version B<small>copie de « ${esc(c.machine)} » · ${when(c.mtime)}</small></h4><pre>${cfPre(c.copyContent, c.originalContent)}</pre></div></div>
    <div class="cf-actions"><button class="btn-primary small" data-cfkeep="original">Garder A</button><button class="btn-primary small" data-cfkeep="copy">Garder B</button><button class="btn-ghost small" data-cfmerge>Fusionner…</button></div>
    <div class="cf-merge hidden"><textarea id="cfText"></textarea><div class="cf-actions"><button class="btn-primary small" data-cfkeep="merged">Enregistrer la fusion</button><span class="cf-intro">A, puis les lignes que seule B contient. Corrige si besoin.</span></div></div>`;
  $('#cfText').value = c.draft;
}
async function resolveConflict(keep) {
  const c = cfState.open;
  if (state.current?.id === c.original && !await save()) return toast('Règle d\'abord ce qui attend sous le titre de la note.', 4000);
  const body = { id: c.id, keep, content: keep === 'merged' ? $('#cfText').value : undefined };
  try {
    await api('/api/conflicts/resolve', { method: 'POST', body });
    toast(keep === 'merged' ? 'Versions fusionnées' : 'Version gardée · l\'autre est dans l\'historique');
  } catch (e) { return toastError(e); } // the window stays, with the text of the merge
  cfState.open = null;
  await refreshConflicts();
  renderConflictList();
}
function showConflicts(id) { $('#cfModal').classList.remove('hidden'); if (id) openConflict(id); else renderConflictList(); }
function openConflictOf(original) { showConflicts(cfState.list.find((c) => c.original === original)?.id); }
$('#conflictBar').addEventListener('click', () => showConflicts(cfState.list.length === 1 ? cfState.list[0].id : null));
$('#cfBody').addEventListener('click', (e) => {
  const it = e.target.closest('[data-cf]');
  if (it) return openConflict(it.dataset.cf);
  if (e.target.closest('[data-cfback]')) return renderConflictList();
  if (e.target.closest('[data-cfmerge]')) { $('.cf-merge').classList.remove('hidden'); $('#cfText').focus(); return; }
  const k = e.target.closest('[data-cfkeep]');
  if (k) resolveConflict(k.dataset.cfkeep);
});
$('#cfModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#cfModal').classList.add('hidden'); });
$('#cfModal').addEventListener('click', (e) => { if (e.target.id === 'cfModal') $('#cfModal').classList.add('hidden'); });
