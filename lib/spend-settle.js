// « Trier tout seul ce qui est sûr », côté dépenses : une carte dont l'achat est déjà dans Mes Dépenses, sans doute
// possible, est marquée « c'est la même ». Rien n'est jamais envoyé ; tout s'annule (unsettle). Il faut tout à la fois :
// - le même montant au centime, lu avec son libellé (jamais « à vérifier »), le même marchand reconnu, 3 jours au plus ;
// - une seule dépense de ce montant à 10 jours près dans l'appli, sans référence Cortex (elle serait celle d'un autre
//   achat), jamais écartée par l'utilisateur pour cette carte ni déjà prise par une autre ;
// - un achat dont les mails disent le même numéro : réunis par leur seul montant, ce sont peut-être deux achats ;
// - un seul achat de ce montant autour d'elle parmi tous ceux que Cortex connaît (mails et Tricount, déjà traités
//   compris), et aucun achat sans montant du même marchand.
// Mes Dépenses est relu juste avant. Injoignable, illisible, ou soudain bien plus court : rien. Un doute : la carte reste.
'use strict';
const { sideOf, factsOf, resemble, sameShop, dayDiff } = require('./spending');

const NEAR_DAYS = 3;
const TWIN_DAYS = 10; // la fenêtre de l'import bancaire de l'appli
const same = (a, b) => a != null && b != null && Math.abs(a - b) < 0.005;

// purchases : { key, amount, date, merchant, open } et ce que lit factsOf ; taken : ids de dépenses déjà attribuées ;
// refused(p) : ids que l'utilisateur a dites autres → [[achat, dépense]]
function certain(purchases, expenses, { taken = new Set(), refused = () => [] } = {}) {
  const remote = expenses.map(sideOf);
  const facts = purchases.map((p) => ({ p, x: factsOf(p) }));
  const out = [];
  for (const { p, x } of facts) {
    if (!p.open || p.unsure || p.loose || p.amount == null) continue;
    const near = remote.filter((r) => same(r.amount, p.amount) && dayDiff(r.date, p.date) <= TWIN_DAYS);
    if (near.length !== 1) continue;
    const [r] = near;
    if (r.ref || taken.has(String(r.id)) || refused(p).includes(r.id) || dayDiff(r.date, p.date) > NEAR_DAYS || !resemble(x, r) || !sameShop(x, r)) continue;
    const twin = facts.some((o) => o.p !== p && dayDiff(o.p.date, r.date) <= TWIN_DAYS && (o.p.amount == null || o.p.unsure ? sameShop(o.x, r) || same(o.p.amount, p.amount) : same(o.p.amount, p.amount)));
    if (!twin) out.push([p, r]);
  }
  return out;
}

// → combien de cartes rangées
function settle({ spending, tricountCards = null }) {
  if (!spending.client.status().connected) return Promise.resolve(0);
  return spending._alone(async () => {
    let remote;
    try { remote = await spending._remote(true); } catch (e) { console.error('dépenses, tri tout seul:', e.message); return 0; }
    // moitié moins de dépenses qu'à la dernière lecture : peut-être pas toute la liste. Relue pareille, elle est crue
    const n = remote.expenses.length;
    const before = spending.state.count || 0;
    if (n !== before) { spending.state.count = n; spending._save(); }
    if (n < before / 2) return 0;
    const mails = spending.purchases();
    const tri = tricountCards && tricountCards.on() ? tricountCards.purchases() : [];
    const found = certain([...mails, ...tri], remote.expenses, { taken: spending.takenIds(tri), refused: (p) => spending.refusedFor(p) });
    let done = 0;
    for (const [p, r] of found) {
      if (spending.busy.has(p.key)) continue;
      if (tri.includes(p)) tricountCards.markSettled(p.key, String(r.id)); else spending.markSettled(p, r.id);
      done++;
    }
    return done;
  });
}

module.exports = { settle, certain };
