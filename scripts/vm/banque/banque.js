// Ce que fait le service cortex-banque : une liste fermée d'ordres (ORDERS), et trois lectures par jour (HOURS). Aucun
// ordre ne rend la clé, l'identifiant de l'accord, celui du compte ni un IBAN. Menaces et limites : docs/banque/SECURITE.md.
//
// Contenu du coffre (coffre.js), tout chiffré : { key, certificate, certificateUntil, application, agreement: { session, application,
// account, hash, until, ended }, closing: [{ session, application } à terminer], operations, waiting (en cours, remplacée à chaque lecture),
// reads: [heures des lectures], alone: [celles faites sans clic], lastRead, error, next }
'use strict';
const crypto = require('crypto');
const { Coffre } = require('./coffre');
const { createApi, isId, LIVE } = require('./api');
const { createCertificate } = require('./certificat');
const { pick, settle, merge } = require('./operations');
const { Refus } = require('./erreur');

const DAY = 864e5;
const BANK = { name: 'La Banque Postale', country: 'FR' };
const CURRENT = 'CACC'; // compte courant ; OTHR = la banque ne dit pas le genre
const LINK_MS = 15 * 60e3; // le temps de donner son accord chez la banque
const RENEW_MS = 14 * DAY;
const FIRST_DAYS = 89; // la première lecture
const OVERLAP_DAYS = 10;
const KEEP_DAYS = 180;
// sans l'utilisateur, 4 accès par 24 h : règlement (UE) 2018/389, article 36, paragraphe 5 ; un accès peut tenir en
// plusieurs pages (Autorité bancaire européenne, question 2018_4210). Les clics comptent aussi : rien ne dit à la
// banque que l'utilisateur est là (il faudrait envoyer son adresse internet).
const MAX_READS = 4;
const RETRY_MS = 6 * 3600e3; // après un échec (FAQ d'Enable Banking)
// sans clic : trois par jour, dans la demi-heure qui suit ces heures-là ; la quatrième reste pour son clic
const HOURS = [6, 13, 19];
const SPREAD = 20; // minutes, tirées au hasard ; tick passe toutes les 10
const MAX_ALONE = MAX_READS - 1;
const ALONE_MS = DAY - 30 * 60e3; // celle d'hier à la même heure, un peu plus tard, ne retarde pas celle d'aujourd'hui
const GAP_MS = 2 * 3600e3; // lue il y a moins longtemps : la suivante attend l'heure d'après
const WAIT_MS = 3600e3; // retenue plus longtemps par le maximum : elle saute, sinon elle décalerait toutes les suivantes
const MAX_PAGES = 100;
const READ_MS = 5 * 60e3; // une lecture entière, toutes ses pages
const MAX_OPERATIONS = 20000;

const LOCKED = 'La banque est verrouillée : tape ton mot de passe Cortex.';
const same = (a, b) => {
  const [x, y] = [a, b].map((s) => crypto.createHash('sha256').update(String(s)).digest());
  return typeof a === 'string' && a !== '' && crypto.timingSafeEqual(x, y);
};

class Banque {
  constructor({ dir, redirect, net = LIVE, now = Date.now, onError = () => {} }) {
    this.vault = new Coffre({ dir });
    this.redirect = redirect;
    this.net = net;
    this.now = now;
    this.onError = onError;
    this.pending = null; // { state, expires, application } : un accord demandé, en mémoire seulement
    this.wrong = { count: 0, until: 0 };
    this.reading = false;
    this._last = Promise.resolve();
    this._timer = null;
  }

  // ce qui touche au coffre ou à la banque : un à la fois
  _queue(fn) {
    const p = this._last.then(fn);
    this._last = p.catch(() => {});
    return p;
  }
  async idle() { let p; do { p = this._last; await p; } while (p !== this._last); }
  start() { this._timer = setInterval(() => this.tick(), 10 * 60e3); this._timer.unref(); }
  stop() { clearInterval(this._timer); this.pending = null; this.vault.lock(); }

