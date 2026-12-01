// Secrets of connected accounts (app passwords, private calendar links), encrypted with Windows
// DPAPI for the current Windows user: only this user on this PC can decrypt them.
// The server runs outside Electron's main process, so it calls DPAPI through PowerShell.
// The secret travels through stdin as base64, never on a command line.
'use strict';
const { execFile } = require('child_process');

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
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
        if (err) return reject(new Error('Chiffrement Windows indisponible : ' + String(stderr || err.message).split('\n')[0].slice(0, 200)));
        resolve(String(stdout).trim());
      });
    child.stdin.end(inputB64);
  });
}

const cache = new Map(); // encrypted -> clear text, for this session only

async function protect(plain) {
  const b64 = Buffer.from(String(plain), 'utf8').toString('base64');
  if (process.platform !== 'win32') return 'plain:' + b64; // dev on macOS/Linux: not encrypted
  const enc = 'dpapi:' + await runPs(PROTECT, b64);
  cache.set(enc, String(plain));
  return enc;
}

async function unprotect(enc) {
  if (!enc) return null;
  if (cache.has(enc)) return cache.get(enc);
  let plain;
  if (enc.startsWith('plain:')) plain = Buffer.from(enc.slice(6), 'base64').toString('utf8');
  else if (enc.startsWith('dpapi:')) plain = Buffer.from(await runPs(UNPROTECT, enc.slice(6)), 'base64').toString('utf8');
  else throw new Error('Secret dans un format inconnu');
  cache.set(enc, plain);
  return plain;
}

module.exports = { protect, unprotect };
