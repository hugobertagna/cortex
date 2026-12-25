// L'écran de la banque (public/bank-view.js), le même dans Réglages du PC et dans la page ⋯ du téléphone : caché tant que
// le service n'est pas installé, puis préparer, copier le certificat, relier, déverrouiller, lire, retirer. Dans Chromium,
// avec le faux service de test/fakes/banque.js. CORTEX_SHOTS : dossier où garder les captures.
'use strict';
/* global document */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const { startFakeBank } = require('./fakes/banque');
const View = require(repo + '/public/bank-view');

// ---------- le HTML : tout échappé, rien à montrer sans service ----------
assert.strictEqual(View.html({ installed: false, state: 'absent' }), '');
assert.strictEqual(View.html(null), '');
const evil = View.html({ installed: true, state: 'ok', until: Date.now() + 9e9, lastRead: 1, count: 1, readsLeft: 1, redirect: '"><img src=x>', error: { message: '<img src=x onerror=alert(1)>', code: 'x', at: 1 } });
assert.ok(!evil.includes('<img'), 'échappé');
assert.match(evil, /Cortex lit tout seul matin, midi et soir\./);
for (const state of ['new', 'locked', 'unlinked', 'ok', 'renew', 'expired', 'down', 'inconnu']) assert.ok(View.html({ installed: true, state }).length > 20, state);

