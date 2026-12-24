// A device that enters without a session: the copies of a PC (lib/relay.js), Siri on an iPhone (lib/siri.js). It holds
// a random token, shown once; Cortex keeps only its sha256, compares in constant time, and wrong tokens are braked by
// address. What a token opens is decided at the door (server.js), one closed list of paths for each kind.
'use strict';
const crypto = require('crypto');

const TRIES = 10; const WINDOW = 600e3;
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

/** entries: [[id, sha256 kept]] -> the id this token belongs to, else null. Every entry is compared. */
function find(token, entries) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const h = Buffer.from(hash(token), 'hex');
  let found = null;
  for (const [id, kept] of entries) {
    const k = Buffer.from(String(kept || ''), 'hex');
    if (k.length === h.length && crypto.timingSafeEqual(k, h)) found = id;
  }
  return found;
}

/** Wrong tokens from an address: 10 in ten minutes, then nothing is even looked at for the rest of them. */
class Brake {
  constructor(now = Date.now) { this.now = now; this.wrongs = new Map(); } // address -> { count, until }
  braked(ip) { const f = this.wrongs.get(ip); return Boolean(f && f.until > this.now() && f.count >= TRIES); }
  wrong(ip) {
    const now = this.now();
    const f = this.wrongs.get(ip);
    if (f && f.until > now) { f.count++; return; }
    if (this.wrongs.size >= 1000) this.wrongs.delete(this.wrongs.keys().next().value);
    this.wrongs.set(ip, { count: 1, until: now + WINDOW });
  }
}

module.exports = { hash, newToken, find, Brake };
