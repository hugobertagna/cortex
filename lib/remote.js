// Mode serveur : l'accès depuis un autre appareil (téléphone, autre PC, par Tailscale par exemple).
// Un seul mot de passe Cortex, réglé sur le PC lui-même, gardé haché (scrypt) dans les données locales,
// jamais dans le vault. Une connexion réussie donne un jeton de session (30 jours), stocké haché lui aussi.
// Les essais ratés sont freinés par adresse : 5 échecs = pause d'une minute, puis de plus en plus longue.
// Chaque essai est compté avant le calcul (scrypt) : un seul essai en cours par adresse, quelques-uns en tout,
// et un nombre d'essais par minute pour tout le PC, sinon des essais lancés en parallèle passeraient le frein.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const DAY = 864e5;
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const MAX_BUSY = 4; // essais calculés en même temps, toutes adresses confondues
const MAX_PER_MINUTE = 60; // essais par minute, toutes adresses confondues
const MAX_ADDRESSES = 1000; // adresses retenues par le frein (les plus anciennes partent)
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const tooMany = () => Object.assign(new Error("Trop d'essais ratés : réessaie dans une minute."), { status: 429 });
const MAX_BLOCK_MS = 24 * 3600_000; // un blocage dure au plus un jour (l'utilisateur légitime partage souvent l'adresse)
// 5 ratés : 1 min, puis le double à chaque série, jamais plus d'un jour
const blockFor = (count) => Math.min(60_000 * 2 ** Math.min(count / MAX_FAILS - 1, 20), MAX_BLOCK_MS);
const TICKET_MS = 5 * 60_000; // l'étape du second facteur doit suivre le mot de passe dans les 5 minutes
const normUser = (u) => String(u || '').trim().toLowerCase().normalize('NFC');
const normCode = (c) => String(c || '').trim().toLowerCase().replace(/\s/g, '');
const recoveryCode = () => Array.from({ length: 3 }, () => crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, '').toLowerCase().padEnd(4, 'x').slice(0, 4)).join('-');
const busyNow = () => Object.assign(new Error("Trop d'essais en ce moment : réessaie dans une minute."), { status: 429 });

class Remote {
  // secrets : protect/unprotect (lib/secrets.js) pour le secret TOTP ; requireSecond : le mode serveur refuse toute
  // connexion tant qu'aucun second facteur n'est réglé
  constructor({ dir, now = Date.now, secrets = require('./secrets'), requireSecond = false } = {}) {
    this.file = path.join(dir, 'remote.json');
    this.dir = dir;
    this.now = now;
    this.secrets = secrets;
    this.requireSecond = requireSecond;
    this.tickets = new Map(); // ticket -> { expires, challenge } : mot de passe juste, second facteur attendu
    this.state = { enabled: false, salt: null, hash: null, sessions: [], user: null, totp: null, totpPending: null, passkeys: [], recovery: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* pas encore réglé */ }
    this.fails = new Map(); // adresse -> { count, until, busy, last }
    this.busy = 0;
    this.recent = []; // heures des essais de la dernière minute
    this.onRevoke = null; // (id de session | null = toutes) : le serveur ferme les flux ouverts par ces sessions
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    require('./secrets').writePrivate(this.file, JSON.stringify(this.state)); // hachage, secret TOTP chiffré : 0600
  }

  _alive() { return this.state.sessions.filter((s) => s.expires > this.now()); }

  status() {
    return {
      enabled: Boolean(this.state.enabled), hasPassword: Boolean(this.state.hash), sessions: this._alive().length,
      user: this.state.user || null,
      second: { totp: Boolean(this.state.totp), passkeys: this.state.passkeys.length, recovery: this.state.recovery.length },
    };
  }

  // le mot de passe Cortex, vérifié sans ouvrir de session (déverrouillage local, sur le serveur lui-même)
  // ip : un mot de passe redemandé depuis un appareil (ajout d'une clé d'accès) passe par le frein de login ; sans
  // ip, le PC ou le serveur lui-même (scripts locaux)
  async checkPassword(password, ip = null) {
    if (!this.state.hash) return false;
    const now = this.now();
    const f = ip == null ? null : (this.fails.get(ip) || { count: 0, until: 0, busy: false, last: now });
    if (f) {
      if (f.until > now) throw tooMany();
      if (f.busy) throw busyNow();
      f.busy = true;
      f.last = now;
      f.count += 1;
      if (f.count % MAX_FAILS === 0) f.until = now + blockFor(f.count);
      this.fails.set(ip, f);
      this._bound();
    }
    let ok = false;
    try {
      const got = await scrypt(String(password || ''), this.state.salt, 64);
      ok = crypto.timingSafeEqual(got, Buffer.from(this.state.hash, 'hex'));
    } finally { if (f) f.busy = false; }
    if (ok && f) { f.count -= 1; if (f.count % MAX_FAILS === MAX_FAILS - 1) f.until = 0; }
    return ok;
  }

