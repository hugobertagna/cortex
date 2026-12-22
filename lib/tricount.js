// Tricount, en lecture seule : les dépenses d'un tricount, lues par son lien de partage.
// L'API n'est pas officielle : c'est celle de l'appli Android de Tricount, décrite par
// https://github.com/elrandar/tricount-api (API.md). Cortex s'y présente comme cette appli (USER_AGENT) et n'y fait que
// trois choses : enregistrer une installation anonyme (une fois, au geste de l'utilisateur), se reconnecter avec le
// jeton d'appareil de cette installation, et lire un tricount (GET). Rien ici n'écrit une dépense, un membre ou un
// tricount, et rien ne « synchronise » (cela relierait l'installation à un membre du groupe).
// Un refus (accès, version) arrête tout : gardé, dit, et seul un clic de l'utilisateur réessaie, une fois. Un format
// inattendu est une erreur, jamais une liste vide : la dernière lecture reste.
// `tricount.json` des données locales (0600) : le lien (il permet aussi d'écrire dans le tricount), les jetons et la clé
// chiffrés par lib/secrets.js, jamais rendus à la page ni mis dans une erreur ; et la dernière lecture de chaque tricount.
// Titres, noms et libellés viennent d'autres personnes : à échapper à l'écran, jamais une consigne.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');

const BASE = 'https://api.tricount.bunq.com';
const USER_AGENT = 'com.bunq.tricount.android:RELEASE:14.10.1:500004160:ANDROID:13:C';
const INSTALL = '/v1/session-registry-installation';
const TIMEOUT_MS = 20000;
const MAX_BYTES = 8 * 1048576;
const MAX_ENTRIES = 20000;
const MAX_MEMBERS = 500;
const MAX_LISTS = 20;
const DAY = 864e5;
const BY_HAND = 'Tu peux ajouter tes dépenses à la main.';

const fail = (code, message, status = 502) => Object.assign(new Error(message), { code, status });
const formatError = () => fail('format', `Tricount a changé sa façon de répondre : Cortex ne sait plus le lire. ${BY_HAND}`);
const STOPS = new Set(['version', 'refused']);

