// Les cartes des dépenses de Tricount (lib/tricount.js) pour l'appli Mes Dépenses. Rien ne part sans le clic de
// l'utilisateur ; l'envoi passe par `add` de lib/spending.js (même contrôle des doublons, réponse perdue, « réf. cortex »).
// - Une carte par dépense, reconnue par sa clé stable (uuid du tricount + uuid de la dépense), jamais par son libellé ni
//   son montant ; son id d'envoi en vient, donc la même référence sur chaque PC et sur le serveur.
// - payée par l'utilisateur : le total débité, et sa part ; à part, jamais prête : un remboursement (« Ignorer »
//   d'abord), une devise étrangère, un type ou des montants inattendus (montant vide, à taper).
// - payée par un autre (`owed`) : sa part compte quand il rembourse (réglage `tricountPart`, d'office) : aucune carte, ni pour elle ni
//   pour un remboursement ; `later` les garde à lire, et dit ce qui s'est réglé sans virement (`lost`), à ajouter d'un clic.
//   Réglé sur « tout de suite » : une carte, sans partage. Pas de débit bancaire : sa note dit toujours « sans débit bancaire »,
//   que l'import du relevé de Mes Dépenses reconnaît. La carte demande d'ignorer plus tard le virement du remboursement.
// - Dite « la même », sur sa carte (ni un lot, ni le tri tout seul), qu'une dépense de Mes Dépenses comptée au prix entier (`whole`) : la carte propose d'y mettre sa part,
//   au clic (`fix`, par lib/money.js) ; pas si l'argent rendu est déjà noté en « Revenus », ce qui est juste aussi.
// - « La même » se défait (`unsame`, `linked`) ; rien n'est écrit dans Mes Dépenses, et une part déjà corrigée y reste, ce qui est dit.
// - payée par l'utilisateur en entier pour d'autres (sa part est 0) : rien à compter, donc pas de carte (`others`, à lire), sauf si une
//   dépense qui lui ressemble vraiment la compte à tort.
// - Modifiée ou supprimée dans Tricount après l'envoi : dit (`changes`), jamais renvoyé ni corrigé tout seul.
// `tricount-cards.json` des données locales : ce qui a été envoyé, ignoré ou reconnu, et ce que la dépense disait alors.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');
const { mine } = require('./tricount');
const { compare, resemble, factsOf, sideOf, typedRef, refIn, withoutNoDebit } = require('./spending');
const { pickCategory, mainCategory, shopsOf, proofOf, isIncome, isRefund, INSIDE } = require('./spend-sense');
const { shown } = require('./money');
const { fold } = require('./spend-words');
const { lostOf, stateAt } = require('./owed-later');

const DAY = 864e5;
const RECENT_DAYS = 60; // comme les cartes des mails : le reste au clic
const MAX_SHOWN = 3;
const IGNORED_DAYS = 30; // comme les cartes des mails : une dépense ignorée se remet pendant un mois
const MAX_LATER = 200;
const LINKED_DAYS = 90; // dites « la même » : à défaire d'ici
const nameIn = (list, uuid) => list.members.find((m) => m.uuid === uuid)?.name || 'quelqu\'un';
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const MAX_IGNORED = 20;
const BACK_DAYS = 10; // entre un remboursement noté dans Tricount et la même rentrée dans Mes Dépenses
const firstWords = (names) => names.map((n) => fold(n).split(/[^a-z0-9]+/)[0]).filter(Boolean);
const says = (r, names) => fold(`${r.desc || ''} ${r.note || ''}`).split(/[^a-z0-9]+/).some((w) => names.includes(w));
const REFUND_DAYS = 7; // un virement à un ami met quelques jours à arriver sur le relevé
// la catégorie de Tricount, en mots que pickCategory connaît
const HINT = { FOOD_AND_DRINK: 'restaurant', GROCERIES: 'courses supermarché', TRANSPORT: 'transport train', TRAVEL: 'voyage hôtel', ENTERTAINMENT: 'cinéma loisirs', HEALTHCARE: 'pharmacie santé', SHOPPING: 'shopping vêtements', RENT_AND_UTILITIES: 'loyer électricité' };
const OWED = 'Ta part est comptée maintenant ; quand tu rembourseras par virement, choisis « Ignorer » sur la carte de ce virement, sinon il compte deux fois.';
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const idOf = (key) => 'tri-' + crypto.createHash('sha256').update('tricount:' + key).digest('hex').slice(0, 40);
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const cents = (v) => Math.round(Number(v) * 100);
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const dayFr = (d) => `${Number(d.slice(8)) === 1 ? '1er' : Number(d.slice(8))} ${MONTHS[d.slice(5, 7) - 1]}`;
const money = (v, currency) => v.toLocaleString('fr-FR', { style: 'currency', currency });

// ce que l'utilisateur a vu d'une dépense : si l'un de ces points change ensuite, c'est dit
const snapOf = (e, me) => ({ amount: e.amount, currency: e.currency, share: Object.hasOwn(e.shares, me) ? e.shares[me] : 0, date: e.date, kind: e.kind, mine: e.payer === me });
const sameSnap = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

