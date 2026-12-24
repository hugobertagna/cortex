// La case d'ajout quand minuit passe pendant qu'une phrase attend dedans (public/add-box.js) : « demain » garde le jour
// du moment où il a été écrit, et ce qui part est le jour que la puce montre. L'accueil, ＋ sur le PC, ＋ sur le téléphone,
// dans Chromium, l'horloge de la page avancée. Données inventées. Sauté sans Playwright.
/* global document, openAdd, addOpen */
'use strict';
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');

const day = (n, h = 0, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m); };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; console.log('add midnight: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'midnight-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const due = (name) => { const m = new RegExp(`${name}.*📅 (\\d{4}-\\d\\d-\\d\\d)`).exec(fs.existsSync(path.join(vaultDir, 'Tâches.md')) ? fs.readFileSync(path.join(vaultDir, 'Tâches.md'), 'utf8') : ''); return m && m[1]; };
  const errors = [];
  const pc = { viewport: { width: 1440, height: 900 } };
  const places = {
    accueil: { ctx: pc, url: '/', box: '#dashInput', panel: '#dashAdd', open: async () => {}, shut: async (p) => { await p.mouse.click(1200, 800); }, back: async (p) => { await p.click('#dashInput'); } },
    'ajout du PC': { ctx: pc, url: '/', box: '#addInput', panel: '#addBox', open: (p) => p.evaluate(() => openAdd('task', '')), shut: (p) => p.keyboard.press('Escape'), back: (p) => p.evaluate(() => openAdd('task')) },
    'téléphone': { ctx: { ...pw.devices['iPhone 13'] }, url: '/m.html', box: '#addInput', panel: '#addBox', open: (p) => p.evaluate(() => addOpen()), shut: (p) => p.click('#addClose'), back: (p) => p.evaluate(() => addOpen()) },
  };
  try {
    for (const [name, v] of Object.entries(places)) {
      const ctx = await chrome.newContext({ ...v.ctx, reducedMotion: 'reduce', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
      await browserTrust(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(8000);
      p.on('pageerror', (e) => errors.push(`${name} : ${e.message}`));
      await p.clock.install({ time: day(0, 23, 57) });
      // a slow answer, as on a busy machine: ＋ closes only once it has arrived
      await p.route('**/api/tasks', async (r) => { const a = await r.fetch(); await new Promise((x) => setTimeout(x, 400)); await r.fulfill({ response: a }); });
      await p.goto(srv.url + v.url);
      await p.waitForSelector(name === 'téléphone' ? '#plus' : '#dashInput');
      await p.clock.runFor(1500);
      const id = name.replace(/\W/g, '');
      const chip = () => p.locator(`${v.panel} [data-f=date]`).innerText();
      // added when the page says so: its box emptied, and ＋ closed by itself (the file is written before the page has its answer)
      const send = async (word) => {
        await p.click(`${v.panel} [data-go]`);
        await p.waitForFunction(([s, closes]) => { const b = document.querySelector(s); return !b.value && !b.readOnly && (!closes || !b.getClientRects().length); }, [v.box, v.box === '#addInput']);
        return due(word);
      };
      const short = (n) => day(n).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

      // typed at 23 h 57, sent at 0 h 03
      await v.open(p);
      await p.fill(v.box, `Livre${id} à rendre demain`);
      assert.strictEqual((await chip()).trim(), `Demain, ${short(1)}`, name);
      await p.clock.fastForward(6 * 60e3);
      assert.ok((await chip()).includes(short(1)), `${name} : la puce dit toujours le même jour, pas ${await chip()}`);
      assert.strictEqual(await send(`Livre${id}`), ymd(day(1)), `${name} : le jour montré quand il l'a écrit`);

      // written on the page left open, after midnight: the calendar's tomorrow
      await v.back(p);
      await p.fill(v.box, `Stylo${id} à acheter demain`);
      assert.strictEqual((await chip()).trim(), `Demain, ${short(2)}`, name);
      // left there, the box closed then opened again the next night: still the day it said
      await v.shut(p);
      await p.clock.fastForward(24 * 3600e3);
      await v.back(p);
      assert.match(await chip(), /^\s*Aujourd/, `${name} : rouverte le lendemain`);
      // one more word is not another day
      await p.locator(v.box).press('End'); await p.locator(v.box).pressSequentially(' vite');
      assert.strictEqual(await send(`Stylo${id}`), ymd(day(2)), `${name} : complétée le lendemain`);
      await ctx.close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('add midnight OK');
  } catch (e) { console.error(e, errors); process.exitCode = 1; }
  await chrome.close(); await srv.close();
  setTimeout(() => process.exit(), 500).unref();
})();
