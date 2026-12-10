// Mettre Cortex sur son téléphone : ce que la fenêtre « Accès à distance » du PC montre étape par étape
// (mot de passe, accès autorisé, Tailscale, adresse à ouvrir et son QR code). Lecture seule : Cortex demande à
// Tailscale son état (`tailscale status --json`, `tailscale serve status --json`), par le chemin complet du
// programme, jamais par son seul nom ; il ne règle rien dans Tailscale. Le QR code ne porte que l'adresse,
// jamais un mot de passe ni un jeton, et se dessine sur ce PC (qrcode-generator, aucun service en ligne).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// le programme de Tailscale, ou null : CORTEX_TAILSCALE_PATH (essais), puis ses emplacements d'installation
function findTailscale(env = process.env, platform = process.platform) {
  const c = [];
  if (env.CORTEX_TAILSCALE_PATH) c.push(env.CORTEX_TAILSCALE_PATH);
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']]) if (base) c.push(path.win32.join(base, 'Tailscale', 'tailscale.exe'));
  } else if (platform === 'darwin') c.push('/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale');
  else c.push('/usr/bin/tailscale', '/usr/local/bin/tailscale', '/usr/sbin/tailscale');
  return c.find((p) => (platform === 'win32' ? path.win32 : path).isAbsolute(p) && isFile(p)) || null;
}

// la sortie JSON d'une commande de Tailscale, ou null (absent, en erreur, trop long, pas du JSON)
function ask(bin, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

// un nom de machine Tailscale, tel que le navigateur du téléphone l'ouvrira : rien d'autre n'entre dans l'adresse
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.ts\.net$/;
const nameOf = (status) => {
  const n = String(status?.Self?.DNSName || '').toLowerCase().replace(/\.$/, '');
  return NAME.test(n) ? n : null;
};

// `tailscale serve` renvoie-t-il vers Cortex ? true, false, ou null quand sa réponse ne se lit pas
function servesPort(config, port) {
  if (!config || typeof config !== 'object') return null;
  const targets = [];
  for (const site of Object.values(config.Web || {})) for (const h of Object.values(site?.Handlers || {})) if (typeof h?.Proxy === 'string') targets.push(h.Proxy);
  const re = new RegExp(`^(?:https?://)?(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${Number(port)}(?:/|$)`);
  return targets.some((t) => re.test(t));
}

// { installed, running, name, serving } : ce que Tailscale dit de ce PC
async function tailscale({ port, env = process.env, platform = process.platform } = {}) {
  const bin = findTailscale(env, platform);
  if (!bin) return { installed: false, running: false, name: null, serving: null };
  const status = await ask(bin, ['status', '--json']);
  const running = status?.BackendState === 'Running';
  const name = running ? nameOf(status) : null;
  const serving = name ? servesPort(await ask(bin, ['serve', 'status', '--json']), port) : null;
  return { installed: true, running, name, serving };
}

// le QR code d'un texte : { size, rows } (une chaîne de 0 et de 1 par ligne), dessiné par la page
function qr(text) {
  const q = require('qrcode-generator')(0, 'M');
  q.addData(String(text));
  q.make();
  const size = q.getModuleCount();
  const rows = [];
  for (let r = 0; r < size; r++) { let s = ''; for (let c = 0; c < size; c++) s += q.isDark(r, c) ? '1' : '0'; rows.push(s); }
  return { size, rows };
}

// tout ce que la fenêtre montre : les étapes faites, la commande à taper, l'adresse et son QR code
async function setup({ port, status, env, platform } = {}) {
  const ts = await tailscale({ port, env, platform });
  const url = ts.name ? `https://${ts.name}` : null;
  const ready = Boolean(status?.hasPassword && status?.enabled && url && ts.serving !== false);
  return {
    port: Number(port), password: Boolean(status?.hasPassword), enabled: Boolean(status?.enabled),
    tailscale: ts, command: `tailscale serve --bg ${Number(port)}`, url, qr: ready ? qr(url) : null, ready,
  };
}

module.exports = { findTailscale, tailscale, servesPort, nameOf, qr, setup };
