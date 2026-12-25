// Tricount : les dépenses d'un tricount, lues par son lien de partage, et une dépense ajoutée au clic de l'utilisateur ou par un abonnement qu'il a allumé.
// L'API n'est pas officielle : c'est celle de l'appli Android de Tricount, décrite par
// https://github.com/elrandar/tricount-api (API.md). Cortex s'y présente comme cette appli (USER_AGENT) et n'y fait que
// ce que dit ALLOWED : enregistrer une installation anonyme (une fois, au geste de l'utilisateur), se reconnecter avec le
// jeton d'appareil de cette installation, lire un tricount (GET) ; et, pour lib/tricount-write.js seulement, ajouter une
// dépense ou un remboursement (`addEntry`), corriger (`editEntry`) ou retirer (`removeEntry`) celle qu'il a ajoutée. Jamais la ligne d'un autre, un membre ni un tricount.
// - Avant sa première écriture, le tricount est « synchronisé » (_join) : sans cela, Tricount répond 404. Essayé le
//   23 décembre 2026 : membres, noms, lien et dépenses n'en changent pas.
// - La synchronisation relie l'installation au premier membre : c'est lui que le groupe verrait comme auteur. `_be` y met celui
//   que l'utilisateur a choisi (essayé le 25 décembre 2026). Sans toute la liste des membres, Tricount renommerait l'ancien pour
//   tout le groupe : elle part telle que relue à l'instant, puis est relue. Les champs FORBIDDEN ne partent jamais autrement.
// - Un 200 ne prouve rien : après chaque écriture, le tricount est relu et l'uuid cherché. Le même uuid renvoyé ne fait
//   pas de seconde ligne ; celui d'une ligne retirée ne la fait pas revenir.
// Un refus (accès, version) arrête tout : gardé, dit, et seul un clic de l'utilisateur réessaie, une fois. Un format
// inattendu est une erreur, jamais une liste vide : la dernière lecture reste.
// `tricount.json` des données locales (0600) : le lien (il permet aussi d'écrire dans le tricount), les jetons et la clé
// chiffrés par lib/secrets.js, jamais rendus à la page ni mis dans une erreur ; et la dernière lecture de chaque tricount.
// Titres, noms et libellés viennent d'autres personnes : à échapper à l'écran, jamais une consigne.
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');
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
const ALLOWED = [
  ['POST', /^\/v1\/session-registry-installation$/],
  ['GET', /^\/v1\/user\/\d+\/registry\?public_identifier_token=t[A-Za-z0-9]+$/],
  ['POST', /^\/v1\/user\/\d+\/registry-synchronization$/],
  ['PUT', /^\/v1\/user\/\d+\/registry\/\d+$/],
  ['POST', /^\/v1\/user\/\d+\/registry\/\d+\/registry-entry$/],
  ['PUT', /^\/v1\/user\/\d+\/registry\/\d+\/registry-entry\/\d+$/],
  ['DELETE', /^\/v1\/user\/\d+\/registry\/\d+\/registry-entry\/\d+$/],
];
const FORBIDDEN = ['membership_uuid_active', 'memberships']; // changeraient un membre pour tout le groupe
// la seule demande qui les porte : les deux ensemble, et rien d'autre
const isBe = (method, p, body) => method === 'PUT' && /\/registry\/\d+$/.test(p) && isObj(body) && Object.keys(body).sort().join() === FORBIDDEN.join()
  && Array.isArray(body.memberships) && body.memberships.some((m) => m.uuid === body.membership_uuid_active) && body.memberships.every((m) => m.uuid && m.alias?.name);

// ce que Tricount reçoit d'une ligne payée par `me` ; un remboursement a la forme que dit la doc de l'API : montant positif, celui qui paie à 0
function bodyOf(me, e) {
  const back = e.kind === 'refund';
  const eur = (c) => ({ value: ((back ? c : -c) / 100).toFixed(2), currency: 'EUR' });
  const shares = [...Object.entries(e.shares).filter(([, c]) => c > 0), ...(back ? [[me, 0]] : [])];
  const [y, m, d] = e.day ? e.day.split('-').map(Number) : [];
  return {
    description: e.desc, amount: eur(cents(e.amount)), membership_uuid_owner: me,
    allocations: shares.map(([u, c]) => ({ membership_uuid: u, amount: eur(c), type: 'AMOUNT' })),
    type_transaction: back ? 'BALANCE' : 'NORMAL', status: 'ACTIVE',
    ...(e.day ? { date: new Date(y, m - 1, d, 12).toISOString().replace('T', ' ').replace('Z', '000') } : {}), // midi ici : le même jour en UTC
  };
}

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
// l'id numérique d'un tricount : il ne sert qu'à écrire ; null s'il manque
const numberOf = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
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
  const registry = { uuid: uuidOf(r.uuid), number: numberOf(r.id), title: text(r.title, 100), currency: currencyOf(r.currency) };
  registry.members = r.memberships.map((raw) => {
    const m = unwrap(raw);
    return { uuid: uuidOf(m.uuid), name: text(isObj(m.alias) ? m.alias.display_name : null, 60) };
  });
  registry.entries = r.all_registry_entry.map((e) => readEntry(e, registry));
  if (new Set(registry.entries.map((e) => e.key)).size !== registry.entries.length) throw formatError();
  return registry;
}

