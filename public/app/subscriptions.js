/* Cortex page — l'écran Argent, onglet « Récurrentes » quand la banque est reliée : les abonnements trouvés dans ses débits et
   leurs alertes (GET /api/subscriptions, public/subscriptions-view.js), puis les factures vues dans les mails qui n'y sont pas.
   Sans banque, ou verrouillée : seulement ces factures (drawAgain de public/app/spending.js). Rien ne part de cet écran : il
   ne fait que retenir « Je l'ai résilié », « Ce n'est pas un abonnement » et « J'ai vu ». Aussi le point argent du bilan de la
   semaine (GET /api/money-week), dans sa fenêtre et jamais dans sa note.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
const subsState = { data: null, at: null, seq: 0, point: 0 };
const subsOn = () => Boolean(subsState.data?.connected && !subsState.data.shut);
const subsAlerts = () => (subsOn() ? subsState.data.alerts.length : 0);
async function loadSubs() {
  const seq = ++subsState.seq;
  let d;
  try { d = await api('/api/subscriptions'); } catch { return; } // ce qui était lu reste
  if (seq !== subsState.seq) return;
  subsState.data = d;
  drawSpend();
}
const subsAt = () => subsState.data.list.find((s) => s.key === subsState.at) || subsState.data.list[0] || null;
/** Dessine l'onglet ; false : pas de banque lisible, les factures des mails seules. line : une facture, en ligne */
function subsDraw(line) {
  if (!subsOn()) return false;
  const d = subsState.data;
  const V = window.CortexSubs;
  const s = subsAt();
  const missing = d.mails.some((x) => x.missing) && spendState.again?.canRead;
  const mails = d.mails.length ? `<h3 class="rb-h">Factures vues dans tes mails</h3><div class="c-page">${d.mails.map(line).join('')}</div>${missing ? '<button type="button" class="c-b sorts-more" id="dashExpRead">Lire les montants des PDF</button>' : ''}` : '';
  paintList($('#dashExp'), V.listHtml(d) + mails, s ? 's:' + s.key : null);
  const html = s ? V.oneHtml(s, d) : '';
  const box = $('#spAgain');
  if (box.dataset.was !== html) { box.dataset.was = html; box.innerHTML = html; }
  return true;
}
/** En haut de « Mon compte » : une alerte ne se cherche pas */
function subsLine() {
  const n = subsAlerts();
  if (!n) return '';
  return `<button type="button" class="ac-else rb-entry" data-sp-tab-go="again">${icon('warn')}<span class="c-grow">${n > 1 ? `${n} choses à voir dans tes abonnements` : esc(window.CortexSubs.alertText(subsState.data.alerts[0]))}</span>${icon('right')}</button>`;
}
$('#dashExp').addEventListener('click', (e) => {
  const row = e.target.closest('[data-k]');
  if (!row) return;
  e.stopPropagation(); // pas une opération du compte
  if (row.dataset.note) { openNote(row.dataset.note); return; }
  subsState.at = row.dataset.k.slice(2);
  drawAgain();
});
for (const el of [$('#dashExp'), $('#spAgain')]) window.CortexSubs.wire(el, { post: (p, body) => spendPost(p, body), say: (e) => sayFr(e), toast: (t) => toast(t, 4000), changed: () => loadSubs() });

// ---------- le point argent du bilan de la semaine ----------
async function weeklyMoney(week) {
  const box = $('#weeklyMoney');
  const seq = ++subsState.point;
  let r = null;
  try { r = await api('/api/money-week?week=' + week); } catch { /* sans lui : le bilan reste entier */ }
  if (seq !== subsState.point) return;
  box.innerHTML = window.CortexSubs.pointHtml(r?.lines);
  box.hidden = !box.innerHTML;
}
