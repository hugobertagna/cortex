// Le service cortex-banque et le réseau (scripts/vm/banque/api.js) : hôte fixe, TLS vérifié, redirection refusée, réponses
// bornées, aucun paiement. Contre un faux Enable Banking en https (test/fakes/enable-banking.js), jamais le vrai.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;
const dir = path.join(repo, 'scripts', 'vm', 'banque');
const { createApi, LIVE, PERMIS, unsafe } = require(path.join(dir, 'api'));
const { startEnableBanking, APPLICATION } = require('./fakes/enable-banking');

const refuses = async (p, code, text) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, 'aurait dû être refusé : ' + code);
  assert.strictEqual(err.code, code, err.stack);
  if (text) assert.match(err.message, text);
  assert(!/IBAN|FR76|ECONN|ERR_/.test(err.message), 'jamais le texte de la réponse : ' + err.message);
};

(async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const eb = await startEnableBanking();
  const api = createApi({ key, application: APPLICATION, net: eb.net });

  // une demande normale : jeton RS256 court, aucun en-tête sur l'utilisateur
  assert.strictEqual((await api('GET', '/application')).active, true);
  const sent = eb.calls[0].headers;
  const [h, b] = sent.authorization.replace('Bearer ', '').split('.').map((x) => { try { return JSON.parse(Buffer.from(x, 'base64url')); } catch { return null; } });
  assert.deepStrictEqual(h, { typ: 'JWT', alg: 'RS256', kid: APPLICATION });
  assert.strictEqual(b.exp - b.iat, 300);
  assert.deepStrictEqual(Object.keys(sent).sort(), ['accept', 'authorization', 'connection', 'host'], 'ni adresse, ni navigateur, ni nom de programme');

  // ---------- aucun paiement ----------
  assert.deepStrictEqual(PERMIS.map((r) => r.source.replace(/\[0-9a-fA-F\].*?\{12\}/g, 'ID').replace(/\\/g, '')), [
    '^GET /application$', '^GET /aspsps$', '^POST /auth$', '^POST /sessions$', '^DELETE /sessions/ID$', '^GET /accounts/ID/transactions$',
  ], "la liste fermée de ce que le service peut appeler : l'allonger est une décision de sécurité");
  const n = eb.calls.length;
  const id = crypto.randomUUID();
  for (const [m, p] of [['POST', '/payments'], ['GET', '/payments/' + id], ['DELETE', '/payments/' + id], ['POST', `/payments/${id}/submit`], ['GET', `/accounts/${id}/balances`], ['GET', `/accounts/${id}/details`],
    ['POST', '/application'], ['GET', '//evil.example/application'], ['GET', '/application/../payments'], ['GET', `/accounts/${id}/transactions/../../../payments`], ['GET', '/application\n/payments']]) await refuses(api(m, p), 'forbidden');
  assert.strictEqual(eb.calls.length, n, "rien n'est parti");
  for (const f of fs.readdirSync(dir)) assert(!/payments|creditTransfer|\/transfers/i.test(fs.readFileSync(path.join(dir, f), 'utf8')), 'aucun chemin de paiement dans ' + f);

  // ---------- l'hôte et TLS ----------
  assert.deepStrictEqual({ ...LIVE, ca: LIVE.ca.length > 100 }, { host: 'api.enablebanking.com', port: 443, servername: 'api.enablebanking.com', ca: true });
  assert(Object.isFrozen(LIVE));
  const { ca, ...noCa } = eb.net;
  assert(ca);
  await refuses(createApi({ key, application: APPLICATION, net: { ...noCa, ca: LIVE.ca } })('GET', '/application'), 'tls', /certificat/i);
  await refuses(createApi({ key, application: APPLICATION, net: { ...eb.net, servername: 'api.enablebanking.com' } })('GET', '/application'), 'tls');
  // le réglage qui coupe la vérification ne coupe rien ici
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  process.env.NODE_NO_WARNINGS = '1';
  await refuses(createApi({ key, application: APPLICATION, net: { ...noCa, ca: LIVE.ca } })('GET', '/application'), 'tls');
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  // un proxy réglé dans l'environnement est ignoré
  Object.assign(process.env, { HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', NODE_USE_ENV_PROXY: '1' });
  assert.strictEqual((await api('GET', '/application')).active, true);
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'NODE_USE_ENV_PROXY']) delete process.env[k];
  // TLS 1.1 : refusé
  const old = await startEnableBanking({ tls: { minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' } });
  await refuses(createApi({ key, application: APPLICATION, net: old.net })('GET', '/application'), 'tls');
  assert.strictEqual(old.calls.length, 0);
  await old.close();
  // ce qui affaiblirait Node : le service ne démarre pas (service.js)
  for (const k of ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'NODE_OPTIONS', 'NODE_DEBUG', 'OPENSSL_CONF', 'SSL_CERT_FILE', 'NODE_USE_SYSTEM_CA', 'NODE_PATH']) assert.deepStrictEqual(unsafe({ PATH: '/usr/bin', [k]: '0' }, []), [k]);
  assert.deepStrictEqual(unsafe({ PATH: '/usr/bin', TZ: 'Europe/Paris' }, []), []);
  assert.deepStrictEqual(unsafe({}, ['--tls-keylog=/tmp/x']), ['--tls-keylog']);

  // ---------- les réponses ----------
  const raw = async (fn, code, text, opts = {}) => { eb.st.raw = fn; await refuses(createApi({ key, application: APPLICATION, net: eb.net, ...opts })('GET', '/application'), code, text); eb.st.raw = null; };
  for (const c of [301, 302, 303, 307, 308]) {
    const before = eb.calls.length;
    await raw((req, res) => { res.writeHead(c, { Location: `https://127.0.0.1:${eb.net.port}/ailleurs` }); res.end('{}'); }, 'redirect');
    assert.strictEqual(eb.calls.length, before + 1, 'jamais suivie');
  }
  await raw((req, res) => { res.writeHead(200); res.write('['); const t = setInterval(() => res.write('1,'.repeat(50000)), 1); res.on('close', () => clearInterval(t)); }, 'format');
  await raw((req, res) => { res.writeHead(200, { 'Content-Length': 9e9 }); res.write('{'); }, 'format');
  await raw((req, res) => { res.writeHead(200); res.end('<html>'); }, 'format');
  await raw((req, res) => { res.writeHead(200); res.end('null'); }, 'format');
  await raw(() => {}, 'timeout', null, { timeout: 150 });
  await raw((req, res) => { res.writeHead(200); const t = setInterval(() => res.write(' '), 20); res.on('close', () => clearInterval(t)); }, 'timeout', null, { timeout: 200 }); // goutte à goutte
  await raw((req) => req.socket.destroy(), 'network');
  // une erreur : son code seulement, jamais son texte
  const fails = async (status, error, code) => { eb.st.fail = () => [status, error]; await refuses(api('GET', '/application'), code); eb.st.fail = null; };
  await fails(429, 'ASPSP_RATE_LIMIT_EXCEEDED', 'limit');
  await fails(401, 'EXPIRED_SESSION', 'ended');
  await fails(401, 'REVOKED_SESSION', 'ended');
  await fails(400, 'ASPSP_ERROR', 'bank');
  await fails(500, 'IBAN FR7600000000000000000000000', 'service');
  await fails(401, 'UNAUTHORIZED_ACCESS', 'refused');
  await eb.close();
  await refuses(api('GET', '/application'), 'network');
  console.log('bank_api (hôte, TLS, réponses, aucun paiement) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
