// « Ajouter au Tricount » : une dépense payée par l'utilisateur, écrite dans un de ses tricounts, à son clic seulement
// (lib/routes/tricount.js, public/tricount-add.js). `addEntry` et `removeEntry` de lib/tricount.js parlent à Tricount.
// - Jamais deux fois : l'uuid vient de l'id tiré par la page, il est écrit ici avant l'envoi. Le tricount est relu juste avant
//   d'écrire ; un essai resté sans réponse reprend son uuid, même après un rechargement de la page.
// - Une ligne qui ressemble (même montant ou même nom, à NEAR_DAYS jours) est montrée d'abord ; `anyway` : celles déjà vues.
// - « Annuler » retire la ligne écrite d'ici, pendant UNDO_MS, si personne ne l'a changée : aucune autre, jamais. Elle est
//   désignée par le numéro que Tricount a rendu en la créant ; sans lui (réponse perdue), c'est dans l'appli.
// - Elle ne revient pas en carte « Tricount » à ajouter dans Mes Dépenses : reliée d'avance (`tie` de lib/tricount-cards.js).
// - « À noter dans Tricount » (`dueOf`, pur) : ce qu'il note chaque mois dans un tricount, qu'un débit de sa banque montre et que
//   le tricount n'a pas. Une proposition, rien ne part ; « Ignorer » vaut pour ce mois.
// `tricount-writes.json` des données locales, chiffré en entier (lib/secrets.js) : ce que Cortex a écrit, les mois ignorés.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { dayOf } = require('./bank-cards');
const { wordsOf } = require('./spend-words');
const { isIncome, INSIDE } = require('./spend-sense');
const { readAmount } = require('../public/spend-parse.js');
const { split, fold, lastOf } = require('../public/tricount-add.js');

const UNDO_MS = 24 * 3600e3;
const LATE_MS = 2 * 60e3; // une demande sans réponse n'arrive plus après
const NEAR_DAYS = 10;
const MAX_AMOUNT = 1e6;
const MAX_NAMES = 150;
const MAX_LIKE = 20;
const RECENT_DAYS = 62;
const SAME_DAY = 5; // le même jour du mois, à cinq jours près
const CATEGORIES = ['TRAVEL', 'ENTERTAINMENT', 'GROCERIES', 'HEALTHCARE', 'INSURANCE', 'RENT_AND_UTILITIES', 'FOOD_AND_DRINK', 'SHOPPING', 'TRANSPORT', 'OTHER', 'UNCATEGORIZED'];

const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const cents = (v) => Math.round(Number(v) * 100);
const num = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const isDay = (v) => /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const plain = (e) => e.active && e.kind === 'expense' && e.coherent && !e.foreign && e.currency === 'EUR';
const sharesIn = (e) => Object.fromEntries(Object.entries(e.shares).filter(([, v]) => v > 0).map(([u, v]) => [u, cents(v)]));
const sameWord = (a, b) => { const x = wordsOf(b).filter((w) => w.length >= 4); return wordsOf(a).some((w) => w.length >= 4 && x.includes(w)); };
const monthGap = (a, b) => { const d = Math.abs(Number(a.slice(8)) - Number(b.slice(8))); return Math.min(d, 30 - Math.min(d, 30)); };

/** lists : [{ id, title, me, entries }] ; ops : les opérations de la banque ; busy : les paiements déjà écrits d'ici
 *  → [{ key, list, title, desc, amount, date, ref }], une par nom et par mois */
