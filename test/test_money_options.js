// Les options de l'onglet « Dépenses » dans Chromium (public/money-view.js, public/money-sets.js) : comparer au mois d'avant,
// les six mois, trier, filtrer, exporter, le ticket, les catégories et leurs budgets, les événements, les factures qui
// reviennent ; du clic jusqu'à Mes Dépenses, sur le PC et l'iPhone. Tout est inventé ; sauté sans Playwright.
/* global document -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const [repo] = require('./env').args;
const { start, MO } = require('./fakes/money-page');
const { Expenses } = require(repo + '/lib/expenses');

(async () => {
  const t = await start('argent, options des dépenses');
  if (!t) return;
  const { db, open, reset, inApp, writes, shot, errors, row, act, fits, close } = t;
  const png = await require('sharp')({ create: { width: 60, height: 90, channels: 3, background: '#7aa' } }).png().toBuffer();
  const rows = (page, n) => page.waitForFunction((x) => document.querySelectorAll('.mo-row').length === x, n);
  const names = (page) => page.locator('.mo-row .mo-what b').allInnerTexts();
  const catOf = (name) => db.categories.find((c) => c.name === name);
  Expenses.prototype.list = () => ({ total: 12.99, canRead: false, list: [{ key: 'm', name: 'Musique', label: 'Ta facture', pace: 'mensuel', last: 12.99, lastDate: `${MO}-03`, perMonth: 12.99, previous: 10.99, increase: true, missing: 0, mail: 'x' }] });
  const more = () => { reset(); db.expenses.push({ ...inApp('pain'), id: 'fev', desc: 'Resto de février', amount: 90, category: 'Loisirs', date: '2026-02-20' }, { ...inApp('pain'), id: 'jan', desc: 'Skis', amount: 40, date: '2026-01-10', eventId: 'ev1' }); };

  async function pc() {
    more();
    const page = await open();
    const side = page.locator('.mo-side');
    // comparer, changer de mois par les barres
    assert.match(await side.innerText(), /88,77\s€ de plus qu'en février/);
    const bars = () => page.locator('[data-money-month]').evaluateAll((l) => l.map((x) => [x.dataset.moneyMonth, parseFloat(x.dataset.tip.replace(',', '.')), x.getAttribute('aria-current')]));
    assert.deepStrictEqual(await bars(), [['2025-12', 0, null], ['2026-01', 40, null], ['2026-02', 91.9, null], ['2026-03', 180.67, 'true'], ['2026-04', 0, null], ['2026-05', 0, null]]);
    await page.locator('[data-money-month="2026-02"]').hover();
    await shot(page, 'pc-options-mois');
    await page.locator('[data-money-month="2026-02"]').click();
    await rows(page, 2);
    assert.match(await side.innerText(), /51,90\s€ de plus qu'en janvier/);
    await page.locator('[data-money-month="2026-03"]').click();
    await rows(page, 9);
    // trier, filtrer
    await act(page, 'more').click();
    const set = (k, v) => page.locator(`[data-mo-set="${k}"]`).selectOption(v);
    await set('sort', 'amount');
    await page.waitForFunction(() => /Jeu de société/.test(document.querySelector('.mo-row').textContent));
    assert.deepStrictEqual((await names(page)).slice(0, 4), ['Jeu de société', 'Baby-sitting', 'Courses', 'Billets de train'], 'par ta part');
    assert.match(await page.locator('.mo-row').first().innerText(), /18 mars.* · Loisirs/);
    await set('only', 'shared');
    await rows(page, 1);
    assert.match(await page.locator('.mo-sum').innerText(), /^1 dépense trouvée : 24,00\s€$/);
    await fits(page, 'filtres');
    await shot(page, 'pc-options-filtres');
    await set('only', '');
    await set('event', 'ev1');
    await rows(page, 2);
    assert.match(await page.locator('.mo-sum').innerText(), /2 dépenses trouvées, dans tous les mois : 71,00\s€/);
    // exporter ce qui est montré
    const [file] = await Promise.all([page.waitForEvent('download'), act(page, 'csv').click()]);
    assert.strictEqual(file.suggestedFilename(), 'Dépenses choisies.csv');
    const csv = fs.readFileSync(await file.path(), 'utf8');
    assert.ok(csv.startsWith('\ufeffDate;') && csv.includes('10/01/2026;Skis;Alimentation;-40,00') && !/réf\. cortex/.test(csv) && csv.trim().split('\r\n').length === 3, csv);
    await act(page, 'clear').first().click();
    await rows(page, 9);
    // une facture qui revient : ses dépenses d'un clic
    await page.locator('[data-fold="again"] summary').click();
    assert.match(await side.innerText(), /Ce qui revient : ≈ 12,99\s€ par mois[\s\S]*2,00\s€ de plus qu'avant/);
    await page.locator('[data-mo-find="Musique"]').click();
    await rows(page, 1);
    assert.strictEqual(await page.locator('.mo-q').inputValue(), 'Musique');
    await page.locator('.mo-q').press('Escape');
    await rows(page, 9);

    // le ticket : ajouté, gardé avec ce qui est tapé, retiré après une question
    await row(page, 'pain').click();
    await page.locator('.mo-card [name="desc"]').fill('Pain et brioche');
    await page.locator('[data-mo-file]').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.mo-photo');
    assert.ok(db.photos.pain.startsWith('data:image/jpeg;base64,') && inApp('pain').hasPhoto);
    assert.strictEqual(await page.locator('.mo-card [name="desc"]').inputValue(), 'Pain et brioche', 'la saisie reste');
    await page.waitForFunction(() => document.querySelector('.mo-photo').naturalWidth > 0);
    await shot(page, 'pc-options-ticket');
    await page.locator('[data-mo-file]').setInputFiles({ name: 'faux.png', mimeType: 'image/png', buffer: Buffer.from('pas une image') });
    await page.waitForSelector('.mo-ticket .bad');
    let n = writes();
    await act(page, 'photoAsk').click();
    assert.strictEqual(writes(), n, 'demandé d\'abord');
    await act(page, 'photoDrop').click();
    await page.waitForFunction(() => /Ajouter le ticket/.test(document.querySelector('.mo-ticket').textContent));
    assert.strictEqual(db.photos.pain, undefined);
    await act(page, 'reset').click();

    // catégories : un budget, un nom, une nouvelle ; une panne garde la saisie
    await act(page, 'sets').click();
    assert.match(await page.evaluate(() => document.activeElement.textContent), /Catégories et événements/);
    const card = page.locator('.mo-card');
    const line = (name) => card.locator('.mo-set', { hasText: name });
    await line('Loisirs').click();
    assert.strictEqual(await page.evaluate(() => document.activeElement.name), 'name');
    await card.locator('[name="budget"]').fill('80');
    await card.locator('[name="name"]').fill('Sorties');
    assert.match(await card.locator('.mo-set-used').innerText(), /Ses 3 dépenses prendront le nouveau nom/);
    await fits(page, 'catégories');
    await shot(page, 'pc-options-categories');
    await page.keyboard.press('Enter');
    n = writes();
    db.failEdit = 'drop';
    await card.locator('[data-ms="save"]').click();
    await card.locator('.c-say.bad').waitFor();
    assert.strictEqual(await card.locator('[name="name"]').inputValue(), 'Sorties', 'la saisie reste après une panne');
    assert.ok(catOf('Loisirs'));
    await card.locator('[data-ms="save"]').click();
    await line('Sorties').waitFor();
    assert.deepStrictEqual([catOf('Sorties').budget, inApp('jeu').category, catOf('Loisirs')], [80, 'Sorties', undefined]);
    await page.waitForFunction(() => /Sorties[\s\S]*sur 80/.test(document.querySelector('.mo-side').textContent));
    await line('Autre').click();
    assert.ok(await card.locator('[name="name"]').evaluate((x) => x.readOnly), '« Autre » garde son nom');
    await page.keyboard.press('Escape');
    assert.strictEqual(await card.locator('.mo-set-form').count(), 0, 'Échap ferme le formulaire');
    await card.locator('[data-k="category:"]').click();
    await card.locator('[name="name"]').fill('sorties');
    await card.locator('[data-ms="save"]').click();
    await card.locator('.c-say.bad').waitFor();
    assert.match(await card.locator('.c-say.bad').innerText(), /existe déjà/);
    await card.locator('[name="name"]').fill('Musée');
    await card.locator('[data-ms="save"]').click();
    await line('Musée').waitFor();
    // un événement, aussitôt proposé dans une dépense
    await card.locator('[data-k="event:"]').click();
    await card.locator('[name="name"]').fill('Tournoi');
    await card.locator('[data-ms="save"]').click();
    await line('Tournoi').waitFor();
    await page.keyboard.press('Escape');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.mo), 'sets', 'Échap ferme et rend le focus');
    await row(page, 'cine').click();
    await card.locator('[name="eventId"]').selectOption({ label: await card.locator('[name="eventId"] option', { hasText: 'Tournoi' }).innerText() });
    await card.locator('[name="category"]').selectOption('Musée');
    await act(page, 'save').click();
    await page.waitForFunction(() => /Musée · Tournoi/.test(document.querySelector('.mo-row[data-mo-id="cine"]').textContent));
    assert.strictEqual(inApp('cine').eventId, db.events.find((e) => e.name === 'Tournoi').id);
    await page.context().close();
  }

  async function phone(theme) {
    more();
    const page = await open({ phone: true, theme });
    await page.locator('[data-fold="cats"] summary').tap();
    await shot(page, `iphone-${theme}-options-mois`);
    await page.locator('[data-money-month="2026-02"]').tap();
    await rows(page, 2);
    await page.locator('[data-money-month="2026-03"]').tap();
    await rows(page, 9);
    await act(page, 'more').tap();
    await page.locator('[data-mo-set="sort"]').selectOption('name');
    await page.waitForFunction(() => !document.querySelector('.mo-day h3'));
    await fits(page, 'iPhone, filtres');
    await page.locator('.mo-list').scrollIntoViewIfNeeded();
    await shot(page, `iphone-${theme}-options-filtres`);
    const small = await page.evaluate(() => [...document.querySelectorAll('.mo button, .mo select, .mo summary')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 43.5).map((x) => x.className || x.tagName));
    assert.deepStrictEqual(small, [], 'tout se touche : 44 px');
    // les catégories en page ; le geste Retour la ferme, ce qui est tapé reste
    await act(page, 'sets').tap();
    await page.waitForSelector('#moneyBox:not([hidden])');
    assert.strictEqual(await page.locator('#moneyTitle').innerText(), 'Catégories et événements');
    const card = page.locator('#moneyCard');
    await card.locator('.mo-set', { hasText: 'Transport' }).tap();
    await card.locator('[name="budget"]').fill('45,50');
    await fits(page, 'iPhone, catégories');
    await shot(page, `iphone-${theme}-options-categories`);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#moneyBox').hidden);
    await act(page, 'sets').tap();
    assert.strictEqual(await card.locator('[name="budget"]').inputValue(), '45,50');
    await card.locator('[data-ms="save"]').tap();
    await page.waitForFunction(() => !document.querySelector('#moneyCard .mo-set-form'));
    assert.strictEqual(catOf('Transport').budget, 45.5);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#moneyBox').hidden);
    await row(page, 'courses').tap();
    assert.strictEqual(await page.locator('#moneyTitle').innerText(), 'Dépense');
    await page.locator('[data-mo-file]').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('#moneyCard .mo-photo');
    assert.ok(db.photos.courses);
    await fits(page, 'iPhone, ticket');
    await shot(page, `iphone-${theme}-options-ticket`);
    await page.context().close();
  }

  try {
    await pc();
    more();
    const page = await open({ theme: 'light' });
    await act(page, 'more').click();
    await act(page, 'sets').click();
    await shot(page, 'pc-clair-options');
    await page.setViewportSize({ width: 900, height: 700 });
    assert.ok(!(await page.locator('.mo-list').isVisible()) && await page.locator('.mo-sets').isVisible(), 'étroit : à la place de la liste');
    await fits(page, 'PC étroit, catégories');
    await page.context().close();
    for (const theme of ['dark', 'light']) await phone(theme);
    assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
    console.log('argent, options des dépenses : PC et iPhone OK');
  } finally { await close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
