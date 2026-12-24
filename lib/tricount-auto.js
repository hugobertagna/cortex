// « L'ajouter tout seul chaque mois » : un abonnement noté chaque mois dans un tricount (lib/tricount-write.js), écrit sans clic
// quand la banque montre le prélèvement suivant. Éteint au départ, allumé abonnement par abonnement, par l'utilisateur, après
// avoir vu ce qui sera écrit (`enable` compare avec ce que l'écran montrait) ; jamais par l'assistant.
// - Écrit seulement si tout est pareil : même marchand sur le relevé, même montant, payé par lui, mêmes membres, mêmes parts que
//   la dernière ligne, et un prélèvement un mois avant. `_verdict` le vérifie sur ce que Cortex sait, puis encore sur le
//   tricount relu juste avant d'écrire (`guard` de TricountWrite.add).
// - Au moindre doute, rien : « À noter dans Tricount » le propose, avec la raison (`doubts`). Jamais un prélèvement d'avant
//   l'allumage, ni de plus de FRESH_DAYS jours. Une opération en attente n'arrive jamais ici : lib/bank.js n'en rend pas.
// - Une fois par prélèvement : l'uuid vient du tricount et de la référence de la banque, donc le même sur deux Cortex, et le même
//   uuid ne fait pas deux lignes chez Tricount. Une ligne annulée ou retirée n'est jamais réécrite.
// - Deux échecs pour un prélèvement : dit une fois, plus d'essai. Tricount qui refuse (`stopped`) : plus d'essai du tout.
// Gardé dans `tricount-writes.json` (chiffré) : `autos` et `tries`. Du libellé de la banque, seulement l'empreinte de ses mots.
'use strict';
const crypto = require('crypto');
const { nameOf } = require('./bank-cards');
const { wordsOf } = require('./spend-words');
const { pairUp, stemOf, later, monthly, monthGap, sharesIn, plain, cents, num, localDay, skipKey } = require('./tricount-write');

const TICK_MS = 30 * 60e3;
const RETRY_MS = 20 * 60e3;
const FRESH_DAYS = 15;
const DOUBT_DAYS = 62; // un doute resté sans réponse n'est plus montré après
const HABIT_DAYS = 45;
const SHOWN_MS = 7 * 864e5; // une ligne ajoutée toute seule reste montrée une semaine
const SAME_DAY = 5;
const TRIES = 2;

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const eur = (c) => (c / 100).toFixed(2).replace('.', ',') + '\u00a0€';
const keyOf = (list, stem) => sha(`auto|${list}|${stem}`).slice(0, 24);
// les mots du marchand, en empreintes : rien du relevé n'est gardé lisible
const wordsIn = (label) => { const n = nameOf(String(label).replace(/\b(?:prlv|vir)\b/gi, ' ')); const w = wordsOf(n); return (w.length ? w : [n]).map((x) => sha('mot|' + x).slice(0, 16)).sort(); };
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameShares = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((u) => (a[u] || 0) === (b[u] || 0));
const membersOf = (l) => l.members.map((m) => m.uuid).sort();
const months = (days) => Math.max(1, Math.round(days / 30.44));

class TricountAuto {
  constructor({ write, notify = () => {}, onChange = () => {}, now = Date.now }) {
    Object.assign(this, { write, notify, onChange, now });
    this.running = null;
    write.auto = this;
  }

