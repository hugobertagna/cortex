// L'onglet « Groupes » de l'écran Argent (public/groups-view.js, public/app/groups.js, public/m/groups.js) dans Chromium : un
// groupe tout prêt d'un clic, « Nouveau groupe » une question à la fois, acompte noté à la main, questions, ma part ajoutée
// une fois, doublon demandé, retirer et annuler, geste Retour du téléphone, rien de redessiné pendant une saisie, un nom
// piégé reste du texte ; PC et téléphone, clair et sombre. Fausse banque, faux Tricounts, faux Mes Dépenses, tout est inventé ;
// sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, window, getComputedStyle, openGroups, mGroups -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'groups-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank } = require('./fakes/bank');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const NAMES = ['Ana', 'Bilal', 'Chloé', 'Dov', 'Élise'];
const list = (id, title, entries, me = 'moi', names = NAMES) => ({ id, title, currency: 'EUR', me, members: [{ uuid: 'moi', name: 'Testeur' }, ...names.map((name, i) => ({ uuid: 'u' + i, name }))], error: null, readAt: Date.now(), entries: entries.map((e) => ({ key: `${id}:${e.uuid}`, kind: 'expense', active: true, foreign: false, coherent: true, currency: 'EUR', local: null, category: '', ...e })) });
const even = (amount, ids) => Object.fromEntries(ids.map((u) => [u, amount / ids.length]));
const back = (uuid, ago, amount, u, desc = 'Remboursement') => ({ uuid, date: ymd(ago), desc, kind: 'refund', amount, payer: u, shares: { moi: amount } });
const EVIL = 'Farah <img src=x onerror="window.piege=1">';
const world = () => [
  list('T1', 'Entre nous', [
    { uuid: 'pizza', date: ymd(300), desc: 'Pizzas', amount: 48, payer: 'moi', shares: even(48, ['moi', 'u0', 'u1']) },
    back('r1', 40, 250, 'u0'), back('r2', 38, 250, 'u1'),
    { uuid: 'cine', date: ymd(20), desc: 'Cinéma', amount: 24, payer: 'u0', shares: even(24, ['moi', 'u0']) },
  ]),
  list('T2', 'Anniversaire de Farah', [
    { uuid: 'gateau', date: ymd(12), desc: 'Gâteau', amount: 36, payer: 'moi', shares: even(36, ['moi', 'u0', 'u1']) },
    { uuid: 'cadeau', date: ymd(11), desc: 'Cadeau', amount: 90, payer: 'u1', shares: even(90, ['moi', 'u0', 'u1']) },
  ], 'moi', ['Ana', 'Bilal']),
  list('T3', EVIL, [{ uuid: 'x', date: ymd(5), desc: 'X', amount: 10, payer: 'moi', shares: { moi: 5, u0: 5 } }], null, [EVIL]),
];
const ops = () => [
  { ref: 'solde', label: 'VIREMENT VERS PORT DE BRETAGNE', amount: -900, bookedOn: ymd(6), paidOn: ymd(6) },
  { ref: 'chloe', label: 'VIREMENT DE CHLOE INVENTEE', amount: 250, bookedOn: ymd(30), paidOn: null },
  { ref: 'cafe', label: 'ACHAT CB CAFE', amount: -4, bookedOn: ymd(6), paidOn: ymd(6) },
];

