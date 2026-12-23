// L'appli Mes Dépenses de l'utilisateur (son API : Authorization: Bearer md_…, clé créée dans l'appli avec le droit
// « ecriture »). Adresse et clé dans `mes-depenses.json` des données locales (0600), la clé chiffrée comme les autres
// secrets (lib/secrets.js : DPAPI sur le PC, clé maîtresse du serveur), jamais renvoyée à la page (seul son début,
// comme l'appli le montre), jamais dans le dossier de notes. Elle n'est envoyée qu'à l'adresse enregistrée : en https
// (http seulement sur ce PC, pour les essais), sans suivre de redirection.
'use strict';
const fs = require('fs');
const path = require('path');
const secrets = require('./secrets');

const DEFAULT_URL = ''; // l'adresse est celle du déploiement de l'utilisateur : tapée dans Réglages, « Mes Dépenses », jamais dans le code
const KEY = /^md_[A-Za-z0-9_-]{20,100}$/;
const TIMEOUT_MS = 15000;
const MAX_BYTES = 8 * 1048576;

function cleanUrl(v) {
  let u;
  if (!String(v || DEFAULT_URL).trim()) throw Object.assign(new Error('Donne l\'adresse de ton appli Mes Dépenses (https://…).'), { status: 400 });
  try { u = new URL(String(v || DEFAULT_URL).trim()); } catch { throw Object.assign(new Error('Adresse de Mes Dépenses illisible.'), { status: 400 }); }
  const local = u.protocol === 'http:' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !local) throw Object.assign(new Error('Mes Dépenses doit être en https.'), { status: 400 });
  if (u.username || u.password) throw Object.assign(new Error('Adresse sans nom ni mot de passe, s\'il te plaît.'), { status: 400 });
  return u.origin;
}

// une erreur de Mes Dépenses, dite en français ; code : auth (clé à changer), readonly, busy (passagère)
function failure(status, body) {
  const said = body && typeof body.error === 'string' ? body.error.slice(0, 200) : '';
  if (status === 401) return Object.assign(new Error('Mes Dépenses n\'accepte plus cette clé (révoquée ?) : colle une nouvelle clé dans Réglages, « Mes Dépenses ».'), { code: 'auth', status: 502 });
  if (status === 403) return Object.assign(new Error('Cette clé est en lecture seule : crée dans Mes Dépenses une clé avec le droit « écriture ».'), { code: 'readonly', status: 502 });
  if (status === 429 || status >= 500) return Object.assign(new Error(`Mes Dépenses ne répond pas pour l'instant (${status}) : réessaie dans un moment.`), { code: 'busy', status: 502 });
  return Object.assign(new Error(said ? `Mes Dépenses refuse : ${said}` : `Mes Dépenses refuse (${status}).`), { status: status === 409 ? 409 : 400 });
}

class MesDepenses {
  constructor({ dir, fetch: f = globalThis.fetch } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'mes-depenses.json');
    this.fetch = f;
    this.conf = null;
    try { this.conf = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* pas branché */ }
  }
  _write() {
    secrets.privateDir(this.dir);
    if (this.conf) secrets.writePrivate(this.file, JSON.stringify(this.conf, null, 1));
    else try { fs.unlinkSync(this.file); } catch { /* déjà parti */ }
  }
  // ce que la page voit : jamais la clé
  status() {
    if (!this.conf) return { connected: false, defaultUrl: DEFAULT_URL };
    return { connected: true, url: this.conf.url, prefix: this.conf.prefix, addedAt: this.conf.addedAt, error: this.conf.error || null, errorCode: this.conf.errorCode || undefined, encrypted: secrets.encrypted };
  }

  async _request(url, key, method, p, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await this.fetch(url + p, {
        method, redirect: 'manual', signal: ctl.signal,
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'User-Agent': 'Cortex', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw Object.assign(new Error(e.name === 'AbortError' ? 'Mes Dépenses met trop de temps à répondre.' : 'Mes Dépenses est injoignable (réseau ?).'), { code: 'busy', status: 502 });
    } finally { clearTimeout(timer); }
    if (res.status >= 300 && res.status < 400) throw Object.assign(new Error('Mes Dépenses renvoie ailleurs : vérifie son adresse dans Réglages, « Mes Dépenses ».'), { status: 502 });
    const text = await res.text();
    if (text.length > MAX_BYTES) throw Object.assign(new Error('Réponse de Mes Dépenses trop lourde.'), { status: 502 });
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* pas du JSON */ }
    if (!res.ok) throw Object.assign(failure(res.status, data), { http: res.status, ...(data && typeof data === 'object' ? { reply: data } : {}) });
    return data;
  }

  // une requête à Mes Dépenses avec la clé enregistrée ; une clé refusée est retenue (Comptes le montre)
  async call(method, p, body) {
    if (!this.conf) throw Object.assign(new Error('Mes Dépenses n\'est pas branché : ajoute ta clé dans Réglages, « Mes Dépenses ».'), { status: 409 });
    let key;
    try { key = await secrets.unprotect(this.conf.key); } catch (e) { throw Object.assign(new Error('Clé de Mes Dépenses illisible ici : ' + e.message), { status: 423 }); }
    try {
      const out = await this._request(this.conf.url, key, method, p, body);
      if (this.conf.error) { delete this.conf.error; delete this.conf.errorCode; this._write(); }
      return out;
    } catch (e) {
      if (e.code === 'auth' || e.code === 'readonly') { this.conf.error = e.message; this.conf.errorCode = e.code; this._write(); }
      throw e;
    }
  }

  // la clé collée dans Réglages, « Mes Dépenses » : essayée (lecture, puis le droit d'écrire) avant d'être gardée
  async connect({ url, key }) {
    const origin = cleanUrl(url);
    const k = String(key || '').trim();
    if (!KEY.test(k)) throw Object.assign(new Error('Colle la clé API créée dans Mes Dépenses (elle commence par « md_ »).'), { status: 400 });
    await this._request(origin, k, 'GET', '/api/categories');
    // le droit d'écrire, sans rien écrire : une modification vide est refusée 403 par une clé en lecture seule,
    // 400 (données invalides) par une clé qui peut écrire (api/expenses.js vérifie le droit d'abord)
    try { await this._request(origin, k, 'PUT', '/api/expenses', {}); } catch (e) { if (e.code === 'readonly' || e.code === 'auth') throw Object.assign(e, { status: 400 }); }
    this.conf = { url: origin, key: await secrets.protect(k), prefix: k.slice(0, 7), addedAt: Date.now() };
    this._write();
    return this.status();
  }
  disconnect() { this.conf = null; this._write(); return this.status(); }
}

module.exports = { MesDepenses, cleanUrl, DEFAULT_URL };