  // ---------- ce que l'on sait maintenant ----------
  _ctx(ops) {
    const { tricount } = this.write;
    const lists = this.write._lists().map((l) => ({ ...l, entries: tricount.entries(l.id) }));
    const { mine, debits, used } = pairUp(lists, ops);
    for (const d of debits) d.words = wordsIn(d.label);
    return { lists, mine, debits, used, today: num(localDay(this.now())), state: this.write.state };
  }
  /** Ce qui revient chaque mois et peut s'ajouter tout seul → [{ key, … }], avec le débit de la banque qui va avec la dernière ligne */
  _habits({ lists, mine, debits, used, today, state }) {
    const out = [];
    const seen = new Set();
    for (const x of [...mine].sort((a, b) => b.n - a.n)) { // la dernière ligne de chaque nom
      const key = keyOf(x.list.id, x.name);
      if (!x.name || seen.has(key)) continue;
      seen.add(key);
      if (!plain(x.e) || x.e.payer !== x.list.me || today - x.n > HABIT_DAYS) continue;
      if (!monthly(mine.filter((y) => y.list === x.list && y.name === x.name && y.c === x.c && y.e.payer === x.list.me && plain(y.e)).sort((a, b) => a.n - b.n))) continue;
      const ref = own(state.made, x.e.uuid)?.from;
      const debit = used.get(x) || debits.find((d) => 'bank:' + d.ref === ref && d.c === x.c);
      if (!debit) continue; // pas un prélèvement de sa banque : rien ne dirait quand l'écrire
      const list = lists.find((l) => l.id === x.list.id);
      out.push({ key, list: list.id, title: list.title, stem: x.name, desc: x.e.desc, date: x.e.date, c: x.c, shares: sharesIn(x.e), members: membersOf(list), words: debit.words });
    }
    return out;
  }
  // l'abonnement allumé est-il encore celui que l'on voit ?
  static same(rule, h) { return rule.c === h.c && sameShares(rule.shares, h.shares) && sameList(rule.members, h.members) && sameList(rule.words, h.words); }

  /** Un prélèvement et un abonnement allumé → { act: 'none' } | { act: 'doubt', why } | { act: 'write' }, avec la ligne à écrire */
  _verdict(rule, d, ctx) {
    const { lists, mine, debits, used, today, state } = ctx;
    const none = { act: 'none' };
    const list = lists.find((l) => l.id === rule.list);
    if (!list || d.date <= rule.since || d.n > today || today - d.n > DOUBT_DAYS) return none;
    const full = sameList(d.words, rule.words);
    if (!full && !d.words.some((w) => rule.words.includes(w))) return none;
    const price = d.c === rule.c;
    const twins = debits.filter((x) => x !== d && x.c === rule.c && sameList(x.words, rule.words) && (Math.abs(x.n - d.n) <= 20 || x.date.slice(0, 7) === d.date.slice(0, 7)));
    // un autre nom ou un autre prix : seulement si c'est bien le jour de l'abonnement, sinon c'est un autre achat
    if ((!full || !price) && (twins.length || monthGap(rule.date, d.date) > SAME_DAY || (!full && !price) || d.c > rule.c * 2 || d.c * 2 < rule.c)) return none;

    const before = Object.values(state.made).filter((m) => m.from === 'bank:' + d.ref);
    if (before.some((m) => m.status === 'there' || (m.status === 'sending' && !m.auto))) return none;
    const same = mine.filter((x) => x.list.id === list.id && x.name === rule.stem);
    if (same.some((x) => Math.abs(x.n - d.n) < 20 && (!used.get(x) || used.get(x) === d))) return none; // déjà notée
    const last = same.filter((x) => x.n < d.n).sort((a, b) => b.n - a.n)[0];
    const from = last ? { desc: last.e.desc, date: last.e.date } : rule;
    const line = { list: list.id, title: list.title, desc: later(from.desc, from.date, months(d.n - num(from.date))).slice(0, 80), amount: d.c / 100, date: d.date, ref: d.ref, shares: rule.shares };
    const key = skipKey(`${list.id}|${rule.stem}|${d.c}|${d.date.slice(0, 7)}`);
    if (own(state.skipped, key)) return none;
    const doubt = (why) => ({ act: 'doubt', why, key, line });

    const t = own(state.tries, d.ref);
    if (before.some((m) => m.status === 'gone')) return doubt('Tu as annulé cette ligne.');
    if (t?.removed) return doubt('Cette ligne a été retirée de Tricount.');
    if (t?.n >= TRIES) return doubt('Tricount n\'a pas répondu, deux fois de suite.');
    if (!price) return doubt(`Le prix a changé : ${eur(d.c)} au lieu de ${eur(rule.c)}.`);
    if (!full) return doubt('Le nom sur ton relevé a changé.');
    if (twins.length) return doubt('Deux prélèvements le même mois.');
    if (today - d.n > FRESH_DAYS) return doubt('Le prélèvement a plus de deux semaines.');
    if (!sameList(membersOf(list), rule.members)) return doubt('Les membres du tricount ont changé.');
    if (!last) return doubt('Les lignes d\'avant ne sont plus dans le tricount.');
    if (last.e.payer !== list.me) return doubt('La dernière a été payée par quelqu\'un d\'autre.');
    if (last.c !== rule.c) return doubt('La dernière ligne a un autre montant.');
    if (!plain(last.e) || !sameShares(sharesIn(last.e), rule.shares)) return doubt('Le partage de la dernière ligne a changé.');
    if (!debits.some((x) => x !== d && sameList(x.words, rule.words) && d.n - x.n > 20 && d.n - x.n <= HABIT_DAYS)) return doubt('Pas de prélèvement le mois d\'avant.');
    if (used.has(d) || this.write._like(list, { day: d.date, amount: line.amount, desc: line.desc }).length) return doubt('Une ligne qui ressemble y est déjà.');
    return { act: 'write', key, line };
  }
  _judge(ctx) {
    const rules = Object.values(ctx.state.autos);
    return rules.flatMap((rule) => ctx.debits.map((d) => ({ rule, d, ...this._verdict(rule, d, ctx) }))).filter((v) => v.act !== 'none').sort((a, b) => a.d.n - b.d.n);
  }
  /** Pour « À noter » : ce qui n'a pas été écrit et pourquoi ; soon : ce qui va l'être */
  doubts(ops) {
    if (!Object.keys(this.write.state.autos).length) return { list: [], soon: new Set() };
    const all = this._judge(this._ctx(ops));
    const once = new Map(all.filter((v) => v.act === 'doubt').reverse().map((v) => [v.key, v])); // une par mois
    return { list: [...once.values()].map(({ key, line: { shares, ...line }, why }) => ({ key, ...line, why })), soon: new Set(all.filter((v) => v.act === 'write').map((v) => v.d.ref)) };
  }

