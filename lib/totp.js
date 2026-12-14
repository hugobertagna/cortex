// Codes à 6 chiffres (TOTP, RFC 6238 : HMAC-SHA1, pas de 30 s), second facteur de la connexion à distance.
// Compatible avec les applis d'authentification (Bitwarden, Google Authenticator, Apple Mots de passe…).
'use strict';
const crypto = require('crypto');

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30_000;

function base32(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += ALPHA[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of String(s).toUpperCase().replace(/[\s=]/g, '')) {
    const i = ALPHA.indexOf(ch);
    if (i < 0) throw new Error('Secret TOTP invalide');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

const secret = () => base32(crypto.randomBytes(20));

function code(sec, t = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(t / STEP)));
  const h = crypto.createHmac('sha1', unbase32(sec)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1e6;
  return String(n).padStart(6, '0');
}

// le code tapé, à un pas près (horloge du téléphone un peu en avance ou en retard)
function check(sec, typed, t = Date.now()) {
  const c = String(typed || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  return [-1, 0, 1].some((d) => crypto.timingSafeEqual(Buffer.from(code(sec, t + d * STEP)), Buffer.from(c)));
}

const uri = (sec, label) => `otpauth://totp/Cortex:${encodeURIComponent(label)}?secret=${sec}&issuer=Cortex&algorithm=SHA1&digits=6&period=30`;

module.exports = { secret, code, check, uri };
