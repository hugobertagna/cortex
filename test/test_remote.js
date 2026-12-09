// Mode serveur : Cortex joignable depuis un autre appareil (téléphone, autre PC), seulement après connexion
// avec le mot de passe Cortex. Sur le PC lui-même, rien ne change. Le terminal n'est jamais ouvert à distance.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'rdata-'));
const { Remote } = require(repo + '/lib/remote');

(async () => {
  // ---------- le module seul ----------
  const dir = fs.mkdtempSync(path.join(scratch, 'rmod-'));
  let t = 1_000_000;
  const r = new Remote({ dir, now: () => t });
  assert.deepStrictEqual(r.status(), { enabled: false, hasPassword: false, sessions: 0 });
  assert.throws(() => r.setPassword('court'), /12 caractères/);
  await r.setPassword('un mot de passe long');
  const file = fs.readFileSync(path.join(dir, 'remote.json'), 'utf8');
  assert.ok(!file.includes('un mot de passe long'), 'jamais en clair');
  assert.strictEqual(await r.login('faux mot de passe', '1.2.3.4'), null);
  const tok = await r.login('un mot de passe long', '1.2.3.4', 'iPhone');
  assert.ok(tok && tok.length >= 40);
  assert.ok(!fs.readFileSync(path.join(dir, 'remote.json'), 'utf8').includes(tok), 'le jeton est stocké haché');
  assert.strictEqual(r.verify(tok), true);
  assert.strictEqual(r.verify('x'), false);
  // trop d'essais ratés : bloqué un moment, même avec le bon mot de passe
  for (let i = 0; i < 5; i++) await r.login('nope', '6.6.6.6');
  await assert.rejects(r.login('un mot de passe long', '6.6.6.6'), /Trop d'essais/);
  t += 61_000;
  assert.ok(await r.login('un mot de passe long', '6.6.6.6'), 'débloqué après la pause');
  // expiration après 30 jours
  t += 31 * 864e5;
  assert.strictEqual(r.verify(tok), false);
  // changer le mot de passe déconnecte tout le monde
  const tok2 = await r.login('un mot de passe long', '1.2.3.4');
  await r.setPassword('un autre mot de passe');
  assert.strictEqual(r.verify(tok2), false);
  r.logout('x');

  // ---------- dans le serveur ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'rv-'));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const base = `http://127.0.0.1:${srv.port}`;
  // une requête "distante" : arrivée par un proxy (tailscale serve) ou d'une autre machine
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
  const get = (p, h = {}) => fetch(base + p, { headers: h, redirect: 'manual' });
  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body), redirect: 'manual' });

  // sur le PC : comme avant
  assert.strictEqual((await get('/api/stats')).status, 200);
  // à distance sans mot de passe défini : refusé
  assert.strictEqual((await get('/api/stats', far)).status, 403);
  // le mot de passe ne se règle que depuis le PC
  assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur' }, far)).status, 403);
  assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur' })).status, 200);
  const st = await (await get('/api/remote')).json();
  assert.strictEqual(st.hasPassword, true);
  // compte Cortex : ce mot de passe chiffre aussi les comptes partagés avec les autres PC (un seul mot de passe)
  assert.ok(fs.existsSync(path.join(vaultDir, '_brain', 'accounts.shared.json')), 'les comptes sont partagés avec ce mot de passe');
  assert.deepStrictEqual({ enabled: st.account.enabled, unlocked: st.account.unlocked }, { enabled: true, unlocked: true });
  // un autre mot de passe ne remplace pas en douce celui du compte
  const wrong = await post('/api/remote/password', { password: 'un autre mot de passe' });
  assert.strictEqual(wrong.status, 400);
  assert.match((await wrong.json()).error, /mot de passe Cortex/);
  // la phrase secrète d'un autre PC (ancien nom) ouvre aussi l'accès à distance de ce PC
  const share2 = await post('/api/accounts/share', { action: 'unlock', passphrase: 'mot de passe du serveur' });
  assert.strictEqual(share2.status, 200);
  // repartir de zéro (mot de passe oublié) change les deux
  assert.strictEqual((await post('/api/remote/password', { password: 'tout nouveau mdp', reset: true })).status, 200);
  assert.strictEqual((await post('/api/accounts/share', { action: 'unlock', passphrase: 'mot de passe du serveur' })).status, 400);
  assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur', reset: true })).status, 200);

  // à distance, sans session : l'API répond 401, la page renvoie vers la connexion
  assert.strictEqual((await get('/api/stats', far)).status, 401);
  const home = await get('/', far);
  assert.strictEqual(home.status, 302);
  assert.strictEqual(home.headers.get('location'), '/login.html');
  const loginPage = await get('/login.html', far);
  assert.strictEqual(loginPage.status, 200);
  // avant la connexion : tout ce que la page de connexion charge, puis le manifeste et ses icônes (un navigateur
  // les demande sans le cookie de session pour installer Cortex sur l'écran d'accueil), et rien d'autre
  const asked = [...(await loginPage.text()).matchAll(/\b(?:src|href)="(\/[^"]*)"/g)].map((m) => m[1]);
  assert.ok(asked.includes('/login.js'), 'la page de connexion charge /login.js');
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'public', 'manifest.webmanifest'), 'utf8'));
  for (const f of new Set([...asked, '/manifest.webmanifest', ...manifest.icons.map((i) => i.src)])) {
    assert.strictEqual((await get(f, far)).status, 200, `${f} doit se charger avant la connexion`);
  }
  for (const f of ['/m.html', '/m.js', '/app/core.js', '/style.css', '/vendor/marked.js', '/capture.html']) {
    assert.strictEqual((await get(f, far)).status, 302, `${f} ne se charge pas sans session`);
  }
  assert.strictEqual((await post('/api/auth/login', { password: 'faux' }, far)).status, 401);
  const ok = await post('/api/auth/login', { password: 'mot de passe du serveur' }, far);
  assert.strictEqual(ok.status, 200);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /^cortex_session=[^;]+;/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const withC = { ...far, Cookie: cookie.split(';')[0] };
  assert.strictEqual((await get('/api/stats', withC)).status, 200);
  assert.strictEqual((await get('/', withC)).status, 200);
  // jamais le terminal ni le réglage du mot de passe à distance, même connecté
  assert.strictEqual((await post('/api/term/start', {}, withC)).status, 403);
  assert.strictEqual((await post('/api/remote/password', { password: 'pirate pirate pirate' }, withC)).status, 403);
  // l'anti-CSRF reste en place
  assert.strictEqual((await fetch(base + '/api/remote/logout', { method: 'POST', headers: withC })).status, 403);
  // déconnexion
  assert.strictEqual((await post('/api/remote/logout', {}, withC)).status, 200);
  assert.strictEqual((await get('/api/stats', withC)).status, 401);
  // un faux Host sur le PC (DNS rebinding) reste refusé
  // (fetch ignore l'en-tête Host : requête http brute)
  const rebind = await new Promise((ok, ko) => require('http').get({ host: '127.0.0.1', port: srv.port, path: '/api/stats', headers: { Host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', ko));
  assert.strictEqual(rebind, 403);

  srv.close();
  console.log('remote: OK');
})().catch((e) => { console.error(e); process.exit(1); });
