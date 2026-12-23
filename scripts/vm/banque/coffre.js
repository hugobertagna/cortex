// Le coffre du service cortex-banque : un seul fichier, coffre.json, où tout est chiffré (AES-256-GCM) : la clé privée,
// l'accord, les opérations. Une clé tirée au hasard chiffre le contenu ; le mot de passe Cortex (scrypt, les réglages de
// lib/share.js) chiffre cette clé. Elle n'est jamais écrite en clair : après un redémarrage, le coffre est verrouillé
// jusqu'au mot de passe. Rien à voir avec lib/master-key.js, dont la clé peut rester sur le disque (« rester déverrouillé »).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { Refus } = require('./erreur');

const scrypt = promisify(crypto.scrypt);
const KDF = { N: 1 << 17, r: 8, p: 1 };
const MAXMEM = 256 * 1024 * 1024;
const MIN_PASSWORD = 12;
const WRONG = "Ce mot de passe n'ouvre pas la banque.";
const damaged = () => new Refus('damaged', "Le coffre de la banque est abîmé : « Tout effacer », puis recommence.");

// use : à quoi sert la boîte, authentifié avec elle (une boîte ne peut pas prendre la place d'une autre)
function seal(key, use, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from('cortex-banque:1:' + use));
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function open(key, use, text) {
  const box = Buffer.from(String(text), 'base64');
  if (box.length < 29) throw new Error('trop court');
  const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from('cortex-banque:1:' + use));
  d.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([d.update(box.subarray(28)), d.final()]);
}
const derive = (password, kdf) => scrypt(String(password).normalize('NFC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAXMEM });
// un fichier modifié ne fait ni baisser ni exploser le coût du calcul
const goodKdf = (k) => Boolean(k) && k.N === KDF.N && k.r === KDF.r && k.p === KDF.p && typeof k.salt === 'string' && Buffer.from(k.salt, 'base64').length === 16;
const checkNew = (password) => { if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Refus('password', `Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères.`); };

class Coffre {
  constructor({ dir }) {
    this.file = path.join(dir, 'coffre.json');
    this._key = null; // la clé du coffre, en mémoire seulement
    this.content = null;
  }
  get exists() { return fs.existsSync(this.file); }
  get unlocked() { return Boolean(this._key); }

  _read() {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* abîmé */ }
    if (!j || j.v !== 1 || !goodKdf(j.kdf) || typeof j.key !== 'string' || typeof j.content !== 'string') throw damaged();
    return j;
  }
  // jamais un fichier à moitié écrit : à côté, forcé sur le disque, puis à sa place. En boucle : un disque presque plein
  // n'écrit qu'un bout, sans erreur ; la suite dit alors qu'il est plein, et l'ancien fichier reste.
  _write(j) {
    const tmp = this.file + '.tmp';
    const data = Buffer.from(JSON.stringify(j), 'utf8');
    try {
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { for (let at = 0; at < data.length;) at += fs.writeSync(fd, data, at); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.file);
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  }
  async _wrap(password, key) {
    const kdf = { ...KDF, salt: crypto.randomBytes(16).toString('base64') };
    return { kdf, key: seal(await derive(password, kdf), 'cle', key) };
  }
  async _unwrap(password, j) {
    const kek = await derive(String(password ?? ''), j.kdf);
    let key;
    try { key = open(kek, 'cle', j.key); } catch { throw new Refus('password', WRONG); }
    if (key.length !== 32) throw damaged();
    return key;
  }
  _box(content, key = this._key) { return seal(key, 'contenu', Buffer.from(JSON.stringify(content), 'utf8')); }

  async create(password, content) {
    checkNew(password);
    if (this.exists) throw new Refus('exists', 'La banque est déjà préparée.');
    const key = crypto.randomBytes(32);
    const wrap = await this._wrap(password, key);
    this._key = key;
    this._write({ v: 1, ...wrap, content: this._box(content) });
    this.content = content;
  }
  async unlock(password) {
    const j = this._read();
    const key = await this._unwrap(password, j);
    let content;
    try { content = JSON.parse(open(key, 'contenu', j.content).toString('utf8')); } catch { throw damaged(); }
    this._key = key;
    this.content = content;
  }
  async check(password) { (await this._unwrap(password, this._read())).fill(0); }
  // le mot de passe Cortex a changé : une nouvelle clé, sous le nouveau (l'ancien mot de passe et une vieille copie du
  // disque n'ouvrent pas la suite). L'ancien est toujours exigé.
  async rewrap(old, password) {
    checkNew(password);
    const before = await this._unwrap(old, this._read());
    const key = crypto.randomBytes(32);
    const wrap = await this._wrap(password, key);
    let content; // relu : un enregistrement a pu passer pendant le calcul
    try { content = JSON.parse(open(before, 'contenu', this._read().content).toString('utf8')); } catch { throw damaged(); }
    this._write({ v: 1, ...wrap, content: this._box(content, key) });
    before.fill(0);
    if (this._key) { this._key.fill(0); this._key = key; }
  }
  save(content) {
    if (!this._key) throw new Refus('locked', 'La banque est verrouillée : tape ton mot de passe Cortex.');
    this._write({ ...this._read(), content: this._box(content) });
    this.content = content;
  }
  lock() { this._key?.fill(0); this._key = null; this.content = null; }
  destroy() {
    this.lock();
    for (const f of [this.file, this.file + '.tmp']) fs.rmSync(f, { force: true });
  }
}

module.exports = { Coffre, KDF, MIN_PASSWORD };