(async () => {
  let browser = null;
  try { browser = await require('./browser').chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('groupes, écrans : sautés (pas de Chromium) OK');
    return;
  }
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank(ops());
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const at = `http://localhost:${srv.port}`;
  const G = srv.groups;
  G.tricountCards.setPart('now'); // sa part tout de suite ; « quand je rembourse », d'office, est vérifié plus bas
  let lists = [];
  const reread = [];
  Object.assign(G.tricount, { status: () => ({ lists: lists.map(({ entries, ...l }) => ({ ...l, count: entries.length })) }), entries: (id) => lists.find((l) => l.id === id).entries, refreshDue: async () => 0, refresh: async (id) => { reread.push(id); return {}; }, choose: (id, me) => { lists.find((l) => l.id === id).me = me; return {}; } });
  const reset = async () => {
    lists = world();
    Object.assign(bank, { state: 'ok', list: ops(), fail: null });
    Object.assign(app.db, { expenses: [], refs: {}, fail: null });
    srv.bankBox.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {} };
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {} });
    G.tricountCards.marks && Object.keys(G.tricountCards.marks).forEach((k) => delete G.tricountCards.marks[k]);
    Object.assign(G, { state: { v: 1, groups: [], dismissed: {}, ties: { yes: {}, no: {} } }, tieBefore: null, before: null, soon: null });
    await srv.spending._remote(true);
  };

  async function run({ phone, theme }) {
    await reset();
    const who = `${phone ? 'telephone' : 'pc'}-${theme}`;
    const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { localStorage.setItem('cortexTheme', t); localStorage.setItem('cortexView', 'day'); }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    // un worktree sans node_modules n'a ni marked ni le reste de /vendor/ : sans effet sur cet écran
    page.on('pageerror', (e) => { if (!/marked is not defined/.test(e.message)) errors.push(e.message); });
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|\/vendor\//.test(m.text())) errors.push(m.text()); });
    await page.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    await page.waitForFunction((p) => typeof (p ? window.mGroups : window.openGroups) === 'function', phone);
    await page.waitForTimeout(400);
    // le cadre de l'écran Argent est une autre branche : ici, une boîte nue par-dessus la page
    await page.evaluate(async (p) => {
      const box = document.createElement('div');
      box.id = 'gpBox';
      box.style.cssText = `position:fixed;inset:0;z-index:40;overflow:auto;background:var(--st-app);padding:${p ? '0' : '16px 24px'}`;
      box.innerHTML = '<div id="gpHost"></div>';
      document.body.append(box);
      await (p ? mGroups : openGroups)(document.getElementById('gpHost'));
    }, phone);
    const $ = (s) => page.locator('#gpHost ' + s);
    const text = async () => (await page.locator('#gpHost').innerText()).replace(/[\u00a0\u202f]/g, ' ');
    const press = async (name, s = 'button') => { await $(s).filter({ hasText: name }).first().click(); await page.waitForFunction(() => !document.querySelector('#gpHost.gp-busy')); };
    const shot = async (name) => { if (process.env.CORTEX_SHOTS) { await page.waitForTimeout(150); await page.evaluate(() => document.getElementById('gpBox').scrollTo(0, 0)); const h = await page.evaluate(() => document.getElementById('gpBox').scrollHeight); const v = page.viewportSize(); if (h > v.height) await page.setViewportSize({ width: v.width, height: Math.min(h, 2400) }); await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `${name}-${who}.png`) }); await page.setViewportSize(v); } };
    const fits = async (what) => {
      const wide = await page.evaluate(() => [...document.querySelectorAll('#gpHost *')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && r.right > document.documentElement.clientWidth + 1; }).map((x) => x.className || x.tagName).slice(0, 5));
      assert.deepStrictEqual(wide, [], `${who}, ${what} : rien ne déborde`);
      if (!phone) return;
      const small = await page.evaluate(() => [...document.querySelectorAll('#gpHost :is(button, summary, select, input:not([type="checkbox"]))')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && r.height < 43.5; }).map((x) => `${x.className} ${x.textContent.slice(0, 20)}`));
      assert.deepStrictEqual(small, [], `${who}, ${what} : assez grand pour le doigt`);
    };

    // ---- vide : un groupe tout prêt, et « tu es qui ? » ; le nom piégé reste du texte
    let t = await text();
    assert.match(t, /Anniversaire de Farah/);
    assert.match(t, /Tu? es qui|tu es qui/);
    assert(!/Entre nous/.test(t), 'un Tricount qui sert à tout n\'est pas un groupe');
    assert.strictEqual(await page.evaluate(() => window.piege), undefined);
    assert.strictEqual(await $('img').count(), 0);
    await fits('liste vide');
    await shot('1-tout-pret');
    await press('Créer ce groupe');
    t = await text();
    assert.match(t, /Anniversaire de Farah[\s\S]*126 € en tout[\s\S]*Tu as payé\s*36 €[\s\S]*Ta part\s*42 €[\s\S]*Tu dois\s*18 €/);
    assert.match(t, /Ce que tu as payé[\s\S]*Qui t'a remboursé[\s\S]*Ce que tu dois[\s\S]*Payé par les autres \(1\)/, 'dans cet ordre');
    // une dépense de Mes Dépenses qui ressemble : demandé avant tout envoi, puis « C'est la même »
    app.db.expenses.push({ id: 'patis', desc: 'Gâteau', note: '', amount: 36, category: 'Alimentation', date: ymd(30), myShare: 12, sharedWith: 'Ana' });
    await press('Ajouter ma part');
    await $('[name="category"]').selectOption('Alimentation');
    for (let i = 0; i < 2 && !(await $('.gp-like b').count()); i++) { await $('form[data-form="send"] [type="submit"]').click(); await page.waitForTimeout(300); }
    assert.match(await $('.gp-like').innerText(), /Gâteau, 36/);
    await fits('ressemble');
    await press('C\'est la même');
    // comptée tout de suite, et encore après une relecture : il ne reste que ma part de ce qu'un autre a payé
    for (let i = 0; i < 2; i++) {
      assert.match(await text(), /Dans ton budget : 12 €/);
      assert.match(await $('.gp-go').innerText(), /^Ajouter le reste de ma part, 30\s€$/);
      await press('Relire');
      await page.waitForTimeout(300);
    }
    // d'office, elle attend son virement : dite, sans rien à ajouter
    G.tricountCards.setPart('back');
    await press('Relire');
    await page.waitForFunction(() => !document.querySelector('#gpHost .gp-go'));
    assert.match(await text(), /30(?:,00)?\s€, comptera quand tu les rembourseras/);
    G.tricountCards.setPart('now');
    reread.length = 0;
    app.db.expenses = [];
    await press('Groupes');
    await $('.gp-list').waitFor(); // la liste n'est pas encore dessinée juste après le clic
    assert.match(await text(), /1 groupe/);

    // ---- nouveau groupe : une question à la fois
    await press('Nouveau groupe');
    await page.keyboard.press('Enter');
    assert.match(await text(), /Donne un nom/);
    await shot('2-nouveau');
    await page.keyboard.type('Voilier en Bretagne');
    await page.keyboard.press('Enter');
    assert.match(await text(), /C'est dans un Tricount/);
    await fits('nouveau');
    await press('Suivant');
    await page.keyboard.type('Ana, Bilal et Chloé');
    await page.keyboard.press('Enter');
    await page.keyboard.type('ana');
    await page.keyboard.press('Enter');
    assert.match(await text(), /y est déjà/);
    await $('[name="person"]').fill('');
    for (const n of ['Dov', 'Élise']) await press(n);
    await shot('3-avec-qui');
    await fits('personnes');
    await press('Suivant');
    await page.keyboard.type('1500');
    await $('[name="label"]').fill('');
    await $('[name="total"]').fill('1500');
    await page.keyboard.press('Enter');
    assert.match(await text(), /Dis ce que c'est/, 'un achat a son nom, pas celui du groupe');
    await $('[name="label"]').fill('Le voilier');
    // l'achat peut n'être dans aucun Tricount : son paiement se choisit sur le compte, et se retire
    assert.match(await text(), /PORT DE BRETAGNE|Port de Bretagne/i);
    assert(!/Cafe/i.test(await text()), 'pas les petits achats');
    await press(/Port de Bretagne/i);
    assert.strictEqual(await $('.gp-debit[aria-pressed="true"]').count(), 1);
    await fits('gros achat');
    await shot('3b-gros-achat');
    await press(/Port de Bretagne/i);
    await press('Créer le groupe');
    t = await text();
    assert.match(t, /Voilier en Bretagne\s*à 6[\s\S]*1 500 € en tout[\s\S]*Ta part\s*250 €[\s\S]*On te doit\s*1 250 €/);

    // ---- les remboursements trouvés dans l'autre Tricount et à la banque : une question pour tous
    assert.match(t, /Ces 3 remboursements ont le bon nom et le bon montant/);
    await fits('groupe');
    await shot('4-question');
    await press('Oui, tous');
    t = await text();
    assert.match(t, /On te doit\s*500 €[\s\S]*3 sur 5/);
    assert.match(t, /Chloé\s*Virement reçu/);
    assert.match(t, /Dov\s*Te doit sa part/);
    assert(!/trouvé/.test(t), 'jamais « pas trouvé » : une preuve n\'est pas demandée');

    // ---- l'acompte, plus vieux que la banque : noté à la main, avec le mois seulement
    await press('Noter un paiement', 'summary');
    const pay = $('form[data-form="pay"]');
    // une relecture déjà partie quand il commence à taper : sa réponse n'efface rien non plus
    let free; const go = new Promise((r) => { free = r; });
    let asked = 0;
    await page.route('**/api/groups/one?*', async (r) => { asked++; const out = await r.fetch(); await go; await r.fulfill({ response: out }); });
    await page.evaluate(() => window.groupsChanged({ type: 'groups' }));
    for (let i = 0; i < 100 && !asked; i++) await page.waitForTimeout(30);
    assert.strictEqual(asked, 1, 'la relecture est partie');
    await pay.locator('[name="amount"]').fill('600');
    const answered = page.waitForResponse((r) => r.url().includes('/api/groups/one'));
    free();
    await answered;
    await page.unroute('**/api/groups/one?*');
    // un changement venu d'ailleurs n'efface pas ce qui est tapé
    await page.evaluate(() => window.groupsChanged({ type: 'groups' }));
    await page.waitForTimeout(500);
    assert.strictEqual(await pay.locator('[name="amount"]').inputValue(), '600', 'la saisie reste');
    await pay.locator('[name="month"]').check();
    const m = ymd(150).slice(0, 7);
    await pay.locator('[name="date"]').fill(m);
    await fits('saisie');
    await pay.locator('[type="submit"]').click();
    await page.waitForFunction(() => /Acompte, /.test(document.getElementById('gpHost').innerText));
    t = await text();
    assert.match(t, /900 € payés[\s\S]*C'est pour « Le voilier »/);
    assert.match(t, /exactement ce qu'il restait à payer/);
    assert(await $('.gp-go').isDisabled(), 'pas d\'envoi avant la réponse');
    await $('.gp-ask .gp-yes').click();
    await $('.gp-ask').waitFor({ state: 'detached' });
    t = await text();
    assert.match(t, /Acompte, Le voilier\s*Noté par toi[\s\S]*Solde, Le voilier\s*Sur ton compte/);
    assert.strictEqual(await page.evaluate(() => Math.max(...[...document.querySelectorAll('#gpHost .gp-tile')].map((x) => getComputedStyle(x).gridTemplateColumns.split(' ').length))), 1, 'une colonne par tuile');
    await shot('5-groupe');
    await fits('groupe réglé');

    // ---- ma part, une fois ; une dépense qui ressemble est demandée
    app.db.expenses.push({ id: 'deja', desc: 'Port de Bretagne', note: '', amount: 900, category: 'Loisirs', date: ymd(16), myShare: null, sharedWith: '' });
    await press('Ajouter ma part');
    await $('[name="category"]').selectOption('Loisirs');
    await shot('6-ajouter');
    await fits('ajouter');
    await $('form[data-form="send"] [type="submit"]').click();
    await $('.gp-ask').waitFor();
    assert.match(await text(), /Dans Mes Dépenses, il y a « Port de Bretagne », 900 €/);
    assert.strictEqual(app.db.expenses.length, 1, 'rien d\'envoyé avant la réponse');
    await press('Non', '.gp-ask button');
    await press('Ajouter ma part');
    await $('[name="category"]').selectOption('Loisirs');
    await $('form[data-form="send"] [type="submit"]').click();
    await page.waitForFunction(() => /Ta part y est/.test(document.getElementById('gpHost').innerText));
    assert.deepStrictEqual(app.db.expenses.slice(1).map((e) => [e.amount, e.myShare, e.sharedWith]), [[900, 250, 'Voilier en Bretagne']]);
    assert.match(await text(), /Dans ton budget : 250 €/);

    // ---- un double compte est dit
    app.db.expenses.push({ id: 'rentree', desc: 'Virement Chloé', note: '', amount: 250, category: 'Revenus', date: ymd(30), myShare: null, sharedWith: '' });
    await srv.spending._remote(true);
    await page.evaluate(() => window.groupsChanged({ type: 'spending' }));
    await $('.c-say.bad').waitFor();
    assert.match(await text(), /Compté deux fois : 250 €/);
    await shot('7-double-compte');

    // ---- noter un remboursement, le retirer (deux clics), annuler
    await $('.gp-p summary').filter({ hasText: 'Dov' }).click();
    const dov = $('.gp-p').filter({ hasText: 'Dov' });
    await dov.locator('[name="amount"]').fill('100,50');
    await shot('8-noter');
    await fits('noter un remboursement');
    await dov.locator('[type="submit"]').click();
    await page.waitForFunction(() => /100,50\s€ rendus/.test(document.getElementById('gpHost').innerText));
    // relu entre les deux clics : le bouton attend toujours sa confirmation, et la relecture se fait juste après
    let reads = 0;
    const count = (r) => { if (/\/api\/groups\/one\?/.test(r.url())) reads++; };
    const x = dov.locator('.gp-x');
    const armed = async () => {
      await page.waitForTimeout(700); // la relecture qui suit l'ajout, ou le geste d'avant
      await x.click();
      assert.match(await dov.innerText(), /Retirer \?/);
      reads = 0;
      await page.evaluate(() => window.groupsChanged({ type: 'groups' }));
      await page.waitForTimeout(700);
      assert.deepStrictEqual([await x.innerText(), reads], ['Retirer ?', 0], `${who} : la confirmation attend, rien n'est redessiné`);
    };
    const after = async (why) => { for (let i = 0; i < 40 && !reads; i++) await page.waitForTimeout(100); assert.ok(reads, `${who} : relu une fois la confirmation ${why}`); };
    page.on('request', count);
    await armed();
    await x.evaluate((b) => b.blur());
    await after('annulée');
    assert.match(await text(), /100,50 € rendus/);
    if (phone && theme === 'dark') { // six secondes sans réponse : une fois suffit
      await armed();
      await page.waitForFunction(() => !document.querySelector('.gp-armed'), null, { timeout: 9000 });
      await after('expirée');
    }
    // une lecture déjà partie quand le geste échoue : refaite, pas perdue
    await page.route('**/api/groups/one?*', async (r) => { await new Promise((ok) => { setTimeout(ok, 1500); }); await r.continue().catch(() => {}); }, { times: 1 });
    await page.route('**/api/groups/drop', (r) => r.fulfill({ status: 500, json: { error: 'essai' } }), { times: 1 });
    await page.waitForTimeout(700);
    reads = 0;
    await page.evaluate(() => window.groupsChanged({ type: 'groups' }));
    await after('lancée');
    await x.click();
    reads = 0;
    await x.click();
    await after('en échec');
    assert.match(await text(), /100,50 € rendus/);
    await armed();
    await x.click();
    await after('donnée');
    page.off('request', count);
    await page.waitForFunction(() => !/100,50/.test(document.getElementById('gpHost').innerText));
    await press('Annuler');
    assert.match(await text(), /100,50 € rendus/);

    // ---- modifier : dates, parts ; les lignes d'un Tricount
    await press('Modifier');
    await $('[name="start"]').fill(ymd(3));
    await $('[name="end"]').fill(ymd(1));
    await $('.gp-er').last().locator('[name="parts"]').fill('2');
    await shot('9-modifier');
    await fits('modifier');
    await press('Enregistrer');
    assert.match(await text(), / au [\s\S]*, à 6/);
    await press('Modifier');
    await $('.gp-m').filter({ hasText: 'Entre nous' }).getByRole('button').click();
    await $('.gp-ls').waitFor();
    assert.match(await text(), /Tout ce Tricount[\s\S]*Cinéma/);
    await shot('10-lignes');
    await fits('lignes');
    await $('.gp-ls label').filter({ hasText: 'Cinéma' }).locator('input').check();
    await press('Enregistrer');
    assert.match(await text(), /Payé par les autres \(1\)/);
    await press('Relire');
    assert.deepStrictEqual(reread.splice(0), ['T1'], 'relu au clic');

    // ---- « M'a remboursé », d'un clic et sans preuve ; puis tout le monde ; chacun s'annule
    const rowOf = (n) => $('.gp-pr').filter({ hasText: n });
    await rowOf('Dov').locator('.gp-ok-b').click();
    await page.waitForFunction(() => /Tu l'as dit/.test(document.getElementById('gpHost').innerText));
    assert.strictEqual(await rowOf('Dov').locator('.gp-ok-b').count(), 0);
    await shot('11-m-a-rembourse');
    await fits('remboursé');
    await press('Annuler');
    assert.strictEqual(await rowOf('Dov').locator('.gp-ok-b').count(), 1);
    // tout le groupe : ce que ça arrête est dit avant, rien ne change au premier clic
    await press('Tout le monde m\'a remboursé');
    t = await text();
    assert.match(t, /Régler tout le groupe \?[\s\S]*ne cherchera plus les remboursements[\s\S]*Tu pourras rouvrir[\s\S]*Un seul achat est remboursé[\s\S]*Le voilier/);
    assert.match(t, /On te doit/);
    await fits('régler le groupe');
    await shot('11b-regler-le-groupe');
    await press('Pas maintenant');
    assert(!/Régler tout le groupe/.test(await text()));

    await press('Modifier');
    await $('.gp-er').last().locator('[name="parts"]').fill('1');
    await press('Enregistrer');

    // ---- un seul achat remboursé : le groupe reste ouvert, ce que je dois reste, et s'annule
    await press('Tout le monde m\'a remboursé');
    await press('Le voilier', '.gp-all-q .c-chip');
    t = await text();
    assert.match(t, /Le voilier\s*1 500 € en tout\. Ta part[\s\S]*La part de chacun\s*Ana\s*Ne te doit plus rien\s*250 €[\s\S]*Dov\s*250 €[\s\S]*Tout le monde m'a remboursé cet achat[\s\S]*le groupe reste ouvert/);
    await fits('un achat');
    await shot('18-un-achat');
    await press('Tout le monde m\'a remboursé cet achat');
    await $('.gp-top').waitFor();
    t = await text();
    assert.match(t, /Tu dois\s*12 €/, 'ce que je dois à Ana ne se compense pas');
    assert(!/On te doit/.test(t) && !/Tout le monde t'a remboursé/.test(t));
    assert.match(t, /Solde, Le voilier\s*Sur ton compte\. Remboursé/);
    assert.match(t, /5 sur 5/);
    assert.match(t, /Chloé\s*Virement reçu[\s\S]*Élise\s*Tu l'as dit/, 'un remboursement vu reste dit comme tel');
    await shot('19-achat-rembourse');
    await fits('achat remboursé');
    await press('Solde, Le voilier');
    assert.match(await text(), /Remboursé par tous[\s\S]*Tu l'as dit le/);
    await $('.gp-owed li').filter({ hasText: 'Dov' }).getByRole('button').click();
    await $('.gp-top').waitFor();
    assert.match(await text(), /4 sur 5/, 'tous sauf Dov');
    await press('Annuler');
    assert.match(await text(), /5 sur 5/);

    await press('Solde, Le voilier');
    await press('Ce n\'est pas réglé');
    await $('.gp-top').waitFor();
    await press('Tout le monde m\'a remboursé');
    await press('Oui, tout est réglé');
    t = await text();
    assert.match(t, /Tout le monde t'a remboursé\s*Tu l'as dit le/);
    assert(!/On te doit/.test(t) && !(await $('.gp-ask').count()), 'plus une question');
    await shot('12-regle');
    await fits('réglé');
    await press('Voir le détail', 'summary');
    await fits('réglé, détail');
    await press('Groupes');
    await $('.gp-list').waitFor(); // la liste n'est pas encore dessinée juste après le clic
    assert.match(await text(), /Réglés ou rangés \(1\)/);
    assert(!(await $('.gp-row').filter({ hasText: 'Voilier' }).isVisible()), 'replié');
    await shot('13-liste-reglee');
    await fits('liste réglée');
    await press('Réglés ou rangés', 'summary');
    await $('.gp-row').filter({ hasText: 'Voilier' }).click();
    await $('.gp-top').waitFor();
    await press('Rouvrir');
    assert.match(await text(), /On te doit/);

    // ---- un autre achat, choisi sur le compte ; chercher ne perd pas la saisie
    await press('Choisir sur mon compte');
    await $('[name="find"]').fill('caf');
    await page.waitForFunction(() => /cafe/i.test(document.querySelector('#gpHost .gp-debits').innerText));
    assert.strictEqual(await $('[name="cost"]').inputValue(), '', 'tout est payé : un nouvel achat');
    await shot('14-mon-compte');
    await fits('mon compte');
    // son nom et son prix, demandés tout de suite ; le nom de la banque est proposé, rien n'est gardé avant
    await $('.gp-debit').click();
    await $('form[data-form="take"]').waitFor();
    assert.match(await text(), /C'est quoi \?\s*4 €[\s\S]*Prix en tout, si tu n'as pas tout payé/);
    assert.strictEqual(await $('[name="label"]').inputValue(), 'Cafe');
    assert.strictEqual((await G.list()).groups.find((g) => g.name === 'Voilier en Bretagne').total, 152400, 'rien de gardé');
    await fits('c\'est quoi');
    if (phone) await page.goBack(); else await press('Un autre paiement');
    await $('.gp-debit').first().click();
    await $('[name="label"]').fill('');
    await $('[type="submit"]').click();
    await page.waitForFunction(() => /Dis ce que c'est/.test(document.querySelector('#gpHost .gp-err').textContent));
    await $('[name="label"]').fill('Le café');
    await $('[name="total"]').fill('8');
    await shot('20-c-est-quoi');
    await $('[type="submit"]').click();
    await $('.gp-top').waitFor();
    assert.match(await text(), /Acompte, Le café\s*Sur ton compte/);
    // corrigé depuis sa ligne, sans « Modifier »
    await press('Acompte, Le café');
    await $('form[data-form="cost"] [name="label"]').fill('Cafés du port');
    await $('form[data-form="cost"] [name="total"]').fill('');
    await fits('corriger');
    await $('form[data-form="cost"] [type="submit"]').click();
    await $('.gp-top').waitFor();
    assert.match(await text(), /Cafés du port\s*Sur ton compte/);
    await press('Modifier');
    assert.strictEqual(await $('[data-form="save"] [name="label"]').count(), 0);
    assert.match(await text(), /Nom du groupe/);
    await press('Voilier en Bretagne');
    // le cadre redonne l'élément : la page reste
    await page.evaluate((p) => (p ? mGroups : openGroups)(document.getElementById('gpHost')), phone);
    assert.strictEqual(await $('.gp-top').count(), 1);

    // ---- le geste Retour du téléphone : d'une page à la fois
    if (phone) {
      await press('Modifier');
      await page.goBack();
      await $('.gp-top').waitFor();
      await page.goBack();
      await $('.gp-rows').waitFor();
      await $('.gp-row').filter({ hasText: 'Voilier' }).click();
      await $('.gp-top').waitFor();
    }

    // ---- banque verrouillée : dit, et rien ne part
    bank.state = 'locked';
    await page.evaluate(() => window.groupsChanged({ type: 'bank' }));
    await page.waitForFunction(() => /Ta banque attend ton mot de passe Cortex/.test(document.getElementById('gpHost').innerText) && document.querySelector('#gpHost [data-gp="unlock"]'));
    bank.state = 'ok';

    // ---- ranger, ressortir ; supprimer se confirme et s'annule
    await press('Modifier');
    await press('Ranger ce groupe');
    await press('Réglés ou rangés', 'summary');
    await $('.gp-row').filter({ hasText: 'Voilier' }).click();
    await $('.gp-top').waitFor();
    await press('Modifier');
    await press('Ressortir ce groupe');
    await press('Modifier');
    await press('Supprimer ce groupe');
    await press('Oui, supprimer');
    assert.match(await text(), /« Voilier en Bretagne » est supprimé/);
    await press('Annuler');
    assert.match(await text(), /Voilier en Bretagne\s/);
    await press('Groupes');
    await $('.gp-list').waitFor(); // la liste n'est pas encore dessinée juste après le clic
    assert.match(await text(), /2 groupes/);
    await shot('0-liste');
    await fits('liste');

    // ---- un Tricount au long cours : 30 personnes, 120 lignes, des émojis, les mêmes prénoms que dans le groupe
    const crowd = [...NAMES, ...Array.from({ length: 24 }, (_, i) => `${['🐙', '🦊', '🌵'][i % 3]} Prénom${i} Un Nom Assez Long`)];
    const all = ['moi', ...crowd.map((_, i) => 'u' + i)];
    lists.push(list('T4', '🏝️🎉 Les copains, tout le temps, depuis toujours 👨‍👩‍👧‍👦', Array.from({ length: 120 }, (_, i) => ({ uuid: 'l' + i, date: ymd(200 - i), desc: `Dépense ${i} 🍕`, amount: 60, payer: i % 2 ? 'u' + (i % 29) : 'moi', shares: even(60, all) })), 'moi', crowd));
    const big = await G.create({ name: '🏝️ Tout le monde', people: ['Ana', 'Bilal'], total: '310', lists: { T4: 'all' } });
    await page.evaluate(([p, id]) => (p ? mGroups : openGroups)(document.getElementById('gpHost'), { id }), [phone, big.id]);
    await $('.gp-top').filter({ hasText: 'Tout le monde' }).waitFor();
    assert.match(await text(), /ce sont les mêmes personnes que dans ce groupe \?\s*[\s\S]*Ana, Bilal/);
    assert.strictEqual(await page.evaluate(() => [...document.querySelectorAll('#gpHost .gp-pay')].filter((x) => x.checkVisibility()).length), 6, 'une longue liste est repliée');
    await press('55 autres paiements', 'summary');
    await fits('30 personnes, tout déplié');
    await press('55 autres paiements', 'summary');
    await fits('30 personnes');
    await shot('15-trente');
    await press('Oui, tous');
    assert.match(await text(), /à 30, 7 510 € en tout/);
    await press('Les copains', '.c-chip');
    await $('.gp-ls').waitFor();
    await fits('120 lignes');

    // ---- « Virements » : relié seul avec sa raison, écarté, annulé ; une question répondue
    lists.push(list('T5', `Coloc ${EVIL}`, [back('v1', 9, 31.2, 'u0'), back('v2', 8, 44, 'u1'), { ...back('v3', 4, 17.32, 'moi'), shares: { u2: 17.32 } }]));
    bank.list.push(
      { ref: 'o1', label: 'VIREMENT DE ANA INVENTEE', amount: 31.2, bookedOn: ymd(7), paidOn: null }, { ref: 'o2', label: 'VIR INST RECU', amount: 44, bookedOn: ymd(7), paidOn: null },
      { ref: 'o3', label: 'VIR INST RECU', amount: 44, bookedOn: ymd(5), paidOn: null }, { ref: 'o4', label: 'VIREMENT VERS CHLOE', amount: -18, bookedOn: ymd(3), paidOn: null });
    await page.evaluate((p) => (p ? mGroups : openGroups)(document.getElementById('gpHost'), { id: 'aucun' }), phone);
    await $('.gp-row').filter({ hasText: 'Virements' }).click();
    await $('.gp-lines').waitFor();
    t = await text();
    assert.match(t, /Question 1 sur 2/);
    assert.match(t, /Ana t'a rendu[\s\S]*Même montant, 2 jours après, à son nom/);
    await fits('virements');
    await shot('16-virements');
    await press('Ce n\'est pas ça');
    assert(!/Ana t'a rendu/.test(await text()));
    await press('Annuler');
    assert.match(await text(), /Ana t'a rendu/);
    assert.match(await text(), /Tu as rendu 17,32 € à Chloé[\s\S]*18 €[\s\S]*sans doute arrondi/);
    await press('Oui', '.gp-ask button');
    assert.match(await text(), /Rendu à Chloé[\s\S]*Tu l'as confirmé/);
    assert.match(await text(), /Bilal t'a rendu 44 €[\s\S]*C'est lequel/);
    await press('Aucun', '.gp-ask button');
    assert.strictEqual(await $('.gp-ask').count(), 0);
    if (phone) await page.goBack(); else await press('Groupes');
    await $('.gp-row').filter({ hasText: 'Virements' }).waitFor();
    assert.match(await text(), /2 reliés à tes Tricounts/);
    assert.strictEqual(await page.evaluate(() => window.piege), undefined);
    assert.deepStrictEqual(errors, [], who);
    // ---- dans le vrai écran Argent : l'onglet, un groupe, et rien qui dépasse
    await page.evaluate(() => document.getElementById('gpBox').remove());
    const host = phone ? '#acGroups' : '#moGroups';
    if (phone) { await page.click('#moneyTab'); await page.click('#acTabGroups'); } else { await page.evaluate(() => window.goScreen('spend')); await page.click('#moTabGroups'); }
    await page.locator(`${host} .gp-row`).filter({ hasText: 'Voilier' }).click();
    await page.locator(`${host} .gp-top`).waitFor();
    assert.deepStrictEqual(await page.evaluate((h) => [...document.querySelectorAll(h + ' *')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && r.right > document.documentElement.clientWidth + 1; }).map((x) => x.className), host), [], `${who}, dans l'écran Argent`);
    if (process.env.CORTEX_SHOTS) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `17-ecran-argent-${who}.png`) }); }
    if (phone) { await page.goBack(); await page.locator(`${host} .gp-rows`).first().waitFor(); }
    // tout est payé et déjà compté, mais pour trop peu : corriger la part, jamais noter un paiement de plus
    let canoe = await G.create({ name: 'Canoë', people: ['Ana', 'Bilal'], total: '600' });
    canoe = await G.note(canoe.id, { kind: 'pay', cost: canoe.costs[0].id, amount: '600', date: ymd(9) });
    app.db.expenses.push({ id: 'canoe', desc: 'Le canoë', note: '', amount: 600, category: 'Loisirs', date: ymd(9), myShare: 50, sharedWith: '' });
    await G.same(canoe.id, canoe.budget.todo[0].key, 'canoe');
    await page.evaluate(([h, id, ph]) => { window[ph ? 'mGroups' : 'openGroups'](document.querySelector(h), { id }); }, [host, canoe.id, phone]);
    await page.waitForFunction((h) => /Canoë[\s\S]*Dans ton budget : 50\s€/.test(document.querySelector(h).innerText), host);
    assert.match(await page.innerText(host), /Il manque 150\s€\. Tes paiements y sont déjà : corrige « ma part »/);
    assert.strictEqual(await page.locator(`${host} .gp-go`).count(), 0);
    assert.deepStrictEqual(errors, [], who);
    await ctx.close();
  }

  for (const phone of [false, true]) for (const theme of ['dark', 'light']) await run({ phone, theme });
  await browser.close();
  console.log('groupes, écrans : PC et téléphone, clair et sombre OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