class TricountCards {
  constructor({ dir, tricount, spending, client, now = Date.now, settings = null, setSetting = null }) {
    const kept = {};
    Object.assign(this, { dir, tricount, spending, client, now, settings: settings || (() => kept), setSetting: setSetting || ((k, v) => { kept[k] = v; }) });
    this.file = path.join(dir, 'tricount-cards.json');
    this.marks = {};
    this.paidParts = null; // () → Map(ligne → { who, date, amount, sure }) : ses parts réglées par un virement déjà dans Mes Dépenses (lib/payback.js)
    this.unseenBacks = null; // () → ses remboursements dont l'argent ne se voit nulle part (lib/payback.js), ou null si la banque ne se lit pas en ce moment
    this.back = {}; // rangées toutes seules, puis remises par l'utilisateur : clé → quand
    try { const s = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.marks = s.marks || {}; this.back = s.back || {}; } catch (e) {
      // illisible : mis de côté ; ce qui est parti se retrouve par sa référence dans Mes Dépenses
      if (e.code !== 'ENOENT') try { fs.renameSync(this.file, this.file + '.abime'); } catch { /* laissé */ }
    }
  }
  _mark(e, me, status, remoteId = null) {
    this.marks[e.key] = { status, at: this.now(), remoteId, desc: e.desc, snap: snapOf(e, me) };
    this._save();
  }
  /** Une dépense que Cortex ajoute au tricount (lib/tricount-write.js) : jamais une carte. Écrit avant l'envoi, sans `entry`,
   *  puis avec la ligne relue. remoteId : sa dépense dans Mes Dépenses, si elle y est déjà */
  tie(key, { entry = null, me = null, desc = '', remoteId = null } = {}) {
    if (!entry && this.marks[key]) return;
    this.marks[key] = { status: 'same', at: this.now(), remoteId, desc: entry ? entry.desc : desc, snap: entry && snapOf(entry, me), written: true };
    this._save();
  }
  untie(key) { if (this.marks[key]?.written) { delete this.marks[key]; this._save(); } }
  /** Plusieurs cartes d'un geste : le fichier n'est écrit qu'une fois, à la fin. run : sans attente */
  together(run) {
    if (this.holding) return run();
    this.holding = { save: false };
    try { return run(); } finally { const { save } = this.holding; this.holding = null; if (save) this._save(); }
  }
  _save() {
    if (this.holding) { this.holding.save = true; return; }
    secrets.privateDir(this.dir);
    secrets.writePrivate(this.file, JSON.stringify({ marks: this.marks, back: this.back }));
  }

