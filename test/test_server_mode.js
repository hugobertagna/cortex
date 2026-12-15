// Le mode serveur (CORTEX_SERVER=1, Cortex sur la VM Linux) : ce qui n'a de sens que sur un PC Windows (terminal,
// disques et dossiers de ce PC, éditeur ONLYOFFICE, mise à jour de Claude Code) répond 404 à tout le monde, même avec
// le secret local ; le reste de Cortex marche comme d'habitude.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'server-mode-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { SERVER_OFF, serverOff } = require(repo + '/server');

const vaultDir = path.join(base, 'vault');
fs.mkdirSync(vaultDir, { recursive: true });
fs.writeFileSync(path.join(vaultDir, 'Idées.md'), '# Idées\n');

(async () => {
  // la liste elle-même
  assert.ok(serverOff('/api/term/start', 'POST'), 'terminal');
  assert.ok(serverOff('/api/places', 'GET') && serverOff('/api/places/scan', 'POST'), 'disques');
  assert.ok(serverOff('/api/mounts', 'POST') && serverOff('/api/mounts', 'DELETE'), 'brancher un dossier');
  assert.ok(!serverOff('/api/mounts', 'GET'), 'la liste des dossiers branchés reste lisible');
  assert.ok(serverOff('/api/onlyoffice/install', 'POST'), 'ONLYOFFICE');
  assert.ok(serverOff('/api/ai/update', 'POST'), 'mise à jour de Claude Code');
  assert.ok(!serverOff('/api/notes', 'GET'), 'les notes restent');
  assert.ok(Array.isArray(SERVER_OFF) && SERVER_OFF.length >= 6);

  const one = async (server) => {
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server });
    const origin = `http://127.0.0.1:${srv.port}`;
    const post = (p) => fetch(origin + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{}' });
    try {
      return {
        term: (await post('/api/term/start')).status,
        places: (await fetch(origin + '/api/places')).status,
        notes: (await fetch(origin + '/api/notes')).status,
        body: server ? await (await post('/api/term/start')).json() : null,
      };
    } finally { srv.close(); srv.server.closeAllConnections?.(); }
  };
  const on = await one(true);
  assert.strictEqual(on.term, 404, 'terminal coupé en mode serveur');
  assert.strictEqual(on.places, 404, 'disques coupés en mode serveur');
  assert.strictEqual(on.notes, 200, 'les notes marchent en mode serveur');
  assert.strictEqual(on.body.error, 'Indisponible sur le serveur');
  // la clé des secrets : créée avec le mot de passe Cortex, verrouillée au redémarrage, rouverte par la connexion
  const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (d) => (b += d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on('error', ko); if (body) r.write(body); r.end();
  });
  const PW = 'mot de passe du serveur';
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  let srv = await start();
  let origin = `http://127.0.0.1:${srv.port}`;
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, true, 'verrouillé avant tout mot de passe');
  assert.strictEqual((await fetch(origin + '/api/remote/password', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) })).status, 200);
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, false, 'déverrouillé par le mot de passe');
  srv.close(); srv.server.closeAllConnections?.();
  srv = await start();
  origin = `http://127.0.0.1:${srv.port}`;
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, true, 'verrouillé après un redémarrage');
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: 'vm.tailnet.ts.net', 'X-Cortex': '1' };
  const login = (body) => ask(srv.port, '/api/auth/login', { method: 'POST', headers: far, body: JSON.stringify(body) });
  // sans second facteur réglé, le serveur refuse toute connexion
  assert.strictEqual((await login({ user: 'hugo', password: PW })).status, 403);
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, true, 'un refus ne déverrouille rien');
  // réglage par le tunnel SSH (secret local) : identifiant, puis code à 6 chiffres
  const local = (p, body) => fetch(origin + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // verrouillé (redémarrage) : rien ne se règle avant de déverrouiller par le mot de passe
  assert.strictEqual((await local('/api/remote/totp', {})).status, 400);
  assert.strictEqual((await local('/api/remote/unlock', { password: 'faux mot de passe' })).status, 401);
  assert.strictEqual((await local('/api/remote/unlock', { password: PW })).status, 200);
  assert.strictEqual((await local('/api/remote/user', { user: 'hugo' })).status, 200);
  const { secret, uri } = await (await local('/api/remote/totp', {})).json();
  assert.ok(secret && uri.startsWith('otpauth://'));
  const totp = require(repo + '/lib/totp');
  assert.strictEqual((await local('/api/remote/totp', { code: '000000' })).status, 400);
  const conf = await (await local('/api/remote/totp', { code: totp.code(secret) })).json();
  assert.strictEqual(conf.recovery.length, 10);
  // un autre appareil ne peut pas régler le second facteur
  assert.strictEqual((await ask(srv.port, '/api/remote/totp', { method: 'POST', headers: far, body: '{}' })).status, 401);
  srv.close(); srv.server.closeAllConnections?.();
  srv = await start();
  origin = `http://127.0.0.1:${srv.port}`;
  assert.strictEqual((await login({ user: 'hugo', password: 'faux mot de passe' })).status, 401);
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, true, 'un mauvais mot de passe ne déverrouille rien');
  const step = await login({ user: 'hugo', password: PW });
  assert.strictEqual(step.status, 200);
  const b = JSON.parse(step.body);
  assert.strictEqual(b.step, 'second');
  assert.ok(!step.headers?.['set-cookie'], 'pas de session avant le second facteur');
  const second = (body) => ask(srv.port, '/api/auth/second', { method: 'POST', headers: far, body: JSON.stringify(body) });
  const done = await second({ ticket: b.ticket, totp: totp.code(secret) });
  assert.strictEqual(done.status, 200);
  assert.ok(String(done.headers['set-cookie']).includes('cortex_session='));
  assert.strictEqual((await (await fetch(origin + '/api/remote')).json()).locked, false, 'la connexion déverrouille');
  assert.strictEqual((await second({ ticket: b.ticket, totp: totp.code(secret) })).status, 401, 'un ticket ne sert qu\'une fois');

  // une clé d'accès, ajoutée depuis le téléphone connecté (mot de passe redemandé), puis utilisée pour se connecter
  const { authenticator } = require('./fakes/authenticator');
  const phone = authenticator({ rpId: 'vm.tailnet.ts.net', origin: 'https://vm.tailnet.ts.net' });
  const cookie = String(done.headers['set-cookie']).split(';')[0];
  const https = { ...far, 'X-Forwarded-Proto': 'https', Cookie: cookie };
  const post = (p, body, h = https) => ask(srv.port, p, { method: 'POST', headers: h, body: JSON.stringify(body) });
  assert.strictEqual((await post('/api/remote/passkey/options', { password: 'faux mot de passe' })).status, 401, 'mot de passe redemandé');
  assert.strictEqual((await post('/api/remote/passkey/options', { password: PW }, { ...https, 'X-Cortex-Chat': 'c1' })).status, 403, "jamais par l'assistant");
  const { Cookie: _c, ...noSession } = https;
  assert.strictEqual((await post('/api/remote/passkey/options', { password: PW }, noSession)).status, 401, 'session exigée');
  const ro = JSON.parse((await post('/api/remote/passkey/options', { password: PW })).body);
  assert.strictEqual(ro.rp.id, 'vm.tailnet.ts.net');
  assert.strictEqual((await post('/api/remote/passkey', { response: phone.register(ro), name: 'iPhone' })).status, 200);
  assert.strictEqual((await post('/api/remote/passkey', { response: phone.register(ro), name: 'iPhone' })).status, 400, 'un défi ne sert qu\'une fois');
  const step2 = JSON.parse((await ask(srv.port, '/api/auth/login', { method: 'POST', headers: { ...far, 'X-Forwarded-Proto': 'https' }, body: JSON.stringify({ user: 'hugo', password: PW }) })).body);
  assert.deepStrictEqual(step2.options.allowCredentials, [{ id: phone.id, type: 'public-key' }]);
  const byKey = await post('/api/auth/second', { ticket: step2.ticket, passkey: phone.sign(step2.options.challenge) }, { ...far, 'X-Forwarded-Proto': 'https' });
  assert.strictEqual(byKey.status, 200, byKey.body);
  assert.ok(String(byKey.headers['set-cookie']).includes('cortex_session='));

  // la synchro OneDrive : réglée depuis le serveur lui-même, jeton chiffré, jamais depuis un autre appareil
  const tok = '{"access_token":"a","token_type":"Bearer","refresh_token":"secret-refresh-xyz","expiry":"2026-12-14T19:00:00Z"}';
  assert.strictEqual((await post('/api/onedrive-sync', { token: tok, driveId: 'd1', remotePath: 'Cortex' })).status, 403, 'pas depuis le téléphone');
  assert.strictEqual((await local('/api/onedrive-sync', { token: 'pas du json', driveId: 'd1', remotePath: 'Cortex' })).status, 400);
  const od = await local('/api/onedrive-sync', { token: tok, driveId: 'd1', driveType: 'personal', remotePath: 'Documents/Cortex' });
  assert.strictEqual(od.status, 200);
  const ods = await (await fetch(origin + '/api/onedrive-sync')).json();
  assert.strictEqual(ods.configured, true);
  assert.strictEqual(ods.remotePath, 'Documents/Cortex');
  const dataFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? dataFiles(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const file of dataFiles(path.join(base, 'data'))) assert.ok(!fs.readFileSync(file, 'latin1').includes('secret-refresh-xyz'), 'jeton en clair dans ' + file);
  // l'adresse du serveur, notée dans le dossier de notes à la première visite connectée (l'appli des PC l'ouvre)
  await ask(srv.port, '/api/remote', { headers: { ...far, Cookie: cookie } });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8')).serverUrl, 'https://vm.tailnet.ts.net');
  srv.close(); srv.server.closeAllConnections?.();

  const off = await one(false);
  assert.notStrictEqual(off.places, 404, 'sur un PC, les disques répondent');
  console.log('server mode: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
