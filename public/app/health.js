/* Cortex page — le carnet de santé (GET /api/health, lib/health.js) : ce qui marche, ce qui est à réparer et depuis
   quand ; rubrique de Réglages. cortexNeeds (public/health-view.js) : ce que Cortex demande, dit une seule fois sur l'accueil
   (#dashHealth) ; ses boutons et ceux de la rubrique mènent au même geste.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const healthState = { items: [], seq: 0 };
// l'endroit exact où le geste se fait, le champ à remplir déjà prêt
async function toField(rub, to, field) {
  await openPrefs(rub, { to });
  (field && $(`${to} ${field}`))?.focus();
}
const cortexNeeds = CortexHealth.mount({
  get: (p) => api(p),
  post: (p, body) => api(p, { method: 'POST', body }),
  error: (e) => toastError(e),
  act: {
    reconnect: (id) => reconnectAccount(id), renew: (id) => renewAccount(id),
    bank: () => toField('money', '#accBank', 'input[type="password"]'), money: async () => { await toField('money', '#accSpend'); $('#accSpend [data-spend="change"]')?.click(); }, pcs: () => toField('pc', '#prefsPcs'),
    claude: () => { setPanel(true); setRightTab('ai'); }, see: () => openHealth(),
  },
  changed: (needs) => {
    alertState.health = needs.filter((n) => !n.id.startsWith('account:')).length; // les comptes ont leur propre compte (renderHealth)
    markSettings();
    window.Dashboard?.needs();
    if (screenState.name === 'mails') drawMailSay();
  },
});

async function openHealth() { return openPrefs('health'); }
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
  cortexNeeds.set(r.needs);
  $('#healthSummary').textContent = CortexHealth.summary(healthState.items, r.needs);
  $('#healthList').innerHTML = CortexHealth.html(healthState.items);
}
$('#healthList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-health-act]');
  if (!b) return;
  const act = b.dataset.healthAct;
  if (act === 'tidy') {
    if (!confirm(CortexHealth.TIDY_ASK)) return;
    b.disabled = true;
    try { toast(CortexHealth.tidied(await api('/api/health/tidy', { method: 'POST', body: {} }))); await loadHealth(); } catch (err) { toastError(err); b.disabled = false; }
    return;
  }
  await cortexNeeds.repair(act, b.dataset.id, b);
  if (prefsShown('health')) loadHealth();
});