  // ---------- « Quand un ami paie, ma part compte » : quand je rembourse (d'office), ou tout de suite ----------
  /** { when: 'back' | 'now', ask : une part réglée sans virement est demandée (`lost` ; d'office, non : elle ne compte pas), since, done, added, put } ; since : le premier jour où « quand je rembourse » a servi, gardé s'il change
   *  d'avis ; done, added : par tricount, ce qui est réglé sans virement et qu'il a vu, et le jour où il l'a ajouté ;
   *  put : ces dépenses-là dans Mes Dépenses (ids) */
  part() {
    const s = this.settings().tricountPart;
    const map = (v) => (v && typeof v === 'object' ? v : {});
    return { when: s?.when === 'now' ? 'now' : 'back', ask: s?.ask === true, since: /^\d{4}-\d\d-\d\d$/.test(s?.since) ? s.since : null, done: map(s?.done), added: map(s?.added), put: map(s?.put) };
  }
  later() { return this.part().when === 'back'; }
  _part(set) { const p = this.part(); this.setSetting('tricountPart', { ...p, since: p.since || ((set.when || p.when) === 'back' ? localDay(this.now()) : null), ...set }); }
  /** Rien n'est marqué : changer d'avis rend les cartes */
  setPart(when) {
    if (!['now', 'back'].includes(when)) throw fail('Réglage illisible.', 400);
    this._part({ when });
    return { when };
  }
  setAsk(ask) {
    if (typeof ask !== 'boolean') throw fail('Réglage illisible.', 400);
    this._part({ ask });
    return { ask };
  }
  // ce que ce réglage tait : à lire (`rows`), et ce qui s'est réglé sans virement (`lost`)
  async _later(hidden, ctx) {
    const { since, done, added, ask } = this.part();
    const told = (x) => own(added, x.list.id) >= x.e.date; // ajoutée sans virement (`lost`)
    const from = localDay(Date.parse(since + 'T12:00:00') - RECENT_DAYS * DAY);
    const owed = hidden.filter((x) => x.e.kind !== 'refund' && !told(x));
    const out = {
      count: owed.length, amount: owed.reduce((n, x) => n + cents(x.for.amount || 0), 0) / 100, lost: [], unread: false,
      rows: hidden.map((x) => ({ key: x.e.key, name: x.e.desc || 'Dépense Tricount', title: x.list.title, date: x.e.date, amount: x.for.amount ?? (x.e.kind === 'refund' && !x.e.foreign ? x.e.amount : null), refund: x.e.kind === 'refund', ...(x.e.kind !== 'refund' && told(x) ? { done: true } : {}), ...(x.paid ? { to: nameIn(x.list, Object.keys(x.e.shares).find((u) => u !== x.e.payer && x.e.shares[u])) } : { by: nameIn(x.list, x.e.payer) }) })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_LATER),
    };
    const pick = (buys) => mainCategory(buys, ctx)?.category || '';
    for (const l of this.tricount.status().lists.filter((x) => x.me)) {
      const entries = this.tricount.entries(l.id);
      const seen = cents(own(done, l.id) || 0);
      const cover = this._cover(l, entries, ctx);
      const left = (list, more) => { const r = this._lost(l, entries, from, { cover: list, back: cover.back, ...more }); return r && r.lost - seen; };
      const sure = left(cover.sure);
      if (sure == null) { out.unread = ask; continue; }
      // un achat qui ressemble à une dépense au prix entier : on ne sait pas encore s'il couvre cette part
      const least = left([...cover.sure, ...cover.maybe]);
      // « Corriger ma part » d'un achat au prix entier fait apparaître ce qu'il couvrait : les deux se disent ensemble
      if (ask) for (const c of ctx.wholes) if (cover.sure.some((x) => x.key === c.key)) { const then = Math.max(0, left(cover.sure.filter((x) => x.key !== c.key))) - Math.max(0, sure); if (then > 2) c.whole.then = then / 100; }
      const twice = this._twice(l, cover, seen + sure, ctx);
      if (twice) out.lost.push(twice);
      if (!ask || sure <= 2) continue;
      const hold = sure - Math.max(0, least) > 2 ? cover.maybe.sort((a, b) => b.v - a.v)[0] : null;
      const mine_ = owed.filter((x) => x.list.id === l.id && x.e.date > from);
      out.lost.push({
        id: l.id, title: l.title, amount: sure / 100, date: entries.filter((e) => e.active).map((e) => e.date).sort().pop(), desc: `Ma part, ${l.title}`.slice(0, 60),
        category: pick(mine_.map((x) => ({ name: x.e.desc || '', text: HINT[x.e.category] || '', amount: x.for.amount || 0 }))), unsure: mine_.some((x) => x.maybe), ...(hold ? { hold: hold.said } : {}),
      });
    }
    const soon = localDay(this.now() - REFUND_DAYS * DAY);
    for (const b of await this.unseenBacks?.() || []) if (b.date >= since && b.date < soon && !Object.hasOwn(this.marks, b.key)) out.lost.push({ id: b.key, title: this._one(b.key)?.list.title || '', who: b.who, amount: b.amount, date: b.date, desc: `Remboursement à ${b.who}`.slice(0, 60), category: pick(b.buys) });
    out.asks = out.lost.filter((x) => !x.hold?.card).length; // ce qui attend une réponse ; `hold.card` : sa carte la pose déjà
    return out;
  }
  // ses achats pour les autres, tels que Mes Dépenses les compte : au prix entier, l'avance y est déjà (en centimes). La vraie
  // dépense compte, jamais la marque. sure : reliés ; maybe : qui ressemblent, tant qu'il n'a pas répondu ; back : rendu, noté en « Revenus »
  _cover(l, entries, { expenses, near }) {
    const byId = new Map(expenses.map((r) => [String(r.id), r]));
    const others = (e) => Object.keys(e.shares).reduce((n, u) => n + (u === l.me ? 0 : cents(e.shares[u])), 0);
    const over = (r, es) => { // ce que cette dépense compte en plus de sa part de ces achats
      if (!r || isIncome(r.category) || INSIDE.test(r.category || '')) return 0;
      const mine_ = es.reduce((n, e) => n + cents(e.shares[l.me] || 0), 0);
      return Math.max(0, Math.min(es.reduce((n, e) => n + others(e), 0), cents(r.myShare ?? r.amount) - mine_));
    };
    const linked = new Set(Object.values(this.marks).filter((m) => m.remoteId).map((m) => String(m.remoteId)));
    const buys = entries.filter((e) => e.active && e.kind === 'expense' && e.payer === l.me && others(e) > 0);
    const groups = new Map(); // une dépense peut régler plusieurs lignes
    const maybe = [];
    for (const e of buys) {
      const id = this.marks[e.key]?.remoteId;
      if (id) { groups.set(String(id), [...(groups.get(String(id)) || []), e]); continue; }
      const like = (near.get(e.key) || []).filter((x) => !linked.has(String(x.id))).map((x) => ({ x, v: over(byId.get(String(x.id)), [e]) })).sort((a, b) => b.v - a.v)[0];
      if (like?.v > 2) maybe.push({ key: e.key, date: e.date, v: like.v, said: { name: e.desc || 'Dépense Tricount', amount: e.amount, date: e.date, card: !this.marks[e.key] && e.date >= localDay(this.now() - RECENT_DAYS * DAY) } });
    }
    const sure = [...groups].map(([id, es]) => ({ key: es[0].key, id, name: es[0].desc || 'Dépense Tricount', date: es.map((e) => e.date).sort()[0], v: over(byId.get(id), es) })).filter((x) => x.v > 2);
    const back = [];
    const used = new Set();
    for (const e of sure.length || maybe.length ? entries : []) {
      if (!e.active || e.kind !== 'refund' || e.payer === l.me || !e.shares[l.me]) continue;
      const who = firstWords([nameIn(l, e.payer)]);
      const r = expenses.find((x) => isIncome(x.category) && !isRefund(x.category) && !used.has(x) && Math.abs(cents(x.amount) - cents(e.shares[l.me])) <= 2
        && Math.abs(Date.parse(String(x.date).slice(0, 10)) - Date.parse(e.date)) <= BACK_DAYS * DAY && says(x, who));
      if (r) { used.add(r); back.push({ date: e.date, v: cents(r.amount) }); }
    }
    return { sure, maybe, back };
  }
  // sa part ajoutée, puis l'achat remis au prix entier : comptée deux fois. due : ce qui devrait être ajouté en tout
  _twice(l, cover, due, { expenses }) {
    const ids = new Set([].concat(own(this.part().put, l.id) || []).map(String));
    const put = expenses.reduce((n, r) => n + (ids.has(String(r.id)) ? cents(r.myShare ?? r.amount) : 0), 0);
    const v = Math.min(put - Math.max(0, due), cover.sure.reduce((n, x) => n + x.v, 0));
    if (v <= 2) return null;
    const buy = cover.sure.sort((a, b) => b.v - a.v)[0];
    const c = this._wholes(expenses, true).find((x) => x.key === buy.key);
    return { id: l.id, title: l.title, over: true, amount: v / 100, name: buy.name, date: buy.date, fix: c ? { key: c.key, rev: c.whole.rev, share: c.whole.share, desc: c.desc } : null };
  }
  // compensé dans ce tricount depuis `from`, en centimes, sans les parts déjà notées pour elles-mêmes ; more : ce que ses achats couvrent
  _lost(l, entries, from, more) {
    const paid = new Set(entries.filter((e) => e.kind === 'refund' && this.marks[e.key]?.remoteId).map((e) => String(this.marks[e.key].remoteId)));
    const counted = entries.reduce((n, e) => { const m = this.marks[e.key]; return n + (e.date > from && m?.remoteId && !paid.has(String(m.remoteId)) && mine(e, l.me).kind === 'owed' ? cents(e.shares[l.me]) : 0); }, 0);
    // un remboursement laissé de côté (« Déjà compté ») a réglé des parts comptées : elles ne couvrent pas une compensation
    const left = entries.reduce((n, e) => n + (e.date > from && e.kind === 'refund' && e.payer === l.me && this.marks[e.key]?.status === 'ignored' ? cents(e.amount) : 0), 0);
    return lostOf({ me: l.me, entries }, from, { counted: Math.max(0, counted - left), ...more });
  }
  /**
   * Une part réglée sans virement, telle que l'écran la montre (id, amount) : ajoutée à Mes Dépenses (fields), ou « Ne pas la compter »
   * (fields null). Son id d'envoi vient de ce qui est réglé, jamais de la page : un second essai, d'ici ou d'un autre Cortex, ne
   * l'ajoute pas deux fois.
   */
  async lost(id, amount, fields = null) {
    const l = this.later() ? (await this.list({ fresh: Boolean(fields) })).later?.lost.find((x) => x.id === id && !x.over) : null; // un achat a pu y passer au prix entier
    if (!l || cents(l.amount) !== cents(amount)) throw fail('Ce montant a changé : recharge la liste.', 409);
    if (fields && l.hold) throw fail(`Réponds d'abord pour « ${l.hold.name} » : au prix entier, cette part y est déjà.`, 409);
    const back = this._one(id);
    if (back && !fields) return this.ignore(id);
    const sum = (cents(own(this.part().done, id) || 0) + cents(l.amount)) / 100;
    let r = { ok: true };
    if (fields) {
      const list = back?.list || this.tricount.status().lists.find((x) => x.id === id);
      const body = { ...fields, amount: String(l.amount), shared: false, myShare: null, sharedWith: '', note: `Tricount « ${l.title} »` };
      r = await this.spending.add(idOf(back ? id : `part:${id}:${cents(sum)}`), body, { noDebit: true, apart: this._refs(list) });
      if (back) this._mark(back.e, list.me, 'sent', String(r.expense.id));
    }
    if (!back) this._part({ done: { ...this.part().done, [id]: sum }, ...(fields ? { added: { ...this.part().added, [id]: localDay(this.now()) }, put: { ...this.part().put, [id]: [...(own(this.part().put, id) || []), String(r.expense.id)] } } : {}) });
    return r;
  }

