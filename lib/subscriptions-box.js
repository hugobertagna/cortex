// Les abonnements surveillés, côté serveur : ce que lib/subscriptions.js trouve dans les opérations de la banque (lib/bank-box.js)
// et les dépenses déjà lues de Mes Dépenses (lib/spending.js), plus ce que l'utilisateur a répondu. Tout se calcule ici : rien
// n'est envoyé à Claude ni ailleurs, rien n'est écrit dans Mes Dépenses, dans un Tricount ni dans le dossier de notes.
// `subscriptions.json` des données locales, chiffré en entier par lib/secrets.js : « Ce n'est pas un abonnement », « Je l'ai
// résilié » et les alertes déjà vues, par empreintes seulement (ni libellé, ni montant, ni référence de la banque).
'use strict';
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { watch, comingIn, shopKey, isTrial, hash } = require('./subscriptions');
const { merchantOf } = require('./spending');
const { ymd } = require('../public/spend-parse.js');

const SEEN_MS = 150 * 864e5; // une alerte ne porte que sur un débit récent : au-delà, elle ne peut plus revenir
const TRIAL_MS = 220 * 864e5;
const MAX_ANSWERS = 500;
const NOT_MONEY = ['Revenus', 'Remboursements reçus', 'Virements internes'];
const fail = (message, status) => Object.assign(new Error(message), { status });
const day = (t) => ymd(new Date(t));
const euros = (c) => Math.round(c) / 100;

