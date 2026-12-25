// Les cartes de l'écran Argent rangées en lots, le plus sûr en haut (routes /api/spending/lots, écran public/spend-lots.js) :
// `known` déjà dans Mes Dépenses, `link` dépenses déjà notées à relier à leur débit, `twice` même achat vu deux fois, `add` à
// ajouter (« Envoyer plusieurs », lib/spend-batch.js), `old` plus de deux mois. Le reste, « Cortex hésite », garde sa carte.
// - Un lot est sûr quand montant au centime, date et marchand concordent et qu'aucune autre réponse n'est possible (`certain` et
//   `bankPairs` de lib/spend-settle.js, `pairs` ici, `rows` de public/spend-batch.js). Au moindre doute : une carte.
// - Un clic par lot. Tout est relu au clic : une ligne qui a changé reste, et c'est dit (`left`). Le même numéro (`id`, tiré par la
//   page) ne range jamais deux fois ; deux appareils passent l'un après l'autre.
// - `known`, `twice`, `old` ne changent rien dans Mes Dépenses : « Annuler » remet tout, tout de suite ou plus tard, sur n'importe
//   quel appareil. `link` y écrit un lien, qu'elle ne sait pas défaire : dix secondes pour annuler (linkSome de lib/bank-box.js).
// - Annulé en entier, un lot revient comme avant ; annulée seule ou décochée (`no`), une ligne redevient une carte et ne rentre
//   plus dans ce lot.
// `spend-lots.json` des données locales : des clés et des dates, jamais un nom ni un montant.
'use strict';
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');
const { factsOf, sameShop, dayDiff } = require('./spending');
const { settleKeys, found, NEAR_DAYS, TWIN_DAYS } = require('./spend-settle');
const { items: itemsOf } = require('../public/spending-view');
const { offered, rows, cents } = require('../public/spend-batch');

const DAY = 864e5;
const RUN_DAYS = 30; // un lot s'annule pendant un mois
const MAX_RUNS = 12;
const MAX_KEYS = 2000;
const KINDS = ['known', 'link', 'twice', 'old'];
const fail = (message, status, more = {}) => Object.assign(new Error(message), { status, ...more });
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const sources = (list) => { const by = { m: [], t: [], b: [] }; for (const k of list) by[k[0]]?.push(k.slice(2)); return by; };

/**
 * Le même achat vu par deux sources → [[à mettre de côté, celle qui reste]]. ready : les cartes sans question ; all : tout ce
 * qui a un montant, pour qu'un troisième achat au même prix fasse douter. La ligne de Tricount reste (elle dit le partage),
 * sinon l'opération de la banque ; deux cartes d'une même source sont deux achats.
 */
function pairs(ready, all) {
  const out = [];
  const near = (a, b) => cents(a.amount) === cents(b.amount) && dayDiff(a.date, b.date) <= TWIN_DAYS;
  const rank = { t: 0, b: 1, m: 2 };
  const facts = (i) => factsOf({ merchant: i.name, domain: i.card?.domain || '', amount: i.amount, date: i.date });
  for (const a of ready) {
    const same = all.filter((x) => x.key !== a.key && near(a, x));
    const b = same.length === 1 && ready.find((x) => x.key === same[0].key);
    if (!b || rank[a.key[0]] <= rank[b.key[0]] || dayDiff(a.date, b.date) > NEAR_DAYS || all.filter((x) => x.key !== b.key && near(b, x)).length !== 1) continue;
    if (sameShop(facts(a), facts(b))) out.push([a, b]);
  }
  return out;
}

class SpendLots {
  constructor({ dir, spending, tricountCards, bankBox, autoSort = null, onChange = () => {}, now = Date.now }) {
    Object.assign(this, { dir, spending, tricountCards, bankBox, autoSort, onChange, now });
    this.file = path.join(dir, 'spend-lots.json');
    this.state = { runs: [], behind: {}, no: {}, last: null }; // behind : carte de côté → celle qui reste ; no : lignes remises, plus jamais dans leur lot ; last : les derniers nombres lus (_tally)
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch (e) {
      if (e.code !== 'ENOENT') try { fs.renameSync(this.file, this.file + '.abime'); } catch { /* laissé */ }
    }
    bankBox.twinOf = (ref) => this._twin('b:' + ref); // « Mon compte » : ce que cache une ligne rangée comme doublon
    this.turn = Promise.resolve();
    this.reading = null;
  }
  _alone(run) {
    const mine = this.turn.then(run);
    this.turn = mine.catch(() => {});
    return mine;
  }
  _save() {
    secrets.privateDir(this.dir);
    secrets.writePrivate(this.file + '.tmp', JSON.stringify(this.state));
    replaceFile(this.file + '.tmp', this.file);
  }

