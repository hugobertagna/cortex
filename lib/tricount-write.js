// « Ajouter au Tricount » : une dépense payée par l'utilisateur, écrite dans un de ses tricounts, à son clic, ou par un abonnement qu'il a allumé
// (lib/tricount-auto.js ; lib/routes/tricount.js, public/tricount-add.js). `addEntry` et `removeEntry` de lib/tricount.js parlent à Tricount.
// - Jamais deux fois : l'uuid vient de l'id tiré par la page, il est écrit ici avant l'envoi. Le tricount est relu juste avant
//   d'écrire ; un essai resté sans réponse reprend son uuid, même après un rechargement de la page.
// - Une ligne qui ressemble (même montant ou même nom, à NEAR_DAYS jours) est montrée d'abord ; `anyway` : celles déjà vues.
// - Un remboursement (`to`, `lib/spend-back.js` seulement) : payé par lui, à un seul membre, jamais au nom d'un autre.
// - « Annuler » retire la ligne écrite d'ici, pendant UNDO_MS, si personne ne l'a changée : aucune autre, jamais. Elle est
//   désignée par le numéro que Tricount a rendu en la créant ; sans lui (réponse perdue), c'est dans l'appli.
// - Dit à l'assistant (lib/spend-line.js, après son oui), le délai ne compte plus : retirer (`late`) ou corriger (`edit`) une ligne écrite
//   d'ici, relue juste avant et telle que Cortex l'a laissée. Changée par quelqu'un, écrite ailleurs ou payée par un autre : refusé.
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
const { dayOf, nameOf } = require('./bank-cards');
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
// deux libellés du même marchand, sans « prélèvement », « SEPA », dates ni numéros
const sameLabel = (a, b) => { const [x, y] = [a, b].map((t) => nameOf(t.replace(/\b(?:prlv|vir)\b/gi, ' '))); return x === y || wordsOf(x).some((w) => wordsOf(y).includes(w)); };
const monthGap = (a, b) => { const d = Math.abs(Number(a.slice(8)) - Number(b.slice(8))); return Math.min(d, 30 - Math.min(d, 30)); };

