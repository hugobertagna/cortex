// Le démarrage partagé par les essais de l'onglet « Dépenses » dans Chromium (test_money_page, test_money_options) : un faux
// Mes Dépenses, un vrai serveur Cortex, l'onglet dessiné seul dans la page. Tout est inventé.
/* global document, openMoney, mMoney, innerWidth -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('../env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'money-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { dataDir } = require(repo + '/lib/items');
const { fakeApp, WRITE } = require('./mes-depenses');

const MO = '2026-03';
const EVIL = '<img src=x onerror="window.piege=1">';
const expense = (id, day, desc, amount, category, more = {}) => ({ id, desc, amount, category, date: `${MO}-${day}`, note: '', myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null, ...more });
const world = () => [
  expense('pain', '23', 'Boulangerie Milou', 4.2, 'Alimentation'), expense('train', '22', 'Billets de train', 31, 'Transport', { eventId: 'ev1', bankDate: `${MO}-24`, note: 'aller simple · réf. cortex m0a1b2c3d' }),
  expense('resto', '22', 'Resto Chez Ada', 48, 'Alimentation', { myShare: 24, sharedWith: 'Zoé' }), expense('jeu', '18', 'Jeu de société', 62.5, 'Loisirs', { hasPhoto: true }),
  expense('cine', '15', 'Cinéma', 9.5, 'Loisirs'), expense('paie', '12', 'Baby-sitting', 60, 'Revenus'), expense('courses', '11', 'Courses', 38.15, 'Alimentation'),
  expense('piege', '09', EVIL, 3.33, 'Autre', { note: EVIL, sharedWith: '' }), expense('musique', '03', 'Musique', 7.99, 'Abonnements', { bankDate: `${MO}-04` }), expense('vieux', '02', 'Tram', 1.9, 'Transport', { date: '2026-02-14' }),
];

/** → null sans Chromium ; sinon de quoi ouvrir l'onglet et regarder ce que Mes Dépenses a reçu. */
async function start(name) {
  let pw = null;
  let browser = null;
  try { pw = require('playwright'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log(name + ' : sauté (pas de Chromium) OK');
    return null;
  }
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  const connect = (key) => new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key });
  await connect(WRITE);
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const at = `http://localhost:${srv.port}`;
  const db = app.db;
  const reset = () => {
    Object.assign(db, { expenses: world(), down: false, failEdit: null, seen: [], photos: { jeu: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } });
    srv.money.close(); srv.money.last = null; srv.money.trouble = null; srv.money.readonly = null; srv.spending.cache = null;
  };
  const inApp = (id) => db.expenses.find((e) => e.id === id);
  const writes = () => db.seen.filter((x) => x.method !== 'GET').length;
  const shot = async (page, name) => { if (process.env.CORTEX_SHOTS) { fs.mkdirSync(process.env.CORTEX_SHOTS, { recursive: true }); await page.waitForTimeout(250); await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); } };
  const errors = [];

  async function open({ phone = false, theme = 'dark', width = 1440, height = 900, month = MO } = {}) {
    const ctx = await browser.newContext(phone ? { ...pw.devices['iPhone 13'], colorScheme: theme } : { viewport: { width, height } });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { localStorage.setItem('cortexTheme', t); }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => { if (!r.url().startsWith(at) && !/^(data|blob):/.test(r.url())) errors.push('hors du serveur : ' + r.url()); });
    await page.goto(at + (phone ? '/m.html' : '/'));
    await page.waitForFunction(() => typeof (typeof openMoney === 'function' ? openMoney : mMoney) === 'function');
    await page.evaluate(({ phone: p, month: mo }) => { // le cadre à onglets est fait ailleurs : l'onglet est dessiné seul
      const el = document.createElement('div');
      el.id = 'essai';
      el.style.cssText = `position:fixed;inset:0;z-index:40;background:var(--st-app);overflow:auto;padding:${p ? '12px 12px 40px' : '14px'}`;
      document.body.append(el);
      (p ? mMoney : openMoney)(el, { month: mo });
    }, { phone, month });
    await page.waitForFunction(() => document.querySelector('.mo') && !document.querySelector('.mo').hasAttribute('aria-busy'));
    return page;
  }
  const row = (page, id) => page.locator(`.mo-row[data-mo-id="${id}"]`);
  const act = (page, name) => page.locator(`[data-mo="${name}"]:visible`);
  const fits = (page, what) => page.evaluate(() => {
    const wide = [...document.querySelectorAll('.mo *, #moneyCard *')].filter((x) => x.offsetParent && !x.closest('.c-sr') && x.getBoundingClientRect().right > innerWidth + 1);
    const cut = [...document.querySelectorAll('.mo .c-b, .mo-form .c-b')].filter((x) => x.offsetParent && x.scrollWidth > x.clientWidth + 1);
    return [...wide, ...cut].map((x) => x.className || x.tagName);
  }).then((r) => assert.deepStrictEqual(r, [], 'déborde : ' + what));
  const saved = (page) => page.waitForFunction(() => /Enregistré/.test(document.querySelector('.toast, #toast.on, #toast')?.textContent || ''));
  const close = async () => {
    await browser.close();
    srv.close();
    srv.server.closeAllConnections?.();
    app.server.close();
    app.server.closeAllConnections();
  };
  return { app, db, srv, open, reset, inApp, writes, shot, errors, row, act, fits, saved, close };
}
module.exports = { start, MO, EVIL };