  // ---------- ce qui est mis de côté derrière une autre carte ----------
  /** Lesquelles de ces clés sont mises de côté → Set ; toutes ensemble : 275 mails un par un figeaient le serveur près d'une minute */
  _aside(keys) {
    const mails = this.spending.ignoredAmong(sources(keys).m);
    return new Set(keys.filter((key) => { const k = key.slice(2); return key[0] === 'm' ? mails.has(k) : key[0] === 't' ? this.tricountCards.wasIgnored(k) : this.bankBox.wasIgnored(k); }));
  }
  async _ignore(keys, why = null) {
    const { m, t, b } = sources(keys);
    if (m.length) this.spending.ignore(m);
    if (t.length) this.tricountCards.ignore(t);
    if (b.length) await this.bankBox.ignore(b, why);
  }
  async _back(keys) {
    const { m, t, b } = sources(keys);
    if (m.length) this.spending.undoIgnore(m);
    if (t.length) this.tricountCards.undoIgnore(t);
    if (b.length) await this.bankBox.undoIgnore(b);
  }
  // sa jumelle a eu sa réponse : la carte de côté revient, et Mes Dépenses dit alors si elle y est déjà
  async _release() {
    const { behind } = this.state;
    const free = [];
    const aside = this._aside(Object.keys(behind));
    let gone = false;
    const waits = await this.bankBox.waitsAmong(Object.values(behind).filter((k) => k[0] === 'b').map((k) => k.slice(2)));
    for (const [key, keeper] of Object.entries(behind)) {
      if (!aside.has(key)) { delete behind[key]; gone = true; continue; } // remise à la main
      const k = keeper.slice(2);
      if (!(keeper[0] === 't' ? this.tricountCards.waits(k) : waits.has(k))) free.push(key);
    }
    if (free.length) { await this._back(free); for (const k of free) delete behind[k]; }
    if (free.length || gone) this._save();
    return free.length;
  }

