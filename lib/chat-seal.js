// La clé des échanges sur l'argent gardés avec une conversation (lib/chats.js) : 32 octets au hasard, qui chiffrent chaque
// échange (AES-256-GCM, lié à sa conversation et à son heure), et que lib/secrets.js garde chiffrés dans `chats.key` des
// données locales (clé maîtresse du serveur, DPAPI sous Windows). Cortex verrouillé : la clé quitte la mémoire, rien ne
// se relit ni ne se chiffre. Sans chiffrement des secrets (macOS, Linux hors serveur), il n'y a pas de clé : une clé
// posée en clair à côté ne protégerait rien, et ces échanges restent alors en mémoire seulement.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');
const { replaceFile } = require('./replace-file');

class ChatSeal {
  constructor(dir) { this.file = path.join(dir, 'chats.key'); this.key = null; this.loading = null; }

  /** Cortex est verrouillé : ce qui est chiffré se relira une fois déverrouillé */
  get shut() { return secrets.locked(); }
  _key() { if (secrets.locked()) this.key = null; return this.key; }

  /** Lit la clé, la crée si create. → true si elle est là. Une seule lecture à la fois (PowerShell sous Windows) */
  async ready({ create = false } = {}) {
    if (this._key()) return true;
    if (secrets.locked() || !secrets.encrypted) return false;
    if (this.loading) { await this.loading; return this._key() ? true : this.ready({ create }); }
    this.loading = this._load(create).catch((e) => { console.error('[chats] clé des échanges :', e.message); return null; });
    try { this.key = await this.loading; } finally { this.loading = null; }
    return Boolean(this._key());
  }
  async _load(create) {
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8').trim(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (raw) {
      try {
        const key = Buffer.from(await secrets.unprotect(raw), 'base64');
        if (key.length === 32) return key;
        throw new Error('clé abîmée');
      } catch (e) {
        // une autre clé maîtresse (mot de passe oublié, tout recommencé) : ces échanges sont perdus, les suivants non.
        // Ailleurs, un échec de Windows peut passer : la clé reste en place
        if (!raw.startsWith('mk1:') || secrets.locked()) throw e;
        if (!create) return null;
        replaceFile(this.file, this.file + '.perdue');
      }
    }
    if (!create) return null;
    const key = crypto.randomBytes(32);
    const kept = await secrets.protect(key.toString('base64'));
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    try { fs.writeFileSync(this.file, kept, { flag: 'wx', mode: 0o600 }); } catch (e) {
      if (e.code === 'EEXIST') return this._load(false); // un autre Cortex du même dossier vient de la créer
      throw e;
    }
    return key;
  }

  /** Un objet → son texte chiffré, ou null sans clé. of : à quoi il est lié, redemandé pour l'ouvrir */
  seal(value, of) {
    const key = this._key();
    if (!key) return null;
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(String(of)));
    const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
    return 'c1:' + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
  }
  open(text, of) {
    const key = this._key();
    if (!key || !String(text).startsWith('c1:')) return null;
    try {
      const box = Buffer.from(String(text).slice(3), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(String(of)));
      d.setAuthTag(box.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(box.subarray(28)), d.final()]).toString('utf8'));
    } catch { return null; }
  }
}

module.exports = { ChatSeal };
