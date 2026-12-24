// « L'ajouter tout seul chaque mois » dans la page (public/tricount-add.js), PC sombre et téléphone clair : proposé après une
// ligne notée, ce qui sera écrit, allumé, la ligne du mois suivant (banque relue, heure du serveur avancée), annuler, arrêter,
// un doute. Faux Tricount, fausse banque, tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : dossier des captures.
/* global tabState, document, innerWidth, window, goScreen, location -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'tri-auto-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank } = require('./fakes/bank');
const { fake, URL_OK, entry, eur, member } = require('./fakes/tricount');

const ymd = (ago) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() - ago); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
const [MOI, ZOE] = [member('m-moi', 'Testeur'), member('m-zoe', 'Zoé <img src=x onerror="window.piege=1">')];
const line = (id, ago) => entry(id, { description: 'Muziko', date: `${ymd(ago)} 11:00:00.000000`, amount: eur('-11.99'), membership_owned: MOI, allocations: [[MOI, eur('-6.00')], [ZOE, eur('-5.99')]] });
const debit = (ago, amount = 11.99) => ({ ref: `m${ago}`, label: 'PRLV SEPA MUZIKO', amount: -amount, bookedOn: ymd(ago), paidOn: null });

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('ajout automatique, la page : sauté (pas de Chromium) OK');
    return;
  }
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const app = await fakeApp();
  app.db.bank = true;
  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  const closing = [app.server];

  for (const [who, theme] of [['pc', 'dark'], ['telephone', 'light']]) {
    const phone = who === 'telephone';
    const tri = await fake();
    closing.push(tri.server);
    process.env.CORTEX_TRICOUNT_API = tri.base;
    const { st } = tri;
    Object.assign(st.registry, { title: 'Coloc des Lilas', memberships: [MOI, ZOE], all_registry_entry: [line('l1', 64), line('l2', 34)] });
    const vaultDir = path.join(base, 'notes-' + who);
    fs.mkdirSync(vaultDir, { recursive: true });
    await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
    const bank = fakeBank([debit(3), debit(34), debit(64)]);
    Object.assign(bank, { lastRead: Date.now() - 60e3, readsLeft: 4 });
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
    const at = `http://localhost:${srv.port}`;
    const api = async (p, body) => { const r = await fetch(at + p, { method: body ? 'POST' : 'GET', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); assert(r.ok, `${p} : ${r.status} ${r.ok ? '' : await r.clone().text()}`); return r.json(); };
    const l = await api('/api/tricount/add', { link: URL_OK });
    await api('/api/tricount/me', { id: l.id, member: 'm-moi' });
    const lines = () => st.registry.all_registry_entry.slice(2).map((x) => [x.RegistryEntry.amount.value, x.RegistryEntry.date.slice(0, 10)]);
    const ahead = (days) => { const now = () => Date.now() + days * 864e5; srv.tricountWrite.now = now; srv.tricountAuto.now = now; };

    const ctx = await browser.newContext(phone ? { ...pw.devices['iPhone 13'], colorScheme: theme, reducedMotion: 'reduce' } : { viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { localStorage.setItem('cortexTheme', t); }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => { if (!r.url().startsWith(at) && !/^(data|blob):/.test(r.url())) errors.push('hors du serveur : ' + r.url()); });
    // le PC finit de démarrer en montrant l'accueil : ouvert avant, l'écran Argent serait remplacé
    const argent = async () => { await page.waitForFunction(() => tabState.ready); await page.evaluate(() => goScreen('spend', {})); };
    await page.goto(at + (phone ? '/m.html' : '/'));
    if (phone) await page.evaluate(() => { location.hash = '#argent'; }); // l'adresse de la notification
    else await argent();
    const box = page.locator(phone ? '#triBox' : '#triAddModal');
    const due = page.locator('.ta-due');
    const snap = async (name) => {
      if (who === 'telephone') assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#triBox button, .ta-due button, .ta-due summary, [data-tri-add]')].filter((x) => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map((x) => x.textContent)), [], 'trop petit pour le doigt : ' + name);
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `auto-${who}-${name}.png`) }); }
      const wide = await page.evaluate((s) => [...document.querySelectorAll(`${s} *, .ta-due *`)].filter((x) => x.offsetParent && x.getBoundingClientRect().right > innerWidth + 1).map((x) => x.className || x.tagName), phone ? '#triBox' : '#triAddModal');
      assert.deepStrictEqual(wide, [], 'déborde : ' + name);
    };
    const seen = async (re) => { for (let i = 0; i < 80; i++) { if (await due.count() && re.test(plain(await due.innerText()))) return; await page.waitForTimeout(100); } assert.match(await due.count() ? plain(await due.innerText()) : '', re); };

    // ---------- noter le mois, puis la proposition ; « Pas maintenant » n'allume rien ----------
    if (phone) await due.locator('.ta-rest-of > summary').click(); // une ligne sur le téléphone, qui s'ouvre et le reste
    await due.locator('[data-tri-add]').click();
    await box.locator('.ta-form').waitFor();
    await box.locator('[type=submit]').click();
    await box.getByText('Ajoutée dans').waitFor();
    await box.locator('[data-tri-auto]').click();
    await box.getByText('Cortex écrira tout seul').waitFor();
    const t = plain(await box.innerText());
    assert.match(t, /dans « Coloc des Lilas » :\s+Muziko, 11,99 €, payée par toi\s+Partage : toi 6,00 €, Zoé <img src=x onerror="window.piege=1"> 5,99 €/);
    await snap('allumer');
    await box.getByText('Pas maintenant').click();
    await box.waitFor({ state: 'hidden' });
    assert.deepStrictEqual((await api('/api/tricount')).auto.rules, []);
    assert.strictEqual(lines().length, 1);

    // ---------- réglable au même endroit ----------
    await due.locator('.ta-auto > summary').click();
    await seen(/Ajouts automatiques\s+aucun[\s\S]*« Coloc des Lilas » · éteint/);
    await due.locator('[data-tri-auto]').click();
    await box.locator('[data-ta=on]').click();
    await box.getByText('C\'est allumé.').waitFor();
    await box.locator('[data-ta=close]').click();
    await box.waitFor({ state: 'hidden' });
    await seen(/Ajouts automatiques\s+1 allumé\s+Muziko 11,99 €\s+Le prochain, dans « Coloc des Lilas »/);
    assert.strictEqual(lines().length, 1, 'allumer n\'écrit rien');

    // ---------- le mois suivant : « Relire » la banque suffit ----------
    if (phone) await due.locator('.ta-rest-of > summary').click(); // replié : ce qui s'ajoute tout seul, et son « Annuler », se voit quand même
    ahead(28);
    bank.more.push(debit(-27));
    await api('/api/bank/read', {});
    await seen(/Muziko 11,99 €\s+Ajouté tout seul à « Coloc des Lilas », débité le /);
    assert.deepStrictEqual(lines()[1], ['-11.99', ymd(-27)]);
    await snap('ajoute');
    await due.locator('[data-tri-undo]').click();
    await seen(/Pas ajouté tout seul\. Tu as annulé cette ligne\./);
    assert.strictEqual(lines().length, 1);
    await due.locator('[data-tri-skip]').click();
    await seen(/Ignorée pour ce mois/);

    // ---------- un doute, dit ; arrêter ----------
    ahead(59);
    bank.more.push(debit(-58, 13.99));
    await api('/api/bank/read', {});
    await page.reload();
    if (!phone) await argent(); else await page.evaluate(() => goScreen('account'));
    if (phone) assert.strictEqual(await due.locator('.ta-rest-of').evaluate((x) => x.open), false, 'le reste est replié, le doute se voit');
    await seen(/Muziko 13,99 €[\s\S]*Pas ajouté tout seul\. Le prix a changé : 13,99 € au lieu de 11,99 €\./);
    assert.strictEqual(lines().length, 1);
    if (phone) await due.locator('.ta-rest-of > summary').click();
    await due.locator('.ta-auto > summary').click();
    await snap('doute');
    await due.locator('.ta-auto [data-tri-stop]').click();
    for (let i = 0; i < 50 && (await api('/api/tricount')).auto.rules.length; i++) await page.waitForTimeout(100);
    assert.deepStrictEqual((await api('/api/tricount')).auto.rules, []);
    assert.strictEqual(await page.evaluate(() => window.piege), undefined);
    await ctx.close();
    srv.close();
    srv.server.closeAllConnections?.();
  }
  assert.deepStrictEqual(errors, []);
  await browser.close();
  for (const s of closing) { s.close(); s.closeAllConnections(); }
  console.log('ajout automatique au Tricount, la page OK');
})().catch((e) => { console.error(e); process.exit(1); });
