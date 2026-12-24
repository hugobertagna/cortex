// L'onglet « Dépenses » de l'écran Argent, sur le téléphone : public/money-view.js dans l'élément donné par le cadre à
// onglets ; une dépense s'ouvre en page (#moneyBox), que le geste Retour ferme.
'use strict';
const moneyBox = $('#moneyBox');
const money = { el: null, view: null, kept: null };
/** Dessine l'onglet dans `el`, une fois ; ensuite, le relit. month : 'AAAA-MM', sinon celui qui y était. */
function mMoney(el, { month, q, cat } = {}) {
  if (money.el !== el) {
    money.el = el;
    const card = $('#moneyCard').cloneNode(false); // un autre onglet dessiné avant : ses écoutes partent avec sa fiche
    $('#moneyCard').replaceWith(card);
    money.view = window.CortexMoney.mount(el, {
      phone: true, get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message,
      toast, add: () => spendOpen(), connect: () => toast('Ta clé se règle sur le PC : Réglages, « Mes Dépenses ».', 5000),
      shrink: shrinkPhoto,
      page: { el: card, open: (title) => { $('#moneyTitle').textContent = title; openPanel('money', moneyBox, moneyClose); }, close: () => closePanel('money', moneyBox) },
    });
  }
  if (money.kept) { money.view.restore(money.kept); money.kept = null; } else money.view.show({ month, q, cat });
}
function moneyClose() { closePanel('money', moneyBox); money.view.closed(); }
$('#moneyBack').addEventListener('click', () => moneyClose());
// une dépense ajoutée, changée ou supprimée, d'ici ou d'ailleurs (événement `spending`, review.js)
function moneyReload() { if (money.el?.getClientRects().length) money.view.refresh(); }
// la session finie : ce qui est tapé dans une dépense et pas enregistré (kept.js)
registerKept('money', {
  save: () => money.kept || money.view?.save(),
  restore(v) { money.kept = v; return 'Ta dépense pas encore enregistrée t\'attend dans Argent, « Dépenses ».'; },
});
