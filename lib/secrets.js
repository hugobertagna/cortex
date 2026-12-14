// Secrets of connected accounts (app passwords, private calendar links), encrypted with Windows
// DPAPI for the current Windows user: only this user on this PC can decrypt them.
// The server runs outside Electron's main process, so it calls DPAPI through PowerShell.
// The secret travels through stdin as base64, never on a command line.
// Elsewhere (macOS, Linux: the browser mode, the code) nothing encrypts them: they are written as « plain: » and only
// the rights of the files protect them (folder 0700, files 0600: privateDir, writePrivate), and the Accounts window
// says so (encrypted = false, returned by /api/accounts/share). Both formats are always read back.
'use strict';
const fs = require('fs');
const { execFile } = require('child_process');
const { POWERSHELL } = require('./win-tools'); // by its full path in System32

const ENTROPY = 'Cortex accounts v1';
const ps = (body) => [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Security',
  '$in = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  `$ent = [Text.Encoding]::UTF8.GetBytes("${ENTROPY}")`,
  body,
  '[Console]::Out.Write([Convert]::ToBase64String($out))',
].join('\n');
const PROTECT = ps("$out = [Security.Cryptography.ProtectedData]::Protect($in, $ent, 'CurrentUser')");
const UNPROTECT = ps("$out = [Security.Cryptography.ProtectedData]::Unprotect($in, $ent, 'CurrentUser')");

function runPs(script, inputB64) {
  return new Promise((resolve, reject) => {
    const child = execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
        if (err) return reject(new Error('Chiffrement Windows indisponible : ' + String(stderr || err.message).split('\n')[0].slice(0, 200)));
        resolve(String(stdout).trim());
      });
    child.stdin.end(inputB64);
  });
}

const cache = new Map(); // encrypted -> clear text, for this session only

// mode serveur (lib/master-key.js) : la clé maîtresse remplace DPAPI ; verrouillée, protect/unprotect lèvent LOCKED
let master = null;
function useMasterKey(mk) { master = mk; module.exports.encrypted = true; }
const locked = () => Boolean(master && !master.unlocked);

async function protect(plain) {
  if (master) return master.protect(plain);
  const b64 = Buffer.from(String(plain), 'utf8').toString('base64');
  if (process.platform !== 'win32') return 'plain:' + b64; // dev on macOS/Linux: not encrypted
  const enc = 'dpapi:' + await runPs(PROTECT, b64);
  cache.set(enc, String(plain));
  return enc;
}

async function unprotect(enc) {
  if (!enc) return null;
  if (String(enc).startsWith('mk1:')) {
    if (!master) throw new Error('Secret chiffré par la clé du serveur : illisible ici');
    return master.unprotect(enc); // jamais en cache : verrouillé, rien ne se lit
  }
  if (cache.has(enc)) return cache.get(enc);
  let plain;
  if (enc.startsWith('plain:')) plain = Buffer.from(enc.slice(6), 'base64').toString('utf8');
  else if (enc.startsWith('dpapi:')) plain = Buffer.from(await runPs(UNPROTECT, enc.slice(6)), 'base64').toString('utf8');
  else throw new Error('Secret dans un format inconnu');
  cache.set(enc, plain);
  return plain;
}

// the secrets of this PC are encrypted (Windows DPAPI); false: only the rights of the files protect them
const encrypted = process.platform === 'win32';

// a folder of local data that holds secrets or mails: only this user may enter it (Windows: the rights of the user's
// profile already do). create: false only tightens a folder already there.
function privateDir(dir, { create = true } = {}) {
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') return;
  try { fs.chmodSync(dir, 0o700); } catch { /* absent, or not ours */ }
}
// a file of secrets: read and written by this user only
function writePrivate(file, data) {
  fs.writeFileSync(file, data, { mode: 0o600 });
  if (process.platform !== 'win32') try { fs.chmodSync(file, 0o600); } catch { /* not ours */ }
}

module.exports = { protect, unprotect, encrypted, privateDir, writePrivate, useMasterKey, locked };
