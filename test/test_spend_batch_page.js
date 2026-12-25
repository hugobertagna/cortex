// « Envoyer plusieurs » à l'écran (public/spend-batch.js) : PC et iPhone 13, clair et sombre, texte agrandi, 60 dépenses.
// Ce qui est coché d'avance, le nombre et le total du bouton à chaque coche, corriger sans perdre les coches, écarter et
// remettre, un clic = un envoi (double clic, réponse perdue, deux écrans), l'arrêt au milieu, le bilan, la session finie.
// Faux Mes Dépenses, faux Tricount, achats inventés ; sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, innerWidth, goScreen, pendLoad, pendLots, pendPiles, spendReload, spendLots, spendPile, spendState -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'batch-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const { mailItem, dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const PW = 'mot de passe du serveur';

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const WORDS = ['Baker', 'Lunor', 'Mirvo', 'Tepal', 'Sandro', 'Quivel', 'Orban', 'Velta', 'Nacre', 'Pondi', 'Ruvel', 'Sorbo'];
let uid = 0;
// « restaurant » : une catégorie que Cortex reconnaît
const bill = (shop, amount, ago, word = 'restaurant') => { uid++; return mailItem({ uid, messageId: `<p${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase().replace(/[^a-z0-9]/g, '')}.fr` }, subject: `Votre facture ${word} FA-${1000 + uid}`, text: amount == null ? 'Merci de ta visite.' : `Montant total TTC : ${String(amount).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString() }, { id: 'a1', label: 'boite' }); };
// 60 lignes à envoyer : 54 sûres, deux au même prix, quatre sans catégorie reconnue ; et une déjà dans Mes Dépenses
const sixty = () => [
  ...Array.from({ length: 54 }, (_, i) => bill(`${WORDS[i % 12]} ${'ABCDE'[Math.floor(i / 12)]}${i}`, (3 + i * 1.37).toFixed(2), 1 + (i % 25))),
  bill('Jumel', 222.5, 9), bill('Jumel', 222.5, 2),
  ...Array.from({ length: 4 }, (_, i) => bill(`Zinzolin${i}`, 100.1 + i, 3, 'mensuelle')),
  bill('Cinema Roxy', 14, 4),
];
const sum = (list) => list.reduce((s, x) => s + Math.round(x * 100), 0);
const eur = (c) => (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('envoyer plusieurs, écrans : sautés (pas de Chromium) OK');
    return;
  }
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const at = `http://localhost:${srv.port}`;
  const call = async (p, body) => { const r = await fetch(at + p, { method: body ? 'POST' : 'GET', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, j: await r.json() }; };
  const b = srv.spendBatch;
  // une boîte neuve, rien d'envoyé
  const reset = async (mails, expenses = []) => {
    await b.done;
    if (b.status().items.length) b.seen();
    for (const [k, v] of [...srv.vault.items]) if (v.kind === 'mail') srv.vault.items.delete(k);
    for (const m of mails) srv.vault.items.set(m.id, m);
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {} });
    Object.assign(srv.tricountCards, { marks: {} });
    app.db.expenses = expenses; app.db.fail = null; app.db.seen = [];
    Object.assign(b, { gapMs: 5, delayMs: 0 }); // l'attente avant le départ : test_spend_lots_page
    srv.spending.rescan();
    await srv.spending.list({ fresh: true });
  };
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(150); await m.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  async function open({ phone, scheme = 'light', text = 0, ...more }) {
    const ctx = await browser.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 768 } }), colorScheme: scheme, reducedMotion: 'reduce', ...more });
    if (!more.extraHTTPHeaders) await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.posts = [];
    m.on('request', (r) => { if (r.method() === 'POST' && /\/api\/spending\/batch$/.test(r.url())) m.posts.push(JSON.parse(r.postData())); });
    m.phone = phone;
    if (!more.extraHTTPHeaders) await m.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    if (text) await m.addStyleTag({ content: `html { -webkit-text-size-adjust: ${text}%; }` });
    return m;
  }
  const enter = async (m) => {
    if (m.phone) { if (await m.isHidden('#pendBox')) await m.click('[data-pend]'); } else {
      // la page qui démarre remet l'accueil à la fin (boot.js) : l'écran est redemandé jusqu'à ce qu'il y soit
      await m.waitForFunction(() => { if (document.querySelector('#spendView').classList.contains('hidden')) goScreen('spend'); return !document.querySelector('#spendView').classList.contains('hidden') && spendState.read && spendState.batch; }, null, { polling: 150 });
    }
    // la question « Prêtes à partir », l'envoi en route ou son bilan, sinon « Plus »
    const ask = m.locator('#spPile [data-sl="add"]');
    const busy = m.locator(m.phone ? '#pendMany' : '#spMany');
    await m.waitForFunction((p) => { const l = p ? pendLots() : spendLots(); if (!l.known()) return false; if (l.has('add')) (p ? pendPiles().spend : spendPile()).go('l:add'); return true; }, m.phone);
    if (await ask.isVisible()) await ask.click(); else if (await busy.isVisible()) await busy.click(); else { await m.click('#acPlus'); await m.locator('#frameMenu [role=menuitem]').filter({ hasText: 'Envoyer plusieurs' }).click(); }
    await m.waitForSelector('.sb-row, .sb .c-void');
  };
  const main = (m) => m.innerText('[data-sb-send]');
  const said = (n, c) => `Envoyer ${n} dépense${n > 1 ? 's' : ''}, ${eur(c)}`;
  const row = (m, name) => m.locator('.sb-row', { hasText: name }).first();
  const checked = (m) => m.locator('.sb-ck input:checked').count();
  const fits = async (m, who) => {
    assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, who + ' : rien ne déborde');
    const out = await m.evaluate(() => [...document.querySelectorAll('.sb *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName).slice(0, 5));
    assert.deepStrictEqual(out, [], who + ' : rien ne sort de l\'écran');
    const foot = await m.locator(':is(#batchIn, #spBatchIn) .sb-foot').boundingBox();
    const h = m.viewportSize().height;
    assert.ok(foot.y + foot.height <= h + 1 && foot.y > 0, who + ' : le bouton reste à l\'écran');
    assert.ok(foot.height < h * 0.45, `${who} : la barre du bas laisse la place à la liste (${Math.round(foot.height)} sur ${h})`);
    if (m.phone) assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('.sb button, .sb label')].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent)), [], who + ' : 44 px');
  };

  try {
    // ---------- 60 dépenses, quatre écrans ----------
    for (const phone of [false, true]) {
      for (const scheme of ['light', 'dark']) {
        const who = `${phone ? 'telephone' : 'pc'}-${scheme === 'light' ? 'clair' : 'sombre'}`;
        const mails = sixty();
        const amounts = Array.from({ length: 54 }, (_, i) => Number((3 + i * 1.37).toFixed(2)));
        await reset(mails, [{ id: 'r', desc: 'Cinema Roxy', note: '', amount: 14, category: 'Loisirs', date: ymd(4), myShare: null, sharedWith: '' }]);
        const m = await open({ phone, scheme });
        await enter(m);
        await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 60);
        let c = sum(amounts);
        assert.strictEqual(await main(m), said(54, c), who);
        assert.strictEqual(await checked(m), 54);
        assert.ok(!(await m.innerText('.sb-list')).includes('Roxy'), 'peut-être déjà là : elle garde sa carte');
        assert.match(await m.locator('.sb-aside').last().innerText(), /Une autre garde sa carte/);
        assert.match(await row(m, 'Jumel').innerText(), /même prix qu'une autre/);
        assert.match(await row(m, 'Zinzolin0').innerText(), /catégorie à vérifier/);
        assert.match(await m.innerText('.sb-note'), /se retire dans l.onglet « Dépenses »/);
        await fits(m, who);
        await snap(m, `lot-${who}-liste`);
        // une coche de moins, une corrigée : le bouton suit au centime, les coches restent
        await row(m, 'Baker A0').locator('.c-ck').uncheck();
        c -= 300;
        assert.strictEqual(await main(m), said(53, c));
        const z = row(m, 'Zinzolin0');
        await z.locator('.sb-line').click();
        await z.locator('[name=amount]').fill('100,17');
        await z.locator('[name=category]').selectOption('Transport');
        await z.locator('[name=shared]').check();
        assert.match(await z.innerText(), /ta part à taper/);
        await z.locator('[data-sb-ok]').click();
        assert.strictEqual(await m.evaluate(() => document.activeElement.name), 'myShare', 'ce qui manque reçoit le focus');
        await z.locator('[name=myShare]').fill('50,08');
        await fits(m, who + ' ouvert');
        await z.scrollIntoViewIfNeeded();
        await snap(m, `lot-${who}-corriger`);
        await z.locator('[data-sb-ok]').click();
        c += 10017;
        assert.strictEqual(await main(m), said(54, c));
        assert.strictEqual(await checked(m), 54);
        // elle reste là où elle était : la liste ne saute pas
        assert.match(await m.locator('.sb-list section').last().innerText(), /Zinzolin0/);
        // l'envoi, avec un double clic ; la page le suit, puis le bilan
        // (lent jusqu'à ce que la page l'ait montré) ; au téléphone, « Arrêter » arrive sous le doigt : le second appui ne l'arrête pas
        b.gapMs = 300;
        await m.locator('[data-sb-send]').dblclick({ position: { x: 40, y: 20 }, delay: 40 });
        await m.waitForSelector('[data-sb-stop]:not([hidden])');
        await m.waitForFunction(() => /^[1-9]\d* sur 54 envoyées$/.test(document.querySelector('.sb-prog').innerText));
        assert.ok(await m.isHidden('[data-sb-send]'));
        if (scheme === 'light') await snap(m, `lot-${who}-envoi`);
        b.gapMs = 5;
        await m.waitForSelector('.sb-report');
        assert.match(await m.innerText('.sb-report'), /^54 envoyées\./, who);
        assert.strictEqual(m.posts.length, 1, 'un seul envoi');
        assert.strictEqual(app.db.expenses.length, 55);
        assert.strictEqual(sum(app.db.expenses.slice(1).map((e) => e.amount)), c, 'le total du bouton est ce qui est parti');
        const zin = app.db.expenses.find((e) => e.desc === 'Zinzolin0');
        assert.deepStrictEqual([zin.amount, zin.myShare, zin.category], [100.17, 50.08, 'Transport']);
        await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 6);
        await m.click('[data-sb-seen]');
        await m.waitForSelector('.sb-report', { state: 'detached' });
        // en écarter deux, puis « Annuler »
        for (const x of ['Zinzolin1', 'Zinzolin2']) await row(m, x).locator('.c-ck').check();
        await m.click('[data-sb-ignore]:has-text("Ignorer les 2 cochées")');
        await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 4);
        await m.click('[data-sb-undo]');
        await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 6);
        assert.strictEqual(app.db.expenses.length, 55);
        await m.context().close();
      }
    }

    // ---------- texte agrandi, petit écran ----------
    for (const [name, o] of Object.entries({ 'texte-150': { phone: true, text: 150 }, zoom: { phone: true, viewport: { width: 260, height: 563 } }, petit: { phone: true, viewport: { width: 320, height: 568 } }, 'pc-etroit': { phone: false, viewport: { width: 760, height: 600 } } })) {
      await reset(sixty());
      const m = await open(o);
      await enter(m);
      await m.waitForFunction(() => document.querySelectorAll('.sb-row').length >= 60);
      await fits(m, name);
      const z = row(m, 'Zinzolin0');
      await z.locator('.sb-line').click();
      await fits(m, name + ' ouvert');
      await snap(m, `lot-${name}`);
      await m.context().close();
    }

    // ---------- arrêt au milieu : le bilan dit tout, le reste revient coché et corrigé, même sur l'autre écran ----------
    await reset([bill('Baker', 20, 5), bill('Lunor', 7, 4), bill('Mirvo', 12, 3)]);
    const pc = await open({ phone: false });
    await enter(pc);
    await pc.waitForFunction(() => document.querySelectorAll('.sb-row').length === 3);
    await row(pc, 'Baker').locator('.sb-line').click();
    await row(pc, 'Baker').locator('[name=desc]').fill('Baker du coin');
    // son appli se tait à la deuxième
    const real = srv.spending.client.call.bind(srv.spending.client);
    let n = 0;
    srv.spending.client.call = (method, p, body) => { if (method === 'POST' && ++n === 2) app.db.fail = 'late'; return real(method, p, body); };
    assert.strictEqual(await main(pc), said(3, 3900));
    await pc.click('[data-sb-send]');
    await pc.waitForSelector('.sb-report');
    srv.spending.client.call = real;
    assert.match(await pc.innerText('.sb-report'), /1 envoyée, 1 incertaine, 1 laissée\.[\s\S]*Lunor : Mes Dépenses n'a pas confirmé[\s\S]*Attends une minute/);
    await snap(pc, 'lot-pc-bilan-coupure');
    const tel = await open({ phone: true });
    await tel.click('[data-pend]');
    await tel.waitForFunction(() => /^Bilan/.test(document.querySelector('#pendMany').textContent));
    await tel.click('#pendMany');
    for (const m of [pc, tel]) {
      await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2);
      assert.strictEqual(await main(m), said(1, 2000));
      assert.strictEqual(await row(m, 'Baker du coin').locator('.c-ck').isChecked(), true, 'pas essayée : encore cochée, corrigée');
      assert.strictEqual(await row(m, 'Lunor').locator('.c-ck').isChecked(), false, 'incertaine : jamais recochée seule');
    }
    await pc.locator('[data-sb-all]').click(); await pc.locator('[data-sb-all]').click();
    assert.strictEqual(await row(pc, 'Lunor').locator('.c-ck').isChecked(), false, '« Tout cocher » ne reprend pas l\'incertaine');
    assert.strictEqual((await pc.innerText('#spBatchIn')).split('1 incertaine').length, 2, 'le bilan est dit une fois');
    await snap(tel, 'lot-telephone-bilan-coupure');
    app.db.arrive();

    // ---------- deux écrans à la fois : une seule fois ; l'autre voit l'envoi ----------
    await reset(Array.from({ length: 8 }, (_, i) => bill(WORDS[i], 10 + i, 3 + i)));
    for (const m of [pc, tel]) { await m.reload({ waitUntil: 'load' }); await enter(m); await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 8 && !document.querySelector('.c-new')); }
    b.gapMs = 60;
    await Promise.all([pc, tel].map((m) => m.evaluate(() => document.querySelector('[data-sb-send]').click()))); // au même instant
    for (const m of [pc, tel]) await m.waitForSelector('[data-sb-stop]:not([hidden])');
    await b.done;
    for (const m of [pc, tel]) await m.waitForSelector('.sb-report');
    assert.strictEqual(app.db.expenses.length, 8);

    // ---------- la réponse du clic perdue : la page retrouve l'envoi, sans un second ----------
    await reset([bill('Baker', 20, 5), bill('Lunor', 7, 4)]);
    await pc.reload({ waitUntil: 'load' });
    await enter(pc);
    await pc.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2);
    await pc.route('**/api/spending/batch', async (r) => { if (r.request().method() === 'POST') { await r.fetch(); await r.abort(); } else await r.continue(); });
    await pc.click('[data-sb-send]');
    await pc.waitForSelector('.sb-report');
    assert.strictEqual(app.db.expenses.length, 2);
    await pc.unroute('**/api/spending/batch');

    // ---------- la réponse « en cours » qui arrive après la fin : l'écran ne reste pas bloqué ----------
    await reset([bill('Baker', 20, 5), bill('Lunor', 7, 4)]);
    await pc.reload({ waitUntil: 'load' });
    await enter(pc);
    await pc.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2);
    await pc.route('**/api/spending/batch', async (r) => { const got = await r.fetch(); if (r.request().method() === 'POST') { await b.done; await pc.waitForSelector('.sb-report'); } await r.fulfill({ response: got }); });
    await pc.click('[data-sb-send]');
    await pc.waitForSelector('.sb-report');
    await pc.waitForTimeout(200);
    assert.ok(await pc.locator('.sb-report').isVisible() && await pc.locator('[data-sb-stop]').isHidden(), 'le plus vieux état ne gagne pas');
    await pc.unroute('**/api/spending/batch');

    // ---------- Mes Dépenses muette pendant qu'on coche : dit, jamais « rien à envoyer », et relu tout seul ----------
    await reset([bill('Baker', 20, 5), bill('Lunor', 7, 4)]);
    const { client } = srv.spending;
    for (const m of [pc, tel]) {
      await m.reload({ waitUntil: 'load' });
      await enter(m);
      await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2);
      await row(m, 'Lunor').locator('.c-ck').uncheck();
      client.call = async () => { throw new Error('Mes Dépenses ne répond pas.'); };
      srv.spending.cache = null;
      await m.evaluate(() => (typeof pendLoad === 'function' ? pendLoad(true) : spendReload({ fresh: true })));
      await m.waitForFunction(() => /La liste n'a pas pu être relue/.test(document.querySelector('.sb-top').textContent));
      assert.ok(!(await m.innerText('.sb')).includes('Rien à envoyer'));
      await fits(m, 'panne').catch((e) => { if (!/null/.test(String(e))) throw e; }); // sans ligne, pas de barre du bas
      await snap(m, `lot-${m.phone ? 'telephone' : 'pc'}-panne`);
      delete client.call; // elle répond de nouveau : rien à toucher
      await m.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2 && !/pas pu être relue/.test(document.querySelector('.sb-top').textContent));
      assert.deepStrictEqual([await main(m), app.db.expenses.length], [said(1, 2000), 0], 'ses coches sont là, rien n\'est parti');
    }

    // ---------- une dépense qui arrive pendant qu'on coche n'entre pas dans le total ----------
    await reset([bill('Baker', 20, 5)].concat(bill('Lunor', 7, 4)));
    await pc.reload({ waitUntil: 'load' });
    await enter(pc);
    await pc.waitForFunction(() => document.querySelectorAll('.sb-row').length === 2);
    const late = bill('Mirvo', 12, 3);
    srv.vault.items.set(late.id, late);
    await call('/api/spending/rescan', {});
    await call('/api/spending/unignore', { key: 'x' });
    await call('/api/spending/ignore', { keys: ['x'] });
    await pc.waitForFunction(() => document.querySelectorAll('.sb-row').length === 3);
    assert.strictEqual(await main(pc), said(2, 2700));
    assert.match(await row(pc, 'Mirvo').innerText(), /nouvelle, à voir/);
    await pc.context().close();
    await tel.context().close();

    // ---------- la session finie pendant qu'il coche : tout revient, rien ne part ----------
    assert.strictEqual((await call('/api/remote/password', { password: PW })).status, 200);
    const far = await open({ phone: true, extraHTTPHeaders: { 'X-Forwarded-For': '100.64.7.7' } });
    const login = async () => { await far.fill('#pw', PW); await far.click('#go'); await far.waitForURL(/\/m\.html/); await far.waitForSelector('#tabs', { state: 'attached' }); };
    await far.goto(at + '/', { waitUntil: 'load' });
    await login();
    await enter(far);
    await far.waitForFunction(() => document.querySelectorAll('.sb-row').length === 3);
    await row(far, 'Baker').locator('.c-ck').uncheck();
    await row(far, 'Lunor').locator('.sb-line').click();
    await row(far, 'Lunor').locator('[name=amount]').fill('7,45');
    const before = await main(far);
    assert.strictEqual(before, said(2, 1945));
    await far.context().clearCookies();
    await far.click('[data-sb-send]');
    await far.waitForURL(/login\.html/);
    assert.strictEqual(app.db.expenses.length, 0);
    far.posts.length = 0;
    await login();
    await far.waitForSelector('#batchBox:not([hidden]) .sb-row');
    await far.waitForFunction(() => document.querySelectorAll('.sb-row').length === 3);
    assert.strictEqual(await main(far), before, 'les coches et la correction');
    assert.deepStrictEqual([far.posts.length, app.db.expenses.length], [0, 0], 'rien ne part tout seul');
    await snap(far, 'lot-telephone-session-revenue');
    await far.click('[data-sb-send]');
    await far.waitForSelector('.sb-report');
    assert.deepStrictEqual(app.db.expenses.map((e) => e.amount).sort(), [12, 7.45]);
    // le geste Retour : la liste, puis les cartes
    await far.goBack();
    await far.waitForSelector('#batchBox', { state: 'hidden' });
    assert.ok(await far.isVisible('#pendBox'));
    await far.context().close();
  } finally { await browser.close(); }
  assert.deepStrictEqual(errors, []);
  await srv.close(); srv.server.closeAllConnections?.(); app.server.close();
  console.log('envoyer plusieurs, écrans: OK');
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