  // ---------- écrire ----------
  /** Lancé par le serveur (minuterie, banque relue) → combien de lignes écrites. Un passage à la fois. */
  tick() {
    this.running ||= this._tick().finally(() => { this.running = null; });
    return this.running;
  }
  async _tick() {
    const { write } = this;
    const state = await write._load(); // verrouillé : l'erreur remonte, rien n'est fait
    if (!Object.keys(state.autos).length || write.tricount.status().stopped) return 0;
    const ops = await write.bankBox.readable(); // banque verrouillée ou débranchée : vide
    if (!ops.length) return 0;
    let n = 0;
    for (const { rule, d } of this._judge(this._ctx(ops)).filter((v) => v.act === 'write')) {
      const t = own(state.tries, d.ref);
      if (t && this.now() - t.at < RETRY_MS) continue;
      if (write.tricount.status().stopped) break;
      if (await this._write(rule, d.ref, ops)) n++;
    }
    return n;
  }
  async _write(rule, ref, ops) {
    const { write } = this;
    const { state } = write;
    // relu à chaque fois : arrêté, annulé ou noté à la main entre-temps
    const look = () => {
      const ctx = this._ctx(ops);
      const v = state.autos[rule.key] === rule ? this._verdict(rule, ctx.debits.find((x) => x.ref === ref), ctx) : { act: 'none' };
      if (v.act !== 'write') throw fail('Rien n\'est parti.', 409, { doubt: true });
      return v.line;
    };
    let line = null;
    try {
      line = look();
      const r = await write.add({ id: sha(`cortex-tricount-auto|${rule.list}|${ref}`).slice(0, 32), from: 'bank:' + ref, ...line }, { auto: rule.key, guard: look });
      delete state.tries[ref];
      await write._save();
      if (!r.already) this.notify({ title: 'Ajouté au Tricount', body: `« ${r.desc} » dans « ${r.title} »`, url: '/m.html#argent', tag: null });
      this.onChange();
      return true;
    } catch (e) {
      if (e.doubt || e.maybe) { this.onChange(); return false; } // le tricount relu : la raison se lit maintenant dans « À noter »
      const n = write.tricount.status().stopped ? TRIES : (own(state.tries, ref)?.n || 0) + 1;
      // absent : cet uuid a déjà vécu puis a été retiré, d'un autre Cortex ou dans l'appli
      state.tries[ref] = e.absent ? { removed: true, at: this.now() } : { n, at: this.now() };
      await write._save();
      if (!e.absent && n >= TRIES && line) this.notify({ title: 'À noter dans Tricount', body: `« ${line.desc} » n'a pas pu être ajouté à « ${line.title} ». Il t'attend dans Argent.`, url: '/m.html#argent', tag: null });
      this.onChange();
      return false;
    }
  }

