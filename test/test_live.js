// Le flux des mises à jour en direct (public/live.js) quand le serveur redémarre derrière un relais https qui rend 502 : la
// page se rebranche, relit ce qu'elle a manqué, reçoit de nouveau les événements, et ce qui est en train d'être tapé reste.
// Une session finie ne boucle pas. Sans le flux, un envoi ou une dépense changée se voit quand même dans le mois.
// PC et téléphone, dans Chromium ; faux Mes Dépenses, fausse banque, tout est inventé ; sauté sans Playwright.
/* global document, goScreen, openNote, ac, acDraw -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'live-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const expense = (id, desc, amount) => ({ id, desc, note: '', amount, category: 'Alimentation', date: today, myShare: null, sharedWith: '', eventId: null });

// Le relais https devant le serveur : 502 tant que rien ne tourne derrière ; il porte le secret de ce lancement.
function relay() {
  const r = { to: null, noStream: false, signedOut: false, asked: [] };
  r.server = http.createServer((req, res) => {
    r.asked.push(req.url.split('?')[0]);
    if (!r.to || (r.noStream && req.url === '/api/events')) { res.writeHead(502, { 'Content-Type': 'text/html' }); res.end('<h1>502 Bad Gateway</h1>'); return; }
    const headers = { ...req.headers, host: `localhost:${r.to.port}`, ...(r.signedOut ? {} : { 'x-cortex-token': r.to.token }) };
    delete headers.origin;
    delete headers.referer;
    const up = http.request({ host: '127.0.0.1', port: r.to.port, method: req.method, path: req.url, headers }, (a) => {
      res.writeHead(a.statusCode, a.headers);
      a.on('error', () => res.destroy());
      a.on('close', () => { if (!a.complete) res.destroy(); });
      a.pipe(res);
    });
    up.on('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(502); res.end(); } });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  r.count = (p) => r.asked.filter((x) => x === p).length;
  return new Promise((ok) => { r.server.listen(0, '127.0.0.1', () => { r.url = `http://127.0.0.1:${r.server.address().port}`; ok(r); }); });
}

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('flux en direct : sauté (pas de Chromium) OK');
    return;
  }
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Idées.md'), '# Idées\n\nUne première ligne.\n');
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const { db } = app;
  const bank = fakeBank([]);
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const gate = await relay();
  let srv = null;
  const up = async () => { srv = await start(); gate.to = { port: srv.port, token: srv.token }; };
  const down = async () => { gate.to = null; await srv.close(); srv.server.closeAllConnections(); };
  const shot = async (page, name) => { if (process.env.CORTEX_SHOTS) { fs.mkdirSync(process.env.CORTEX_SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); } };
  const reset = async (who) => {
    Object.assign(gate, { noStream: false, signedOut: false });
    Object.assign(db, { expenses: [expense('e1', 'Courses', 100)], refs: {}, shops: [{ word: 'tepal', name: 'Tepal', category: 'Alimentation' }], seen: [] });
    bank.list = [op('TEPAL', 23, today, { ref: who + 1 }), op('TEPAL', 8, today, { ref: who + 2 })];
    srv.spending.cache = null;
    srv.bankBox._forget();
  };
  const errors = [];
  async function open(phone, before = () => {}) {
    const ctx = await browser.newContext(phone ? { ...pw.devices['iPhone 13'] } : { viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    await before(page);
    await page.goto(gate.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    return page;
  }
  // ce que chaque page montre : le bandeau, le total du mois, « Ajouter » de la première ligne, une dépense de l'autre onglet
  const PC = {
    name: 'PC', live: '#sbLive', add: '#spList [data-ac-add]', tab: (t) => `#moneyTabs [data-mo="${t}"]`,
    go: (page) => page.waitForFunction(() => {
      const seen = () => Boolean(document.querySelector('#acSum b')?.getClientRects().length);
      if (!seen()) goScreen('spend');
      return seen();
    }, null, { polling: 300 }),
    total: (page, t) => page.waitForFunction((x) => document.querySelector('#acSum b')?.textContent.includes(x), t),
  };
  const PHONE = {
    name: 'téléphone', live: '#live', add: '#acList [data-ac-add]', tab: (t) => `#acTabs [data-mo="${t}"]`,
    go: async (page) => { await page.click('#moneyTab'); await page.waitForSelector('#acHead b'); },
    total: (page, t) => page.waitForFunction((x) => document.querySelector('#acHead b')?.textContent.includes(x), t),
  };

  try {
    for (const V of [PC, PHONE]) {
      const phone = V === PHONE;
      await up();
      const who = phone ? 'tel' : 'pc';
      await reset(who);

      // ---------- changé pendant que la page s'ouvre : elle a déjà lu, son flux n'est pas encore branché ----------
      let plug;
      const late = new Promise((r) => { plug = r; });
      const early = await open(phone, (p) => p.route('**/api/events', async (r) => { await late; await r.continue(); }));
      const list = phone ? '#day' : '#tree';
      await early.waitForFunction(([s, t]) => document.querySelector(s).textContent.includes(t), [list, phone ? 'Rien de prévu' : 'Idées']);
      const told = phone ? 'Rendre le livre' : 'Venue tôt';
      fs.writeFileSync(path.join(vaultDir, `${phone ? 'Tâches' : told}.md`), phone ? `- [ ] ${told} 📅 ${today}\n` : `# ${told}\n`);
      for (let i = 0; i < 200 && !srv.vault.notes.has(phone ? 'Tâches' : told); i++) await wait(50);
      assert.ok(!(await early.textContent(list)).includes(told), 'annoncé avant que la page écoute');
      plug();
      await early.waitForFunction(([s, t]) => document.querySelector(s).textContent.includes(t), [list, told]);
      await early.context().close();

      const page = await open(phone);
      await V.go(page);
      await V.total(page, '100');
      assert.strictEqual(await page.locator(V.live).innerText(), '', 'branché : rien à dire');

      // ---------- le serveur redémarre, 502 pendant ce temps ; une dépense arrive pendant qu'il est arrêté ----------
      if (!phone) { // une note ouverte, avec un mot tapé pendant la coupure
        await page.evaluate(() => goScreen('notes'));
        await page.evaluate(() => openNote('Idées'));
        await page.waitForFunction(() => /première ligne/.test(document.querySelector('#editor').value));
      }
      await down();
      await page.waitForFunction((s) => /Cortex se rebranche/.test(document.querySelector(s).textContent), V.live);
      await shot(page, `flux-${phone ? 'telephone' : 'pc'}-coupe`);
      if (!phone) await page.evaluate(() => { const e = document.querySelector('#editor'); e.value += 'tapé pendant la coupure'; e.dispatchEvent(new Event('input', { bubbles: true })); });
      else { await page.click('#notesBtn'); await page.fill('#q', 'une idée à garder'); }
      db.expenses.push(expense('e2', 'Pain', 5));
      fs.writeFileSync(path.join(vaultDir, `Arrivée ${phone ? 2 : 1}.md`), '# Arrivée pendant la coupure\n');
      await wait(4500); // plus que l'essai que le navigateur fait seul, au bout de 3 s : il reçoit 502 et abandonne
      await up();
      await page.waitForFunction((s) => document.querySelector(s).textContent === '', V.live);
      if (!phone) {
        await page.waitForFunction(() => /Arrivée 1/.test(document.querySelector('#tree').textContent)); // manquée, relue
        assert.match(await page.locator('#editor').inputValue(), /première ligne\.\s+tapé pendant la coupure/, 'ce qui est tapé reste');
        for (let i = 0; i < 60 && !/tapé pendant/.test(fs.readFileSync(path.join(vaultDir, 'Idées.md'), 'utf8')); i++) await wait(250);
        assert.match(fs.readFileSync(path.join(vaultDir, 'Idées.md'), 'utf8'), /tapé pendant la coupure/, 'puis s\'enregistre');
      } else {
        await page.waitForFunction(() => /Arrivée/.test(document.querySelector('#nlist').textContent));
        assert.strictEqual(await page.inputValue('#q'), 'une idée à garder', 'ce qui est tapé reste');
        await page.fill('#q', '');
        await page.locator('#q').blur(); // les onglets reviennent quand le clavier s'en va
      }
      await V.go(page);
      await V.total(page, '105');

      // ---------- à l'écran pendant un second redémarrage : relu sans rien toucher, puis un vrai événement ----------
      const pick = `[data-ac-pick="b:${who}1"]`; // le choix d'une catégorie, ouvert : la relecture ne le ferme pas
      if (phone) await page.evaluate(() => { ac.show = 'add'; acDraw(); }); // au doigt, ce choix est dans le filtre « À ajouter »
      else await page.hover(`[data-k="b:${who}1"]`);
      await page.click(`[data-ac-cat="b:${who}1"]`);
      await page.waitForSelector(pick);
      await down();
      bank.list = [...bank.list, op('TEPAL', 3, today, { ref: who + 3 })];
      db.expenses.push(expense('e3', 'Lait', 2));
      await wait(1500);
      await up();
      await V.total(page, '107');
      await wait(1500);
      assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.acPick), `b:${who}1`, 'le choix ouvert reste');
      await page.selectOption(pick, 'Loisirs');
      await page.waitForFunction((k) => document.querySelector(`[data-ac-cat="b:${k}1"]`)?.innerText === 'Loisirs' && document.querySelector(`[data-k="b:${k}3"]`), who); // choisi, puis la liste à jour
      if (phone) await page.evaluate(() => { ac.show = 'all'; acDraw(); });
      db.expenses.push(expense('e4', 'Thé', 4));
      await fetch(`http://localhost:${srv.port}/api/spending/rescan`, { method: 'POST', headers: { 'X-Cortex': '1' } }).then((r) => r.ok || srv.spending.rescan());
      srv.money.onChange(); // l'événement `spending`, tel que le serveur l'envoie
      await V.total(page, '111');

      // ---------- sans le flux : ce qui est fait ici se voit quand même dans le mois ----------
      gate.noStream = true;
      srv.server.closeAllConnections();
      await wait(300);
      await V.total(page, '111');
      // « Ajouter » d'une ligne : avec le filtre « À ajouter »
      await page.click('#acPlus');
      await page.locator('#frameMenu [role=menuitem], #acMoreList .act').filter({ hasText: 'Filtrer' }).click();
      if (phone) await page.selectOption('#acFilters [data-ac-f=show]', 'add'); else await page.click('#spendTabs [data-sp-tab=add]');
      const adds = page.locator(V.add);
      const n = await adds.count();
      assert.ok(n >= 2, 'deux opérations simples');
      const cents = 111 + 23 + 8;
      await page.click(`[data-ac-add="b:${who}1"]`);
      await page.waitForFunction(([s, k]) => document.querySelectorAll(s).length < k, [V.add, n]);
      await page.click(`[data-ac-add="b:${who}2"]`);
      await V.total(page, String(cents));
      await page.click(V.tab('spend')); // une dépense changée dans « Dépenses », puis retour
      await page.locator('.mo-row[data-mo-id="e1"]').click();
      const form = page.locator('.mo-form:visible');
      await form.locator('[name="amount"]').fill('90');
      await page.locator('[data-mo="save"]:visible').click();
      await page.waitForFunction(() => /−90,00/.test(document.querySelector('.mo-row[data-mo-id="e1"]')?.textContent || ''));
      if (phone) await page.click('#moneyBack');
      await page.click(V.tab('account'));
      await V.total(page, String(cents - 10));
      await page.click(V.tab('spend')); // supprimée : le mois suit tout de suite, sans attendre qu'elle parte
      await page.locator('.mo-row[data-mo-id="e2"]').click();
      await page.locator('[data-mo="ask"]:visible').click();
      await page.locator('[data-mo="remove"]:visible').click();
      await page.waitForFunction(() => !document.querySelector('.mo-row[data-mo-id="e2"]'));
      await page.click(V.tab('account'));
      await V.total(page, String(cents - 15));
      gate.noStream = false;

      // ---------- la session finie : dit, et plus une seule demande ----------
      gate.signedOut = true;
      srv.server.closeAllConnections();
      if (phone) await page.waitForURL(/login\.html/);
      else {
        await page.waitForSelector('#sbLive button');
        assert.match(await page.locator('#sbLive').innerText(), /Ta session est finie[\s\S]*Se reconnecter/);
        await shot(page, 'flux-pc-session');
        const was = [gate.count('/api/events'), gate.count('/api/info')];
        await wait(3500);
        assert.deepStrictEqual([gate.count('/api/events'), gate.count('/api/info')], was, 'ne boucle pas');
        gate.signedOut = false; // reconnecté dans un autre onglet : la page le voit en revenant à l'écran
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await page.waitForFunction(() => document.querySelector('#sbLive').textContent === '');
      }
      await page.context().close();
      await down();
      console.log(`  ${V.name} OK`);
    }
    assert.deepStrictEqual(errors, []);
    console.log('flux en direct : OK');
  } finally {
    await browser.close();
    if (gate.to) await down();
    gate.server.close();
    gate.server.closeAllConnections();
    app.server.close();
    app.server.closeAllConnections();
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
