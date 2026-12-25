// L'onglet « Dépenses » de l'écran Argent : toutes les dépenses de Mes Dépenses, lues, modifiées et supprimées depuis
// Cortex, au clic de l'utilisateur (lib/routes/money.js, public/money-view.js). Mes Dépenses reste la seule source : rien
// n'en est écrit sur le disque ici, seulement une courte mémoire vive, partagée avec les cartes (`_remote` et `_alone` de
// lib/spending.js : une écriture à la fois).
// - Ajouter passe par « Ajouter une dépense » (`add` de lib/spending.js), qui ne l'ajoute jamais deux fois.
// - Modifier : un PUT de l'appli remplace toute la dépense. L'écran n'envoie que ce qu'il change (`set`) et ce qu'il avait
//   lu (`base`, une empreinte) ; la dépense est relue juste avant, et tout le reste repart tel quel. Changée ailleurs
//   entre-temps : rien n'est écrit, l'écran montre les deux versions. L'appli garde d'elle-même le lien de banque et la photo.
// - La note porte des mots que l'appli et Cortex relisent (`MARKS` : « réf. cortex … », « sans débit bancaire », « en cours à
//   la banque ») : sans eux, la dépense reviendrait en double. L'écran ne les voit pas dans le texte et ne peut pas les
//   retirer ; une note pas touchée repart au caractère près.
// - Une réponse perdue : la dépense est relue. Refaire le même geste n'a pas d'autre effet (même contenu : rien à écrire).
// - Supprimer attend UNDO_MS avant de partir, pour qu'« Annuler » rende la même dépense, photo et lien de banque compris :
//   une dépense recréée les aurait perdus. Cortex fermé entre-temps : elle est encore là. Changée entre-temps : pas touchée.
// - Catégories, budgets et événements : relus avant d'écrire, comme une dépense. Renommer une catégorie change ses dépenses
//   (l'appli le fait) ; celles que l'appli reconnaît à leur nom (`FIXED`) ne se renomment pas. Rien ne se supprime ici.
// - « Préparer le mois » : le kakeibo de l'appli (`/api/kakeibo`), qui fait les calculs ; toute la liste des charges fixes part,
//   donc le réglage est relu juste avant et refusé s'il a changé depuis.
// - Une dépense partagée compte pour la part de l'utilisateur ; revenus, remboursements reçus et virements internes ne
//   sont pas des dépenses (les règles de l'appli, vue Perso).
'use strict';
const crypto = require('crypto');
const { readAmount, fold, ymd } = require('../public/spend-parse.js');
const { clean: cleanPhoto } = require('./capture-photo');
const { sideOf, typedRef, noteWithRef } = require('./spending');

const UNDO_MS = 10e3;
const KEEP_MS = 15 * 60e3; // l'appli injoignable : ce qui vient d'être lu reste à l'écran, avec son heure
const MAX_FOUND = 200;
const MAX = { desc: 60, note: 280, sharedWith: 60, amount: 1e6 }; // api/expenses.js de l'appli
const INCOME = ['Revenus', 'Remboursements reçus'];
const INSIDE = 'Virements internes';
const FIXED = [...INCOME, INSIDE, 'Autre']; // api/categories.js et app.js de l'appli les cherchent par leur nom
const MONTHS = 6; // l'évolution
const MARKS = /réf\. cortex m?[0-9a-f]{8}|sans débit bancaire|en cours à la banque/gi;
const PHOTO = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/i;

