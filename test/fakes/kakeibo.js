// `/api/kakeibo` d'un faux Mes Dépenses : ce qu'en dit son contrat, assez pour les essais (un mois repris du précédent, les
// charges reconnues à leur nom, ce qui reste). db.today : le jour de l'appli ; db.plans : mois → réglage.
'use strict';
const r2 = (n) => Math.round(n * 100) / 100;
function read(db, month) {
  const from = Object.keys(db.plans).filter((m) => m <= month).sort().pop();
  const set = db.plans[from] || { income: null, savings: 0, charges: [] };
  const mine = (e) => e.myShare ?? e.amount;
  const inMonth = db.expenses.filter((e) => e.date.startsWith(month));
  const spends = inMonth.filter((e) => !['Revenus', 'Remboursements reçus', 'Virements internes'].includes(e.category));
  const used = new Set();
  const charges = set.charges.map((c) => {
    const e = spends.find((x) => !used.has(x.id) && x.desc.toLowerCase().includes(c.name.toLowerCase()));
    if (e) used.add(e.id);
    return { ...c, date: `${month}-${String(Math.min(c.day, 28)).padStart(2, '0')}`, paid: Boolean(e), expenseId: e ? e.id : null, actual: e ? mine(e) : null };
  });
  const sum = (l) => r2(l.reduce((n, x) => n + x, 0));
  const spent = sum(spends.map(mine));
  const received = sum(inMonth.filter((e) => e.category === 'Revenus').map(mine));
  const phase = month < db.today.slice(0, 7) ? 'passe' : month > db.today.slice(0, 7) ? 'futur' : 'en_cours';
  const free = sum(spends.filter((e) => !used.has(e.id)).map(mine));
  const budget = set.income == null ? null : r2(set.income - set.savings - sum(charges.map((c) => c.actual ?? c.amount)));
  const on = budget != null && phase === 'en_cours';
  return {
    month, mode: 'perso', today: db.today, phase,
    plan: { source: from === month ? 'mois' : from ? 'reprise' : 'aucun', ...(from && from !== month ? { from } : {}), income: set.income, savings: set.savings, charges },
    charges: { planned: sum(charges.map((c) => c.amount)), paid: sum(charges.map((c) => c.actual || 0)), pending: sum(charges.filter((c) => !c.paid).map((c) => c.amount)) },
    totals: { spent, received, balance: r2(received - spent) },
    remaining: { month: budget == null ? null : { budget, spent: free, left: r2(budget - free) }, week: on ? { budget: 70, spent: 9.5, left: 60.5 } : null, day: on ? { date: db.today, budget: 12, spent: 0, left: 12 } : null },
    savings: { goal: set.savings, actual: r2(received - spent), gap: r2(received - spent - set.savings) }, families: [], review: null,
  };
}
let n = 0;
/** La réponse à une requête : [code, corps]. */
module.exports = function kakeibo(db, method, url, b) {
  db.today = db.today || '2026-03-23';
  db.plans = db.plans || {};
  if (method === 'GET') return [200, read(db, url.searchParams.get('month'))];
  if (method !== 'PUT') return [405, { error: 'Méthode non autorisée.' }];
  const p = b.plan || {};
  const ok = (v) => v === undefined || (typeof v === 'number' && v >= 0 && v <= 1e6);
  if (!ok(p.income ?? undefined) || !ok(p.savings)) return [400, { error: 'Montant invalide.' }];
  if ((p.charges || []).some((c) => !c.name || c.name.length > 40 || !(c.amount > 0) || !(c.day >= 1 && c.day <= 31))) return [400, { error: 'Charge fixe invalide : nom, montant ou jour.' }];
  if ((p.charges || []).some((c) => c.category && !db.categories.some((x) => x.name === c.category))) return [400, { error: 'Catégorie inconnue.' }];
  const { income, savings, charges } = read(db, b.month).plan;
  db.plans[b.month] = {
    income: p.income === undefined ? income : p.income, savings: p.savings ?? savings,
    charges: (p.charges || charges).map((c) => ({ id: c.id || 'c' + ++n, name: c.name, amount: c.amount, day: c.day, category: c.category || null })),
  };
  return [200, read(db, b.month)];
};
