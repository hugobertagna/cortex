// Les cartes des opérations de la banque, dans « À valider » : une opération = une carte, reconnue par sa référence. Le
// croisement avec les mails et l'agenda est dans lib/bank-cards.js ; le nom, la catégorie, « déjà là » et l'ajout viennent
// de Mes Dépenses (lib/bank-app.js) ; les opérations, de lib/bank.js (status(), operations() ; états : LINKED), qui seul
// parle à la banque. Verrouillée après un redémarrage du serveur : comme une panne, les mails pris par une opération le restent.
// - Rien ne part sans le clic de l'utilisateur. Jamais deux fois : l'envoi est écrit ici avant de partir, et après une
//   réponse perdue le même ajout est refait : Mes Dépenses n'a jamais deux dépenses pour une référence.
// - Deux achats identiques ne sont jamais pris pour une seule dépense de l'appli : toutes les opérations sont vérifiées
//   ensemble, et une dépense déjà rapprochée d'une autre opération devient une question.
// - Montant et date viennent de la banque, jamais de l'écran.
// - Une fois la banque reliée, et Mes Dépenses capable de répondre, un mail d'achat ne fait plus une carte à lui seul :
//   `mails` dit à lib/spending.js lesquels sont pris par une opération, attendent leur débit, ou ne sont pas sur le compte.
// - L'argent déjà reçu des autres (`received`) réduit sa part, jamais deux fois : une rentrée utilisée est marquée `used` avant
//   l'envoi et ne redevient pas un revenu. Déjà notée dans Mes Dépenses : refusée, sauf en « Remboursements reçus » (`isRefund`), que
//   le budget ne compte pas ; elle garde alors sa marque (sa dépense de l'appli), avec `for` en plus = la dépense qu'elle réduit.
// - `rows` de `list` : toutes les opérations gardées, pour « Mon compte », avec leur état (`_row`). Mes Dépenses muette : `unchecked`
//   (« pas vérifié »), jamais « à ajouter ». Une dépense supprimée dans l'appli est dite (`gone`), reproposée au clic (`again`).
// - `waiting` de `list` : les opérations en cours, à lire seulement. Jusqu'au débit, tout peut changer (référence, libellé, date,
//   montant), et Mes Dépenses refuse de relier un débit à une dépense d'un autre montant : ajoutée avant, elle pourrait être
//   comptée deux fois. Donc ni bouton, ni carte, ni total, et rien n'en part à Mes Dépenses : la carte vient avec le débit.
// - « C'était quoi ? » (`explain`, lib/spend-said.js) : lu ici, rien n'est écrit ; une dépense expliquée ainsi est marquée `said`
//   (la phrase, elle, n'est que dans Mes Dépenses) : ni son nom ni sa catégorie ne deviennent ceux de toute la personne.
// - `hintFor(op)` (lib/groups.js, branché par server.js ; sans lui, rien) : le groupe et la part, une proposition seulement.
// - Une dépense déjà là n'est jamais reliée en silence : `link` de `list` dit les paires sûres et celles à regarder (bankPairs de
//   lib/spend-settle.js) ; `linkSome` relie celles que l'utilisateur a laissées cochées, après LINK_WAIT_MS où rien n'est parti
//   (Mes Dépenses ne sait pas défaire un lien), chacune revérifiée juste avant. « Ce n'est pas la même » (`notSame`) : retenu.
// `bank-cards.json` des données locales, chiffré en entier par lib/secrets.js : références traitées et mails choisis, ni
// libellé ni montant (seulement ta part, le temps qu'un envoi soit confirmé). Jamais une opération dans le journal ni dans le dossier de notes ; l'assistant
// n'en lit que ce que lib/money-answer.js laisse passer, si l'utilisateur l'a permis.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { explain } = require('./spend-said');
const { pickCategory, mainCategory, shopsOf, proofOf, shareOf, isRefund, isIncome, INCOME, INSIDE } = require('./spend-sense');
const { bankPairs, TWIN_DAYS } = require('./spend-settle');
const { readOperations, factsOfOp, dayOf, readable, mirrored, match, choices, mailState, agenda, addDays, NEAR_EVENT_DAYS } = require('./bank-cards');
const { BankApp } = require('./bank-app');
const { cleanExpense, noteOf, sideOf, sameShop, compact, NO_DEBIT, dayDiff } = require('./spending');
const { eventsBetween } = require('./items');
const { readAmount: readTyped } = require('../public/spend-parse.js');
const schoolLib = require('./school');