  _hasSecond() { return Boolean(this.state.totp) || this.state.passkeys.length > 0; }

  // l'identifiant demandé avec le mot de passe (sans identifiant réglé : le mot de passe seul, comme avant)
  setUser(user) {
    const u = normUser(user);
    if (!u) throw new Error('Identifiant vide.');
    this.state.user = u;
    this._save();
  }

  // code à 6 chiffres : un secret neuf, en attente tant qu'un premier code juste ne l'a pas confirmé
  async totpStart() {
    const sec = require('./totp').secret();
    this.state.totpPending = await this.secrets.protect(sec);
    this._save();
    return sec;
  }
  // confirmé : il devient le second facteur, avec 10 codes de récupération neufs (montrés une seule fois)
  async totpConfirm(code) {
    if (!this.state.totpPending) throw new Error('Aucun code en cours de réglage.');
    const sec = await this.secrets.unprotect(this.state.totpPending);
    if (!require('./totp').check(sec, code, this.now())) throw new Error('Code incorrect : vérifie l\'heure du téléphone et réessaie.');
    this.state.totp = this.state.totpPending;
    this.state.totpPending = null;
    return this.newRecovery();
  }
  newRecovery() {
    const codes = Array.from({ length: 10 }, recoveryCode);
    this.state.recovery = codes.map((c) => sha(normCode(c)));
    this._save();
    return codes;
  }

  // clés d'accès (WebAuthn) : { id, publicKey, counter, name }, vérifiées par lib/passkeys.js
  addPasskey(p) {
    this.state.passkeys = [...this.state.passkeys.filter((k) => k.id !== p.id), { id: p.id, publicKey: p.publicKey, counter: p.counter || 0, name: String(p.name || 'Clé d\'accès').slice(0, 60), created: this.now() }];
    this._save();
  }
  passkey(id) { return this.state.passkeys.find((k) => k.id === id) || null; }
  ticketChallenge(ticket) { const t = this.tickets.get(ticket); return t && t.expires > this.now() ? t.challenge : null; }

  setEnabled(on) { this.state.enabled = Boolean(on); this._save(); }

  // changer le mot de passe déconnecte tous les appareils
  setPassword(password) {
    const pw = String(password || '');
    if (pw.length < 12) throw new Error('Le mot de passe Cortex doit faire au moins 12 caractères.');
    return this._setHash(pw);
  }

