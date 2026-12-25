// L'onglet « Groupes » de l'écran Argent, sur le téléphone : le même écran que le PC (public/groups-view.js), dessiné dans
// l'élément donné. Le geste Retour revient d'une page à la fois jusqu'à la liste.
'use strict';
const groupPhones = new Map(); // élément → son écran
function mGroups(el, { id = null } = {}) {
  const known = groupPhones.has(el);
  if (!known) {
    el.classList.add('gp-phone');
    const v = window.CortexGroups.mount(el, {
      get: (u) => getJson(u, { headers: { 'X-Cortex': '1' } }), post, toast: (t) => toast(t, 4000), say: (e) => said(e).message, unlock: () => bankOpen(),
      moved: (view) => { if (view === 'list') dropLayer('groups'); else openLayer('groups', leave); },
    });
    const leave = () => { dropLayer('groups'); v.back(); };
    groupPhones.set(el, v);
  }
  const view = groupPhones.get(el);
  return known && !id ? view.again() : view.open(id);
}
function groupsChanged({ type }) {
  if (['groups', 'spending', 'tricount', 'bank'].includes(type)) moneyLinked.load();
  if (['groups', 'spending', 'tricount', 'bank', 'bank-cards'].includes(type)) for (const [el, v] of groupPhones) if (el.getClientRects().length) v.changed();
}
