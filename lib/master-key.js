// La clé maîtresse du mode serveur (Cortex sur la VM Linux, où le chiffrement Windows DPAPI n'existe pas).
// Une clé aléatoire de 32 octets chiffre les secrets des comptes (AES-256-GCM, format « mk1: ») ; elle est elle-même
// enveloppée par une clé tirée du mot de passe Cortex (scrypt, mêmes paramètres que lib/share.js) dans
// <dir>/master-key.json (0600). Elle ne vit qu'en mémoire : après un redémarrage, Cortex est verrouillé jusqu'à la
// connexion suivante, et une copie du disque ne révèle aucun secret. Changer de mot de passe réenveloppe la même clé.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { KDF } = require('./share');
const { privateDir, writePrivate } = require('./secrets');

const scrypt = promisify(crypto.scrypt);
const MAXMEM = 256 * 1024 * 1024;
const locked = () => Object.assign(new Error('Cortex est verrouillé : connecte-toi pour le déverrouiller.'), { code: 'LOCKED' });

function seal(key, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]);
}
function open(key, box) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12));
  d.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([d.update(box.subarray(28)), d.final()]);
}
async function kek(password, kdf) {
  return scrypt(String(password).normalize('NFC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAXMEM });
}

class MasterKey {
  constructor({ dir }) {
    this.dir = dir;
    this.file = path.join(dir, 'master-key.json');
    this.key = null;
  }
  get unlocked() { return Boolean(this.key); }
  get exists() { return fs.existsSync(this.file); } // déjà enveloppée par un mot de passe
  _read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; } }
  async _write(password, key) {
    const kdf = { ...KDF, salt: crypto.randomBytes(16).toString('base64') };
    const wrapped = seal(await kek(password, kdf), key).toString('base64');
    privateDir(this.dir);
    writePrivate(this.file, JSON.stringify({ v: 1, kdf, wrapped }));
  }
  // le mot de passe Cortex vient d'être vérifié : ouvre la clé (ou la crée, la première fois). Un mauvais mot de
  // passe lève et laisse Cortex verrouillé.
  async unlock(password) {
    const j = this._read();
    if (!j) {
      const key = crypto.randomBytes(32);
      await this._write(password, key);
      this.key = key;
      return;
    }
    let key;
    try { key = open(await kek(password, j.kdf), Buffer.from(j.wrapped, 'base64')); } catch { throw new Error('Mot de passe incorrect pour la clé des secrets.'); }
    this.key = key;
  }
  // nouveau mot de passe Cortex : la même clé, réenveloppée (Cortex doit être déverrouillé)
  async rewrap(password) {
    if (!this.key) throw locked();
    await this._write(password, this.key);
  }
  lock() { this.key = null; }
  // repartir de zéro (mot de passe oublié) : une nouvelle clé sera créée, les secrets d'avant sont perdus
  forget() { this.key = null; try { fs.rmSync(this.file); } catch { /* absent */ } }
  async protect(plain) {
    if (!this.key) throw locked();
    return 'mk1:' + seal(this.key, Buffer.from(String(plain), 'utf8')).toString('base64');
  }
  async unprotect(enc) {
    if (!this.key) throw locked();
    return open(this.key, Buffer.from(String(enc).slice(4), 'base64')).toString('utf8');
  }
}

module.exports = { MasterKey };