  // chaque dépense d'un tricount dont l'utilisateur a dit qui il est, avec ce qu'elle est pour lui
  _all() {
    return this.tricount.status().lists.filter((l) => l.me).flatMap((list) => this.tricount.entries(list.id).map((e) => ({ e, list, for: mine(e, list.me), paid: e.payer === list.me })));
  }
  // une seule, sans refaire toutes les autres : elle se demande souvent ligne par ligne
  _one(key) {
    for (const list of this.tricount.status().lists) {
      const e = list.me && this.tricount.entries(list.id).find((x) => x.key === key);
      if (e) return { e, list, for: mine(e, list.me), paid: e.payer === list.me };
    }
    return null;
  }
  // les références des dépenses d'un tricount : deux lignes d'un tricount sont deux dépenses, même à parts égales
  _refs(list) { return new Set(this.tricount.entries(list.id).map((x) => typedRef(idOf(x.key)))); }
  _find(key) {
    const x = this._one(key);
    if (!x || x.for.kind === 'none') throw fail('Cette dépense a changé dans Tricount : recharge la liste.', 404);
    if (this.marks[key]) throw fail('Cette dépense est déjà traitée.', 409, { done: true });
    return x;
  }

  // une dépense → sa carte
  // remote : Mes Dépenses, pour la catégorie et « déjà là ou pas » ; à l'envoi, seul le genre de la carte compte
  _card({ e, list, for: f, paid }, categories = [], remote = { expenses: [] }, shops = null) {
    const nameOf = (uuid) => nameIn(list, uuid);
    const others = Object.keys(e.shares).filter((u) => u !== e.payer && e.shares[u]).map(nameOf).join(', ');
    const pick = pickCategory({ name: e.desc || '', text: HINT[e.category] || '', amount: f.amount }, { expenses: remote.expenses, categories: categories.map((c) => c.name), shops });
    const card = {
      key: e.key, from: 'tricount', mails: [], merchant: e.desc || 'Dépense Tricount', desc: (e.desc || 'Dépense Tricount').slice(0, 60), date: e.date, title: list.title, subject: `Tricount « ${list.title} »`,
      amount: f.amount, shared: f.kind === 'paid' && f.myShare != null, myShare: f.myShare, sharedWith: list.title.slice(0, 60),
      note: `Tricount « ${list.title} »`, category: pick.category, guessed: pick.from === 'usual' || (pick.from === 'shop' && !pick.sure), categoryWhy: pick.why, proof: proofOf({ amount: f.amount, date: e.date }, remote), maybe: [],
    };
    if (!paid) Object.assign(card, { subject: `Tricount « ${list.title} » · payée par ${nameOf(e.payer)}`, sharedWith: '' });
    if (f.kind === 'paid') return card;
    if (f.kind === 'owed') return { ...card, owed: true, alert: OWED };
    const said = [e.local && money(e.local.amount, e.local.currency), money(e.amount, e.currency)].filter(Boolean).join(', soit ');
    if (e.kind === 'refund' && !paid) return { ...card, apart: 'refund', alert: `${nameOf(e.payer)} t'a remboursé ${said} : rien à ajouter.`, noForm: true };
    if (e.kind === 'income') return { ...card, apart: 'income', alert: `Un revenu du groupe (${said}), pas une dépense : rien à ajouter.`, noForm: true };
    if (!paid) {
      const odd = {
        currency: `En devise étrangère (${said} en tout d'après Tricount) : tape ta part en euros.`,
        amounts: `Les montants de Tricount ne tombent pas juste (${said} en tout) : tape ta part.`,
        type: `Tricount donne un type de dépense que Cortex ne connaît pas (${said} en tout) : tape ta part.`,
      };
      return { ...card, apart: f.why, owed: true, alert: `${odd[f.why]} ${OWED}` };
    }
    const why = {
      refund: `Remboursement : tu as rendu ${said} à ${others || 'un membre'}. Si ta part est déjà comptée, l'ajouter la compterait deux fois.`,
      currency: `En devise étrangère (${said} d'après Tricount) : tape le montant débité par ta banque.`,
      amounts: `Les montants de Tricount ne tombent pas juste (${said}) : tape le montant débité.`,
      type: `Tricount donne un type de dépense que Cortex ne connaît pas (${said}) : tape le montant débité.`,
    };
    return { ...card, apart: f.why, alert: why[f.why] };
  }

