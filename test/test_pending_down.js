// « À valider » quand l'argent ne se lit pas (lib/pending.js, `_tally` de lib/spend-lots.js, GET /api/pending) : le dernier nombre
// connu reste, même après un redémarrage, sinon aucun nombre pour l'argent ; pourquoi, et le bouton qui répare ; le même nombre sur
// le PC et le téléphone, et aucun message ni notification pour ça. Et la pastille à la même place sur les trois onglets d'Argent.
// Fausse banque, faux Mes Dépenses, tout est inventé ; écrans sautés sans Playwright. CORTEX_SHOTS : un dossier pour les captures.
/* global document, window, MutationObserver, pend, goScreen, readPending, loadDay -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'pending-down-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank(['VELTA', 'ORMIN', 'KASTEL', 'DUNOR'].map((shop, i) => op(shop, 11 + 7 * i, ymd(1 + i))));
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  let srv = await start();
  const get = async () => (await fetch(srv.url + '/api/pending')).json();
  // une lecture de Mes Dépenses sert deux minutes : passées
  const later = () => { srv.spending.cache = null; srv.bankBox._forget(); };
  const again = () => { later(); return get(); };
  const { file } = srv.spendLots;
  let browser = null;
  try {
    // un matin férié ou chargé, le rappel du matin est un message lui aussi : éteint, il ne reste que ceux d'une panne
    assert.strictEqual((await fetch(srv.url + '/api/reminders/settings', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{"on":false}' })).status, 200);
    // ---------- jamais su : aucun nombre pour l'argent, et pourquoi ----------
    app.db.down = true;
    let p = await again();
    assert.deepStrictEqual([p.total, p.held, p.down.act, p.down.label], [0, null, 'retry', 'Réessayer']);
    assert.ok(p.down.text.length > 10);

    // ---------- su : il reste ----------
    app.db.down = false;
    srv.actions.propose('c1', { type: 'note', title: 'Fiche' });
    p = await again();
    const n = p.total;
    assert.ok(n >= 2 && !('down' in p) && !('held' in p), JSON.stringify(p));
    app.db.down = true;
    p = await again();
    assert.deepStrictEqual([p.total, p.held], [n, n - 1], 'pas de 11 à 1');
    app.db.down = false;
    bank.state = 'locked';
    p = await again();
    assert.deepStrictEqual([p.total, p.down], [n, { text: 'Ta banque attend ton mot de passe Cortex.', act: 'bank', label: 'Déverrouiller' }]);
    // un Cortex qui redémarre verrouille la banque : le nombre est relu du disque, et lui seul y est
    assert.deepStrictEqual(Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).last).filter((x) => typeof x !== 'number'), []);
    await srv.close();
    srv = await start();
    p = await again();
    assert.deepStrictEqual([p.total, p.held], [n - 1, n - 1], 'redémarré, sans la carte de l\'assistant (en mémoire)');
    bank.state = 'ok';
    p = await again();
    assert.deepStrictEqual([p.total, p.down], [n - 1, undefined], 'réparé : le vrai nombre');
    // clé refusée : elle se change
    const list = srv.spending.list.bind(srv.spending);
    srv.spending.list = async (o) => { const l = await list(o); return { ...l, account: { ...l.account, error: 'Clé refusée', errorCode: 'auth' } }; };
    p = await get();
    assert.deepStrictEqual([p.total, p.down.act, p.down.label], [n - 1, 'money', 'Changer la clé']);
    srv.spending.list = list;
    srv.actions.propose('c1', { type: 'note', title: 'Fiche' });
    await again();

    // ---------- à l'écran ----------
    let pw;
    try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
      if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
      console.log('à valider, en panne : OK (écrans sautés, pas de Chromium)');
      return;
    }
    const errors = [];
    const open = async (phone) => {
      const ctx = await browser.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript(() => { // toute notification, tout message qui passe
        window.told = [];
        window.Notification = class { constructor(t) { window.told.push(t); } static permission = 'granted'; };
        document.addEventListener('DOMContentLoaded', () => { new MutationObserver(() => { const t = document.querySelector('#toast')?.textContent; if (t) window.told.push(t); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
      });
      const m = await ctx.newPage();
      m.setDefaultTimeout(12000);
      m.on('pageerror', (e) => errors.push(e.message));
      await m.goto(`http://localhost:${srv.port}${phone ? '/m.html' : '/'}`, { waitUntil: 'load' });
      return m;
    };
    const snap = async (m, name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `panne-${name}.png`) }); };
    const pc = await open(false);
    const tel = await open(true);
    const badge = (k) => pc.waitForFunction((x) => document.querySelector('#pendingN').textContent === x && document.querySelector('#btnPending').getClientRects().length > 0, String(k)).catch(async () => { throw new Error(`pastille du PC : ${await pc.textContent('#pendingN')} au lieu de ${k}`); });
    const row = (k) => tel.waitForFunction((x) => document.querySelector('[data-pend] .c-num')?.textContent === x, String(k)).catch(async () => { throw new Error(`téléphone : ${await tel.locator('[data-pend]').allInnerTexts()} au lieu de ${k}`); });
    await badge(n); await row(n);

    // la panne dure et tout est relu : la raison reste, et son bouton est le même, pas un autre posé à sa place sous le doigt
    const stays = async (p, sel, read) => assert.ok(await p.evaluate(async ([q, r]) => {
      const b = document.querySelector(q);
      for (let i = 0; i < 3; i++) { await window[r](true); if (!b.isConnected || b.disabled) return false; }
      return true;
    }, [sel, read]), `${sel} : refait ou parti alors que la panne dure`);

    // la pastille : même place dans les trois onglets d'Argent
    await pc.evaluate(() => goScreen('spend'));
    const at = {};
    for (const tab of ['account', 'spend', 'groups']) {
      if (!await pc.isVisible(`#moneyTabs [data-mo="${tab}"]`)) continue;
      await pc.click(`#moneyTabs [data-mo="${tab}"]`);
      await pc.waitForFunction((t) => document.querySelector('#layout').dataset.money === t, tab);
      await badge(n);
      at[tab] = await pc.$eval('#btnPending', (b) => Math.round(b.getBoundingClientRect().right));
    }
    assert.ok(Object.keys(at).length >= 2, JSON.stringify(at));
    const spots = Object.values(at);
    assert.ok(Math.max(...spots) - Math.min(...spots) <= 1, 'la pastille change de place : ' + JSON.stringify(at));

    // Mes Dépenses tombe pendant qu'Argent est ouvert, puis on revient
    app.db.down = true;
    later();
    await pc.click('#moneyTabs [data-mo="account"]');
    await pc.evaluate(() => window.spendReload({ fresh: true }));
    await pc.locator('#spSay [data-sp-do="retry"]').waitFor();
    await stays(pc, '#spSay [data-sp-do="retry"]', 'spendReload');
    await badge(n);
    await pc.evaluate(() => goScreen('pending'));
    await pc.locator('#pvSay [data-pv-fix="retry"]').waitFor();
    await badge(n);
    assert.strictEqual(await pc.textContent('#pvN'), String(n));
    assert.match(await pc.innerText('#pvList [data-k="spend"]'), new RegExp(`^${n - 1} question`));
    await snap(pc, 'pc');
    await tel.evaluate(() => loadDay());
    await row(n);
    const why = await pc.innerText('#pvSay .c-grow');
    assert.ok((await tel.innerText('[data-pend]')).includes(why), 'la même raison');
    await tel.tap('[data-pend]');
    await tel.locator('#pendSay [data-pv-fix="retry"]').waitFor();
    assert.strictEqual(await tel.innerText('#pendSay .c-grow'), why, 'dite une fois, avec les mêmes mots');
    await tel.locator('#pvPile .c-card').getByText('Fiche').first().waitFor(); // d'abord ce qui peut avoir sa réponse
    assert.match(await tel.innerText('#pendKinds'), new RegExp(`Dépenses\\s*${n - 1}`));
    await snap(tel, 'tel');
    await tel.tap('#pendKinds [data-pend-kind="spend"]');
    await tel.locator('#spPile .c-void').waitFor();
    assert.match(await tel.innerText('#spPile .c-void'), new RegExp(`${n - 1} question`));

    await stays(pc, '#pvSay [data-pv-fix="retry"]', 'readPending');
    await stays(tel, '#pendSay [data-pv-fix="retry"]', 'pendLoad');

    // « Réessayer » relit. Mes Dépenses ne revient qu'une fois le bouton touché : revenue avant, n'importe quelle lecture (celle
    // que le PC se promet quand Argent voit la panne) retire la raison et son bouton, à juste titre, et il n'y a plus rien à toucher
    const asked = tel.waitForRequest(/\/api\/bank-cards\?.*fresh=1/);
    await tel.tap('#pendSay [data-pv-fix="retry"]');
    await asked;
    await tel.waitForFunction(() => !pend.loading);
    assert.strictEqual(await tel.innerText('#pendSay .c-grow'), why, 'toujours en panne : toujours dit');
    await pc.route(/\/api\/spending\/lots\?fresh=1/, (r) => { app.db.down = false; later(); return r.continue(); });
    await pc.click('#pvSay [data-pv-fix="retry"]');
    await pc.waitForFunction(() => !document.querySelector('#pvSay').innerHTML);
    await badge(n);
    await tel.evaluate(() => window.pendLoad(true));
    await tel.waitForFunction(() => !document.querySelector('#pendSay').innerHTML);
    await tel.locator('#spPile .c-card').waitFor();

    // la banque verrouillée : le bouton mène au mot de passe
    bank.state = 'locked';
    await pc.evaluate(() => readPending());
    await pc.locator('#pvSay [data-pv-fix="bank"]').waitFor();
    await badge(n);
    await tel.evaluate(() => window.pendLoad(true));
    await tel.tap('#pendSay [data-pv-fix="bank"]');
    await tel.waitForFunction(() => { const b = document.querySelector('#bankBox'); const r = b.getBoundingClientRect(); return !b.hidden && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
    for (const m of [pc, tel]) assert.deepStrictEqual(await m.evaluate(() => window.told), [], 'ni message ni notification');
    assert.deepStrictEqual(errors, []);
  } finally { await browser?.close(); await srv.close(); app.server.close(); app.server.closeAllConnections(); }
  console.log('à valider, en panne : OK');
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
