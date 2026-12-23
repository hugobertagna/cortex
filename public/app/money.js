// L'onglet « Dépenses » de l'écran Argent, sur le PC : public/money-view.js dans l'élément donné par le cadre à onglets.
'use strict';
const moneyViews = new Map(); // élément → l'onglet qui y est dessiné
/** Dessine l'onglet dans `el`, une fois ; ensuite, le relit. month : 'AAAA-MM', sinon celui qui y était. */
function openMoney(el, { month } = {}) {
  for (const old of moneyViews.keys()) if (!old.isConnected) moneyViews.delete(old);
  if (!moneyViews.has(el)) {
    moneyViews.set(el, window.CortexMoney.mount(el, {
      phone: false, get: (p) => api(p), post: (p, body) => api(p, { method: 'POST', body }), say: (e) => CortexErrors.explain(e, { where: 'page' }).message,
      toast, add: () => openSpendAdd(), connect: () => openPrefs('money'),
    }));
  }
  moneyViews.get(el).show({ month });
}
// une dépense ajoutée, changée ou supprimée, d'ici ou d'ailleurs (événement `spending`, boot.js) : l'onglet à l'écran se relit
function moneyReload() { for (const [el, view] of moneyViews) if (el.getClientRects().length) view.refresh(); }
