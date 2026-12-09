// « Mes dépenses récurrentes »: the bills that come back (rent, phone, transport pass, subscriptions, insurance),
// found in the mails on this PC, without Claude: the receipts and invoices of one sender, grouped by the subject
// with its months and numbers taken out, are recurring when they come back at a steady pace (monthly, quarterly,
// yearly). The amount is the total of the mail; when it is only in the attached PDF (a rent notice « ci-joint »),
// the user's click reads it from the mailbox (accounts.attachmentRead), kept in expenses.json (amounts only).
// An increase (the last amount above the one before) is shown.
'use strict';
const fs = require('fs');
const path = require('path');
const { isPromo, senderDomain } = require('./deduce');

const DAY = 864e5;
const BILL = /factur|[ée]ch[ée]ance|re[çc]u\b|re[çc]u de|pr[ée]l[èe]vement|paiement|cotisation|quittance|abonnement|renouvel|avis d|appel de (fonds|loyer)|relev[ée]/i;
const NOT_BILL = /offre|offert|d[ée]couvr|nouveau|nouvelle|bienvenue|rejoint|rembours|annul|[ée]chec|refus|mot de passe|connexion|s[ée]curit/i;
const MONTHS = /\b(janv(ier)?|f[ée]vr(ier)?|mars|avr(il)?|mai|juin|juil(let)?|ao[ûu]t|aout|sept(embre)?|oct(obre)?|nov(embre)?|d[ée]c(embre)?)\b\.?/gi;
// an amount in euros: 1 234,56 € · 24,99 EUR · 625.00€
const AMOUNT = /(\d{1,3}(?:[  .]\d{3})*(?:[,.]\d{2}))\s?(?:€|eur\b|euros?\b)/gi;
const TOTAL_LINE = /total|montant|[àa] payer|net [àa]|ttc|pr[ée]lev|pay[ée]|d[ûu]|solde|loyer/i;
const NOISE_LINE = /capital|siren|siret|rcs|soci[ée]t[ée] anonyme|\bsa au\b|tva intra/i;

const toNum = (s) => Number(String(s).replace(/[  .](?=\d{3}\b)/g, '').replace(',', '.'));
// the amount a bill asks: on a « total / montant / à payer » line first, else the largest one (never a company's capital)
function amountOf(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => !NOISE_LINE.test(l));
  const all = [];
  for (const l of lines) for (const m of l.matchAll(AMOUNT)) { const v = toNum(m[1]); if (v > 0 && v < 20000) all.push({ v, total: TOTAL_LINE.test(l) }); }
  // a PDF table often has no € sign: the numbers with cents on a « total / à payer » line
  if (!all.length) {
    for (const l of lines) if (TOTAL_LINE.test(l)) for (const m of l.matchAll(/(?<![\d,.])(\d{1,3}(?:[  .]\d{3})*,\d{2})(?![\d,])/g)) { const v = toNum(m[1]); if (v > 0 && v < 20000) all.push({ v, total: true }); }
  }
  if (!all.length) return null;
  const totals = all.filter((a) => a.total);
  return Math.max(...(totals.length ? totals : all).map((a) => a.v));
}

const bodyOf = (it) => String(it.content || '').split(/\r?\n\r?\n/).slice(1).join('\n\n');
// the sender shown (a relay writes for the real sender, whose address is only in the display name), else the real one
function senderOf(it) {
  const m = /^\s*"?([^"<\s]+@[a-z0-9.-]+\.[a-z]{2,})/i.exec(String(it.mail.from || ''));
  return senderDomain(m ? m[1] : it.mail.fromAddress || '') || '';
}
const nameOf = (it) => { const n = String(it.mail.from || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim(); return /@/.test(n) || !n ? senderOf(it) : n; };
const subjectKey = (s) => String(s || '').toLowerCase().replace(/^\s*((fwd?|tr|re)\s*:\s*)+/i, '').replace(MONTHS, ' ').replace(/\d+/g, ' ').replace(/[^\p{L}]+/gu, ' ').split(' ').filter((w) => w.length > 1).join(' ');
const monthOf = (t) => new Date(t).toISOString().slice(0, 7);

function pace(gaps) {
  if (!gaps.length) return null;
  const g = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)] / DAY;
  // monthly with a few months skipped (a transport pass not bought in summer) stays monthly
  if (g >= 24 && g <= 46) return { name: 'mensuel', perMonth: 1 };
  if (g >= 80 && g <= 100) return { name: 'trimestriel', perMonth: 1 / 3 };
  if (g >= 330 && g <= 400) return { name: 'annuel', perMonth: 1 / 12 };
  return null;
}