  async order({ order, ...args }) {
    if (typeof order !== 'string' || !Object.hasOwn(ORDERS, order)) throw new Refus('order', 'Ordre inconnu.');
    return ORDERS[order](this, args);
  }

  _open() {
    if (!this.vault.unlocked) throw this.vault.exists ? new Refus('locked', LOCKED) : new Refus('new', "La banque n'est pas encore préparée.");
    return this.vault.content;
  }
  _save(change) { this.vault.save({ ...this.vault.content, ...change }); }
  _api(application = this._open().application) { return createApi({ key: this._open().key, application, net: this.net, now: this.now }); }
  _live(c = this.vault.content) { return Boolean(c?.agreement) && !c.agreement.ended && c.agreement.until > this.now(); }
  _recent(c = this.vault.content) { return (c.reads || []).filter((t) => this.now() - t < DAY); }
  _alone(c = this.vault.content) { return (c.alone || []).filter((t) => this.now() - t < ALONE_MS); }
  // l'heure où le maximum laisse de nouveau lire sans clic ; 0 : maintenant
  _free(asked) {
    const from = (list, max, ms) => (list.length < max ? 0 : list[list.length - max] + ms);
    return Math.max(from(this._recent(), MAX_READS, DAY), asked ? 0 : from(this._alone(), MAX_ALONE, ALONE_MS));
  }

  status() {
    if (!this.vault.exists) return { state: 'new' };
    if (!this.vault.unlocked) return { state: 'locked' };
    const c = this.vault.content;
    const common = { application: Boolean(c.application), certificateUntil: c.certificateUntil, redirect: this.redirect };
    if (!c.agreement) return { state: 'unlinked', ...common };
    const { until } = c.agreement;
    return {
      state: !this._live() ? 'expired' : until - this.now() <= RENEW_MS ? 'renew' : 'ok', ...common, until, lastRead: c.lastRead,
      error: c.error, count: c.operations.length, readsLeft: Math.max(0, MAX_READS - this._recent().length), reading: this.reading,
    };
  }

  async prepare({ password }) {
    if (!this.vault.exists) {
      if (typeof password !== 'string') throw new Refus('password', 'Tape ton mot de passe Cortex.');
      const c = await createCertificate(new Date(this.now()));
      await this.vault.create(password, { key: c.key, certificate: c.certificate, certificateUntil: c.until.getTime(), application: null, agreement: null, closing: [], operations: [], waiting: [], reads: [], alone: [], lastRead: null, error: null, next: 0 });
    }
    return { certificate: this._open().certificate };
  }

  // old : le mot de passe d'avant, quand le mot de passe Cortex a changé. Freiné : 5 ratés, une minute, puis le double.
  async unlock({ password, old }) {
    if (!this.vault.exists) this._open();
    if (typeof password !== 'string' || (old !== undefined && typeof old !== 'string')) throw new Refus('password', 'Tape ton mot de passe Cortex.');
    await this._braked(async () => {
      if (old !== undefined) await this.vault.rewrap(old, password);
      if (!this.vault.unlocked) await this.vault.unlock(password);
      else if (old === undefined) await this.vault.check(password);
    });
    this.tick();
    return this.status();
  }

  async _braked(fn) {
    if (this.wrong.until > this.now()) throw new Refus('busy', "Trop d'essais ratés : attends un peu, puis réessaie.");
    try { await fn(); } catch (e) {
      if (e.code === 'password' && ++this.wrong.count % 5 === 0) this.wrong.until = this.now() + Math.min(60e3 * 2 ** (this.wrong.count / 5 - 1), 3600e3);
      throw e;
    }
    this.wrong = { count: 0, until: 0 };
  }