  // l'accueil et le téléphone ; fresh : Mes Dépenses relu tout de suite ; all : aussi les dépenses de plus de deux mois
  async list({ fresh = false, all = false } = {}) {
    const st = this.tricount.status();
    const later = this.later();
    if (later && !this.part().since) this._part({}); // d'office : ce qui se règle à partir d'aujourd'hui
    const out = { ...st, part: this.part().when, partAsk: this.part().ask, later: null, others: [], linked: [], account: this.client.status(), cards: [], likely: [], apart: [], changes: this._changes(), ignored: this._ignored(), older: 0, categories: [], events: [], spent: {} };
    if (!st.lists.some((l) => l.me) || !out.account.connected) return out;
    const form = await this.spending.form({ fresh });
    if (form.error || !form.account.connected) return { ...out, account: form.account, error: form.error };
    Object.assign(out, { categories: form.categories, events: form.events, spent: form.spent });
    const remote = await this.spending._remote();
    const { expenses } = remote;
    out.readAt = remote.at;
    out.linked = this._linked(expenses);
    out.changes.push(...this._wholes(expenses).filter((x) => (all || x.whole.date >= localDay(this.now() - RECENT_DAYS * DAY)) && !out.changes.some((c) => c.key === x.key)));
    const sides = expenses.map((r) => ({ e: r, ref: refIn(r) }));
    const refs = new Map(st.lists.map((l) => [l.id, this._refs(l)]));
    const recent = localDay(this.now() - RECENT_DAYS * DAY);
    const shops = shopsOf(await this.spending.bank?.shops?.() || [], this._all().map((x) => ({ name: x.e.desc, amount: x.for.amount, date: x.e.date })));
    const paid = await this.paidParts?.() || new Map();
    const { added } = this.part();
    const hidden = [];
    const maybes = new Map(); // ses achats sans dépense reliée → celles qui y ressemblent (`_cover`)
    for (const x of this._all()) {
      const m = this.marks[x.e.key];
      if (x.for.kind === 'none' || (m && (!later || !x.paid || m.remoteId))) continue;
      const ref = typedRef(idOf(x.e.key));
      const buy = { key: ref, ref, marks: [], merchant: x.e.desc, domain: '', amount: x.for.amount, date: x.e.date };
      const near = compare([buy], sides.filter((r) => !r.ref || r.ref === ref || !refs.get(x.list.id).has(r.ref)).map((r) => r.e), {}, x.for.amount == null ? null : { key: ref, amount: x.for.amount, date: x.e.date, myShare: x.for.myShare });
      const like = near.of.get(ref)?.maybe || [];
      const none = x.for.kind === 'paid' && x.for.myShare === 0 && !like.some((r) => !r.priceOnly && r.myShare !== 0); // tout pour les autres
      if (x.paid) maybes.set(x.e.key, none ? [] : like);
      if (m) continue;
      if (near.sent.get(ref)) { this._mark(x.e, x.list.me, 'sent', String(near.sent.get(ref).id)); continue; } // envoyée par un autre Cortex
      if (later && (x.e.kind === 'refund' || (!x.paid && x.e.kind !== 'income'))) { hidden.push({ ...x, maybe: near.of.get(ref).maybe.length > 0 }); continue; }
      if (none) { out.others.push({ key: x.e.key, name: x.e.desc || 'Dépense Tricount', title: x.list.title, date: x.e.date, amount: x.for.amount, to: Object.keys(x.e.shares).filter((u) => x.e.shares[u]).map((u) => nameIn(x.list, u)).join(', ') }); continue; }
      const card = this._card(x, form.categories, remote, shops);
      if (x.e.date < recent) { if (!all) { out.older++; continue; } card.old = true; }
      // sans montant, la ressemblance se cherche à l'envoi, avec ce qui est tapé
      card.maybe = card.amount == null ? [] : near.of.get(ref).maybe.slice(0, MAX_SHOWN);
      const by = !card.apart && !card.maybe.length && paid.get(x.e.key);
      if (by?.over) Object.assign(card, { apart: 'advance', alert: `Peut-être déjà dans ton virement à ${by.who} du ${dayFr(by.date)} (${money(by.amount, 'EUR')}). Il dépasse de ${money(by.over, 'EUR')} ton remboursement noté dans « ${by.title} » : juste la part des autres ici. Si c'est ça, l'ajouter la compterait deux fois.` });
      else if (by && card.owed) Object.assign(card, { apart: 'settled', alert: `Ton remboursement à ${by.who} (${money(by.amount, 'EUR')}), le ${dayFr(by.date)}, est déjà dans tes dépenses${by.sure ? ' et règle' : '. Il règle peut-être'} cette part. L'ajouter la compterait deux fois.` });
      else if (card.owed && !card.apart && own(added, x.list.id) >= x.e.date) Object.assign(card, { apart: 'settled', alert: `Le ${dayFr(own(added, x.list.id))}, tu as ajouté ta part réglée sans virement dans ce Tricount. Celle-ci y est peut-être déjà : regarde avant.` });
      (card.apart ? out.apart : card.maybe.length ? out.likely : out.cards).push(card);
    }
    if (later) out.later = await this._later(hidden, { expenses, categories: form.categories.map((c) => c.name).filter((c) => !isIncome(c)), shops, near: maybes, wholes: out.changes.filter((c) => c.whole) });
    const twice = new Set((out.later?.lost || []).map((x) => x.fix?.key)); // dite là, avec la même correction
    out.changes = out.changes.filter((c) => !c.whole || !twice.has(c.key));
    for (const k of ['cards', 'likely', 'apart', 'others']) out[k].sort((a, b) => b.date.localeCompare(a.date));
    out.others = out.others.slice(0, MAX_LATER);
    return out;
  }

