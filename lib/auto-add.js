// « Ajouter tout seul les paiements sûrs » : un paiement de la banque dont tout est déjà connu entre dans Mes Dépenses sans clic. Éteint
// au départ, allumé par l'utilisateur seul (jamais l'assistant : lib/routes/auto-add.js). Ce qui est sûr : lib/sure-payment.js.
// - Seulement les opérations apparues après l'allumage : la première lecture qui suit note ce qui est déjà là (`known`) et n'ajoute rien.
//   Éteint puis rallumé, tout recommence : ce qui est arrivé entre-temps reste des questions.
// - Une seule décision par opération, retenue (`items`) : une question reste une question. Mais tant que quelque chose ne se lit pas (la
//   banque, Mes Dépenses, un groupe, un tricount), rien n'est décidé, et la carte attend comme avant.
// - Tout est relu juste avant l'envoi, dans le même tour que les clics (`sendIf` de lib/bank-box.js) : un doublon ajouté d'ailleurs se voit.
// - Un seul envoi, jamais refait sans l'utilisateur : réponse perdue, refus, Cortex arrêté au milieu → la carte redemande. Écrit sur le
//   disque avant de partir ; la référence de la banque empêche l'appli d'en faire deux, d'ici, d'un autre appareil ou d'un autre Cortex.
// - « Annuler » dure : l'empreinte de la dépense, prise juste après l'ajout, est gardée ici. Changée depuis, elle n'est pas retirée. Une
//   annulation, ou une dépense d'ici supprimée autrement (à la voix, dans l'appli : `_gone`), arrête ce magasin (`stops`) : Cortex redemande tant que l'utilisateur ne l'a pas de nouveau noté trois fois lui-même.
// `auto-add.json` des données locales : chiffré en entier ; des références, des empreintes et des dates, jamais un libellé ni un montant.
// Relu à chaque geste : deux Cortex sur les mêmes données ne s'effacent pas.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { judge, replay, shopId, isCard } = require('./sure-payment');
const { readable, dayOf } = require('./bank-cards');
const { printOf } = require('./spend-undo');

const DAY = 864e5;
const WAIT_MS = 4000; // plusieurs lectures finies ensemble font un seul passage
const MAX_PASS = 20;
const TRICOUNT_DAYS = 3; // un tricount qui ne se relit pas : attendu ce temps, puis la question reste
const SHOWN_DAYS = 7;
const KEEP_MS = 400 * DAY; // la banque garde 180 jours
const HALF = 0.5;

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const cents = (v) => Math.round(Math.abs(Number(v)) * 100);
// ce que la dépense dit, en empreinte : la même que celle partie d'ici ?
const sealOf = (e) => crypto.createHash('sha256').update(JSON.stringify([String(e.desc || ''), cents(e.amount), String(e.date).slice(0, 10), String(e.category || ''), e.myShare == null || e.myShare === '' ? null : cents(e.myShare), String(e.sharedWith || '')])).digest('hex');
const empty = () => ({ v: 1, since: null, known: null, items: {}, stops: {}, count: 0 });
class Later extends Error {} // quelque chose ne se lit pas : rien n'est décidé
class Doubt extends Error { constructor(why) { super(why); this.why = why; } }

/** Ce que la carte sait de plus que la liste (part proposée, mail, virement en face, choix commencé) → la raison de demander, ou null */
function cardDoubt(card) {
  if (card.retry || card.maybe.length || card.noted) return 'there';
  if (card.hint || card.suggest || card.shared) return 'shared';
  if (card.bank.mail.sure || card.bank.mail.maybe.length) return 'mail';
  if (card.bank.mirror) return 'back';
  if (card.picked) return 'picked'; // il a commencé à s'en occuper
  return card.decide || card.income ? 'ask' : null;
}

