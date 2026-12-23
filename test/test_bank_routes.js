// La banque côté Cortex : les routes /api/bank* (lib/routes/bank.js) et le retour de la banque (lib/bank-door.js, porte
// d'entrée de server.js), avec le faux service de test/fakes/banque.js. Rien ne va à une vraie banque.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const { startFakeBank, pipe } = require('./fakes/banque');
const { BankDoor } = require(repo + '/lib/bank-door');
const { Bank } = require(repo + '/lib/bank');
const { Remote } = require(repo + '/lib/remote');

const base = fs.mkdtempSync(path.join(scratch, 'bank-routes-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const PW = 'mot de passe inventé';
const PW2 = 'un autre mot de passe';
const CODE = 'code-secret-de-la-banque-0123456789';
const HOST = 'vm.exemple.ts.net';
const q = (o) => new URLSearchParams(o);

// tout ce que Cortex écrit : ni le code, ni le state ne doivent y passer
const said = [];
for (const k of ['log', 'error', 'warn']) { const real = console[k]; console[k] = (...a) => { said.push(a.map((x) => (x?.stack || String(x))).join(' ')); real(...a); }; }

async function door() {
  const fake = await startFakeBank({ dir: base, state: 'unlinked', password: PW });
  let now = Date.now();
  const remoteAuth = new Remote({ dir: path.join(base, 'door'), now: () => now });
  await remoteAuth.setPassword(PW);
  const file = path.join(base, 'door', 'bank.json');
  const events = [];
  const make = () => new BankDoor({ bank: new Bank({ socket: fake.socket }), remoteAuth, file, changed: () => events.push(1), now: () => now });
  const d = make();
  const session = async () => { const t = await remoteAuth.login(PW, 'ip' + Math.random()); return { token: t, sid: remoteAuth.session(t) }; };

  // relier : la page n'a que l'adresse de la banque, jamais le state
  const a = await session();
  const got = await d.link(a.sid, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', PW, 'ip');
  assert.deepStrictEqual(Object.keys(got).sort(), ['expiresAt', 'url']);
  const state = 'e'.repeat(43);
  // un state faux ne passe pas, et n'use pas la demande en cours ; le service n'est pas dérangé
  const before = fake.asked.length;
  assert.strictEqual(await d.back(q({ code: CODE, state: 'x' })), 'expire');
  assert.strictEqual(await d.back(q({ code: CODE })), 'expire');
  assert.strictEqual(fake.asked.length, before);
  // deux réponses en même temps : une seule passe
  const two = await Promise.all([d.back(q({ code: CODE, state })), d.back(q({ code: CODE, state }))]);
  assert.deepStrictEqual(two.sort(), ['expire', 'ok']);
  assert.strictEqual(fake.asked.filter((o) => o === 'finish').length, 1);
  assert.ok(events.length, 'la page est prévenue');
  // refusé chez la banque
  await d.link(a.sid);
  fake.set({ answers: { finish: (args, fail) => { assert.deepStrictEqual(args, { state, error: 'access_denied' }); fail('cancelled', 'x'); } } });
  assert.strictEqual(await d.back(q({ error: 'access_denied', state })), 'annule');
  // un autre problème, un compte qui ne va pas
  await d.link(a.sid);
  fake.set({ answers: { finish: (_, fail) => fail('account', 'x') } });
  assert.strictEqual(await d.back(q({ code: CODE, state })), 'compte');
  await d.link(a.sid);
  fake.set({ answers: { finish: (_, fail) => fail('network', 'x') } });
  assert.strictEqual(await d.back(q({ code: CODE, state })), 'echec');
  fake.set({ answers: {} });
  // la session qui l'a demandé est finie : refusé
  await d.link(a.sid);
  remoteAuth.logout(a.token);
  assert.strictEqual(await d.back(q({ code: CODE, state })), 'expire');
  // trop tard
  const b = await session();
  await d.link(b.sid);
  now += 16 * 60e3;
  assert.strictEqual(await d.back(q({ code: CODE, state })), 'expire');
  // Cortex relancé entre-temps : la demande n'existe plus
  await d.link(b.sid);
  assert.strictEqual(await make().back(q({ code: CODE, state })), 'expire');

  // le mot de passe Cortex a changé : dit tant que la banque n'a pas suivi, même après un redémarrage de Cortex
  await d.unlock(PW, undefined, 'ip');
  assert.strictEqual((await d.status()).passwordChanged, false);
  await remoteAuth.setPassword(PW2);
  assert.strictEqual((await make().status()).passwordChanged, true);
  await assert.rejects(d.unlock(PW, undefined, 'ip'), { code: 'password', status: 400 }, 'ce n\'est plus le mot de passe Cortex');
  await assert.rejects(d.unlock(PW2, undefined, 'ip'), { code: 'old' });
  await assert.rejects(d.unlock(PW2, 'pas le bon', 'ip'), { code: 'old' });
  await d.unlock(PW2, PW, 'ip');
  assert.strictEqual((await d.status()).passwordChanged, false);
  await d.unlock(PW2, undefined, 'ip');
  // mot de passe oublié : tout effacé, puis préparée de nouveau avec celui d'aujourd'hui ; l'ancien n'est plus attendu
  const PW3 = 'encore un autre mot de passe';
  await remoteAuth.setPassword(PW3);
  assert.strictEqual((await d.status()).passwordChanged, true);
  fake.set({ state: 'new' });
  assert.strictEqual((await d.status()).passwordChanged, false, 'rien de préparé : rien à mettre à jour');
  fake.set({ state: 'new', answers: { prepare: () => ({ certificate: 'x' }) } });
  await d.prepare(PW3, 'ip');
  fake.set({ state: 'unlinked', answers: {}, passwordNow: PW3 });
  assert.strictEqual((await d.status()).passwordChanged, false);
  // changer d'application : le mot de passe Cortex, vérifié ici d'abord
  {
    const APP = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    let got = null;
    fake.set({ answers: { link: (a) => { got = a; } } });
    await assert.rejects(d.link(null, APP, 'pas le bon', 'ip'), { code: 'password', status: 400 });
    assert.strictEqual(got, null);
    await d.link(null, APP, PW3, 'ip');
    assert.deepStrictEqual(got, { application: APP, password: PW3 });
    fake.set({ answers: { link: (_, fail) => fail('password', 'x') } });
    await assert.rejects(d.link(null, APP, PW3, 'ip'), { code: 'old' }, 'la banque attend encore l\'ancien');
    fake.set({ answers: {} });
  }
  // la socket a disparu : préparée, la banque « ne répond pas » ; jamais préparée, elle n'est pas installée
  {
    const lost = new Bank({ socket: pipe(scratch, 'disparue') });
    const e = new BankDoor({ bank: lost, remoteAuth, file });
    const s = await e.status();
    assert.deepStrictEqual([s.installed, s.state, s.error.code], [true, 'down', 'gone']);
    await assert.rejects(lost.operations(), { code: 'gone' });
    await assert.rejects(e.remove({ all: false, force: false }), { code: 'gone' });
    await e.remove({ all: true, force: true }); // retirée du serveur : oubliée au clic
    assert.deepStrictEqual(await e.status(), { installed: false, state: 'absent' });
    await d.prepare(PW3, 'ip');
    fake.set({ state: 'new' });
    await d.status();
    assert(!fs.existsSync(file), 'tout effacé : plus rien à attendre');
    fake.set({ state: 'unlinked' });
    await d.unlock(PW3, undefined, 'ip');
  }
  // ce que Cortex garde : une empreinte, jamais le mot de passe
  assert.ok(!/mot de passe/.test(fs.readFileSync(file, 'utf8')));
  // les essais sont freinés comme une connexion
  for (let i = 0; i < 5; i++) await d.unlock('faux mot de passe', undefined, 'pressé').catch(() => {});
  await assert.rejects(d.unlock(PW2, undefined, 'pressé'), { status: 429 });
  await fake.close();
}

const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (d) => (b += d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
  });
  r.on('error', ko); if (body) r.write(body); r.end();
});

