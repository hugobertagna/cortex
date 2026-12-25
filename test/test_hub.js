// Plusieurs personnes sur le même serveur (lib/hub.js) : chaque visite va au Cortex de la personne choisie (cookie),
// jamais sans une adresse d'origine, la liste des personnes jamais montrée, un nom inconnu refusé.
'use strict';
const assert = require('assert');
const http = require('http');
const net = require('net');
const env = require('./env');
const [repo] = env.args;
const { createHub, norm } = require(repo + '/lib/hub');

const backend = (who) => http.createServer((req, res) => {
  if (req.url === '/cookie') { res.writeHead(200, { 'Set-Cookie': ['a=1; Path=/', 'b=2; Path=/'] }); return res.end('ok'); }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ who, url: req.url, method: req.method, xff: req.headers['x-forwarded-for'] || null, hub: req.headers['x-cortex-hub'], body })); });
});
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const ask = (port, p, { method = 'GET', headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: t })); });
  q.on('error', reject); q.end(body);
});

(async () => {
  assert.strictEqual(norm('  Léa '), 'lea');
  const a = backend('matheo'); const b = backend('lea');
  const pa = await listen(a); const pb = await listen(b);
  const users = { matheo: { port: pa, label: 'Mathéo' }, lea: { port: pb, label: 'Léa' } };
  const hub = createHub({ config: () => ({ users }) });
  const ph = await listen(hub);

  // sans choix : la page pour choisir, sans la liste des personnes ; l'API répond 401
  const r0 = await ask(ph, '/m.html');
  assert.strictEqual(r0.status, 302); assert.strictEqual(r0.headers.location, '/hub/choose');
  const page = await ask(ph, '/hub/choose');
  assert.ok(!/matheo|lea|Mathéo|Léa/i.test(page.body), 'la liste des personnes jamais montrée');
  assert.strictEqual((await ask(ph, '/api/notes')).status, 401);
  // un nom inconnu, un nom piégé
  const bad = await ask(ph, '/hub/choose', { method: 'POST', body: 'user=inconnu', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.match(bad.body, /Personne de ce nom/); assert.ok(!bad.headers['set-cookie']);
  const forged = await ask(ph, '/api/x', { headers: { Cookie: 'cortex_hub=__proto__' } });
  assert.strictEqual(forged.status, 401);
  // choisir « Léa » (accents, majuscules) : le cookie, puis tout va à son Cortex
  const ok = await ask(ph, '/hub/choose', { method: 'POST', body: 'user=L%C3%A9a', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Host: 'vm.tailnet.ts.net' } });
  assert.strictEqual(ok.status, 303);
  const ck = String(ok.headers['set-cookie']);
  assert.match(ck, /^cortex_hub=lea;.*HttpOnly.*Secure/);
  const c = { Cookie: 'cortex_hub=lea' };
  const r1 = JSON.parse((await ask(ph, '/api/notes?q=1', { headers: c })).body);
  assert.deepStrictEqual([r1.who, r1.url, r1.hub], ['lea', '/api/notes?q=1', '1']);
  assert.ok(r1.xff, 'toujours une adresse d\'origine : jamais pris pour une demande du PC lui-même');
  const r2 = JSON.parse((await ask(ph, '/api/x', { method: 'POST', body: '{"a":1}', headers: { ...c, 'X-Forwarded-For': '100.64.0.5' } })).body);
  assert.deepStrictEqual([r2.who, r2.method, r2.body, r2.xff], ['lea', 'POST', '{"a":1}', '100.64.0.5']);
  assert.strictEqual(JSON.parse((await ask(ph, '/x', { headers: { Cookie: 'cortex_hub=matheo' } })).body).who, 'matheo');
  // plusieurs Set-Cookie du Cortex : tous passent
  assert.deepStrictEqual((await ask(ph, '/cookie', { headers: c })).headers['set-cookie'], ['a=1; Path=/', 'b=2; Path=/']);
  // le retour de la banque : toujours au Cortex du propriétaire (4750, add-user.sh), quel que soit le navigateur ; jamais au
  // Cortex d'une personne invitée, même choisie
  const own = backend('proprietaire');
  const canBank = await new Promise((ok) => { own.once('error', () => ok(false)); own.listen(4750, '127.0.0.1', () => ok(true)); });
  users.proprietaire = { port: 4750, label: 'P' };
  if (canBank) for (const headers of [{}, c]) assert.strictEqual(JSON.parse((await ask(ph, '/banque/retour?r=ok', { headers })).body).who, 'proprietaire');
  own.close();
  assert.notStrictEqual((await ask(ph, '/banque/retour?code=x', { headers: c })).body.includes('"lea"'), true);
  delete users.proprietaire;
  // qui suis-je, changer de personne
  assert.deepStrictEqual(JSON.parse((await ask(ph, '/hub/me', { headers: c })).body), { user: 'lea', label: 'Léa' });
  const sw = await ask(ph, '/hub/switch', { headers: c });
  assert.strictEqual(sw.headers.location, '/hub/choose');
  assert.ok(sw.headers['set-cookie'].some((x) => /^cortex_session=;/.test(x)), 'la session de l\'autre Cortex oubliée');
  // un Cortex arrêté : un message, pas un plantage
  users.lea.port = 1; // rien n'écoute
  const down = await ask(ph, '/m.html', { headers: c });
  assert.strictEqual(down.status, 502); assert.match(down.body, /ne répond pas/);
  // WebSocket : aiguillé aussi
  users.lea.port = pb;
  let upgraded = '';
  b.on('upgrade', (req, sock) => { upgraded = req.headers['x-forwarded-for']; sock.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); });
  await new Promise((resolve) => {
    const s = net.connect(ph, '127.0.0.1', () => s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nCookie: cortex_hub=lea\r\n\r\n'));
    s.on('data', (d) => { if (String(d).includes('101')) { s.destroy(); resolve(); } });
  });
  assert.ok(upgraded);
  // le raccourci de Siri n'a pas de cookie : son adresse porte le nom choisi, et rien d'autre ne passe par là
  {
    const siri = (q) => ask(ph, '/api/siri/ask' + q, { method: 'POST', body: '{}', headers: { Authorization: 'Bearer x' } });
    assert.strictEqual(JSON.parse((await siri('?u=lea')).body).who, 'lea');
    for (const bad of ['?u=inconnu', '?u=__proto__', '?u=constructor', '?u=', '?u=../lea']) assert.strictEqual((await siri(bad)).status, 401, bad);
    assert.strictEqual((await siri('')).status, 401, 'personne sur le port du propriétaire : refusé');
    const own = createHub({ config: () => ({ users: { ...users, chef: { port: 4750, label: 'Chef' } } }) });
    const po = await listen(own);
    assert.notStrictEqual((await ask(po, '/api/siri/ask', { method: 'POST', body: '{}' })).status, 401, 'sans nom : le propriétaire');
    own.close();
    for (const p of ['/api/notes?u=lea', '/api/siri?u=lea', '/api/siri/create?u=lea', '/api/siri/ask/?u=lea', '/file/a?u=lea']) assert.strictEqual((await ask(ph, p)).status, 401, p);
  }
  hub.close(); a.close(); b.close();
  console.log('hub: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
