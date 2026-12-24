// Les transactions d'Enable Banking -> les opérations rendues à Cortex, { ref, label, amount, bookedOn, paidOn }. Pur.
// Une transaction illisible est comptée (skipped), jamais devinée.
// Une transaction en cours n'est jamais une opération : elle va à part, dans `waiting` { label, amount, on }. Sa référence,
// son libellé, sa date et son montant peuvent encore changer : elle n'a donc pas de référence, et `merge` ne la voit jamais.
'use strict';
const crypto = require('crypto');

const DAY = 864e5;
const isDay = (d) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(d ?? '') || d < '2000') return false; // une date vide peut arriver en 1970-01-01
  const t = new Date(d);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};
const WAITS = ['PDNG', 'HOLD']; // en attente, bloquée ; annulée, refusée, prévue : jetées
// ce que la banque écrit pour une opération pas encore passée, même marquée comptabilisée
const PENDING = /^(?:ACHAT C\.?B\.? EN COURS|VIREMENT INSTANTANE (?:DEBIT|CREDIT)$)/i;
const plain = (s) => String(s ?? '').slice(0, 5000).replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, ' ').replace(/\s+/g, ' ').trim();
const clean = (s) => maskIban(plain(s)).slice(0, 300);

// Un IBAN écrit par la banque dans un libellé ou une référence : jamais gardé, jamais rendu. Reconnu par son pays, sa
// longueur et sa clé (mod 97), avec ou sans espaces, points ou tirets. Le masque est toujours le même texte : le libellé
// sert à reconnaître une dépense déjà là. Une clé au hasard est juste une fois sur 97 ; un achat ordinaire (« BOULANGERIE
// 13.03.26 CARTE NUMERO 123 », IE = Irlande) n'en est donc jamais un : pays et clé se touchent, l'IBAN commence un mot (sauf
// après « IBAN », ou écrit d'un seul bloc), et il n'avale jamais une date.
const DATE = /(?<!\d)(?:\d\d([./-])\d\d\1(?:\d{4}|\d\d)|\d{4}-\d\d-\d\d)(?!\d)/g;
const LENGTHS = Object.fromEntries(('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DK18 DO28 EE20 EG29 ES24 FI18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HR21 '
  + 'HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MR27 MT31 MU30 NL18 NO15 PK24 PL28 PS29 PT25 QA29 RO24 RS22 SA24 SC31 SE24 SI19 SK24 SM27 '
  + 'ST25 SV28 TN24 TR26 UA29 VA22 VG24 XK20').split(' ').map((x) => [x.slice(0, 2), Number(x.slice(2))]));
function ibanEnd(text, start, dates) { // la fin de l'IBAN qui commence là, sinon 0
  const length = LENGTHS[text.slice(start, start + 2).toUpperCase()];
  if (!length) return 0;
  const said = /IBAN[ :.-]{0,3}$/i.test(text.slice(Math.max(0, start - 7), start));
  if (!said && !/\d/.test(text[start + 2] || '')) return 0;
  let id = '';
  let i = start;
  for (; i < text.length && id.length < length; i++) {
    if (/[A-Za-z0-9]/.test(text[i])) id += text[i];
    else if (!/[ .-]/.test(text[i]) || /[ .-]/.test(text[i - 1])) return 0;
  }
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/i.test(id) || id.length < length) return 0;
  if (!said && i - start > length && /[\p{L}\p{N}]/u.test(text[start - 1] || '')) return 0;
  if (dates.some(([from, to]) => from < i && to > start)) return 0;
  let rest = 0;
  for (const c of id.slice(4) + id.slice(0, 4)) { const v = parseInt(c, 36); rest = (rest * (v > 9 ? 100 : 10) + v) % 97; }
  return rest === 1 ? i : 0;
}
function maskIban(text) {
  const dates = [...text.matchAll(DATE)].map((m) => [m.index, m.index + m[0].length]);
  let out = '';
  for (let i = 0; i < text.length;) {
    const end = ibanEnd(text, i, dates);
    if (end) { out += '[IBAN masqué]'; i = end; } else out += text[i++];
  }
  return out;
}
// la référence de la banque ; s'il y a un IBAN dedans, son empreinte : aussi stable, aussi unique
function refOf(t) {
  const ref = typeof t.entry_reference === 'string' ? plain(t.entry_reference) : '';
  return maskIban(ref) === ref ? ref.slice(0, 200) : `masque-${hash(ref)}`;
}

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
// today : au plus tard, le jour d'un achat en cours dont la banque ne donne que le libellé
function pick(t, today = null) {
  if (!t || typeof t !== 'object') return { skipped: true };
  const waits = WAITS.includes(t.status);
  if (t.status !== 'BOOK' && !waits) return null;
  const label = labelOf(t);
  const cents = centsOf(t);
  if (waits || PENDING.test(label)) {
    const by = [t.booking_date, t.value_date].find(isDay);
    return cents ? { waits: true, ref: refOf(t), label, cents, on: isDay(t.transaction_date) ? t.transaction_date : paidOn(label, by || today) || by || null } : null;
  }
  const bookedOn = [t.booking_date, t.value_date, t.transaction_date].find(isDay);
  if (cents === null || !bookedOn) return { skipped: true };
  return { ref: refOf(t), label, cents, bookedOn };
}
const readOperations = (transactions, today) => settle(transactions.map((t) => pick(t, today)));
// toutes les pages ensemble
function settle(picked) {
  const operations = [];
  let skipped = 0;
  const same = new Map(); // sans référence : le rang parmi les opérations pareilles du même jour
  for (const x of picked) {
    if (!x || x.waits) continue;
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
  return { operations: apart(operations), waiting: waitingOf(picked), skipped };
}
// en cours : reçue deux fois, ou déjà débitée dans la même lecture sous la même référence et pour le même montant, elle
// n'est pas redite. Sans référence, deux lignes pareilles sont deux achats.
function waitingOf(picked) {
  const seen = new Set(picked.filter((x) => x?.ref && !x.waits && !x.skipped).map((x) => `${x.ref}|${x.cents}`));
  return picked.filter((x) => {
    if (!x?.waits) return false;
    const id = `${x.ref}|${x.cents}`;
    if (!x.ref) return true;
    return !seen.has(id) && Boolean(seen.add(id));
  }).map(({ label, cents, on }) => ({ label, amount: cents / 100, on })).sort((a, b) => (b.on || '9').localeCompare(a.on || '9'));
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
