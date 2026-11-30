// Mail and calendar accounts that follow the user from PC to PC.
// Each PC keeps its own copy of the accounts (secrets encrypted by Windows for that PC) and its own
// mail cache. To find the accounts on another PC, the list is also written in the vault, which the
// PCs share, as <vault>/_brain/accounts.shared.json, encrypted with a key derived from a passphrase
// the user types once per PC (scrypt + AES-256-GCM). The passphrase itself is never stored; each PC
// keeps the derived key, encrypted by Windows.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KDF = { N: 1 << 15, r: 8, p: 1 };
const file = (vaultRoot) => path.join(vaultRoot, '_brain', 'accounts.shared.json');

function deriveKey(passphrase, kdf) {
  return crypto.scryptSync(String(passphrase).normalize('NFC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * 1024 * 1024 });
}
function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function open(key, box) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
}

function read(vaultRoot) {
  try { const j = JSON.parse(fs.readFileSync(file(vaultRoot), 'utf8')); return j && j.v === 1 && j.kdf && j.check && j.data ? j : null; } catch { return null; }
}
function write(vaultRoot, j) {
  const f = file(vaultRoot);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(j));
  fs.renameSync(f + '.tmp', f);
}

// a new shared file (first PC, or a fresh start after a forgotten passphrase)
function create(vaultRoot, passphrase) {
  if (String(passphrase || '').length < 8) throw new Error('Phrase secrète trop courte (8 caractères minimum)');
  const kdf = { ...KDF, salt: crypto.randomBytes(16).toString('base64') };
  const key = deriveKey(passphrase, kdf);
  write(vaultRoot, { v: 1, kdf, check: seal(key, { ok: 'cortex' }), data: seal(key, { accounts: [], removed: [] }), updated: new Date().toISOString() });
  return key;
}
// the key for this passphrase, or an error when it is not the right one
function unlock(vaultRoot, passphrase) {
  const j = read(vaultRoot);
  if (!j) throw new Error("Aucun compte partagé dans ce vault pour l'instant");
  const key = deriveKey(passphrase, j.kdf);
  try { if (open(key, j.check).ok !== 'cortex') throw new Error(); } catch { throw new Error('Phrase secrète incorrecte'); }
  return key;
}
function check(vaultRoot, key) {
  const j = read(vaultRoot);
  if (!j || !key) return false;
  try { return open(key, j.check).ok === 'cortex'; } catch { return false; }
}
function load(vaultRoot, key) {
  const j = read(vaultRoot);
  if (!j) return null;
  const d = open(key, j.data);
  return { accounts: d.accounts || [], removed: d.removed || [] };
}
function save(vaultRoot, key, data) {
  const j = read(vaultRoot);
  if (!j) throw new Error('Partage désactivé');
  j.data = seal(key, { accounts: data.accounts, removed: (data.removed || []).slice(-200) });
  j.updated = new Date().toISOString();
  write(vaultRoot, j);
}
const mtime = (vaultRoot) => { try { return fs.statSync(file(vaultRoot)).mtimeMs; } catch { return 0; } };

module.exports = { file, create, unlock, check, load, save, read, mtime };