const base = fs.mkdtempSync(path.join(scratch, 'bank-screen-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const skip = (why) => { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(why); console.log('bank_screen : partie Chromium sautée :', why); };
const PW = 'mot de passe inventé';
const APP = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

(async () => {
  let pw = null; let chrome = null;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); console.log('bank_screen OK'); process.exit(0); }
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  const fake = await startFakeBank({ dir: base, state: 'new', password: PW });
  const start = () => require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  const shoot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `banque-${name}.png`) }); } };

  const open = async (srv, kind, theme) => {
    const ctx = await chrome.newContext({ ...(kind === 'phone' ? pw.devices['iPhone 13'] : { viewport: { width: 1300, height: 850 } }), deviceScaleFactor: 1, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
    page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url()); });
    await page.goto(srv.url + (kind === 'phone' ? '/m.html' : '/'), { waitUntil: 'load' });
    return { ctx, page, errors, kind };
  };
  const show = async ({ page, kind }) => {
    if (kind === 'phone') { await page.click('#more'); await page.click('#bankBtn'); return '#bankBody'; }
    await page.click('#actPrefs');
    if (!(await page.isVisible('#prefsNav button[data-rub="money"]'))) await page.click('#prefsMore'); // rien de relié : sous « Plus de réglages »
    await page.click('#prefsNav button[data-rub="money"]');
    return '#accBank';
  };

  // pas installée : aucune trace, ni sur le PC ni sur le téléphone
  let srv = await start();
  for (const kind of ['pc', 'phone']) {
    const o = await open(srv, kind, 'dark');
    if (kind === 'pc') { await show(o); await o.page.waitForSelector('#accSpend *'); assert.ok(!(await o.page.isVisible('#accBank'))); } else { await o.page.click('#more'); await o.page.waitForTimeout(400); assert.ok(!(await o.page.isVisible('#bankBtn'))); }
    assert.deepStrictEqual(o.errors, []);
    await o.ctx.close();
  }
  await srv.close(); srv.server.closeAllConnections?.();

  process.env.CORTEX_BANK_SOCKET = fake.socket;
  srv = await start();
  await fetch(srv.url + '/api/remote/password', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  for (const [kind, theme] of [['pc', 'dark'], ['pc', 'light'], ['phone', 'dark'], ['phone', 'light']]) {
    fake.set({ state: 'new', answers: {}, error: null });
    const o = await open(srv, kind, theme);
    const { page } = o;
    const box = await show(o);
    const at = (s) => page.locator(`${box} ${s}`);
    const tag = kind + '-' + theme;
    // préparer : un mauvais mot de passe le dit sans fermer la session, puis le bon
    await at('[name=password]').fill('faux mot de passe');
    await at('[data-bank=prepare]').click();
    await at('.bank-err').filter({ hasText: 'incorrect' }).waitFor();
    await at('[name=password]').fill(PW);
    await shoot(page, tag + '-1-preparer');
    await at('[data-bank=prepare]').click();
    await at('[name=application]').waitFor();
    // copier : le certificat, l'adresse de retour
    const copied = async (ok) => { let t; for (let i = 0; i < 100; i++) { t = await page.evaluate(() => navigator.clipboard.readText()); if (ok(t)) return; await page.waitForTimeout(50); } assert.fail('dans le presse-papiers : ' + t); };
    await at('[data-bank=copy-cert]').click();
    await copied((t) => t.includes('BEGIN CERTIFICATE'));
    await at('[data-bank=copy-back]').click();
    await copied((t) => t === 'https://vm.exemple.ts.net/banque/retour');
    // ce qui est tapé reste quand l'état arrive
    await at('[name=application]').fill(APP);
    await page.evaluate(() => fetch('/api/bank/prepare', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{}' }));
    await page.waitForTimeout(300);
    assert.strictEqual(await at('[name=application]').inputValue(), APP);
    await shoot(page, tag + '-2-relier');
    // ce qui partira vers Mes Dépenses est dit avant « Relier »
    assert.ok(await page.evaluate((x) => { const b = document.querySelector(x); const say = b.querySelector('[data-bank-share]'); return say && say.offsetHeight > 0 && /Mes Dépenses/.test(say.textContent) && Boolean(say.compareDocumentPosition(b.querySelector('[data-bank=link]')) & 4); }, box));
    await at('[data-bank=link]').click();
    await at('.bank-err').filter({ hasText: 'mot de passe' }).waitFor(); // une nouvelle application : le mot de passe Cortex
    await at('[name=password]').fill(PW);
    await at('[data-bank=link]').click();
    const go = at('a[data-bank-go]');
    await go.waitFor();
    assert.deepStrictEqual([await go.getAttribute('href'), await go.getAttribute('target'), await go.getAttribute('rel')], ['https://tilisy.enablebanking.com/essai', '_blank', 'noopener noreferrer']);
    // le retour (dans un autre navigateur) : l'écran suit tout seul
    await env.rawFetch(`${srv.url}/banque/retour?code=x&state=${'e'.repeat(43)}`, { redirect: 'manual' });
    await at('[data-bank=read]').waitFor();
    assert.match(await at('.bank-line').first().textContent(), /Reliée jusqu'au/);
    await shoot(page, tag + '-3-reliee');
    await at('[data-bank=read]').click();
    await page.waitForFunction(() => /5 opérations/.test(document.querySelector('#toast').textContent));
    // une lecture ratée : dite, sans rien casser
    fake.set({ answers: { read: (_, fail) => fail('limit', 'Déjà 4 lectures en 24 heures.') } });
    await at('[data-bank=read]').click();
    await at('.bank-err').filter({ hasText: 'Déjà 4 lectures' }).waitFor();
    // verrouillée, puis le mot de passe Cortex a changé : l'ancien est demandé
    fake.set({ answers: {}, state: 'locked', passwordNow: 'ancien mot de passe' });
    await page.evaluate(() => fetch('/api/bank/prepare', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{}' }));
    await at('[data-bank=unlock]').waitFor();
    await at('[name=password]').fill(PW);
    await at('[data-bank=unlock]').click();
    await at('[name=old]').waitFor();
    assert.strictEqual(await at('[name=password]').inputValue(), PW, 'pas à retaper');
    await at('[name=old]').fill('ancien mot de passe');
    await shoot(page, tag + '-4-ancien');
    await at('[name=old]').press('Enter');
    await at('[data-bank=read]').waitFor();
    // un mot de passe ne reste pas dans la page
    assert.strictEqual(await page.evaluate((s) => [...document.querySelectorAll(s + ' input[type=password]')].map((i) => i.value).join(''), box), '');
    // l'ancien mot de passe a pu être vu : le geste est dit là où il se fait
    assert.match(await page.locator(box).textContent(), /ancien mot de passe a pu être vu/i);
    // tout effacer, après confirmation
    await at('summary').filter({ hasText: 'Retirer' }).click();
    page.once('dialog', (d) => d.dismiss());
    await at('[data-bank=erase]').click();
    assert.ok(await at('[data-bank=read]').isVisible());
    page.once('dialog', (d) => d.accept());
    await at('[data-bank=erase]').click();
    await at('[data-bank=prepare]').waitFor();
    // rien ne dépasse en largeur
    assert.ok(await page.evaluate((s) => { const b = document.querySelector(s); return b.scrollWidth <= b.clientWidth + 1; }, box), tag + ' : pas de débordement');
    assert.deepStrictEqual(o.errors, [], tag);
    await o.ctx.close();
  }
  // les autres états, regardés seulement
  if (shots) for (const [kind, theme] of [['pc', 'light'], ['phone', 'dark']]) for (const state of ['renew', 'expired', 'locked']) {
    fake.set({ state, until: Date.now() + (state === 'renew' ? 9 : -2) * 864e5, error: state === 'renew' ? { message: 'La banque ne répond pas.', code: 'network', at: Date.now() } : null });
    const o = await open(srv, kind, theme); await show(o); await o.page.waitForTimeout(400); await shoot(o.page, `${kind}-${theme}-5-${state}`); await o.ctx.close();
  }
  await chrome.close();
  await srv.close(); srv.server.closeAllConnections?.();
  await fake.close();
  console.log('bank_screen (PC et téléphone, clair et sombre) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
