// L'onglet « Dépenses » de l'écran Argent dans Chromium (public/money-view.js, public/app/money.js, public/m/money.js) : le
// mois, les budgets, la recherche, une dépense changée, changée ailleurs entre-temps, supprimée puis rendue, la clé en lecture
// seule ou refusée, l'appli injoignable, un mois vide, pas branché ; clavier ; PC et iPhone, clair et sombre. Faux Mes
// Dépenses, tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, window, goScreen -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const [repo] = require('./env').args;
const { start, MO, EVIL } = require('./fakes/money-page');
// the fake month is fixed: once its year is past, the screen writes it next to a day
const YEAR = MO.startsWith(`${new Date().getFullYear()}-`) ? '' : ` ${MO.slice(0, 4)}`;
const View = require(repo + '/public/money-view.js');

// ---------- sans navigateur ----------
{
  const e = { amount: 12, desc: 'Pain', category: 'Autre', date: '2026-03-01', note: '', myShare: null, sharedWith: '', eventId: null };
  const v = View.valuesOf(e);
  assert.deepStrictEqual(View.changes(e, v), {}, 'rien de touché : rien à envoyer');
  assert.deepStrictEqual(View.changes(e, { ...v, amount: '12' }), {}, 'le même montant écrit autrement');
  assert.deepStrictEqual(View.changes(e, { ...v, amount: '12,5', shared: true, myShare: '6' }), { amount: 12.5, myShare: 6 });
  assert.deepStrictEqual(View.changes(e, { ...v, amount: 'abc' }), { amount: 'abc' }, 'illisible : le serveur le dit');
  assert.strictEqual(View.shift('2026-01', -1), '2025-12');
  const h = View.monthHtml({ month: MO, spent: 50, budget: { planned: 40, spent: 50, names: [EVIL] }, categories: [{ name: EVIL, spent: 50, budget: 40, tint: 3 }] }, { open: true });
  assert.ok(/^<div class="mo-month">\s*<p class="mo-total">/.test(View.monthHtml({ month: MO, spent: 50, categories: [] })), 'seul : ni titre ni flèches, l\'écran dessine les siens');
  const budget = (spent, names) => (/<p class="mo-budget">(.*?)<\/p>/.exec(View.monthHtml({ month: MO, spent, budget: { planned: 40, spent: 20, names }, categories: [] })) || [])[1].replace(/\s/g, ' ');
  assert.deepStrictEqual([budget(50, ['A', 'B']), budget(20, ['A']), budget(50, ['A', 'B', 'C', 'D'])], ['20,00 € sur 40 € de budget, pour A et B seulement', '20,00 € sur 40 € de budget, pour A', '20,00 € sur 40 € de budget, pour 4 catégories seulement']);
  assert.ok(!h.includes('<img') && h.includes('10,00') && h.includes('de trop') && h.includes('data-money-open="2026-03"'));
}

