/* global document, window, innerWidth, moreOpen, openPrefs */
// « Payé par un ami : compter ma part quand je rembourse » à l'écran (PC et iPhone) : l'interrupteur, les cartes qui se taisent et
// reviennent, la part réglée sans virement dite une fois. Faux Tricount, faux Mes Dépenses, aucune banque. Données inventées.
const [repo, scratch] = require('./env').args;
const { browserTrust } = require('./env');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { fake, URL_OK } = require('./fakes/tricount');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');

(async () => {
  let pw;
  let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('ma part au remboursement, écrans : sautés (pas de Chromium)');
    process.exit(0);
  }
  const tri = await fake();
  const base = fs.mkdtempSync(path.join(scratch, 'part-page-'));
  process.env.CORTEX_DATA_DIR = path.join(base, 'data');
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const day = new Date().toLocaleDateString('sv-SE');
  const reg = tri.st.registry;
  const row = (uuid) => reg.all_registry_entry.find((x) => x.RegistryEntry.uuid === uuid);
  reg.title = 'Week-end <img src=x onerror="window.piege=1">';
  reg.all_registry_entry = [row('e-courses'), row('e-pizza')]; // Bob a payé 30, ta part 10 ; tu as payé 20, sa part 10 : quittes, sans virement
  for (const e of reg.all_registry_entry) e.RegistryEntry.date = `${day} 12:00:00.000000`;
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir);
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const errors = [];
  try {
    const { id } = await srv.tricountCards.tricount.add(URL_OK, { click: true });
    srv.tricountCards.tricount.choose(id, 'm-moi');
    for (const phone of [false, true]) {
      srv.accounts._setSetting('tricountPart', null);
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }), colorScheme: phone ? 'light' : 'dark', reducedMotion: 'reduce' });
      await browserTrust(ctx, srv);
      const m = await ctx.newPage();
      m.setDefaultTimeout(20000);
      m.on('pageerror', (e) => errors.push(e.message));
      const shot = async (name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `quand-${phone ? 'tel' : 'pc'}-${name}.png`) }); };
      const flat = async (what) => assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${what} : rien ne déborde`);
      const cards = async () => { const t = await srv.tricountCards.list({ fresh: true, all: true }); return [...t.cards, ...t.likely, ...t.apart].filter((c) => c.owed).length; };
      const at = async (where) => {
        await m.goto(srv.url + (phone ? '/m.html' : ''), { waitUntil: 'load' });
        if (where === 'reglages') { if (phone) await m.evaluate(() => moreOpen()); else await m.evaluate(() => openPrefs('money')); } else if (phone) await m.click('[data-pend]'); else await m.click('#actSpend');
      };
      const box = phone ? '#moreTriPart' : '#prefsTriPart';
      const sw = m.locator(`${box} [data-tp-on]`);
      const set = async (on) => {
        await at('reglages');
        await sw.waitFor();
        await m.waitForFunction((b) => !document.querySelector(b + ' [data-tp-on]').disabled, box);
        assert.strictEqual(await sw.isChecked(), !on);
        await sw.scrollIntoViewIfNeeded();
        await sw.click();
        await m.waitForFunction(([b, v]) => /reviennent/.test(document.querySelector(b + ' [data-tp-wait]').textContent) === v, [box, on]);
      };
      assert.strictEqual(await cards(), 1, 'de base, sa part est proposée');
      await set(true);
      assert.match(await m.locator(`${box} [data-tp-wait]`).textContent(), /1 dépense payée par un ami ne demande plus rien \(ta part : 10,00\s€\)/);
      await shot('reglage');
      await flat('réglage');
      assert.strictEqual(await cards(), 0);

      await at('valider');
      const note = m.locator(phone ? '#pendPart' : '#spPart');
      await note.locator('[data-tp-done]').waitFor();
      assert.match(await note.textContent(), /10,00\s€ de ta part, comptés nulle part/);
      await shot('nulle-part');
      await flat('nulle part');
      await note.locator('[data-tp-done]').click();
      await note.locator('[data-tp-done]').waitFor({ state: 'detached' });

      await set(false);
      assert.strictEqual(await cards(), 1, 'changer d\'avis rend la carte');
      assert.strictEqual(await m.evaluate(() => window.piege), undefined);
      await ctx.close();
    }
    assert.deepStrictEqual([errors, app.db.expenses.length], [[], 0], 'rien envoyé');
    console.log('ma part au remboursement, écrans : OK');
  } finally {
    await chrome.close();
    srv.close();
    srv.server.closeAllConnections?.();
    tri.server.close();
    app.server.close();
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
