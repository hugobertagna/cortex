// Cortex sur téléphone : « Récurrentes » (public/subscriptions-view.js), une ligne en haut de « Mon compte » qui ouvre sa page
// (#subsBox), une ligne touchée montre son détail dessous. Aussi le point argent, au-dessus du bilan dans « Mois et bilan » :
// jamais dans la conversation, que l'assistant lit.
'use strict';
const subs = { data: null, open: null };
const subsBox = $('#subsBox');
/** Relu avec les listes de « Mon compte » (pendLoad, public/m/spend.js) */
async function subsLoad() {
  try { subs.data = await getJson('/api/subscriptions', { headers: { 'X-Cortex': '1' } }); } catch { return; } // ce qui était lu reste
  subsDraw();
}
const subsEntry = () => window.CortexSubs.entryHtml(subs.data, { brief: true });
function subsDraw() {
  if (subsBox.hidden) return;
  const d = subs.data;
  acPut($('#subsBody'), d?.connected && !d.shut ? window.CortexSubs.listHtml(d, { open: subs.open }) : '<div class="c-void"><b>Ta banque ne se lit pas</b><p>Reviens quand elle est déverrouillée.</p></div>');
}
function subsClose() { closePanel('subs', subsBox); }
function subsOpen() { subs.open = null; openPanel('subs', subsBox, subsClose); subsDraw(); }
$('#subsBack').addEventListener('click', () => subsClose());
$('#acMine').addEventListener('click', (e) => { if (e.target.closest('[data-rb-open]')) subsOpen(); });
$('#subsBody').addEventListener('click', (e) => {
  const row = e.target.closest('[data-k^="s:"]');
  if (!row) return;
  const key = row.dataset.k.slice(2);
  subs.open = subs.open === key ? null : key;
  subsDraw();
});
window.CortexSubs.wire($('#subsBody'), { post, say: (e) => said(e).message, toast: (t) => toast(t, 4000), changed: async () => { await subsLoad(); acDraw(); } });

// ---------- le point argent ----------
async function pointLoad(week) {
  let r = null;
  try { r = await getJson('/api/money-week?week=' + week, { headers: { 'X-Cortex': '1' } }); } catch { /* sans lui */ }
  return r?.lines?.length ? `<div class="rb-point">${window.CortexSubs.pointHtml(r.lines)}</div>` : '';
}