// ---------- le mois écrit dans un nom (« Abonnement septembre 2026 ») ----------
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTH = /(?<![\p{L}\p{N}])(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)(?![\p{L}\p{N}])/giu;
const YEAR = /(?<![\p{L}\p{N}])20\d\d(?![\p{L}\p{N}])/gu;
const monthOf = (w) => MONTHS.findIndex((m) => fold(m) === fold(w));
/** Le nom sans mois ni année, pour comparer ; un nom qui n'est que cela reste entier */
const stemOf = (desc) => {
  const d = String(desc).normalize('NFC');
  return fold(d.replace(MONTH, ' ').replace(YEAR, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ')) || fold(d);
};
/** Le même nom, k mois plus tard : « Abonnement septembre » → « Abonnement octobre » ; sans mois dedans, il ne change pas */
function later(desc, date, k) {
  const d = String(desc).normalize('NFC');
  const words = d.match(MONTH) || [];
  if (words.length > 1) return desc; // « juillet août » : on ne sait pas lequel
  const from = words.length ? monthOf(words[0]) : Number(date.slice(5, 7)) - 1;
  const cased = (w, like) => (like === like.toUpperCase() ? w.toUpperCase() : like[0] === like[0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w);
  return d.replace(MONTH, (w) => cased(MONTHS[(from + k) % 12], w)).replace(YEAR, (y) => String(Number(y) + Math.floor((from + k) / 12)));
}

/** Les lignes des tricounts, les débits de la banque, et lesquels vont ensemble (`used`, dans les deux sens) */
function pairUp(lists, ops) {
  const mine = lists.filter((l) => l.me).flatMap((l) => l.entries.filter((e) => e.active && e.kind === 'expense').map((e) => ({ e, list: l, c: cents(e.amount), n: num(e.date), name: stemOf(e.desc) })));
  const debits = ops.filter((o) => o.amount < 0).map((o) => ({ ref: o.ref, label: o.label, c: -cents(o.amount), date: dayOf(o), n: num(dayOf(o)) }));
  // chaque ligne payée par lui explique un débit, un seul : le plus proche ; à égalité, celui qui porte son nom
  const pairs = debits.flatMap((d) => mine.filter((x) => x.e.payer === x.list.me && x.c === d.c && Math.abs(x.n - d.n) <= NEAR_DAYS).map((x) => ({ d, x, off: Math.abs(x.n - d.n) + (sameWord(x.e.desc, d.label) ? 0 : 0.5) }))).sort((a, b) => a.off - b.off);
  const used = new Map(); // un débit ↔ sa ligne
  for (const { d, x } of pairs) if (!used.has(d) && !used.has(x)) used.set(d, x).set(x, d);
  return { mine, debits, used };
}
const skipKey = (one) => crypto.createHash('sha256').update(one).digest('hex').slice(0, 24);
/** lists : [{ id, title, me, entries }] ; ops : les opérations de la banque ; busy : les paiements déjà écrits d'ici ; wrote : les uuid
 *  des lignes écrites d'ici (noter un mois ne ferme pas les mois d'avant) → [{ key, list, title, desc, amount, date, ref }], une par
 *  nom et par mois. Après la dernière ligne, chaque mois encore débité est proposé, aussi loin que la banque remonte ; un trou
 *  avant une ligne qu'il a notée lui-même, seulement s'il est récent (RECENT_DAYS). */
function dueOf({ lists, ops, today, skipped = {}, busy = new Set(), wrote = new Set() }) {
  const { mine, debits, used } = pairUp(lists, ops);
  const now = num(today);
  const groups = new Map();
  for (const x of mine) {
    if (!x.name || !plain(x.e) || x.e.payer !== x.list.me) continue;
    const k = `${x.list.id}|${x.name}|${x.c}`;
    groups.set(k, [...(groups.get(k) || []), x]);
  }
  const found = [];
  for (const [k, all] of groups) {
    const lines = all.sort((a, b) => a.n - b.n);
    const closed = Math.max(...lines.filter((x) => !wrote.has(x.e.uuid)).map((x) => x.n), 0);
    // la banque a déjà montré comment ce paiement s'appelle : un autre abonnement au même prix ne prend pas sa place
    const labels = lines.map((x) => used.get(x)?.label).filter(Boolean);
    const mayBe = debits.filter((d) => d.c === lines[0].c && !used.has(d) && d.n <= now && (!labels.length || labels.some((t) => sameLabel(t, d.label)))).sort((a, b) => a.n - b.n);
    let chain = null; // { line, n } : la dernière ligne et le dernier débit de la suite
    for (const d of mayBe) {
      const past = lines.filter((x) => x.n < d.n);
      const last = past.at(-1);
      if (!last || !monthly(past)) continue;
      if (chain?.line !== last) chain = { line: last, n: last.n };
      const word = sameWord(last.e.desc, d.label);
      const off = monthGap(last.e.date, d.date);
      if ((!word && off > SAME_DAY) || d.n - last.n < 20 || d.n - chain.n > 70) continue;
      chain.n = d.n;
      if (busy.has(d.ref) || (d.n < closed && now - d.n > RECENT_DAYS)) continue;
      // déjà notée ce mois-là, avec un autre montant ou par quelqu'un d'autre
      if (mine.some((x) => x.list === last.list && x.name === last.name && Math.abs(x.n - d.n) < 20)) continue;
      found.push({ k, month: d.date.slice(0, 7), d, last, score: (word ? 0 : 100) + off });
    }
  }
  const out = [];
  const taken = new Set();
  for (const f of found.sort((a, b) => a.score - b.score || a.d.n - b.d.n)) {
    const one = `${f.k}|${f.month}`;
    if (taken.has(one) || taken.has(f.d.ref)) continue;
    taken.add(one).add(f.d.ref);
    const key = skipKey(one);
    const desc = later(f.last.e.desc, f.last.e.date, Math.max(1, Math.round((f.d.n - f.last.n) / 30.44)));
    if (!own(skipped, key)) out.push({ key, list: f.last.list.id, title: f.last.list.title, desc: desc.slice(0, 80), amount: f.d.c / 100, date: f.d.date, ref: f.d.ref });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
/** Une habitude : deux lignes à un mois d'écart, et depuis, des lignes espacées de mois entiers (un trou comblé dans le désordre) */
function monthly(lines) {
  for (let i = lines.length - 1; i > 0; i--) {
    const gap = lines[i].n - lines[i - 1].n;
    if (gap >= 24 && gap <= 38) return true;
    if (gap > 370 || Math.abs(gap - Math.round(gap / 30.44) * 30.44) > 8 || gap < 24) return false;
  }
  return false;
}

class TricountWrite {
  constructor({ dir, tricount, cards, bankBox, spending, now = Date.now }) {
    Object.assign(this, { dir, tricount, cards, bankBox, spending, now });
    this.file = path.join(dir, 'tricount-writes.json');
    this.state = null;
    this.relook = () => {}; // une ligne vient d'être écrite ou retirée : les groupes relisent (server.js)
    this.auto = null; // lib/tricount-auto.js, qui s'y met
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
    if (!this.state) this.state = { v: 1, made: {}, skipped: {}, autos: {}, tries: {}, ...s };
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
    const own1 = (m) => this._keys(m).some((k) => k === src.from || k === 'spend:' + src.remoteId);
    // un essai sans réponse, arrivé depuis
    for (const [uuid, m] of Object.entries(state.made)) if (m.status === 'sending' && own1(m)) await this._landed(uuid, m);
    const done = this._there().filter((x) => x.keys.some((k) => k === src.from || k === 'spend:' + src.remoteId)).map(({ keys, ...x }) => x);
    return { from: src.from, lists, unset: this.tricount.status().lists.filter((l) => !l.me).length, draft: { list, desc: (known && !due ? known.x.desc : name).slice(0, 80), amount: src.amount, date: src.date }, done };
  }

  // les dépenses dont parle une ligne écrite d'ici : l'opération de la banque, et sa dépense de Mes Dépenses, même arrivée après
  _keys(m) {
    const spent = m.remoteId || (m.from.startsWith('bank:') && this.bankBox.spentAs(m.from.slice(5)));
    return [...new Set([m.from, ...(spent ? ['spend:' + spent] : [])])];
  }
  // ce qui est déjà dans un tricount : écrit d'ici, ou relié à une dépense de Mes Dépenses → [{ keys, uuid, list, title, desc, amount, date, shares, undo }]
  _there() {
    const { made } = this.state;
    const lists = this.tricount.status().lists;
    const there = new Map(lists.map((l) => [l.id, new Set(this.tricount.entries(l.id).filter((e) => e.active).map((e) => e.uuid))]));
    // une ligne retirée depuis dans l'appli n'y est plus ; un tricount débranché ne se relit pas : on garde ce qu'on savait
    const mine = Object.entries(made).filter(([uuid, m]) => m.status === 'there' && (!there.has(m.list) || there.get(m.list).has(uuid)))
      .map(([uuid, m]) => ({ keys: this._keys(m), uuid, list: m.list, title: m.title, ...m.snap, undo: Boolean(m.number) && there.has(m.list) && this.now() - m.at < UNDO_MS }));
    const linked = lists.flatMap((l) => this.tricount.entries(l.id).filter((e) => e.active && !own(made, e.uuid) && own(this.cards.marks, e.key)?.remoteId)
      .map((e) => ({ keys: ['spend:' + this.cards.marks[e.key].remoteId], uuid: e.uuid, list: l.id, title: l.title, desc: e.desc, amount: e.amount, date: e.date, shares: sharesIn(e), undo: false })));
    return [...mine, ...linked];
  }
  /** Les lignes écrites d'ici pour une opération de la banque, pour les relier sans hésiter (lib/groups.js) */
  async written() {
    await this._load();
    return Object.fromEntries(Object.entries(this.state.made).filter(([, m]) => m.status === 'there' && m.from.startsWith('bank:')).map(([uuid, m]) => ['b:' + m.from.slice(5), `${m.list}:${uuid}`]));
  }
  /** Pour les fiches (compte, Dépenses) : null s'il n'a pas de tricount où écrire, sinon { lines: { 'bank:…' | 'spend:…': [{ uuid, title, undo }] } } */
  async places() {
    if (!this.on()) return null;
    const lines = {};
    try {
      await this._load();
      for (const { keys, uuid, title, undo } of this._there()) for (const k of keys) (Object.hasOwn(lines, k) ? lines[k] : (lines[k] = [])).push({ uuid, title, undo });
    } catch { /* illisible ou verrouillé : la fenêtre le dit */ }
    return { lines };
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
  _check(b, to = null) {
    const list = this._lists().find((l) => l.id === b.list);
    if (!list) throw fail('Choisis un tricount.', 400);
    const desc = String(b.desc || '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 80);
    if (!desc) throw fail('Donne un nom à la dépense.', 400);
    const amount = typeof b.amount === 'number' ? b.amount : readAmount(b.amount);
    if (!(amount >= 0.01) || amount > MAX_AMOUNT) throw fail('Montant invalide : tape par exemple 12,50.', 400);
    const day = String(b.date || '');
    if (!isDay(day)) throw fail('Date invalide.', 400);
    const order = list.members.map((m) => m.uuid);
    if (to != null) {
      if (!order.includes(to) || to === list.me) throw fail('Choisis à qui est ce remboursement.', 400);
      return { list, desc, amount: cents(amount) / 100, day, kind: 'refund', shares: { [to]: cents(amount) } };
    }
    // ce que l'écran a montré, au centime : la somme doit tomber juste, rien n'est arrondi en silence
    if (b.shares && typeof b.shares === 'object') {
      const shares = Object.fromEntries(Object.entries(b.shares).filter(([, c]) => c !== 0));
      for (const [u, c] of Object.entries(shares)) {
        if (!order.includes(u)) throw fail('Les membres de ce tricount ont changé : recharge la fenêtre.', 409);
        if (!Number.isSafeInteger(c) || c < 0) throw fail('Partage invalide.', 400);
      }
      if (!Object.keys(shares).length) throw fail('Choisis pour qui est cette dépense.', 400);
      const off = cents(amount) - Object.values(shares).reduce((n, c) => n + c, 0);
      if (off) throw fail(`Le partage ne tombe pas juste : ${off > 0 ? 'il manque' : 'il y a en trop'} ${(Math.abs(off) / 100).toFixed(2).replace('.', ',')} €.`, 400);
      return { list, desc, amount: cents(amount) / 100, day, shares };
    }
    const weights = {}; // une page ouverte avant cette version
    for (const [u, w] of Object.entries(b.weights && typeof b.weights === 'object' ? b.weights : {})) {
      if (!list.members.some((m) => m.uuid === u)) throw fail('Les membres de ce tricount ont changé : recharge la fenêtre.', 409);
      if (!(Number(w) >= 0) || Number(w) > 1e9) throw fail('Partage invalide.', 400);
      if (Number(w) > 0) weights[u] = Number(w);
    }
    if (!Object.keys(weights).length) throw fail('Choisis pour qui est cette dépense.', 400);
    return { list, desc, amount: cents(amount) / 100, day, shares: split(cents(amount), weights, [list.me, ...order.filter((u) => u !== list.me)]) };
  }
  /** Le clic. b : { id, from, list, desc, amount, date, shares: { membre: centimes }, anyway }
   *  to : un remboursement à ce membre, src : ce qu'il a dit, sans opération ni dépense (lib/spend-back.js, jamais une page)
   *  auto, guard : seulement lib/tricount-auto.js ; guard lève si le tricount relu ne permet plus d'écrire sans lui */
  async add(b = {}, { auto = null, guard = null, to = null, src: told = null } = {}) {
    if (!/^[0-9a-f]{32}$/.test(String(b.id || ''))) throw fail('Saisie invalide : ferme la fenêtre et rouvre-la.', 400);
    const state = await this._load();
    const { list, ...e } = this._check(b, to);
    const src = told || await this._source(b.from);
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
      r = await this.tricount.addEntry(list.id, { ...e, uuid, ...(e.kind ? {} : { category: this._category(list.id, e.desc) }) }, async (now) => {
        if (was?.status === 'there') throw fail('Cette ligne a été retirée de Tricount.', 409, { done: true });
        if (guard) guard();
        const members = new Set(now.members.map((m) => m.uuid));
        if (now.me !== list.me || !Object.keys(e.shares).every((u) => members.has(u))) throw fail('Les membres de ce tricount ont changé : recharge la fenêtre.', 409);
        const like = (e.kind === 'refund' ? this.likeBack(now, { ...e, to }) : this._like(now, e)).filter((x) => !seen.has(x.uuid));
        if (like.length) throw fail('Une ligne de ce tricount lui ressemble. Rien n\'est parti.', 409, { maybe: like });
        state.made[uuid] = { list: list.id, title: list.title, status: 'sending', at: this.now(), from: src.from, remoteId: src.remoteId, snap: { desc: e.desc, amount: e.amount, date: e.day, shares: e.shares }, ...(auto ? { auto } : {}) };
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
    const made = own(state.made, uuid) || { list: list.id, title: list.title, from: src.from, remoteId: src.remoteId, ...(auto ? { auto } : {}) };
    const snap = { desc: x.desc, amount: x.amount, date: x.date, shares: sharesIn(x) };
    state.made[uuid] = { ...made, status: 'there', at: this.now(), number: r.number || made.number || null, snap };
    await this._save();
    this.cards.tie(key, { entry: x, me: list.me, remoteId: made.remoteId });
    this.relook();
    // differs : Tricount a gardé autre chose que ce qui est à l'écran (sa part comprise), ou un essai d'avant était arrivé
    const differs = x.kind !== (e.kind || 'expense') || !same(snap, { desc: e.desc, amount: e.amount, date: e.day, shares: e.shares });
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
  /** Le même remboursement est peut-être déjà noté : de lui à cette personne, même montant, à NEAR_DAYS jours ; noté comme une dépense aussi */
  likeBack(list, { to, amount, day }) {
    const c = cents(amount);
    return list.entries.filter((x) => x.active && x.payer === list.me && ['refund', 'expense'].includes(x.kind) && cents(x.shares[to] || 0) === c && cents(x.amount) === c && Math.abs(num(x.date) - num(day)) <= NEAR_DAYS)
      .sort((a, b) => Math.abs(num(a.date) - num(day)) - Math.abs(num(b.date) - num(day))).slice(0, MAX_LIKE)
      .map((x) => ({ uuid: x.uuid, kind: x.kind, desc: x.desc, amount: x.amount, currency: x.currency, date: x.date, payer: null }));
  }
  _made(uuid) {
    const m = own(this.state.made, String(uuid || ''));
    if (!m || m.status !== 'there') throw fail('Cortex n\'a pas ajouté cette ligne, ou l\'a déjà retirée.', 404, { done: true });
    return m;
  }
  /** « Annuler » : la ligne que Cortex a écrite, et elle seule. late : redite, avec son oui (lib/spend-line.js) */
  async undo(uuid, { late = false } = {}) {
    await this._load();
    const m = this._made(uuid);
    if (!late && this.now() - m.at >= UNDO_MS) throw fail('Elle a plus d\'un jour : retire-la dans l\'appli Tricount.', 409);
    if (!m.number) throw fail('Tricount n\'avait pas répondu : Cortex ne sait pas laquelle retirer. Fais-le dans l\'appli Tricount.', 409);
    const r = await this.tricount.removeEntry(m.list, uuid, m.number, (x) => this._kept(m, x));
    m.status = 'gone';
    await this._save();
    this.cards.untie(`${m.list}:${uuid}`);
    this.relook();
    return { ok: true, ...(r.gone ? { gone: true } : {}) };
  }

  _kept(m, x) { if (!same(m.snap, snapIn(x))) throw fail('Quelqu\'un a changé cette ligne depuis : Cortex n\'y touche plus. Regarde-la dans l\'appli Tricount.', 409); }
  /** Ce qu'une ligne devient : set : { desc, amount, date }, ceux qui changent ; un autre montant garde le même partage */
  become(snap, set, me) {
    const amount = set.amount == null ? snap.amount : cents(set.amount) / 100;
    if (!(amount >= 0.01) || amount > MAX_AMOUNT) throw fail('Montant invalide.', 400);
    const v = Object.values(snap.shares);
    const even = Math.max(...v) - Math.min(...v) <= 1; // à parts égales : le centime en trop se redonne
    const shares = cents(amount) === cents(snap.amount) ? snap.shares
      : split(cents(amount), even ? Object.fromEntries(Object.keys(snap.shares).map((u) => [u, 1])) : snap.shares, [me, ...Object.keys(snap.shares).filter((u) => u !== me)]);
    return { desc: set.desc || snap.desc, amount, date: set.date || snap.date, shares };
  }
  /** Pour lib/spend-line.js : ce que Cortex peut faire de cette ligne relue → { ok, why } ; why : 'other' (payée par un autre), 'app' (pas
   *  écrite d'ici), 'number' (Tricount n'avait pas répondu), 'changed' ; spent : sa dépense dans Mes Dépenses */
  async owns(list, x) {
    const m = own((await this._load()).made, x.uuid);
    if (x.payer !== list.me) return { why: 'other' };
    if (!m || m.status !== 'there' || m.list !== list.id) return { why: 'app' };
    const spent = this._keys(m).find((k) => k.startsWith('spend:'))?.slice(6) || null;
    return { ok: Boolean(m.number) && same(m.snap, snapIn(x)), why: m.number ? 'changed' : 'number', spent, from: m.from, remoteId: m.remoteId };
  }
  /** Après son oui : cette ligne, et elle seule. to : ce qu'elle devient (`become`) → { ok, title, differs, …ce que Tricount a gardé } */
  async edit(uuid, to) {
    await this._load();
    const m = this._made(uuid);
    if (!m.number) throw fail('Tricount n\'avait pas répondu : Cortex ne sait pas laquelle corriger. Fais-le dans l\'appli Tricount.', 409);
    if (!isDay(to.date) || cents(to.amount) !== Object.values(to.shares).reduce((n, c) => n + c, 0)) throw fail('Correction invalide.', 400);
    const was = m.snap;
    const r = await this.tricount.editEntry(m.list, uuid, m.number, (x, list) => {
      if (x.payer !== list.me) throw fail('Cette ligne n\'est plus payée par toi : Cortex n\'y touche pas.', 409);
      this._kept(m, x);
      const members = new Set(list.members.map((y) => y.uuid));
      if (!Object.keys(to.shares).every((u) => members.has(u))) throw fail('Les membres de ce tricount ont changé : corrige-la dans l\'appli Tricount.', 409);
      return { ...to, kind: x.kind, day: to.date === x.date ? null : to.date };
    });
    if (r.gone || !r.entry) throw fail('Cette ligne n\'est plus dans Tricount : quelqu\'un l\'a retirée.', 409);
    const snap = snapIn(r.entry);
    if (same(snap, was) && !same(was, to)) throw r.sure ? fail('Tricount a dit oui, mais la ligne n\'a pas changé.', 409) : fail('Tricount n\'a pas répondu, et la ligne n\'a pas changé. Redis la même phrase.', 409, { unsure: true });
    m.snap = snap;
    await this._save();
    this.relook();
    return { ok: true, title: m.title, ...snap, ...(same(snap, to) ? {} : { differs: true }) };
  }
  /** Mes Dépenses dit la même chose que cette ligne corrigée : aucune carte « a changé dans Tricount » */
  agree(uuid) {
    const m = this._made(uuid);
    const x = this.tricount.entries(m.list).find((e) => e.uuid === uuid && e.active);
    if (x) this.cards.tie(`${m.list}:${uuid}`, { entry: x, me: this._lists().find((l) => l.id === m.list)?.me || null, remoteId: this.cards.marks[`${m.list}:${uuid}`]?.remoteId || m.remoteId });
  }

  // ---------- « À noter dans Tricount » ----------
  async due() {
    if (!this.on() || this.tricount.status().stopped) return [];
    try {
      const state = await this._load();
      const ops = await this.bankBox.readable();
      if (!ops.length) return [];
      const busy = new Set(Object.values(state.made).filter((m) => m.status === 'there' && m.from.startsWith('bank:')).map((m) => m.from.slice(5)));
      const due = dueOf({ lists: this._lists().map((l) => ({ ...l, entries: this.tricount.entries(l.id) })), ops, today: localDay(this.now()), skipped: state.skipped, busy, wrote: new Set(Object.keys(state.made)) });
      if (!this.auto) return due;
      // un abonnement qui s'ajoute tout seul : ce qui va être écrit n'est pas demandé ; ce qui ne l'a pas été l'est, avec la raison
      const { list, soon } = this.auto.doubts(ops);
      const whys = new Map(list.flatMap((x) => [[x.ref, x.why], [x.key, x.why]]));
      return [...due.filter((x) => !soon.has(x.ref)).map((x) => { const why = whys.get(x.ref) || whys.get(x.key); return why ? { ...x, why } : x; }), ...list.filter((x) => !due.some((y) => y.ref === x.ref || y.key === x.key))].sort((a, b) => b.date.localeCompare(a.date));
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
const snapIn = (x) => ({ desc: x.desc, amount: x.amount, date: x.date, shares: sharesIn(x) });
const same = (a, b) => a.desc === b.desc && cents(a.amount) === cents(b.amount) && a.date === b.date
  && [...new Set([...Object.keys(a.shares), ...Object.keys(b.shares)])].every((u) => (a.shares[u] || 0) === (b.shares[u] || 0));

module.exports = { TricountWrite, dueOf, UNDO_MS, pairUp, stemOf, later, monthly, monthGap, sharesIn, plain, cents, num, localDay, skipKey };