  async _setHash(pw) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = (await scrypt(pw, salt, 64)).toString('hex');
    this.state.salt = salt;
    this.state.hash = hash;
    this.state.sessions = [];
    this._save();
    this.onRevoke?.(null);
  }

  // le frein : retenu par adresse, borné (les adresses calmes depuis un jour, puis les plus anciennes, partent)
  _prune(now) {
    for (const [ip, f] of this.fails) if (!f.busy && f.until <= now && now - f.last > DAY) this.fails.delete(ip);
    this._bound();
    while (this.recent.length && now - this.recent[0] > 60_000) this.recent.shift();
  }

  _bound() {
    for (const [ip, f] of this.fails) {
      if (this.fails.size <= MAX_ADDRESSES) break;
      if (!f.busy) this.fails.delete(ip);
    }
  }

  // un jeton si le mot de passe est bon, null sinon ; une erreur (status 429) si cette adresse a trop raté, si
  // elle a déjà un essai en cours, ou si le PC reçoit trop d'essais en ce moment
  async login(password, ip = '?', device = '', { user } = {}) {
    if (this.requireSecond && !this._hasSecond()) throw Object.assign(new Error('Second facteur pas encore réglé : règle le code à 6 chiffres sur le serveur (scripts/remote-2fa.js).'), { status: 403 });
    const now = this.now();
    this._prune(now);
    const f = this.fails.get(ip) || { count: 0, until: 0, busy: false, last: now };
    if (f.until > now) throw tooMany();
    if (f.busy || this.busy >= MAX_BUSY || this.recent.length >= MAX_PER_MINUTE) throw busyNow();
    if (!this.state.hash) return null;
    // réservé avant le calcul : compté comme raté tant qu'il n'a pas réussi
    f.busy = true;
    f.last = now;
    const untilBefore = f.until;
    f.count += 1;
    if (f.count % MAX_FAILS === 0) f.until = now + blockFor(f.count);
    this.fails.delete(ip);
    this.fails.set(ip, f); // en fin de liste : la plus récente
    this._bound();
    this.busy += 1;
    this.recent.push(now);
    let ok = false;
    try {
      const got = await scrypt(String(password || ''), this.state.salt, 64);
      ok = crypto.timingSafeEqual(got, Buffer.from(this.state.hash, 'hex'));
      if (this.state.user && normUser(user) !== this.state.user) ok = false; // même réponse qu'un mauvais mot de passe
    } finally {
      f.busy = false;
      this.busy -= 1;
    }
    if (!ok) return null;
    if (this._hasSecond()) {
      // le mot de passe n'est pas un échec, mais le frein ne repart de zéro qu'après le second facteur
      f.count -= 1;
      f.until = untilBefore;
      const ticket = crypto.randomBytes(24).toString('base64url');
      const challenge = crypto.randomBytes(32).toString('base64url');
      // une seule étape 2 en attente par adresse : pas de réserve de tickets pour essayer des codes en rafale
      for (const [k, t] of this.tickets) if (t.expires <= now || t.ip === ip) this.tickets.delete(k);
      this.tickets.set(ticket, { expires: now + TICKET_MS, challenge, device, ip });
      return { step: 'second', ticket, challenge, totp: Boolean(this.state.totp), passkeys: this.state.passkeys.map((k) => k.id) };
    }
    this.fails.delete(ip);
    return this._newSession(device);
  }

  // l'étape 2 : { totp } (6 chiffres), { recovery } (une fois chacun) ou { passkey: { id, counter } } (signature déjà
  // vérifiée par lib/passkeys.js avec le défi du ticket). Un jeton de session, ou null ; un raté compte dans le frein.
  async secondFactor(ticket, proof = {}, ip = '?') {
    const now = this.now();
    const t = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    const f = this.fails.get(ip) || { count: 0, until: 0, busy: false, last: now };
    if (f.until > now) throw tooMany();
    // réservé avant le calcul (comme login) : des essais lancés en même temps comptent tous
    f.last = now;
    f.count += 1;
    if (f.count % MAX_FAILS === 0) f.until = now + blockFor(f.count);
    this.fails.set(ip, f);
    this._bound();
    let ok = false;
    if (t && t.expires > now) {
      if (proof.totp != null && this.state.totp) ok = require('./totp').check(await this.secrets.unprotect(this.state.totp), proof.totp, now);
      else if (proof.recovery != null) {
        const h = sha(normCode(proof.recovery));
        if (this.state.recovery.includes(h)) { ok = true; this.state.recovery = this.state.recovery.filter((x) => x !== h); }
      } else if (proof.passkey) {
        const k = this.passkey(proof.passkey.id);
        if (k) { ok = true; k.counter = Number(proof.passkey.counter) || k.counter; }
      }
    }
    if (!ok) return null;
    this.fails.delete(ip);
    return this._newSession(t.device);
  }

  _newSession(device = '') {
    const token = crypto.randomBytes(32).toString('base64url');
    this.state.sessions = [...this._alive(), { id: sha(token), device: String(device).slice(0, 120), created: this.now(), expires: this.now() + SESSION_DAYS * DAY }].slice(-50);
    this._save();
    return token;
  }

  // l'id (haché) de la session de ce jeton tant qu'elle vit, sinon null
  session(token) {
    if (!token) return null;
    const id = sha(token);
    return this.alive(id) ? id : null;
  }

  verify(token) { return Boolean(this.session(token)); }

  alive(id) { return this.state.sessions.some((s) => s.id === id && s.expires > this.now()); }

  logout(token) {
    const id = sha(token);
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    if (this.state.sessions.length !== before) this._save();
    this.onRevoke?.(id);
  }
}

// le cookie de session d'une requête
function sessionCookie(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)cortex_session=([^;]+)/);
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}

// l'adresse de l'appareil, pour le frein : l'identité Tailscale quand Tailscale la donne, sinon la DERNIÈRE adresse
// de X-Forwarded-For (celle que le proxy de ce PC a vue ; les premières viennent du client et se falsifient), sinon
// celle de Forwarded, sinon celle de la connexion
function clientKey(req) {
  const ts = String(req.headers['tailscale-user-login'] || '').trim();
  if (ts) return 'ts:' + ts.toLowerCase().slice(0, 200);
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (xff.length) return xff[xff.length - 1].slice(0, 100);
  const fwd = [...String(req.headers.forwarded || '').matchAll(/for="?\[?([^;,"\]]+)/gi)].map((m) => m[1]);
  if (fwd.length) return fwd[fwd.length - 1].slice(0, 100);
  return String(req.socket?.remoteAddress || '?');
}

module.exports = { Remote, sessionCookie, clientKey, SESSION_DAYS, MAX_FAILS, MAX_BUSY, MAX_PER_MINUTE, MAX_ADDRESSES };
