// Mode serveur : l'accès depuis un autre appareil (téléphone, autre PC, par Tailscale par exemple).
// Un seul mot de passe Cortex, réglé sur le PC lui-même, gardé haché (scrypt) dans les données locales,
// jamais dans le vault. Une connexion réussie donne un jeton de session (30 jours), stocké haché lui aussi.
// Les essais ratés sont freinés par adresse : 5 échecs = pause d'une minute, puis de plus en plus longue.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const DAY = 864e5;
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

class Remote {
  constructor({ dir, now = Date.now } = {}) {
    this.file = path.join(dir, 'remote.json');
    this.dir = dir;
    this.now = now;
    this.state = { enabled: false, salt: null, hash: null, sessions: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* pas encore réglé */ }
    this.fails = new Map(); // ip -> { count, until }
  }

  _save() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state));
  }

  _alive() { return this.state.sessions.filter((s) => s.expires > this.now()); }

  status() {
    return { enabled: Boolean(this.state.enabled), hasPassword: Boolean(this.state.hash), sessions: this._alive().length };
  }

  setEnabled(on) { this.state.enabled = Boolean(on); this._save(); }

  // changer le mot de passe déconnecte tous les appareils
  setPassword(password) {
    const pw = String(password || '');
    if (pw.length < 10) throw new Error('Le mot de passe Cortex doit faire au moins 10 caractères.');
    return this._setHash(pw);
  }

  async _setHash(pw) {
    const salt = crypto.randomBytes(16).toString('hex');
    this.state.salt = salt;
    this.state.hash = (await scrypt(pw, salt, 64)).toString('hex');
    this.state.sessions = [];
    this._save();
  }

  // un jeton si le mot de passe est bon, null sinon ; une erreur si cette adresse a trop raté
  async login(password, ip = '?', device = '') {
    const f = this.fails.get(ip);
    if (f && f.until > this.now()) throw new Error("Trop d'essais ratés : réessaie dans une minute.");
    if (!this.state.hash) return null;
    const got = await scrypt(String(password || ''), this.state.salt, 64);
    const ok = crypto.timingSafeEqual(got, Buffer.from(this.state.hash, 'hex'));
    if (!ok) {
      const n = (f?.count || 0) + 1;
      // 5 échecs : 1 min, puis le double à chaque nouvelle série
      const until = n % MAX_FAILS === 0 ? this.now() + 60_000 * 2 ** (n / MAX_FAILS - 1) : 0;
      this.fails.set(ip, { count: n, until });
      return null;
    }
    this.fails.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    this.state.sessions = [...this._alive(), { id: sha(token), device: String(device).slice(0, 120), created: this.now(), expires: this.now() + SESSION_DAYS * DAY }].slice(-50);
    this._save();
    return token;
  }

  verify(token) {
    if (!token) return false;
    const id = sha(token);
    return this.state.sessions.some((s) => s.id === id && s.expires > this.now());
  }

  logout(token) {
    const id = sha(token);
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    if (this.state.sessions.length !== before) this._save();
  }
}

// le cookie de session d'une requête
function sessionCookie(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)cortex_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

module.exports = { Remote, sessionCookie, SESSION_DAYS };
