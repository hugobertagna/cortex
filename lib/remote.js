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
const busyNow = () => Object.assign(new Error("Trop d'essais en ce moment : réessaie dans une minute."), { status: 429 });

class Remote {
  constructor({ dir, now = Date.now } = {}) {
    this.file = path.join(dir, 'remote.json');
    this.dir = dir;
    this.now = now;
    this.state = { enabled: false, salt: null, hash: null, sessions: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* pas encore réglé */ }
    this.fails = new Map(); // adresse -> { count, until, busy, last }
    this.busy = 0;
    this.recent = []; // heures des essais de la dernière minute
    this.seen = new Map(); // id de session -> dernière requête (en mémoire seulement)
    this.onRevoke = null; // (id de session | null = toutes) : le serveur ferme les flux ouverts par ces sessions
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state));
  }

  _alive() { return this.state.sessions.filter((s) => s.expires > this.now()); }

  status() {
    return { enabled: Boolean(this.state.enabled), hasPassword: Boolean(this.state.hash), sessions: this._alive().length };
  }

  // fermer l'accès coupe aussi ce que les appareils gardaient ouvert (les sessions restent, pour une réouverture)
  setEnabled(on) { this.state.enabled = Boolean(on); this._save(); if (!this.state.enabled) this.onRevoke?.(null); }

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
  async login(password, ip = '?', device = '') {
    const now = this.now();
    this._prune(now);
    const f = this.fails.get(ip) || { count: 0, until: 0, busy: false, last: now };
    if (f.until > now) throw tooMany();
    if (f.busy || this.busy >= MAX_BUSY || this.recent.length >= MAX_PER_MINUTE) throw busyNow();
    if (!this.state.hash) return null;
    // réservé avant le calcul : compté comme raté tant qu'il n'a pas réussi
    f.busy = true;
    f.last = now;
    f.count += 1;
    if (f.count % MAX_FAILS === 0) f.until = now + 60_000 * 2 ** (f.count / MAX_FAILS - 1); // 5 échecs : 1 min, puis le double
    this.fails.delete(ip);
    this.fails.set(ip, f); // en fin de liste : la plus récente
    this._bound();
    this.busy += 1;
    this.recent.push(now);
    let ok = false;
    try {
      const got = await scrypt(String(password || ''), this.state.salt, 64);
      ok = crypto.timingSafeEqual(got, Buffer.from(this.state.hash, 'hex'));
    } finally {
      f.busy = false;
      this.busy -= 1;
    }
    if (!ok) return null;
    this.fails.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    this.state.sessions = [...this._alive(), { id: sha(token), device: String(device).slice(0, 300), created: this.now(), expires: this.now() + SESSION_DAYS * DAY }].slice(-50);
    this._save();
    return token;
  }

  // l'id (haché) de la session de ce jeton tant qu'elle vit, sinon null
  session(token) {
    if (!token) return null;
    const id = sha(token);
    if (!this.alive(id)) return null;
    this.seen.set(id, this.now());
    return id;
  }

  // les appareils connectés, le plus récent d'abord : rien qui permette de prendre leur session (ni jeton, ni id entier)
  devices() {
    return this._alive().map((s) => ({ key: s.id.slice(0, KEY_LEN), device: deviceLabel(s.device), created: s.created, expires: s.expires, seen: this.seen.get(s.id) || null })).reverse();
  }

  // déconnecte un appareil de la liste (sa clé), ou tous ; rend le nombre de sessions fermées
  revoke(key) {
    if (typeof key !== 'string' || !new RegExp(`^[0-9a-f]{${KEY_LEN}}$`).test(key)) return 0;
    const gone = this.state.sessions.filter((s) => s.id.startsWith(key));
    if (!gone.length) return 0;
    this.state.sessions = this.state.sessions.filter((s) => !s.id.startsWith(key));
    this._save();
    for (const s of gone) { this.seen.delete(s.id); this.onRevoke?.(s.id); }
    return gone.length;
  }

  revokeAll() {
    const n = this._alive().length;
    this.state.sessions = [];
    this.seen.clear();
    this._save();
    this.onRevoke?.(null);
    return n;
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

// « iPhone · Safari » : ce que la liste des appareils montre d'un User-Agent (jamais le texte reçu lui-même)
const KEY_LEN = 16;
function deviceLabel(ua) {
  const u = String(ua || '');
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? (/Mobile/.test(u) ? 'Téléphone Android' : 'Tablette Android')
    : /Windows/.test(u) ? 'PC Windows' : /Macintosh|Mac OS X/.test(u) ? 'Mac' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'PC Linux' : 'Appareil';
  const browser = /Edg(?:e|A|iOS)?\//.test(u) ? 'Edge' : /Firefox\/|FxiOS\//.test(u) ? 'Firefox' : /OPR\//.test(u) ? 'Opera' : /SamsungBrowser\//.test(u) ? 'Samsung Internet'
    : /Chrome\/|CriOS\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
  return browser ? `${os} · ${browser}` : os;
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

module.exports = { Remote, sessionCookie, clientKey, SESSION_DAYS, MAX_FAILS, MAX_BUSY, MAX_PER_MINUTE, MAX_ADDRESSES, deviceLabel };