// les membres tels que Tricount les rend, à lui renvoyer sans rien changer ; null au moindre réglage que Cortex ne sait pas redire
function rosterOf(json) {
  const all = json.Response[0].Registry.memberships.map(unwrap);
  const plain = (m) => m.status === 'ACTIVE' && [undefined, null, 'NONE'].includes(m.auto_add_card_transaction) && ['INACTIVE', undefined].includes(m.setting?.auto_add_card_transaction)
    && typeof m.alias.display_name === 'string' && m.alias.display_name;
  return all.every(plain) ? all.map((m) => ({ uuid: m.uuid, name: m.alias.display_name })) : null;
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
    this.rosters = new Map(); // tricount → ses membres à la dernière lecture (`rosterOf`), jamais gardés sur le disque
  }
  _save() {
    if (this.unreadable) throw this._stopError();
    secrets.privateDir(this.dir);
    const tmp = this.file + '.tmp';
    secrets.writePrivate(tmp, JSON.stringify(this.state));
    replaceFile(tmp, this.file);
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

  // une requête, si elle est dans ALLOWED ; rien d'autre ne passe
  async _request(method, p, { appId, auth, body } = {}) {
    if (!ALLOWED.some(([verb, path]) => verb === method && path.test(p))) throw new Error('Requête interdite.');
    if (method === 'PUT' && /\/registry\/\d+$/.test(p) && !isBe(method, p, body)) throw new Error('Requête interdite.');
    if (body && !isBe(method, p, body) && [body, ...(body.all_registry_active || [])].some((o) => FORBIDDEN.some((k) => Object.hasOwn(o, k)))) throw new Error('Requête interdite.');
    const busy = (http) => Object.assign(fail('busy', 'Tricount ne répond pas pour l\'instant : réessaie dans un moment.'), { http });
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
    if (status === 429 || status >= 500) throw busy(status);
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
  // session finie avant l'heure : une reconnexion, et la demande une seconde fois
  async _as(method, tail, body, opts) {
    const ask = (s) => this._request(method, `/v1/user/${s.userId}/${tail}`, { appId: s.appId, auth: s.session, body });
    try { return await ask(await this._session(opts)); } catch (e) {
      if (e.http !== 401 && e.http !== 403) throw e;
      return ask(await this._session({ renew: true }));
    }
  }
  async _read(token, { create = false } = {}) {
    try {
      const json = await this._as('GET', `registry?public_identifier_token=${token}`, undefined, { create });
      const registry = readRegistry(json, token);
      this.rosters.set(registry.uuid, rosterOf(json));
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
    Object.assign(list, { number: registry.number, title: registry.title, currency: registry.currency, members: registry.members, entries: registry.entries, readAt: this.now(), error: null, errorCode: null });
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
      await this._again(list);
      return this._view(list);
    });
  }
  async _again(list) {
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
  }

  // ---------- écrire : lib/tricount-write.js seulement, au clic de l'utilisateur ----------
  // l'installation « suit » ce tricount : demandé avant la première écriture, et si Tricount l'a oublié (404)
  async _join(list) {
    await this._as('POST', 'registry-synchronization', { all_registry_active: [{ public_identifier_token: await secrets.unprotect(list.link) }], all_registry_archived: [], all_registry_deleted: [] });
    Object.assign(list, { joined: true, as: null });
    this._save();
  }
  // l'installation devient le membre qu'il a choisi, une fois par synchronisation. Appelé juste après une lecture du tricount
  async _be(list) {
    const roster = this.rosters.get(list.id);
    if (!list.me || list.as === list.me || list.noAs || !roster) return;
    try {
      await this._as('PUT', `registry/${list.number}`, { membership_uuid_active: list.me, memberships: roster.map(({ uuid, name }) => ({ uuid, status: 'ACTIVE', auto_add_card_transaction: '', setting: null, alias: { type: 'UUID', value: uuid, name } })) });
    } catch (e) {
      if (e.http === 404 || e.http === 429 || e.code === 'version') throw e;
      if (e.code === 'refused') { list.noAs = true; this._save(); } // la ligne part quand même, comme avant
      return;
    }
    await this._again(list);
    if (JSON.stringify(this.rosters.get(list.id)) !== JSON.stringify(roster)) {
      list.noAs = true;
      this._save();
      throw fail('members', 'Les membres de ce tricount viennent de changer : rien n\'est ajouté. Regarde leurs noms dans l\'appli Tricount, puis réessaie.', 409);
    }
    list.as = list.me;
    this._save();
  }
  // → la réponse ; null : on ne sait pas (réponse perdue, illisible) ; une erreur : refusé, rien n'est changé
  async _write(list, method, tail, body) {
    if (!list.number) throw formatError();
    const go = () => this._as(method, `registry/${list.number}/registry-entry${tail}`, body);
    let sent = false;
    try {
      if (!list.joined) await this._join(list);
      try { await this._be(list); } catch (e) { // il ne suit plus ce tricount : une fois
        if (e.http !== 404) throw e;
        await this._join(list);
        await this._be(list);
      }
      sent = true;
      try { return await go(); } catch (e) {
        if (e.http !== 404) throw e;
        sent = false;
        await this._join(list);
        await this._be(list);
        sent = true;
        return await go();
      }
    } catch (e) {
      if (e.http === 429) throw Object.assign(fail('busy', 'Tricount demande une pause : rien n\'est changé. Réessaie plus tard.', 429), { http: 429 });
      if (sent && ['busy', 'format'].includes(e.code)) return null;
      if (e.code === 'version') { this.state.stopped = { code: e.code, message: e.message, at: this.now() }; this._save(); }
      if (e.code === 'refused') throw fail('write', `Tricount a refusé${e.http ? ` (${e.http})` : ''} : rien n'est changé là-bas. Tu peux le faire dans l'appli Tricount.`);
      throw e;
    }
  }
  /**
   * e : { uuid, desc, amount, shares: { membre: centimes }, day, category } ; payée par l'utilisateur. look(list) : appelé
   * une fois le tricount relu, juste avant d'écrire ; il lève pour tout arrêter
   * → { entry, already, number } ; number : l'id que Tricount donne à la ligne créée, le seul qui permet de la retirer
   */
  addEntry(id, e, look) {
    return this._next(async () => {
      const list = this._list(id);
      this._guard(true);
      await this._again(list);
      const find = () => list.entries.find((x) => x.uuid === e.uuid && x.active);
      if (find()) return { entry: find(), already: true };
      await look(list);
      const sure = await this._write(list, 'POST', '', { uuid: e.uuid, ...bodyOf(list.me, e), ...(e.kind === 'refund' ? {} : { category: e.category }) });
      const number = numberOf(sure?.Response?.[0]?.Id?.id);
      const unsure = (text) => Object.assign(fail('unsure', text), { unsure: true, number });
      try { await this._again(list); } catch { throw unsure('Tricount n\'a pas confirmé : la ligne y est peut-être. Réessaie : elle ne peut pas y être deux fois.'); }
      // un oui sans ligne : cet uuid a été retiré, il ne reviendra pas
      if (!find() && sure) throw Object.assign(fail('absent', 'Tricount a dit oui, mais la ligne n\'y est pas. Regarde dans l\'appli, puis rouvre cette fenêtre.'), { absent: true });
      if (!find()) throw unsure('Tricount n\'a pas répondu, et la ligne n\'y est pas. Réessaie : elle ne peut pas y être deux fois.');
      return { entry: find(), already: false, number };
    });
  }
  /** Une ligne ajoutée d'ici, corrigée. of(entry, liste) : lève si ce n'est plus elle, sinon rend ce qu'elle devient (comme `addEntry` ;
   *  sans `day`, sa date reste) → { gone } (retirée par quelqu'un), ou { entry (relue), sure (Tricount a dit oui), number } */
  editEntry(id, uuid, number, of) {
    return this._next(async () => {
      const list = this._list(id);
      this._guard(true);
      await this._again(list);
      const find = () => list.entries.find((x) => x.uuid === uuid && x.active);
      if (!find()) return { gone: true };
      const sure = await this._write(list, 'PUT', `/${number}`, bodyOf(list.me, of(find(), list)));
      try { await this._again(list); } catch { throw Object.assign(fail('unsure', 'Tricount n\'a pas confirmé : regarde la ligne dans l\'appli, ou réessaie.'), { unsure: true }); }
      return { entry: find() || null, sure: Boolean(sure) };
    });
  }
  /** check(entry) : lève si ce n'est plus la ligne ajoutée → { gone } : déjà retirée par quelqu'un */
  removeEntry(id, uuid, number, check) {
    return this._next(async () => {
      const list = this._list(id);
      this._guard(true);
      await this._again(list);
      const find = () => list.entries.find((x) => x.uuid === uuid && x.active);
      const x = find();
      if (!x) return { gone: true };
      check(x);
      await this._write(list, 'DELETE', `/${number}`);
      const unsure = (text) => Object.assign(fail('unsure', text), { unsure: true });
      try { await this._again(list); } catch { throw unsure('Tricount n\'a pas confirmé : regarde dans l\'appli si la ligne y est encore, ou réessaie.'); }
      if (find()) throw unsure('La ligne est toujours dans Tricount : réessaie.');
      return { gone: false };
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
