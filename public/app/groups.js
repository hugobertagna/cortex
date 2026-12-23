/* Cortex page — l'onglet « Groupes » de l'écran Argent (public/groups-view.js, GET /api/groups). openGroups dessine dans
   l'élément que le cadre donne ; { id } ouvre ce groupe. */
'use strict';
const groupViews = new Map(); // élément → son écran
function openGroups(el, { id = null } = {}) {
  if (!groupViews.has(el)) {
    groupViews.set(el, window.CortexGroups.mount(el, {
      get: (u) => api(u), post: (u, body) => api(u, { method: 'POST', body }), toast: (t) => toast(t, 4000),
      say: (e) => window.CortexErrors.explain(e).message, prefs: () => openPrefs('money'),
    }));
  }
  return groupViews.get(el).open(id);
}
// un geste fait ailleurs, une dépense ajoutée, un tricount ou la banque relus
function groupsChanged({ type }) {
  if (['groups', 'spending', 'tricount', 'bank', 'bank-cards'].includes(type)) for (const [el, v] of groupViews) if (el.getClientRects().length) v.changed();
}