  // ---------- les lots ----------
  /** Tout ce que l'écran montre ; deux demandes ensemble n'en font qu'une */
  view({ fresh = false } = {}) {
    if (fresh) return this._view(true);
    this.reading ||= this._view().finally(() => { this.reading = null; });
    return this.reading;
  }
  async _read(fresh) {
    const mails = await this.spending.list({ fresh, all: true });
    if (!mails.account.connected) return { off: true };
    const why = mails.error || mails.account.error;
    if (why) throw fail(why, 502, { told: true, key: ['auth', 'readonly'].includes(mails.account.errorCode) }); // la page le dit déjà, avec sa liste
    const [tri, bank] = await Promise.all([this.tricountCards.list({ all: true }), this.bankBox.list({ fresh })]);
    return { mails, tri, bank };
  }
  // ---------- le nombre de la pastille quand quelque chose ne se lit pas ----------
  /** count : ce qui se lit (null : rien) ; link : le lot « À relier » y est ; down : ce qui ne se lit pas, sinon null.
   *  → { held, down } : held = les questions d'avant qu'on ne peut plus relire, encore à compter ; null si on ne l'a jamais su */
  _tally(count, link, down) {
    const { last } = this.state;
    if (!count) return { held: last && last.spending + last.tricount + last.bank + last.lots + last.link, down };
    const now = { ...count, lots: count.lots - link, link };
    if (down && last) Object.assign(now, { bank: last.bank, link: last.link }); // seule la banque manque : le reste suit les réponses
    if ((!down || last) && Object.keys(now).some((k) => now[k] !== last?.[k])) { this.state.last = now; this._save(); } // des nombres seulement ; gardés : un serveur qui redémarre verrouille la banque
    return down ? { held: last && last.bank + last.link, down } : { held: 0, down: null };
  }
  /** Trop long à lire : comme ce qui ne se lit pas (lib/pending.js) */
  mute() { return this._tally(null, 0, { text: 'Tes questions sur ton argent mettent trop de temps à se lire.', act: 'retry', label: 'Réessayer' }); }
  async _view(fresh = false) {
    const none = { ready: false, error: null, lots: [], hold: {}, doubt: 0, pairs: [], typed: [], tooOld: null, linking: null, runs: [], count: { spending: 0, tricount: 0, bank: 0, lots: 0 } };
    let read;
    try {
      read = await this._read(fresh);
      if (!read.off && await this._release()) read = await this._read(false);
    } catch (e) {
      const down = e.key ? { text: 'Mes Dépenses refuse la clé de Cortex.', act: 'money', label: 'Changer la clé' } : { text: e.told ? e.message : 'Tes questions sur ton argent ne se lisent pas.', act: 'retry', label: 'Réessayer' };
      return { ...none, error: e.message, ...(e.told ? { told: true } : {}), ...this._tally(null, 0, down) };
    }
    if (read.off) { if (this.state.last) { this.state.last = null; this._save(); } return none; }
    const { mails, tri, bank } = read;
    const all = itemsOf({ mails, tri, bank });
    const now = all.filter((i) => !i.card?.old);
    const by = new Map(all.map((i) => [i.key, i]));
    const { no } = this.state;
    const hold = {};
    const lots = [];
    const put = (id, list) => { for (const x of list) if (x.key) hold[x.key] = id; if (list.length) lots.push({ id, items: list }); };
    const from = (i) => (i.key[0] === 't' && i.card?.title ? { title: i.card.title } : {}); // quel Tricount
    const line = (i, more = {}) => ({ key: i.key, name: i.name, date: i.date, amount: i.amount ?? null, ...from(i), ...more });
    const free = (i) => i && !hold[i.key];

    // déjà dans Mes Dépenses : la carte n'a plus rien à demander
    const book = await this.spending._remote();
    const { tri: purchases, pairs: sure } = found(this, book.expenses);
    put('known', sure.map(([p, r]) => [by.get((purchases.includes(p) ? 't:' : 'm:') + p.key), r]).filter(([i]) => i)
      .map(([i, r]) => {
        const share = i.key[0] === 't' ? this.tricountCards.shareLeft(i.key.slice(2), r.e, book.expenses) : null; // notée au prix entier
        return line(i, { to: { id: String(r.id), desc: String(r.e.desc || '').slice(0, 80), date: r.date }, ...(share == null ? {} : { share }) });
      }));

    // une dépense déjà notée et son débit : une carte de la banque à comparer, ou une opération rangée toute seule
    const link = bank.link || { sure: [], doubt: [], old: 0, since: null };
    const ties = link.sure.map((x) => ({ ...x, key: 'b:' + x.key }));
    put('link', ties.filter((x) => !own(no, x.key)));

    // le même achat, vu par deux sources
    const money = all.filter((i) => i.amount != null);
    const hidden = [...(mails.waiting || []), ...(mails.offBank || [])].filter((x) => x.amount != null).map((x) => ({ key: 'm:' + x.key, amount: x.amount, date: x.date }));
    const ready = now.filter((i) => i.group === 'ready' && free(i) && i.amount != null && !i.card.unsure && !i.card.owed && !i.card.taken && !i.card.noForm && !i.card.retry);
    put('twice', pairs(ready, [...money, ...hidden]).filter(([a, b]) => !own(no, a.key) && !own(no, b.key)).map(([a, b]) => line(a, { behind: b.key, to: { desc: b.name, date: b.date, ...from(b) } })));

    // prêtes à partir : le tri d'« Envoyer plusieurs », jamais une qui ressemble à une autre
    const send = rows(offered(now)).filter((r) => r.sure && free(r.item)).map((r) => line(r.item));
    if (send.length > 1) put('add', send);

    put('old', all.filter((i) => i.card?.old && i.key[0] !== 'b' && free(i) && !own(no, i.key)).map((i) => line(i)));

    const left = all.filter((i) => (!i.card?.old || own(no, i.key)) && free(i));
    const n = (l) => left.filter((i) => l.includes(i.key[0])).length;
    const count = { spending: n('m'), tricount: n('tc') + (tri.later?.asks || 0), bank: n('b'), lots: lots.filter((l) => l.id !== 'old').length }; // un lot : une décision
    const shut = bank.connected && (bank.shut ? { text: bank.locked ? 'Ta banque attend ton mot de passe Cortex.' : bank.bankError, act: 'bank', label: bank.locked ? 'Déverrouiller' : 'Voir' }
      : bank.error && !bank.old ? { text: bank.error, act: 'retry', label: 'Réessayer' } : null);
    return {
      ...none, ready: true, lots, hold, doubt: left.length, pairs: [...ties.filter((x) => x.loose && own(no, x.key)).map((x) => ({ ...x, why: 'tu l\'as décochée' })), ...link.doubt.map((x) => ({ ...x, key: 'b:' + x.key }))], typed: (mails.typed || []).map((x) => ({ ...x, key: 'm:' + x.key })),
      tooOld: link.old ? { count: link.old, since: link.since } : null, linking: bank.linking || null, runs: this._runs(),
      count, ...this._tally(count, Number(lots.some((l) => l.id === 'link')), shut || null),
    };
  }

