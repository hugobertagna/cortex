// Le point argent du bilan de la semaine : cinq lignes au plus, une fonction pure (route : lib/routes/subscriptions.js, à part
// de GET /api/weekly, que l'assistant lit). Jamais donné à l'assistant, jamais écrit dans la note du bilan. Une ligne sans rien
// à dire n'est pas là ; ce qui vient et ce qui attend ne se disent que pour la semaine en cours ou celle qui vient de finir.
'use strict';
const { addDays } = require('./bank-cards');

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const euro = (v) => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', ...(Number.isInteger(Math.round(v * 100) / 100) ? { maximumFractionDigits: 0 } : {}) });
const s = (n) => (n > 1 ? 's' : '');

/** Les jours dont le point a besoin. week : le lundi montré ; today : AAAA-MM-JJ */
function spanOf(week, today) {
  const sunday = addDays(week, 6);
  const until = sunday < today ? sunday : today;
  const next = addDays(week, 7);
  return { from: week, to: until, month: until.slice(0, 7), current: sunday >= today, near: week <= today && addDays(next, 6) >= today, next, nextEnd: addDays(next, 6) };
}
/**
 * span : spanOf ; spent : dépensé dans la semaine ; month : { spent, budget: { planned, spent }, categories: [{ name, spent, budget }] } ;
 * coming : { count, total } ; cards : { count, more } → [{ kind, label, value, text }]
 */
function linesOf({ span, spent = null, month = null, coming = null, cards = null }) {
  const out = [];
  if (spent != null) out.push({ kind: 'week', label: span.current ? 'Dépensé cette semaine' : 'Dépensé cette semaine-là', value: euro(spent) });
  if (month) {
    const name = MONTHS[Number(span.month.slice(5)) - 1];
    out.push({ kind: 'month', label: `Dépensé en ${name}`, value: euro(month.spent) + (month.budget ? `, dont ${euro(month.budget.spent)} sur ${euro(month.budget.planned)} de budget` : '') });
    const over = month.categories.filter((c) => c.budget > 0 && c.spent > c.budget).sort((a, b) => (b.spent - b.budget) - (a.spent - a.budget));
    if (over.length) out.push({ kind: 'over', label: 'Au-dessus du budget', value: over.slice(0, 2).map((c) => `${c.name} (+${euro(c.spent - c.budget)})`).join(', ') + (over.length > 2 ? ` et ${over.length - 2} autre${s(over.length - 2)}` : '') });
  }
  if (span.near && coming?.count) out.push({ kind: 'coming', label: span.current ? 'Abonnements la semaine prochaine' : 'Abonnements cette semaine', value: `${euro(coming.total)} (${coming.count} débit${s(coming.count)})` });
  if (span.near && cards?.count) out.push({ kind: 'cards', label: 'À valider', value: `${cards.more ? 'au moins ' : ''}${cards.count} carte${s(cards.count)}` });
  return out;
}
module.exports = { spanOf, linesOf };