  // ---------- l'écran ----------
  // ce qui sera écrit la prochaine fois, avec les noms
  _next(h) {
    const list = this.write._lists().find((l) => l.id === h.list);
    const people = Object.entries(h.shares).map(([u, c]) => ({ name: u === list?.me ? null : list?.members.find((m) => m.uuid === u)?.name || '?', c }));
    return { key: h.key, title: list?.title || h.title, desc: later(h.desc, h.date, 1).slice(0, 80), amount: h.c / 100, shares: h.shares, people, day: Number(h.date.slice(8)) };
  }
  /** → { rules, habits, added } : allumés, possibles, et ce qui s'est ajouté tout seul cette semaine */
  async view() {
    const none = { rules: [], habits: [], added: [] };
    const { write } = this;
    let state;
    try { state = await write._load(); } catch { return none; }
    let ops = [];
    let shut = false;
    try { const link = await write.bankBox.link(); shut = Boolean(link.shut) || !link.connected; ops = await write.bankBox.readable(); } catch { shut = true; }
    const habits = ops.length ? this._habits(this._ctx(ops)) : [];
    const stopped = Boolean(write.tricount.status().stopped);
    const rules = Object.values(state.autos).map((rule) => {
      const h = habits.find((x) => x.key === rule.key);
      const on = write._lists().some((l) => l.id === rule.list);
      const note = !on ? 'Ce tricount n\'est plus branché : rien n\'est ajouté.' : stopped ? 'Tricount ne répond plus à Cortex : rien n\'est ajouté.' : shut ? 'Ta banque est verrouillée ou ne répond pas : rien n\'est ajouté.' : null;
      return { ...this._next(h && TricountAuto.same(rule, h) ? h : rule), note, changed: Boolean(h) && !TricountAuto.same(rule, h) };
    });
    const there = new Map(write._there().map((x) => [x.uuid, x]));
    const added = Object.entries(state.made).filter(([uuid, m]) => m.auto && m.status === 'there' && this.now() - m.at < SHOWN_MS && there.has(uuid))
      .map(([uuid, m]) => ({ uuid, title: m.title, desc: m.snap.desc, amount: m.snap.amount, date: m.snap.date, undo: there.get(uuid).undo, key: own(state.autos, m.auto) ? m.auto : null })).sort((a, b) => b.date.localeCompare(a.date));
    return { rules, habits: habits.filter((h) => !own(state.autos, h.key)).map((h) => this._next(h)), added };
  }
  async _habit(key) {
    await this.write._load();
    const h = this._habits(this._ctx(await this.write.bankBox.readable())).find((x) => x.key === key);
    if (!h) throw fail('Cet abonnement ne se voit plus chaque mois dans ton tricount et sur ton compte.', 404);
    return h;
  }
  /** Ce que l'écran montre avant d'allumer */
  async preview(key) { return this._next(await this._habit(String(key || ''))); }
  /** Après une ligne ajoutée à la main : l'abonnement qu'on peut allumer (ou dont le prix, le partage a changé), sinon null */
  async offer(uuid) {
    try {
      const m = own(this.write.state.made, uuid);
      const h = await this._habit(keyOf(m.list, stemOf(m.snap.desc)));
      const rule = own(this.write.state.autos, h.key);
      return h.date !== m.snap.date || (rule && TricountAuto.same(rule, h)) ? null : { key: h.key, changed: Boolean(rule) };
    } catch { return null; }
  }
  /** Le clic. seen : ce que l'écran montrait ; ce qui a changé depuis n'est pas ce qu'il a accepté */
  async enable(key, seen) {
    const h = await this._habit(String(key || ''));
    const now = this._next(h);
    if (!seen || seen.desc !== now.desc || cents(seen.amount) !== cents(now.amount) || !seen.shares || typeof seen.shares !== 'object' || !sameShares(seen.shares, now.shares)) throw fail('Cet abonnement a changé entre-temps : relis ce qui sera écrit.', 409);
    this.write.state.autos[h.key] = { ...h, since: localDay(this.now()), at: this.now() };
    await this.write._save();
    return { ok: true };
  }
  async disable(key) {
    const state = await this.write._load();
    if (!own(state.autos, String(key || ''))) throw fail('Il est déjà arrêté.', 404, { done: true });
    delete state.autos[key];
    await this.write._save();
    return { ok: true };
  }
}

module.exports = { TricountAuto, TICK_MS, RETRY_MS };
