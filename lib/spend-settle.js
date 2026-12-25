// « Trier tout seul ce qui est sûr », côté dépenses : une carte dont l'achat est déjà dans Mes Dépenses, sans doute
// possible, est marquée « c'est la même ». Rien n'est jamais envoyé ; tout s'annule (unsettle). Il faut tout à la fois :
// - le même montant au centime, lu avec son libellé (jamais « à vérifier »), le même marchand reconnu, 3 jours au plus ;
// - une seule dépense de ce montant à 10 jours près dans l'appli, sans référence Cortex (elle serait celle d'un autre
//   achat), jamais écartée par l'utilisateur pour cette carte ni déjà prise par une autre ;
// - une vraie dépense : jamais une rentrée (« Revenus », « Remboursements reçus ») ni un virement interne du même montant ;
// - un achat dont les mails disent le même numéro : réunis par leur seul montant, ce sont peut-être deux achats ;
// - un seul achat de ce montant autour d'elle parmi tous ceux que Cortex connaît (mails et Tricount, déjà traités
//   compris), et aucun achat sans montant du même marchand.
// Mes Dépenses est relu juste avant. Injoignable, illisible, ou soudain bien plus court : rien. Un doute : la carte reste.
'use strict';
const { sideOf, factsOf, resemble, sameShop, dayDiff, compact } = require('./spending');
const { isIncome, INSIDE } = require('./spend-sense');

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
    if (isIncome(r.e.category) || INSIDE.test(r.e.category || '')) continue;
    if (r.ref || taken.has(String(r.id)) || refused(p).includes(r.id) || dayDiff(r.date, p.date) > NEAR_DAYS || !resemble(x, r) || !sameShop(x, r)) continue;
    const twin = facts.some((o) => o.p !== p && dayDiff(o.p.date, r.date) <= TWIN_DAYS && (o.p.amount == null || o.p.unsure ? sameShop(o.x, r) || same(o.p.amount, p.amount) : same(o.p.amount, p.amount)));
    if (!twin) out.push([p, r]);
  }
  return out;
}

// ce que Cortex sait des achats, comparé à une lecture de Mes Dépenses → [[achat, dépense]]
function found({ spending, tricountCards = null }, expenses) {
  const tri = tricountCards && tricountCards.on() ? tricountCards.purchases() : [];
  return { tri, pairs: certain([...spending.purchases(), ...tri], expenses, { taken: spending.takenIds(tri), refused: (p) => spending.refusedFor(p) }) };
}

// → les clés rangées ; only : Map(clé → la dépense montrée à côté), les seules paires à ranger (un lot, lib/spend-lots.js)
function settleKeys({ spending, tricountCards = null, only = null }) {
  if (!spending.client.status().connected) return Promise.resolve([]);
  return spending._alone(async () => {
    let remote;
    try { remote = await spending._remote(true); } catch (e) { console.error('dépenses, tri tout seul:', e.message); if (only) throw e; return []; }
    // moitié moins de dépenses qu'à la dernière lecture : peut-être pas toute la liste. Relue pareille, elle est crue
    const n = remote.expenses.length;
    const before = spending.state.count || 0;
    if (n !== before) { spending.state.count = n; spending._save(); }
    if (n < before / 2) return [];
    const { tri, pairs } = found({ spending, tricountCards }, remote.expenses);
    const done = [];
    const mark = () => {
      for (const [p, r] of pairs) {
        if (spending.busy.has(p.key) || (only && only.get(p.key) !== String(r.id))) continue;
        if (tri.includes(p)) tricountCards.markSettled(p.key, String(r.id)); else spending.markSettled(p, r.id);
        done.push(p.key);
      }
    };
    spending.together(() => (tri.length ? tricountCards.together(mark) : mark()));
    return done;
  });
}
// → combien de cartes rangées
const settle = async (what) => (await settleKeys(what)).length;

// ---------- une opération de la banque et la dépense déjà notée ----------
// « Relier » n'ajoute et ne change aucune dépense. Une paire est sûre quand il y a tout à la fois : le même montant au
// centime et le même sens, 3 jours au plus, le même marchand (le libellé, ou le nom que Mes Dépenses a appris pour lui), la
// dépense que Mes Dépenses désigne elle-même, une seule dépense libre de ce montant à 10 jours près de l'opération, et une
// seule opération libre de ce montant autour de la dépense. Plusieurs au même prix : le jour exact départage, si chacune est la
// seule de l'autre ce jour-là, même marchand. Une opération sans date de paiement (`paidOn`) n'a que le jour où la banque l'a
// inscrite, souvent un ou deux jours après : elle ne départage que si aucune autre du même marchand ne reste seule de son jour
// (sinon deux cafés de suite se croiseraient). Deux cafés au même prix le même jour : une question, jamais un lien, car l'un
// est peut-être partagé, ou déjà rattaché à un mail ou à un Tricount, et un lien ne se défait pas.
// ops : { op, facts, name, ask, id } ; free : les dépenses sans opération, en sideOf ; rivals : les opérations qui peuvent
// encore prendre une dépense → [{ ref, r, why }], why : null si elle est sûre
const cents = (v) => Math.round(Math.abs(v) * 100);
const nameKey = (s) => compact(s);
function bankPairs(ops, free, rivals, dayOf, goes) {
  const out = [];
  for (const o of ops) {
    const day = dayOf(o.op);
    const income = o.op.amount > 0;
    const near = free.filter((r) => cents(r.amount) === cents(o.op.amount) && goes(r.e, income) && dayDiff(r.date, day) <= TWIN_DAYS);
    const r = near.find((x) => x.id === String(o.id));
    if (!r) continue; // supprimée, changée ou déjà prise : rien à relier
    const twins = rivals.filter((x) => x.ref !== o.op.ref && cents(x.amount) === cents(r.amount) && x.amount > 0 === income && dayDiff(dayOf(x), r.date) <= TWIN_DAYS);
    const others = twins.length;
    const days = Math.round(dayDiff(r.date, day));
    const named = sameShop(o.facts, r) || Boolean(o.name && nameKey(o.name) === nameKey(r.e.desc));
    const lone = near.some((x) => x !== r && sameShop(o.facts, x) && !twins.some((t) => dayOf(t) === x.date)) || twins.some((t) => !near.some((x) => x !== r && x.date === dayOf(t) && sameShop(o.facts, x)));
    const exact = named && r.date === day && !near.some((x) => x !== r && x.date === day) && !twins.some((t) => dayOf(t) === day) && (o.op.paidOn || !lone);
    const why = exact ? null : near.length > 1 ? `${near.length} dépenses au même prix` : others ? `${others + 1} paiements au même prix`
      : days > NEAR_DAYS ? `${days} jours d'écart` : !named ? 'le nom est différent' : null;
    out.push({ ref: o.op.ref, r, why });
  }
  return out;
}

module.exports = { settle, settleKeys, found, certain, bankPairs, NEAR_DAYS, TWIN_DAYS };