  /** Ce que ses parts attendent encore, pour l'assistant (lib/money-answer.js) : { owe, rows: [{ name, date, amount }] } ; null : elles comptent tout de suite */
  waiting() {
    if (!this.later()) return null;
    const { added } = this.part();
    const lists = this.tricount.status().lists.filter((l) => l.me);
    const states = lists.map((l) => stateAt({ me: l.me, entries: this.tricount.entries(l.id) }));
    return {
      owe: states.some((s) => !s) ? null : states.reduce((n, s) => n + s.owe, 0) / 100,
      // plus rien à rembourser dans ce tricount : ces parts n'attendent pas un virement
      rows: this._all().filter((x) => states[lists.findIndex((l) => l.id === x.list.id)]?.owe !== 0 && x.for.kind === 'owed' && !this.marks[x.e.key] && !(own(added, x.list.id) >= x.e.date)).map((x) => ({ name: x.e.desc || '', date: x.e.date, amount: x.for.amount })),
    };
  }

  /** La catégorie que montre la carte de cette ligne, ou null (lib/groups.js) */
  async categoryOf(key) {
    const l = await this.list({ all: true });
    const c = [...l.cards, ...l.likely, ...l.apart].find((x) => x.key === key);
    return c?.category ? { category: c.category, guessed: c.guessed } : null;
  }