class Expenses {
  constructor(vault, { dir, attachmentText = null, now = Date.now } = {}) {
    Object.assign(this, { vault, dir, attachmentText, now });
    this.file = dir ? path.join(dir, 'expenses.json') : null;
    this.state = { amounts: {} };
    try { if (this.file) this.state = { amounts: {}, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { /* first use */ }
  }
  _save() { if (this.file) { try { fs.writeFileSync(this.file, JSON.stringify(this.state)); } catch { /* next time */ } } }

  // the bills of the last 26 months, grouped: sender + subject without its months and numbers
  _groups() {
    const since = this.now() - 26 * 30.5 * DAY;
    const groups = new Map();
    for (const it of this.vault.items.values()) {
      if (it.kind !== 'mail' || !it.mail || it.mtime < since) continue;
      const subject = it.mail.subject || '';
      if (!BILL.test(subject) || NOT_BILL.test(subject) || isPromo(it)) continue;
      if (/^\s*((fwd?|tr)\s*:)/i.test(subject)) continue; // a forward: the original counts
      const key = `${senderOf(it)}|${subjectKey(subject)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    return groups;
  }

  _amount(it) {
    if (Object.prototype.hasOwnProperty.call(this.state.amounts, it.id)) return this.state.amounts[it.id];
    return amountOf(bodyOf(it));
  }

  // -> { list: [{ key, name, label, pace, perMonth, last, lastDate, previous, since, increase, count, missing, mail }], total }
  list() {
    const out = [];
    for (const [key, mails] of this._groups()) {
      const byMonth = new Map(); // one bill a month: the latest of the month
      for (const it of mails.sort((a, b) => a.mtime - b.mtime)) byMonth.set(monthOf(it.mtime), it);
      const bills = [...byMonth.values()];
      if (bills.length < 2) continue;
      const p = pace(bills.slice(1).map((it, i) => it.mtime - bills[i].mtime));
      if (!p) continue;
      const last = bills[bills.length - 1];
      // still running: the last bill within twice its pace
      if (this.now() - last.mtime > (p.name === 'mensuel' ? 75 : p.name === 'trimestriel' ? 200 : 450) * DAY) continue;
      const amounts = bills.map((it) => ({ it, v: this._amount(it) }));
      const known = amounts.filter((a) => a.v != null);
      const withAtt = bills.filter((it) => (it.mail.att || []).some((a) => /\.pdf$/i.test(a.name)));
      if (!known.length && !withAtt.length) continue; // neither an amount nor a paper: a notice, not a bill
      const lastKnown = known[known.length - 1] || null;
      let previous = null;
      let since = null;
      if (lastKnown) {
        for (let i = known.length - 2; i >= 0; i--) {
          if (known[i].v !== lastKnown.v) { previous = known[i].v; since = known[i + 1].it.mtime; break; }
        }
      }
      out.push({
        key, name: nameOf(last), label: last.mail.subject, pace: p.name,
        last: lastKnown ? lastKnown.v : null, lastDate: new Date(last.mtime).toISOString().slice(0, 10),
        perMonth: lastKnown ? Math.round(lastKnown.v * p.perMonth * 100) / 100 : null,
        previous, since: since ? new Date(since).toISOString().slice(0, 10) : null,
        increase: previous != null && lastKnown.v > previous,
        count: bills.length,
        missing: amounts.filter((a) => a.v == null && (a.it.mail.att || []).some((x) => /\.pdf$/i.test(x.name))).length,
        mail: last.id,
      });
    }
    // one payment told twice (the shop's receipt and the bank's payment page): the same amount the same days, kept once
    out.sort((a, b) => b.count - a.count || a.label.length - b.label.length);
    const list = out.filter((x, i) => !out.slice(0, i).some((y) => y.last != null && y.last === x.last && y.pace === x.pace && Math.abs(Date.parse(y.lastDate) - Date.parse(x.lastDate)) <= 3 * DAY));
    list.sort((a, b) => (b.perMonth || 0) - (a.perMonth || 0) || b.missing - a.missing);
    const total = Math.round(list.reduce((s, x) => s + (x.perMonth || 0), 0) * 100) / 100;
    return { list, total, canRead: Boolean(this.attachmentText) };
  }

  // the user's click: the amounts only in the PDFs, read from the mailbox (the last 13 bills of each kind)
  async readAttachments({ signal } = {}) {
    if (!this.attachmentText) return { read: 0, failed: 0 };
    let read = 0;
    let failed = 0;
    const wanted = new Set(this.list().list.filter((x) => x.missing).map((x) => x.key)); // the recurring ones only
    for (const [key, mails] of this._groups()) {
      if (!wanted.has(key)) continue;
      const todo = mails.sort((a, b) => b.mtime - a.mtime).slice(0, 13)
        .filter((it) => amountOf(bodyOf(it)) == null && !Object.prototype.hasOwnProperty.call(this.state.amounts, it.id));
      for (const it of todo) {
        if (signal?.aborted) break;
        const att = (it.mail.att || []).find((a) => /\.pdf$/i.test(a.name));
        if (!att) continue;
        try {
          this.state.amounts[it.id] = amountOf(await this.attachmentText(it, att));
          read++;
        } catch { failed++; }
      }
    }
    this._save();
    return { read, failed };
  }
}

module.exports = { Expenses, amountOf, subjectKey };
