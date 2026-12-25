// « Quand un ami paie, ma part compte » quand je rembourse (réglage `tricountPart` de settings.json, lib/tricount-cards.js). Pur, en centimes.
// Sa part n'entre alors dans Mes Dépenses que par son virement. Mais une part peut être réglée sans virement : il a payé
// autre chose pour les autres, et Tricount déduit. Elle ne serait comptée nulle part : `lostOf` dit combien, l'écran le montre.
// Pour un tricount : ses parts des achats des autres = ce qu'il a rendu + ce qu'il doit encore + ce qui s'est compensé.
// Un achat qu'il a payé pour tous et noté au prix entier compte déjà son avance pour les autres : elle couvre d'autant ce qui
// s'est compensé, moins ce que les autres lui ont rendu et qu'il a noté en « Revenus ».
'use strict';
const cents = (v) => Math.round(Number(v) * 100);

/** → { owe, comp } au soir de ce jour (null : maintenant), ou null si une ligne ne se lit pas sûrement */
function stateAt(list, day = null) {
  const { me } = list;
  let parts = 0;
  let credit = 0;
  let out = 0;
  let back = 0;
  for (const e of list.entries) {
    if (!e.active || (day && e.date > day)) continue;
    const mine = cents(e.shares[me] || 0);
    if (e.payer !== me && !mine) continue;
    if (e.foreign || e.currency !== 'EUR' || !['expense', 'refund'].includes(e.kind) || (e.kind === 'expense' && !e.coherent)) return null;
    const others = Object.keys(e.shares).reduce((n, u) => n + (u === me ? 0 : cents(e.shares[u])), 0);
    if (e.kind === 'refund') { if (e.payer === me) out += others; else back += mine; } else if (e.payer === me) credit += others; else parts += mine;
  }
  const owe = Math.max(0, parts + back - credit - out);
  return { owe, comp: Math.max(0, parts - out - owe) };
}
const upTo = (list, day) => list.reduce((n, x) => n + (day && x.date > day ? 0 : x.v), 0);
/** Compensé depuis `from` et compté nulle part ; counted : ses parts de cette période déjà dans Mes Dépenses pour elles-mêmes ;
 *  cover, back : [{ date, v }], ses avances déjà comptées par un achat au prix entier, et l'argent rendu noté en « Revenus » */
function lostOf(list, from, { counted = 0, cover = [], back = [] } = {}) {
  const now = stateAt(list);
  const then = stateAt(list, from);
  if (!now || !then) return null;
  const bare = (s, day) => Math.max(0, s.comp - Math.max(0, upTo(cover, day) - upTo(back, day)));
  return { owe: now.owe, lost: Math.max(0, bare(now, null) - bare(then, from) - counted) };
}
module.exports = { stateAt, lostOf };