  // ignorées depuis moins d'un mois, tant qu'elles sont encore dans un tricount branché
  _ignored() {
    const since = this.now() - IGNORED_DAYS * DAY;
    return this._all().filter((x) => this.marks[x.e.key]?.status === 'ignored' && this.marks[x.e.key].at > since)
      .map((x) => ({ key: x.e.key, from: 'tricount', merchant: x.e.desc || 'Dépense Tricount', amount: x.for.amount ?? null, date: x.e.date, at: this.marks[x.e.key].at }))
      .sort((a, b) => b.at - a.at).slice(0, MAX_IGNORED);
  }
  // un lien que l'utilisateur a fait par « Oui, la même » : ni un envoi, ni un rangement tout seul, ni un paiement parti de la banque
  _own(key) { const m = own(this.marks, key); return m?.status === 'same' && m.remoteId && !m.auto && !m.written && !m.bank ? m : null; }
  _linked(expenses) {
    const since = this.now() - LINKED_DAYS * DAY;
    const byId = new Map(expenses.map((r) => [String(r.id), r]));
    return this._all().filter((x) => this._own(x.e.key)?.at > since).map((x) => {
      const m = this.marks[x.e.key];
      const r = byId.get(String(m.remoteId));
      return { key: x.e.key, name: x.e.desc || 'Dépense Tricount', title: x.list.title, amount: x.for.amount ?? null, date: x.e.date, at: m.at, to: r ? { desc: String(r.desc || ''), amount: Number(r.amount), date: String(r.date).slice(0, 10) } : null };
    }).sort((a, b) => b.at - a.at || a.date.localeCompare(b.date) || a.key.localeCompare(b.key)).slice(0, MAX_LATER);
  }
  // ce qui a bougé dans Tricount depuis que la dépense est dans Mes Dépenses
  _changes() {
    const out = [];
    for (const list of this.tricount.status().lists) {
      if (!list.me) continue;
      const now = new Map(this.tricount.entries(list.id).filter((e) => e.active).map((e) => [e.key, e]));
      for (const [key, m] of Object.entries(this.marks)) {
        if (m.status === 'ignored' || !m.snap || (m.written && !m.remoteId) || !key.startsWith(list.id + ':')) continue; // pas dans Mes Dépenses : rien à y corriger
        const e = now.get(key);
        const snap = e ? snapOf(e, list.me) : null;
        if (snap ? sameSnap(m.snap, snap) : m.gone) continue;
        out.push({ key, title: list.title, desc: m.desc, was: m.snap, now: snap });
      }
    }
    return out;
  }
  // dite « la même » qu'une dépense comptée au prix entier, alors que le tricount donne une part plus petite
  // all : aussi celles que Cortex a envoyées, ou qu'il a dit de laisser (`_twice`)
  _wholes(expenses, all = false) {
    const byId = new Map(expenses.map((r) => [String(r.id), r]));
    return this._all().flatMap((x) => {
      const { e, list } = x;
      const m = this.marks[e.key];
      const r = (all ? m?.remoteId : m?.status === 'same' && (!m.auto || m.asked) && !m.whole) && byId.get(m.remoteId);
      const share = r ? this._shareLeft(x, r, expenses) : null;
      return share == null ? [] : [{ key: e.key, title: list.title, desc: String(r.desc || m.desc), line: e.desc || 'Dépense Tricount', lineDate: e.date, mine: Boolean(this._own(e.key)), whole: { id: String(r.id), rev: shown(r).rev, amount: Number(r.amount), share, date: String(r.date).slice(0, 10), ...(resemble(factsOf({ merchant: e.desc, amount: x.for.amount, date: e.date }), sideOf(r))?.priceOnly !== false ? { priceOnly: true } : {}) } }];
    });
  }
  // sa part d'après le tricount, si cette dépense (r) est notée au prix entier ; null : rien à corriger
  _shareLeft({ e, list, for: f }, r, expenses) {
    if (!e.active || f.kind !== 'paid' || f.myShare == null || r.myShare != null || isIncome(r.category) || INSIDE.test(r.category || '')) return null;
    const others = cents(f.amount) - cents(f.myShare);
    if (others <= 0 || Math.abs(cents(r.amount) - cents(f.amount)) > 2) return null;
    const day = String(r.date).slice(0, 10);
    // l'argent rendu est noté en « Revenus » : le total est déjà juste
    const names = firstWords(list.members.filter((x) => x.uuid !== list.me).map((x) => x.name));
    if (expenses.some((x) => isIncome(x.category) && !isRefund(x.category) && String(x.date).slice(0, 10) >= day && cents(x.amount) <= others + 2 && says(x, names))) return null;
    return f.myShare;
  }
  /** Un lot (lib/spend-lots.js), avant le clic : cette dépense est-elle au prix entier ? → sa part, ou null */
  shareLeft(key, r, expenses) { const x = this._one(key); return x ? this._shareLeft(x, r, expenses) : null; }
  /** Rangée d'un clic en sachant qu'elle est au prix entier : « Corriger ma part » se propose, comme après « C'est la même » */
  askShare(keys) {
    for (const k of keys) if (this.isSettled(k)) this.marks[k].asked = true;
    this._save();
  }
  /** « Corriger ma part » : la dépense garde son montant, sa part devient celle du tricount. rev : ce que la carte montrait */
  async fix(key, rev, book) {
    const c = this._wholes((await this.spending._remote(true)).expenses, true).find((x) => x.key === key);
    if (!c || c.whole.rev !== rev) throw fail('Cette dépense a changé entre-temps : regarde de nouveau.', 409);
    const r = await book.edit(c.whole.id, { base: rev, set: { myShare: String(c.whole.share), sharedWith: c.title.slice(0, 60) } });
    return { ok: true, expense: r.expense };
  }
  /** « Laisser au prix entier » : plus demandé */
  keepWhole(key) {
    if (!Object.hasOwn(this.marks, key)) throw fail('Cette dépense a changé dans Tricount : recharge la liste.', 404);
    this.marks[key].whole = true;
    this._save();
    return { ok: true };
  }
  /** Son paiement est parti avec sa part, depuis la carte de la banque : plus rien à demander ici */
  counted(key, remoteId) {
    const m = Object.hasOwn(this.marks, key) ? this.marks[key] : null;
    const x = remoteId && this._one(key);
    if (!x || (m && (m.remoteId || !m.written))) return;
    this._mark(x.e, x.list.me, 'same', String(remoteId));
    this.marks[key][m ? 'written' : 'bank'] = true;
    this._save();
  }
  /** Cette dépense vient d'être retirée (lib/spend-undo.js) : ses lignes ne se disent plus « déjà dans Mes Dépenses » */
  uncount(remoteId) {
    const mine = Object.entries(this.marks).filter(([, m]) => m.status === 'same' && m.remoteId != null && String(m.remoteId) === String(remoteId));
    for (const [key, m] of mine) if (m.written) m.remoteId = null; else delete this.marks[key];
    if (mine.length) this._save();
  }
  // « Vu » : l'utilisateur a corrigé Mes Dépenses, ou laisse ainsi
  seen(key) {
    const c = this._changes().find((x) => x.key === key);
    if (c?.now) Object.assign(this.marks[key], { snap: c.now, gone: false });
    else if (c) this.marks[key].gone = true;
    this._save();
    return { ok: true };
  }