class AutoAdd {
  // settings / setSetting : lib/accounts.js ; undoer : lib/spend-undo.js ; onChange({ money }) : l'option, ou ce qui a été ajouté
  constructor({ dir, settings, setSetting, bankBox, spending, money, undoer, tricount, groups, onChange = () => {}, now = Date.now, waitMs = WAIT_MS }) {
    Object.assign(this, { settings, setSetting, bankBox, spending, money, undoer, tricount, groups, now, waitMs });
    this.file = path.join(dir, 'auto-add.json');
    this.dir = dir;
    this.rev = Date.now(); // grandit : la page ne recouvre pas un état par un plus vieux
    this.onChange = (what = {}) => { this.rev = Math.max(this.rev + 1, Date.now()); onChange(what); };
    this.gen = 0; // éteint, rallumé : le passage en route s'arrête
    this.running = null;
    this.turn = Promise.resolve();
  }
  on() { return this.settings().autoAdd === true; }

  // ---------- ce qui est gardé ----------
  async _read() {
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw fail('Ce que Cortex a ajouté tout seul ne se lit pas.', 500); }
    if (raw == null) return empty();
    const clear = await secrets.unprotect(raw); // verrouillé : l'erreur le dit
    try { return { ...empty(), ...JSON.parse(clear) }; } catch { throw fail('Ce que Cortex a ajouté tout seul ne se lit pas.', 500); } // jamais « rien » : tout repartirait
  }
  /** Lire, changer, écrire, d'une seule traite : `change(état)` ; ce qu'elle rend est rendu */
  _update(change) {
    const run = this.turn.then(async () => {
      const s = await this._read();
      const out = change(s);
      for (const [k, x] of Object.entries(s.items)) if (this.now() - x.at > KEEP_MS) delete s.items[k];
      const data = await secrets.protect(JSON.stringify(s));
      secrets.privateDir(this.dir);
      const tmp = `${this.file}.${process.pid}.tmp`;
      secrets.writePrivate(tmp, data);
      replaceFile(tmp, this.file);
      return out;
    });
    this.turn = run.catch(() => {});
    return run;
  }
  _item(ref, item) { return this._update((s) => { s.items[ref] = { ...item, at: item.at || this.now() }; }); }

  /** L'interrupteur. Écrit d'abord que le passé reste le passé, puis allume */
  async set(on) {
    if (on === this.on()) return; // un second appui, un autre appareil
    this.gen++;
    await this._update((s) => { s.known = null; s.since = null; });
    this.setSetting('autoAdd', on === true);
    this.onChange();
    if (on) this.tick().catch((e) => console.error('ajouts tout seuls :', e.message));
  }

  // ---------- un passage ----------
  kick() {
    if (!this.on() || this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick().catch((e) => console.error('ajouts tout seuls :', e.message)), this.waitMs);
    this.timer.unref?.();
  }
  /** → combien d'ajoutées. Un passage à la fois ; demandé pendant un autre, il le suit */
  tick() {
    if (this.running) { this.again = true; return this.running; }
    this.running = this._tick().finally(() => { this.running = null; if (this.again) { this.again = false; this.kick(); } });
    return this.running;
  }
  async _tick() {
    if (!this.on() || this.closed) return 0;
    const { gen } = this;
    const link = await this.bankBox.link();
    if (!link.connected || link.shut || link.expired || !this.spending.client.status().connected) return 0;
    const ops = await this.bankBox.readable();
    if (!ops.length) return 0;
    let s = await this._read();
    if (!s.known) {
      await this._update((x) => { if (this.gen === gen) Object.assign(x, { known: ops.map((o) => o.ref), since: localDay(this.now()) }); });
      return 0;
    }
    await this._settle();
    if (!await this._gone()) return 0;
    s = await this._read();
    const known = new Set(s.known);
    const { marks } = await this.bankBox._load();
    const open = ops.filter((o) => o.amount < 0 && o.bookedOn >= s.since && !known.has(o.ref) && !own(s.items, o.ref) && !own(marks, o.ref));
    if (open.length && this.tricount.status().lists.length) await this.tricount.refreshDue().catch(() => {}); // une fois par jour au plus, comme à l'accueil
    let n = 0;
    for (const o of open.slice(0, MAX_PASS)) {
      if (this.closed || !this.on() || this.gen !== gen) break;
      const r = await this._one(o, gen);
      if (r === 'added') n++;
      if (r === 'later') break;
    }
    if (n) this.onChange({ money: true });
    return n;
  }
  // une opération → 'added', 'ask' (la carte demande), 'none' (elle n'attend plus), 'later' (quelque chose ne se lit pas)
  async _one(op, gen) {
    let left = false; // l'envoi a commencé
    let fields = null;
    try {
      const first = await this._look(op); // la lecture d'il y a peu suffit pour dire non
      if (!first.sure) throw new Doubt(first.why);
      const r = await this.bankBox.sendIf(op.ref, async () => {
        const v = await this._look(op, true);
        if (!v.sure) throw new Doubt(v.why);
        if (this.closed || !this.on() || this.gen !== gen) throw new Later();
        fields = v.fields;
        const seal = sealOf({ ...fields, amount: op.amount, date: dayOf(op) });
        // un autre Cortex, ou un passage d'avant, s'en est déjà occupé
        const mine = await this._update((s) => { if (own(s.items, op.ref)) return false; s.items[op.ref] = { status: 'sending', at: this.now(), seal, shop: shopId(op.label) }; return true; });
        if (!mine) throw new Later();
        left = true;
        return fields;
      });
      if (r.already || r.linked || !r.expense?.id) { // écrite par quelqu'un d'autre : rien à annuler d'ici
        await this._update((s) => { if (s.items[op.ref]?.status !== 'sent') s.items[op.ref] = { status: 'theirs', at: this.now() }; });
        return 'none';
      }
      await this._update((s) => { Object.assign(s.items[op.ref], { status: 'sent', at: this.now(), id: String(r.expense.id) }); });
      await this._print(op.ref);
      return 'added';
    } catch (e) {
      if (e instanceof Doubt) { await this._item(op.ref, { status: 'ask', why: e.why }); return 'ask'; }
      if (!left) {
        if (!(e instanceof Later) && !e.status) console.error('ajouts tout seuls :', e.name);
        return e.done ? 'none' : 'later';
      }
      if (e.unsure) { await this._update((s) => { Object.assign(s.items[op.ref], { status: 'unsure' }); }); return 'later'; }
      await this._item(op.ref, { status: 'ask', why: e.maybe || e.status === 409 ? 'there' : 'refused' }); // refusée net : rien n'est parti, il décide
      return e.status === 409 && e.code !== 'old' ? 'ask' : 'later';
    }
  }
  // tout est relu, puis jugé → { sure, why, fields }
  async _look(op, fresh = false) {
    if (!isCard(op.label)) return { sure: false, why: 'card' };
    const { bankBox, spending } = this;
    const l = await bankBox.list({ fresh, all: true });
    if (l.error || l.bankError || l.shut || !l.account?.connected) throw new Later();
    const { marks } = await bankBox._load();
    if (this.money.leaving.size) throw new Later(); // il vient d'en supprimer une, et a dix secondes pour changer d'avis
    if (own(marks, op.ref)) throw new Later(); // reconnue pendant cette lecture : elle a sa réponse
    const { expenses } = await spending._remote();
    const s = await this._read();
    if (expenses.length < s.count * HALF) throw new Later(); // une liste coupée n'est pas une liste
    if (expenses.length !== s.count) await this._update((x) => { x.count = expenses.length; });
    const grouped = await this.groups.sharedOps();
    if (!grouped) throw new Later(); // un partage qu'on ne peut pas lire n'est pas « aucun partage »
    if (!this._tricountsRead(op)) { if (this._waited(op)) return { sure: false, why: 'tricount' }; throw new Later(); }
    const card = l.cards.find((c) => c.key === op.ref);
    if (!card) return { sure: false, why: l.likely.some((c) => c.key === op.ref) ? 'there' : 'ask' };
    const v = judge(op, await this._world(expenses, grouped, s.stops));
    const doubt = v.sure && (cardDoubt(card) || (v.category !== card.category && 'category'));
    if (doubt) return { sure: false, why: doubt };
    return { ...v, fields: v.sure ? { desc: card.desc, note: card.note, category: v.category } : null };
  }
  _tricountsRead(op) { return this.tricount.status().lists.every((l) => l.errorCode === 'gone' || (l.me && l.readAt && localDay(l.readAt) >= op.bookedOn)); }
  _waited(op) { return this.now() - Date.parse(op.bookedOn + 'T12:00:00') > TRICOUNT_DAYS * DAY; }
  /** Ce que la règle regarde (lib/sure-payment.js) */
  async _world(expenses, grouped, stops = {}) {
    const { bankBox, spending } = this;
    const ops = await bankBox.readable();
    const { marks } = await bankBox._load();
    const entries = this.tricount.status().lists.flatMap((l) => this.tricount.entries(l.id).filter((e) => e.active !== false).map((e) => ({ e, share: l.me && Object.hasOwn(e.shares || {}, l.me) ? e.shares[l.me] : null })));
    return {
      ops, marks, expenses, grouped, stops,
      mails: spending.purchases().filter((p) => p.open || !p.marks.some((id) => spending.state.mails[id]?.remoteId)), // celui qui a sa dépense est jugé par elle
      lines: entries.flatMap(({ e, share }) => [{ merchant: e.desc, amount: e.amount, date: e.date }, ...(share ? [{ merchant: e.desc, amount: share, date: e.date }] : [])]),
      waits: [
        ...ops.filter((o) => own(marks, o.ref)?.status === 'unsure').map((o) => ({ merchant: readable(o.label).name, amount: Math.abs(o.amount), date: dayOf(o) })),
        ...Object.values(spending.state.manual).filter((x) => x.status === 'unsure').map((x) => ({ merchant: x.merchant || '', amount: x.amount ?? null, date: x.date || localDay(x.at) })),
      ],
    };
  }
  // un envoi resté sans réponse (perdue, Cortex arrêté) : ce que la banque et l'appli en disent maintenant ; jamais un autre envoi
  async _settle() {
    const { items } = await this._read();
    const open = Object.keys(items).filter((k) => ['sending', 'unsure'].includes(items[k].status) || (items[k].status === 'sent' && !items[k].print));
    if (!open.length) return;
    if (open.some((k) => ['sending', 'unsure'].includes(items[k].status))) await this.bankBox.list({ fresh: true, brief: true, all: true });
    const { marks } = await this.bankBox._load();
    for (const ref of open) {
      const m = own(marks, ref);
      if (['sending', 'unsure'].includes(items[ref].status)) {
        if (m?.status === 'unsure') { if (items[ref].status === 'sending') await this._update((s) => { s.items[ref].status = 'unsure'; }); continue; }
        await this._update((s) => { s.items[ref] = m?.status === 'sent' && m.auto && m.id ? { ...s.items[ref], status: 'sent', id: String(m.id) } : { status: m ? 'theirs' : 'ask', why: 'refused', at: s.items[ref].at }; });
      }
      await this._print(ref);
    }
  }
  // une dépense ajoutée ici qu'il a retirée autrement (à la voix, dans l'onglet « Dépenses », dans l'appli) : comme « Annuler », ce magasin
  // est redemandé. Écrit ici : la marque de la banque s'efface quand il redemande la carte. → false : Mes Dépenses ne se lit pas
  async _gone() {
    const { items, count } = await this._read();
    if (!Object.values(items).some((x) => x.status === 'sent' && !x.gone)) return true;
    const book = await this.spending._remote().catch(() => null);
    if (!book || book.expenses.length < count * HALF) return false;
    const there = new Set(book.expenses.map((e) => String(e.id)));
    const left = (x) => x.status === 'sent' && !x.gone && !there.has(x.id);
    if (Object.values(items).some(left)) await this._update((s) => { for (const x of Object.values(s.items)) if (left(x)) { x.gone = this.now(); s.stops[x.shop] = this.now(); } });
    return true;
  }
  // l'empreinte de la dépense, seulement si elle est encore telle qu'elle est partie
  async _print(ref) {
    const x = (await this._read()).items[ref];
    if (x?.status !== 'sent' || x.print) return x?.print || null;
    const cur = await this.money._current(x.id).then((r) => r.cur, () => null);
    if (!cur || sealOf(cur) !== x.seal) return null;
    const print = printOf(cur);
    await this._update((s) => { if (s.items[ref]?.id === x.id) s.items[ref].print = print; });
    return print;
  }

  // ---------- « Annuler » ----------
  /** La dépense ajoutée seule quitte Mes Dépenses si elle n'a pas changé, et sa carte revient ; ce magasin est redemandé */
  async undo(ref) {
    ref = String(ref || '');
    const x = own((await this._read()).items, ref);
    if (x?.status === 'undone') return { ok: true, already: true }; // un second appui, un autre appareil
    if (!['sent', 'undoing'].includes(x?.status)) throw fail('Cortex n\'a pas ajouté cette dépense tout seul.', 404);
    if (this.undoing?.has(ref)) throw fail('L\'annulation est déjà en cours.', 409);
    (this.undoing ||= new Set()).add(ref);
    try {
      const print = await this._print(ref);
      let before;
      await this._update((s) => { before = own(s.stops, x.shop); s.stops[x.shop] = this.now(); s.items[ref].status = 'undoing'; }); // d'abord : un arrêt au milieu ne la fait pas revenir seule
      try { await this.undoer.drop({ from: 'bank', key: ref, id: x.id, print }); } catch (e) {
        await this._update((s) => { s.items[ref].status = 'sent'; if (before) s.stops[x.shop] = before; else delete s.stops[x.shop]; });
        throw e;
      }
      await this._update((s) => { Object.assign(s.items[ref], { status: 'undone', id: null, print: null, seal: null }); });
      return { ok: true };
    } finally { this.undoing.delete(ref); this.onChange({ money: true }); }
  }

  // ---------- l'écran ----------
  /** → { rev, on, days: [{ day, n, cents, items: [{ key, name, amount, category, date, changed }] }] } : ce qui s'est ajouté seul cette semaine */
  async status() {
    const out = { rev: this.rev, on: this.on(), days: [] };
    let items;
    try { ({ items } = await this._read()); } catch (e) { return { ...out, error: e.message }; }
    const from = localDay(this.now() - (SHOWN_DAYS - 1) * DAY);
    const list = Object.entries(items).filter(([, x]) => ['sent', 'undoing'].includes(x.status) && localDay(x.at) >= from);
    if (!list.length) return out;
    const book = await this.spending._remote().catch(() => this.spending.cache); // muette : ce que l'on savait
    const by = new Map((book?.expenses || []).map((e) => [String(e.id), e]));
    const days = new Map();
    for (const [key, x] of list) {
      const e = by.get(x.id);
      if (!e) continue; // retirée dans l'appli, ou appli muette : rien à en dire
      const day = localDay(x.at);
      days.set(day, [...(days.get(day) || []), { key, id: x.id, name: String(e.desc || e.category).slice(0, 80), amount: Number(e.amount), category: String(e.category || ''), date: String(e.date).slice(0, 10), at: x.at, changed: x.print ? printOf(e) !== x.print : sealOf(e) !== x.seal }]);
    }
    out.days = [...days].sort((a, b) => b[0].localeCompare(a[0])).map(([day, l]) => ({ day, n: l.length, cents: l.reduce((t, i) => t + cents(i.amount), 0), items: l.sort((a, b) => b.at - a.at) }));
    return out;
  }
  /** Ce que la règle aurait fait de ses paiements passés, à côté de ce qu'il a fait. Lit ce que Cortex sait déjà : rien n'est écrit, ni
   *  demandé à Mes Dépenses ou à la banque */
  async replay() {
    const book = this.spending.cache;
    if (!book?.expenses || this.now() - book.at > 100e3) throw fail('Ouvre d\'abord l\'écran Argent : Cortex compare avec les dépenses qu\'il vient d\'y lire.', 409);
    const grouped = await this.groups.sharedOps();
    if (!grouped) throw fail('Un groupe, un Tricount ou ta banque ne se lit pas pour l\'instant.', 409);
    const world = await this._world(book.expenses, grouped);
    return replay({ ...world, mails: this.spending.purchases() });
  }
  close() { this.closed = true; clearTimeout(this.timer); }
}

module.exports = { AutoAdd, cardDoubt, sealOf };
