// « Dis Siri, Cortex » dans Réglages (public/siri-view.js) : la clé montrée une seule fois, les douze étapes, les droits
// d'un iPhone, sur le PC et le téléphone, clair et sombre, dans Chromium. CORTEX_SHOTS = dossier des captures.
'use strict';
/* global document, openPrefs, showRubric -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { html } = require(repo + '/public/siri-view');

// rien de ce qui vient du serveur n'entre comme du HTML
{
  const out = html({ apps: { appel: 'Appel' }, devices: [{ id: '"><img src=x>', name: '<img src=x onerror=1>', first: 1, last: null, money: false, apps: [] }] }, { key: '', name: '"><b>', address: 'https://vm.exemple.ts.net/api/siri/ask', tailnet: true });
  assert.ok(!/<img/.test(out)); assert.strictEqual((out.match(/<ol class="siri-steps">([\s\S]*?)<\/ol>/)[1].match(/<li>/g) || []).length, 12);
  // « next » : la variable, pas le texte de l'étape 1 ; le mode silencieux ; comment finir
  const text = out.replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ');
  assert.match(text, /next avec la variable Suite \. Pas « Texte »/); assert.match(text, /Réponses de Siri[^.]*Privilégier les réponses énoncées/); assert.match(text, /mode silencieux/); assert.match(text, /Dis « merci », ou tais-toi, pour finir/);
  // avant de faire la clé : qui tient l'iPhone verrouillé peut demander, et comment le couper
  const first = html({ apps: {}, devices: [] }, { address: 'https://vm.exemple.ts.net/api/siri/ask', tailnet: true });
  assert.match(first, /quelqu'un d'autre peut demander tes mails et tes notes à Siri[\s\S]*Autoriser Siri à l'état verrouillé[\s\S]*data-siri="create"/);
  assert.ok(!html({ apps: {}, devices: [] }, { address: 'http://localhost:1/api/siri/ask', tailnet: false }).includes('data-siri="create"'), 'pas de clé hors de Tailscale');
}

(async () => {
  let pw; try { pw = require('./browser'); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('siri_page OK (sans navigateur)'); return; }
  const vaultDir = path.join(fs.mkdtempSync(path.join(scratch, 'siri-page-')), 'vault'); fs.mkdirSync(vaultDir, { recursive: true });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  let browser;
  try {
    try { browser = await pw.chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('siri_page OK (sans navigateur)'); return; }
    const bad = [];
    const HOST = 'vm.exemple.ts.net';
    const shot = async (page, name) => { if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `siri-${name}.png`), fullPage: false }); };
    const open = async (opts, url, tailnet) => {
      const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
      await env.browserTrust(ctx, srv);
      if (tailnet) await ctx.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { document.documentElement.dataset.copied = t; } } }); });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => bad.push(e.message));
      page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !/^(?:data|blob):/.test(q.url())) bad.push('hors du serveur : ' + q.url()); });
      // la page se croit à son adresse Tailscale : la seule où une clé se fait
      if (tailnet) await page.route('**/siri-view.js', async (r) => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()).replace("root.location?.origin || ''", `'https://${HOST}'`) }); });
      await page.goto(srv.url + url);
      return page;
    };
    const siri = require(repo + '/lib/siri');
    assert.strictEqual(Object.keys(siri.APPS).length, 4);

    // le PC, à localhost : pas de clé, on dit où aller
    let page = await open({ viewport: { width: 1280, height: 860 } }, '/', false);
    await page.waitForFunction(() => typeof openPrefs === 'function' && document.querySelector('#prefsNav'));
    await page.evaluate(() => openPrefs('ai', { to: '#prefsSiri' }));
    await page.waitForSelector('#prefsSiri:not([hidden]) h2');
    assert.match(await page.textContent('#prefsSiri'), /\.ts\.net/); assert.strictEqual(await page.locator('#prefsSiri [data-siri=create]').count(), 0);
    await page.context().close();

    // le téléphone : une clé, copiée, puis oubliée
    for (const colorScheme of ['light', 'dark']) {
      page = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme }, '/m.html', true);
      await page.click('#more'); await page.click('#siriBtn');
      await page.fill('[name=siriName]', 'iPhone <b>inventé</b>'); await page.click('[data-siri=create]');
      const key = await page.textContent('[data-siri-text=key]');
      assert.match(key, /^Bearer [\w-]{43}$/);
      assert.strictEqual(await page.locator('.siri-steps').first().locator('> li').count(), 12);
      assert.strictEqual(await page.textContent('[data-siri-text=address]'), `https://${HOST}/api/siri/ask`);
      await page.click('[data-siri=copy-key]'); assert.strictEqual(await page.evaluate(() => { const d = document.documentElement.dataset; const t = d.copied; delete d.copied; return t; }), key);
      await shot(page, `cle-${colorScheme}`);
      assert.strictEqual(await page.evaluate(() => { const el = document.querySelector('#siriBox .scr'); return el.scrollWidth <= el.clientWidth; }), true, 'rien ne dépasse');
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('#siriBody .c-b')].every((x) => !x.offsetHeight || x.offsetHeight >= 44)), 'boutons pour le doigt');
      // ce que cet iPhone peut faire
      const dev = page.locator('.siri-dev').first();
      await dev.locator('summary').click(); await dev.locator('[data-siri-app=trajet]').check(); await dev.locator('[data-siri-money]').check();
      const list = async () => (await (await fetch(srv.url + '/api/siri')).json()).devices;
      await page.waitForFunction(() => document.querySelector('[data-siri-app=trajet]').checked);
      for (let i = 0; i < 50 && !(await list())[0].money; i++) await new Promise((r) => { setTimeout(r, 50); });
      assert.deepStrictEqual([(await list())[0].apps, (await list())[0].money, (await list())[0].name], [['trajet'], true, 'iPhone <b>inventé</b>']);
      await shot(page, `droits-${colorScheme}`);
      await page.click('#siriBack'); assert.ok(!(await page.content()).includes(key), 'la clé ne reste pas');
      await page.click('#siriBtn'); assert.match(await page.textContent('#siriBody'), /plus affichée/);
      page.on('dialog', (d) => d.accept());
      await page.click('[data-siri=remove]'); await page.waitForFunction(() => !document.querySelector('.siri-dev')); assert.strictEqual((await list()).length, 0);
      await page.context().close();
    }
    // le PC, par son adresse Tailscale : la clé s'efface en changeant de rubrique
    page = await open({ viewport: { width: 1280, height: 860 } }, '/', true);
    await page.waitForFunction(() => typeof openPrefs === 'function' && document.querySelector('#prefsNav'));
    await page.evaluate(() => openPrefs('ai', { to: '#prefsSiri' })); await page.click('#prefsSiri [data-siri=create]');
    const key = await page.textContent('#prefsSiri [data-siri-text=key]'); assert.match(key, /^Bearer /); await page.locator('#prefsSiri').scrollIntoViewIfNeeded(); await shot(page, 'pc');
    await page.evaluate(() => showRubric('look')); assert.ok(!(await page.content()).includes(key));
    await page.context().close();
    assert.deepStrictEqual(bad, []);
    console.log('siri_page OK');
  } finally { await browser?.close(); srv.close(); srv.server.closeAllConnections?.(); }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
