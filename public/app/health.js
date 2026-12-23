/* Cortex page — le carnet de santé (GET /api/health, lib/health.js) : ce qui marche, ce qui est à réparer et depuis
   quand ; menu « Réglages ». Les boutons réparent comme ceux de l'accueil (#dashHealth) :
   Reconnecter, Changer le mot de passe, Réessayer ; « Reconnecter Claude » ouvre les réglages de l'assistant.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const healthState = { items: [], seq: 0 };

async function openHealth() {
  $('#healthModal').classList.remove('hidden');
  $('#healthModal [data-close]').focus();
  await loadHealth();
}
async function loadHealth() {
  const seq = ++healthState.seq;
  if (!healthState.items.length) $('#healthList').innerHTML = '<p class="health-empty">Chargement…</p>';
  let r;
  try { r = await api('/api/health'); } catch (e) {
    if (seq === healthState.seq) { $('#healthSummary').textContent = ''; $('#healthList').innerHTML = `<p class="health-empty">${esc(e.message)}</p>`; }
    return;
  }
  if (seq !== healthState.seq) return;
  healthState.items = r.items || [];
  alertState.health = healthState.items.filter((i) => i.level === 'bad').length;
  markSettings();
  $('#healthSummary').textContent = CortexHealth.summary(healthState.items);
  $('#healthList').innerHTML = CortexHealth.html(healthState.items);
}
$('#healthList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-health-act]');
  if (!b) return;
  const act = b.dataset.healthAct;
  const id = b.dataset.id.replace(/^account:/, '');
  // Mails et agendas (même z-index, plus haut dans la page) s'ouvrirait derrière : la fenêtre Santé se ferme d'abord
  if (act === 'reconnect') { $('#healthModal').classList.add('hidden'); return reconnectAccount(id); }
  if (act === 'renew') { $('#healthModal').classList.add('hidden'); return renewAccount(id); }
  if (act === 'claude') { $('#healthModal').classList.add('hidden'); setPanel(true); return setRightTab('ai'); }
  if (act === 'tidy') {
    if (!confirm(CortexHealth.TIDY_ASK)) return;
    b.disabled = true;
    try { toast(CortexHealth.tidied(await api('/api/health/tidy', { method: 'POST', body: {} }))); await loadHealth(); } catch (err) { toastError(err); b.disabled = false; }
    return;
  }
  if (act === 'sync') {
    b.disabled = true;
    b.textContent = 'Synchronisation…';
    try { await api('/api/accounts/sync', { method: 'POST', body: { id } }); await loadHealth(); } catch (err) { toastError(err); b.disabled = false; b.textContent = 'Réessayer'; }
  }
});
