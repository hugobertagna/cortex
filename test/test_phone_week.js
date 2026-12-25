// Le bilan d'une semaine sur le téléphone (public/m/week.js) : la semaine d'avant, « Copier », « Demander », « Enregistrer »
// une seule fois. Vrai serveur, notes inventées, Chromium en iPhone 13 (sauté sans Playwright, échec avec
// CORTEX_TEST_BROWSER=1). Le contenu du bilan : test_weekly. CORTEX_SHOTS : un dossier pour les captures.
/* global document, window, innerWidth -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const T = require(repo + '/public/task-parse');
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };

(async () => {
  let chrome;
  let pw;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
    console.log('phone week: sauté (pas de navigateur)');
    process.exit(0);
  }
  const dir = fs.mkdtempSync(path.join(scratch, 'phoneweek-'));
  // une tâche cochée et une en retard, la semaine d'avant
  const now = new Date();
  const monday = T.addDays(now, -((now.getDay() + 6) % 7));
  const last = T.ymd(T.addDays(monday, -6)); // le mardi de la semaine d'avant
  w(path.join(dir, 'Tâches.md'), `# Tâches\n\n- [x] Rendre les clés ✅ ${last}\n- [ ] Trier les photos 📅 ${last}\n`);
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: dir, port: 0, log: () => {} });
  const saved = () => { try { return fs.readdirSync(path.join(dir, 'Journal', 'Bilans')); } catch { return []; } };
  const errors = [];
  const wrong = [];
  for (const [colorScheme, width, height] of [['light', 390, 844], ['dark', 390, 844], ['light', 320, 568], ['dark', 260, 563]]) { // 260 : « aA » de Safari à 150 %
    fs.rmSync(path.join(dir, 'Journal'), { recursive: true, force: true });
    for (const id of [...srv.vault.notes.keys()]) if (id.startsWith('Journal/')) srv.vault.notes.delete(id);
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    let sent = 0;
    m.on('request', (q) => { if (q.url().endsWith('/api/actions/note')) sent++; });
    await m.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied = t; } } }); });
    await m.goto(srv.url + '/m.html');
    await m.waitForSelector('#more:not([hidden])');
    const ready = () => m.waitForSelector('#weekSave:enabled');
    const open = async () => { await m.click('#more'); await m.click('#monthBtn'); await m.click('#monthBox [data-weekly]'); await m.waitForSelector('#weekBox:not([hidden])'); await ready(); };
    await open();
    // le lundi matin, c'est déjà la semaine d'avant qui s'ouvre
    if (!/Rendre les clés/.test(await m.innerText('#weekIn'))) {
      assert.strictEqual(await m.isDisabled('#weekNext'), true, 'pas de semaine à venir');
      await m.click('#weekPrev');
      await m.waitForFunction(() => /Rendre les clés/.test(document.querySelector('#weekIn').innerText));
      await ready();
      assert.strictEqual(await m.isDisabled('#weekNext'), false);
    }
    if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `bilan-${colorScheme}-${width}.png`) });
    for (const x of await m.evaluate(() => [...document.querySelectorAll('#weekBox button')].map((b) => [b.id, b.getBoundingClientRect()]).filter(([, r]) => r.width < 43.5 || r.height < 43.5 || r.right > innerWidth).map(([n]) => n)
      .concat([document.documentElement, ...document.querySelectorAll('#weekBox, #weekBox *')].some((x) => x.scrollWidth > x.clientWidth) ? ['dépasse'] : []))) wrong.push(`${colorScheme} ${width} : ${x}`);
    await m.click('#weekCopy');
    assert.match(await m.evaluate(() => window.copied), /^# Bilan[\s\S]*Rendre les clés/);
    // « Demander » : la question, sans aucun titre du bilan ; l'assistant n'est pas branché ici, rien ne part
    await m.evaluate(() => { window.asked = null; window.send = async (t) => { window.asked = t; }; });
    await m.click('#weekAsk');
    await m.waitForFunction(() => window.asked);
    const asked = await m.evaluate(() => window.asked);
    assert.match(asked, /weekly_review/); assert.ok(!/Rendre les clés|Trier les photos/.test(asked));
    assert.strictEqual(await m.isVisible('#weekBox'), false);
    // enregistrer : deux touchers, une note, ouverte ensuite
    await m.click('#today');
    await open();
    const label = await m.innerText('#weekLabel');
    if (!/Rendre les clés/.test(await m.innerText('#weekIn'))) { await m.click('#weekPrev'); await m.waitForFunction((l) => document.querySelector('#weekLabel').innerText !== l, label); await ready(); }
    assert.deepStrictEqual(saved(), [], 'rien sans toucher « Enregistrer »');
    await m.evaluate(() => { const b = document.querySelector('#weekSave'); b.click(); b.click(); });
    await m.waitForFunction(() => /^Bilan/.test(document.querySelector('#ntitle').textContent) && /Rendre les clés/.test(document.querySelector('#nbody').innerText));
    assert.deepStrictEqual([sent, saved().length], [1, 1]);
    // déjà enregistré : c'est dit avant
    await m.click('#nback'); await m.click('#today'); await open();
    if (await m.innerText('#weekLabel') === label && !/Rendre les clés/.test(await m.innerText('#weekIn'))) { await m.click('#weekPrev'); await m.waitForFunction((l) => document.querySelector('#weekLabel').innerText !== l, label); await ready(); }
    assert.match(await m.innerText('#weekIn'), /déjà enregistré/);
    // Retour ferme le bilan, puis « Mois et bilan »
    await m.goBack(); await m.waitForSelector('#weekBox', { state: 'hidden' });
    assert.ok(await m.isVisible('#monthBox'));
    // réseau coupé : dit, et Réessayer
    await m.route('**/api/weekly/card', (x) => x.abort());
    await m.click('#monthBox [data-weekly]'); await m.waitForSelector('#weekIn [data-wretry]');
    await m.unroute('**/api/weekly/card');
    await m.click('#weekIn [data-wretry]'); await ready();
    await ctx.close();
  }
  await chrome.close();
  assert.deepStrictEqual([wrong, errors], [[], []]);
  console.log('phone week: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
