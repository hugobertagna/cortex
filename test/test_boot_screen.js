// Un écran choisi pendant que la page démarre reste à l'écran : la fin du démarrage ne ramène pas à l'accueil. Le démarrage est
// retenu exprès (la liste des notes n'arrive qu'après le clic), donc sans hasard. Sauté sans Playwright.
/* global screenState, tabState, goScreen, document -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'boot-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('écran choisi au démarrage : sauté (pas de Chromium) OK');
    return;
  }
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Une note.md'), '# Une note\n\nInventée.\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await env.browserTrust(ctx, srv);
  const errors = [];
  let money = 0; // « Argent » dans la barre : demandé même quand l'accueil n'est pas l'écran

  // choose : ce que l'utilisateur fait avant la fin du démarrage → l'écran et la colonne de gauche à la fin
  async function start(choose, hash = '') {
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    money = 0;
    page.on('request', (r) => { if (/\/api\/bank-cards(\?|$)/.test(r.url())) money++; });
    page.on('pageerror', (e) => errors.push(String(e)));
    let release;
    const held = new Promise((r) => { release = r; });
    let asked;
    const waiting = new Promise((r) => { asked = r; });
    await page.route(/\/api\/notes(\?|$)/, async (r) => { asked(); await held; await r.continue(); });
    await page.goto(`http://localhost:${srv.port}/${hash}`);
    await waiting;
    assert.strictEqual(await page.evaluate(() => tabState.ready), false, 'le démarrage attend');
    await choose(page);
    release();
    await page.waitForFunction(() => tabState.ready);
    await page.waitForTimeout(400); // la suite du démarrage n'attend plus rien d'autre
    const got = await page.evaluate(() => ({ name: screenState.name, side: screenState.side, main: document.querySelector('#layout').dataset.main, lit: document.querySelector('[aria-current="page"]')?.id }));
    return { page, got };
  }
  const at = async (want, choose, hash) => { const { page, got } = await start(choose, hash); assert.deepStrictEqual(got, want); assert(money > 0, 'argent pas demandé : ' + want.name); return page; };

  let page = await at({ name: 'today', side: 'files', main: 'empty', lit: 'actHome' }, async () => {});
  await page.close();
  page = await at({ name: 'spend', side: 'files', main: 'spend', lit: 'actSpend' }, (p) => p.evaluate(() => goScreen('spend')));
  await page.click('#actHome'); // l'accueil se charge quand on y va
  await page.locator('#dash').waitFor();
  assert.strictEqual(await page.evaluate(() => screenState.name), 'today');
  await page.close();
  page = await at({ name: 'mails', side: 'mails', main: 'void', lit: 'actMails' }, (p) => p.click('#actMails'));
  await page.close();
  page = await at({ name: 'prefs', side: 'files', main: 'prefs', lit: 'actPrefs' }, (p) => p.click('#actPrefs'));
  await page.close();
  // une note dans l'adresse s'ouvre comme avant
  page = await at({ name: 'notes', side: 'files', main: 'note', lit: 'actNotes' }, async () => {}, '#/' + encodeURI('Une note'));
  await page.close();

  assert.deepStrictEqual(errors, []);
  await browser.close();
  srv.close();
  srv.server.closeAllConnections?.();
  console.log('écran choisi au démarrage OK');
})().catch((e) => { console.error(e); process.exit(1); });
