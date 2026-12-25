/* Cortex page — l'onglet « Groupes » de l'écran Argent (public/groups-view.js, GET /api/groups). openGroups dessine dans
   l'élément que le cadre donne ; { id } ouvre ce groupe. */
'use strict';
const groupViews = new Map(); // élément → son écran
function openGroups(el, { id = null } = {}) {
  const known = groupViews.has(el);
  if (!known) {
    groupViews.set(el, window.CortexGroups.mount(el, {
      get: (u) => api(u), post: (u, body) => api(u, { method: 'POST', body }), toast: (t) => toast(t, 4000),
      say: (e) => window.CortexErrors.explain(e).message, prefs: () => openPrefs('money'), unlock: () => cortexNeeds.repair('bank', 'bank'),
    }));
  }
  const view = groupViews.get(el);
  return known && !id ? view.again() : view.open(id);
}
// un geste fait ailleurs, une dépense ajoutée, un tricount ou la banque relus
function groupsChanged({ type }) {
  if (['groups', 'spending', 'tricount', 'bank'].includes(type)) moneyLinked.load();
  if (['groups', 'spending', 'tricount', 'bank', 'bank-cards'].includes(type)) for (const [el, v] of groupViews) if (el.getClientRects().length) v.changed();
}