  // password : exigé pour une application qui n'est pas celle déjà gardée. Sans lui, un Cortex piraté pourrait faire donner
  // l'accord à la sienne. La nouvelle n'est gardée que par finish.
  async link({ application, password }) {
    const c = this._open();
    const app = application ?? c.application;
    if (!isId(app)) throw new Refus('application', "L'identifiant de l'application a cette forme : aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.");
    if (app !== c.application) {
      if (typeof password !== 'string') throw new Refus('password', 'Tape ton mot de passe Cortex pour utiliser cette application.');
      await this._braked(() => this.vault.check(password));
    }
    const api = this._api(app);
    const known = await api('GET', '/application');
    if (known.environment !== 'PRODUCTION') throw new Refus('refused', 'Ton application Enable Banking est en mode « Sandbox » (fausses banques) : crée-en une en « Production ».');
    if (known.active !== true) throw new Refus('refused', "Ton application Enable Banking n'est pas encore active : sur leur site, « Activate by linking accounts ».");
    if (!Array.isArray(known.redirect_urls) || !known.redirect_urls.includes(this.redirect)) throw new Refus('refused', `Dans ton application Enable Banking, l'adresse de retour doit être exactement : ${this.redirect}`);
    const { aspsps } = await api('GET', '/aspsps', { params: { country: BANK.country, psu_type: 'personal', service: 'AIS' } });
    const bank = Array.isArray(aspsps) && aspsps.find((b) => b?.name === BANK.name && b.country === BANK.country);
    // la durée que la banque annonce, jamais supposée ; 5 minutes de moins : la demande ne doit pas la dépasser
    const max = bank ? Number(bank.maximum_consent_validity) * 1000 : 0;
    if (!(max > 600e3)) throw new Refus('refused', `Enable Banking ne propose plus ${BANK.name}, ou ne dit pas la durée de l'accord.`);
    const state = crypto.randomBytes(32).toString('base64url');
    const asked = await api('POST', '/auth', { body: {
      access: { valid_until: new Date(this.now() + Math.min(max, 180 * DAY) - 300e3).toISOString(), transactions: true, balances: false },
      aspsp: BANK, state, redirect_url: this.redirect, psu_type: 'personal', language: 'fr',
    } });
    let url = null;
    try { url = new URL(asked.url); } catch { /* refusé dessous */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !/(^|\.)enablebanking\.com$/.test(url.hostname)) throw new Refus('format', 'Le lien reçu ne mène pas chez Enable Banking : refusé.');
    this.pending = { state, expires: this.now() + LINK_MS, application: app };
    return { url: url.href, state, expiresAt: this.pending.expires };
  }

  async finish({ state, code, error }) {
    this._open();
    const p = this.pending;
    if (!p || p.expires <= this.now() || !same(state, p.state)) throw new Refus('state', "Cette réponse ne vient pas de la demande en cours (elle a peut-être expiré) : recommence « Relier ».");
    this.pending = null; // une seule fois
    if (error !== undefined) throw error === 'access_denied' ? new Refus('cancelled', "Tu n'as pas donné ton accord : rien n'a changé.") : new Refus('bank', "La banque a signalé un problème pendant l'accord : recommence « Relier ».");
    if (typeof code !== 'string' || !code || code.length > 4096) throw new Refus('expired', 'La réponse de la banque est incomplète : recommence « Relier ».');
    const { application } = p;
    const api = this._api(application);
    const s = await api('POST', '/sessions', { body: { code } });
    if (!isId(s.session_id)) throw new Refus('format', "Réponse inattendue d'Enable Banking : vérifie tes accords sur enablebanking.com/data-sharing-consents.");
    const { agreement: before, closing, operations } = this._open();
    const account = pickAccount(s.accounts);
    const got = { session: s.session_id, application }; // un accord se lit et se termine avec l'application qui l'a obtenu
    if (!account) {
      this._save({ closing: [...closing, got] });
      await this._close();
      throw new Refus('account', "Il faut un compte courant, et un seul : chez Enable Banking, lie seulement ton compte courant à l'application, puis recommence.");
    }
    const until = Date.parse(s.access?.valid_until);
    if (!(until > this.now())) { this._save({ closing: [...closing, got] }); await this._close(); throw new Refus('format', "Enable Banking ne dit pas jusqu'à quand vaut l'accord : rien n'est relié."); }
    // ni IBAN, ni nom : jetés ici. hash : pour savoir si c'est le même compte qu'avant.
    const hash = typeof account.identification_hash === 'string' ? account.identification_hash.slice(0, 200) : null;
    const other = Boolean(before) && before.hash !== hash;
    this._save({
      application, agreement: { ...got, account: account.uid, hash, until, ended: false }, closing: before && !before.ended ? [...closing, { session: before.session, application: before.application }] : closing,
      error: null, next: 0, ...(other ? { operations: [], waiting: [], lastRead: null } : { operations }),
    });
    await this._close();
    this.tick({ asked: true }); // tout de suite : beaucoup de banques ne donnent tout l'historique que pendant la première heure
    return this.status();
  }