(async () => {
  const t = await start('argent, écran des dépenses');
  if (!t) return;
  const { app, db, srv, open, reset, inApp, writes, shot, errors, row, act, fits, saved, close } = t;
  try {
    // ---------- PC : lire, chercher, filtrer ----------
    reset();
    let page = await open();
    const side = page.locator('.mo-side');
    assert.match(await side.innerText(), /Mars[\s\S]*180,67\s€\s+dépensés\s[\s\S]*138,35\s€ sur 250\s€ de budget, pour Loisirs et Alimentation seulement[\s\S]*60,00\s€ de revenus/, 'ta part seulement, revenus à part');
    assert.match(await side.innerText(), /Loisirs\s+72,00\s€\s+22,00\s€ de trop, sur 50\s€/);
    assert.match(await page.locator('.mo-rows').innerText(), /Lundi 23 mars[\s\S]*Boulangerie Milou[\s\S]*−4,20\s€[\s\S]*Dimanche 22 mars/);
    assert.match(await row(page, 'resto').innerText(), /partagé avec Zoé[\s\S]*−24,00\s€[\s\S]*sur 48,00\s€/);
    assert.match(await row(page, 'paie').innerText(), /\+60,00/);
    assert.deepStrictEqual([await page.locator('.mo-app').count(), await page.locator('#moTabSpend').getAttribute('aria-selected')], [0, 'true'], 'ouvert dans le cadre ; « Ouvrir Mes Dépenses » est en haut de l\'écran');
    assert.strictEqual(await page.locator('.mo img').count(), 0, 'un nom piégé reste du texte');
    await fits(page, 'PC');
    await shot(page, 'pc-sombre-liste');
    await page.locator('.mo-q').fill('tram');
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 1);
    assert.match(await page.locator('.mo-list').innerText(), /1 dépense trouvée, dans tous les mois[\s\S]*14 février[\s\S]*Tram/);
    await page.locator('.mo-q').fill('62,50');
    await page.waitForFunction(() => /Jeu de société/.test(document.querySelector('.mo-rows').textContent) && document.querySelectorAll('.mo-row').length === 1);
    await page.locator('.mo-q').fill('zzz');
    await page.waitForSelector('.mo-rows .c-void');
    await act(page, 'clear').click();
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 9);
    assert.ok(await page.evaluate(() => document.activeElement.matches('.mo-q')));
    await page.locator('[data-money-cat="Loisirs"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 2);
    assert.strictEqual(await page.locator('.mo-sel').inputValue(), 'Loisirs');
    await page.locator('.mo-sel').selectOption('');
    await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 9);

    // ---------- PC : au clavier, une dépense changée ; Entrée n'enregistre pas ----------
    await row(page, 'pain').focus();
    await page.keyboard.press('ArrowDown');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.moId), 'train');
    await page.keyboard.press('End');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.moId), 'musique');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.match(await page.evaluate(() => document.activeElement.textContent), /Billets de train/, 'Entrée ouvre et mène à la fiche');
    const card = page.locator('.mo-card');
    assert.match(await card.innerText(), new RegExp(`Débitée le 24 mars${YEAR}, reliée à ta banque`));
    assert.strictEqual(await card.locator('[name="note"]').inputValue(), 'aller simple', 'la référence ne se montre pas');
    assert.ok(!(await card.locator('[name="category"]').innerText()).includes('Revenus'), 'un débit de la banque ne devient pas un revenu');
    assert.ok(await act(page, 'save').isDisabled(), 'rien de changé');
    await shot(page, 'pc-sombre-fiche');
    await card.locator('[name="desc"]').fill('Billets pour Lyon');
    await card.locator('[name="amount"]').fill('32,40');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert.strictEqual(writes(), 0, 'Entrée n\'enregistre pas');
    // une relecture pendant la saisie n'efface rien, ni le curseur
    await page.evaluate(() => { document.activeElement.setSelectionRange(2, 2); });
    inApp('pain').desc = 'Boulangerie du coin';
    srv.spending.cache = null;
    await page.evaluate(() => window.fetch('/api/money/undo', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{"id":"rien"}' }));
    await page.evaluate(() => { document.dispatchEvent(new Event('x')); window.moneyEvent(); });
    await page.waitForFunction(() => /Boulangerie du coin/.test(document.querySelector('.mo-rows').textContent));
    assert.deepStrictEqual(await page.evaluate(() => [document.activeElement.name, document.activeElement.value, document.activeElement.selectionStart]), ['amount', '32,40', 2]);
    await page.keyboard.press('Escape');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.moId), 'train', 'Échap revient à la ligne');
    assert.match(await page.locator('.mo-list').innerText(), /Pas encore enregistrée[\s\S]*Billets de train[\s\S]*à enregistrer/, 'ce qui est tapé attend');
    await page.locator('[data-mo-draft="train"]').click();
    assert.strictEqual(await card.locator('[name="amount"]').inputValue(), '32,40');
    await act(page, 'save').click();
    await saved(page);
    assert.deepStrictEqual([inApp('train').desc, inApp('train').amount, inApp('train').note, inApp('train').eventId, inApp('train').bankDate], ['Billets pour Lyon', 32.4, 'aller simple · réf. cortex m0a1b2c3d', 'ev1', `${MO}-24`], 'référence, événement et banque gardés');
    await page.waitForFunction(() => /−32,40/.test(document.querySelector('.mo-row[data-mo-id="train"]').textContent));

    // partager : la moitié est proposée ; un montant illisible est dit, la saisie reste
    await row(page, 'courses').click();
    await card.locator('[name="shared"]').check();
    assert.strictEqual(await card.locator('[name="myShare"]').inputValue(), '19,08');
    await card.locator('[name="amount"]').fill('douze');
    await act(page, 'save').click();
    await page.waitForSelector('.mo-card-say .c-say');
    assert.match(await card.locator('.mo-card-say').innerText(), /Montant invalide/);
    assert.strictEqual(await card.locator('[name="amount"]').inputValue(), 'douze');
    await act(page, 'reset').click();
    assert.strictEqual(await card.locator('[name="amount"]').inputValue(), '38,15');

    // changée ailleurs entre-temps
    await row(page, 'cine').click();
    await card.locator('[name="desc"]').fill('Cinéma avec Ada');
    Object.assign(inApp('cine'), { amount: 11, note: 'séance du soir' });
    let before = writes();
    await act(page, 'save').click();
    await page.waitForSelector('.mo-conflict');
    assert.strictEqual(writes(), before, 'rien d\'écrit par-dessus l\'autre version');
    assert.match(await card.locator('.mo-conflict').innerText(), /Montant : 9,50\s€ 11,00\s€[\s\S]*Note : vide séance du soir/);
    await shot(page, 'pc-sombre-changee-ailleurs');
    await act(page, 'mine').click();
    await saved(page);
    await page.waitForFunction(() => /Cinéma avec Ada[\s\S]*−11,00/.test(document.querySelector('.mo-rows').textContent));
    assert.deepStrictEqual([inApp('cine').desc, inApp('cine').amount, inApp('cine').note], ['Cinéma avec Ada', 11, 'séance du soir'], 'les deux changements sont gardés');

    // la réponse perdue après l'écriture : c'est enregistré, une fois
    await card.locator('[name="desc"]').fill('Cinéma');
    db.failEdit = 'lost';
    before = writes();
    await act(page, 'save').click();
    await page.waitForFunction(() => document.querySelector('.mo-card-name').textContent === 'Cinéma');
    assert.deepStrictEqual([inApp('cine').desc, writes() - before], ['Cinéma', 1]);
    // coupé avant : la saisie reste et le second essai passe
    await card.locator('[name="desc"]').fill('Cinéma Rex');
    db.failEdit = 'drop';
    await act(page, 'save').click();
    await page.waitForSelector('.mo-card-say .c-say');
    assert.deepStrictEqual([inApp('cine').desc, await card.locator('[name="desc"]').inputValue()], ['Cinéma', 'Cinéma Rex']);
    await act(page, 'save').click();
    await page.waitForFunction(() => document.querySelector('.mo-card-name').textContent === 'Cinéma Rex');
    assert.strictEqual(inApp('cine').desc, 'Cinéma Rex');

    // le ticket
    await row(page, 'jeu').click();
    await act(page, 'photo').click();
    await page.waitForSelector('.mo-photo');

    // supprimer : demandé, puis annulable, sans rien écrire
    before = writes();
    await act(page, 'ask').click();
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.mo), 'keep', 'le geste sûr a le focus');
    await page.keyboard.press('Escape');
    assert.strictEqual(await act(page, 'remove').count(), 0);
    await act(page, 'ask').click();
    await shot(page, 'pc-sombre-supprimer');
    await act(page, 'remove').click();
    await page.waitForSelector('.mo-undo .c-say');
    assert.strictEqual(await row(page, 'jeu').count(), 0);
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.mo), 'undo');
    await shot(page, 'pc-sombre-annuler');
    await page.keyboard.press('Enter');
    await row(page, 'jeu').waitFor();
    assert.strictEqual(writes(), before, 'annulée : rien n\'a été écrit');
    srv.money.undoMs = 700;
    await row(page, 'jeu').click();
    await act(page, 'ask').click();
    await act(page, 'remove').click();
    await page.waitForFunction(() => !document.querySelector('.mo-undo .c-say'), null, { timeout: 5000 });
    for (let i = 0; i < 40 && inApp('jeu'); i++) await page.waitForTimeout(50);
    assert.strictEqual(inApp('jeu'), undefined, 'supprimée dans Mes Dépenses');
    assert.strictEqual(writes(), before + 1);
    srv.money.undoMs = 10e3;

    // ajouter : la fenêtre qui existe déjà ; un autre mois, vide
    await act(page, 'add').click();
    await page.waitForSelector('#spendAddModal:not(.hidden)');
    await page.keyboard.press('Escape');
    await page.locator('[data-money-go="1"]').click();
    await page.waitForFunction(() => /Aucune dépense en avril/.test(document.querySelector('.mo-rows').textContent));
    assert.match(await side.innerText(), /Avril[\s\S]*0,00\s€/);
    await shot(page, 'pc-sombre-mois-vide');
    await page.locator('[data-money-go="-1"]').focus();
    await page.keyboard.press('Enter');
    await row(page, 'pain').waitFor();
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.moneyGo), '-1', 'la flèche garde le focus');

    // Mes Dépenses injoignable : la dernière liste reste, avec son heure ; puis de retour
    db.down = true;
    srv.spending.cache = null;
    await page.evaluate(() => window.moneyEvent());
    await page.waitForSelector('.mo-say .c-say.bad');
    assert.match(await page.locator('.mo-say').innerText(), /Liste lue à \d\d h \d\d/);
    assert.ok(await row(page, 'pain').count());
    await shot(page, 'pc-sombre-injoignable');
    db.down = false;
    await act(page, 'retry').click();
    await page.waitForFunction(() => !document.querySelector('.mo-say .c-say'));
    await page.context().close();

    // ---------- PC : la colonne du mois de « Mon compte » mène au même mois ici ----------
    reset();
    page = await open();
    await page.locator('#moTabAccount').click();
    await page.waitForSelector('#acMonth:not(.hidden) .mo-month');
    assert.strictEqual(await page.locator('#acMonth .mo-nav').count(), 0, 'un seul nom de mois');
    { // connexion lente : deux clics reculent de deux mois, et un mois n'est jamais montré avec les montants d'un autre
      let free; const go = new Promise((r) => { free = r; });
      await page.route('**/api/money/month?*', async (r) => { await go; await r.fallback(); });
      const [first, before] = [await page.locator('#acMonth [data-mo-go]').first().getAttribute('data-mo-go'), await page.innerText('#acMonth .mo-total')];
      for (let i = 0; i < 2; i++) await page.locator('#acMonth [data-mo-go]').first().click();
      const two = new Date(Number(first.slice(0, 4)), Number(first.slice(5)) - 1 - 2, 15, 12);
      assert.strictEqual(await page.locator('#acMonth [data-mo-go]').first().getAttribute('data-mo-go'), `${two.getFullYear()}-${String(two.getMonth() + 1).padStart(2, '0')}`);
      assert.notStrictEqual(await page.innerText('#acMonth .mo-total'), before, 'les montants d\'avant ne restent pas');
      free();
      await page.waitForSelector('#acMonth .mo-total:not(:has(.c-sk))');
      await page.unroute('**/api/money/month?*');
    }
    for (let i = 0; i < 40 && await page.locator('#acMonth [data-mo-go]').first().getAttribute('data-mo-go') !== '2026-02'; i++) { await page.locator('#acMonth [data-mo-go]').first().click(); await page.waitForTimeout(60); }
    await page.waitForFunction(() => /180,67/.test(document.querySelector('#acMonth').textContent));
    assert.match(await page.locator('#acMonth').innerText(), /^Mars[^\n]*\s+180,67\s€\s+dépensés\s[\s\S]*138,35\s€ sur 250\s€ de budget[\s\S]*Loisirs/);
    await shot(page, 'pc-sombre-mon-compte');
    await page.locator('#acMonth [data-mo-open]').click();
    await row(page, 'pain').waitFor();
    await page.context().close();

    // ---------- PC : clair, fenêtre étroite ----------
    reset();
    page = await open({ theme: 'light' });
    await row(page, 'resto').click();
    await fits(page, 'PC clair');
    await shot(page, 'pc-clair');
    await page.context().close();
    page = await open({ width: 900, height: 700 });
    await row(page, 'resto').click();
    assert.ok(!(await page.locator('.mo-list').isVisible()), 'étroit : la fiche prend la place de la liste');
    assert.ok(await page.evaluate(() => document.querySelector('.mo-card').contains(document.activeElement)));
    await fits(page, 'PC étroit');
    await shot(page, 'pc-etroit-fiche');
    await act(page, 'close').click();
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.moId), 'resto');
    await fits(page, 'PC étroit, liste');
    await shot(page, 'pc-etroit-liste');
    await page.context().close();

    // ---------- ＋ ouvert d'ici : une dépense d'office ; ailleurs, rien ne change ----------
    const kinds = (p) => p.locator('#addBox .c-kinds [aria-pressed="true"]').innerText();
    const known = (p) => p.waitForFunction(() => { const b = document.querySelector('#addBox [data-k="spend"]'); return b && !b.hidden; });
    for (const phone of [false, true]) {
      reset();
      page = await open({ phone, theme: 'light' });
      const plus = async () => { await page.locator(phone ? '#plus' : '#actAdd').click(); await known(page); };
      const shut = () => (phone ? page.locator('#addClose').click() : page.keyboard.press('Escape'));
      await plus();
      assert.strictEqual(await kinds(page), 'Dépense', 'avant de taper');
      await page.locator('#addInput').fill('boulangerie 4,20');
      assert.strictEqual(await kinds(page), 'Dépense');
      assert.match(await page.locator('#addBox .c-facts').innerText(), /4,20\s€/);
      await shot(page, `${phone ? 'iphone-clair' : 'pc'}-plus`);
      // il choisit autre chose : gardé ; la phrase laissée là garde son type sur un autre écran
      await page.locator('#addBox [data-k="note"]').click();
      await shut();
      await plus();
      assert.strictEqual(await kinds(page), 'Note', 'son choix reste');
      await page.locator('#addBox [data-k="spend"]').click();
      await shut();
      await page.evaluate(() => goScreen('mails'));
      await plus();
      assert.strictEqual(await kinds(page), 'Dépense', 'la phrase commencée dans Argent');
      await page.locator('#addInput').fill('');
      await page.locator('#addInput').fill('boulangerie 4,20');
      assert.strictEqual(await kinds(page), 'Tâche', 'ailleurs, la phrase décide comme avant');
      assert.strictEqual(db.expenses.length, 10, 'rien n\'est parti');
      await page.context().close();
    }

    // ---------- iPhone ----------
    for (const theme of ['dark', 'light']) {
      reset();
      page = await open({ phone: true, theme });
      await fits(page, 'iPhone ' + theme);
      assert.strictEqual(await page.locator('.mo-app').getAttribute('href'), app.url, '« Ouvrir Mes Dépenses »');
      await shot(page, `iphone-${theme}-liste`);
      const small = await page.evaluate(() => [...document.querySelectorAll('.mo button, .mo a, .mo input, .mo select, .mo summary')].filter((x) => x.offsetParent && !x.matches('.mo-q') && x.getBoundingClientRect().height < 43.5).map((x) => x.className || x.tagName));
      assert.deepStrictEqual(small, [], 'tout se touche : 44 px');
      await page.locator('.mo-fold summary').tap();
      await page.locator('[data-money-cat="Loisirs"]').tap();
      await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 2);
      assert.ok(await page.locator('.mo-fold').getAttribute('open') !== null, 'les budgets restent dépliés');
      await shot(page, `iphone-${theme}-budgets`);
      await page.locator('[data-money-cat="Loisirs"]').tap();
      await page.waitForFunction(() => document.querySelectorAll('.mo-row').length === 9);
      await row(page, 'resto').tap();
      await page.waitForSelector('#moneyBox:not([hidden])');
      await fits(page, 'iPhone, fiche ' + theme);
      await shot(page, `iphone-${theme}-fiche`);
      await page.locator('#moneyCard [name="myShare"]').fill('20');
      await page.goBack(); // le geste Retour
      await page.waitForFunction(() => document.querySelector('#moneyBox').hidden);
      assert.match(await page.locator('.mo-say').innerText(), /Pas encore enregistrée/);
      await row(page, 'resto').tap();
      await act(page, 'save').tap();
      await page.waitForFunction(() => /−20,00/.test(document.querySelector('.mo-row[data-mo-id="resto"]').textContent));
      assert.deepStrictEqual([inApp('resto').myShare, inApp('resto').amount, inApp('resto').sharedWith], [20, 48, 'Zoé']);
      await act(page, 'ask').tap();
      await act(page, 'remove').tap();
      await page.waitForFunction(() => document.querySelector('#moneyBox').hidden && document.querySelector('.mo-undo .c-say'));
      await act(page, 'undo').tap();
      await row(page, 'resto').waitFor();
      await page.context().close();
    }

    // ---------- clé en lecture seule, clé refusée, pas branché ----------
    reset();
    const client = srv.spending.client;
    page = await open();
    const real = client.call; // la clé change de droit dans l'appli : elle ne fait plus que lire
    client.call = (method, ...a) => (method === 'GET' ? real.call(client, method, ...a) : Promise.reject(Object.assign(new Error('Cette clé est en lecture seule.'), { code: 'readonly', status: 409 })));
    await row(page, 'pain').click();
    await page.locator('.mo-card [name="desc"]').fill('Pain');
    await act(page, 'save').click();
    await page.waitForFunction(() => /Ta clé ne permet que de lire/.test(document.querySelector('.mo-say').textContent));
    assert.strictEqual(await act(page, 'save').count(), 0, 'plus rien à enregistrer avec cette clé');
    assert.ok(await page.locator('.mo-card [name="desc"]').isDisabled());
    await shot(page, 'pc-sombre-lecture-seule');
    delete client.call;
    client.disconnect();
    await page.evaluate(() => window.moneyEvent());
    await page.waitForSelector('.mo-off');
    assert.match(await page.locator('.mo-list').innerText(), /n'est pas branché/);
    await shot(page, 'pc-sombre-pas-branche');
    await page.context().close();

    assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
    console.log('argent, écran des dépenses : PC et iPhone, clair et sombre OK');
  } finally { await close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