  // « Ajouter à Mes Dépenses » : le clic sur la carte
  async send(key, fields = {}) {
    const x = this._find(key);
    const card = this._card(x);
    if (card.noForm) throw fail('Cette dépense ne s\'ajoute pas depuis Tricount.', 400);
    // le payeur a changé depuis que la carte est à l'écran : son montant n'est plus le bon (total ou part)
    if (Boolean(fields.owed) !== Boolean(card.owed)) throw fail('Cette dépense a changé dans Tricount : recharge la liste.', 409);
    // la mention de la note est décidée ici, jamais par le texte de la carte ni par le titre du tricount
    const apart = this._refs(x.list);
    const r = card.owed ? await this.spending.add(idOf(key), { ...fields, shared: false, myShare: null, sharedWith: '' }, { noDebit: true, apart })
      : await this.spending.add(idOf(key), { ...fields, note: withoutNoDebit(fields.note) }, { apart });
    this._mark(x.e, x.list.me, 'sent', String(r.expense.id));
    return r;
  }
  /** « Annuler » juste après « Ajouter » (lib/spend-undo.js) : sa dépense vient d'être retirée, la carte attend de nouveau */
  unsend(key, id) {
    const m = Object.hasOwn(this.marks, key) ? this.marks[key] : null;
    if (m?.status === 'sent' && String(m.remoteId) === String(id)) { delete this.marks[key]; this._save(); }
    this.spending.unsendRef(typedRef(idOf(key)), id);
    return { ok: true };
  }
  // une clé, ou plusieurs : celles qui attendent encore
  ignore(keys) {
    let ignored = 0;
    this.together(() => {
      for (const key of [].concat(keys)) {
        let x;
        try { x = this._find(key); } catch (e) { if (Array.isArray(keys)) continue; throw e; }
        if (this.spending.busy.has(typedRef(idOf(key)))) continue; // en train de partir
        this._mark(x.e, x.list.me, 'ignored');
        ignored++;
      }
    });
    return { ok: true, ignored };
  }
  shown(key) { const x = this._find(key); return { amount: x.for.amount ?? null, date: x.e.date }; }
  wasSent(key) { return Object.hasOwn(this.marks, key) && this.marks[key].status === 'sent'; }
  // « Remettre » : une carte ignorée revient (jamais une envoyée)
  undoIgnore(keys) {
    for (const key of [].concat(keys)) if (Object.hasOwn(this.marks, key) && this.marks[key].status === 'ignored') delete this.marks[key];
    this._save();
    return { ok: true };
  }
  wasIgnored(key) { return Object.hasOwn(this.marks, key) && this.marks[key].status === 'ignored'; }
  /** Encore dans un tricount, et sans réponse */
  waits(key) { return !Object.hasOwn(this.marks, key) && Boolean(this.nameOf(key)); }
  /** Son nom, si elle est encore dans un tricount ; null sinon */
  nameOf(key) { const x = this._one(key); return x && x.for.kind !== 'none' ? x.e.desc || 'Dépense Tricount' : null; }
  // ---------- rangées toutes seules (lib/spend-settle.js) ----------
  on() { return this.tricount.status().lists.some((l) => l.me); }
  // tous ses achats ; open : payé par l'utilisateur (une part due n'a pas de débit), et attend une réponse
  purchases() {
    return this._all().filter((x) => x.for.kind !== 'none').map((x) => ({
      key: x.e.key, ref: typedRef(idOf(x.e.key)), marks: [], merchant: x.e.desc, domain: '', amount: x.for.amount ?? null, date: x.e.date,
      remoteId: this.marks[x.e.key]?.remoteId || null, open: x.for.kind === 'paid' && !this.marks[x.e.key] && !this.back[x.e.key],
    }));
  }
  markSettled(key, remoteId) {
    const x = this._find(key);
    this._mark(x.e, x.list.me, 'same', remoteId);
    Object.assign(this.marks[key], { auto: true, amount: x.for.amount });
    this._save();
  }
  settled() {
    return Object.entries(this.marks).filter(([, m]) => m.auto && !m.seen).map(([key, m]) => ({ key, merchant: m.desc || 'Dépense Tricount', amount: m.amount, date: m.snap.date, at: m.at }));
  }
  isSettled(key) { return Object.hasOwn(this.marks, key) && this.marks[key].auto === true; }
  unsettle(key, { again = false } = {}) {
    if (!Object.hasOwn(this.marks, key) || !this.marks[key].auto) return false;
    delete this.marks[key];
    if (!again) this.back[key] = this.now();
    this._save();
    return true;
  }
  settledAmong(keys) { return new Set(keys.filter((k) => this.isSettled(k))); }
  keepCards(keys) { for (const k of keys) this.back[k] = this.now(); if (keys.length) this._save(); } // décochées dans un lot : elles ne se rangent plus toutes seules
  seenSettled() {
    if (!this.settled().length) return;
    for (const m of Object.values(this.marks)) if (m.auto) m.seen = true;
    this._save();
  }

  // « C'est la même » : relue d'abord dans Mes Dépenses
  async same(key, remoteId) {
    this._find(key);
    const remote = await this.spending._remote(true);
    const r = remote.expenses.find((y) => String(y.id) === String(remoteId || ''));
    if (!r) throw fail('Cette dépense n\'est plus dans Mes Dépenses : la carte reste, tu peux l\'ajouter.', 409);
    const x = this._find(key);
    this._mark(x.e, x.list.me, 'same', String(r.id));
    return { ok: true, whole: this._wholes(remote.expenses).some((y) => y.key === key) };
  }
  /** « Ce n'est pas la même » : le lien s'en va, la carte revient et ne se range plus toute seule. Rien n'est écrit dans Mes Dépenses ;
   *  left : la dépense dont la part était devenue celle du tricount (`fix`), à remettre à la main */
  async unsame(key) {
    const gone = () => fail('Ce lien a changé : recharge la liste.', 409);
    const m = this._own(key);
    if (!m) throw gone();
    const x = this._one(key);
    const r = await this.spending._remote().then((b) => b.expenses.find((y) => String(y.id) === String(m.remoteId)), () => null);
    if (this._own(key) !== m) throw gone();
    delete this.marks[key];
    this.back[key] = this.now();
    this._save();
    const fixed = r && r.myShare != null && x?.for.myShare != null && cents(r.myShare) === cents(x.for.myShare) && r.sharedWith === x.list.title.slice(0, 60);
    return { ok: true, left: fixed ? { desc: String(r.desc || ''), share: Number(r.myShare) } : null };
  }
}

module.exports = { TricountCards, idOf, HINT };
