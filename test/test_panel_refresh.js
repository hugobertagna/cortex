// Les panneaux de la note (rétroliens, liens sortants, propriétés) sont rafraîchis quand un autre fichier change. Si
// une autre note est ouverte pendant la demande, la réponse ne doit pas lui être appliquée. La demande est retenue
// exprès : rien ne dépend de la vitesse du PC.
'use strict';
/* global window, document, state, tabState, openNote, refreshCurrentMeta -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('panneaux de la note : OK (navigateur sauté : ' + why + ')');
};

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'panels-'));
  const note = (name, text) => fs.writeFileSync(path.join(vaultDir, name + '.md'), text);
  note('Alpha', 'Voir [[Delta]].\n');
  note('Bravo', 'Voir [[Charlie]].\n');
  note('Charlie', 'Charlie.\n');
  note('Delta', 'Delta.\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  try {
    const ctx = await chrome.newContext();
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(() => { localStorage.setItem('cortex.graph3d', 'false'); });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${srv.port}/`);
    await page.waitForFunction(() => typeof tabState !== 'undefined' && tabState.ready);
    const links = () => page.$$eval('#outlinks .item', (l) => l.map((x) => x.textContent));
    const shown = () => page.evaluate(() => [state.current.id, state.current.data.id]);

    await page.evaluate(() => openNote('Alpha'));
    assert.deepStrictEqual(await links(), ['Delta']);

    // the refresh of Alpha is held back, Bravo is opened, then the answer for Alpha comes
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let asked;
    const seen = new Promise((resolve) => { asked = resolve; });
    await page.route(/\/api\/note\?id=Alpha$/, async (r) => { asked(); await held; await r.continue(); });
    await page.evaluate(() => { window.refreshed = refreshCurrentMeta(); });
    await seen;
    await page.evaluate(() => openNote('Bravo'));
    release();
    await page.evaluate(() => window.refreshed);
    assert.deepStrictEqual(await shown(), ['Bravo', 'Bravo'], 'la note ouverte garde ses données');
    assert.deepStrictEqual(await links(), ['Charlie'], 'et ses liens à l\'écran');

    // the note that stays open is still refreshed
    note('Echo', 'Retour vers [[Bravo]].\n');
    await page.waitForFunction(() => document.querySelector('#blCount').textContent === '1');
    await page.evaluate(() => refreshCurrentMeta());
    assert.deepStrictEqual(await shown(), ['Bravo', 'Bravo']);
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); }
  console.log('panneaux de la note : OK');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
