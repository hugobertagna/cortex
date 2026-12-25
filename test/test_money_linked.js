// Argent quand rien n'est relié (lib/money-linked.js, GET /api/spending/linked, public/money-linked.js) : le téléphone cache son onglet
// « Argent », les deux écrans cachent « Groupes » ; ⋯ dit quoi brancher, « Groupes » s'ouvre encore de là, et tout revient dès que quelque
// chose est relié.
// Ce qui ne se lit pas compte comme relié. Tout est inventé ; les écrans sont sautés sans Playwright.
/* global document, window, goScreen -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'linked-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai

(async () => {
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  let bankState = { installed: false, state: 'absent' };
  const bank = { status: async () => { if (bankState instanceof Error) throw bankState; return bankState; }, operations: async () => [], waiting: async () => [], refresh: async () => {} };
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const at = `http://localhost:${srv.port}`;
  const linked = async () => (await (await fetch(at + '/api/spending/linked')).json()).linked;
  const errors = [];
  let browser = null;
  try {
    // ---------- la réponse ----------
    assert.strictEqual(await linked(), false, 'rien');
    for (const [state, want] of [['new', false], ['unlinked', false], ['ok', true], ['renew', true], ['expired', true], ['locked', true], ['down', true]]) {
      bankState = { installed: true, state };
      assert.strictEqual(await linked(), want, 'banque : ' + state);
    }
    bankState = new Error('illisible');
    assert.strictEqual(await linked(), true, 'un doute ne cache rien');
    bankState = { installed: false, state: 'absent' };
    const { status } = srv.groups.tricount;
    srv.groups.tricount.status = () => ({ lists: [{ id: 'T' }] });
    assert.strictEqual(await linked(), true, 'un tricount');
    srv.groups.tricount.status = status;
    const { any } = srv.groups;
    srv.groups.any = async () => { throw new Error('illisible'); };
    assert.strictEqual(await linked(), true, 'groupes illisibles');
    srv.groups.any = any;
    assert.strictEqual(await linked(), false);

    // ---------- les écrans ----------
    let pw;
    try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
      if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
      console.log('argent, rien de relié : OK (écrans sautés, pas de Chromium)');
      return;
    }
    const open = async (phone) => {
      const ctx = await browser.newContext(phone ? { ...pw.devices['iPhone 13'], reducedMotion: 'reduce' } : { viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(10000);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
      return p;
    };
    const m = await open(true);
    const tabs = () => m.$$eval('#tabs button:not([hidden])', (l) => l.map((b) => b.id));
    const wide = () => m.$eval('#tabs', (el) => { const l = [...el.querySelectorAll('button:not([hidden])')].map((b) => b.getBoundingClientRect()); return Math.round(l.at(-1).right - l[0].left); });
    await m.waitForSelector('#moneyTab', { state: 'hidden' });
    assert.deepStrictEqual(await tabs(), ['today', 'mailsTab', 'notesBtn', 'chatTab']);
    const four = await wide();
    // rechargée : l'onglet ne se montre pas pour repartir
    await m.route('**/api/spending/linked', () => {});
    await m.reload({ waitUntil: 'load' });
    assert.ok(!await m.isVisible('#moneyTab'), 'retenu');
    await m.unroute('**/api/spending/linked');
    await m.reload({ waitUntil: 'load' });
    // ⋯ : une seule ligne, elle mène où ça se branche ; de là, un groupe se fait sans rien brancher
    await m.click('#more');
    assert.strictEqual(await m.locator('#moreBox button:visible:has(b:text-is("Argent"))').count(), 1);
    await m.click('#moneyWire');
    await m.waitForSelector('.prefs-page[data-rub="money"]', { state: 'visible' });
    await m.click('#prefsGroups button');
    await m.waitForSelector('#moGroups .gp');
    // à l'écran, son onglet se montre
    await m.goto(at + '/m.html', { waitUntil: 'load' });
    await m.evaluate(() => goScreen('account'));
    await m.waitForSelector('#account:not([hidden])');
    assert.ok(await m.isVisible('#moneyTab'));
    assert.ok(!await m.isVisible('#acTabGroups'));
    await m.click('#acPlus');
    await m.click('#acMoreList .act:has-text("Groupes")');
    await m.waitForSelector('#acGroups .gp');
    assert.ok(await m.isVisible('#acTabGroups'), 'à l\'écran, son onglet le dit');
    await m.click('#today');
    await m.waitForSelector('#moneyTab', { state: 'hidden' });

    const pc = await open(false);
    await pc.waitForFunction(() => typeof window.goScreen === 'function' && document.querySelector('#vaultName').textContent);
    assert.ok(!await pc.isVisible('#actSpend'));
    await pc.evaluate(() => goScreen('spend'));
    await pc.waitForSelector('#moTabGroups', { state: 'hidden' });
    await pc.click('#acPlus');
    await pc.click('#frameMenu [role^="menuitem"]:has-text("Groupes")');
    await pc.waitForSelector('#moGroups .gp');
    assert.ok(await pc.isVisible('#moTabGroups'));
    for (const next of ['pending', 'today']) { // quitté, par où que ce soit : il s'en va
      await pc.evaluate(() => goScreen('spend'));
      await pc.waitForSelector('#actSpend', { state: 'visible' });
      await pc.evaluate((x) => goScreen(x), next);
      await pc.waitForSelector('#actSpend', { state: 'hidden' });
    }

    // un groupe créé : tout revient, sans recharger, et y reste
    const r = await fetch(at + '/api/groups/new', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ name: 'Cabane', people: ['Ana'] }) });
    assert.strictEqual(r.status, 200, await r.text());
    await m.waitForSelector('#moneyTab', { state: 'visible' });
    await pc.waitForSelector('#actSpend', { state: 'visible' });
    assert.strictEqual(await m.$eval('#moneyWire', (b) => b.hidden), true, 'plus rien à brancher');
    assert.strictEqual(await wide(), four, 'quatre ou cinq onglets, toute la largeur');
    // rien qu'un groupe : lui d'abord, sur les deux écrans ; brancher le reste est proposé à côté, avec les mêmes mots et le même bouton
    await m.click('#moneyTab');
    await m.waitForSelector('#acTabGroups', { state: 'visible' });
    await pc.click('#actSpend');
    await pc.waitForSelector('#moTabGroups', { state: 'visible' });
    const offer = {};
    for (const [who, p, tabs, groups, mine] of [['PC', pc, '#moneyTabs', '#moGroups', '#spPile'], ['téléphone', m, '#acTabs', '#acGroups', '#acList']]) {
      await p.locator(`${tabs} [data-mo="groups"][aria-selected="true"]`).waitFor();
      await p.locator(groups).getByText('Cabane').first().waitFor();
      await p.click(`${tabs} [data-mo="account"]`);
      await p.locator(`${mine} .c-void button`).waitFor();
      assert.strictEqual(await p.locator(`${mine} .c-void button`).count(), 1, who);
      offer[who] = await p.innerText(`${mine} .c-void`);
    }
    assert.strictEqual(offer.PC, offer['téléphone']);
    assert.match(offer.PC, /Tes groupes marchent sans\.\s+Choisir quoi brancher/);
    await pc.click('#spPile .c-void button');
    await pc.waitForSelector('#accSpend *', { state: 'visible' });
    await pc.evaluate(() => window.openPrefs('money'));
    await pc.waitForSelector('#accSpend *');
    assert.strictEqual(await pc.isVisible('#prefsGroups'), false, 'l\'écran Argent est là : pas un deuxième chemin');
    // une réponse perdue ne cache rien
    await m.route('**/api/spending/linked', (x) => x.abort());
    await m.reload({ waitUntil: 'load' });
    await m.waitForTimeout(300);
    assert.ok(await m.isVisible('#moneyTab'));
    assert.deepStrictEqual(errors, []);
  } finally { await browser?.close(); await srv.close(); }
  console.log('argent, rien de relié : OK');
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
