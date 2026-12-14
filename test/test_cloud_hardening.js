// Corrections de la relecture finale de Cortex sur la VM : le frein du second facteur et des mots de passe redemandés,
// la clé maîtresse jamais enveloppée par un mot de passe refusé, les sessions qui ne valent plus rien tant que Cortex
// est verrouillé (redémarrage), la vue du bureau fermée avec sa session, la clé des comptes partagés relue après le
// déverrouillage, la resynchro OneDrive qui garde les deux versions, l'assistant sans outils de fichier dans Chrome.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const WebSocket = require('ws');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'harden-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { dataDir } = require(repo + '/lib/items');
const { Remote } = require(repo + '/lib/remote');
const { MasterKey } = require(repo + '/lib/master-key');
const share = require(repo + '/lib/share');
const totp = require(repo + '/lib/totp');
const localAuth = require(repo + '/lib/local-auth');
const plain = { protect: async (s) => 'plain:' + Buffer.from(s).toString('base64'), unprotect: async (e) => Buffer.from(e.slice(6), 'base64').toString() };
const PW = 'mot de passe du serveur';
const HOST = 'vm.tailnet.ts.net';
const far = { 'X-Forwarded-For': '100.64.0.9', 'X-Forwarded-Proto': 'https', Host: HOST };

const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (d) => (b += d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
  });
  r.on('error', ko); if (body) r.write(body); r.end();
});
const post = (port, p, headers, obj) => ask(port, p, { method: 'POST', headers: { ...headers, 'X-Cortex': '1' }, body: JSON.stringify(obj) });