  // les accords dont on ne veut plus, terminés chez Enable Banking ; un échec : retenté à la lecture suivante
  async _close() {
    for (const x of this.vault.content.closing) {
      try { await this._end(x); } catch (e) { this.onError('fin d\'un ancien accord', e); continue; }
      this._save({ closing: this.vault.content.closing.filter((y) => y.session !== x.session) });
    }
  }
  async _end({ session, application }) {
    try { await this._api(application)('DELETE', `/sessions/${session}`); } catch (e) { if (e.code !== 'ended') throw e; }
  }

  // la lecture du matin, du midi ou du soir, si elle est due. Jamais d'erreur : l'état la dit. asked : elle suit un accord
  // qu'il vient de donner, ce n'est pas une des trois
  tick({ asked = false } = {}) {
    return this._queue(async () => {
      if (!this.vault.unlocked || !this._live() || this.now() < (this.vault.content.next || 0)) return;
      const free = this._free(asked);
      if (free) { if (free - this.now() > WAIT_MS) this._save({ next: nextRead(this.now()) }); return; }
      await this._fetch({ alone: !asked });
    }).catch((e) => this.onError('lecture sans clic', e));
  }

  async read({ fresh }) {
    if (fresh === true) {
      await this._queue(async () => {
        this._open();
        if (!this._live()) throw new Refus('unlinked', "La banque n'est pas reliée, ou l'accord est fini : « Relier ».");
        if (this._recent().length >= MAX_READS) {
          const at = new Date(Math.min(...this._recent()) + DAY);
          throw new Refus('limit', `Déjà ${MAX_READS} lectures en 24 heures, le maximum chez la banque. La prochaine : ${at.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.`);
        }
        await this._fetch();
      });
    }
    const c = this._open();
    if (!c.agreement) throw new Refus('unlinked', "La banque n'est pas reliée.");
    return { operations: c.operations, waiting: c.waiting || [], lastRead: c.lastRead };
  }