class Subscriptions {
  constructor({ dir, vault, bankBox, spending, client, expenses = null, now = Date.now }) {
    Object.assign(this, { dir, vault, bankBox, spending, client, expenses, now });
    this.file = path.join(dir, 'subscriptions.json');
    this.state = null;
    this.saving = Promise.resolve();
  }
  async _load() {
    if (this.state) return this.state;
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail('Ce que tu as répondu sur tes abonnements ne se lit pas.', 500); }
    let s = null;
    if (raw != null) {
      const clear = await secrets.unprotect(raw); // verrouillé : l'erreur le dit
      try { s = JSON.parse(clear); } catch { fs.renameSync(this.file, this.file + '.abime'); }
    }
    if (!this.state) this.state = { v: 1, answers: [], seen: {}, ...s };
    return this.state;
  }
  _save() {
    this.saving = this.saving.catch(() => {}).then(async () => {
      const data = await secrets.protect(JSON.stringify(this.state));
      secrets.privateDir(this.dir);
      secrets.writePrivate(this.file + '.tmp', data);
      replaceFile(this.file + '.tmp', this.file);
    });
    return this.saving;
  }

  // les mails qui disent qu'un essai commence ou finit : le marchand et le jour, rien d'autre
  _trials() {
    const since = this.now() - TRIAL_MS;
    const out = [];
    for (const it of this.vault?.items?.values() || []) {
      if (it.kind !== 'mail' || !it.mail || !(it.mtime >= since) || !isTrial(it.mail.subject)) continue;
      const m = shopKey(merchantOf(it));
      if (m) out.push({ m, day: day(it.mtime) });
    }
    return out;
  }
  // Mes Dépenses muette : la banque seule, et l'écran le dit
  async _spent() {
    if (!this.client.status().connected) return { expenses: [], error: null };
    try {
      const { expenses } = await this.spending._remote();
      return { expenses: expenses.filter((e) => !NOT_MONEY.includes(e.category) && !/sans débit bancaire/i.test(e.note || '')), error: null };
    } catch (e) { return { expenses: [], error: e.message }; }
  }
  /** → { link, watched } ; watched null : pas de banque, ou illisible maintenant (link.error dit pourquoi) */
  async _watch() {
    const link = await this.bankBox.link();
    if (!link.connected || link.shut) return { link, watched: null };
    const state = await this._load();
    const [ops, spent] = await Promise.all([this.bankBox.readable(), this._spent()]);
    const marks = (await this.bankBox._load()).marks;
    const ids = {};
    for (const o of ops) if (Object.hasOwn(marks, o.ref) && marks[o.ref].id) ids[o.ref] = marks[o.ref].id;
    const today = day(this.now());
    const watched = watch({ ops, expenses: spent.expenses, ids, today, asOf: link.lastRead ? day(link.lastRead) : today, answers: state.answers, seen: Object.keys(state.seen), trials: this._trials() });
    if (watched.grown.length) {
      for (const { answer, ps } of watched.grown) answer.ps = [...new Set([...answer.ps, ...ps])];
      await this._save();
    }
    return { link, watched, partial: spent.error, today };
  }

  /** Ce que montre « Récurrentes ». Montants en euros. */
  async list() {
    const { link, watched, partial } = await this._watch();
    if (!link.connected) return { connected: false };
    if (!watched) return { connected: true, shut: true, error: link.error };
    const line = ({ key, name, price, times, pace, on, last, next, late, perMonth, paid }) => ({ key, name, price: euros(price), times, pace, on, last, next, late, perMonth: euros(perMonth), paid: paid.map((p) => ({ day: p.day, price: euros(p.price) })) });
    const known = new Set([...watched.list, ...watched.ended, ...watched.not].flatMap((s) => [s.m, shopKey(s.name)]));
    const mails = (this.expenses?.list().list || []).filter((x) => !known.has(shopKey(x.name)));
    return {
      connected: true, error: link.error || null, partial: partial || null, lastRead: link.lastRead || null,
      list: watched.list.map(line), ended: watched.ended.map(line), not: watched.not.map(line),
      alerts: watched.alerts.map(({ id, kind, key, name, day: d, before, after, year, first, since }) => ({ id, kind, key, name, day: d, before: euros(before), after: euros(after), year: euros(year || 0), first: first || null, since: since || null })),
      month: { total: euros(watched.month.total), left: euros(watched.month.left), count: watched.month.count, late: euros(watched.month.late) }, mails,
    };
  }
  /** Ce qui doit être débité entre deux jours compris → { count, total } ; null : pas de banque, ou illisible */
  async coming(from, to) {
    const { watched, today } = await this._watch();
    if (!watched) return null;
    const l = comingIn(watched.list, from, to, today);
    return { count: l.length, total: euros(l.reduce((n, x) => n + x.price, 0)) };
  }

  /** say : 'not' (« Ce n'est pas un abonnement »), 'ended' (« Je l'ai résilié »), null (revenir en arrière, « Il continue ») */
  async say(key, say) {
    if (![null, 'not', 'ended'].includes(say)) throw fail('Réponse inconnue.', 400);
    const state = await this._load();
    if (say === null) state.answers = state.answers.filter((a) => !a.ps.includes(key));
    else {
      const { watched, today } = await this._watch();
      const all = watched ? [...watched.list, ...watched.ended, ...watched.not] : [];
      const sub = all.find((s) => s.key === key);
      if (!sub) throw fail('Cet abonnement n\'est plus dans la liste. Relis l\'écran.', 404);
      const ps = [...new Set([key, ...sub.cs.map((c) => hash(`${sub.m}|${c}`))])];
      state.answers = [...state.answers.filter((a) => !a.ps.some((p) => ps.includes(p))), { m: hash(sub.m), ps, say, at: today }].slice(-MAX_ANSWERS);
    }
    await this._save();
    return { ok: true };
  }
  /** « J'ai vu » : ces alertes ne reviennent jamais */
  async see(ids) {
    const state = await this._load();
    const now = this.now();
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, 100)) if (/^[0-9a-f]{24}$/.test(id)) state.seen[id] = now;
    state.seen = Object.fromEntries(Object.entries(state.seen).filter(([, at]) => now - at < SEEN_MS));
    await this._save();
    return { ok: true };
  }
}

module.exports = { Subscriptions };