const DAY = 864e5;
const RECENT_DAYS = 60; // comme les cartes des mails : le reste au clic
const IGNORED_DAYS = 30;
const MAX_IGNORED = 20;
const MAX_REFS = 500;
const FRESH_MS = 2 * 60e3;
const WAITING_MS = 2 * DAY; // lues il y a plus longtemps : débitées ou annulées depuis, on n'en sait plus rien
const GOT_BEFORE = 180; // l'argent des autres : reçu jusqu'à six mois avant (un acompte), un mois après
const GOT_AFTER = 31;
const MAX_GOT = 30;
const LINK_SAY_MS = 1500;
const LINK_WAIT_MS = 10e3; // « Annuler » : rien n'est encore parti
const NO_BANK = { status: async () => ({ installed: false, state: 'absent' }), operations: async () => [], waiting: async () => [] };
const LINKED = ['ok', 'renew', 'expired']; // un accord fini : les opérations déjà lues restent lisibles
const SHUT = 'Ta banque est verrouillée (le serveur a redémarré) : tape ton mot de passe Cortex dans « Banque ».';
const EXPIRED = 'Ta banque n\'est plus reliée : l\'accord est fini. Relie-la de nouveau dans Réglages, « Banque », pour voir les nouvelles opérations.';
const UNSURE = 'Mes Dépenses n\'a pas confirmé : la dépense est peut-être partie. Réessaie : elle ne peut pas y être deux fois.';
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const empty = () => ({ v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {}, asked: {} }); // apart : dépenses de l'appli dites autres, par opération ; asked : payée pour d'autres, à ajouter quand même
const NOTED = ['sent', 'same', 'there']; // une marque qui dit : elle a sa dépense dans Mes Dépenses
const WHY = ['inside', 'refund', 'twice', 'settled']; // une opération mise de côté : pourquoi ; settled : un remboursement déjà compté dans ses parts
// une rentrée va avec un revenu ou un remboursement noté, un paiement avec une dépense ; un virement interne, avec les deux
const goes = (e, income) => INSIDE.test(e.category || '') || isIncome(e.category) === income;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
// Mes Dépenses ne connaît pas ce marchand : elle rend le libellé collé (sans civilité, coupé à 60). Un nom que l'utilisateur
// a déjà choisi pour ce libellé est autre chose, et reste.
const letters = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ\d]/g, '').toLowerCase().replace(/^virement (?:à|a|de|d') ?/, '').replace(/[^a-z]/g, '');
const isRaw = (name, label) => { const n = letters(name); const r = readable(label); const whole = letters(r.name.replace(/^Virement (?:à|de|d') ?/, '') + r.memo); return !n || n === whole || (n.length > 40 && whole.startsWith(n)); };

// un achat par carte ou un prélèvement (le nom d'une boutique), un virement (celui d'une personne), ou autre chose
const formOf = (label) => (/^\s*(?:achat|paiement|carte|cb|pr[ée]l[èe]vement|prlv)\b/i.test(label) ? 'shop' : /^\s*virement\b/i.test(label) ? 'transfer' : 'other');

// un virement vers sa propre épargne, d'après le libellé
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PUT_ASIDE = /epargne|livret|placement/; // une catégorie à lui pour ça : rien à demander
const SAVINGS = /\b(?:livrets?|ldds?|lep|pel|cel|epargne|assurance[ -]vie)\b/;
const saves = (o) => o.amount < 0 && formOf(o.label) === 'transfer' && SAVINGS.test(fold(o.label));

/** Les événements de l'agenda qui disent où l'on était : ni cours, ni vacances, ni agenda des jours fériés. */
function outings(vault, accounts, from, to) {
  const skip = new Set([...schoolLib.timetableIds(accounts), ...accounts.filter((a) => a.zone).map((a) => a.id)]);
  try { return eventsBetween(vault, from, to).filter((e) => !skip.has(vault.items.get(e.id)?.source) && !/f[ée]ri[ée]s?\b|holidays/i.test(e.calendar || '')); } catch { return []; }
}

// ce qui demande de regarder la carte avant d'ajouter ; null : la ligne s'ajoute d'un clic
function decide(card) {
  if (card.retry) return 'retry';
  if (card.maybe.length) return 'maybe';
  const h = card.hint;
  if (h) return h.rival && !h.first ? h.rival : 'part'; // les deux sont possibles : une seule question, la plus sûre
  if (!card.income && card.suggest) return 'part'; // une vraie dépense, même payée avec son épargne le jour même
  return facing(card) || (card.categoryFrom === 'usual' && !card.income ? 'category' : null); // aucune raison de la choisir : à regarder
}
// le même montant dans l'autre sens : 'mirror' (achat rendu), 'inside' (virement entre ses comptes), ou null
function facing(card) {
  const m = card.bank.mirror;
  const open = !card.picked && !INSIDE.test(card.category); // ni déjà répondu, ni déjà rangée là
  if (m?.back) { if (card.income || m.state !== 'ignored') return 'mirror'; } // sa rentrée est déjà ignorée : il a répondu
  // le même montant parti le même jour : sans doute un virement entre ses comptes. Le paiement, lui, reste une dépense à ajouter
  else if (m && card.income && open) return 'inside';
  // l'autre moitié : un virement (jamais un achat, même payé avec son épargne), après son « Oui » sur la rentrée ou vers un livret
  else if (!card.income && open && card.bank.wire && (m?.inside || card.bank.saves) && !PUT_ASIDE.test(fold(card.category))) return 'inside';
  return null;
}
// son argent, ou un partage ? Les deux : rien n'est proposé d'avance. L'ami nommé ou la ligne exacte passe devant un simple
// miroir ; un achat rendu, un livret nommé ou son « Oui » sur l'autre moitié passent devant le partage
function weigh(card) {
  const h = card.hint;
  const rival = h && facing(card);
  if (rival) Object.assign(h, { rival, first: rival === 'inside' && Boolean(h.refund?.skip) && (h.sure || h.kind === 'friend'), sure: false, why: '' });
}

// payée en entier pour quelqu'un d'autre, sans doute possible (`others` de lib/groups.js) : sa part est de 0, il n'y a rien à demander
const paidForOthers = (card) => Boolean(card.hint?.others && card.hint.sure && !card.retry && !card.picked && !card.maybe.length && !card.bank.mail.maybe.length); // quel mail va avec : sa carte le demande encore

const TRIED_MS = 10 * 60e3; // un envoi sans réponse, retrouvé après : encore celui de ce clic

// l'opération et la dépense qui lui ressemble n'ont ni un mot commun ni le même jour (`priceOnly` de lib/spending.js)
const onlyPrice = (o, name, like) => String(like.date).slice(0, 10) !== dayOf(o) && !sameShop(factsOfOp(o), sideOf(like)) && !(name && compact(name) === compact(like.desc));

class BankBox {
  // events(from, to) : l'agenda, déjà sans les cours ni les fériés
  // onChange() : « Relier » a avancé
  constructor({ dir, bank = NO_BANK, spending, client, events = () => [], onChange = () => {}, now = Date.now, linkWaitMs = LINK_WAIT_MS }) {
    Object.assign(this, { dir, bank, spending, client, events, onChange, now, linkWaitMs });
    this.hintFor = null; // (op) → null ou { id, kind, sure, name, people, total, myShare, already, part, refund: { name, skip }, why } : son groupe, sa ligne de Tricount, ou l'ami qui rend
    this.joinGroup = null; // (id, op, { out, does }) : partie avec l'indice de ce groupe ; out, does : un remboursement noté dans un Tricount
    this.leaveGroup = null; // (op, ce que joinGroup avait rendu) : remis à ajouter
    this.tried = new Map(); // référence → { at, ids } : les dépenses d'avant son premier envoi sans réponse ; en mémoire, comme « Annuler »
    this.twinOf = null; // (ref) → le nom de la carte de Tricount derrière laquelle cette ligne est rangée, ou null (lib/spend-lots.js)
    this.linking = null; // le dernier « Relier » (linkSome), en mémoire seulement : Cortex arrêté, rien ne repart seul
    this.app = new BankApp(client);
    this.file = path.join(dir, 'bank-cards.json');
    this.state = null;
    this.cache = null; // { key, asked, error, at } : la dernière réponse de Mes Dépenses (_check)
    this.busy = new Set();
    this.saving = Promise.resolve();
  }
  /** → { connected, error, expired, shut }. Service muet ou verrouillé (shut) : reliée si elle l'a déjà été, avec l'erreur */
  async link() {
    const s = await Promise.resolve().then(() => this.bank.status()).catch((e) => ({ installed: true, state: 'down', error: e }));
    if (LINKED.includes(s.state)) return { connected: true, expired: s.state === 'expired', lastRead: s.lastRead || null, read: { at: s.lastRead || null, left: s.state === 'expired' ? 0 : s.readsLeft ?? null, until: s.until || null, renew: s.state === 'renew' }, error: s.state === 'expired' ? EXPIRED : s.error?.message || null };
    if (s.state !== 'down' && s.state !== 'locked') return { connected: false };
    const was = await this._load().then((x) => x.ready, () => false);
    return { connected: was, shut: true, locked: s.state === 'locked', error: s.state === 'locked' ? SHUT : s.error?.message || 'Le service de la banque ne répond pas.' };
  }

  // ---------- ce que Cortex garde ----------
  async _load() {
    if (this.state) return this.state;
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail('Ce que Cortex sait de tes opérations ne se lit pas.', 500); }
    let s = null;
    if (raw != null) {
      const clear = await secrets.unprotect(raw); // verrouillé : l'erreur le dit, rien n'est proposé
      try { s = JSON.parse(clear); } catch { fs.renameSync(this.file, this.file + '.abime'); } // ce qui est parti se retrouve par sa référence dans Mes Dépenses
    }
    if (!this.state) this.state = { ...empty(), ...s }; // une autre lecture a pu finir avant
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
  async _mark(ref, status, more = {}) {
    const m = { status, at: this.now(), ...more };
    this.state.marks[ref] = m;
    await this._save();
    return m;
  }

  // ---------- ce que l'on sait maintenant ----------
  async _ops() {
    const { ops } = readOperations(await this.bank.operations());
    this.bought = null; // les achats des mails, relus une fois par liste
    this.names = new Map(ops.map((o) => [o.ref, readable(o.label).name]));
    // ce que l'assistant a le droit d'en lire (lib/money-answer.js) : le nom d'une boutique ; d'un virement, ce qu'en laisse lib/private-names.js
    this.forms = new Map(ops.map((o) => [o.ref, formOf(o.label)]));
    this.labels = new Map(ops.map((o) => [o.ref, o.label]));
    return ops;
  }
  // les opérations en cours, de la dernière lecture (_line, sans référence ni état)
  async _waiting({ expired, lastRead }) {
    if (expired || !lastRead || this.now() - lastRead >= WAITING_MS) return [];
    return (await this.bank.waiting()).map(({ label, amount, on }) => { const { name, memo } = readable(label); return { name, memo, amount: Math.abs(amount), income: amount > 0, date: on }; });
  }
  _match(ops, purchases) {
    const { marks, links } = this.state;
    return match(ops, purchases, { links, done: new Set(ops.filter((o) => own(marks, o.ref) && marks[o.ref].status !== 'unsure').map((o) => o.ref)) });
  }
  // Ce que Mes Dépenses dit de chaque opération. Le demander lui envoie libellés, montants et dates (docs/banque/SECURITE.md) :
  // jamais redemandé tant que ni la banque ni Mes Dépenses n'ont changé, une fois pour deux écrans ouverts ensemble, et
  // après un échec au plus toutes les deux minutes. fresh : le clic de l'utilisateur
  // ops : toute la lecture, même ce qui est traité ; open : ce qui attend une réponse
  async _check(ops, open, fresh = false) {
    if (!open.length) return new Map();
    const key = crypto.createHash('sha256').update(JSON.stringify([ops, this.spending.cache?.expenses, this.spending.cache?.categories])).digest('hex');
    if (fresh || this.cache?.key !== key) this.cache = { key };
    const { cache } = this;
    if (cache.error && this.now() - cache.at > FRESH_MS) cache.error = cache.asked = null;
    cache.asked ||= this.app.check([...ops].sort((a, b) => dayOf(b).localeCompare(dayOf(a)))).catch((e) => { cache.error = e; cache.at = this.now(); });
    const by = await cache.asked;
    if (!by) throw cache.error;
    return by;
  }
  _forget() { this.cache = null; }
  // chaque marchand du compte, avec ce que Mes Dépenses en sait
  _shops(ops, known) {
    return ops.filter((o) => o.amount < 0).flatMap((o) => {
      const read = readable(o.label);
      const x = known.get(o.ref);
      return read.person ? [] : [{ name: x?.sure && x.name ? x.name : read.name, amount: Math.abs(o.amount), date: dayOf(o), category: x?.category || '', sure: Boolean(x?.sure), where: 'sur ton compte' }];
    });
  }
  /** Les mêmes, pour les cartes des mails et de Tricount (shopsOf de lib/spend-sense.js) ; vide si la banque ou l'appli se tait */
  async shops() {
    try {
      const link = await this.link();
      if (!link.connected || link.shut) return [];
      const { marks } = await this._load();
      const ops = await this._ops();
      return this._shops(ops, await this._check(ops, [...ops.filter((o) => !own(marks, o.ref) || marks[o.ref].status === 'unsure'), ...this._loose(ops)]));
    } catch { return []; }
  }

  /** L'accueil et le téléphone. there : combien sont déjà dans Mes Dépenses, dites en une ligne ; rows : tout le compte.
   *  brief : les cartes seulement, sans les groupes (donc avec celles payées pour d'autres) */
  async list({ fresh = false, all = false, brief = false } = {}) {
    const link = await this.link();
    const out = { connected: link.connected, account: this.client.status(), cards: [], likely: [], income: [], ignored: [], rows: [], waiting: [], there: 0, older: 0, oldRows: 0, categories: [], events: [], spent: {}, canPhoto: Boolean(this.spending.attachmentBytes) };
    if (!out.connected) return { connected: false, cards: [], likely: [], income: [], ignored: [], there: 0, older: 0 };
    if (link.error) out.bankError = link.error;
    if (link.shut) Object.assign(out, { shut: true, locked: link.locked });
    if (link.read) out.read = link.read;
    if (link.shut || (!out.account.connected && brief)) return out;
    const recent = localDay(this.now() - RECENT_DAYS * DAY);
    let ops = [];
    // book, face, cards : ce que l'on sait de plus quand Mes Dépenses a répondu
    const rows = (book = null, face = new Map(), cards = new Map()) => {
      if (brief) return {};
      const seen = ops.filter((o) => all || dayOf(o) >= recent).sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || a.ref.localeCompare(b.ref));
      return { rows: seen.map((o) => this._row(o, book, face.get(o.ref), cards.get(o.ref), ops)), oldRows: ops.length - seen.length };
    };
    try {
      const state = await this._load();
      ops = await this._ops();
      if (!brief) out.waiting = await this._waiting(link).catch(() => []); // illisible : le compte, lui, se lit
      if (!out.account.connected) return { ...out, ...rows() };
      const form = await this.spending.form({ fresh });
      if (form.error || !form.account.connected) return { ...out, account: form.account, error: form.error, ...rows() };
      const remote = this._withIncome(form);
      const book = await this.spending._remote(); // la même lecture, en entier
      out.readAt = book.at;
      Object.assign(out, { categories: remote.categories, events: form.events, spent: form.spent });
      const open = ops.filter((o) => !own(state.marks, o.ref) || state.marks[o.ref].status === 'unsure');
      const known = new Map(await this._check(ops, [...open, ...this._loose(ops)], fresh));
      for (const [ref, x] of known) if (!x.linked && x.id && (own(state.apart, ref) || []).includes(x.id)) known.set(ref, { ...x, status: 'new', id: null, like: null, ...(x.status === 'there' ? { sure: false } : {}) }); // « Ce n'est pas la même »
      const shops = shopsOf(this._shops(ops, known));
      const kept = new Map(book.expenses.map((e) => [String(e.id), e]));
      for (const o of open) { // un remboursement noté n'est jamais le paiement du même montant, ni l'inverse
        const x = known.get(o.ref);
        const e = x.status === 'there' && !x.linked && kept.get(String(x.id));
        if (e && !goes(e, o.amount > 0)) known.set(o.ref, { ...x, status: 'new', id: null, like: null, sure: false });
      }
      const claimed = new Set(Object.values(state.marks).filter((x) => x.status !== 'unsure').map((x) => x.id).filter(Boolean)); // dépenses de l'appli qui ont déjà leur opération
      let changed = !state.ready;
      state.ready = true;
      const left = [];
      for (const o of open) {
        const x = known.get(o.ref);
        if (x.status !== 'there' || (!x.linked && claimed.has(x.id))) { left.push(o); continue; }
        // connue de Mes Dépenses : retenue, jamais reproposée. Partie d'ici sans réponse, et reliée : c'était bien elle
        const sent = x.linked && own(state.marks, o.ref)?.status === 'unsure';
        state.marks[o.ref] = { status: sent ? 'sent' : 'there', at: this.now(), id: x.id, ...(sent && state.marks[o.ref].said ? { said: true } : {}), ...(sent && state.marks[o.ref].auto ? { auto: true } : {}), ...(x.linked ? {} : { loose: true }) }; // loose : pas encore reliée dans Mes Dépenses
        claimed.add(x.id);
        changed = true;
      }
      // reliée depuis : dans l'appli, ou d'ici sans que la réponse soit arrivée
      for (const o of this._loose(ops)) if (known.get(o.ref)?.linked) { const mark = state.marks[o.ref]; mark.id = known.get(o.ref).id; delete mark.loose; changed = true; }
      if (changed) await this._save();
      out.there = ops.filter((o) => own(state.marks, o.ref)?.status === 'there').length;
      out.loose = this._loose(ops).length;
      out.link = this._links(ops, book, known);
      if (this.linking) out.linking = this.linkState();
      const m = this._match(ops, this.spending._cards());
      const face = mirrored(ops);
      for (const x of face.values()) x.inside = this._isInside(x.op, book);
      const days = left.map(dayOf).sort();
      const around = left.length ? this.events(addDays(days[0], -NEAR_EVENT_DAYS), addDays(days[days.length - 1], NEAR_EVENT_DAYS)) : [];
      const soon = !brief && this.hintFor && left.some((o) => o.amount > 0) ? await this._soon(ops) : [];
      const aside = []; // rien à en demander, mais l'argent est sorti : elles restent dans « Mon compte »
      for (const o of left) {
        if (!all && dayOf(o) < recent) { out.older++; continue; }
        const card = this._card(o, known.get(o.ref), m.of.get(o.ref), remote.categories, around, book, face.get(o.ref), shops);
        if (!brief && this.hintFor && !card.maybe.length) { card.hint = await this._hint(o, soon); weigh(card); this._toRefunds(card, card.hint); this._toParts(card, book, shops); }
        if (paidForOthers(card) && !own(state.asked, o.ref)) { aside.push({ ...card, others: card.hint.others }); continue; }
        card.decide = decide(card);
        // un autre paiement du même prix a déjà sa dépense : jamais cochée d'avance (public/spend-batch.js)
        if (out.link.doubt.some((x) => x.income === card.income && Math.round(x.amount * 100) === Math.round(card.amount * 100) && dayDiff(x.date, card.date) <= TWIN_DAYS)) card.noted = true;
        (card.maybe.length ? out.likely : card.income ? out.income : out.cards).push(card);
      }
      const since = this.now() - IGNORED_DAYS * DAY;
      out.ignored = ops.filter((o) => own(state.marks, o.ref)?.status === 'ignored' && state.marks[o.ref].at > since)
        .map((o) => ({ key: o.ref, from: 'bank', merchant: readable(o.label).name, amount: Math.abs(o.amount), date: dayOf(o), at: state.marks[o.ref].at, ...(state.marks[o.ref].why ? { why: state.marks[o.ref].why } : {}) })).sort((a, b) => b.at - a.at).slice(0, MAX_IGNORED);
      for (const k of ['cards', 'likely', 'income']) out[k].sort((a, b) => b.date.localeCompare(a.date));
      return { ...out, ...rows(book, face, new Map([...out.cards, ...out.likely, ...out.income, ...aside].map((c) => [c.key, c]))) };
    } catch (e) { return { ...out, cards: [], likely: [], income: [], ...(this.state ? rows() : {}), error: e.message, ...(e.code === 'old' ? { old: true } : {}) }; }
  }

  // « Revenus » : créée par Mes Dépenses au premier revenu, donc proposée même si elle n'y est pas encore
  _withIncome(remote) { return remote.categories.some((c) => /^revenus$/i.test(c.name)) ? remote : { ...remote, categories: [...remote.categories, { name: 'Revenus', icon: '', budget: null }] }; }
  _mail(m) {
    const line = (q, why, more = {}) => ({ key: q.key, id: q.first, merchant: q.merchant, subject: q.subject || '', amount: q.amount, date: q.date, why, ...more });
    if (m?.sure) return { sure: line(m.sure, m.why, { by: m.by }), maybe: [] };
    return { sure: null, maybe: (m?.maybe || []).map((q) => line(q.p, q.why)) };
  }
  // une opération montrée à côté d'une autre ; state : nouvelle, déjà là (there), ignorée, ou comptée dans une part (used)
  _line(o) {
    const { status } = own(this.state.marks, o.ref) || {};
    return { ref: o.ref, name: readable(o.label).name, memo: readable(o.label).memo, amount: Math.abs(o.amount), income: o.amount > 0, date: dayOf(o), state: { sent: 'there', same: 'there', there: 'there', ignored: 'ignored', used: 'used', unsure: 'unsure' }[status] || 'new' };
  }
  // déjà dite « entre mes comptes » : mise de côté ainsi, ou notée dans « Virements internes »
  _isInside(o, book) {
    const mark = own(this.state.marks, o.ref);
    return mark?.why === 'inside' || Boolean(mark?.id && INSIDE.test(book.expenses.find((e) => String(e.id) === String(mark.id))?.category || ''));
  }
  // une opération → sa ligne de « Mon compte » : _line, et ce que Mes Dépenses en a gardé. state : new, likely (à comparer), others (payée pour d'autres), there,
  // gone (sa dépense n'est plus dans l'appli), ignored, used, unsure, unchecked. book : null si l'appli n'a pas répondu
  _row(o, book, face, card, ops) {
    const mark = own(this.state.marks, o.ref);
    const row = { ...this._line(o), category: card?.category || '', mirror: face ? { ...this._line(face.op), back: face.back } : null };
    if (row.state === 'new' && card?.others) return { ...row, state: 'others', category: '', name: card.merchant, others: card.others };
    if (row.state === 'new') return { ...row, state: !card ? 'unchecked' : card.maybe.length ? 'likely' : 'new', name: card?.merchant || row.name };
    if (row.state === 'used') { const x = ops.find((y) => y.ref === mark.for); return { ...row, usedFor: x ? readable(x.label).name : '' }; }
    if (row.state === 'ignored') { const twin = mark.why === 'twice' && this.twinOf?.(o.ref); return { ...row, ...(mark.why ? { why: mark.why } : {}), ...(twin ? { twin } : {}) }; }
    if (row.state === 'there') Object.assign(row, { mail: this._mailOf(o.ref, mark), ...(mark.loose ? { loose: true } : {}) });
    if (row.state !== 'there' || !book || !mark.id) return row;
    const e = book.expenses.find((x) => String(x.id) === String(mark.id));
    if (!e) return mark.at < book.at ? { ...row, state: 'gone' } : row; // écrite après cette lecture : rien à en dire
    return { ...row, name: String(e.desc || row.name).slice(0, 80), category: e.category || '', expense: { id: String(e.id), date: String(e.date).slice(0, 10), amount: Number(e.amount), myShare: e.myShare == null ? null : Number(e.myShare), sharedWith: String(e.sharedWith || '').slice(0, 60) } };
  }
  // le mail relié à une opération déjà rangée → { id, subject } ou null
  _mailOf(ref, mark) {
    const key = own(this.state.links, ref)?.key || mark.mail;
    const p = key && (this.bought ||= new Map(this.spending._cards().map((c) => [c.key, c]))).get(key);
    return p ? { id: p.first, subject: String(p.subject || p.merchant).slice(0, 120) } : null;
  }
  // ce que le groupe apprend d'une dépense partie avec son indice (joinGroup)
  _forGroup(o) { const { name, memo } = readable(o.label); return { ref: o.ref, name, memo, label: o.label, amount: Math.abs(o.amount), income: o.amount > 0, date: dayOf(o) }; }
  // un remboursement d'un groupe : dans « Remboursements reçus » si l'appli a cette catégorie, et il n'y a plus de raison de ne pas le noter
  _toRefunds(card, hint) {
    const to = hint?.refund?.skip && card.allowed.find(isRefund);
    if (!to) return;
    if (!hint.sure) { hint.refund.to = to; return; } // pas sûr : demandé, rien n'est choisi
    hint.refund.skip = false;
    if (!card.picked) Object.assign(card, { category: to, guessed: false, categoryFrom: 'rule', categoryWhy: `c'est le remboursement de ${hint.refund.name}` });
  }
  // le groupe de cette opération, s'il y en a un ; part : ce qu'il reste à compter pour l'utilisateur, jamais plus que l'opération
  // un virement à un ami, seul à compter sa part (réglage de lib/tricount-cards.js) : la catégorie de ce qu'il règle, plus juste que l'habitude
  _toParts(card, book, shops) {
    const buys = card.hint?.out?.buys;
    if (!buys?.length || card.picked) return;
    const m = mainCategory(buys, { expenses: book.expenses, categories: card.allowed, shops });
    if (m) Object.assign(card, { category: m.category, guessed: !m.all, categoryFrom: 'rule', categoryWhy: `${m.all ? 'il règle' : 'il règle surtout'} « ${m.name.slice(0, 60)} »` });
  }
  async _hint(o, soon = null) {
    const { name, memo } = readable(o.label);
    if (o.amount > 0) soon ||= await this._soon(await this._ops()).catch(() => []);
    let h = null;
    try { h = await this.hintFor({ ref: o.ref, name, memo, label: o.label, amount: Math.abs(o.amount), income: o.amount > 0, date: dayOf(o), ...(o.amount > 0 ? { soon } : {}) }); } catch { return null; } // une aide : sans elle, la carte marche
    if (!h || !h.id || !h.name) return null;
    const money = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
    const myShare = money(h.myShare);
    const already = money(h.already) || 0;
    const part = money(h.part) ?? (myShare == null ? null : money(myShare - already)); // calculée par le groupe : sa part de CE paiement, pas de tout le groupe
    return {
      id: String(h.id), kind: h.kind || 'group', sure: h.sure !== false, line: h.line ? String(h.line).slice(0, 80) : null, name: String(h.name).slice(0, 80), people: Number(h.people) || null, total: money(h.total), myShare, already, why: String(h.why || '').slice(0, h.out ? 600 : 200), ...(h.out && o.amount < 0 ? { out: h.out } : {}),
      ...(h.others && o.amount < 0 ? { others: { to: String(h.others.to || '').slice(0, 80), list: String(h.others.list || '').slice(0, 80), line: String(h.others.line || '').slice(0, 80) } } : {}),
      part: o.amount > 0 || part == null ? null : Math.min(Math.abs(o.amount), Math.max(0, part)),
      // une rentrée : le remboursement de quelqu'un ; skip : ses dépenses ne comptent déjà que sa part, en « Revenus » elle compterait deux fois
      refund: o.amount > 0 && h.refund ? { name: String(h.refund.name || '').slice(0, 60), skip: Boolean(h.refund.skip) } : null,
    };
  }
  // les paiements encore à ajouter dont Mes Dépenses propose le partage : l'argent d'un ami arrive souvent avant (owedBack de lib/group-links.js)
  async _soon(ops) {
    const open = ops.filter((o) => !own(this.state.marks, o.ref) || this.state.marks[o.ref].status === 'unsure');
    const known = await this._check(ops, open);
    return open.flatMap((o) => { const x = o.amount < 0 && known.get(o.ref); return x && x.status === 'new' && x.myShare != null && x.sharedWith ? [{ ref: o.ref, desc: x.name || readable(o.label).name, amount: Math.abs(o.amount), date: dayOf(o), myShare: x.myShare, sharedWith: x.sharedWith }] : []; });
  }
  /** La catégorie que montre la carte de cette opération ; null : plus de carte, ou Mes Dépenses se tait. Sans les groupes (`brief`), qui le demandent */
  async categoryOf(ref) {
    const l = await this.list({ all: true, brief: true });
    const c = [...l.cards, ...l.likely].find((x) => x.key === ref);
    return c ? { category: c.category, guessed: c.categoryFrom === 'usual' } : null;
  }
  _said() { return new Set(Object.values(this.state.marks).filter((m) => m.said && m.id).map((m) => String(m.id))); }
  // une opération → sa carte (public/spending-view.js)
  _card(o, app, m, categories, around, book, face, shops = null) {
    const income = o.amount > 0;
    const once = this._said();
    // l'appli reprend le nom de la dernière dépense du même libellé : une explication ne valait que pour cette fois
    const x = !app.sure && app.name && book.expenses.some((e) => once.has(String(e.id)) && String(e.desc || '').trim().slice(0, 60) === app.name) ? { ...app, name: '', category: '', why: '' } : app;
    const p = m?.sure || null;
    const may = (c) => (income ? INCOME.test(c) || INSIDE.test(c) : !INCOME.test(c));
    const allowed = categories.map((c) => c.name).filter(may);
    // Mes Dépenses ne connaît pas ce marchand : le mail le dit mieux que le libellé (PayPal cache la boutique)
    const read = readable(o.label);
    const name = x.name && (x.sure || (!p && !isRaw(x.name, o.label))) ? x.name : p ? p.merchant : read.name;
    const mine = own(this.state.cats, o.ref); // choisie par lui sur la ligne
    const picked = allowed.includes(mine);
    const pick = picked ? { category: mine, from: 'you', sure: true, why: '' } : pickCategory({
      name: p ? name : read.name, memo: read.memo, person: read.person && !p, app: { category: x.category, sure: x.sure, why: x.why }, habit: read.person && !x.sure && (!x.name || /^virement\b/i.test(x.name)), once, claude: p?.claudeCategory,
      text: `${p ? `${p.domain} ${p.subject} ${p.what || ''}` : ''} ${read.person ? '' : o.label}`, amount: Math.abs(o.amount), income, debit: /^\s*pr[ée]l[èe]vement/i.test(o.label),
    }, { expenses: book.expenses, categories: categories.map((c) => c.name), shops });
    const { category } = pick;
    return {
      key: o.ref, from: 'bank', mails: p ? p.mails : [], merchant: name, desc: (p?.what && !x.sure ? `${name} : ${p.what}` : name).slice(0, 60), date: dayOf(o), amount: Math.abs(o.amount), income,
      // la part que Mes Dépenses propose pour ce marchand : montrée avec sa raison, jamais appliquée seule
      shared: false, myShare: null, sharedWith: '', suggest: !income && x.myShare != null ? { part: x.myShare, with: x.sharedWith } : null, note: p ? noteOf({ ...p, desc: name }) : read.memo,
      category, allowed, picked, inside: allowed.find((c) => INSIDE.test(c)) || null, guessed: !pick.sure, retry: own(this.state.marks, o.ref)?.status === 'unsure', categoryFrom: pick.from, categoryWhy: pick.why, proof: proofOf({ amount: Math.abs(o.amount), date: dayOf(o), income }, book), why: x.why, maybe: x.like ? [{ ...x.like, ...(onlyPrice(o, x.name, x.like) ? { priceOnly: true } : {}) }] : [], image: p?.image || null,
      bank: {
        label: o.label, memo: read.memo, paidOn: o.paidOn, bookedOn: o.bookedOn,
        mail: this._mail(m),
        agenda: agenda(o, around, [name, pick.from === 'app' ? category : '']), // une catégorie supposée ne fait pas une question
        mirror: face ? { ...this._line(face.op), back: face.back, ...(face.inside ? { inside: true } : {}) } : null,
        ...(formOf(o.label) === 'shop' ? {} : { wire: true }), ...(saves(o) ? { saves: true } : {}),
      },
    };
  }

  // ---------- les mails d'achat, quand la banque fait foi (list de lib/spending.js) ----------
  /** → null (rien ne change) ou Map(clé d'achat → 'taken' | 'asked' | 'wait' | 'late' | 'before' | 'early')
   *  late : la banque a lu cette période et n'a pas ce débit ; early : redemandé par l'utilisateur (propose) */
  async mails(purchases) {
    const link = await this.link();
    if (!link.connected) return null;
    const today = localDay(this.now());
    let state = null;
    let m = { taken: new Map(), asked: new Set() };
    let since = null;
    let blind = false; // la banque ne se lit pas : aucun achat n'est dit « pas sur ton compte », et aucun ne revient dans la file
    try {
      state = await this._load();
      if (!state.ready) return null; // Mes Dépenses n'a jamais répondu pour la banque : les mails restent comme avant
      const ops = await this._ops();
      since = ops.map(dayOf).sort()[0] || today;
      if (state.since !== since) { state.since = since; await this._save(); }
      m = this._match(ops, purchases);
    } catch { if (!state) return null; blind = true; since = state.since || null; }
    const read = link.lastRead ? localDay(link.lastRead) : today;
    return new Map(purchases.map((p) => {
      let s = mailState(p, m, { today, since, read });
      if (s !== 'taken' && s !== 'asked' && own(state.early, p.key)) return [p.key, 'early'];
      if (blind && s === 'late') s = 'wait';
      return [p.key, s === 'wait' && link.expired ? 'before' : s]; // plus aucune lecture : son débit n'arriverait jamais
    }));
  }
  /** « Ajouter quand même » : un achat vu seulement dans un mail devient une carte */
  async propose(key) {
    const state = await this._load();
    if (!this.spending._cards().some((c) => c.key === key)) throw fail('Cet achat a changé : recharge la liste.', 404);
    state.early[key] = this.now();
    await this._save();
    return { ok: true };
  }

  // ---------- les gestes de l'utilisateur ----------
  // ops : la lecture déjà faite, pour un geste sur plusieurs
  async _find(ref, ops = null) {
    const state = await this._load();
    const op = (ops || await this._ops()).find((o) => o.ref === ref);
    if (!op) throw fail('Cette opération n\'est plus dans la liste de ta banque : recharge la page.', 404);
    const mark = own(state.marks, ref);
    if (mark?.status === 'used') throw fail('Cette rentrée réduit déjà ta part d\'une dépense : elle ne compte pas aussi comme un revenu.', 409, { done: true });
    if (mark && mark.status !== 'unsure') throw fail('Cette opération est déjà traitée.', 409, { done: true });
    return { op, mark };
  }
  async _alone(ref, run) {
    if (this.busy.has(ref)) throw fail('Cette opération est déjà en cours d\'envoi.', 409);
    this.busy.add(ref);
    // le même tour que les envois des mails et de Tricount : le contrôle des doublons voit celui d'avant
    try { return await this.spending._alone(run); } finally { this.busy.delete(ref); }
  }

  /** « Ajouter à Mes Dépenses ». fields : la carte ; anyway : les dépenses montrées et dites autres */
  send(ref, fields = {}) { return this._alone(ref, () => this._send(ref, fields)); }
  /** Cortex, tout seul (lib/auto-add.js) : `look()` rend la carte à envoyer, ou lève et rien ne part ; dans le même tour que les clics, donc rien ne
   *  s'ajoute entre ce qu'elle a regardé et l'envoi. Un seul appel, jamais refait ; la marque dit `auto` */
  sendIf(ref, look) { return this._alone(ref, async () => this._send(ref, await look(), { auto: true })); }
  async _send(ref, fields, { auto = false } = {}) {
    const before = own((await this._load()).marks, ref);
    if (before?.status === 'sent') return { ok: true, already: true, expense: { id: before.id } }; // réponse perdue, second appui
    const { op, mark } = await this._find(ref); // mark : un essai d'avant, sans réponse
    const income = op.amount > 0;
    const remote = this._withIncome(await this.spending._remote());
    // sa part vient d'un groupe : redemandée maintenant, un autre paiement a pu la compter entre-temps
    const from = fields.hint && !fields.received && this.hintFor ? await this._hint(op) : null;
    if (fields.hint && !fields.received && (from?.id !== String(fields.hint) || (!income && !from.out && !(from.part >= Number(String(fields.myShare ?? '').replace(',', '.')) - 0.004)))) throw fail(`${String(fields.hint).startsWith('p:') ? 'Ce que Cortex sait de ce virement' : 'Ta part dans ce groupe'} a changé : rien n'est parti. Regarde de nouveau la carte.`, 409, { again: true });
    const got = fields.received ? await this._received(op, fields.received) : null; // l'argent déjà reçu des autres : sa part se calcule ici, jamais à l'écran
    if (got?.noted.length) throw fail('Une rentrée du même montant est déjà notée dans Mes Dépenses : si c\'est cet argent, il ne peut pas aussi réduire ta part. Dis si c\'est une autre.', 409, { maybe: got.noted, received: true });
    const body = cleanExpense({ ...fields, shared: income ? false : Boolean(got) || fields.shared, ...(got ? { myShare: got.share } : {}), amount: Math.abs(op.amount), date: dayOf(op) }, remote);
    if (income && !INCOME.test(body.category) && !INSIDE.test(body.category)) throw fail('C\'est une rentrée d\'argent : choisis une catégorie de revenu.', 400);
    if (!income && INCOME.test(body.category)) throw fail(`C'est une dépense : elle ne va pas dans « ${body.category} ».`, 400);
    const p = this._match(await this._ops(), this.spending._cards()).of.get(ref).sure;
    const was = mark?.got || null; // les rentrées de l'essai d'avant, gardées tant qu'on ne sait pas lequel est arrivé
    const refs = got ? got.refs : [];
    const said = Boolean(fields.said || mark?.said); // expliquée par une phrase : pas une habitude
    const back = {}; // ce que disaient ces rentrées, pour un refus net
    for (const r of refs) {
      const m = own(this.state.marks, r);
      if (m?.status !== 'used') back[r] = m;
      this.state.marks[r] = m && NOTED.includes(m.status) ? { ...m, for: ref } : { status: 'used', at: this.now(), for: ref };
    }
    await this._mark(ref, 'unsure', { got: [...new Set([...(was || []), ...refs])], share: body.myShare ?? null, ...(said ? { said } : {}), ...(auto ? { auto } : {}) }); // écrit avant de partir
    if (!mark) this.tried.set(ref, { at: this.now(), ids: new Set(remote.expenses.map((e) => String(e.id))) });
    const add = () => this.app.add(op, { date: body.date, desc: body.desc, category: body.category, note: body.note, myShare: body.myShare ?? null, sharedWith: body.sharedWith || '' }, { seen: [...[].concat(fields.anyway || []).map(String).slice(0, 20), ...(own(this.state.apart, ref) || [])] });
    const no = (e) => ['auth', 'readonly', 'old'].includes(e.code) || [400, 409, 423].includes(e.status) || e.http === 429; // refusée net : cet appel n'a rien écrit
    let r = null;
    let lost = Boolean(mark); // un appel d'avant, sans réponse, a pu écrire
    for (let i = 0; i < (auto ? 1 : 2) && !r; i++) { // réponse perdue : le même appel, une fois
      try { r = await add(); } catch (e) {
        if (!no(e)) { lost = true; continue; }
        if (!lost) {
          this.tried.delete(ref);
          delete this.state.marks[ref];
          for (const r of Object.keys(back)) if (back[r]) this.state.marks[r] = back[r]; else delete this.state.marks[r];
        }
        await this._save();
        this._forget();
        throw e;
      }
    }
    if (!r) throw fail(UNSURE, 502, { unsure: true });
    // deux essais avec des rentrées différentes : celles de l'essai arrivé restent prises, les autres redeviennent libres
    const first = Boolean(r.already && was) && mark.share !== (body.myShare ?? null) && (r.expense.myShare ?? null) === mark.share;
    for (const x of first ? refs.filter((y) => !was.includes(y)) : (was || []).filter((y) => !refs.includes(y))) { const m = own(this.state.marks, x); if (m && NOTED.includes(m.status)) delete m.for; else delete this.state.marks[x]; }
    // retrouvée, mais pas là avant cet envoi, et telle que la carte la dit : c'est bien lui qui l'a écrite (lib/spend-undo.js)
    const tried = this.tried.get(ref);
    this.tried.delete(ref);
    const mine = Boolean(r.already && tried && this.now() - tried.at < TRIED_MS && !tried.ids.has(String(r.expense.id))
      && ['desc', 'category', 'date'].every((k) => r.expense[k] === body[k]) && (r.expense.myShare ?? null) === (body.myShare ?? null));
    const expense = await this._sent(ref, r.expense, p, said, auto);
    if (from) await Promise.resolve(this.joinGroup?.(from.id, this._forGroup(op), from.out && { out: body.myShare == null ? from.out : { ...from.out, hides: [] }, sure: from.sure, does: 'add' })).catch(() => {}); // le groupe relie ce paiement ; sans lui, la dépense est quand même partie
    let photo = null;
    if (fields.photo && p?.image && expense.id && !r.already) photo = await this.spending._photo(p, expense.id).catch((e) => e.message);
    return { ok: true, ...(r.already ? { already: true } : {}), ...(mine ? { mine } : {}), ...(r.linked ? { linked: true } : {}), ...(first ? { differs: true } : {}), expense, photo }; // differs : l'essai d'avant était arrivé, avec une autre part
  }
  async _sent(ref, expense, p, said = false, auto = false) {
    await this._mark(ref, 'sent', { id: expense.id || null, ...(said ? { said } : {}), ...(auto ? { auto } : {}), ...(p ? { mail: p.key } : {}) });
    delete this.state.cats[ref];
    if (p) await this._link(ref, p.key);
    if (p) this.spending.bankTook(p, expense.id); // même si la banque est débranchée un jour, ce mail ne redevient pas une carte
    this._forget();
    this.spending.cache = null;
    return expense;
  }
  // ---------- « On t'a déjà remboursé ? » : l'argent des autres, déjà reçu ----------
  /** Les rentrées autour de cette dépense, avec ce que chacune est déjà ; state 'there' : notée dans Mes Dépenses, elle ne réduit aussi la part (`free`) qu'en « Remboursements reçus » */
  async incomes(ref) {
    const { op } = await this._find(ref);
    if (op.amount > 0) throw fail('C\'est une rentrée d\'argent.', 400);
    const day = dayOf(op);
    const from = addDays(day, -GOT_BEFORE);
    const to = addDays(day, GOT_AFTER);
    const ops = await this._ops();
    const m = mirrored(ops).get(ref);
    const book = (await this.spending._remote().catch(() => null))?.expenses || []; // muette : ce qui est noté reste fermé
    const state = (o, l) => { // → [ce qu'elle est, si elle peut réduire cette part]
      const mark = own(this.state.marks, o.ref);
      if (mark?.for) return ['used', mark.for === ref];
      return [l.state, ['new', 'ignored'].includes(l.state) || (l.state === 'there' && isRefund(book.find((e) => String(e.id) === String(mark.id))?.category))];
    };
    const twin = (l) => Number(m && !m.back && m.op.ref === l.ref); // sans doute son propre argent : en dernier
    return ops.filter((o) => o.amount > 0 && dayOf(o) >= from && dayOf(o) <= to && o.amount <= Math.abs(op.amount) + 0.004)
      .map((o) => { const l = this._line(o); const [is, free] = state(o, l); return { ...l, state: is, free }; })
      .sort((a, b) => b.free - a.free || twin(a) - twin(b) || Math.abs(Date.parse(a.date) - Date.parse(day)) - Math.abs(Date.parse(b.date) - Date.parse(day))).slice(0, MAX_GOT);
  }
  /** Le calcul montré avant le clic : { paid, received, share, text, noted } ; rien n'est écrit */
  async share(ref, received) { const { op } = await this._find(ref); return this._received(op, received); }
  // received : { refs: [rentrées choisies], typed: reçu ailleurs, apart: [dépenses de l'appli dites autres] }
  async _received(op, { refs = [], typed = null, apart = [] } = {}) {
    if (op.amount > 0) throw fail('C\'est une rentrée d\'argent.', 400);
    const ops = await this._ops();
    const picked = [...new Set([].concat(refs).map(String))].slice(0, MAX_GOT).map((r) => {
      const o = ops.find((x) => x.ref === r && x.amount > 0);
      if (!o) throw fail('Une de ces rentrées n\'est plus dans la liste de ta banque : recharge la page.', 404);
      const mark = own(this.state.marks, r);
      if (mark?.for && mark.for !== op.ref) throw fail(`« ${readable(o.label).name} » réduit déjà ta part d'une autre dépense.`, 409);
      if (mark?.status === 'unsure') throw this._noted(o);
      return o;
    });
    const amount = typed == null || String(typed).trim() === '' ? 0 : readTyped(typed);
    if (amount == null) throw fail('Le montant reçu n\'est pas clair : tape un nombre, par exemple 120,50.', 400);
    const sum = shareOf(Math.abs(op.amount), picked, amount);
    // peut-être notée depuis dans Mes Dépenses : regardé maintenant, avec toute la lecture (deux rentrées égales se départagent)
    const said = new Set([].concat(apart).map(String));
    if (picked.length) {
      const known = await this._check(ops, picked, true);
      for (const o of picked) {
        const x = known.get(o.ref);
        const noted = x.status === 'there' || NOTED.includes(own(this.state.marks, o.ref)?.status);
        if (isRefund(x.like?.category)) continue; // un remboursement ne compte pas dans le budget : la même ou une autre, jamais deux fois
        if (noted) throw this._noted(o);
        if (x.like && !said.has(x.like.id)) throw this._noted(o, x.like);
      }
    }
    // tapé : aucune opération à regarder, seulement une rentrée du même montant déjà notée
    const noted = amount ? proofOf({ amount, date: dayOf(op), income: true }, await this.spending._remote()).same.filter((e) => e.days <= GOT_BEFORE && !isRefund(e.category) && !said.has(e.id)) : [];
    return { ...sum, refs: picked.map((o) => o.ref), typed: amount, noted };
  }
  _noted(o, like = null) {
    return fail(`« ${readable(o.label).name} » est ${like ? 'peut-être ' : ''}déjà notée comme rentrée dans Mes Dépenses : elle ne peut pas aussi réduire ta part, elle compterait deux fois. Range-la en « Remboursements reçus » si c'est un remboursement.${like ? ' Dis si c\'est une autre.' : ''}`, 409, { received: true, ...(like ? { maybe: [like] } : { noted: true }) });
  }
  /** « C'est la même » */
  same(ref, remoteId) {
    return this._alone(ref, async () => {
      const { op } = await this._find(ref);
      await this._tie(op, remoteId);
      this._forget();
      this.spending.cache = null;
      return { ok: true };
    });
  }
  async _tie(op, remoteId) {
    const { expense } = await this.app.same(op, String(remoteId || '')); // Mes Dépenses vérifie le montant et le sens ; se refait sans risque
    const p = this._match(await this._ops(), this.spending._cards()).of.get(op.ref).sure;
    await this._mark(op.ref, 'same', { id: expense.id });
    if (p) { await this._link(op.ref, p.key); this.spending.bankTook(p, expense.id); }
  }
  /** « C'était quoi ? » → { desc, note, category | null } ; un calcul, rien n'est écrit ni gardé */
  async explain(ref, text) {
    const { op } = await this._find(ref);
    if (op.amount > 0) throw fail('C\'est une rentrée d\'argent.', 400);
    return explain(text, (await this.spending._remote()).categories.map((c) => c.name));
  }
  /** La catégorie changée sur la ligne : gardée jusqu'à l'ajout, rien ne part */
  async setCategory(ref, name) {
    const { op } = await this._find(ref);
    const { categories } = this._withIncome(await this.spending._remote());
    if (!categories.some((c) => c.name === name)) throw fail('Cette catégorie n\'est plus dans Mes Dépenses.', 404);
    if (op.amount > 0 ? !INCOME.test(name) && !INSIDE.test(name) : INCOME.test(name)) throw fail(op.amount > 0 ? 'C\'est une rentrée d\'argent : choisis une catégorie de revenu.' : `C'est une dépense : elle ne va pas dans « ${name} ».`, 400);
    this.state.cats[ref] = name;
    await this._save();
    return { ok: true, category: name };
  }
  /** Une référence, ou plusieurs : celles qui attendent encore. why : 'inside' (entre ses comptes), 'refund' (déjà compté dans sa part) */
  async ignore(refs, why = null) {
    let ignored = 0;
    let ops = null; // le compte, demandé une fois à la banque et non une fois par opération
    for (const ref of [].concat(refs)) {
      if (this.busy.has(ref)) continue;
      try { await this._load(); ops ||= await this._ops(); await this._find(ref, ops); } catch (e) { if (Array.isArray(refs) && e.status !== 423) continue; throw e; }
      if (own(this.state.marks, ref)) throw fail('Mes Dépenses n\'a pas confirmé l\'envoi de cette opération : réessaie de l\'ajouter, elle ne peut pas y être deux fois.', 409);
      const did = why === 'settled' ? await this._join(ref, 'skip', ops) : null;
      this.state.marks[ref] = { status: 'ignored', at: this.now(), ...(WHY.includes(why) ? { why } : {}), ...(did ? { did } : {}) };
      ignored++;
    }
    if (ignored) await this._save();
    return { ok: true, ignored };
  }
  // un remboursement noté dans un Tricount : son lien, et sa carte de Tricount ; → ce qui a été rangé avec lui, ou null
  async _join(ref, does, ops = null) {
    const { op } = await this._find(ref, ops);
    const h = this.hintFor && await this._hint(op);
    const did = h?.out && await Promise.resolve(this.joinGroup?.(h.id, this._forGroup(op), { out: h.out, sure: h.sure, does })).catch(() => null);
    return did && typeof did === 'object' ? did : null;
  }
  /** « Oui, c'est bien Ana » : le nom du Tricount et celui du relevé sont la même personne ; no : non, et ce n'est plus demandé pour elle */
  async confirmWho(ref, no = false) {
    if (!await this._join(ref, no ? 'not' : 'who')) throw fail('Ce virement a changé : regarde de nouveau la carte.', 409);
    return { ok: true };
  }
  async undoIgnore(refs) {
    const { marks } = await this._load();
    for (const ref of [].concat(refs)) {
      const m = own(marks, ref);
      if (m?.status !== 'ignored') continue;
      delete marks[ref];
      if (m.did) await Promise.resolve(this.leaveGroup?.({ ref }, m.did)).catch(() => {});
    }
    await this._save();
    return { ok: true };
  }

  /** Lesquelles sont sans réponse, et encore dans la liste de la banque → Set ; une banque muette : on attend */
  async waitsAmong(refs) {
    if (!refs.length) return new Set();
    const { marks } = await this._load();
    const open = refs.filter((r) => { const m = own(marks, r); return !m || m.status === 'unsure'; });
    const there = open.length ? await this._ops().then((ops) => new Set(ops.map((o) => o.ref)), () => null) : null;
    return new Set(there ? open.filter((r) => there.has(r)) : open);
  }
  wasIgnored(ref) { return Boolean(this.state) && own(this.state.marks, ref)?.status === 'ignored'; }

  /** « La proposer de nouveau » : sa dépense a été supprimée dans Mes Dépenses, qui la dit alors nouvelle ; ou elle était payée pour d'autres */
  async again(ref) {
    const { marks, asked } = await this._load();
    const m = own(marks, ref);
    if (!m && !own(asked, ref)) {
      const { op } = await this._find(ref);
      if (!(this.hintFor && (await this._hint(op))?.others)) throw fail('Cette opération a changé : recharge la liste.', 409);
      asked[ref] = this.now();
      await this._save();
      return { ok: true };
    }
    if (!NOTED.includes(m?.status) || this.busy.has(ref)) throw fail('Cette opération a changé : recharge la liste.', 409);
    const { expenses } = await this.spending._remote('expenses');
    if (!m.id || expenses.some((e) => String(e.id) === String(m.id))) throw fail('Elle est toujours dans tes dépenses.', 409);
    if (m.for) marks[ref] = { status: 'used', at: this.now(), for: m.for }; else delete marks[ref]; // elle réduit toujours une part : jamais un revenu
    await this._save();
    this._forget();
    return { ok: true };
  }

  /** « Annuler » juste après « Ajouter » (lib/spend-undo.js) : sa dépense vient d'être retirée, et l'argent reçu qu'elle comptait est rendu */
  async unsend(ref, id) {
    const m = own((await this._load()).marks, ref);
    if (m?.status !== 'sent' || String(m.id) !== String(id)) throw fail('Cette opération a changé : recharge la liste.', 409);
    await this.again(ref);
    for (const [r, x] of Object.entries(this.state.marks)) if (x.for === ref) { if (x.status === 'used') delete this.state.marks[r]; else delete x.for; }
    await this._save();
    this._forget();
    return { ok: true };
  }

  // ---------- « Relier à ma banque » (le lot « À relier » de lib/spend-lots.js) ----------
  _loose(ops) { return ops.filter((o) => { const m = own(this.state.marks, o.ref); return m?.status === 'there' && m.loose; }); }
  /** Les dépenses déjà notées et leur débit → { sure, doubt, old, since }. sure : d'un clic pour toutes ; doubt : une par une, avec la
   *  raison (`why`) ; old : combien de dépenses sont d'avant la plus vieille opération (`since`), qui ne se relieront jamais */
  _links(ops, book, known) {
    const { marks } = this.state;
    const taken = new Set();
    const rivals = [];
    const asked = [];
    for (const op of ops) {
      const m = own(marks, op.ref);
      if (NOTED.includes(m?.status) && !m.loose) { if (m.id) taken.add(String(m.id)); continue; }
      if (m?.status === 'used') continue; // de l'argent qui réduit une part
      rivals.push(op);
      const x = known.get(op.ref);
      const id = m ? m.loose && m.id : x && !x.linked && x.like?.id;
      if (id && !this.busy.has(op.ref)) asked.push({ op, id, facts: factsOfOp(op), name: x?.name || '' });
    }
    const all = book.expenses.map(sideOf);
    const free = all.filter((r) => !taken.has(r.id) && !r.e.bankDate && !String(r.e.note || '').includes(NO_DEBIT));
    const byRef = new Map(ops.map((o) => [o.ref, o]));
    const line = ({ ref, r, why }) => {
      const o = byRef.get(ref);
      const { name, memo } = readable(o.label);
      return { key: ref, name, memo, amount: Math.abs(o.amount), income: o.amount > 0, date: dayOf(o), loose: own(marks, ref)?.loose === true, to: { id: r.id, desc: String(r.e.desc || '').slice(0, 80), date: r.date, category: String(r.e.category || '').slice(0, 60) }, why };
    };
    const pairs = bankPairs(asked, free, rivals, dayOf, goes).map(line).sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
    const since = ops.map(dayOf).sort()[0] || null;
    const says = all.some((r) => 'bankDate' in r.e); // une appli plus ancienne ne dit pas ce qui est relié
    return { sure: pairs.filter((x) => !x.why), doubt: pairs.filter((x) => x.why && x.loose), old: since && says ? free.filter((r) => r.date < since).length : 0, since };
  }
  /** waits : dans combien de temps la première part (« Annuler » jusque-là) ; left : laissées, elles ont changé ou « Arrêter » */
  linkState() {
    if (!this.linking) return null;
    const { id, done, total, left, end, why, stopping, startsAt } = this.linking;
    return { id, done, total, left, end, why, stopping, waits: end || !startsAt ? 0 : Math.max(0, startsAt - Date.now()) };
  }
  /** items : [{ key, to }], la référence et la dépense montrée à côté ; sure : le lot entier, sinon une paire choisie par
   *  l'utilisateur, reliée tout de suite. Rend tout de suite ; la suite se lit dans `linking` de list() */
  async linkSome({ id, items, sure = true }) {
    if (!/^[\w-]{16,64}$/.test(String(id || ''))) throw fail('Demande illisible : recharge la page.', 400);
    if (this.linking?.id === id) return this.linkState(); // double appui, réponse perdue
    if (this.linking && !this.linking.end) throw fail('Des dépenses sont déjà en train d\'être reliées, peut-être depuis un autre écran.', 409);
    const list = (Array.isArray(items) ? items : []).map((x) => ({ key: String(x?.key || ''), to: String(x?.to || '') }));
    if (!list.length || list.length > MAX_REFS || list.some((x) => !x.key || !x.to) || new Set(list.map((x) => x.key)).size !== list.length) throw fail('Coche au moins une dépense, puis réessaie.', 400);
    const wait = sure ? this.linkWaitMs : 0;
    const run = this.linking = { id, done: 0, total: list.length, left: 0, end: false, why: null, stopping: false, startsAt: wait ? Date.now() + wait : 0 };
    this.linked = this._linkRun(run, list, sure, wait); // attendu par les essais
    return this.linkState();
  }
  /** « Annuler » (rien n'est parti) ou « Arrêter » (celle en cours finit) */
  stopLink() {
    if (this.linking && !this.linking.end) { this.linking.stopping = true; this.wake?.(); }
    return this.linkState();
  }
  async _linkRun(run, list, sure, wait) {
    let said = this.now();
    try {
      this.onChange();
      if (wait) await new Promise((r) => { const t = setTimeout(r, wait); this.wake = () => { clearTimeout(t); r(); }; });
      run.startsAt = 0;
      if (run.stopping || this.closed) return;
      // tout redemandé d'abord, à la banque et à Mes Dépenses : une paire qui a changé ou n'est plus sûre ne part pas
      const now = await this.list({ fresh: true, all: true });
      if (now.error || !now.link) throw fail(now.error || now.bankError || 'Ta banque ne se lit pas pour l\'instant.', 502);
      const pairs = new Map([...now.link.sure, ...(sure ? [] : now.link.doubt)].map((x) => [x.key, x]));
      const ops = new Map((await this._ops()).map((o) => [o.ref, o]));
      const { marks } = this.state;
      for (const x of list) {
        if (run.stopping || this.closed) break;
        const was = own(marks, x.key);
        if (was && !was.loose && NOTED.includes(was.status) && String(was.id) === x.to) { run.done++; continue; } // déjà reliée : un essai d'avant
        if (pairs.get(x.key)?.to.id !== x.to || this.busy.has(x.key)) continue;
        try { // chacune à son tour : un envoi de l'utilisateur passe entre deux
          const tie = () => this.spending._alone(async () => {
            const m = own(marks, x.key);
            if (m && !(m.status === 'there' && m.loose)) return; // traitée entre-temps
            if (!m) await this._tie(ops.get(x.key), x.to);
            else { const { expense } = await this.app.same(ops.get(x.key), x.to); m.id = expense.id; delete m.loose; }
            run.done++;
          });
          await tie().catch((e) => { if (e.http === 429 || e.status < 500) throw e; return tie(); }); // réponse perdue : le même lien, une fois
        } catch (e) { if (e.status !== 409 || e.code === 'old') throw e; } // changée entre-temps : laissée comme elle est
        if (this.now() - said > LINK_SAY_MS) { said = this.now(); await this._save(); this.onChange(); }
      }
    } catch (e) { run.why = e.http === 429 ? 'Mes Dépenses demande une pause. Reprends dans cinq minutes.' : e.message; } finally {
      run.left = run.total - run.done;
      run.startsAt = 0;
      run.end = true;
      this._forget();
      this.spending.cache = null;
      if (this.state && !this.closed) await this._save().catch((e) => { run.why = run.why || e.message; });
      this.onChange();
    }
  }
  /** « Ce n'est pas la même » : une opération rangée toute seule avec une dépense redevient une carte ; reliée, c'est fait dans l'appli */
  async notSame(ref) {
    const { marks, apart } = await this._load();
    const m = own(marks, ref);
    if (m?.status !== 'there' || !m.loose || this.busy.has(ref) || (this.linking && !this.linking.end)) throw fail('Cette opération a changé : recharge la liste.', 409);
    apart[ref] = [...new Set([...(own(apart, ref) || []), String(m.id)])];
    if (m.for) marks[ref] = { status: 'used', at: this.now(), for: m.for }; else delete marks[ref]; // elle réduit toujours une part (comme `again`)
    await this._save();
    this._forget();
    return { ok: true };
  }
  close() { this.closed = true; this.wake?.(); }

  // ---------- le mail d'une opération, choisi par l'utilisateur ----------
  _link(ref, key, no = []) {
    const was = own(this.state.links, ref) || {};
    this.state.links[ref] = { key, no: [...new Set([...(was.no || []), ...no])].filter((k) => k !== key) };
    return this._save();
  }
  /** key : l'achat choisi, ou null ; not : ceux qui ne sont pas le bon → le mail de la carte, maintenant */
  async setMail(ref, { key = null, not = [] } = {}) {
    await this._find(ref);
    if (key != null && !this.spending._cards().some((c) => c.key === key)) throw fail('Ce mail a changé : recharge la liste.', 404);
    await this._link(ref, key, [].concat(not).map(String).slice(0, 20));
    return { ok: true, mail: this._mail(this._match(await this._ops(), this.spending._cards()).of.get(ref)) };
  }
  /** « Changer » : les mails d'autour */
  async mailChoices(ref) {
    const { op } = await this._find(ref);
    const purchases = this.spending._cards();
    const { taken } = this._match(await this._ops(), purchases);
    return choices(op, purchases, { taken }).map((p) => ({ key: p.key, id: p.first, merchant: p.merchant, amount: p.amount, date: p.date, subject: p.subject || '' }));
  }

  // ---------- pour « Ajouter au Tricount » (lib/tricount-write.js) ----------
  /** Les opérations lisibles maintenant ; [] si la banque n'est pas reliée ou se tait */
  async readable() {
    const link = await this.link();
    if (!link.connected || link.shut) return [];
    return this._ops();
  }
  /** L'id de la dépense de Mes Dépenses qui va avec ce paiement, d'après la dernière lecture ; null si on ne sait pas */
  spentAs(ref) { const m = this.state && own(this.state.marks, ref); return m && NOTED.includes(m.status) && m.id ? String(m.id) : null; }
  /** Un paiement → { name, amount, date, remoteId } : son nom et sa dépense dans Mes Dépenses, s'ils sont connus */
  async paid(ref) {
    const state = await this._load();
    const ops = await this._ops();
    const op = ops.find((o) => o.ref === ref);
    if (!op) throw fail('Cette opération n\'est plus dans la liste de ta banque : recharge la page.', 404);
    if (op.amount > 0) throw fail('C\'est une rentrée d\'argent.', 400);
    const mark = own(state.marks, ref);
    const id = NOTED.includes(mark?.status) && mark.id ? String(mark.id) : null;
    let name = '';
    try {
      name = id ? (await this.spending._remote()).expenses.find((e) => String(e.id) === id)?.desc : (await this._check(ops, [op])).get(ref)?.name;
    } catch { /* Mes Dépenses muette : le nom du relevé */ }
    return { name: String((name && !isRaw(name, op.label) && name) || readable(op.label).name).slice(0, 80), amount: Math.abs(op.amount), date: dayOf(op), remoteId: id };
  }

  // ---------- « Envoyer plusieurs » (lib/spend-batch.js) ----------
  async shown(ref) { const { op } = await this._find(ref); return { amount: Math.abs(op.amount), date: dayOf(op) }; }
  /** Une part est proposée sur sa carte (groupe, Tricount), sûre ou non : un lot ne l'envoie pas au prix entier. Ni, en revenu, l'argent rendu dont la carte doute */
  /** Le remboursement d'un Tricount que règle ce virement, même quand une dépense lui ressemble (sa carte la montre alors à la place) */
  async paysBack(ref) { if (!this.hintFor) return null; const { op } = await this._find(ref); const h = await this._hint(op); return h?.out ? h : null; }
  async asksPart(ref) { if (!this.hintFor) return false; const { op } = await this._find(ref); const h = await this._hint(op); return h?.out ? 'out' : h?.part != null || Boolean(h?.refund?.skip && !h.sure); }
  wasSent(ref) { return Boolean(this.state) && ['sent', 'there'].includes(own(this.state.marks, ref)?.status); }
  nameFor(ref) { return this.names?.get(ref) || 'Opération de la banque'; }
}

module.exports = { BankBox, outings, NO_BANK, MAX_REFS };
