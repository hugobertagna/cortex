// L'invitation d'une nouvelle personne sur le serveur (plusieurs comptes sur la même VM, scripts/vm/add-user.sh) :
// son Cortex démarre sans mot de passe ; un lien à usage unique (https://<serveur>/bienvenue.html#<jeton>, le jeton
// après le # n'est jamais envoyé au serveur dans l'adresse ni écrit dans un journal) lui laisse choisir son
// identifiant, son mot de passe et son code à 6 chiffres, depuis son téléphone ou son PC. Ensuite le lien ne sert
// plus : la connexion normale prend le relais.
// <dir>/invite.json (0600) : { hash: sha256(jeton), expires } ; le jeton lui-même n'est gardé nulle part.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { privateDir, writePrivate } = require('./secrets');

const DAYS = 7;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest();

class Invite {
  constructor({ dir, now = Date.now }) { this.dir = dir; this.file = path.join(dir, 'invite.json'); this.now = now; }
  _read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; } }
  // un lien neuf (remplace le précédent) -> le jeton, à mettre dans l'adresse
  create(days = DAYS) {
    const token = crypto.randomBytes(32).toString('base64url');
    privateDir(this.dir);
    writePrivate(this.file, JSON.stringify({ hash: sha(token).toString('hex'), expires: this.now() + days * 86400e3 }));
    return token;
  }
  get pending() { const j = this._read(); return Boolean(j && j.expires > this.now()); }
  check(token) {
    const j = this._read();
    if (!j || !(j.expires > this.now()) || typeof token !== 'string' || token.length < 20) return false;
    const want = Buffer.from(j.hash, 'hex');
    const got = sha(token);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  done() { try { fs.rmSync(this.file); } catch { /* déjà */ } }
}

module.exports = { Invite };