  async _fetch({ alone = false } = {}) {
    const start = this.now();
    this._save({ reads: [...this._recent(), start], alone: [...this._alone(), ...(alone ? [start] : [])] }); // compté avant de partir, même si elle échoue
    this.reading = true;
    try {
      const got = await this._transactions();
      const c = this.vault.content;
      this._save({ operations: merge(c.operations, got.operations, { since: isoDay(start - KEEP_DAYS * DAY) }), waiting: got.waiting, lastRead: start, error: null, next: nextRead(start) });
    } catch (e) {
      const known = e instanceof Refus;
      this._save({
        error: { message: known ? e.message : 'Problème inattendu pendant la lecture.', code: known ? e.code : 'failed', at: start }, next: start + RETRY_MS,
        ...(e.code === 'ended' ? { agreement: { ...this.vault.content.agreement, ended: true } } : {}),
      });
      throw e;
    } finally { this.reading = false; }
    await this._close();
  }
  async _transactions() {
    const { agreement, lastRead } = this.vault.content;
    const first = this.now() - FIRST_DAYS * DAY;
    const from = isoDay(lastRead ? Math.max(first, lastRead - OVERLAP_DAYS * DAY) : first);
    const stop = this.now() + READ_MS;
    const today = isoDay(this.now() + DAY); // le jour change ici avant l'heure universelle
    const all = async (params) => {
      const api = this._api(agreement.application);
      const list = [];
      let key = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        if (this.now() >= stop) throw new Refus('timeout', "La lecture dure trop longtemps : arrêtée, rien n'est enregistré.");
        const r = await api('GET', `/accounts/${agreement.account}/transactions`, { params: { ...params, continuation_key: key } });
        if (!Array.isArray(r.transactions)) throw new Refus('format', "Réponse illisible d'Enable Banking : rien n'est enregistré.");
        for (const t of r.transactions) list.push(pick(t, today));
        if (list.length > MAX_OPERATIONS) break;
        if (r.continuation_key == null || r.continuation_key === '') return list; // une page vide avec une suite n'est pas la fin (FAQ)
        if (typeof r.continuation_key !== 'string' || r.continuation_key.length > 4096) throw new Refus('format', "Réponse illisible d'Enable Banking : rien n'est enregistré.");
        key = r.continuation_key;
      }
      throw new Refus('format', "Bien trop d'opérations reçues : lecture arrêtée, rien n'est enregistré.");
    };
    let list;
    try { list = await all({ date_from: from, strategy: 'default' }); } catch (e) {
      if (e.code !== 'period') throw e;
      list = await all({ date_from: from, strategy: 'longest' }); // aussi loin que la banque l'accepte
    }
    const { operations, waiting, skipped } = settle(list);
    if (skipped && !operations.length) throw new Refus('format', "Aucune opération lisible dans la réponse d'Enable Banking : rien n'est enregistré.");
    return { operations: operations.filter((o) => o.bookedOn >= from), waiting };
  }

  // all : la clé aussi. force : même si Enable Banking ne répond pas, ou coffre fermé (mot de passe oublié).
  async remove({ all, force }) {
    if (!this.vault.exists) this._open();
    let closed = false;
    this.pending = null;
    if (this.vault.unlocked) {
      const c = this.vault.content;
      try {
        for (const x of [...c.closing, ...(c.agreement && !c.agreement.ended ? [c.agreement] : [])]) await this._end(x);
        closed = true;
      } catch (e) { if (force !== true) throw e; }
      // tout effacer ne dépend pas de ce fichier : abîmé, ou le disque plein, il s'efface quand même
      if (all !== true) this._save({ agreement: null, closing: [], operations: [], waiting: [], lastRead: null, error: null, next: 0 });
    } else if (!(all === true && force === true)) throw new Refus('locked', LOCKED);
    if (all === true) this.vault.destroy();
    return { ...(all === true ? { state: 'new' } : { state: 'unlinked' }), closed };
  }
}

const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
// la prochaine heure de lecture, aujourd'hui ou demain
function nextRead(start) {
  for (let day = 0; ; day++) {
    for (const h of HOURS) {
      const d = new Date(start);
      d.setDate(d.getDate() + day);
      d.setHours(h, crypto.randomInt(SPREAD), 0, 0);
      if (d.getTime() >= start + GAP_MS) return d.getTime();
    }
  }
}
// le seul compte courant de l'accord ; à défaut, le seul compte s'il est d'un genre non précisé ; sinon aucun
function pickAccount(accounts) {
  const list = (Array.isArray(accounts) ? accounts : []).filter((a) => isId(a?.uid));
  const current = list.filter((a) => a.cash_account_type === CURRENT);
  if (current.length) return current.length === 1 ? current[0] : null;
  return list.length === 1 && list[0].cash_account_type === 'OTHR' ? list[0] : null;
}

// la liste fermée : l'allonger est une décision de sécurité (docs/banque/SECURITE.md)
const ORDERS = {
  status: (b) => b.status(),
  prepare: (b, a) => b._queue(() => b.prepare(a)),
  unlock: (b, a) => b._queue(() => b.unlock(a)),
  link: (b, a) => b._queue(() => b.link(a)),
  finish: (b, a) => b._queue(() => b.finish(a)),
  read: (b, a) => b.read(a),
  remove: (b, a) => b._queue(() => b.remove(a)),
};

module.exports = { Banque, ORDERS };
