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
// - Une dépense partagée compte pour la part de l'utilisateur ; revenus, remboursements reçus et virements internes ne
//   sont pas des dépenses (les règles de l'appli, vue Perso).
'use strict';
const crypto = require('crypto');
const { readAmount, fold } = require('../public/spend-parse.js');

const UNDO_MS = 10e3;
const KEEP_MS = 15 * 60e3; // l'appli injoignable : ce qui vient d'être lu reste à l'écran, avec son heure
const MAX_FOUND = 200;
const MAX = { desc: 60, note: 280, sharedWith: 60, amount: 1e6 }; // api/expenses.js de l'appli
const INCOME = ['Revenus', 'Remboursements reçus'];
const INSIDE = 'Virements internes';
const MARKS = /réf\. cortex m?[0-9a-f]{8}|sans débit bancaire|en cours à la banque/gi;
const PHOTO = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/i;

const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const cents = (v) => Math.round(Number(v || 0) * 100);
const kindOf = (category) => (INCOME.includes(category) ? 'income' : category === INSIDE ? 'inside' : 'spend');
const mineOf = (e) => (e.myShare == null ? e.amount : e.myShare);
const isMonth = (v) => /^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])$/.test(v);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const localMonth = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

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
  const rev = crypto.createHash('sha256').update(JSON.stringify(Object.values(x))).digest('hex').slice(0, 16);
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
    let [spent, income, count] = [0, 0, 0];
    for (const e of this._rows(r)) {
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
    return {
      month, spent: spent / 100, planned: list.reduce((n, c) => n + cents(c.budget), 0) / 100, income: income / 100, count,
      categories: list.map((c) => ({ ...c, spent: c.spent / 100 })), at: r.at, ...(r.error ? { error: r.error } : {}),
    };
  }
  /** La colonne du mois : { month, spent, planned, categories: [{ name, spent, budget, tint }], at } ; null : Mes Dépenses pas branché, rien à montrer. */
  async month(month) {
    const mo = month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    if (!this.client.status().connected) return null;
    return this._month(await this._read(), mo);
  }

  /** Tout ce que l'onglet montre. q : un nom ou un montant, cherché dans tous les mois ; category : une seule catégorie. */
  async list({ month, q = '', category = '', fresh = false } = {}) {
    const mo = month || localMonth(this.now());
    if (!isMonth(mo)) throw fail('Mois invalide.', 400);
    const { who, ...account } = this._account();
    if (!who) return { account };
    let r;
    try { r = await this._read(fresh); } catch (e) { return { account: this.client.status(), error: e.message, code: e.code || null }; }
    const words = fold(String(q).slice(0, 100)).split(/\s+/).filter(Boolean);
    const typed = words.length ? readAmount(q) : null;
    const whole = typed != null && !/[.,]/.test(q);
    const paid = (v) => v != null && (whole ? Math.floor(v) === typed : cents(v) === cents(typed));
    const names = new Map(r.events.map((e) => [e.id, e.name]));
    const found = this._rows(r).filter((e) => {
      if (category && e.category !== category) return false;
      if (!words.length) return e.date.slice(0, 7) === mo;
      if (typed != null && (paid(e.amount) || paid(e.myShare))) return true;
      const text = fold([e.desc, e.note, e.category, e.sharedWith, names.get(e.eventId)].filter(Boolean).join(' '));
      return words.every((w) => text.includes(w));
    }).sort((a, b) => b.date.localeCompare(a.date));
    return {
      account: this.client.status(), readonly: this.readonly === who, month: mo, q, category, at: r.at, ...(r.error ? { error: r.error } : {}),
      ...(this.trouble ? { trouble: this.trouble } : {}),
      summary: this._month(r, mo), rows: found.slice(0, MAX_FOUND), more: Math.max(0, found.length - MAX_FOUND),
      categories: r.categories.map((c, i) => ({ name: c.name, icon: c.icon || '', budget: c.budget ?? null, tint: i % 10, kind: kindOf(c.name) })),
      events: r.events.map((e) => ({ id: e.id, name: e.name, icon: e.icon || '' })),
    };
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
  close() { for (const x of this.leaving.values()) clearTimeout(x.timer); this.leaving.clear(); }
}

module.exports = { Money, splitNote, joinNote, shown, merged, kindOf, UNDO_MS };
