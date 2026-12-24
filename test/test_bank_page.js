// Les cartes des opérations de la banque (public/bank-card-view.js, public/app/bank-cards.js, public/m/spend.js) : Argent du PC
// et « À valider » du téléphone, clair et sombre. Les deux dates, le mail relié, demandé, changé ou retiré, la question de
// l'agenda, « C'est la même » ou « C'est une autre », la rentrée d'argent, « N déjà là », « Envoyer plusieurs » ; un libellé
// piégé reste du texte ; sans banque, rien. Fausse banque, faux Mes Dépenses, tout est inventé ; sauté sans Playwright.
// CORTEX_SHOTS : le dossier des captures.
/* global document, innerWidth, window, goScreen, pendLots, spendLots -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'bank-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { mailItem, dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const long = (d) => { const [y, m, j] = d.split('-').map(Number); return `${j === 1 ? '1er' : j} ${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][m - 1]}${y === new Date().getFullYear() ? '' : ` ${y}`}`; };
let uid = 0;
const bill = (shop, amount, ago) => { uid++; return mailItem({ uid, messageId: `<g${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase()}.fr` }, subject: `Votre facture ${shop} FA-${1000 + uid}`, text: `Montant total TTC : ${String(amount).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString() }, { id: 'a1', label: 'boite' }); };

const EVIL = { ref: 'evil', label: 'ACHAT CB <img src=x onerror="window.piege=1"> "\'', amount: -3.33, bookedOn: ymd(9), paidOn: ymd(9) };
function world() {
  uid = 0;
  const there = Array.from({ length: 180 }, (_, i) => op('TEPAL', 20 + i / 100, ymd(i % 80)));
  const ops = {
    bar: op('LE COMPTOIR', 18, ymd(2), { ref: 'bar' }), velta: op('VELTA', 31.42, ymd(3), { ref: 'velta' }), dupin: op('SARL DUPIN', 9.99, ymd(4), { ref: 'dupin' }),
    zephyr: op('ZEPHYR', 12, ymd(5), { ref: 'zephyr' }), pay: { ref: 'pay', label: 'VIREMENT DE MME INVENTEE', amount: 40, bookedOn: ymd(6), paidOn: null },
    lina: { ref: 'lina', label: 'VIREMENT A MLE LINA DORVAL COURSES DU WEEK END', amount: -27.4, bookedOn: ymd(1), paidOn: null },
    sub: { ref: 'sub', label: 'PRELEVEMENT DE TELEFIB REF : AB12', amount: -15.5, bookedOn: ymd(7), paidOn: null }, evil: EVIL,
  };
  return {
    ops: [...Object.values(ops), ...there],
    mails: [bill('Velta', 31.42, 4), bill('Quivel', 9.99, 4), bill('Mirvo', 55, 1), bill('Orban', 77, 6), bill('Pravo', 44, 40)],
    shops: [{ word: 'tepal', name: 'Tepal', category: 'Alimentation' }, { word: 'comptoir', name: 'Le Comptoir', category: 'Loisirs' }, { word: 'telefib', name: 'Telefib', category: 'Abonnements' }, { word: 'velta', name: 'Velta', category: 'Autre' }],
    expenses: [...there.map((o, i) => ({ id: 'e' + i, desc: 'Tepal', note: '', amount: -o.amount, category: 'Alimentation', date: o.paidOn, myShare: null, sharedWith: '' })),
      { id: 'E9', desc: 'Pizza avec Zoé', note: '', amount: 12, category: 'Loisirs', date: ymd(6), myShare: 6, sharedWith: 'Zoé' }],
    events: [{ id: 'E1', title: 'Bar avec Zoé', start: new Date(ymd(4) + 'T20:00:00').toISOString(), end: new Date(ymd(4) + 'T23:00:00').toISOString() },
      { id: 'E2', title: 'Dentiste', start: new Date(ymd(2) + 'T09:30:00').toISOString(), end: new Date(ymd(2) + 'T10:00:00').toISOString(), location: 'Rue Inventée' }],
  };
}

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('banque, écrans : sautés (pas de Chromium) OK');
    return;
  }
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank([]);
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const at = `http://localhost:${srv.port}`;
  const reset = async () => {
    const w = world();
    bank.state = 'ok'; bank.error = null; bank.list = w.ops;
    await srv.spendBatch.done;
    if (srv.spendBatch.status().items.length) srv.spendBatch.seen();
    for (const [k, v] of [...srv.vault.items]) if (v.kind === 'mail') srv.vault.items.delete(k);
    for (const m of w.mails) srv.vault.items.set(m.id, m);
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {} });
    Object.assign(app.db, { expenses: w.expenses, shops: w.shops, refs: {}, fail: null, seen: [] });
    srv.bankBox.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {} };
    srv.bankBox.events = () => w.events;
    srv.bankBox.linking = null;
    Object.assign(srv.spendBatch, { gapMs: 5, delayMs: 0 }); // les dix secondes d'attente : test_spend_lots_page
    srv.bankBox.linkWaitMs = 0;
    srv.spending.rescan();
    await srv.spending.list({ fresh: true });
    await srv.bankBox.list({ fresh: true });
  };
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(200); await m.screenshot({ path: path.join(shots, `${m.who}-${name}.png`) }); } };
  async function open(phone, scheme) {
    const ctx = await browser.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }), colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.phone = phone;
    m.who = `${phone ? 'telephone' : 'pc'}-${scheme === 'light' ? 'clair' : 'sombre'}`;
    await m.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    if (phone) await m.click('[data-pend]');
    else await m.waitForFunction(async () => { const v = document.querySelector('#spendView'); if (v.classList.contains('hidden')) await goScreen('spend'); return !v.classList.contains('hidden') && document.querySelector('#spList [data-k]'); }, null, { polling: 150 });
    await m.waitForSelector('#spPile .sp-card');
    return m;
  }
  const card = (m) => m.locator('#spPile .sp-card');
  const text = async (m) => (await card(m).innerText()).replace(/[\u00a0\u202f]/g, ' ');
  // la carte de cette opération
  const go = async (m, ref) => {
    if (!m.phone) { await m.click(`#spList [data-k="b:${ref}"]`); await m.waitForSelector(`.sp-card[data-sp="${ref}"]`); return; }
    for (const way of ['[data-next]', '[data-prev]']) for (let i = 0; i < 12 && await card(m).getAttribute('data-sp') !== ref && await m.getAttribute(`#spPile ${way}`, 'aria-disabled') !== 'true'; i++) await m.click(`#spPile ${way}`);
    assert.strictEqual(await card(m).getAttribute('data-sp'), ref);
  };
  const more = (m, on = true) => card(m).locator('.sp-more').evaluate((d, x) => { d.open = x; }, on);
  const fits = async (m, what) => {
    assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${m.who}, ${what} : rien ne déborde`);
    const out = await m.evaluate(() => [...document.querySelectorAll('#spPile *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName).slice(0, 5));
    assert.deepStrictEqual(out, [], `${m.who}, ${what} : rien ne sort de l'écran`);
    if (m.phone) assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('#spPile .bk button, #spPile .bk-duo button, #pendLow button')].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent)), [], `${m.who}, ${what} : 44 px`);
  };

  async function tour(phone, scheme) {
    await reset();
    const m = await open(phone, scheme);
    const low = phone ? '#pendLow' : '#spList';
    // presque tout est déjà là : pas 180 cartes. Le PC a une ligne par opération (test_account_page)
    if (phone) assert.match(await m.innerText(low), /180 opérations déjà là/);
    // le lot « À relier à ta banque » : dit ce que ça change, un seul clic, rien avant
    const lots = phone ? '#pendLots' : '#spLots';
    await m.click(`${lots} [data-sl="link"]`);
    assert.match(await m.innerText('.sl-in'), /Rien n'est ajouté, rien n'est payé, ton total ne change pas\.[\s\S]*180 lignes/);
    assert.deepStrictEqual(app.db.refs, {});
    await snap(m, '0-deja-la');
    await m.click('[data-sl-go]');
    await m.waitForFunction((s) => /180 dépenses reliées à leur paiement\./.test(document.querySelector(s).innerText), lots);
    await m.click(`${lots} [data-sl-seen]`);
    assert.strictEqual(await m.locator(`${lots} [data-sl="link"]`).count(), 0);
    assert.strictEqual(Object.keys(app.db.refs).length, 180);
    // la suite regarde les cartes une par une : sans les lots, elles y sont toutes (comme quand ils ne se lisent pas)
    await m.route('**/api/spending/lots', (r) => r.fulfill({ json: { ready: false, lots: [], hold: {}, pairs: [], typed: [], runs: [], count: {}, linking: null } }));
    await m.evaluate((p) => (p ? pendLots() : spendLots()).load(), phone);
    const n = await m.innerText('#spPile [data-n]');
    assert.match(n, / sur 8$/, 'huit opérations ; les cinq mails n\'ont pas de carte à eux');
    // une seule ligne d'aide sur le téléphone : quoi faire, combien il en reste ; les onglets comptent sur le PC
    if (phone) assert.strictEqual(await m.innerText('#spPile .sp-help'), 'Réponds à chaque carte. Il en reste 8 : 6 nouvelles, 1 à comparer, 1 rentrée d\'argent.');
    else {
      const tabs = (await m.locator('#spendTabs [role=tab]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '));
      for (const want of ['À ajouter 6', 'À comparer 1']) assert.ok(tabs.includes(want), tabs.join());
    }

    // une nouvelle : une question, le nom lisible, le motif en petit, la catégorie à choisir ; le reste est replié
    await go(m, 'lina');
    let t = await text(m);
    assert.match(t, /^Tu l'ajoutes à tes dépenses \?\s+27,40 €[\s\S]*Virement à Lina Dorval\s+Courses du week end/);
    assert.ok(t.includes('Sur ton compte le ' + long(ymd(1))));
    assert.match(t, /Pas encore dans tes dépenses\s+Aucune autre de 27,40 €, vérifié à \d+ h/);
    assert.match(t, /Ignorer\s+Ajouter$/);
    assert.ok(!/VIREMENT A MLE|Aucun mail|Date de la banque|La partager|Tout modifier/.test(t), t);
    assert.match(await card(m).locator('[data-sp-pick][aria-pressed=true]').innerText(), /Alimentation$/, 'choisie d\'avance, d\'après le motif');
    assert.ok(await card(m).locator('[data-sp-pick]').count() >= 3);
    await fits(m, 'nouvelle');
    await snap(m, '1-nouvelle');
    // une autre, puis la première : un clic chacune
    await card(m).locator('[data-sp-pick]:not([aria-pressed=true])').first().click();
    assert.strictEqual(await card(m).locator('[data-sp-pick="Alimentation"]').getAttribute('aria-pressed'), 'false');
    await card(m).locator('[data-sp-pick="Alimentation"]').click();
    // « Détails » : le texte exact de la banque
    await more(m);
    assert.match(await text(m), /VIREMENT A MLE LINA DORVAL COURSES DU WEEK END/);
    await fits(m, 'détails');
    await snap(m, '1-nouvelle-details');
    await card(m).locator('[data-main]').click();
    await m.waitForFunction(() => /Lina Dorval : ajoutée/.test(document.querySelector('#spPile [data-said]').textContent));
    assert.deepStrictEqual([app.db.expenses.at(-1)].map((x) => [x.desc, x.note, x.category, x.amount]), [['Virement à Lina Dorval', 'Courses du week end', 'Alimentation', 27.4]]);
    assert.notStrictEqual(await card(m).getAttribute('data-sp'), 'lina', 'la suivante arrive seule');

    // le bar : payé, débité, et la question de l'agenda
    await go(m, 'bar');
    t = await text(m);
    assert.ok(t.includes(`Payé le ${long(ymd(2))}`), t);
    assert.match(t, /Bar avec Zoé : ton agenda dit le .+, payé le /);
    assert.match(t, /Ce jour-là : Dentiste, 9 h 30 \(Rue Inventée\)/);
    assert.ok(!/Aucun mail trouvé|Débité le/.test(t), 'ce qui n\'apprend rien est replié');
    assert.strictEqual(await card(m).locator('[data-sp-pick][aria-pressed=true]').innerText().then((x) => x.replace(/^\S+ /, '')), 'Loisirs', 'devinée : montrée choisie');
    assert.strictEqual(await card(m).locator('[data-main]').isEnabled(), true, 'l\'agenda ne bloque rien');
    await fits(m, 'bar');
    // la question se voit sans défiler, au-dessus des boutons
    const [q, acts] = [await card(m).locator('.bk-row.ask').first().boundingBox(), await card(m).locator('.sp-acts').boundingBox()];
    assert.ok(q.y + q.height <= acts.y + 1, `${m.who} : la question de l'agenda reste visible (${Math.round(q.y + q.height)} / ${Math.round(acts.y)})`);
    await snap(m, '2-agenda');
    await more(m);
    t = await text(m);
    assert.match(t, /Aucun mail trouvé/);
    assert.ok(t.includes('Débité le ' + long(ymd(0))), t);
    await more(m, false);
    // la catégorie se change ; ni montant ni date
    await card(m).locator('[data-sp-open=category]').click();
    await card(m).locator('select[name=category]').selectOption('Autre');
    assert.match(await card(m).locator('[data-sp-open=category]').innerText(), /Autre$/);
    assert.deepStrictEqual(await card(m).locator('select[name=category] option').allInnerTexts().then((l) => l.some((x) => /Revenus/.test(x))), false);
    assert.strictEqual(await card(m).locator('input[name=amount]:visible, input[name=date]:visible, [data-sp-open=amount], [data-sp-open=date]').count(), 0);
    await card(m).locator('[data-main]').click();
    await m.waitForFunction(() => /ajoutée/.test(document.querySelector('#spPile [data-said]').textContent));
    let e = app.db.expenses.at(-1);
    assert.deepStrictEqual([e.desc, e.amount, e.date, e.category], ['Le Comptoir', 18, ymd(2), 'Autre']);

    // le mail relié : retiré, retrouvé
    await go(m, 'velta');
    assert.match(await text(m), /Relié à ce mail[\s\S]*même montant, même marchand/);
    await fits(m, 'mail relié');
    await snap(m, '3-mail-relie');
    await card(m).locator('[data-bk-no]').click();
    await m.waitForFunction(() => !document.querySelector('#spPile [data-bk-no]'));
    await m.waitForTimeout(900); // la carte relue : « Aucun mail trouvé » est rangé dans « Détails »
    await more(m);
    await card(m).getByText('Aucun mail trouvé').waitFor();
    await card(m).locator('[data-bk-find]').click();
    await card(m).getByText('Quel mail ?').waitFor();
    await fits(m, 'choisir un mail');
    await snap(m, '4-choisir-un-mail');
    await card(m).locator('[data-bk-back]').click();
    await card(m).locator('[data-bk-find]').click();
    await card(m).locator('.bk-one', { hasText: 'Velta' }).locator('[data-bk]').click();
    await card(m).getByText('Mail choisi par toi').waitFor();

    // un doute : demandé, jamais relié tout seul
    await go(m, 'dupin');
    assert.match(await text(m), /Peut-être ce mail \?/);
    await fits(m, 'mail demandé');
    await snap(m, '5-peut-etre-ce-mail');
    await card(m).locator('[data-bk]').first().click();
    await card(m).getByText('Mail choisi par toi').waitFor();

    // déjà dans Mes Dépenses ? côte à côte
    await go(m, 'zephyr');
    t = await text(m);
    assert.match(t, /^C'est la même dépense \?[\s\S]*Sur ton compte[\s\S]*Zephyr[\s\S]*Déjà dans Mes Dépenses[\s\S]*Pizza avec Zoé/);
    assert.match(t, /Non, l'ajouter\s+Oui, la même$/);
    await fits(m, 'peut-être la même');
    await snap(m, '6-a-comparer');
    const before = app.db.expenses.length;
    await card(m).locator('[data-sp-same]').click();
    await m.waitForFunction(() => /déjà dans Mes Dépenses/.test(document.querySelector('#spPile [data-said]').textContent));
    assert.deepStrictEqual([app.db.expenses.length, app.db.refs.zephyr], [before, 'E9']);

    // une rentrée d'argent
    await go(m, 'pay');
    t = await text(m);
    assert.match(t, /^Tu notes cette rentrée \?[\s\S]*Ignorer\s+Noter$/);
    assert.match(t, /\+40,00 €/);
    assert.ok(t.includes('Reçu le ' + long(ymd(6))));
    assert.ok(!/Partagée/.test(t));
    await fits(m, 'rentrée');
    await snap(m, '7-rentree');
    await card(m).locator('[data-skip]').click();
    await m.locator('#spPile [data-undo]:visible, .added-undo:visible').click(); // au-dessus de la pile, ou sur le bandeau d'une carte choisie sur sa ligne
    await m.waitForSelector('.sp-card[data-sp=pay]');
    await m.waitForTimeout(700); // les listes relues : elle reste à l'écran
    assert.strictEqual(await card(m).getAttribute('data-sp'), 'pay');

    // sans vraie date : dit, pas inventé ; un libellé piégé : du texte
    await go(m, 'sub');
    assert.ok((await text(m)).includes('Sur ton compte le ' + long(ymd(7))));
    await more(m);
    assert.ok((await text(m)).includes('Date de la banque : ' + long(ymd(7))));
    await go(m, 'evil');
    await more(m);
    assert.ok((await text(m)).includes('<img src=x'));
    assert.strictEqual(await m.evaluate(() => window.piege), undefined);
    await fits(m, 'libellé piégé');

    if (!phone) await m.click('#spTab-else'); // « Tricount et mails »
    // vu seulement dans un mail, sur une période que la banque a lue : replié, consultable, ajoutable
    await m.click(`${low} .bk-off summary`);
    assert.match((await m.innerText(low)).replace(/[\u00a0\u202f]/g, ' '), /Vus dans tes mails, pas sur ton compte \(1\)[\s\S]*Pravo, 44,00 €/);
    await m.locator(`${low} .bk-off`).scrollIntoViewIfNeeded();
    await fits(m, 'pas sur ton compte');
    await snap(m, '8-pas-sur-ton-compte');
    await m.click(`${low} .bk-off [data-bk-now]`);
    await m.waitForFunction(() => document.querySelector('#spPile .sp-name')?.textContent === 'Pravo');
    await card(m).locator('[data-skip]').click();
    await m.waitForFunction(() => /Pravo : ignorée/.test(document.querySelector('#spPile [data-said]').textContent));

    // les achats qui attendent leur débit
    await m.click(`${low} .bk-wait summary`);
    assert.match(await m.innerText(low), /2 achats attendent leur débit[\s\S]*Mirvo[\s\S]*Orban/);
    await m.evaluate((s) => document.querySelector(s + ' .bk-wait').scrollIntoView({ block: 'nearest' }), low);
    await snap(m, '9-en-attente');
    await m.locator(`${low} [data-bk-now]`).first().click();
    await m.waitForFunction((s) => /1 achat attend son débit/.test(document.querySelector(s).innerText), low);

    // « Envoyer plusieurs » : les opérations sûres sont cochées, le bouton dit le total
    await m.locator(phone ? '#pendMany:visible, #pendLots [data-sl="add"]' : '#spMany:visible, #spLots [data-sl="add"]').first().click();
    await m.waitForSelector('.sb-row');
    await snap(m, '10-plusieurs');
    const row = (k) => m.locator(`.sb-row[data-r="b:${k}"]`);
    await row('sub').waitFor();
    if (!await row('sub').locator('.c-ck').isChecked()) await row('sub').locator('.c-ck').check();
    assert.strictEqual(await m.locator('.sb-row[data-r="b:pay"]').count(), 0, 'une rentrée garde sa carte');
    await row('evil').locator('.sb-line').click();
    assert.strictEqual(await row('evil').locator('[name=amount], [name=date]').count(), 0);
    await row('evil').locator('[name=desc]').fill('Boulangerie');
    await row('evil').locator('[name=category]').selectOption('Alimentation');
    await row('evil').locator('[data-sb-ok]').click();
    for (const k of await m.locator('.sb-row .c-ck:checked').evaluateAll((l) => l.map((x) => x.closest('.sb-row').dataset.r))) if (!['b:sub', 'b:evil'].includes(k)) await m.locator(`.sb-row[data-r="${k}"] .c-ck`).uncheck();
    assert.strictEqual((await m.innerText('[data-sb-send]')).replace(/\s/g, ' '), 'Envoyer 2 dépenses, 18,83 €');
    await m.click('[data-sb-send]');
    await m.waitForSelector('.sb-report');
    assert.match(await m.innerText('.sb-report'), /2 envoyées/);
    assert.deepStrictEqual(app.db.expenses.slice(-2).map((x) => [x.desc, x.amount, x.date]).sort(), [['Boulangerie', 3.33, ymd(9)], ['Telefib', 15.5, ymd(7)]]);
    await m.context().close();
  }

  try {
    await tour(false, 'light');
    await tour(true, 'light');
    await tour(false, 'dark');
    await tour(true, 'dark');

    // « La proposer de nouveau » pendant qu'un événement du serveur relit aussi la liste : la carte vient quand même
    for (const phone of [false, true]) {
      await reset();
      srv.bankBox.state.marks.sub = { status: 'sent', at: 1, id: 'supprimee' };
      const p = await open(phone, 'light');
      if (phone) { await p.click('#pendBack'); await p.click('#moneyTab'); }
      const box = phone ? '#acSheetIn' : '#spSeen';
      await p.click(`${phone ? '#acList' : '#spList'} [data-k="b:sub"]`);
      let reads = 0;
      await p.route((u) => u.pathname === '/api/bank-cards', async (r) => {
        const first = ++reads === 1;
        if (first) await p.evaluate((x) => { if (x) window.pendLoad(); else window.bankBlock(); }, phone);
        await new Promise((ok) => setTimeout(ok, first ? 300 : 900));
        await r.continue().catch(() => {}); // page fermée
      });
      await p.click(`${box} [data-ac-do=again]`);
      await p.waitForSelector('#spPile .sp-card[data-sp=sub]').catch(() => assert.fail(`${p.who} : la carte de l'opération proposée de nouveau n'est pas venue`));
      assert.ok(reads > 1, 'deux lectures à la fois');
      assert.strictEqual(await p.isVisible(box), false);
      await p.unrouteAll({ behavior: 'ignoreErrors' });
      await p.context().close();
    }

    // une appli trop ancienne : dit, et les mails gardent leur carte
    await reset();
    app.db.bank = false;
    srv.bankBox.state.ready = false;
    srv.bankBox._forget();
    let m = await open(false, 'light');
    await m.waitForFunction(() => /trop ancienne/.test(document.querySelector('#spSay').innerText));
    assert.match(await m.innerText('#spPile [data-n]'), / sur 5$/);
    await m.context().close();
    // sans banque : comme avant, pas un mot d'elle
    app.db.bank = true;
    bank.state = 'absent';
    for (const phone of [false, true]) {
      m = await open(phone, 'light');
      assert.match(await m.innerText('#spPile [data-n]'), / sur 5$/);
      assert.strictEqual(await m.locator('.bk, .bk-there, .bk-wait').count(), 0);
      assert.ok(!/banque/i.test(await m.innerText(phone ? '#pendBox' : '#spendView')));
      await m.context().close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('banque, écrans : OK');
  } finally { await browser.close(); srv.close(); srv.server.closeAllConnections?.(); app.server.close(); app.server.closeAllConnections(); }
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
