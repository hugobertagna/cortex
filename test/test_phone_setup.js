// Mettre Cortex sur son téléphone (lib/phone-setup.js, GET /api/remote/setup, fenêtre « Accès à distance ») : l'état
// de Tailscale lu par le chemin complet du programme (un faux ici), l'adresse et son QR code, l'accès ouvert et fermé
// sans redémarrer, la page en français qu'un téléphone voit quand l'accès est fermé. Le vrai Tailscale se vérifie à
// la main (docs/RECETTE.md).
/* global document, openRemote, getComputedStyle -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const S = require(repo + '/lib/phone-setup');

(async () => {
  // ---------- pure ----------
  assert.strictEqual(S.nameOf({ Self: { DNSName: 'Mon-PC.tail1234.ts.net.' } }), 'mon-pc.tail1234.ts.net');
  for (const bad of ['evil.example.com.', 'pc.ts.net.evil.com', 'a b.tail.ts.net', 'pc.tail.ts.net/x', '', null, 'ts.net', '"><script>.tail.ts.net']) assert.strictEqual(S.nameOf({ Self: { DNSName: bad } }), null, String(bad));
  const serve = (proxy) => ({ TCP: { 443: { HTTPS: true } }, Web: { 'pc.tail1234.ts.net:443': { Handlers: { '/': { Proxy: proxy } } } } });
  assert.strictEqual(S.servesPort(serve('http://127.0.0.1:4747'), 4747), true);
  assert.strictEqual(S.servesPort(serve('http://localhost:4747/'), 4747), true);
  assert.strictEqual(S.servesPort(serve('http://127.0.0.1:47470'), 4747), false, 'un autre port qui commence pareil');
  assert.strictEqual(S.servesPort(serve('http://127.0.0.1:3000'), 4747), false);
  assert.strictEqual(S.servesPort({}, 4747), false);
  assert.strictEqual(S.servesPort(null, 4747), null, 'réponse illisible : on ne sait pas');
  // the program: by its full path only, where Tailscale installs it; never a bare name nor a relative path
  const dir = fs.mkdtempSync(path.join(scratch, 'ts-'));
  assert.strictEqual(S.findTailscale({}, 'win32'), null);
  assert.strictEqual(S.findTailscale({ CORTEX_TAILSCALE_PATH: 'tailscale' }, 'linux') === 'tailscale', false, 'jamais par son seul nom');
  assert.strictEqual(S.findTailscale({ CORTEX_TAILSCALE_PATH: path.join(dir, 'absent') }, 'none'), null);
  // the QR code: a square of 0 and 1 with its three finder patterns
  const q = S.qr('https://mon-pc.tail1234.ts.net');
  assert.ok(q.size >= 21 && q.rows.length === q.size && q.rows.every((r) => r.length === q.size && /^[01]+$/.test(r)));
  const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  for (const [r0, c0] of [[0, 0], [0, q.size - 7], [q.size - 7, 0]]) assert.deepStrictEqual(q.rows.slice(r0, r0 + 7).map((r) => r.slice(c0, c0 + 7)), finder);

  // ---------- a fake Tailscale (a script: not on Windows, where only a real .exe runs) ----------
  const fake = path.join(dir, 'tailscale');
  const state = path.join(dir, 'state.json');
  const set = (o) => fs.writeFileSync(state, JSON.stringify(o));
  const canRun = process.platform !== 'win32';
  if (canRun) {
    fs.writeFileSync(fake, `#!/bin/sh\nexec "${process.execPath}" -e '
const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const a = process.argv.slice(2).join(" ");
if (s.fail) process.exit(1);
if (a === "status --json") console.log(JSON.stringify(s.status));
else if (a === "serve status --json") console.log(s.serveRaw != null ? s.serveRaw : JSON.stringify(s.serve));
else process.exit(2);
' "${state}" "$@"\n`, { mode: 0o755 });
    const ts = (port = 4747) => S.tailscale({ port, env: { CORTEX_TAILSCALE_PATH: fake }, platform: 'linux' });
    set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serve: serve('http://127.0.0.1:4747') });
    assert.deepStrictEqual(await ts(), { installed: true, running: true, name: 'mon-pc.tail1234.ts.net', serving: true });
    assert.strictEqual((await ts(5000)).serving, false);
    set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serveRaw: 'No serve config' });
    assert.strictEqual((await ts()).serving, null, 'une réponse qui n\'est pas du JSON : pas de coche, pas d\'erreur');
    set({ status: { BackendState: 'Stopped', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } } });
    assert.deepStrictEqual(await ts(), { installed: true, running: false, name: null, serving: null });
    set({ status: { BackendState: 'Running', Self: { DNSName: 'evil.example.com.' } } });
    assert.strictEqual((await ts()).name, null, 'un nom qui n\'est pas en .ts.net n\'entre jamais dans l\'adresse');
    set({ fail: true });
    assert.deepStrictEqual(await ts(), { installed: true, running: false, name: null, serving: null });
    const all = await S.setup({ port: 4747, status: { hasPassword: true, enabled: true }, env: { CORTEX_TAILSCALE_PATH: path.join(dir, 'absent') }, platform: 'none' });
    assert.deepStrictEqual([all.tailscale.installed, all.url, all.qr, all.ready, all.command], [false, null, null, false, 'tailscale serve --bg 4747']);
  }

  // ---------- in the server: on and off at once, the page a closed phone sees, the route for this PC only ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'ps-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  if (canRun) { process.env.CORTEX_TAILSCALE_PATH = fake; set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serve: serve('http://127.0.0.1:1') }); }
  else process.env.CORTEX_TAILSCALE_PATH = path.join(dir, 'absent');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'mon-pc.tail1234.ts.net' };
  const get = (p, h = {}) => fetch(base + p, { headers: h, redirect: 'manual' });
  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body), redirect: 'manual' });
  try {
    // closed: a page in French for the phone, JSON for the data, no script in the page
    const closed = await get('/', far);
    assert.strictEqual(closed.status, 403);
    assert.match(closed.headers.get('content-type'), /text\/html/);
    const html = await closed.text();
    assert.match(html, /Cortex n'est pas ouvert à cet appareil/);
    assert.match(html, /Accès à distance désactivé sur ce PC/);
    assert.ok(!/<script/i.test(html));
    assert.match((await get('/login.html', far).then((r) => r.text())), /n'est pas ouvert/);
    const api = await get('/api/stats', far);
    assert.deepStrictEqual([api.status, (await api.json()).error], [403, 'Accès à distance désactivé sur ce PC.']);
    // the password, then the switch: taken at once, no restart
    assert.strictEqual((await post('/api/remote/password', { password: 'mot de passe du serveur' })).status, 200);
    assert.strictEqual((await get('/', far)).status, 403, 'un mot de passe ne suffit pas : l\'accès n\'est pas autorisé');
    const on = await (await post('/api/remote/enable', { enabled: true })).json();
    assert.deepStrictEqual([on.enabled, on.active], [true, true]);
    assert.strictEqual((await get('/', far)).status, 302, 'ouvert tout de suite : la page de connexion');
    const login = await post('/api/auth/login', { password: 'mot de passe du serveur' }, far);
    const withC = { ...far, Cookie: login.headers.get('set-cookie').split(';')[0] };
    assert.strictEqual((await get('/api/stats', withC)).status, 200);
    // the steps: this PC only
    assert.strictEqual((await get('/api/remote/setup', withC)).status, 403);
    assert.strictEqual((await get('/api/remote/setup', { 'X-Cortex-Chat': 'c1' })).status, 403);
    let st = await (await get('/api/remote/setup')).json();
    assert.deepStrictEqual([st.port, st.password, st.enabled, st.command], [srv.port, true, true, `tailscale serve --bg ${srv.port}`]);
    if (canRun) {
      assert.deepStrictEqual([st.tailscale.serving, st.url, st.ready, st.qr], [false, 'https://mon-pc.tail1234.ts.net', false, null], 'serve ne renvoie pas vers Cortex : pas encore de QR code');
      set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serve: serve(`http://127.0.0.1:${srv.port}`) });
      st = await (await get('/api/remote/setup')).json();
      assert.ok(st.ready && st.qr.size >= 21);
      assert.ok(!JSON.stringify(st).includes('mot de passe du serveur') && !JSON.stringify(st).includes(srv.token), 'ni mot de passe ni secret dans ce que la fenêtre reçoit');
    } else assert.deepStrictEqual([st.tailscale.installed, st.ready], [false, false]);
    // closed again: the device is out at once, its session kept for when the access comes back
    const off = await (await post('/api/remote/enable', { enabled: false })).json();
    assert.deepStrictEqual([off.enabled, off.active], [false, false]);
    assert.strictEqual((await get('/api/stats', withC)).status, 403);
    await post('/api/remote/enable', { enabled: true });
    assert.strictEqual((await get('/api/stats', withC)).status, 200);

    // ---------- the window, in Chromium ----------
    let pw = null;
    try { pw = require('playwright'); } catch { /* sautée */ }
    let chrome = null;
    if (pw) try { chrome = await pw.chromium.launch(); } catch { /* sautée */ }
    if (!chrome && process.env.CORTEX_TEST_BROWSER === '1') throw new Error('navigateur absent');
    if (chrome && canRun) {
      const ctx = await chrome.newContext({ viewport: { width: 1100, height: 800 } });
      await env.browserTrust(ctx, srv);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.evaluate(() => openRemote());
      await page.waitForSelector('#remoteSteps svg.qr');
      const steps = await page.$$eval('#remoteSteps li', (ls) => ls.map((l) => [l.classList.contains('ok'), l.querySelector('b').textContent]));
      assert.deepStrictEqual(steps.map((x) => x[0]), [true, true, true, true, true]);
      assert.match(await page.textContent('#remoteSteps'), /https:\/\/mon-pc\.tail1234\.ts\.net/);
      assert.strictEqual(await page.$eval('#remoteSteps .qr-bg', (r) => getComputedStyle(r).fill), 'rgb(255, 255, 255)');
      // the switch off: the steps follow, the QR code leaves
      await page.click('#remoteOn');
      await page.waitForFunction(() => !document.querySelector('#remoteSteps svg.qr') && !document.querySelectorAll('#remoteSteps li')[1].classList.contains('ok'));
      assert.match(await page.textContent('#remoteState'), /désactivé/);
      assert.ok(!/Redémarre/.test(await page.textContent('#remoteBox')));
      await page.click('#remoteOn');
      await page.waitForSelector('#remoteSteps svg.qr');
      // serve not set: the command with the real port, to copy
      set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serve: {} });
      await page.click('[data-steps-again]');
      await page.waitForFunction(() => !document.querySelector('#remoteSteps svg.qr'));
      assert.strictEqual(await page.textContent('#remoteSteps code'), `tailscale serve --bg ${srv.port}`);
      if (process.env.CORTEX_SETUP_SHOT) { set({ status: { BackendState: 'Running', Self: { DNSName: 'mon-pc.tail1234.ts.net.' } }, serve: serve(`http://127.0.0.1:${srv.port}`) }); await page.click('[data-steps-again]'); await page.waitForSelector('#remoteSteps svg.qr'); await page.screenshot({ path: process.env.CORTEX_SETUP_SHOT }); }
      assert.deepStrictEqual(errors, []);
      await ctx.close();
    }
    if (chrome) await chrome.close();
    console.log(`phone setup: OK${chrome && canRun ? ' (Chromium)' : ''}`);
  } finally { srv.close(); srv.server.closeAllConnections?.(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
