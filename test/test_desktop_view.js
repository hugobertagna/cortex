// La vue du Chrome du serveur (mode serveur, lib/desktop-view.js) : un relais WebSocket ↔ VNC (127.0.0.1) pour que
// l'utilisateur se connecte lui-même à un site depuis son téléphone. Session Cortex exigée, jamais pour l'assistant,
// jamais d'un autre site, absent hors mode serveur (Review Focus 6). Le mot de passe VNC ne sort que vers une session.
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const http = require('http');
const assert = require('assert');
const WebSocket = require('ws');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'desktop-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { dataDir } = require(repo + '/lib/items');
const { Remote } = require(repo + '/lib/remote');
const totp = require(repo + '/lib/totp');
const vaultDir = path.join(base, 'vault');
fs.mkdirSync(vaultDir, { recursive: true });
const PW = 'mot de passe du serveur';
const HOST = 'vm.tailnet.ts.net';
const far = { 'X-Forwarded-For': '100.64.0.9', 'X-Forwarded-Proto': 'https', Host: HOST };

const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (d) => (b += d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
  });
  r.on('error', ko); if (body) r.write(body); r.end();
});
// la poignée de main : le code HTTP du refus, ou 101 et un socket ouvert
const open = (port, headers) => new Promise((ok) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/desktop/ws`, { headers });
  ws.on('open', () => ok({ status: 101, ws }));
  ws.on('unexpected-response', (_q, res) => { ok({ status: res.statusCode }); ws.terminate(); });
  ws.on('error', () => ok({ status: 0 }));
});

(async () => {
  // un faux serveur VNC : il dit bonjour puis renvoie ce qu'il reçoit
  const vnc = net.createServer((s) => { s.write('RFB 003.008\n'); s.on('data', (d) => s.write(d)); });
  await new Promise((r) => vnc.listen(0, '127.0.0.1', r));
  process.env.CORTEX_VNC_PORT = String(vnc.address().port);
  process.env.CORTEX_VNC_PASSFILE = path.join(base, 'vncpass');
  fs.writeFileSync(process.env.CORTEX_VNC_PASSFILE, 'abcd1234');

  // le serveur déjà réglé : mot de passe, identifiant, code à 6 chiffres
  const remote = new Remote({ dir: dataDir(vaultDir), secrets: { protect: async (s) => 'plain:' + Buffer.from(s).toString('base64'), unprotect: async (e) => Buffer.from(e.slice(6), 'base64').toString() } });
  await remote.setPassword(PW);
  remote.setUser('hugo');
  const secret = await remote.totpStart();
  await remote.totpConfirm(totp.code(secret));

  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  const port = srv.port;
  try {
    // une session, comme le téléphone
    const masterUnlock = await ask(port, '/api/auth/login', { method: 'POST', headers: { ...far, 'X-Cortex': '1' }, body: JSON.stringify({ user: 'hugo', password: PW }) });
    const t = JSON.parse(masterUnlock.body);
    const done = await ask(port, '/api/auth/second', { method: 'POST', headers: { ...far, 'X-Cortex': '1' }, body: JSON.stringify({ ticket: t.ticket, totp: totp.code(secret) }) });
    assert.strictEqual(done.status, 200, done.body);
    const cookie = String(done.headers['set-cookie']).split(';')[0];
    const origin = `https://${HOST}`;

    assert.strictEqual((await open(port, { ...far, Origin: origin })).status, 401, 'sans session');
    assert.strictEqual((await open(port, { ...far, Origin: origin, Cookie: cookie, 'X-Cortex-Chat': 'c1' })).status, 403, "jamais pour l'assistant");
    assert.strictEqual((await open(port, { ...far, Origin: 'https://evil.example', Cookie: cookie })).status, 403, "jamais d'un autre site");
    const ok = await open(port, { ...far, Origin: origin, Cookie: cookie });
    assert.strictEqual(ok.status, 101, 'avec session');
    const got = [];
    ok.ws.on('message', (d) => got.push(Buffer.from(d).toString()));
    await new Promise((r) => setTimeout(r, 150));
    ok.ws.send(Buffer.from('ping'));
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(got.join(''), 'RFB 003.008\nping', 'les octets passent dans les deux sens');
    ok.ws.close();

    // la page et le mot de passe VNC : seulement pour une session
    assert.strictEqual((await ask(port, '/api/desktop', { headers: far })).status, 401);
    assert.strictEqual((await ask(port, '/api/desktop', { headers: { ...far, Cookie: cookie, 'X-Cortex-Chat': 'c1' } })).status, 403);
    assert.deepStrictEqual(JSON.parse((await ask(port, '/api/desktop', { headers: { ...far, Cookie: cookie } })).body), { password: 'abcd1234' });
    const page = await ask(port, '/bureau', { headers: { ...far, Cookie: cookie } });
    assert.strictEqual(page.status, 200);
    assert.match(page.body, /<script type="module" src="\/bureau\.js"><\/script>/);
    assert.strictEqual((await ask(port, '/vendor/novnc/core/rfb.js', { headers: { ...far, Cookie: cookie } })).status, 200, 'noVNC servi en local');
    assert.strictEqual((await ask(port, '/vendor/novnc/../package.json', { headers: { ...far, Cookie: cookie } })).status, 404);
  } finally { srv.close(); srv.server.closeAllConnections?.(); }

  // hors mode serveur : rien de tout ça
  const pc = await require(repo + '/server').startServer({ vaultDir: path.join(base, 'pc'), port: 0, log: () => {} });
  try {
    assert.strictEqual((await open(pc.port, { Host: `localhost:${pc.port}`, Origin: `http://localhost:${pc.port}` })).status, 404);
  } finally { pc.close(); pc.server.closeAllConnections?.(); }
  vnc.close();

  // ---------- la saisie depuis le téléphone (public/bureau-keys.js) ----------
  // le champ du bas reçoit le clavier du téléphone et le remplissage de Bitwarden ; ce qui change est retapé à
  // distance : les caractères ajoutés, des retours arrière pour ce qui est effacé
  const keys = await import(require('url').pathToFileURL(path.join(repo, 'public', 'bureau-keys.js')).href);
  assert.deepStrictEqual(keys.typed('', 'abc'), { back: 0, add: 'abc' });
  assert.deepStrictEqual(keys.typed('abc', 'abd'), { back: 1, add: 'd' });
  assert.deepStrictEqual(keys.typed('abc', ''), { back: 3, add: '' });
  assert.deepStrictEqual(keys.typed('mot', 'mot de passe rempli'), { back: 0, add: ' de passe rempli' }, 'un remplissage d\'un coup');
  assert.deepStrictEqual(keys.typed('é', 'éè'), { back: 0, add: 'è' });
  assert.deepStrictEqual(keys.typed('a😀', 'a'), { back: 1, add: '' }, 'un emoji compte pour un caractère');
  const look = { lookup: (u) => (u < 0x100 ? u : 0x1000000 | u) };
  assert.deepStrictEqual(keys.keysFor('aé\n', look), [0x61, 0xe9, 0xff0d], 'retour à la ligne = Entrée');
  // « C'est fait » : retour à la conversation avec la carte et son id, jamais vers une autre adresse
  assert.strictEqual(keys.backTo('?a=abc_1&c=m42x'), '/m.html?web=abc_1&c=m42x');
  assert.strictEqual(keys.backTo(''), '/m.html');
  assert.strictEqual(keys.backTo('?a=//evil.example/x&c=<b>'), '/m.html', 'un id bizarre est ignoré');
  // un doigt qui glisse fait défiler : le geste devient celui de deux doigts, depuis le point de départ
  const sc = keys.asScroll('gesturemove', { type: 'drag', clientX: 100, clientY: 160 }, { x: 100, y: 200 });
  assert.deepStrictEqual(sc, { type: 'gesturemove', detail: { type: 'twodrag', clientX: 100, clientY: 200, magnitudeX: 0, magnitudeY: -60 } });
  assert.strictEqual(keys.asScroll('gesturestart', { type: 'drag', clientX: 5, clientY: 9 }).detail.magnitudeY, 0, 'au départ, rien ne défile');
  // la page : un vrai champ (clavier, Bitwarden), les touches utiles, l'ajustement ou le zoom
  const html = fs.readFileSync(path.join(repo, 'public', 'bureau.html'), 'utf8');
  assert.match(html, /<input[^>]*id="txt"[^>]*autocomplete="username"/);
  for (const id of ['pw', 'enter', 'tab', 'back', 'esc', 'zoom', 'goBack', 'reload', 'addr', 'paste', 'kbd', 'done', 'hint']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /interactive-widget=resizes-content/, 'le clavier réduit la page au lieu de la couvrir');
  const bjs = fs.readFileSync(path.join(repo, 'public', 'bureau.js'), 'utf8');
  assert.match(bjs, /current-password/);
  assert.match(bjs, /sendKey/);
  assert.match(bjs, /dragViewport/);
  assert.match(bjs, /_handleGesture/, 'un doigt fait défiler');
  assert.match(bjs, /clipboard\.readText/, 'Coller');
  assert.match(bjs, /visibilitychange/, 'reconnexion au retour sur la page');
  assert.match(bjs, /location\.replace\(backTo/, "« C'est fait » ramène à la conversation");
  console.log('desktop view: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