  // ---------- ranger un lot, l'annuler ----------
  _runs() {
    const since = this.now() - RUN_DAYS * DAY;
    const names = new Map([...this.spending._cards().map((c) => ['m:' + c.key, { name: c.merchant, amount: c.amount, date: c.date }]), ...this.tricountCards.purchases().map((c) => ['t:' + c.key, { name: c.merchant || 'Dépense Tricount', amount: c.amount, date: c.date }])]);
    const runs = this.state.runs.filter((r) => r.at > since);
    const aside = this._aside(runs.flatMap((r) => (r.lot === 'known' ? [] : r.keys)));
    return runs.map((r) => ({
      id: r.id, lot: r.lot, at: r.at,
      items: this._held(r, aside).map((k) => ({ key: k, ...(names.get(k) || { name: k[0] === 'b' ? this.bankBox.nameFor(k.slice(2)) : 'Dépense', amount: null, date: null }) })),
    })).filter((r) => r.items.length).sort((a, b) => b.at - a.at);
  }
  // celles de ce lot qui sont encore rangées ; aside : déjà lu pour plusieurs lots
  _held({ lot, keys }, aside = lot === 'known' ? null : this._aside(keys)) {
    if (lot === 'known') {
      const { m, t } = sources(keys);
      const [mails, tri] = [this.spending.settledAmong(m), this.tricountCards.settledAmong(t)];
      return keys.filter((k) => (k[0] === 't' ? tri : mails).has(k.slice(2)));
    }
    return keys.filter((k) => aside.has(k) && (lot !== 'twice' || Boolean(own(this.state.behind, k))));
  }
  /** Un paiement rangé derrière sa ligne de Tricount, qui attend encore : pas dans les dépenses (lib/money-answer.js) */
  stillDue(ref) { const k = own(this.state.behind, 'b:' + ref); return k?.[0] === 't' && this.tricountCards.waits(k.slice(2)); }
  // le nom de la carte de Tricount qui reste, pour une ligne de banque rangée derrière elle
  _twin(key) {
    const k = own(this.state.behind, key);
    const name = k?.[0] === 't' && this.tricountCards.nameOf(k.slice(2));
    return name ? String(name).slice(0, 80) : null;
  }
  // les lignes décochées redeviennent des cartes
  _refuse(lot, keys) {
    if (!keys.length) return;
    if (lot === 'known') {
      const { m, t } = sources(keys);
      this.spending.keepCards(m);
      this.tricountCards.keepCards(t);
    } else for (const k of keys) this.state.no[k] = this.now();
    this._save();
  }
  /** Le clic sur un lot. items : [{ key, to }], les lignes cochées ; to : la dépense montrée à côté ; no : les clés
   *  décochées → { done, left } */
  apply({ id, lot, items, no = [] }) {
    if (!/^[\w-]{16,64}$/.test(String(id || '')) || !KINDS.includes(lot)) return Promise.reject(fail('Demande illisible : recharge la page.', 400));
    const list = (Array.isArray(items) ? items : []).map((x) => ({ key: String(x?.key || ''), to: String(x?.to || '') }));
    if (!list.length || list.length > MAX_KEYS || list.some((x) => !/^[mtb]:./.test(x.key)) || new Set(list.map((x) => x.key)).size !== list.length) return Promise.reject(fail('Coche au moins une ligne, puis réessaie.', 400));
    const off = (Array.isArray(no) ? no : []).map(String).filter((k) => /^[mtb]:./.test(k) && !list.some((x) => x.key === k)).slice(0, MAX_KEYS);
    if (lot === 'link') return this.bankBox.linkSome({ id, items: list.map((x) => ({ key: x.key.slice(2), to: x.to })) }).then((linking) => { this._refuse(lot, off); return { linking }; });
    return this._alone(async () => {
      const was = this.state.runs.find((r) => r.id === id); // réponse perdue, double appui
      if (was) return { done: this._held(was).length, left: was.left }; // Cortex arrêté au milieu : ce qui est vraiment rangé
      const now = await this.view({ fresh: true });
      if (now.error || !now.ready) throw fail(now.error || 'Mes Dépenses n\'est plus branchée : rien n\'a changé.', 502);
      const there = new Map((now.lots.find((l) => l.id === lot)?.items || []).map((x) => [x.key, x]));
      this._refuse(lot, off.filter((k) => there.has(k)));
      const go = list.filter((x) => there.has(x.key) && (lot !== 'known' || there.get(x.key).to.id === x.to)).map((x) => x.key);
      const run = { id, lot, at: this.now(), keys: go, left: list.length - go.length };
      if (go.length) {
        if (lot === 'twice') for (const k of go) this.state.behind[k] = there.get(k).behind;
        this.state.runs = [run, ...this.state.runs].slice(0, MAX_RUNS); // sur le disque avant : arrêté au milieu, ça s'annule quand même
        this._save();
        if (lot === 'known') {
          const only = new Map(go.map((k) => [k.slice(2), there.get(k).to.id]));
          const done = new Set(await settleKeys({ spending: this.spending, tricountCards: this.tricountCards, only }));
          run.keys = go.filter((k) => done.has(k.slice(2)));
          this.tricountCards.askShare(run.keys.filter((k) => k[0] === 't' && there.get(k).share != null).map((k) => k.slice(2)));
        } else {
          await this._ignore(go, lot === 'twice' ? 'twice' : null);
          const aside = this._aside(go);
          run.keys = go.filter((k) => aside.has(k));
        }
        run.left = list.length - run.keys.length;
        this._save();
      }
      this.onChange();
      return { done: run.keys.length, left: run.left };
    });
  }
  /** « Annuler » : tout le lot, ou une seule ligne (key), qui redevient une carte → { undone } */
  undo({ id, key = null }) {
    return this._alone(async () => {
      const run = this.state.runs.find((r) => r.id === id);
      if (!run) throw fail('Ce rangement est trop vieux pour s\'annuler ici. Regarde dans « Ignorées ».', 404);
      const keys = this._held(run).filter((k) => !key || k === key);
      if (run.lot === 'known') {
        const again = !key && !this.autoSort?.on(); // le tri tout seul la rangerait aussitôt de nouveau
        const { m, t } = sources(keys);
        for (const [cards, list] of [[this.spending, m], [this.tricountCards, t]]) cards.together(() => { for (const k of list) cards.unsettle(k, { again }); });
      } else {
        await this._back(keys);
        for (const k of keys) { delete this.state.behind[k]; if (key) this.state.no[k] = this.now(); }
      }
      run.keys = run.keys.filter((k) => !keys.includes(k));
      if (!run.keys.length) this.state.runs = this.state.runs.filter((r) => r !== run);
      this._save();
      this.onChange();
      return { undone: keys.length };
    });
  }
  /** « Annuler » pendant les dix secondes, puis « Arrêter » */
  stop() { return { linking: this.bankBox.stopLink() }; }
  /** Une paire que Cortex n'ose pas relier : « C'est la même » */
  same({ id, key, to }) { return this.bankBox.linkSome({ id, items: [{ key: String(key || '').slice(2), to }], sure: false }).then((linking) => ({ linking })); }
  /** « Ce n'est pas la même » : une carte rangée toute seule redevient une question */
  async apart(key) {
    const k = String(key || '');
    const r = k[0] === 'b' ? await this.bankBox.notSame(k.slice(2)) : k[0] === 'm' ? await this.spending.notSame(k.slice(2)) : null;
    if (!r) throw fail('Demande illisible : recharge la page.', 400);
    this.onChange();
    return r;
  }
}

module.exports = { SpendLots, pairs };