async function gate() {
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const stop = (srv) => { srv.close(); srv.server.closeAllConnections?.(); };
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: HOST, 'X-Cortex': '1' };
  const login = async (srv) => {
    const r = await ask(srv.port, '/api/auth/login', { method: 'POST', headers: far, body: JSON.stringify({ password: PW }) });
    assert.strictEqual(r.status, 200, r.body);
    return { ...far, Cookie: r.headers['set-cookie'][0].split(';')[0] };
  };

  // pas installée : l'état le dit, rien d'autre ne change (le retour n'est pas une page de plus)
  delete process.env.CORTEX_BANK_SOCKET;
  let srv = await start();
  const post = (p, body) => fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.strictEqual((await post('/api/remote/password', { password: PW })).status, 200);
  let me = await login(srv);
  assert.deepStrictEqual(JSON.parse((await ask(srv.port, '/api/bank', { headers: me })).body), { installed: false, state: 'absent' });
  let r = await ask(srv.port, '/banque/retour?code=x&state=y', { headers: far });
  assert.deepStrictEqual([r.status, r.headers.location], [302, '/login.html']);
  assert.strictEqual((await ask(srv.port, '/api/bank/read', { method: 'POST', headers: me, body: '{}' })).status, 404);
  stop(srv);

  const fake = await startFakeBank({ dir: base, state: 'new', password: PW });
  process.env.CORTEX_BANK_SOCKET = fake.socket;
  srv = await start();
  me = await login(srv);
  const bank = async (p, body, headers = me) => { const x = await ask(srv.port, '/api/bank' + p, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers }); return { status: x.status, ...JSON.parse(x.body) }; };
  // sans session, rien ; sans l'en-tête de la page, rien ; l'assistant, rien
  assert.strictEqual((await bank('', null, far)).status, 401);
  assert.strictEqual((await bank('/link', {}, { ...me, 'X-Cortex': '' })).status, 403);
  const n = fake.asked.length;
  for (const [p, b] of [['', null], ['/prepare', {}], ['/link', {}], ['/unlock', {}], ['/read', {}], ['/remove', {}]]) assert.strictEqual((await bank(p, b, { ...me, 'X-Cortex-Chat': 'c1' })).status, 403, p);
  assert.strictEqual(fake.asked.length, n, 'le service n\'a rien reçu de l\'assistant');

  // préparer : le mot de passe Cortex, vérifié par Cortex d'abord
  let x = await bank('/prepare', { password: 'faux mot de passe' });
  assert.deepStrictEqual([x.status, x.code], [400, 'password']);
  assert.ok(!fake.asked.includes('prepare'));
  x = await bank('/prepare', { password: PW });
  assert.match(x.certificate, /BEGIN CERTIFICATE/);
  assert.deepStrictEqual(Object.keys(x).sort(), ['certificate', 'status']);
  // relier, puis le retour, sans le cookie (SameSite=Strict : le navigateur ne l'envoie pas)
  x = await bank('/link', { application: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', password: PW });
  assert.deepStrictEqual(Object.keys(x).sort(), ['expiresAt', 'status', 'url']);
  const state = 'e'.repeat(43);
  r = await ask(srv.port, `/banque/retour?code=${CODE}&state=${state}`, { headers: { ...far, 'X-Cortex': '', 'Sec-Fetch-Site': 'cross-site' } });
  assert.deepStrictEqual([r.status, r.headers.location, r.headers['referrer-policy'], r.headers['cache-control'], r.body], [303, '/banque/retour?r=ok', 'no-referrer', 'no-store', '']);
  // la page propre : ni script, ni cookie, ni rien de l'adresse
  r = await ask(srv.port, r.headers.location, { headers: far });
  assert.strictEqual(r.status, 200);
  assert.match(r.body, /reliée/);
  assert.match(r.headers['content-security-policy'], /default-src 'none'/);
  assert.ok(!r.headers['set-cookie']);
  // rejouée : refusée ; un résultat inconnu ne s'affiche pas
  assert.strictEqual((await ask(srv.port, `/banque/retour?code=${CODE}&state=${state}`, { headers: far })).headers.location, '/banque/retour?r=expire');
  r = await ask(srv.port, '/banque/retour?r=<b>x</b>', { headers: far });
  assert.ok(!r.body.includes('<b>x'));
  assert.strictEqual((await ask(srv.port, '/banque/retour?r=constructor', { headers: far })).status, 200);
  assert.strictEqual((await ask(srv.port, '/banque/retour', { method: 'POST', headers: far, body: '{}' })).status, 302, 'GET seulement');

  // l'état : ce qu'il faut à l'écran, aucune opération
  x = await bank('');
  assert.deepStrictEqual([x.installed, x.state, x.passwordChanged, x.count], [true, 'ok', false, 5]);
  x = await bank('/read', {});
  assert.deepStrictEqual(Object.keys(x).sort(), ['count', 'lastRead', 'status']);
  fake.set({ answers: { read: (_, fail) => fail('limit', 'Déjà 4 lectures en 24 heures.') } });
  x = await bank('/read', {});
  assert.deepStrictEqual([x.status, x.code, x.error], [429, 'limit', 'Déjà 4 lectures en 24 heures.']);
  fake.set({ answers: {}, state: 'locked' });
  x = await bank('/read', {});
  assert.deepStrictEqual([x.status, x.code], [423, 'locked']);
  x = await bank('/unlock', { password: PW });
  assert.strictEqual(x.state, 'ok');
  // retirer : ce que la page demande, et seulement cela
  let sent = null;
  fake.set({ answers: { remove: (a) => { sent = a; } } });
  await bank('/remove', { all: 'oui', force: 1 });
  assert.deepStrictEqual(sent, { all: false, force: false });
  await bank('/remove', { all: true, force: true });
  assert.deepStrictEqual(sent, { all: true, force: true });
  stop(srv);
  await fake.close();

  const written = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const full = path.join(d, f.name); if (f.isDirectory()) walk(full); else written.push(fs.readFileSync(full, 'latin1')); } };
  walk(process.env.CORTEX_DATA_DIR); walk(vaultDir);
  for (const secret of [CODE, state, 'LIBRAIRIE EXEMPLE', PW]) assert.ok(![...said, ...written].some((t) => t.includes(secret)), 'jamais écrit : ' + secret.slice(0, 12));
}

(async () => {
  await door();
  await gate();
  console.log('bank_routes (routes, retour de la banque, mot de passe changé) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
