// Les transactions d'Enable Banking -> les opérations rendues à Cortex, { ref, label, amount, bookedOn, paidOn }. Pur.
// Une transaction en attente n'est jamais rendue ; une transaction illisible est comptée (skipped), jamais devinée.
'use strict';
const crypto = require('crypto');

const DAY = 864e5;
const isDay = (d) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(d ?? '') || d < '2000') return false; // une date vide peut arriver en 1970-01-01
  const t = new Date(d);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};
// ce que la banque écrit pour une opération pas encore passée, même marquée comptabilisée
const PENDING = /^(?:ACHAT C\.?B\.? EN COURS|VIREMENT INSTANTANE (?:DEBIT|CREDIT)$)/i;
const clean = (s) => String(s ?? '').slice(0, 1000).replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

// le texte de la banque ; à défaut le nom de l'autre partie, à défaut le genre d'opération
function labelOf(t) {
  const lines = Array.isArray(t.remittance_information) ? t.remittance_information.slice(0, 20) : [];
  const other = t.credit_debit_indicator === 'DBIT' ? t.creditor : t.debtor;
  return clean(lines.filter((l) => typeof l === 'string').join(' ')) || clean(other?.name) || clean(t.bank_transaction_code?.description) || '(sans libellé)';
}
// un montant sans signe, et son sens à part (CRDT : reçu, DBIT : débité), en centimes
function centsOf(t) {
  const m = /^(\d{1,9})(?:\.(\d{1,2})0*)?$/.exec(String(t.transaction_amount?.amount ?? ''));
  const way = { CRDT: 1, DBIT: -1 }[t.credit_debit_indicator];
  if (!m || !way || t.transaction_amount.currency !== 'EUR') return null;
  return way * (Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')));
}
// « ACHAT CB X 19.01.26 » -> 2026-01-19 : une vraie date, au plus 60 jours avant celle de la banque, sinon null
function paidOn(label, bookedOn) {
  for (const m of label.matchAll(/(?<![\d.])(\d\d)[./-](\d\d)[./-](\d\d)(?![\d.])/g)) {
    const d = `20${m[3]}-${m[2]}-${m[1]}`;
    const before = (Date.parse(bookedOn) - Date.parse(d)) / DAY;
    if (isDay(d) && before >= 0 && before <= 60) return d;
  }
  return null;
}

// une transaction -> ce qui en sert, et rien d'autre : le reste d'une page est oublié aussitôt. null : à ne pas rendre
function pick(t) {
  if (!t || typeof t !== 'object') return { skipped: true };
  if (t.status !== 'BOOK') return null; // en attente, bloquée, annulée, refusée, prévue
  const label = labelOf(t);
  if (PENDING.test(label)) return null;
  const cents = centsOf(t);
  const bookedOn = [t.booking_date, t.value_date, t.transaction_date].find(isDay);
  if (cents === null || !bookedOn) return { skipped: true };
  return { ref: typeof t.entry_reference === 'string' ? clean(t.entry_reference).slice(0, 200) : '', label, cents, bookedOn };
}
const readOperations = (transactions) => settle(transactions.map(pick));
// toutes les pages ensemble
function settle(picked) {
  const operations = [];
  let skipped = 0;
  const same = new Map(); // sans référence : le rang parmi les opérations pareilles du même jour
  for (const x of picked) {
    if (!x) continue;
    if (x.skipped) { skipped++; continue; }
    const { label, cents, bookedOn } = x;
    let { ref } = x;
    if (!ref) {
      const id = `${bookedOn}|${cents}|${label}`;
      const n = (same.get(id) || 0) + 1;
      same.set(id, n);
      ref = `sans-ref-${hash(id)}-${n}`;
    }
    operations.push({ ref, label, amount: cents / 100, bookedOn, paidOn: paidOn(label, bookedOn) });
  }
  return { operations: apart(operations), skipped };
}
// une même ligne reçue deux fois (pages qui se recouvrent) compte une fois ; même référence, même jour, même montant mais
// un autre libellé : deux opérations, jamais une perdue en silence
function apart(operations) {
  const labels = new Map(); // référence, jour et montant -> les libellés
  const id = (o) => `${o.ref}|${o.bookedOn}|${o.amount}`;
  for (const o of operations) labels.set(id(o), new Set(labels.get(id(o))).add(o.label));
  const seen = new Set();
  return operations.filter((o) => !seen.has(`${id(o)}|${o.label}`) && seen.add(`${id(o)}|${o.label}`))
    .map((o) => ([...labels.get(id(o))].sort()[0] === o.label ? o : { ...o, ref: `${o.ref}~${hash(o.label)}` }));
}
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

// ce qui est gardé + une nouvelle lecture, qui se recouvrent. La référence est « immutable » pour un même compte (FAQ
// d'Enable Banking), mais pas garantie unique : même référence et autre montant ou autre jour = une autre opération.
function merge(kept, read, { since }) {
  const all = new Map(kept.map((o) => [o.ref, o]));
  for (const o of read) {
    const before = all.get(o.ref);
    const ref = !before || (before.amount === o.amount && before.bookedOn === o.bookedOn) ? o.ref : `${o.ref}~${hash(`${o.amount}|${o.bookedOn}`)}`;
    all.set(ref, { ...o, ref });
  }
  return [...all.values()].filter((o) => o.bookedOn >= since).sort((a, b) => b.bookedOn.localeCompare(a.bookedOn));
}

module.exports = { readOperations, pick, settle, merge, paidOn };
