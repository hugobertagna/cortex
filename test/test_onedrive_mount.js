// OneDrive vu comme un dossier du serveur (lib/onedrive-mount.js) : rclone remplacé par un faux qui « monte »
// (un fichier témoin), renouvelle le jeton, puis s'arrête ; Cortex relance, garde le jeton, nettoie à l'arrêt.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const repo = process.argv[2] || path.join(__dirname, '..');
const { OneDriveMount } = require(path.join(repo, 'lib/onedrive-mount.js'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-odm-'));
const fake = path.join(dir, 'fake-rclone.js');
// le faux rclone : note ses arguments, « monte » (témoin), renouvelle le jeton dans sa config, puis meurt si demandé
fs.writeFileSync(fake, `
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2); const conf = a[a.indexOf('--config') + 1]; const mp = a[2];
fs.appendFileSync(path.join(${JSON.stringify(dir)}, 'calls.log'), JSON.stringify(a) + '\\n');
fs.writeFileSync(path.join(mp, '.monte'), '1');
setTimeout(() => { fs.writeFileSync(conf, fs.readFileSync(conf, 'utf8').replace(/^token = .*$/m, 'token = {"access_token":"neuf"}')); }, 200);
if (fs.existsSync(path.join(${JSON.stringify(dir)}, 'crash'))) setTimeout(() => { fs.rmSync(path.join(${JSON.stringify(dir)}, 'crash')); fs.rmSync(path.join(mp, '.monte')); process.exit(3); }, 1500);
setInterval(() => {}, 1000);
`);
const wait = async (f, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('trop long'); await new Promise((r) => setTimeout(r, 50)); } };

(async () => {
  const mp = path.join(dir, 'OneDrive');
  let locked = true; const saved = []; let ready = 0;
  fs.writeFileSync(path.join(dir, 'crash'), '1');
  const m = new OneDriveMount({
    rclone: [process.execPath, fake], mountPoint: mp, stateDir: path.join(dir, 'state'), fusermount: process.execPath, retryMs: 300,
    isMounted: () => fs.existsSync(path.join(mp, '.monte')),
    getConfig: async () => { if (locked) throw Object.assign(new Error('verrouillé'), { code: 'LOCKED' }); return { token: '{"access_token":"vieux"}', driveId: 'abc123', driveType: 'personal', remotePath: 'Documents/Cortex Vault' }; },
    saveToken: async (t) => { saved.push(t); }, onReady: () => { ready++; }, onChange: (s) => { if (process.env.DBG) console.log('chg', JSON.stringify(s)); },
  });
  m.start();
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!fs.existsSync(path.join(dir, 'calls.log')), 'verrouillé : rien lancé');
  locked = false;
  await wait(() => ready >= 1);
  const args = JSON.parse(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n')[0]);
  assert.deepStrictEqual(args.slice(0, 3), ['mount', 'onedrive:', mp]);
  assert.ok(args.includes('--read-only'), 'lecture seule');
  assert.strictEqual(args[args.indexOf('--exclude') + 1], '/Documents/Cortex Vault/**', 'les notes ne sont pas montées deux fois');
  assert.strictEqual(args[args.indexOf('--vfs-cache-max-size') + 1], '5G');
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(m.conf).mode & 0o777, 0o600, 'config lisible par le service seul');
  assert.ok(m.status().mounted);
  // rclone s'arrête : jeton renouvelé gardé, puis relancé
  await wait(() => saved.length >= 1);
  assert.strictEqual(saved[0], '{"access_token":"neuf"}');
  await wait(() => ready >= 2, 8000);
  assert.ok(m.status().mounted && !m.status().error, 'relancé après un arrêt');
  m.stop();
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!fs.existsSync(m.conf), 'config effacée à l\'arrêt');
  // le montage fait par le service systemd (external) : Cortex écrit la config et le dossier exclu, ne lance rien
  const st2 = path.join(dir, 'state2'); const mp2 = path.join(dir, 'OD2'); let mounted2 = false; let ready2 = 0;
  const calls = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean).length;
  const ext = new OneDriveMount({ external: true, rclone: [process.execPath, fake], mountPoint: mp2, stateDir: st2, isMounted: () => mounted2,
    getConfig: async () => ({ token: '{"access_token":"t2"}', driveId: 'abc123', remotePath: '/Documents/Cortex Vault/' }), onReady: () => { ready2++; } });
  ext.start();
  await wait(() => fs.existsSync(path.join(st2, 'exclude.txt')));
  assert.strictEqual(fs.readFileSync(path.join(st2, 'exclude.txt'), 'utf8'), '/Documents/Cortex Vault/**\n/Coffre-fort/**\n/Personal Vault/**\n');
  assert.match(fs.readFileSync(path.join(st2, 'mount.conf'), 'utf8'), /token = \{"access_token":"t2"\}/);
  mounted2 = true;
  await new Promise((r) => setTimeout(r, 6000));
  assert.strictEqual(ready2, 0, 'monté mais la liste pas encore chargée : Cortex ne lit rien');
  fs.writeFileSync(path.join(st2, 'ready'), '');
  await wait(() => ready2 === 1, 8000);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean).length, calls, 'rien lancé : le service monte');
  ext.stop();
  assert.ok(fs.existsSync(path.join(st2, 'mount.conf')), 'Cortex arrêté : le service garde sa config');
  console.log('onedrive mount: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); }).finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* */ } });