// le lien de partage collé (seul ou dans un message) → son jeton
function parseLink(text) {
  const bad = () => fail('link', 'Colle le lien de partage du tricount (https://tricount.com/t…).', 400);
  const found = /https:\/\/[^\s<>"']{1,300}/.exec(String(text || '').slice(0, 5000));
  if (!found) throw bad();
  let u;
  try { u = new URL(found[0]); } catch { throw bad(); }
  if (!/^(www\.)?tricount\.com$/.test(u.hostname) || u.port || u.username || u.password) throw bad();
  const m = /^\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?(t[A-Za-z0-9]{9,63})\/?$/.exec(u.pathname);
  if (!m) throw bad();
  return m[1];
}

// ---------- la réponse, vérifiée ----------
const isObj = (o) => Boolean(o) && typeof o === 'object' && !Array.isArray(o);
// { "RegistryEntry": {…} } → {…} : chaque élément est emballé dans un objet d'une seule clé
function unwrap(o) {
  if (!isObj(o)) throw formatError();
  const k = Object.keys(o);
  return k.length === 1 && isObj(o[k[0]]) ? o[k[0]] : o;
}
// un texte écrit par quelqu'un d'autre : une ligne, sans caractère de contrôle ni marque bidi
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g;
function text(v, max) {
  if (typeof v !== 'string') throw formatError();
  return v.replace(HIDDEN, ' ').trim().slice(0, max);
}
function uuidOf(v) {
  if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) throw formatError();
  return v;
}
function currencyOf(v) {
  if (typeof v !== 'string' || !/^[A-Z]{3}$/.test(v)) throw formatError();
  return v;
}
// { value: "-20.00", currency: "EUR" } → { amount: -20, currency }
function moneyOf(v) {
  if (!isObj(v) || typeof v.value !== 'string' || !/^-?\d{1,12}(\.\d{1,8})?$/.test(v.value)) throw formatError();
  return { amount: Math.round(Number(v.value) * 100) / 100, currency: currencyOf(v.currency) };
}
// « 2026-12-22 15:02:43.421213 » : l'heure rendue par Tricount est en UTC (déduit de l'essai du 22 décembre 2026)
function timeOf(v) {
  const m = typeof v === 'string' && /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(v);
  const d = m ? new Date(`${m[1]}T${m[2]}Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1]) throw formatError();
  return d;
}
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cents = (n) => Math.round(n * 100);
const KINDS = { NORMAL: 'expense', INCOME: 'income', BALANCE: 'refund' };

function readEntry(raw, registry) {
  const e = unwrap(raw);
  const uuid = uuidOf(e.uuid);
  const total = moneyOf(e.amount);
  const local = e.amount_local === null || e.amount_local === undefined ? total : moneyOf(e.amount_local);
  if (typeof e.type_transaction !== 'string' || typeof e.status !== 'string') throw formatError();
  if (!Array.isArray(e.allocations) || !e.allocations.length || e.allocations.length > MAX_MEMBERS) throw formatError();
  const kind = Object.hasOwn(KINDS, e.type_transaction) ? KINDS[e.type_transaction] : 'other';
  const shares = {};
  let sum = 0;
  let signs = true;
  for (const a of e.allocations) {
    if (!isObj(a)) throw formatError();
    const who = uuidOf(unwrap(a.membership).uuid);
    const part = moneyOf(a.amount);
    if (part.currency !== total.currency || Object.hasOwn(shares, who)) throw formatError();
    if (part.amount > 0) signs = false;
    shares[who] = Math.abs(part.amount);
    sum += cents(part.amount);
  }
  return {
    key: `${registry.uuid}:${uuid}`, // stable : ni le libellé ni le montant n'y entrent
    uuid,
    date: localDay(timeOf(e.date)),
    updated: timeOf(e.updated).toISOString(),
    desc: text(e.description ?? '', 200),
    category: typeof e.category === 'string' ? text(e.category, 40) : null,
    kind,
    active: e.status === 'ACTIVE',
    payer: uuidOf(unwrap(e.membership_owned).uuid),
    amount: Math.abs(total.amount),
    currency: total.currency,
    foreign: [registry.currency, total.currency, local.currency].some((c) => c !== 'EUR'),
    local: local.currency === total.currency ? null : { amount: Math.abs(local.amount), currency: local.currency },
    shares,
    // une dépense est négative, ses parts aussi, et elles font le total (à un centime par personne près)
    coherent: kind === 'expense' && total.amount < 0 && signs && Math.abs(sum - cents(total.amount)) <= e.allocations.length,
  };
}

// la réponse du GET → { uuid, title, currency, members, entries } ; au moindre doute, une erreur
function readRegistry(json, token) {
  if (!isObj(json) || !Array.isArray(json.Response)) throw formatError();
  if (!json.Response.length) throw fail('gone', 'Ce tricount est introuvable : lien changé, ou tricount supprimé.', 404);
  const r = json.Response.length === 1 && isObj(json.Response[0]) ? json.Response[0].Registry : null;
  if (!isObj(r) || r.public_identifier_token !== token) throw formatError();
  if (!Array.isArray(r.memberships) || !r.memberships.length || r.memberships.length > MAX_MEMBERS) throw formatError();
  if (!Array.isArray(r.all_registry_entry) || r.all_registry_entry.length > MAX_ENTRIES) throw formatError();
  const registry = { uuid: uuidOf(r.uuid), title: text(r.title, 100), currency: currencyOf(r.currency) };
  registry.members = r.memberships.map((raw) => {
    const m = unwrap(raw);
    return { uuid: uuidOf(m.uuid), name: text(isObj(m.alias) ? m.alias.display_name : null, 60) };
  });
  registry.entries = r.all_registry_entry.map((e) => readEntry(e, registry));
  if (new Set(registry.entries.map((e) => e.key)).size !== registry.entries.length) throw formatError();
  return registry;
}

// ce qu'une dépense est pour l'utilisateur (me : l'uuid de son membre) :
//   paid  : il l'a payée : amount = le total débité, myShare = sa part (null : tout est pour lui)
//   owed  : un autre l'a payée : amount = sa part, aucun débit bancaire
//   check : jamais proposée toute prête, le montant débité est à saisir ; why : refund, income, type, currency, amounts
//   none  : ne le concerne pas, ou supprimée
function mine(entry, me) {
  const share = Object.hasOwn(entry.shares, me) ? entry.shares[me] : 0;
  const paid = entry.payer === me;
  if (!entry.active || (!paid && !share)) return { kind: 'none' };
  const check = (why) => ({ kind: 'check', why, amount: null, myShare: null });
  if (entry.kind !== 'expense') return check(entry.kind === 'other' ? 'type' : entry.kind);
  if (entry.foreign) return check('currency');
  if (!entry.coherent) return check('amounts');
  if (paid) return { kind: 'paid', amount: entry.amount, myShare: cents(share) === cents(entry.amount) ? null : share };
  return { kind: 'owed', amount: share, myShare: null };
}

// ---------- le client ----------
class Tricount {
  // base : un faux Tricount sur ce PC, pour les essais seulement
  constructor({ dir, base = BASE, now = Date.now, fetch: f = globalThis.fetch } = {}) {
    if (base !== BASE && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Adresse de Tricount refusée.');
    Object.assign(this, { dir, base, now, fetch: f });
    this.file = path.join(dir, 'tricount.json');
    this.state = { install: null, stopped: null, lists: [] };
    this.unreadable = false;
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!isObj(s) || !Array.isArray(s.lists)) throw new Error('format');
      this.state = { install: s.install || null, stopped: s.stopped || null, lists: s.lists };
    } catch (e) { this.unreadable = e.code !== 'ENOENT'; } // jamais réécrit : l'installation y est peut-être encore
    this.queue = Promise.resolve();
  }
  _save() {
    if (this.unreadable) throw this._stopError();
    secrets.privateDir(this.dir);
    const tmp = this.file + '.tmp';
    const data = JSON.stringify(this.state);
    secrets.writePrivate(tmp, data);
    try { fs.renameSync(tmp, this.file); } catch (e) {
      if (!/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      secrets.writePrivate(this.file, data); // Windows refuse parfois de remplacer un fichier qu'il vient d'écrire
      fs.rmSync(tmp, { force: true });
    }
  }
  // une demande à la fois : deux clics ne font jamais deux enregistrements ni deux reconnexions
  _next(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }
  _stopError() {
    if (this.unreadable) return fail('file', 'Le fichier de Tricount des données de Cortex est illisible : rien n\'est lu ni réécrit.', 500);
    return this.state.stopped ? fail(this.state.stopped.code, this.state.stopped.message) : null;
  }
  // arrêté : seul un clic de l'utilisateur (click) repasse, pour un essai
  _guard(click) {
    const stop = this._stopError();
    if (stop && (this.unreadable || !click)) throw stop;
  }

  // une requête : l'enregistrement (ou la reconnexion), ou une lecture ; rien d'autre ne passe
  async _request(method, p, { appId, auth, body } = {}) {
    if (!((method === 'POST' && p === INSTALL) || (method === 'GET' && /^\/v1\/user\/\d+\/registry\?public_identifier_token=t[A-Za-z0-9]+$/.test(p)))) throw new Error('Requête interdite.');
    const busy = () => fail('busy', 'Tricount ne répond pas pour l\'instant : réessaie dans un moment.');
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let status;
    let raw = '';
    try {
      const res = await this.fetch(this.base + p, {
        method, redirect: 'manual', signal, credentials: 'omit',
        headers: {
          'User-Agent': USER_AGENT, 'app-id': appId, 'X-Bunq-Client-Request-Id': crypto.randomUUID(), Accept: 'application/json',
          ...(auth ? { 'X-Bunq-Client-Authentication': auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      status = res.status;
      if (status === 200) raw = await readCapped(res);
      else await res.body?.cancel().catch(() => {});
    } catch (e) { throw e.code === 'format' ? e : busy(); } // l'erreur du réseau peut citer l'adresse, donc le lien
    if (status === 429 || status >= 500) throw busy();
    if (status === 422) throw fail('version', `Tricount refuse maintenant la version avec laquelle Cortex le lit. Cortex s'arrête là. ${BY_HAND}`);
    if (status !== 200) throw Object.assign(fail('refused', `Tricount refuse l'accès à Cortex (${status}). Cortex s'arrête là. ${BY_HAND}`), { http: status });
    try { return JSON.parse(raw); } catch { throw formatError(); }
  }

  // l'installation anonyme : créée une fois (create), ensuite reconnectée avec son jeton d'appareil
  async _session({ create = false, renew = false } = {}) {
    if (this.state.install) {
      const inst = JSON.parse(await secrets.unprotect(this.state.install.secret));
      if (!renew && this.now() < this.state.install.until) return inst;
      return this._login(inst, inst.device);
    }
    if (!create) throw fail('refused', 'Tricount n\'est plus branché ici : retire ce tricount et colle son lien de nouveau.', 409);
    // la clé publique est renvoyée à chaque reconnexion ; la clé privée ne sert à rien, elle n'est pas gardée
    const { publicKey } = await new Promise((resolve, reject) => {
      crypto.generateKeyPair('rsa', {
        modulusLength: 2048, publicKeyEncoding: { type: 'pkcs1', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      }, (e, pub) => (e ? reject(e) : resolve({ publicKey: pub })));
    });
    await secrets.protect('essai'); // le chiffrement marche : sinon l'installation serait perdue juste après sa création
    return this._login({ appId: crypto.randomUUID(), publicKey }, null);
  }
  async _login(inst, device) {
    const json = await this._request('POST', INSTALL, {
      appId: inst.appId, auth: device,
      body: { app_installation_uuid: inst.appId, client_public_key: inst.publicKey, device_description: 'Android' },
    });
    if (!isObj(json) || !Array.isArray(json.Response) || !json.Response.every(isObj)) throw formatError();
    const got = Object.assign({}, ...json.Response);
    const token = (o) => (isObj(o) && typeof o.token === 'string' && /^[\x21-\x7e]{1,4096}$/.test(o.token) ? o.token : null);
    const next = { appId: inst.appId, publicKey: inst.publicKey, device: token(got.TokenDevice) || device, session: token(got.Token), userId: got.UserPerson?.id };
    if (!next.device || !next.session || !Number.isSafeInteger(next.userId) || next.userId <= 0) throw formatError();
    const life = Number(got.UserPerson.session_timeout);
    const seconds = Number.isFinite(life) && life > 0 ? Math.min(life, 30 * 86400) : 86400;
    this.state.install = { secret: await secrets.protect(JSON.stringify(next)), until: this.now() + Math.max(0, seconds - 3600) * 1000 };
    this._save();
    return next;
  }
  async _read(token, { create = false } = {}) {
    const get = (s) => this._request('GET', `/v1/user/${s.userId}/registry?public_identifier_token=${token}`, { appId: s.appId, auth: s.session });
    try {
      let json;
      try { json = await get(await this._session({ create })); } catch (e) {
        if (e.http !== 401 && e.http !== 403) throw e;
        json = await get(await this._session({ renew: true })); // session finie avant l'heure : une reconnexion, une lecture
      }
      const registry = readRegistry(json, token);
      this.state.stopped = null;
      return registry;
    } catch (e) {
      if (STOPS.has(e.code)) { this.state.stopped = { code: e.code, message: e.message, at: this.now() }; this._save(); }
      throw e;
    }
  }

  _list(id) {
    const list = this.state.lists.find((l) => l.id === id);
    if (!list) throw fail('unknown', 'Ce tricount n\'est plus branché.', 404);
    return list;
  }
  _keep(list, registry) {
    Object.assign(list, { title: registry.title, currency: registry.currency, members: registry.members, entries: registry.entries, readAt: this.now(), error: null, errorCode: null });
    if (!registry.members.some((m) => m.uuid === list.me)) list.me = null; // son membre a disparu : on redemande
  }

  // coller un lien : le geste de l'utilisateur, le seul qui peut enregistrer une installation
  add(link, { click = false } = {}) {
    return this._next(async () => {
      const token = parseLink(link);
      this._guard(click);
      if (this.state.lists.length >= MAX_LISTS) throw fail('many', `${MAX_LISTS} tricounts au plus : retires-en un.`, 400);
      const registry = await this._read(token, { create: true });
      let list = this.state.lists.find((l) => l.id === registry.uuid);
      if (!list) this.state.lists.push(list = { id: registry.uuid, link: await secrets.protect(token), me: null, addedAt: this.now(), triedAt: this.now() });
      this._keep(list, registry);
      this._save();
      return this._view(list);
    });
  }
  // relire un tricount : au clic (click), avant un envoi, ou une fois par jour (refreshDue)
  refresh(id, { click = false, due = false } = {}) {
    return this._next(async () => {
      const list = this._list(id);
      if (due && this.now() - (list.triedAt || 0) < DAY) return null; // deux pages ouvertes ensemble : une seule lecture
      this._guard(click);
      list.triedAt = this.now();
      let registry;
      try {
        registry = await this._read(await secrets.unprotect(list.link));
        if (registry.uuid !== list.id) throw formatError();
      } catch (e) {
        Object.assign(list, { error: e.message, errorCode: e.code || 'error' });
        this._save();
        throw e;
      }
      if (this.state.lists.includes(list)) this._keep(list, registry); // retiré entre-temps : il ne revient pas
      this._save();
      return this._view(list);
    });
  }
  // la lecture d'elle-même : chaque tricount une fois par jour au plus, qu'elle réussisse ou non → combien d'essayés
  async refreshDue() {
    let tried = 0;
    if (secrets.locked()) return 0; // serveur verrouillé : le lien ne se lit pas
    for (const { id } of [...this.state.lists]) {
      const list = this.state.lists.find((l) => l.id === id);
      if (!list || this._stopError() || this.now() - (list.triedAt || 0) < DAY) continue;
      try { if (await this.refresh(id, { due: true })) tried++; } catch { tried++; /* gardée dans la ligne du tricount (error) */ }
    }
    return tried;
  }
  // « Qui es-tu ? » : Tricount ne le dit pas, l'utilisateur choisit une fois
  choose(id, memberUuid) {
    const list = this._list(id);
    if (!list.members.some((m) => m.uuid === memberUuid)) throw fail('member', 'Ce membre n\'est pas dans ce tricount.', 400);
    list.me = memberUuid;
    this._save();
    return this._view(list);
  }
  // le lien et la copie sont effacés ; l'installation reste, pour ne pas en enregistrer une autre la prochaine fois
  remove(id) {
    this.state.lists.splice(this.state.lists.indexOf(this._list(id)), 1);
    this._save();
    return this.status();
  }
  // tout débrancher, au geste de l'utilisateur (installation refusée pour de bon, fichier illisible) : rien n'est gardé,
  // le prochain lien collé enregistre une nouvelle installation
  forget() {
    fs.rmSync(this.file, { force: true });
    fs.rmSync(this.file + '.tmp', { force: true });
    this.unreadable = false;
    this.state = { install: null, stopped: null, lists: [] };
    return this.status();
  }
  entries(id) { return this._list(id).entries; }

  // ce que la page voit : jamais le lien ni un jeton
  _view(l) {
    return { id: l.id, title: l.title, currency: l.currency, members: l.members, me: l.me, addedAt: l.addedAt, readAt: l.readAt, count: l.entries.length, error: l.error || null, errorCode: l.errorCode || null };
  }
  status() {
    const stop = this._stopError();
    return { lists: this.state.lists.map((l) => this._view(l)), stopped: stop ? { code: stop.code, message: stop.message, at: this.state.stopped?.at || null } : null, encrypted: secrets.encrypted };
  }
}

// le corps d'une réponse, arrêté dès qu'il est trop lourd
async function readCapped(res) {
  const chunks = [];
  let size = 0;
  for await (const c of res.body || []) {
    size += c.length;
    if (size > MAX_BYTES) throw formatError();
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

module.exports = { Tricount, parseLink, readRegistry, mine, USER_AGENT, MAX_BYTES };
