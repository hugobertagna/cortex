// Les notifications du téléphone (lib/push.js) : un réveil vide, signé VAPID (ES256, vérifié ici avec la clé publique
// donnée au navigateur), ce que le téléphone affiche demandé ensuite avec la session, un téléphone désabonné oublié,
// et jamais une adresse qui n'est pas celle d'un service de push.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const env = require('./env');
const [repo, scratch] = env.args;
const { Push, okEndpoint } = require(repo + '/lib/push');

(async () => {
  assert.ok(okEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(okEndpoint('https://web.push.apple.com/QGx'));
  assert.ok(!okEndpoint('https://192.168.1.1/x'), 'jamais une adresse quelconque');
  assert.ok(!okEndpoint('http://fcm.googleapis.com/x'), 'https seulement');
  assert.ok(!okEndpoint('https://fcm.googleapis.com.evil.test/x'));

  const seen = [];
  const svc = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { seen.push({ url: req.url, headers: req.headers, body }); res.writeHead(req.url.includes('parti') ? 410 : 201); res.end(); });
  });
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${svc.address().port}`;
  process.env.CORTEX_PUSH_ANY = '1';
  const dir = fs.mkdtempSync(path.join(scratch, 'push-'));
  const p = new Push({ dir, contact: () => 'https://vm.tailnet.ts.net' });
  assert.deepStrictEqual(await p.notify({ title: 'x' }), { sent: 0 }, 'personne d\'abonné');
  assert.throws(() => p.subscribe({ endpoint: 'ftp://x' }), /navigateur/);
  p.subscribe({ endpoint: base + '/tel1', keys: {} }, 'iPhone');
  p.subscribe({ endpoint: base + '/parti', keys: {} }, 'vieux');
  const key = p.publicKey;
  assert.strictEqual(Buffer.from(key, 'base64url').length, 65);
  assert.strictEqual(fs.statSync(path.join(dir, 'push.json')).mode & 0o077, process.platform === 'win32' ? fs.statSync(path.join(dir, 'push.json')).mode & 0o077 : 0);

  const r = await p.notify({ title: 'Ajouté par Cortex', body: '« Coiffeur » ajouté', tag: null });
  assert.strictEqual(r.sent, 1);
  const hit = seen.find((s) => s.url === '/tel1');
  assert.strictEqual(hit.body, '', 'rien de ce que dit Cortex ne passe par le service de push');
  assert.strictEqual(hit.headers.ttl, '86400');
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(hit.headers.authorization);
  assert.ok(m);
  assert.strictEqual(m[2], key);
  const [h, b, sig] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(b, 'base64url'));
  assert.strictEqual(claims.aud, base);
  assert.strictEqual(claims.sub, 'https://vm.tailnet.ts.net');
  const raw = Buffer.from(key, 'base64url');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'signature VAPID valide');
  assert.ok(!p.has(base + '/parti'), 'désabonné (410) : oublié');

  // ce que le téléphone affiche, une fois ; un message « tag » remplace le précédent du même genre
  await p.notify({ title: 'verrouillé 1', tag: 'locked' });
  await p.notify({ title: 'verrouillé 2', tag: 'locked' });
  const items = p.pending(base + '/tel1');
  assert.deepStrictEqual(items.map((i) => i.title), ['Ajouté par Cortex', 'verrouillé 2']);
  assert.deepStrictEqual(p.pending(base + '/tel1'), [], 'vidée');
  assert.deepStrictEqual(p.pending('https://inconnu'), []);
  // relu après un redémarrage : mêmes clés, mêmes abonnés
  const p2 = new Push({ dir });
  assert.strictEqual(p2.publicKey, key);
  assert.ok(p2.has(base + '/tel1'));

  // par le serveur : session exigée pour ce que montre le téléphone, jamais l'assistant
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'push-vault-'));
  process.env.CORTEX_DATA_DIR = path.join(scratch, 'push-data-' + Date.now());
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: 'vm.tailnet.ts.net', 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const ask = (p, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, headers: far }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, body: t })); });
    q.on('error', reject); q.end(body);
  });
  const pw = await fetch(srv.url + '/api/remote/password', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'mot de passe du serveur' }) });
  assert.strictEqual(pw.status, 200);
  const sw = await ask('/sw.js');
  assert.strictEqual(sw.status, 200, 'le service worker se charge sans session ' + sw.status + sw.body.slice(0, 120));
  assert.match(sw.body, /pushManager/);
  assert.strictEqual((await ask('/api/push/pending', 'POST', '{}')).status, 401, 'sans session : rien');
  srv.close(); srv.server.closeAllConnections?.();
  svc.close();
  console.log('push: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
