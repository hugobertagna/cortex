// La première ouverture (public/welcome.js) : trois choix tant que Cortex est vide, sur le PC et le téléphone ; passés ou
// choisis, ils ne reviennent pas ; jamais chez quelqu'un qui a déjà une note, un compte ou un rendez-vous. L'assistant du
// téléphone dit avant la question qu'il lui faut un compte Claude. CORTEX_SHOTS = dossier des captures.
/* global document, innerWidth -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { prepareFolder } = require(repo + '/lib/start-folder');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('première ouverture : page sautée, ' + why);
};
(async () => {
  let engine = null;
  require(repo + '/lib/ai-claude').status = async () => ({ installed: true, loggedIn: engine === 'account', never: engine !== 'account' });
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  const root = fs.mkdtempSync(path.join(scratch, 'ouverture-'));
  prepareFolder(root, { root: repo, full: true });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const fresh = async () => (await (await fetch(srv.url + '/api/dashboard?days=7', { headers: { 'X-Cortex': '1' } })).json()).fresh;
  let chrome;
  try {
    assert.strictEqual(await fresh(), true, 'un dossier de notes tout neuf');
    // de l'argent branché, même sans une note : ce n'est plus un début, rien ne passe devant « À valider »
    const post = (p, body) => fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const { id } = await post('/api/groups/new', { name: 'Voyage', people: ['Camille'] });
    assert.strictEqual(await fresh(), false, 'un groupe');
    await post('/api/groups/remove', { id });
    assert.strictEqual(await fresh(), true);
    let pw;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
    const errors = [];
    const open = async (phone, theme) => {
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), colorScheme: theme, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((t) => localStorage.setItem('cortexTheme', t), theme);
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
      return page;
    };
    const shot = (page, name) => process.env.CORTEX_SHOTS && page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') });
    const ways = (page) => page.$$eval('#welcome [data-w]', (l) => l.map((b) => b.dataset.w));
    for (const theme of ['light', 'dark']) {
      // ---------- le PC ----------
      let page = await open(false, theme);
      await page.waitForSelector('#welcome:not([hidden])');
      assert.deepStrictEqual(await ways(page), ['add', 'accounts', 'folders', 'skip']);
      await shot(page, 'ouverture-pc-' + theme);
      if (theme === 'light') {
        await page.click('#welcome [data-w="add"]');
        assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'dashInput');
      } else { await page.click('#welcome [data-w="accounts"]'); await page.waitForSelector('.prefs-page[data-rub="mail"]', { state: 'visible' }); }
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#dashWeek [data-open-day]');
      assert.strictEqual(await page.isVisible('#welcome'), false, 'choisi : ne revient pas');
      // « argent » dans Ctrl+P, rien de branché : ce qui se branche
      await page.keyboard.press('Control+p');
      await page.fill('#switcherInput', 'argent');
      await page.locator('#switcherList').getByText('Argent', { exact: true }).click();
      await page.waitForSelector('.prefs-page[data-rub="money"]', { state: 'visible' });
      await page.context().close();
      // ---------- le téléphone ----------
      page = await open(true, theme);
      await page.waitForSelector('#welcome');
      assert.deepStrictEqual(await ways(page), ['add', 'accounts', 'notes', 'skip']);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rien ne dépasse');
      assert.ok(await page.$$eval('#welcome button', (b) => b.every((x) => x.getBoundingClientRect().height >= 44)), 'des cibles du doigt');
      await shot(page, 'ouverture-tel-' + theme);
      // rien de branché : pas d'onglet « Argent » qui ne mène à rien, ⋯ dit quoi brancher
      assert.strictEqual(await page.isVisible('#moneyTab'), false);
      await page.click('#welcome [data-w="skip"]');
      await page.waitForSelector('.dayvoid [data-full]');
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.dayvoid');
      assert.strictEqual(await page.$('#welcome'), null, 'passé : ne revient pas');
      await page.click('#more');
      await page.waitForSelector('#moneyWire');
      await shot(page, 'reglages-tel-' + theme);
      await page.goBack();
      // sans compte Claude : dit avant la question, sans exemple qui échouerait
      await page.click('#chatTab');
      await page.waitForSelector('#log .c-void');
      assert.match(await page.innerText('#log'), /compte Claude/);
      assert.strictEqual(await page.$('#log [data-q]'), null);
      await shot(page, 'sans-claude-tel-' + theme);
      await page.context().close();
    }
    engine = 'account';
    let page = await open(true, 'light');
    const asked = page.waitForResponse('**/api/ai/status');
    await page.click('#chatTab');
    await asked;
    await page.waitForTimeout(200);
    assert.ok(await page.isVisible('#log [data-q]'), 'avec un compte : ses exemples');
    await page.context().close();
    // un groupe suffit : l'onglet est là
    const made = await fetch(srv.url + '/api/groups/new', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Voyage', people: ['Camille'] }) });
    assert.ok(made.ok, await made.text());
    page = await open(true, 'light');
    await page.waitForSelector('#moneyTab');
    await page.context().close();
    // ---------- une seule note à lui : jamais l'écran des débuts, même sur un appareil neuf ----------
    fs.writeFileSync(path.join(root, 'Courses.md'), '# Courses\n');
    for (let i = 0; i < 100 && await fresh(); i++) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(await fresh(), false);
    page = await open(false, 'light');
    await page.waitForSelector('#dashWeek [data-open-day]');
    assert.strictEqual(await page.isVisible('#welcome'), false);
    assert.deepStrictEqual(errors, []);
    console.log('première ouverture : OK');
  } finally { await chrome?.close(); await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