function dueOf({ lists, ops, today, skipped = {}, busy = new Set() }) {
  const mine = lists.filter((l) => l.me).flatMap((l) => l.entries.filter((e) => e.active && e.kind === 'expense').map((e) => ({ e, list: l, c: cents(e.amount), n: num(e.date), name: fold(e.desc) })));
  const debits = ops.filter((o) => o.amount < 0).map((o) => ({ ref: o.ref, label: o.label, c: -cents(o.amount), date: dayOf(o), n: num(dayOf(o)) }));
  // chaque ligne payée par lui explique un débit, un seul : le plus proche
  const pairs = debits.flatMap((d) => mine.filter((x) => x.e.payer === x.list.me && x.c === d.c && Math.abs(x.n - d.n) <= NEAR_DAYS).map((x) => ({ d, x, off: Math.abs(x.n - d.n) }))).sort((a, b) => a.off - b.off);
  const used = new Set();
  for (const { d, x } of pairs) if (!used.has(d) && !used.has(x)) { used.add(d); used.add(x); }
  const now = num(today);
  const free = debits.filter((d) => !used.has(d) && !busy.has(d.ref) && d.n <= now && now - d.n <= RECENT_DAYS);
  const groups = new Map();
  for (const x of mine) {
    if (!x.name || !plain(x.e) || x.e.payer !== x.list.me) continue;
    const k = `${x.list.id}|${x.name}|${x.c}`;
    groups.set(k, [...(groups.get(k) || []), x]);
  }
  const found = [];
  for (const [k, lines] of groups) {
    for (const d of free) {
      if (d.c !== lines[0].c) continue;
      const [last, prev] = lines.filter((x) => x.n < d.n).sort((a, b) => b.n - a.n);
      if (!prev || last.n - prev.n < 24 || last.n - prev.n > 38 || d.n - last.n < 20 || d.n - last.n > 70) continue;
      // déjà notée ce mois-là, avec un autre montant ou par quelqu'un d'autre
      if (mine.some((x) => x.list === last.list && x.name === last.name && Math.abs(x.n - d.n) < 20)) continue;
      const word = sameWord(last.e.desc, d.label);
      const off = monthGap(last.e.date, d.date);
      if (!word && off > SAME_DAY) continue;
      found.push({ k, month: d.date.slice(0, 7), d, last, score: (word ? 0 : 100) + off });
    }
  }
  const out = [];
  const taken = new Set();
  for (const f of found.sort((a, b) => a.score - b.score || a.d.n - b.d.n)) {
    const one = `${f.k}|${f.month}`;
    if (taken.has(one) || taken.has(f.d.ref)) continue;
    taken.add(one).add(f.d.ref);
    const key = crypto.createHash('sha256').update(one).digest('hex').slice(0, 24);
    if (!own(skipped, key)) out.push({ key, list: f.last.list.id, title: f.last.list.title, desc: f.last.e.desc, amount: f.d.c / 100, date: f.d.date, ref: f.d.ref });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

class TricountWrite {
  constructor({ dir, tricount, cards, bankBox, spending, now = Date.now }) {
    Object.assign(this, { dir, tricount, cards, bankBox, spending, now });
    this.file = path.join(dir, 'tricount-writes.json');
    this.state = null;
    this.saving = Promise.resolve();
  }
  async _load() {
    if (this.state) return this.state;
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail('Ce que Cortex a écrit dans Tricount ne se lit pas.', 500); }
    let s = null;
    if (raw != null) {
      const clear = await secrets.unprotect(raw); // verrouillé : l'erreur le dit, rien n'est écrit
      try { s = JSON.parse(clear); } catch { fs.renameSync(this.file, this.file + '.abime'); } // les lignes restent dans Tricount : la relecture les montre
    }
    if (!this.state) this.state = { v: 1, made: {}, skipped: {}, ...s };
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

  /** Les tricounts où il peut écrire : en euros, et il a dit qui il est */
  _lists() { return this.tricount.status().lists.filter((l) => l.me && l.currency === 'EUR'); }
  on() { return this._lists().length > 0; }

  // d'où vient la dépense : `bank:<réf>` ou `spend:<id>` → ce qu'elle dit
  async _source(from) {
    const [, kind, id] = /^(bank|spend):(.{1,300})$/s.exec(String(from || '')) || [];
    if (kind === 'bank') return { from, ...(await this.bankBox.paid(id)) };
    if (kind !== 'spend') throw fail('Pars d\'une dépense ou d\'une opération de ta banque.', 400);
    const e = (await this.spending._remote()).expenses.find((x) => String(x.id) === id);
    if (!e) throw fail('Cette dépense n\'est plus dans Mes Dépenses.', 404);
    if (isIncome(e.category) || INSIDE.test(e.category)) throw fail('Ce n\'est pas une dépense : elle ne va pas dans un tricount.', 400);
    return { from, name: String(e.desc || '').slice(0, 80), amount: Number(e.amount), date: String(e.date).slice(0, 10), remoteId: id };
  }
  /** Ce que la fenêtre montre. from : `bank:…`, `spend:…`, ou `due:…` (« À noter dans Tricount ») */
  async form(from = '') {
    const state = await this._load();
    const due = from.startsWith('due:') ? (await this.due()).find((x) => 'due:' + x.key === from) : null;
    if (from.startsWith('due:') && !due) throw fail('Elle est déjà notée, ou n\'est plus dans la liste de ta banque.', 404, { done: true });
    const src = await this._source(due ? 'bank:' + due.ref : from);
    const lists = this._lists().map((l) => ({
      id: l.id, title: l.title, me: l.me, members: l.members,
      names: [...this.tricount.entries(l.id)].filter((e) => plain(e) && e.desc).sort((a, b) => b.date.localeCompare(a.date) || b.updated.localeCompare(a.updated))
        .filter((e, i, all) => all.findIndex((x) => fold(x.desc) === fold(e.desc)) === i).slice(0, MAX_NAMES).map((e) => ({ desc: e.desc, amount: e.amount, date: e.date, shares: sharesIn(e) })),
    }));
    const name = due ? due.desc : src.name;
    // le tricount où elle a déjà été notée le plus récemment ; sinon le seul
    const known = lists.map((l) => ({ l, x: lastOf(l.names, name) })).filter((y) => y.x).sort((a, b) => b.x.date.localeCompare(a.x.date))[0];
    const list = due ? due.list : known ? known.l.id : lists.length === 1 ? lists[0].id : null;
    const own1 = (m) => m.from === src.from || (src.remoteId && m.remoteId === src.remoteId);
    // un essai sans réponse, arrivé depuis
    for (const [uuid, m] of Object.entries(state.made)) if (m.status === 'sending' && own1(m)) await this._landed(uuid, m);
    // déjà dans un tricount : écrite d'ici, ou une ligne reliée à cette dépense de Mes Dépenses
    const linked = !src.remoteId ? [] : this.tricount.status().lists.flatMap((l) => this.tricount.entries(l.id).filter((e) => e.active && !own(state.made, e.uuid) && own(this.cards.marks, e.key)?.remoteId === src.remoteId)
      .map((e) => ({ uuid: e.uuid, title: l.title, desc: e.desc, amount: e.amount, date: e.date, undo: false })));
    const done = Object.entries(state.made).filter(([, m]) => m.status === 'there' && own1(m))
      .map(([uuid, m]) => ({ uuid, title: m.title, desc: m.snap.desc, amount: m.snap.amount, date: m.snap.date, undo: Boolean(m.number) && this.now() - m.at < UNDO_MS })).concat(linked);
    return { from: src.from, lists, unset: this.tricount.status().lists.filter((l) => !l.me).length, draft: { list, desc: (known && !due ? known.x.desc : name).slice(0, 80), amount: src.amount, date: src.date }, done };
  }

  // la ligne d'un essai resté sans réponse est dans le tricount tel qu'il est lu : elle est écrite
  async _landed(uuid, m, entry = null) {
    const x = entry || this.tricount.entries(m.list).find((e) => e.uuid === uuid && e.active);
    if (!x) return false;
    Object.assign(m, { status: 'there', at: this.now(), number: m.number || null, snap: { desc: x.desc, amount: x.amount, date: x.date, shares: sharesIn(x) } });
    await this._save();
    this.cards.tie(`${m.list}:${uuid}`, { entry: x, me: this._lists().find((l) => l.id === m.list)?.me || null, remoteId: m.remoteId });
    return true;
  }
  _check(b) {
    const list = this._lists().find((l) => l.id === b.list);
    if (!list) throw fail('Choisis un tricount.', 400);
    const desc = String(b.desc || '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 80);
    if (!desc) throw fail('Donne un nom à la dépense.', 400);
    const amount = typeof b.amount === 'number' ? b.amount : readAmount(b.amount);
    if (!(amount >= 0.01) || amount > MAX_AMOUNT) throw fail('Montant invalide : tape par exemple 12,50.', 400);
    const day = String(b.date || '');
    if (!isDay(day)) throw fail('Date invalide.', 400);
    const weights = {};
    for (const [u, w] of Object.entries(b.weights && typeof b.weights === 'object' ? b.weights : {})) {
      if (!list.members.some((m) => m.uuid === u)) throw fail('Les membres de ce tricount ont changé : recharge la fenêtre.', 409);
      if (!(Number(w) >= 0) || Number(w) > 1e9) throw fail('Partage invalide.', 400);
      if (Number(w) > 0) weights[u] = Number(w);
    }
    if (!Object.keys(weights).length) throw fail('Choisis pour qui est cette dépense.', 400);
    const order = list.members.map((m) => m.uuid);
    return { list, desc, amount: cents(amount) / 100, day, shares: split(cents(amount), weights, [list.me, ...order.filter((u) => u !== list.me)]) };
  }
  /** Le clic. b : { id, from, list, desc, amount, date, weights, anyway } */
  async add(b = {}) {
    if (!/^[0-9a-f]{32}$/.test(String(b.id || ''))) throw fail('Saisie invalide : ferme la fenêtre et rouvre-la.', 400);
    const state = await this._load();
    const { list, ...e } = this._check(b);
    const src = await this._source(b.from);
    // un essai de cette dépense resté sans réponse : le même uuid ; dans un autre tricount, il faut d'abord savoir
    let lost = Object.entries(state.made).find(([, m]) => m.status === 'sending' && m.from === src.from);
    const elsewhere = lost && lost[1].list !== list.id;
    if (elsewhere) {
      const [u, m] = lost;
      if (this.tricount.status().lists.some((l) => l.id === m.list)) await this.tricount.refresh(m.list, { click: true });
      if (await this._landed(u, m)) throw fail(`Elle est déjà dans « ${m.title} » : l'essai d'avant y était arrivé.`, 409, { done: true });
      if (this.now() - m.at < LATE_MS) throw fail(`Un essai vers « ${m.title} » n'a pas eu de réponse : attends deux minutes avant de l'ajouter ailleurs.`, 409);
      delete state.made[u];
      this.cards.untie(`${m.list}:${u}`);
      lost = null;
    }
    const uuid = lost ? lost[0] : elsewhere ? crypto.randomUUID() : b.id.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-4$3-a$4-$5');
    const was = own(state.made, uuid);
    if (was?.status === 'gone') throw fail('Cette ligne a été annulée : ferme la fenêtre et recommence.', 409, { done: true });
    if (was && was.list !== list.id) throw fail('Cette saisie est déjà partie dans un autre tricount : ferme la fenêtre et rouvre-la.', 409, { done: true });
    const key = `${list.id}:${uuid}`;
    const seen = new Set([].concat(b.anyway || []).map(String));
    let r;
    try {
      r = await this.tricount.addEntry(list.id, { ...e, uuid, category: this._category(list.id, e.desc) }, async (now) => {
        if (was?.status === 'there') throw fail('Cette ligne a été retirée de Tricount.', 409, { done: true });
        const members = new Set(now.members.map((m) => m.uuid));
        if (now.me !== list.me || !Object.keys(e.shares).every((u) => members.has(u))) throw fail('Les membres de ce tricount ont changé : recharge la fenêtre.', 409);
        const like = this._like(now, e).filter((x) => !seen.has(x.uuid));
        if (like.length) throw fail('Une ligne de ce tricount lui ressemble. Rien n\'est parti.', 409, { maybe: like });
        state.made[uuid] = { list: list.id, title: list.title, status: 'sending', at: this.now(), from: src.from, remoteId: src.remoteId, snap: { desc: e.desc, amount: e.amount, date: e.day, shares: e.shares } };
        await this._save();
        this.cards.tie(key, { desc: e.desc, remoteId: src.remoteId });
      });
    } catch (err) {
      if (err.unsure && err.number && own(state.made, uuid)) { state.made[uuid].number = err.number; await this._save(); }
      // refusée net : rien n'est là-bas. `was` : un essai d'avant, sans réponse, y est peut-être
      if ((err.absent || (!err.unsure && !was)) && own(state.made, uuid)) { delete state.made[uuid]; await this._save(); this.cards.untie(key); }
      throw err;
    }
    const x = r.entry;
    const made = own(state.made, uuid) || { list: list.id, title: list.title, from: src.from, remoteId: src.remoteId };
    const snap = { desc: x.desc, amount: x.amount, date: x.date, shares: sharesIn(x) };
    state.made[uuid] = { ...made, status: 'there', at: this.now(), number: r.number || made.number || null, snap };
    await this._save();
    this.cards.tie(key, { entry: x, me: list.me, remoteId: made.remoteId });
    // differs : l'essai d'avant était arrivé, avec autre chose que ce qui est à l'écran
    const differs = !same(snap, { desc: e.desc, amount: e.amount, date: e.day, shares: e.shares });
    return { ok: true, uuid, title: list.title, ...snap, undo: Boolean(state.made[uuid].number), ...(r.already ? { already: true } : {}), ...(differs ? { differs: true } : {}) };
  }
  _category(id, desc) {
    const last = this.tricount.entries(id).filter((e) => plain(e) && fold(e.desc) === fold(desc)).sort((a, b) => b.date.localeCompare(a.date))[0];
    return CATEGORIES.includes(last?.category) ? last.category : 'UNCATEGORIZED';
  }
  _like(list, e) {
    const day = num(e.day);
    return list.entries.filter((x) => x.active && x.kind === 'expense' && Math.abs(num(x.date) - day) <= NEAR_DAYS && (cents(x.amount) === cents(e.amount) || fold(x.desc) === fold(e.desc)))
      .sort((a, b) => Math.abs(num(a.date) - day) - Math.abs(num(b.date) - day)).slice(0, MAX_LIKE)
      .map((x) => ({ uuid: x.uuid, desc: x.desc, amount: x.amount, currency: x.currency, date: x.date, payer: x.payer === list.me ? null : list.members.find((m) => m.uuid === x.payer)?.name || '?' }));
  }
  /** « Annuler » : la ligne que Cortex a écrite, et elle seule */
  async undo(uuid) {
    const state = await this._load();
    const m = own(state.made, String(uuid || ''));
    if (!m || m.status !== 'there') throw fail('Cortex n\'a pas ajouté cette ligne, ou l\'a déjà retirée.', 404, { done: true });
    if (this.now() - m.at >= UNDO_MS) throw fail('Elle a plus d\'un jour : retire-la dans l\'appli Tricount.', 409);
    if (!m.number) throw fail('Tricount n\'avait pas répondu : Cortex ne sait pas laquelle retirer. Fais-le dans l\'appli Tricount.', 409);
    const r = await this.tricount.removeEntry(m.list, uuid, m.number, (x) => {
      if (!same(m.snap, { desc: x.desc, amount: x.amount, date: x.date, shares: sharesIn(x) })) throw fail('Quelqu\'un a changé cette ligne depuis : Cortex n\'y touche plus. Regarde-la dans l\'appli Tricount.', 409);
    });
    m.status = 'gone';
    await this._save();
    this.cards.untie(`${m.list}:${uuid}`);
    return { ok: true, ...(r.gone ? { gone: true } : {}) };
  }

  // ---------- « À noter dans Tricount » ----------
  async due() {
    if (!this.on() || this.tricount.status().stopped) return [];
    try {
      const state = await this._load();
      const ops = await this.bankBox.readable();
      if (!ops.length) return [];
      const busy = new Set(Object.values(state.made).filter((m) => m.status === 'there' && m.from.startsWith('bank:')).map((m) => m.from.slice(5)));
      return dueOf({ lists: this._lists().map((l) => ({ ...l, entries: this.tricount.entries(l.id) })), ops, today: localDay(this.now()), skipped: state.skipped, busy });
    } catch { return []; } // une aide : la banque verrouillée se dit ailleurs
  }
  async skip(key, back = false) {
    const state = await this._load();
    if (!/^[0-9a-f]{24}$/.test(String(key))) throw fail('Proposition inconnue.', 400);
    if (back) delete state.skipped[key]; else state.skipped[key] = this.now();
    await this._save();
    return { ok: true };
  }
}
const same = (a, b) => a.desc === b.desc && cents(a.amount) === cents(b.amount) && a.date === b.date
  && [...new Set([...Object.keys(a.shares), ...Object.keys(b.shares)])].every((u) => (a.shares[u] || 0) === (b.shares[u] || 0));

module.exports = { TricountWrite, dueOf, UNDO_MS };
