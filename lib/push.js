// Les notifications du téléphone, envoyées par le serveur (toujours allumé) : Web Push, sans contenu dans le message.
// Le serveur réveille le téléphone (un push vide signé VAPID, ES256) ; son service worker (public/sw.js) demande alors
// ce qu'il y a à montrer (POST /api/push/pending, avec la session) et l'affiche. Rien de ce que dit Cortex ne passe
// donc par Apple ou Google ; sans session (serveur redémarré, verrouillé), le téléphone dit d'ouvrir Cortex.
// <dir>/push.json (0600) : la paire de clés VAPID (lisible verrouillé : « déverrouille-moi » doit partir) et les
// téléphones abonnés, chacun avec sa file de messages (les 20 derniers).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { privateDir, writePrivate } = require('./secrets');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
// les services de push des navigateurs (Chrome/Android, Safari/iPhone, Firefox, Edge) : jamais une autre adresse
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9.-]+\.notify\.windows\.com$/];
const QUEUE = 20;

function okEndpoint(u) {
  try {
    const x = new URL(String(u));
    if (process.env.CORTEX_PUSH_ANY === '1' && /^https?:$/.test(x.protocol)) return true; // les tests (faux service local)
    return x.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(x.hostname));
  } catch { return false; }
}

class Push {
  constructor({ dir, contact = () => null, fetchImpl = (...a) => fetch(...a) }) {
    this.file = path.join(dir, 'push.json');
    this.dir = dir;
    this.contact = contact; // l'adresse https du serveur (le « sub » VAPID demandé par Apple), sans l'adresse mail de personne
    this.fetch = fetchImpl;
    this.data = this._read();
  }
  _read() {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (j.v === 1) return j; } catch { /* nouveau */ }
    return { v: 1, keys: null, subs: [] };
  }
  _save() { privateDir(this.dir); writePrivate(this.file, JSON.stringify(this.data)); }
  _keys() {
    if (!this.data.keys) {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = publicKey.export({ format: 'jwk' });
      this.data.keys = { private: privateKey.export({ format: 'pem', type: 'pkcs8' }), public: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])) };
      this._save();
    }
    return this.data.keys;
  }
  get publicKey() { return this._keys().public; }
  get count() { return this.data.subs.length; }
  subscribe(sub, label = '') {
    if (!sub || !okEndpoint(sub.endpoint)) throw Object.assign(new Error("Cette adresse de notification n'est pas celle d'un navigateur."), { status: 400 });
    this.data.subs = this.data.subs.filter((s) => s.endpoint !== sub.endpoint);
    this.data.subs.push({ endpoint: String(sub.endpoint), label: String(label).slice(0, 60), at: Date.now(), queue: [] });
    this._save();
  }
  unsubscribe(endpoint) {
    const n = this.data.subs.length;
    this.data.subs = this.data.subs.filter((s) => s.endpoint !== endpoint);
    if (this.data.subs.length !== n) this._save();
  }
  has(endpoint) { return this.data.subs.some((s) => s.endpoint === endpoint); }
  // ce que le téléphone affiche (son service worker le demande après le réveil) : la file, vidée
  pending(endpoint) {
    const s = this.data.subs.find((x) => x.endpoint === endpoint);
    if (!s) return [];
    const q = s.queue;
    s.queue = [];
    if (q.length) this._save();
    return q;
  }
  _jwt(aud) {
    const sub = this.contact() || 'mailto:cortex@example.invalid';
    const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: this._keys().private, dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${b64u(sig)}`;
  }
  // un message pour chaque téléphone abonné : rangé dans sa file, puis le téléphone réveillé
  // tag : un message qui remplace le précédent du même genre (« serveur verrouillé » une seule fois)
  async notify({ title, body = '', url = '/m.html', tag = null }) {
    if (!this.data.subs.length) return { sent: 0 };
    const msg = { title: String(title).slice(0, 120), body: String(body).slice(0, 400), url, tag, at: Date.now() };
    for (const s of this.data.subs) s.queue = [...s.queue.filter((m) => !tag || m.tag !== tag), msg].slice(-QUEUE);
    this._save();
    let sent = 0;
    for (const s of [...this.data.subs]) {
      try {
        const aud = new URL(s.endpoint).origin;
        const r = await this.fetch(s.endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'normal', Authorization: `vapid t=${this._jwt(aud)}, k=${this.publicKey}`, 'Content-Length': '0' }, signal: AbortSignal.timeout(15000) });
        if (r.status === 404 || r.status === 410) this.unsubscribe(s.endpoint); // le téléphone s'est désabonné
        else if (r.ok) sent++;
        else console.error('notification refusée :', r.status);
      } catch (e) { console.error('notification :', e.message); }
    }
    return { sent };
  }
}

module.exports = { Push, okEndpoint };