(async () => {
  // ---------- le frein (lib/remote.js) ----------
  let T = 1_000_000;
  const r = new Remote({ dir: path.join(base, 'r1'), secrets: plain, now: () => T });
  await r.setPassword(PW);
  const sec = await r.totpStart();
  await r.totpConfirm(totp.code(sec, T));
  // une seule étape 2 en attente par adresse : le ticket d'avant ne vaut plus rien
  const t1 = await r.login(PW, 'A');
  const t2 = await r.login(PW, 'A');
  assert.strictEqual(await r.secondFactor(t1.ticket, { totp: totp.code(sec, T) }, 'A'), null, 'ancien ticket');
  assert.ok(await r.secondFactor(t2.ticket, { totp: totp.code(sec, T) }, 'A'), 'le dernier ticket marche');
  // un code TOTP vérifié réserve l'essai avant le calcul : une rafale ne dépasse pas le frein
  const r2 = new Remote({ dir: path.join(base, 'r2'), secrets: plain, now: () => T });
  await r2.setPassword(PW);
  const sec2 = await r2.totpStart();
  await r2.totpConfirm(totp.code(sec2, T));
  const tk = [];
  for (const ip of ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7']) tk.push((await r2.login(PW, ip)).ticket);
  // le même attaquant (même clé d'adresse) essaie tous ces tickets en même temps
  const burst = await Promise.allSettled(tk.map((t) => r2.secondFactor(t, { totp: '000000' }, 'X')));
  assert.ok(burst.filter((x) => x.status === 'rejected').length >= 2, 'au-delà de 5 ratés, refusé avant le calcul');
  // le blocage plafonne (jamais des siècles pour l'utilisateur légitime)
  const r3 = new Remote({ dir: path.join(base, 'r3'), secrets: plain, now: () => T });
  await r3.setPassword(PW);
  for (let i = 0; i < 200; i++) { try { await r3.login('faux mot de passe !!', 'C'); } catch { /* bloqué */ } T += 25 * 3600_000; }
  assert.ok(r3.fails.get('C').until - T <= 24 * 3600_000, 'au plus 24 h');
  // un mot de passe redemandé (ajout d'une clé d'accès) passe par le même frein
  const r4 = new Remote({ dir: path.join(base, 'r4'), secrets: plain, now: () => T });
  await r4.setPassword(PW);
  for (let i = 0; i < 5; i++) assert.strictEqual(await r4.checkPassword('mauvais mot de passe', 'D'), false);
  await assert.rejects(r4.checkPassword(PW, 'D'), (e) => e.status === 429);

  // ---------- la clé des comptes partagés, relue après le déverrouillage (lib/accounts.js) ----------
  const { Accounts } = require(repo + '/lib/accounts');
  const vroot = path.join(base, 'va');
  fs.mkdirSync(vroot, { recursive: true });
  let locked = true;
  const sk = share.create(vroot, PW);
  const acc = new Accounts({ root: vroot }, { deps: { secrets: { ...plain, locked: () => locked, unprotect: async (e) => { if (locked) throw Object.assign(new Error('verrouillé'), { code: 'LOCKED' }); return plain.unprotect(e); } } } });
  fs.mkdirSync(acc.dir, { recursive: true });
  fs.writeFileSync(path.join(acc.dir, 'share-key'), await plain.protect(sk.toString('hex')));
  assert.strictEqual(await acc._key(), null, 'verrouillé : pas de clé');
  locked = false;
  assert.ok(await acc._key(), 'déverrouillé : la clé revient');

  // ---------- la synchro OneDrive : resynchro sans perte ----------
  const { OneDriveSync } = require(repo + '/lib/onedrive-sync');
  const log = path.join(base, 'rclone.json');
  process.env.FAKE_RCLONE_LOG = log;
  const od = new OneDriveSync({ rclone: [process.execPath, path.join(repo, 'test', 'fakes', 'rclone.js')], notesDir: path.join(base, 'notes'), remotePath: 'Notes', stateDir: path.join(base, 'od'), getConfig: async () => ({ token: '{"refresh_token":"x"}', driveId: 'abc' }), saveToken: async () => {} });
  await od.runOnce();
  const a = JSON.parse(fs.readFileSync(log, 'utf8'))[0].args;
  assert.ok(a.includes('--resync') && a[a.indexOf('--resync-mode') + 1] === 'newer', 'resynchro : le plus récent gagne');
  assert.ok(a.includes('--backup-dir2'), 'ce qui est remplacé sur le serveur est gardé');
  // un réglage changé pendant un passage : le suivant refait une resynchro
  process.env.FAKE_RCLONE_SLOW = '300';
  const running = od.runOnce();
  await new Promise((x) => setTimeout(x, 100));
  od.reset();
  await running;
  delete process.env.FAKE_RCLONE_SLOW;
  await od.runOnce();
  const runs = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.ok(runs[runs.length - 1].args.includes('--resync'), 'reset pendant un passage : resynchro ensuite');
  // un identifiant de drive bizarre n'entre pas dans la config
  const bad = new OneDriveSync({ rclone: [process.execPath, path.join(repo, 'test', 'fakes', 'rclone.js')], notesDir: path.join(base, 'notes2'), remotePath: 'Notes', stateDir: path.join(base, 'od2'), getConfig: async () => ({ token: '{}', driveId: 'abc\n[evil]' }), saveToken: async () => {} });
  assert.strictEqual((await bad.runOnce()).ok, false);

  // ---------- derrière tailscale serve sans X-Forwarded-Proto : l'origine des clés d'accès reste en https ----------
  const pk = require(repo + '/lib/passkeys');
  const opts = await pk.registrationOptions('hugo', [], { headers: { host: HOST } });
  assert.strictEqual(opts.rp.id, HOST);
  assert.strictEqual(pk.originOf({ headers: { host: HOST } }), `https://${HOST}`);

  // ---------- l'assistant dans Chrome : jamais d'outil de fichier ni de JavaScript ----------
  const { buildArgs } = require(repo + '/lib/ai-claude');
  const vv = { root: path.join(base, 'vv'), mounts: [] };
  fs.mkdirSync(vv.root, { recursive: true });
  const ba = buildArgs({ vault: vv, chatId: 'c', browser: true });
  const allowed = ba[ba.indexOf('--allowedTools') + 1].split(',');
  const denied = ba[ba.indexOf('--disallowedTools') + 1].split(',');
  assert.ok(allowed.includes('mcp__claude-in-chrome__navigate') && !allowed.includes('mcp__claude-in-chrome__*'), 'outils listés un par un');
  for (const t of ['javascript_tool', 'file_upload', 'upload_image']) {
    assert.ok(!allowed.includes('mcp__claude-in-chrome__' + t) && denied.includes('mcp__claude-in-chrome__' + t), t);
  }
  // jamais un autre navigateur du compte Claude (le Chrome du PC de l'utilisateur) : choisir ou changer est interdit,
  // et sans navigateur du serveur fixé (CLAUDE_CHROME_PAIRED_DEVICE_ID), pas de navigation du tout
  for (const t of ['select_browser', 'switch_browser', 'list_connected_browsers']) {
    assert.ok(!allowed.includes('mcp__claude-in-chrome__' + t) && denied.includes('mcp__claude-in-chrome__' + t), t);
  }
  const { serverBrowser } = require(repo + '/lib/ai-claude');
  assert.strictEqual(serverBrowser({ CORTEX_SERVER: '1', CORTEX_BROWSER: 'chrome' }), false, 'sans navigateur fixé');
  assert.strictEqual(serverBrowser({ CORTEX_SERVER: '1', CORTEX_BROWSER: 'chrome', CLAUDE_CHROME_PAIRED_DEVICE_ID: '5116503f-714b-4c5a-b6a2-9a20aa12a9f5' }), true);
  assert.strictEqual(serverBrowser({ CORTEX_BROWSER: 'chrome', CLAUDE_CHROME_PAIRED_DEVICE_ID: 'x' }), false, 'jamais hors mode serveur');
  const setup = fs.readFileSync(path.join(repo, 'scripts', 'vm', 'setup.sh'), 'utf8');
  assert.match(setup, /URLBlocklist/);
  for (const u of ['file://*', 'localhost', '127.0.0.1', 'ts.net']) assert.ok(setup.includes(`"${u}"`), u);
  assert.match(setup, /"AllowFileSelectionDialogs": false/);

  // ---------- l'heure de Paris sur le serveur (sinon l'agenda est lu avec une heure de décalage) ----------
  assert.match(fs.readFileSync(path.join(repo, 'scripts/vm/cortex.service'), 'utf8'), /^Environment=TZ=Europe\/Paris$/m);
  assert.match(fs.readFileSync(path.join(repo, 'scripts/vm/setup.sh'), 'utf8'), /timedatectl set-timezone Europe\/Paris/);

  // ---------- le serveur ne crée jamais le fichier des comptes partagés ----------
  // (sinon, réglé avant que la synchro OneDrive n'apporte celui des PC, il en crée un vide qui remplace le leur)
  {
    const v0 = path.join(base, 'vault0');
    fs.mkdirSync(v0, { recursive: true });
    const s0 = await require(repo + '/server').startServer({ vaultDir: v0, port: 0, log: () => {}, server: true, remote: true });
    const r0 = await post(s0.port, '/api/remote/password', { Host: `localhost:${s0.port}`, [localAuth.HEADER]: s0.token }, { password: PW });
    assert.strictEqual(r0.status, 200, r0.body);
    assert.ok(!share.read(v0), 'aucun fichier de comptes partagés créé par le serveur');
    s0.close(); s0.server.closeAllConnections?.();
  }

  // ---------- le serveur ----------
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  // déjà partagé depuis les PC : un mauvais mot de passe n'enveloppe pas la clé maîtresse
  share.create(vaultDir, PW);
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  let srv = await start();
  const loc = (s) => ({ Host: `localhost:${s.port}`, [localAuth.HEADER]: s.token });
  const wrong = await post(srv.port, '/api/remote/password', loc(srv), { password: 'pas le bon mot de passe' });
  assert.strictEqual(wrong.status, 400, wrong.body);
  assert.ok(!fs.existsSync(path.join(dataDir(vaultDir), 'master-key.json')), 'aucune clé enveloppée par un mot de passe refusé');
  assert.strictEqual((await post(srv.port, '/api/remote/password', loc(srv), { password: PW })).status, 200);
  await post(srv.port, '/api/remote/user', loc(srv), { user: 'hugo' });
  const s2 = JSON.parse((await post(srv.port, '/api/remote/totp', loc(srv), {})).body).secret;
  assert.strictEqual((await post(srv.port, '/api/remote/totp', loc(srv), { code: totp.code(s2) })).status, 200);
  const signIn = async (s) => {
    const t = JSON.parse((await post(s.port, '/api/auth/login', far, { user: 'hugo', password: PW })).body);
    const done = await post(s.port, '/api/auth/second', far, { ticket: t.ticket, totp: totp.code(s2) });
    assert.strictEqual(done.status, 200, done.body);
    return String(done.headers['set-cookie']).split(';')[0];
  };
  let cookie = await signIn(srv);
  // la vue du bureau se ferme avec sa session
  const vnc = require('net').createServer((s) => s.on('data', () => {}));
  await new Promise((x) => vnc.listen(0, '127.0.0.1', x));
  process.env.CORTEX_VNC_PORT = String(vnc.address().port);
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/api/desktop/ws`, { headers: { ...far, Origin: `https://${HOST}`, Cookie: cookie } });
  await new Promise((x, k) => { ws.on('open', x); ws.on('error', k); });
  const closed = new Promise((x) => ws.on('close', x));
  await new Promise((x) => setTimeout(x, 300));
  assert.strictEqual(ws.readyState, WebSocket.OPEN, 'ouverte tant que la session vit');
  await post(srv.port, '/api/remote/logout', { ...far, Cookie: cookie }, {});
  await Promise.race([closed, new Promise((_, k) => setTimeout(() => k(new Error('la vue reste ouverte après la déconnexion')), 2000))]);
  cookie = await signIn(srv);
  // une erreur qui n'est pas un frein n'est pas un 429
  srv.close(); srv.server.closeAllConnections?.();

  // redémarrage : verrouillé, la session du téléphone ne suffit plus, la page de connexion le dit
  srv = await start();
  assert.strictEqual((await ask(srv.port, '/api/notes', { headers: { ...far, Cookie: cookie } })).status, 401, 'verrouillé : reconnexion');
  // la page de connexion et son script s'ouvrent sans session (sinon le formulaire ne fait rien sur le téléphone)
  assert.strictEqual((await ask(srv.port, '/login.html', { headers: far })).status, 200);
  const lj = await ask(srv.port, '/login.js', { headers: far });
  assert.strictEqual(lj.status, 200, 'le script de la page de connexion');
  assert.match(lj.body, /api\/auth\/login/);
  const page = await ask(srv.port, '/', { headers: { ...far, Cookie: cookie } });
  assert.strictEqual(page.status, 302);
  assert.strictEqual(page.headers.location, '/login.html?verrou=1');
  assert.match(fs.readFileSync(path.join(repo, 'public', 'login.js'), 'utf8'), /Cortex a redémarré/);
  cookie = await signIn(srv);
  assert.strictEqual((await ask(srv.port, '/api/notes', { headers: { ...far, Cookie: cookie } })).status, 200, 'reconnecté');
  // changer la phrase des comptes partagés depuis le serveur : la clé maîtresse suit
  const NEW = 'un tout nouveau mot de passe';
  const ch = await post(srv.port, '/api/accounts/share', loc(srv), { action: 'reset', passphrase: NEW });
  assert.strictEqual(ch.status, 200, ch.body);
  const mk = new MasterKey({ dir: dataDir(vaultDir) });
  await mk.unlock(NEW);
  assert.ok(mk.unlocked, 'la clé maîtresse suit le nouveau mot de passe');
  srv.close(); srv.server.closeAllConnections?.();
  vnc.close();
  console.log('cloud hardening: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
