// Les feuilles du téléphone (.vset de public/m.html, public/m/core.js) se ferment du doigt : le fond, la croix, glisser vers le
// bas ; ce que Cortex vient de faire a sa ligne au-dessus des cartes ; et l'iPhone peut lire de quoi installer Cortex sur
// l'écran d'accueil sans la session (il la demande sans cookie). Sauté sans Playwright pour la partie écran.
// CORTEX_SHOTS = dossier des captures (390 × 844).
/* global document, openPanel, closePanel -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'sheets-data-'));

(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'sheets-'));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const base = `http://127.0.0.1:${srv.port}`;
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
  const get = (p) => env.rawFetch(base + p, { headers: far, redirect: 'manual' });

  // ---------- de quoi installer, sans session ; rien d'autre ne s'ouvre ----------
  const setup = await fetch(base + '/api/remote/password', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ password: 'mot de passe du serveur' }) });
  assert.strictEqual(setup.status, 200, await setup.text());
  const man = await get('/manifest.webmanifest');
  assert.strictEqual(man.status, 200, 'le manifeste se lit sans session');
  const m0 = await man.json();
  assert.deepStrictEqual([m0.display, m0.scope, m0.start_url], ['standalone', '/', '/']);
  for (const i of m0.icons) assert.strictEqual((await get(i.src)).status, 200, i.src);
  for (const p of ['/', '/m.html', '/m/core.js', '/icons.js']) assert.strictEqual((await get(p)).status, 302, p + ' demande toujours la connexion');
  assert.strictEqual((await get('/api/stats')).status, 401);
  assert.match(await (await get('/login.html')).text(), /apple-mobile-web-app-capable[\s\S]*manifest\.webmanifest/, 'installé depuis la page de connexion aussi');

  let pw;
  try { pw = require('./browser'); } catch { console.log('phone sheets: OK (navigateur sauté : Playwright absent)'); await srv.close?.(); return process.exit(0); }
  const chrome = await pw.chromium.launch().catch(() => null);
  if (!chrome) { console.log('phone sheets: OK (navigateur sauté)'); return process.exit(0); }
  const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await env.browserTrust(ctx, srv);
  const m = await ctx.newPage();
  const errors = [];
  m.on('pageerror', (e) => errors.push(e.message));
  m.setDefaultTimeout(6000);
  await m.goto(base + '/m.html', { waitUntil: 'load' });
  await m.waitForFunction(() => typeof openPanel === 'function' && document.querySelector('#day'));
  const cdp = await ctx.newCDPSession(m);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (x, y, to) => { await touch('touchStart', x, y); for (let i = 1; i <= 8; i++) await touch('touchMove', x, y + ((to - y) * i) / 8); await m.waitForTimeout(200); await touch('touchMove', x, to); await touch('touchEnd'); }; // le doigt s'arrête avant de partir : pas d'élan, dont un premier toucher ne ferait qu'arrêter la course
  const hidden = (id) => m.waitForSelector('#' + id, { state: 'hidden' });
  const seen = (id) => m.evaluate((x) => !document.getElementById(x).hidden, id);
  const open = async (id, lines = 0) => {
    await m.evaluate(([x, n]) => {
      const el = document.getElementById(x);
      if (n) document.querySelector('#boxList').innerHTML = Array.from({ length: n }, (_, i) => `<button type="button" class="act"><span>Dossier ${i}</span></button>`).join('');
      openPanel('essai', el, () => closePanel('essai', el));
    }, [id, lines]);
    await m.waitForTimeout(400); // la feuille est montée
  };
  const shots = process.env.CORTEX_SHOTS;

  // toutes ont de quoi se fermer, à l'écran, d'une taille de doigt, et sans rien recouvrir
  const ids = await m.$$eval('.vset', (l) => l.map((x) => x.id));
  assert.ok(ids.length >= 12, ids.join());
  for (const id of ids) {
    await open(id);
    const b = await m.$$eval(`#${id} :is(.shut, button[id$="Close"])`, (l) => l.map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height, r.right]; }));
    assert.strictEqual(b.length, 1, `${id} : un bouton Fermer`);
    assert.ok(b[0][0] >= 44 && b[0][1] >= 44 && b[0][2] <= 390, `${id} : ${b[0]}`);
    if (shots) await m.screenshot({ path: path.join(shots, `feuille-${id}.png`) });
    await m.evaluate((x) => { const el = document.getElementById(x); closePanel('essai', el); }, id);
    await hidden(id);
    await m.waitForTimeout(60); // le retour en arrière de la couche
  }

  // la longue liste des dossiers : la croix reste là quand on a défilé
  await open('boxBox', 40);
  await m.$eval('#boxBox .sheet', (s) => { s.scrollTop = 900; });
  assert.ok(await m.$eval('#boxBox .shut', (x) => { const r = x.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('.shut') === x; }), 'la croix, au-dessus de la liste');
  if (shots) await m.screenshot({ path: path.join(shots, 'boites-defilees.png') });
  // glisser au milieu de la liste la fait défiler, jamais se fermer
  await swipe(200, 300, 700);
  assert.ok(await seen('boxBox'), 'défiler ne ferme pas');
  await m.tap('#boxBox .shut');
  await hidden('boxBox');

  // glisser vers le bas : un peu, elle revient ; plus, elle se ferme
  await m.waitForTimeout(100);
  await open('boxBox', 40);
  assert.strictEqual(await m.$eval('#boxBox .sheet', (s) => s.scrollTop), 0, 'rouverte, elle repart du haut');
  const top = await m.$eval('#boxBox .sheet', (s) => s.getBoundingClientRect().top);
  await swipe(150, top + 20, top + 70);
  assert.ok(await seen('boxBox'), 'un petit geste ne ferme pas');
  assert.strictEqual(await m.$eval('#boxBox .sheet', (s) => s.style.transform), '', 'elle revient à sa place');
  await swipe(150, top + 20, top + 220);
  await hidden('boxBox');

  // le fond ; l'écouteur est sur la feuille : sans cela l'iPhone n'envoie aucun clic
  await m.waitForTimeout(100);
  await open('boxBox', 2);
  await m.touchscreen.tap(195, 60);
  await hidden('boxBox');
  assert.doesNotMatch(fs.readFileSync(path.join(repo, 'public/m/core.js'), 'utf8'), /document\.addEventListener\('click'[^\n]*vset/);

  // « Ohm Énergie : ajoutée » a sa ligne, le compteur et ses flèches la leur
  const bar = await m.evaluate(() => {
    const el = document.createElement('div');
    el.className = 'pend';
    el.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff';
    el.innerHTML = '<div class="c-pos"><span class="c-num">Question 1 sur 1</span><span class="c-grow c-cut">Fournisseur au nom bien long (électricité) : ajoutée</span><button type="button" class="c-b text">Annuler</button><button type="button" class="c-ib">‹</button><button type="button" class="c-ib">›</button></div>';
    document.body.append(el);
    const [n, said, undo] = [...el.querySelectorAll('.c-num, .c-cut, .c-b')].map((x) => x.getBoundingClientRect());
    const r = { w: said.width, h: said.height, under: said.top >= n.bottom - 1, right: undo.right > 200, over: document.documentElement.scrollWidth };
    if (!document.body.dataset.keep) el.remove();
    return r;
  });
  assert.ok(bar.under && bar.w > 300 && bar.h < 45 && bar.right && bar.over <= 390, JSON.stringify(bar));

  assert.deepStrictEqual(errors, []);
  await chrome.close();
  console.log('phone sheets: OK');
  process.exit(0);
})().catch((e) => { console.error('ÉCHEC :', e); process.exit(1); });
