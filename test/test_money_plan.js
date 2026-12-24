// « Préparer le mois » dans Chromium (public/money-plan.js) : revenus, épargne, charges fixes ; ce qu'il reste ; un mois repris
// du précédent, réglé ailleurs entre-temps, une panne ; PC et iPhone. Tout est inventé ; sauté sans Playwright.
/* global document, window -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const { start, MO } = require('./fakes/money-page');

(async () => {
  const t = await start('argent, préparer le mois');
  if (!t) return;
  const { db, open, reset, shot, errors, act, fits, close } = t;
  const again = () => { reset(); db.plans = {}; db.today = `${MO}-23`; db.noKakeibo = false; };
  const planSays = (page, re) => page.waitForFunction((r) => new RegExp(r).test(document.querySelector('.mo-plan')?.textContent || ''), re);

  async function pc() {
    again();
    const page = await open();
    const card = page.locator('.mo-card');
    // pas préparé : le reste des budgets, pour leurs catégories ; une fois préparé, le sien seul
    await planSays(page, '^111,65\\s€ de budget à dépenser[\\s\\S]*ce qu\'il te reste chaque jour');
    await act(page, 'plan').click();
    assert.match(await page.evaluate(() => document.activeElement.textContent), /Préparer le mois/);
    await card.locator('[name="income"]').fill('300');
    await card.locator('[name="savings"]').fill('40');
    await card.locator('[data-mp="more"]').click();
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.k), 'p-name-0');
    await page.keyboard.type('Musique');
    await card.locator('[name="amount"]').fill('8');
    await card.locator('[name="day"]').fill('3');
    await card.locator('[name="category"]').selectOption('Abonnements');
    await card.locator('[data-mp="more"]').click();
    await card.locator('[data-k="p-name-1"]').fill('Forfait');
    await card.locator('[data-k="p-amount-1"]').fill('10');
    assert.match(await card.locator('.mo-left').innerText(), /Il te reste 242\s€ à dépenser/);
    // une relecture pendant la saisie n'efface rien ; Entrée n'enregistre pas ; une erreur est dite, tout reste
    await page.evaluate(() => window.moneyEvent());
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    assert.deepStrictEqual([db.plans, await card.locator('[data-k="p-name-1"]').inputValue()], [{}, 'Forfait']);
    await card.locator('[data-mp="save"]').click();
    await card.locator('.c-say.bad').waitFor();
    assert.match(await card.locator('.mo-charge').nth(1).locator('.c-say.bad').innerText(), /Forfait.*il manque le jour/);
    assert.deepStrictEqual(await page.evaluate(() => [document.activeElement.dataset.k, document.activeElement.getAttribute('aria-invalid')]), ['p-day-1', 'true'], 'la case est marquée et prête');
    await card.locator('[data-k="p-day-1"]').fill('31');
    assert.strictEqual(await card.locator('[aria-invalid], .c-say.bad').count(), 0, 'corrigé : plus de marque');
    await fits(page, 'préparer');
    await shot(page, 'pc-kakeibo-preparer');
    db.failEdit = 'drop';
    await card.locator('[data-mp="save"]').click();
    await page.waitForFunction(() => /pas confirmé/.test(document.querySelector('.mo-pane').textContent));
    await card.locator('[data-mp="save"]').click();
    // Musique (7,99) est déjà passée : son vrai prix compte, une fois ; les autres dépenses du mois : 172,68
    await planSays(page, '^69\\s€ à dépenser d\'ici la fin du mois[\\s\\S]*60\\s€, aujourd\'hui 12\\s€[\\s\\S]*10\\s€ de charges fixes encore à venir[\\s\\S]*Épargne prévue : 40\\s€');
    assert.deepStrictEqual(db.plans[MO].charges.map((c) => [c.name, c.amount, c.day, c.category]), [['Musique', 8, 3, 'Abonnements'], ['Forfait', 10, 31, null]]);
    await page.waitForFunction(() => /Déjà passée : 7,99/.test(document.querySelector('.mo-pane').textContent));
    await shot(page, 'pc-kakeibo-reste');

    // réglé ailleurs pendant la saisie : dit, rien d'écrasé ; « Annuler » prend l'autre version
    await card.locator('[name="income"]').fill('350');
    db.plans[MO].savings = 55;
    await card.locator('[data-mp="save"]').click();
    await page.waitForFunction(() => /réglé ailleurs/.test(document.querySelector('.mo-pane').textContent));
    assert.deepStrictEqual([db.plans[MO].income, db.plans[MO].savings], [300, 55]);
    await card.locator('[data-mp="reset"]').click();
    assert.deepStrictEqual([await card.locator('[name="income"]').inputValue(), await card.locator('[name="savings"]').inputValue()], ['300', '55']);
    // le jour d'une charge est passé et rien ne lui ressemble dans les dépenses : elle n'est plus « à venir »
    db.plans[MO].charges.push({ id: 'l', name: 'Box <b>', amount: 20, day: 5, category: null });
    await page.evaluate(() => window.moneyEvent());
    await planSays(page, '\\b10\\s€ de charges fixes encore à venir[\\s\\S]*Box <b>, prévue le 5 : pas retrouvée dans tes dépenses\\. Ses 20\\s€ restent de côté');
    db.plans[MO].charges.push({ id: 'k', name: 'Cantine', amount: 5.5, day: 22, category: null });
    await page.evaluate(() => window.moneyEvent());
    await planSays(page, '\\b10\\s€ de charges fixes encore à venir[\\s\\S]*2 charges fixes prévues avant aujourd\'hui : pas retrouvées dans tes dépenses \\(Box <b>, Cantine\\)\\. Leurs 25,50\\s€ restent de côté');
    await shot(page, 'pc-kakeibo-passee');
    db.plans[MO].charges.splice(2);
    await page.evaluate(() => window.moneyEvent());
    await page.waitForFunction(() => document.querySelectorAll('.mo-charge').length === 2 && !/retrouvée/.test(document.querySelector('.mo-plan').textContent));
    // retirer une charge, puis fermer : le focus revient
    await card.locator('[data-k="p-less-1"]').click();
    await card.locator('[data-mp="save"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.mo-charge').length === 1 && document.querySelector('[data-mp="save"]').disabled);
    assert.strictEqual(db.plans[MO].charges.length, 1);
    await page.waitForFunction(() => document.activeElement.name === 'income');
    await page.keyboard.press('Escape');
    await page.locator('.mo-sets').waitFor({ state: 'detached' });

    // le mois d'après reprend le réglage ; un mois dépassé est dit sans crier ; le mois passé sans réglage ne demande rien
    await page.locator('[data-money-go="1"]').click();
    await planSays(page, '237\\s€ à dépenser[\\s\\S]*Épargne prévue : 55');
    await act(page, 'plan').click();
    assert.match(await card.innerText(), /Repris de mars\. Vaut pour avril et les mois suivants/);
    await act(page, 'close').click();
    await page.locator('[data-money-go="-1"]').click();
    db.plans[MO].income = 100;
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 9);
    await page.evaluate(() => window.moneyEvent());
    await planSays(page, '136\\s€ de plus que prévu');
    await page.locator('[data-money-go="-1"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 1 && /^250\s€ de budget pas dépensés$/.test(document.querySelector('.mo-plan')?.textContent));
    // une appli sans kakeibo : le reste des budgets seulement, rien à préparer, rien ne se plaint
    db.noKakeibo = true;
    await page.locator('[data-money-go="1"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 9);
    await page.waitForTimeout(200);
    assert.deepStrictEqual([await page.locator('.mo-plan button').count(), await page.locator('.mo-say .c-say').count()], [0, 0]);
    assert.match(await page.locator('.mo-plan').innerText(), /^111,65\s€ de budget pas dépensés$/);
    await page.context().close();
  }

  async function phone(theme) {
    again();
    db.plans[MO] = { income: 300, savings: 40, charges: [{ id: 'm', name: 'Musique', amount: 8, day: 3, category: 'Abonnements' }] };
    const page = await open({ phone: true, theme });
    await planSays(page, '79\\s€ à dépenser');
    assert.strictEqual(await page.evaluate(() => (document.querySelector('.mo-side').innerText.match(/à dépenser|il (?:te )?reste/gi) || []).length), 1, 'un seul reste');
    await fits(page, 'iPhone, ce qui reste');
    await shot(page, `iphone-${theme}-kakeibo-reste`);
    await act(page, 'plan').tap();
    await page.waitForSelector('#moneyBox:not([hidden])');
    const card = page.locator('#moneyCard');
    await card.locator('[name="savings"]').fill('60');
    await fits(page, 'iPhone, préparer');
    const small = await page.evaluate(() => [...document.querySelectorAll('#moneyCard button, #moneyCard input, #moneyCard select')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 43.5).map((x) => x.className));
    assert.deepStrictEqual(small, [], 'tout se touche : 44 px');
    await shot(page, `iphone-${theme}-kakeibo-preparer`);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#moneyBox').hidden);
    await act(page, 'plan').tap();
    assert.strictEqual(await card.locator('[name="savings"]').inputValue(), '60', 'la saisie attend');
    await card.locator('[data-mp="save"]').tap();
    await page.waitForFunction(() => document.querySelector('#moneyCard [data-mp="save"]').disabled);
    // une charge sans jour, au bas d'une longue page : l'erreur et sa case viennent à l'écran, au-dessus du bouton
    await card.locator('[data-mp="more"]').tap();
    await card.locator('[data-k="p-name-1"]').fill('Loyer');
    await card.locator('[data-k="p-amount-1"]').fill('5');
    await card.locator('[data-mp="more"]').tap();
    await card.locator('[data-k="p-name-2"]').fill('Forfait');
    await card.locator('[data-mp="save"]').tap();
    await card.locator('.c-say.bad').waitFor();
    const seen = await page.evaluate(() => {
      const bar = document.querySelector('#moneyCard .mo-acts').getBoundingClientRect().top;
      return ['#moneyCard .c-say.bad', '#moneyCard [aria-invalid="true"]'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.top >= 0 && r.bottom <= bar && document.elementFromPoint(r.left + 20, r.top + r.height / 2)?.closest(s) !== null; });
    });
    assert.deepStrictEqual(seen, [true, true], 'à l\'écran');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.k), 'p-day-1');
    await shot(page, `iphone-${theme}-kakeibo-erreur`);
    await card.locator('[data-mp="reset"]').tap();
    await page.goBack();
    await planSays(page, '59\\s€ à dépenser[\\s\\S]*Épargne prévue : 60');
    await page.context().close();
  }

  try {
    await pc();
    for (const theme of ['dark', 'light']) await phone(theme);
    assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
    console.log('argent, préparer le mois : PC et iPhone OK');
  } finally { await close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