const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const cents = (v) => Math.round(Number(v || 0) * 100);
const kindOf = (category) => (INCOME.includes(category) ? 'income' : category === INSIDE ? 'inside' : 'spend');
const mineOf = (e) => (e.myShare == null ? e.amount : e.myShare);
const totalOf = (rows) => rows.reduce((n, e) => n + (e.kind === 'spend' ? cents(mineOf(e)) : 0), 0) / 100; // la part de l'utilisateur
const isMonth = (v) => /^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])$/.test(v);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const localMonth = (t) => ymd(new Date(t)).slice(0, 7);
const shift = (mo, n) => { const [y, m] = mo.split('-').map(Number); return ymd(new Date(y, m - 1 + n, 1, 12)).slice(0, 7); };
const oneLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const print = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const categoryRev = (c) => print([c.name, c.icon || '', c.budget ?? null]);
// le réglage d'un mois, sans ce que l'appli calcule ; ids : ses charges reconnues à leur id
const planPrint = (p, ids = true) => print([p.income, p.savings, p.charges.map((c) => [ids ? c.id : 0, c.name, c.amount, c.day, c.category || null])]);
function planOf(k) {
  const { plan, remaining, totals, savings } = k || {};
  if (!plan || !Array.isArray(plan.charges) || !remaining || !totals || !savings) throw fail('Réponse de Mes Dépenses illisible.', 502);
  const p = {
    month: k.month, phase: k.phase, today: /^\d{4}-\d\d-\d\d$/.test(k.today) ? k.today : null, source: plan.source, from: plan.from || null, income: plan.income ?? null, savings: plan.savings || 0, pending: k.charges?.pending || 0,
    charges: plan.charges.map((c) => ({ id: c.id, name: c.name, amount: c.amount, day: c.day, category: c.category || null, paid: Boolean(c.paid), actual: c.actual ?? null })),
    remaining: { month: remaining.month || null, week: remaining.week || null, day: remaining.day || null }, goal: savings.goal || 0, saved: savings.actual, received: totals.received,
  };
  return { ...p, rev: planPrint(p) };
}
// une case de tableur : un texte qui commence comme une formule n'en est pas une
const cell = (v) => { const t = typeof v === 'number' ? v.toFixed(2).replace('.', ',') : String(v ?? '').replace(/\s+/g, ' ').replace(/^(?=[=+\-@])/, "'"); return /[";]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

/** Une note de l'appli : le texte de l'utilisateur d'un côté, les mots à garder de l'autre. */
function splitNote(note) {
  const marks = String(note || '').match(MARKS) || [];
  const text = marks.length ? String(note).split(new RegExp(MARKS.source, 'gi')).map((t) => t.replace(/^[\s·-]+|[\s·-]+$/g, '')).filter(Boolean).join(' · ') : String(note || '').trim();
  return { text, marks };
}
/** Le nouveau texte, et les mots gardés après lui. « en cours à la banque » d'abord : l'appli le retire quand la banque débite. */
function joinNote(text, marks) {
  const last = [...marks].sort((a, b) => /réf/i.test(a) - /réf/i.test(b));
  const note = [text, ...last].filter(Boolean).join(' · ');
  if (note.length > MAX.note) throw fail(`Note trop longue : ${MAX.note - (note.length - text.length)} caractères au plus.`, 400);
  return note;
}

/** Une dépense telle que l'écran la voit. rev : l'empreinte de ce qui se modifie. */
function shown(e) {
  const { text, marks } = splitNote(e.note);
  const said = marks.map((m) => m.toLowerCase());
  const x = {
    id: String(e.id), desc: String(e.desc || ''), amount: Number(e.amount), category: String(e.category || ''), date: String(e.date).slice(0, 10),
    note: text, myShare: e.myShare == null ? null : Number(e.myShare), sharedWith: String(e.sharedWith || ''), eventId: e.eventId ? String(e.eventId) : null,
  };
  const rev = print(Object.values(x));
  return {
    ...x, rev, kind: kindOf(x.category), noteRoom: MAX.note - marks.reduce((n, m) => n + m.length + 3, 0),
    hasPhoto: Boolean(e.hasPhoto), bankDate: e.bankDate || null, noDebit: said.includes('sans débit bancaire'), pending: said.includes('en cours à la banque'),
  };
}

/** Ce qui part dans l'appli : la dépense relue à l'instant (`cur`), et par-dessus ce que l'écran change (`set`). */
function merged(cur, set, { categories, events }) {
  const e = { desc: cur.desc || '', note: cur.note || '', amount: Number(cur.amount), category: cur.category, date: String(cur.date).slice(0, 10), myShare: cur.myShare ?? null, sharedWith: cur.sharedWith || '', eventId: cur.eventId || null };
  const has = (k) => Object.hasOwn(set, k);
  const line = (v) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (has('desc')) {
    e.desc = line(set.desc).slice(0, MAX.desc);
    if (!e.desc) throw fail('Donne un nom à la dépense.', 400);
  }
  if (has('amount')) {
    e.amount = readAmount(set.amount);
    if (!(e.amount > 0) || e.amount > MAX.amount) throw fail('Montant invalide : tape par exemple 12,50.', 400);
  }
  if (has('date')) {
    e.date = String(set.date);
    if (!isDay(e.date)) throw fail('Date invalide.', 400);
  }
  if (has('category') && set.category !== e.category) {
    const [from, to] = [kindOf(e.category), kindOf(String(set.category))];
    if (!categories.some((c) => c.name === set.category)) throw fail('Cette catégorie n\'existe pas dans Mes Dépenses.', 400);
    if (cur.bankDate && from !== to && from !== 'inside' && to !== 'inside') throw fail(from === 'spend' ? 'Ta banque dit que c\'est une dépense : elle ne va pas dans une catégorie de revenu.' : 'Ta banque dit que c\'est une rentrée d\'argent : choisis une catégorie de revenu.', 400);
    e.category = String(set.category);
    if (to !== 'spend') { e.myShare = null; e.sharedWith = ''; }
  }
  const typed = has('note') ? String(set.note ?? '').replace(/\r\n?/g, '\n').trim() : null;
  if (typed !== null && typed !== splitNote(cur.note).text) {
    const { text, marks } = splitNote(typed);
    const kept = splitNote(cur.note).marks;
    e.note = joinNote(text, [...kept, ...marks.filter((m) => !kept.some((k) => k.toLowerCase() === m.toLowerCase()))]);
  } else if (e.note.length > MAX.note) throw fail('La note de cette dépense est trop longue pour être gardée entière : raccourcis-la d\'abord.', 400);
  if (has('myShare')) {
    e.myShare = set.myShare === null ? null : readAmount(set.myShare);
    if (set.myShare !== null && e.myShare === null) throw fail('Tape ta part (0 si tu ne paies rien).', 400);
    if (e.myShare === null) e.sharedWith = '';
    else if (kindOf(e.category) !== 'spend') throw fail('Seule une dépense se partage.', 400);
  }
  if (has('sharedWith') && e.myShare !== null) e.sharedWith = line(set.sharedWith).slice(0, MAX.sharedWith);
  if (e.myShare !== null && e.myShare > e.amount) throw fail('Ta part dépasse le montant : change aussi ta part.', 400);
  if (has('eventId') && (set.eventId || null) !== e.eventId) {
    if (set.eventId && !events.some((x) => x.id === set.eventId)) throw fail('Cet événement n\'existe plus dans Mes Dépenses.', 400);
    e.eventId = set.eventId || null;
  }
  return e;
}
const same = (a, b) => ['desc', 'note', 'category', 'date', 'sharedWith', 'eventId'].every((k) => (a[k] || '') === (b[k] || '')) && cents(a.amount) === cents(b.amount) && (a.myShare ?? null) === (b.myShare ?? null);
// refusée pour de bon : rien n'a été écrit
const refused = (e) => ['auth', 'readonly'].includes(e.code) || [400, 404, 409, 423].includes(e.status);

class Money {
  // spending : lib/spending.js (la mémoire et le tour d'écriture) ; onChange() : une suppression est partie, ou a échoué
  constructor({ client, spending, onChange = () => {}, now = Date.now, undoMs = UNDO_MS } = {}) {
    Object.assign(this, { client, spending, onChange, now, undoMs });
    this.last = null; // la dernière lecture réussie
    this.leaving = new Map(); // id → { rev, desc, timer, going } : supprimées, pas encore parties
    this.trouble = null; // une suppression qui n'a pas pu se faire
    this.readonly = null; // la clé qui a refusé d'écrire
  }
  _account() {
    const st = this.client.status();
    if (!st.connected) { this.last = null; this.readonly = null; return st; }
    const who = `${st.url} ${st.prefix} ${st.addedAt}`;
    if (this.last && this.last.who !== who) this.last = null;
    return { ...st, who };
  }
  async _read(fresh = false) {
    const { connected, who } = this._account();
    if (!connected) throw fail('Mes Dépenses n\'est pas branché : ajoute ta clé dans Réglages, « Mes Dépenses ».', 409);
    try {
      const r = await this.spending._remote(fresh);
      this.last = { who, at: r.at, expenses: r.expenses, categories: r.categories, events: r.events };
      return this.last;
    } catch (e) {
      if (fresh === 'expenses' || e.code === 'auth' || !this.last || this.now() - this.last.at > KEEP_MS) throw e;
      return { ...this.last, error: e.message };
    }
  }
  _rows(r) { return r.expenses.filter((e) => !this.leaving.has(String(e.id))).map(shown); }

  _month(r, month) {
    const by = new Map(r.categories.map((c, i) => [c.name, { name: c.name, icon: c.icon || '', tint: i % 10, budget: c.budget ?? null, spent: 0, count: 0 }]));
    const rows = this._rows(r);
    let [spent, income, count] = [0, 0, 0];
    for (const e of rows) {
      if (e.date.slice(0, 7) !== month) continue;
      count++;
      if (e.kind === 'income') { if (e.category === INCOME[0]) income += cents(e.amount); continue; }
      if (e.kind !== 'spend') continue;
      if (!by.has(e.category)) by.set(e.category, { name: e.category, icon: '', tint: by.size % 10, budget: null, spent: 0, count: 0 });
      const c = by.get(e.category);
      c.spent += cents(mineOf(e));
      c.count++;
      spent += cents(mineOf(e));
    }
    const list = [...by.values()].filter((c) => kindOf(c.name) === 'spend' && (c.count || c.budget)).sort((a, b) => b.spent - a.spent);
    // un budget ne se compare qu'à ce qui est dépensé dans les catégories qui en ont un, jamais au total du mois
    const set = list.filter((c) => c.budget > 0);
    const budget = set.length ? { planned: set.reduce((n, c) => n + cents(c.budget), 0) / 100, spent: set.reduce((n, c) => n + c.spent, 0) / 100, names: set.map((c) => c.name) } : null;
    // le mois d'avant : en entier, ou à la même date quand ce mois-ci n'est pas fini ; et les derniers mois
    const today = ymd(new Date(this.now()));
    const until = month === today.slice(0, 7) ? today.slice(8) : '31';
    const total = (mo, day = '31') => rows.reduce((n, e) => (e.kind === 'spend' && e.date.slice(0, 7) === mo && e.date.slice(8) <= day ? n + cents(mineOf(e)) : n), 0) / 100;
    const last = shift(month, -1);
    const before = rows.some((e) => e.kind === 'spend' && e.date.slice(0, 7) === last) ? { month: last, spent: total(last, until), here: total(month, until), ...(until === '31' ? {} : { until: Number(until) }) } : null;
    // six mois : les derniers, sinon ceux autour du mois montré (le mois d'après y reste : on peut revenir)
    const now = today.slice(0, 7);
    const end = month > now ? month : month > shift(now, -MONTHS) ? now : shift(month, 2);
    return {
      before, history: Array.from({ length: MONTHS }, (_, i) => shift(end, i - MONTHS + 1)).map((mo) => ({ month: mo, spent: total(mo) })),
      month, spent: spent / 100, budget, income: income / 100, count,
      categories: list.map((c) => ({ ...c, spent: c.spent / 100 })), at: r.at, ...(r.error ? { error: r.error } : {}),
    };
  }
  /** La colonne du mois : { month, spent, budget: { planned, spent, names } des seules catégories qui en ont un (ou null), categories: [{ name, spent, budget, tint }], at } ; null : Mes Dépenses pas branché, rien à montrer. */
  async month(month) {
    const mo = month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    if (!this.client.status().connected) return null;
    return this._month(await this._read(), mo);
  }

  /** Dépensé entre deux jours compris (ta part, en euros) ; null : Mes Dépenses pas branché. */
  async between(from, to) {
    if (!this.client.status().connected) return null;
    return this._rows(await this._read()).reduce((n, e) => (e.kind === 'spend' && e.date >= from && e.date <= to ? n + cents(mineOf(e)) : n), 0) / 100;
  }

  // les dépenses demandées. q : un nom ou un montant ; event : un événement (les deux dans tous les mois) ; category ; only :
  // 'shared', 'photo', 'bank', 'income' ; sort : 'date' (d'office), 'amount' (ta part), 'name' ; from, to : des jours, à la place du mois
  _find(r, { month, from = '', to = '', q = '', category = '', event = '', only = '', sort = 'date' }) {
    const words = fold(String(q).slice(0, 100)).split(/\s+/).filter(Boolean);
    const typed = words.length ? readAmount(q) : null;
    const whole = typed != null && !/[.,]/.test(q);
    const paid = (v) => v != null && (whole ? Math.floor(v) === typed : cents(v) === cents(typed));
    const names = new Map(r.events.map((e) => [e.id, e.name]));
    const keep = { shared: (e) => e.myShare != null, photo: (e) => e.hasPhoto, bank: (e) => e.bankDate, income: (e) => e.kind === 'income' }[only] || (() => true);
    const by = { amount: (a, b) => mineOf(b) - mineOf(a), name: (a, b) => a.desc.localeCompare(b.desc, 'fr', { sensitivity: 'base' }) }[sort] || (() => 0);
    return this._rows(r).filter((e) => {
      if ((category && e.category !== category) || (event && e.eventId !== event) || !keep(e)) return false;
      if (from && (e.date < from || e.date > to)) return false;
      if (!words.length) return from || event || e.date.slice(0, 7) === month;
      if (typed != null && (paid(e.amount) || paid(e.myShare))) return true;
      const text = fold([e.desc, e.note, e.category, e.sharedWith, names.get(e.eventId)].filter(Boolean).join(' '));
      return words.every((w) => text.includes(w));
    }).sort((a, b) => by(a, b) || b.date.localeCompare(a.date));
  }

  /** Les dépenses trouvées, toutes, pour les totaux que l'assistant demande (lib/money-answer.js) : { rows, total, categories, at, error? } */
  async find(query = {}) {
    const r = await this._read();
    const rows = this._find(r, query);
    return { rows, total: totalOf(rows), categories: r.categories.map((c) => c.name), at: r.at, ...(r.error ? { error: r.error } : {}) };
  }
  /** Tout ce que l'onglet montre : le mois, et ce que `_find` trouve. */
  async list({ month, q = '', category = '', event = '', only = '', sort = 'date', fresh = false } = {}) {
    const mo = month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    const { who, ...account } = this._account();
    if (!who) return { account };
    let r;
    try { r = await this._read(fresh); } catch (e) { return { account: this.client.status(), error: e.message, code: e.code || null }; }
    const found = this._find(r, { month: mo, q, category, event, only, sort });
    const used = new Map();
    for (const e of this._rows(r)) used.set(e.category, (used.get(e.category) || 0) + 1);
    return {
      account: this.client.status(), readonly: this.readonly === who, month: mo, q, category, at: r.at, ...(r.error ? { error: r.error } : {}),
      ...(this.trouble ? { trouble: this.trouble } : {}),
      summary: this._month(r, mo), rows: found.slice(0, MAX_FOUND), total: totalOf(found), more: Math.max(0, found.length - MAX_FOUND),
      categories: r.categories.map((c, i) => ({ id: c.id, rev: categoryRev(c), name: c.name, icon: c.icon || '', budget: c.budget ?? null, tint: i % 10, kind: kindOf(c.name), fixed: FIXED.includes(c.name), used: used.get(c.name) || 0 })),
      events: r.events.map((e) => ({ id: e.id, name: e.name, icon: e.icon || '' })),
    };
  }

  /** Ce que l'écran montre, en entier, pour un tableur : { name, csv }. */
  async csv(query = {}) {
    const mo = query.month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    const r = await this._read();
    const names = new Map(r.events.map((e) => [e.id, e.name]));
    const sign = (e, v) => (v == null ? '' : e.kind === 'spend' ? -v : v);
    const lines = this._find(r, { ...query, month: mo }).map((e) => [e.date.split('-').reverse().join('/'), e.desc, e.category, sign(e, e.amount), sign(e, mineOf(e)), e.sharedWith, names.get(e.eventId) || '', e.note]);
    const csv = [['Date', 'Nom', 'Catégorie', 'Montant', 'Ma part', 'Avec qui', 'Événement', 'Note'], ...lines].map((l) => l.map(cell).join(';')).join('\r\n') + '\r\n';
    return { name: `Dépenses ${query.q || query.event ? 'choisies' : mo}.csv`, count: lines.length, csv: '\ufeff' + csv };
  }

  // la dépense à cet instant ; `base` : ce que l'écran avait lu
  async _current(id) {
    const r = await this._read('expenses');
    return { r, cur: r.expenses.find((e) => String(e.id) === String(id)) };
  }
  async _write(method, path, body) {
    const { who } = this._account();
    try { return await this.client.call(method, path, body); } catch (e) {
      if (e.code === 'readonly') this.readonly = who;
      throw e;
    } finally { this.spending.cache = null; }
  }
  async edit(id, { base, set } = {}) {
    if (!id || !set || typeof set !== 'object' || Array.isArray(set)) throw fail('Modification illisible : recharge la page.', 400);
    return this.spending._alone(async () => {
      if (this.leaving.has(String(id))) throw fail('Cette dépense vient d\'être supprimée.', 409);
      const { r, cur } = await this._current(id);
      if (!cur) throw fail('Cette dépense n\'est plus dans Mes Dépenses.', 404);
      const next = merged(cur, set, r);
      if (same(next, cur)) return { ok: true, expense: shown(cur) }; // déjà fait : un essai d'avant dont la réponse s'est perdue
      if (shown(cur).rev !== base) throw fail('Cette dépense a changé dans Mes Dépenses pendant ce temps.', 409, { current: shown(cur) });
      try { await this._write('PUT', '/api/expenses', { id: cur.id, ...next }); } catch (e) {
        if (e.http === 404) throw fail('Cette dépense n\'est plus dans Mes Dépenses.', 404);
        if (refused(e)) throw e;
        const now = await this._current(id).then((x) => x.cur, () => null);
        if (!now || !same(next, now)) throw fail('Mes Dépenses n\'a pas confirmé le changement. Ce que tu as tapé est encore là : réessaie.', 502, { unsure: true });
      }
      this.readonly = null;
      const saved = { ...cur, ...next };
      if (this.last) this.last = { ...this.last, expenses: this.last.expenses.map((e) => (e.id === cur.id ? saved : e)) };
      return { ok: true, expense: shown(saved) };
    });
  }

  /** Supprimer : dit oui tout de suite, part dans `undo` millisecondes si personne n'annule. */
  async remove(id, { base } = {}) {
    return this.spending._alone(async () => {
      if (this.leaving.has(String(id))) return { ok: true, undo: this.undoMs };
      const { cur } = await this._current(id);
      if (!cur) return { ok: true, undo: 0 }; // déjà partie
      const e = shown(cur);
      if (e.rev !== base) throw fail('Cette dépense a changé dans Mes Dépenses pendant ce temps : regarde-la avant de la supprimer.', 409, { current: e });
      if (this.readonly && this.readonly === this._account().who) throw fail('Cette clé est en lecture seule : crée dans Mes Dépenses une clé avec le droit « écriture ».', 409, { code: 'readonly' });
      this.trouble = null;
      const timer = setTimeout(() => { this._flush(e.id); }, this.undoMs);
      timer.unref?.();
      this.leaving.set(e.id, { rev: e.rev, desc: e.desc || e.category, timer, going: false });
      return { ok: true, undo: this.undoMs };
    });
  }
  undo(id) {
    const x = this.leaving.get(String(id));
    if (!x || x.going) throw fail('Trop tard : la dépense est supprimée.', 409);
    clearTimeout(x.timer);
    this.leaving.delete(String(id));
    return { ok: true };
  }
  /** Une dépense supprimée, remise : une nouvelle, qui dit tout ce qu'elle disait (`was`, gardée par lib/spend-bin.js), sans sa photo ni
   *  son lien de banque. Jamais si elle y est encore, ou si une pareille y est. there : elle y était */
  restore(was) {
    return this.spending._alone(async () => {
      const r = await this._read('expenses');
      const ref = sideOf(was).ref || typedRef(crypto.createHash('sha256').update('remise:' + was.id).digest('hex').slice(0, 32));
      const there = r.expenses.find((e) => String(e.id) === String(was.id) || sideOf(e).ref === ref);
      if (there) return { ok: true, there: true, expense: shown(there) };
      const day = (e) => String(e.date).slice(0, 10);
      if (r.expenses.some((e) => cents(e.amount) === cents(was.amount) && day(e) === day(was) && (e.desc || '') === (was.desc || ''))) throw fail('une dépense pareille est déjà dans Mes Dépenses.', 409);
      if (!r.categories.some((c) => c.name === was.category)) throw fail(`la catégorie « ${was.category} » n'est plus dans Mes Dépenses.`, 409);
      this.spending._hold(ref);
      const body = { desc: was.desc || '', note: sideOf(was).ref ? was.note : noteWithRef(was.note, ref), amount: was.amount, category: was.category, date: day(was), myShare: was.myShare ?? null, sharedWith: was.sharedWith || '', eventId: was.eventId || null };
      const made = await this.spending._deliver(ref, body);
      if (/^m/.test(ref)) this.spending._added(ref, made); else { delete this.spending.state.manual[ref]; this.spending._save(); } // celle d'un mail : sa carte garde sa propre marque
      this.spending.cache = null;
      return { ok: true, expense: shown({ ...body, ...made }) };
    });
  }
  async _flush(id) {
    const x = this.leaving.get(id);
    if (!x) return;
    x.going = true;
    try {
      await this.spending._alone(async () => {
        const { cur } = await this._current(id);
        if (!cur) return;
        if (shown(cur).rev !== x.rev) throw fail('elle a changé entre-temps', 409);
        try { await this._write('DELETE', '/api/expenses?id=' + encodeURIComponent(id)); } catch (e) {
          if (refused(e) || (await this._current(id)).cur) throw e;
        }
        if (this.last) this.last = { ...this.last, expenses: this.last.expenses.filter((e) => e.id !== cur.id) };
      });
    } catch (e) { this.trouble = `« ${x.desc} » n'a pas été supprimée : ${e.message}`; }
    this.leaving.delete(id);
    this.spending.cache = null;
    this.onChange();
  }
  seen() { this.trouble = null; return { ok: true }; }

  /** La photo du ticket, gardée par l'appli : une image et rien d'autre. */
  async photo(id) {
    const r = await this.client.call('GET', '/api/photo?id=' + encodeURIComponent(String(id || '').slice(0, 64)));
    if (typeof r?.data !== 'string' || !PHOTO.test(r.data)) throw fail('Cette photo ne se lit pas.', 415);
    return { data: r.data };
  }
  /** La photo du ticket : réencodée sans ses métadonnées, puis gardée par l'appli. bytes null : retirée. */
  async setPhoto(id, bytes) {
    const buf = bytes && (await cleanPhoto(bytes)).buf;
    return this.spending._alone(async () => {
      if (this.leaving.has(String(id)) || !(await this._current(id)).cur) throw fail('Cette dépense n\'est plus dans Mes Dépenses.', 404);
      try {
        if (buf) await this.spending._putPhoto(String(id), buf); else await this._write('DELETE', '/api/photo?id=' + encodeURIComponent(id));
      } finally { this.spending.cache = null; }
      return { ok: true };
    });
  }

  // une catégorie ou un événement créé ou changé : relu juste avant, et après une réponse perdue
  async _named(path, { id, find, body, done, gone, twice }) {
    const all = async () => { this.spending.choices = null; const l = await this.client.call('GET', path); if (!Array.isArray(l)) throw fail('Réponse de Mes Dépenses illisible.', 502); return l; };
    const list = await all();
    const cur = id ? list.find((x) => String(x.id) === String(id)) : null;
    if (id && !cur) throw fail(gone, 404);
    const next = body(cur);
    const other = list.find((x) => fold(x.name) === fold(next.name) && x !== cur);
    if (other && !id && done(other, next)) return other; // déjà créée : un essai d'avant dont la réponse s'est perdue
    if (other) throw fail(twice, 409);
    if (cur && done(cur, next)) return cur;
    if (find) find(cur);
    try { return await this._write(id ? 'PUT' : 'POST', path, id ? { id: cur.id, ...next } : next); } catch (e) {
      if (refused(e) || e.http === 404) throw e;
      const now = await all().then((l) => l.find((x) => (id ? x.id === cur.id : fold(x.name) === fold(next.name))), () => null);
      if (!now || !done(now, next)) throw fail('Mes Dépenses n\'a pas confirmé. Ce que tu as tapé est encore là : réessaie.', 502, { unsure: true });
      return now;
    } finally { this.spending.choices = null; this.spending.cache = null; }
  }
  /** Une catégorie créée (sans id) ou changée. base : l'empreinte lue par l'écran ; budget '' : pas de budget. */
  async category({ id = null, base, name, icon, budget } = {}) {
    const nm = oneLine(name, 30);
    if (!nm) throw fail('Donne un nom à la catégorie.', 400);
    const max = budget === '' || budget == null ? null : readAmount(budget);
    if (budget !== '' && budget != null && (!(max > 0) || max > MAX.amount)) throw fail('Budget invalide : tape par exemple 150, ou rien.', 400);
    return this.spending._alone(async () => {
      const c = await this._named('/api/categories', {
        id, gone: 'Cette catégorie n\'est plus dans Mes Dépenses.', twice: 'Cette catégorie existe déjà.',
        body: (cur) => ({ name: nm, icon: oneLine(icon, 8) || cur?.icon || '🏷️', ...(cur ? { color: cur.color } : {}), budget: max }),
        done: (c1, next) => c1.name === next.name && (c1.icon || '') === next.icon && (c1.budget ?? null) === next.budget,
        find: (cur) => {
          if (!cur) return;
          if (categoryRev(cur) !== base) throw fail('Cette catégorie a changé dans Mes Dépenses pendant ce temps : regarde-la, puis recommence.', 409);
          if (cur.name !== nm && FIXED.includes(cur.name)) throw fail(`« ${cur.name} » garde son nom : Mes Dépenses en a besoin.`, 400);
          if (kindOf(cur.name) !== 'spend' && max != null) throw fail('Seule une dépense a un budget.', 400);
        },
      });
      return { ok: true, name: c.name };
    });
  }
  /** Un événement créé (sans id) ou renommé. */
  async event({ id = null, name, icon } = {}) {
    const nm = oneLine(name, 40);
    if (!nm) throw fail('Donne un nom à l\'événement.', 400);
    return this.spending._alone(async () => {
      const e = await this._named('/api/events', {
        id, gone: 'Cet événement n\'est plus dans Mes Dépenses.', twice: 'Cet événement existe déjà.',
        body: (cur) => ({ name: nm, icon: oneLine(icon, 8) || cur?.icon || '🎉' }),
        done: (e1, next) => e1.name === next.name && (e1.icon || '') === next.icon,
      });
      return { ok: true, id: String(e.id), name: e.name };
    });
  }
  /** Le mois préparé et ce qu'il reste (kakeibo, ta part) ; { old: true, phase } : une version de l'appli qui ne l'a pas encore. */
  async plan(month) {
    const mo = month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    const now = localMonth(this.now());
    const old = { month: mo, old: true, phase: mo < now ? 'passe' : mo > now ? 'futur' : 'en_cours' };
    if (!this._account().connected) return old;
    try { return planOf(await this.client.call('GET', `/api/kakeibo?month=${mo}&mode=perso`)); } catch (e) {
      if (e.http === 404) return old;
      throw e;
    }
  }
  /** Le réglage du mois : { month, base, income, savings, charges }, tels que tapés ; un revenu vide : pas renseigné. */
  async setPlan({ month, base, income, savings, charges } = {}) {
    if (!isMonth(month)) throw fail('Mois invalide.', 400);
    // at : la case à corriger, { field, i } (i : la charge), pour que l'écran y mène
    const money = (v, what, empty, at) => {
      if (String(v ?? '').trim() === '') return empty;
      const n = /^0+([.,]0*)?$/.test(String(v).trim()) ? 0 : readAmount(v);
      if (n == null || n < 0 || n > MAX.amount) throw fail(`${what} : tape un montant, par exemple 150.`, 400, { at });
      return n;
    };
    if (!Array.isArray(charges) || charges.length > 50) throw fail('50 charges fixes au maximum.', 400);
    const plan = {
      income: money(income, 'Revenus attendus', null, { field: 'income' }), savings: money(savings, 'Épargne prévue', 0, { field: 'savings' }),
      charges: charges.map((c, i) => {
        const name = oneLine(c?.name, 40);
        if (!name) throw fail('Donne un nom à chaque charge fixe, ou retire-la.', 400, { at: { field: 'name', i } });
        const amount = money(c.amount, `« ${name} »`, 0, { field: 'amount', i });
        if (!amount) throw fail(`« ${name} » : il manque le montant.`, 400, { at: { field: 'amount', i } });
        const day = Number(c.day);
        if (!Number.isInteger(day) || day < 1 || day > 31) throw fail(String(c.day ?? '').trim() ? `« ${name} » : le jour va de 1 à 31.` : `« ${name} » : il manque le jour du mois, de 1 à 31.`, 400, { at: { field: 'day', i } });
        return { ...(c.id ? { id: String(c.id) } : {}), name, amount, day, category: c.category || null };
      }),
    };
    return this.spending._alone(async () => {
      const cur = await this.plan(month);
      if (cur.old) throw fail('Ta version de Mes Dépenses ne sait pas encore préparer un mois.', 409);
      const same = (p) => p.source === 'mois' && planPrint(p, false) === planPrint(plan, false);
      if (same(cur)) return cur; // un essai d'avant dont la réponse s'est perdue
      if (cur.rev !== base) throw fail('Ce mois a été réglé ailleurs pendant ce temps. Enregistre encore une fois pour garder ce que tu vois ici, ou « Annuler » pour prendre l\'autre.', 409, { current: cur });
      try { return planOf(await this._write('PUT', '/api/kakeibo?mode=perso', { month, plan })); } catch (e) {
        if (refused(e)) throw e;
        const now = await this.plan(month).catch(() => null);
        if (!now || !same(now)) throw fail('Mes Dépenses n\'a pas confirmé. Ce que tu as tapé est encore là : réessaie.', 502, { unsure: true });
        return now;
      }
    });
  }
  close() { for (const x of this.leaving.values()) clearTimeout(x.timer); this.leaving.clear(); }
}

module.exports = { Money, splitNote, joinNote, shown, merged, kindOf, UNDO_MS };
