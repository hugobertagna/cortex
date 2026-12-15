// L'invitation d'une nouvelle personne sur le serveur (lib/invite.js, public/bienvenue.js) : un lien à usage unique
// règle identifiant, mot de passe et code à 6 chiffres depuis son téléphone, sans session ; ensuite il ne sert plus.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const env = require('./env');
const [repo, scratch] = env.args;

(async () => {
  const base = fs.mkdtempSync(path.join(scratch, 'invite-'));
  process.env.CORTEX_DATA_DIR = path.join(base, 'data');
  process.env.CORTEX_BACKUP = '0';
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir);
  const { Invite } = require(repo + '/lib/invite');
  const { dataDir } = require(repo + '/lib/items');
  const totp = require(repo + '/lib/totp');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'vm.tailnet.ts.net', 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const ask = (p, body = null, h = far) => new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: srv.port, path: p, method: body ? 'POST' : 'GET', headers: h }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: t, json: () => JSON.parse(t) })); });
    q.on('error', reject); q.end(body ? JSON.stringify(body) : undefined);
  });
  try {
    // sans invitation : la page n'est pas servie
    assert.strictEqual((await ask('/bienvenue.html')).status, 403);
    const inv = new Invite({ dir: dataDir(vaultDir) });
    const token = inv.create();
    assert.ok(!fs.readFileSync(inv.file, 'utf8').includes(token), 'le jeton n\'est gardé nulle part');
    assert.strictEqual((await ask('/bienvenue.html')).status, 200, 'la page de bienvenue, sans session');
    assert.strictEqual((await ask('/bienvenue.js')).status, 200);
    assert.strictEqual((await ask('/api/notes')).status, 403, 'rien d\'autre sans mot de passe');
    assert.strictEqual((await ask('/api/invite/check', { token: 'faux-jeton-de-plus-de-vingt-signes' })).status, 403);
    assert.strictEqual((await ask('/api/invite/check', { token }, { ...far, 'X-Cortex': '' })).status, 403, 'en-tête X-Cortex exigé');
    assert.strictEqual((await ask('/api/invite/check', { token })).status, 200);
    assert.strictEqual((await ask('/api/invite/setup', { token, user: 'lea', password: 'court' })).status, 400);
    const st = await ask('/api/invite/setup', { token, user: 'Léa', password: 'mot de passe de léa' });
    assert.strictEqual(st.status, 200, st.body);
    const { secret, uri } = st.json();
    assert.match(uri, /^otpauth:\/\/totp\//);
    assert.strictEqual((await ask('/api/invite/totp', { token, code: '000000' })).status, 400);
    const done = await ask('/api/invite/totp', { token, code: totp.code(secret) });
    assert.strictEqual(done.status, 200, done.body);
    assert.strictEqual(done.json().recovery.length, 10);
    // le lien ne sert plus
    const after = await ask('/api/invite/check', { token });
    assert.ok([401, 403].includes(after.status), 'plus de réglage sans session ' + after.status);
    assert.notStrictEqual((await ask('/bienvenue.html')).status, 200);
    // la connexion normale : identifiant, mot de passe, puis le code
    const l1 = await ask('/api/auth/login', { user: 'Léa', password: 'mot de passe de léa' });
    assert.strictEqual(l1.status, 200, l1.body);
    const l2 = await ask('/api/auth/second', { ticket: l1.json().ticket, totp: totp.code(secret, Date.now() + 30000) });
    assert.strictEqual(l2.status, 200, l2.body);
    assert.match(String(l2.headers['set-cookie']), /cortex_session=/);
    console.log('invite: OK');
  } finally { srv.close(); srv.server.closeAllConnections?.(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
