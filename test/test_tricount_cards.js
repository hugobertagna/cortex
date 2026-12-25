// Les dépenses de Tricount en cartes pour Mes Dépenses (lib/tricount-cards.js, lib/routes/tricount.js,
// public/app/tricount.js, public/m/spend.js) : part et total, doublons, remboursement et devise jamais prêts, dépense payée
// par un ami (sa part, « sans débit bancaire »), modifiée ou supprimée après l'envoi, deux Cortex. Sur un faux Tricount et un faux Mes
// Dépenses, jamais les vrais.
process.env.TZ = 'Europe/Paris';
/* global document, pend, pendItems, spendState */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { URL_OK, eur, sample, fake } = require('./fakes/tricount');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountCards, idOf } = require(repo + '/lib/tricount-cards');
const { Spending, HOLD_MS, noteWithRef } = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const View = require(repo + '/public/spending-view.js');

const names = (list) => list.map((c) => c.desc).sort();
const ENTRY = (st, uuid) => st.registry.all_registry_entry.find((e) => e.RegistryEntry.uuid === uuid).RegistryEntry;

async function cards() {
  const [tri, app] = [await fake(), await fakeApp()];
  let clock = Date.parse('2026-12-23T10:00:00Z');
  const now = () => clock;
  const open = async (name) => {
    const dir = path.join(scratch, name);
    const client = new MesDepenses({ dir });
    if (!client.status().connected) await client.connect({ url: app.url, key: WRITE });
    const tricount = new Tricount({ dir, base: tri.base, now });
    const spending = new Spending({ items: new Map() }, { dir, client, now });
    return { dir, tricount, spending, cards: new TricountCards({ dir, settings: () => ({ tricountPart: { when: 'now' } }), /* sa part tout de suite ; d'office : test_part_tricount */ tricount, spending, client, now }) };
  };
  let a = await open('cartes-a');
  const { id } = await a.tricount.add(URL_OK, { click: true });
  let l = await a.cards.list();
  assert.deepStrictEqual([l.cards, l.likely, l.apart], [[], [], []], 'sans « Qui es-tu ? », aucune carte');
  a.tricount.choose(id, 'm-moi');
  l = await a.cards.list();
  assert.deepStrictEqual(names(l.cards), ['Bar', 'Courses', 'Pizza']);
  // payée par Bob : ma part seule, sans partage
  const courses = l.cards.find((c) => c.desc === 'Courses');
  assert.deepStrictEqual([courses.amount, courses.shared, courses.myShare, courses.owed, courses.date], [10, false, null, true, '2026-12-22']);
  assert.match(courses.alert, /^Ta part est comptée maintenant.*« Ignorer » sur la carte de ce virement.*deux fois\.$/);
  assert.deepStrictEqual(names(l.apart), ['Remboursement', 'Taxi']);
  const pizza = l.cards.find((c) => c.desc === 'Pizza');
  assert.deepStrictEqual([pizza.amount, pizza.shared, pizza.myShare, pizza.sharedWith, pizza.date], [20, true, 10, 'Week-end', '2026-12-22']);
  assert.strictEqual(l.cards.find((c) => c.desc === 'Bar').shared, false, 'tout pour moi : pas de partage');
  const taxi = l.apart.find((c) => c.desc === 'Taxi');
  assert.deepStrictEqual([taxi.amount, taxi.myShare, taxi.apart], [null, null, 'currency']);
  assert.match(taxi.alert, /12,00\s\$US, soit 10,20\s€/);
  const back = l.apart.find((c) => c.desc === 'Remboursement');
  assert.strictEqual(back.noForm, true, 'Bob me rembourse : rien à ajouter');
  await assert.rejects(a.cards.send(back.key, { ...back, amount: '5' }), (e) => e.status === 400);
  await assert.rejects(a.cards.send(courses.key, pizza), (e) => e.status === 409, 'carte d\'avant un changement de payeur');
  await assert.rejects(a.cards.send(pizza.key, courses), (e) => e.status === 409);
  await assert.rejects(a.cards.send('reg-1:e-bob', pizza), (e) => e.status === 404, 'pas pour moi');
  assert.strictEqual(app.db.expenses.length, 0);

  // les cartes à l'écran : tout échappé, « Ignorer » d'abord pour un remboursement
  const mine = { ...taxi, apart: 'refund', alert: 'Remboursement : tu as rendu 5 € à <img src=x>.' };
  const html = View.cardHtml(mine, l);
  assert(!/<img/.test(html) && /class="c-b main" data-skip/.test(html) && /name="amount"[^>]*value=""/.test(html));
  assert(!/name="amount"/.test(View.cardHtml(back, l)) && !/data-main/.test(View.cardHtml(back, l)));
  assert(/data-sp-from="tricount"/.test(View.cardHtml(pizza, l)) && !/data-note=/.test(View.cardHtml(pizza, l)));

  const owedHtml = View.cardHtml(courses, l);
  assert(!/name="(shared|myShare)"/.test(owedHtml) && /data-sp-owed="1"/.test(owedHtml) && /Ta part \(€\)/.test(owedHtml) && !/<img/.test(owedHtml));
  assert(!/sp-owed/.test(View.cardHtml(pizza, l)));

  // ---- payée par un ami : la mention reste, note réécrite et trop longue comprises ----
  const o = { desc: 'Courses', amount: '10', date: courses.date, category: 'Alimentation', owed: true, note: 'x'.repeat(400), shared: true, myShare: '3', sharedWith: 'Bob', anyway: [] };
  await a.cards.send(courses.key, o);
  const owed = app.db.expenses.pop();
  assert.deepStrictEqual([owed.amount, owed.myShare ?? null, owed.date, owed.category], [10, null, '2026-12-22', 'Alimentation']);
  assert(owed.note.length <= 280 && /^x+… · sans débit bancaire · réf\. cortex m[0-9a-f]{8}$/.test(owed.note), owed.note);
  assert.strictEqual(noteWithRef('Sans débit bancaire · midi', 'm12345678', { noDebit: true }), 'midi · sans débit bancaire · réf. cortex m12345678');
  assert.strictEqual(noteWithRef('', 'm12345678', { noDebit: true }), 'sans débit bancaire · réf. cortex m12345678');
  // en devise étrangère, payée par un ami : à part, ma part à taper, la même mention
  const dollar = JSON.parse(JSON.stringify(sample().all_registry_entry[3]));
  Object.assign(dollar.RegistryEntry, { uuid: 'e-hotel', description: 'Hôtel', membership_owned: sample().memberships[1] });
  tri.st.registry.all_registry_entry.push(dollar);
  await a.tricount.refresh(id);
  const hotel = (await a.cards.list()).apart.find((c) => c.desc === 'Hôtel');
  assert.deepStrictEqual([hotel.amount, hotel.owed, hotel.apart], [null, true, 'currency']);
  assert.match(hotel.alert, /tape ta part en euros\. Ta part est comptée/);
  a.cards.ignore(hotel.key);

  // je rembourse Bob : à part, montant vide
  tri.st.registry.all_registry_entry.push(JSON.parse(JSON.stringify(tri.st.registry.all_registry_entry[2])));
  Object.assign(tri.st.registry.all_registry_entry.at(-1).RegistryEntry, { uuid: 'e-moi-rendu', description: 'Rendu', membership_owned: sample().memberships[0], allocations: [{ membership: sample().memberships[1], amount: eur('5.00') }] });
  await a.tricount.refresh(id);
  const mineBack = (await a.cards.list()).apart.find((c) => c.desc === 'Rendu');
  assert.deepStrictEqual([mineBack.apart, mineBack.amount, mineBack.noForm], ['refund', null, undefined]);
  assert.match(mineBack.alert, /tu as rendu 5,00\s€ à Bob/);
  await assert.rejects(a.cards.send(mineBack.key, { ...mineBack, amount: '' }), /Montant/);

  // ---- l'envoi : le double clic, puis plus de carte ----
  const f = { desc: 'Pizza', amount: '20', date: pizza.date, category: 'Alimentation', note: pizza.note + ' · sans débit bancaire', shared: true, myShare: '10', sharedWith: pizza.sharedWith, anyway: [] };
  const twice = await Promise.allSettled([a.cards.send(pizza.key, f), a.cards.send(pizza.key, f)]);
  assert.deepStrictEqual(twice.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.strictEqual(app.db.expenses.length, 1);
  const sent = app.db.expenses[0];
  assert.deepStrictEqual([sent.amount, sent.myShare, sent.sharedWith], [20, 10, 'Week-end']);
  assert.match(sent.note, /^Tricount « Week-end » · réf\. cortex m[0-9a-f]{8}$/);
  await assert.rejects(a.cards.send(pizza.key, f), (e) => e.status === 409);
  assert.deepStrictEqual(names((await a.cards.list()).cards), ['Bar']);

  // ---- un autre Cortex (le serveur) : la même référence, retrouvée ; l'ignorée reste à lui ----
  const b = await open('cartes-b');
  b.tricount.choose((await b.tricount.add(URL_OK, { click: true })).id, 'm-moi');
  l = await b.cards.list();
  // Courses, retirée du faux Mes Dépenses plus haut : sa part égale celle de Pizza le même jour, et c'est une autre dépense
  assert.deepStrictEqual([names(l.cards), l.likely], [['Bar', 'Courses'], []]);
  await b.cards.send(courses.key, { ...o, note: '' });
  app.db.expenses.pop();
  assert.strictEqual(b.cards.marks[pizza.key].status, 'sent');

  // ---- une réponse perdue : la carte reste, le nouvel essai la retrouve, une seule dépense ----
  const bar = (await a.cards.list()).cards[0];
  const g = { desc: 'Bar', amount: '8', date: bar.date, category: 'Loisirs', note: '', shared: false, anyway: [] };
  app.db.fail = 'late';
  await assert.rejects(a.cards.send(bar.key, g), (e) => e.unsure === true);
  assert.deepStrictEqual(names((await a.cards.list()).cards), ['Bar']);
  app.db.arrive();
  clock += HOLD_MS + 1;
  assert.strictEqual((await a.cards.send(bar.key, g)).already, true);
  assert.strictEqual(app.db.expenses.filter((e) => e.desc === 'Bar').length, 1);

  // ---- déjà dans Mes Dépenses : demandé, à l'affichage et à l'envoi ----
  const add = (uuid, desc, value) => { const e = sample().all_registry_entry[4]; Object.assign(e.RegistryEntry, { uuid, description: desc, amount: eur(value), amount_local: eur(value) }); e.RegistryEntry.allocations[0].amount = eur(value); tri.st.registry.all_registry_entry.push(e); };
  add('e-cine', 'Cinéma', '-13.50');
  add('e-parc', 'Parking', '-4.40');
  app.db.expenses.push({ id: 'banque', desc: 'CB PATHE', note: '', amount: 13.5, category: 'Loisirs', date: '2026-12-20', myShare: null, sharedWith: '', eventId: null });
  await a.tricount.refresh(id);
  l = await a.cards.list({ fresh: true });
  assert.deepStrictEqual([names(l.cards), names(l.likely)], [['Parking'], ['Cinéma']]);
  const cine = l.likely[0];
  assert.deepStrictEqual(cine.maybe.map((m) => m.id), ['banque']);
  const h = { desc: 'Cinéma', amount: '13.50', date: cine.date, category: 'Loisirs', shared: false, anyway: [] };
  await assert.rejects(a.cards.send(cine.key, h), (e) => e.status === 409 && e.maybe[0].id === 'banque');
  await assert.rejects(a.cards.same(cine.key, 'inconnue'), (e) => e.status === 409);
  await a.cards.same(cine.key, 'banque');
  a.cards.ignore('reg-1:e-parc');
  const count = app.db.expenses.length;
  // une devise étrangère : le montant tapé est comparé à l'envoi, puis part
  await a.cards.send(taxi.key, { desc: 'Taxi', amount: '10,43', date: taxi.date, category: 'Transport', shared: false, anyway: [] });
  assert.strictEqual(app.db.expenses.length, count + 1);
  l = await a.cards.list();
  assert.deepStrictEqual([l.cards, l.likely, l.changes], [[], [], []]);

  // ---- modifiée ou supprimée dans Tricount après l'envoi : dit, rien ne part ----
  Object.assign(ENTRY(tri.st, 'e-pizza'), { amount: eur('-24.00'), amount_local: eur('-24.00') });
  ENTRY(tri.st, 'e-pizza').allocations.forEach((x) => { x.amount = eur('-12.00'); });
  Object.assign(ENTRY(tri.st, 'e-parc'), { amount: eur('-9.00') });
  tri.st.registry.all_registry_entry = tri.st.registry.all_registry_entry.filter((e) => e.RegistryEntry.uuid !== 'e-cine');
  await a.tricount.refresh(id);
  a = await open('cartes-a'); // relancé
  l = await a.cards.list({ fresh: true });
  assert.deepStrictEqual(l.changes.map((c) => [c.desc, c.was.amount, c.was.share, c.now?.amount ?? null, c.now?.share ?? null]).sort(), [['Cinéma', 13.5, 13.5, null, null], ['Pizza', 20, 10, 24, 12]]);
  assert.deepStrictEqual(names(l.cards), [], 'jamais une nouvelle carte');
  assert.match(View.changeHtml(l.changes.find((c) => c.desc === 'Pizza')), /20,00\s€ \(ta part 10,00\s€\).*24,00\s€ \(ta part 12,00\s€\)/);
  for (const c of l.changes) a.cards.seen(c.key);
  assert.deepStrictEqual((await a.cards.list()).changes, []);
  assert.strictEqual(app.db.expenses.length, count + 1);
  assert(app.db.seen.every((s) => s.method === 'GET' || s.method === 'POST' || (s.method === 'PUT' && s.url === '/api/expenses')), 'jamais modifiée ni supprimée');

  // tricount retiré puis remis : ce qui a été ignoré ou envoyé ne revient pas
  a.tricount.remove(id);
  a.tricount.choose((await a.tricount.add(URL_OK, { click: true })).id, 'm-moi');
  assert.deepStrictEqual(names((await a.cards.list()).cards), []);
  // plus de deux mois : au clic
  clock += 70 * 86400e3;
  add('e-soir', 'Soirée', '-3.30');
  await a.tricount.refresh(id);
  l = await a.cards.list();
  assert.deepStrictEqual([names(l.cards), l.older > 0], [[], true]);
  assert(names((await a.cards.list({ all: true })).cards).includes('Soirée'));
  assert.match(idOf('x'), /^[A-Za-z0-9_-]{16,64}$/);
  // Mes Dépenses illisible : dit, aucune carte prête
  app.db.list = { autre: true };
  l = await a.cards.list({ fresh: true, all: true });
  assert(l.error && !l.cards.length);
  tri.server.close();
  app.server.close();
}

async function onScreen() {
  let pw;
  let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('Chromium absent : Tricount non vérifié à l\'écran');
    return;
  }
  const [tri, app] = [await fake(), await fakeApp()];
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ') + '.000000'; // des dépenses d'aujourd'hui
  for (const e of tri.st.registry.all_registry_entry) e.RegistryEntry.date = stamp;
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'tricount-ecran-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  srv.accounts._setSetting('tricountPart', { when: 'now' }); // sa part tout de suite ; d'office : test_tricount_part_page
  const errors = [];
  try {
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 900 } });
    await browserTrust(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(srv.url, { waitUntil: 'load' });
    assert.strictEqual((await fetch(srv.url + '/api/spending/account', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ url: app.url, key: WRITE }) })).status, 200);
    assert.strictEqual(tri.st.seen.length, 0, 'rien n\'est demandé à Tricount avant un lien collé');
    await page.click('#actPrefs');
    await page.click('#prefsNav button:has-text("Tricount")');
    await page.click('#accTricount summary');
    await page.fill('#accTriForm [name=link]', 'https://exemple.fr/x');
    await page.click('#accTriForm [type=submit]');
    await page.waitForFunction(() => /lien de partage/.test(document.querySelector('#accTriMsg')?.textContent));
    await page.fill('#accTriForm [name=link]', URL_OK);
    await page.click('#accTriForm [type=submit]');
    // the link is encrypted before the answer (DPAPI: a PowerShell, long on a loaded PC); a failure says what the page says
    await page.waitForSelector('[data-tri-me], #accTriMsg.err', { timeout: 90000 });
    assert.ok(await page.locator('[data-tri-me]').count(), 'le tricount n\'est pas lu : ' + await page.textContent('#accTriMsg'));
    assert.strictEqual(await page.locator('#accTricount img').count(), 0, 'un nom piégé est échappé');
    await page.selectOption('[data-tri-me]', 'm-moi');
    await page.waitForFunction(() => document.querySelector('[data-tri-me]')?.options.length === 2);
    await page.locator('#accTricount').screenshot({ path: path.join(scratch, 'tricount-comptes.png') });
    // connexion lente : la ligne est touchée avant que la pile sache quoi montrer. C'est sa carte qui vient, pas la première
    let free; const go = new Promise((r) => { free = r; });
    await page.route('**/api/spending/lots', async (r) => { await go; await r.continue(); });
    await page.click('#actSpend');
    const show = async (name) => { await page.locator('#spList [data-k]:not([aria-disabled])', { hasText: name }).click(); const c = page.locator('#spPile .sp-card', { hasText: name }); await c.waitFor(); return c; };
    await page.locator('#spList [data-k]', { hasText: 'Pizza' }).waitFor();
    await page.locator('#spList [data-k]', { hasText: 'Pizza' }).click();
    free();
    await page.locator('#spPile .sp-card').waitFor();
    assert.match(await page.locator('#spPile .sp-card').innerText(), /Pizza/, 'la carte de la ligne touchée');
    await page.unroute('**/api/spending/lots');
    await show('Pizza');
    const pizza = page.locator('#spPile .sp-card', { hasText: 'Pizza' });
    await pizza.locator('.sp-more summary').click();
    await pizza.locator('[data-sp-open=shared]').click();
    assert.deepStrictEqual([await pizza.locator('[name=amount]').inputValue(), await pizza.locator('[name=myShare]').inputValue(), await pizza.locator('[name=myShare]').isVisible()], ['20', '10', true]);
    const courses = await show('Courses');
    assert.strictEqual(await courses.locator('[name=amount]').inputValue(), '10');
    assert.match(await courses.textContent(), /« Ignorer » sur la carte de ce virement/);
    assert.strictEqual(await courses.locator('[name=shared]').count(), 0);
    await courses.screenshot({ path: path.join(scratch, 'tricount-ami.png') });
    await courses.locator('.sp-more summary').click();
    await courses.locator('[data-sp-all]').click();
    await courses.locator('[name=note]').fill('Marché');
    await courses.locator('[data-main]').click();
    await courses.waitFor({ state: 'detached' });
    const sent = app.db.expenses.pop();
    assert.deepStrictEqual([sent.amount, sent.myShare ?? null], [10, null]);
    assert.match(sent.note, /^Marché · sans débit bancaire · réf\. cortex m/);
    const taxi = await show('Taxi');
    assert.strictEqual(await taxi.locator('[name=amount]').inputValue(), '');
    assert.strictEqual(await taxi.locator('[data-main]').isDisabled(), true, 'sans montant, rien ne part');
    await page.locator('#spendView').screenshot({ path: path.join(scratch, 'tricount-pc.png') });
    await show('Pizza');
    await pizza.locator('[data-main]').click();
    await pizza.waitFor({ state: 'detached' });
    assert.deepStrictEqual(app.db.expenses.map((e) => [e.desc, e.amount, e.myShare]), [['Pizza', 20, 10]]);
    await (await show('Remboursement')).locator('[data-skip]').click();
    await page.waitForFunction(() => /Remboursement.*ignorée/.test(document.querySelector('#spPile [data-said]').textContent));
    // « Annuler » la remet, puis elle est ignorée pour de bon
    await page.click('#spPile [data-undo]');
    await page.locator('#spPile .sp-card', { hasText: 'Remboursement' }).locator('[data-skip]').click();
    await page.waitForFunction(() => /Remboursement/.test(document.querySelector('.sorts-ign')?.textContent));
    // modifiée dans Tricount : dit après « Relire »
    for (const e of tri.st.registry.all_registry_entry) if (e.RegistryEntry.uuid === 'e-pizza') { e.RegistryEntry.amount = eur('-22.00'); e.RegistryEntry.allocations.forEach((x) => { x.amount = eur('-11.00'); }); }
    await page.click('#acPlus');
    await page.locator('#frameMenu [role=menuitem]').filter({ hasText: 'Relire mes mails' }).click();
    await page.waitForSelector('#spList [data-k^="c:"]');
    await page.waitForFunction(() => !spendState.scanning);
    await page.click('#spList [data-k^="c:"]');
    assert.strictEqual(app.db.expenses.length, 1);
    await page.click('#spPile [data-sp-seen]');
    await page.waitForSelector('#spPile [data-sp-seen]', { state: 'detached' });

    // ---- le téléphone : les mêmes cartes, sur les routes de Tricount ----
    const pctx = await chrome.newContext({ ...pw.devices['iPhone 13'] });
    await browserTrust(pctx, srv);
    const phone = await pctx.newPage();
    phone.on('pageerror', (e) => errors.push(e.message));
    await phone.goto(srv.url + '/m.html', { waitUntil: 'load' });
    await phone.click('[data-pend]');
    await phone.locator('#spPile .sp-card').waitFor();
    await phone.waitForFunction(() => pendItems().spend.some((x) => x.name === 'Bar')); // the first card may come before the list is whole
    await phone.evaluate(() => { const it = pendItems().spend.find((x) => x.name === 'Bar'); pend.piles.spend.go(it.key); });
    const bar = phone.locator('.sp-card', { hasText: 'Bar' });
    await bar.waitFor();
    await phone.screenshot({ path: path.join(scratch, 'tricount-telephone.png') });
    await bar.locator('[data-main]').click();
    await bar.waitFor({ state: 'detached' });
    assert.deepStrictEqual(app.db.expenses.map((e) => e.desc), ['Pizza', 'Bar']);

    // ---- Tricount refuse : dit dans l'accueil et dans Comptes, une seule demande ----
    tri.st.override = () => [422, '{}'];
    const n = tri.st.seen.length;
    await page.click('#acPlus');
    await page.locator('#frameMenu [role=menuitem]').filter({ hasText: 'Relire mes mails' }).click();
    await page.waitForFunction(() => /à la main/.test(document.querySelector('#spSay').textContent));
    assert.strictEqual(tri.st.seen.length, n + 1);
    const got = await (await fetch(srv.url + '/api/tricount')).text();
    assert(!/tFAUX|secret|dpapi|plain:/.test(got), 'ni lien ni jeton');
    assert.deepStrictEqual(errors, []);
  } finally {
    await chrome.close();
    srv.close();
    srv.server.closeAllConnections?.();
    tri.server.close();
    app.server.close();
    delete process.env.CORTEX_TRICOUNT_API;
  }
}

(async () => {
  await cards();
  await onScreen();
  console.log('CARTES TRICOUNT OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
