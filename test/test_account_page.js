// L'écran Argent, onglet « Mon compte » (public/app/account.js, public/spend-account.js) : toutes les opérations par jour et leur état,
// les filtres, chercher, « Ajouter » depuis une ligne, sa catégorie changée sur place, la carte choisie, sa part et l'argent déjà reçu,
// un virement entre ses comptes, « Relire » et la fin de l'accord, le mois et les deux autres onglets s'ils existent, banque verrouillée, Mes Dépenses injoignable, 200 opérations, clavier.
// Fausse banque, faux Mes Dépenses, faux groupes : tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, innerWidth, innerHeight, window, goScreen, bankBlock, pend, subs, pendLoad, subsLoad, acDraw, spendState, bankState -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'account-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
const INSIDE = 'Virements internes';
const ASKS = 11; // douze opérations à ranger, dont deux sûres, réunies en une question
const WAITS = () => [{ label: 'ACHAT CB EN COURS ORVANE', amount: -12.4, on: ymd(0) }, { label: 'ACHAT CB EN COURS', amount: -90, on: null }];
const bare = (ref, label, amount, ago) => ({ ref, label, amount, bookedOn: ymd(ago), paidOn: null });

function world() {
  const there = [op('TEPAL', 23.4, ymd(1), { ref: 't1' }), op('NAVIO', 41, ymd(3), { ref: 't2' }), op('TEPAL', 12.6, ymd(6), { ref: 't3' })];
  return {
    ops: [
      op('LE COMPTOIR', 18, ymd(0), { ref: 'bar' }), op('ORLINE', 7.8, ymd(0), { ref: 'orline' }), ...there,
      bare('lina', 'VIREMENT A MLE LINA DORVAL GITE DU PRINTEMPS', -212, 1), bare('save', 'VIREMENT DE LIVRET INVENTE', 212, 1), op('ZEPHYR', 12, ymd(2), { ref: 'zephyr' }),
      op('KERBO', 9.9, ymd(2), { ref: 'k1' }), op('KERBO', 9.9, ymd(5), { ref: 'k2' }), // deux achats identiques, à trois jours
      bare('out', 'VIREMENT A LIVRET INVENTE', -150, 4), bare('in', 'VIREMENT DE LIVRET INVENTE', 150, 4),
      bare('pay', 'VIREMENT DE M. ARNO VESTRI PIZZAS', 14, 4), bare('sub', 'PRELEVEMENT DE TELEFIB REF : AB12', -15.5, 7),
      { ref: 'evil', label: 'ACHAT CB <img src=x onerror="window.piege=1"> "\'', amount: -3.33, bookedOn: ymd(9), paidOn: ymd(9) },
    ],
    shops: [{ word: 'tepal', name: 'Tepal', category: 'Alimentation' }, { word: 'comptoir', name: 'Le Comptoir', category: 'Loisirs' }, { word: 'orline', name: 'Orline', category: 'Transport' }, { word: 'telefib', name: 'Telefib', category: 'Abonnements' }, { word: 'kerbo', name: 'Kerbo', category: 'Loisirs' }],
    expenses: [...there.map((o, i) => ({ id: 'e' + i, desc: i === 1 ? 'Navio' : 'Tepal', note: '', amount: -o.amount, category: 'Alimentation', date: o.paidOn, myShare: null, sharedWith: '' })),
      { id: 'E9', desc: 'Pizza avec Zoé', note: '', amount: 12, category: 'Loisirs', date: ymd(3), myShare: null, sharedWith: '' }],
  };
}
// ce que le total du mois ne compte pas encore : dit sans nombre, le seul nombre est celui des questions (sans page)
{
  const A = require(repo + '/public/spend-account.js');
  const rows = (...days) => days.map((date, i) => ({ ref: 'r' + i, date, amount: 5, state: 'new', income: false }));
  const sum = (list) => plain(A.sumHtml(321, list, '2026-12'));
  assert.match(sum(rows('2026-12-02', '2026-11-30')), /<b>321,00 €<\/b>.*Des paiements n'y sont pas encore comptés\./);
  assert.ok(!/comptés/.test(sum(rows('2026-11-28')) + sum([])), 'rien à dire de ce mois');
  assert.strictEqual(A.sumHtml(null, [], '2026-12'), '', 'pas lu : pas de chiffre inventé');
  // le compte relu : ce qu'il en reste, sous « Relire mon compte » ; la fin de l'accord seule se montre d'elle-même
  const until = Date.now() + 90 * 864e5;
  assert.match(plain(A.readText({ at: Date.now() - 6e4, left: 2, until })), /^Lu .*, encore 2 fois aujourd'hui, relié jusqu'au \d/);
  assert.match(A.readText({ at: Date.now(), left: 0, until }), /le maximum/);
  assert.strictEqual(A.readText(null), '');
  assert.strictEqual(A.readHtml({ at: Date.now(), left: 2, until }), '');
}
// en cours : au-dessus, sans bouton ; cherchée comme les autres ; dans aucun filtre qui compte ou qui agit (sans page)
{
  const A = require(repo + '/public/spend-account.js');
  const waiting = [{ name: 'Orvane', memo: '', amount: 12.4, income: false, date: '2026-12-24' }, { name: '<img src=x>', memo: 'Pizzas', amount: 9, income: true, date: null }];
  const now = new Date(2026, 11, 24, 15);
  const html = plain(A.waitingHtml({ waiting }, { show: 'all', now }));
  assert.match(html, /En cours/);
  assert.match(html, /[Ll]e montant peut encore changer/);
  assert.match(html, /Aujourd&#39;hui/);
  assert.match(html, /Date pas encore connue/);
  assert(html.includes('−12,40 €') && html.includes('+9,00 €') && html.includes('&lt;img') && !html.includes('<img'));
  assert(!/<button|data-k=|data-ac-/.test(html), 'rien à toucher');
  assert.strictEqual(A.waitingHtml({ waiting: [] }, { show: 'all' }) + A.waitingHtml(null, {}) + A.waitingHtml({}, { show: 'all' }), '');
  for (const f of [{ show: 'add' }, { show: 'income' }, { show: 'all', cat: 'Loisirs' }, { show: 'all', mon: '2026-12' }, { show: 'all', q: 'velta' }]) assert.strictEqual(A.waitingHtml({ waiting }, f), '', JSON.stringify(f));
  assert.match(A.waitingHtml({ waiting }, { show: 'all', q: 'orv' }), /Orvane/);
  assert(!/Orvane/.test(A.waitingHtml({ waiting }, { show: 'add', q: 'pizza' })), 'une recherche regarde tout le compte');
}
// un groupe inventé : le gîte de Lina, à quatre
const hint = (o) => (o.ref === 'lina' ? { id: 'g1', name: 'Gîte du printemps', people: 4, total: 212, myShare: 53, already: 0, why: 'Le motif du virement parle du gîte.' } : null);

// un cadeau payé en entier pour Zoé, noté dans un Tricount inventé
const GIFT = op('LA BELLE HISTOIRE', 26, ymd(1), { ref: 'gift' });
const forZoe = (o) => (o.ref === 'gift' ? { id: 't:x', kind: 'tricount', sure: true, name: 'Anniversaire', line: 'Livre', people: 1, total: 26, myShare: 0, already: 0, part: 0, why: '« Livre » y est noté.', others: { to: 'Zoé', list: 'Anniversaire', line: 'Livre' } } : hint(o));

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('mon compte : sauté (pas de Chromium) OK');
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
  const reset = async (more = {}) => {
    const w = { ...world(), ...more };
    Object.assign(bank, { state: 'ok', error: null, fail: null, list: w.ops, waits: w.waits || [], more: [], lastRead: Date.now() - 60e3, until: Date.now() + 90 * 864e5, readsLeft: 2 });
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {} });
    Object.assign(app.db, { categories: [...app.db.categories.filter((c) => c.name !== INSIDE), { id: 'c9', name: INSIDE, icon: '🔁', color: '#888', budget: null }], expenses: w.expenses, shops: w.shops, refs: {}, fail: null, bank: true, seen: [] });
    srv.bankBox.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {}, asked: {} };
    srv.bankBox.hintFor = hint;
    srv.bankBox._forget?.();
    await srv.spending.list({ fresh: true });
    await srv.bankBox.list({ fresh: true });
  };
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(250); await m.screenshot({ path: path.join(shots, `compte-${m.who}-${name}.png`) }); } };
  async function open(scheme, { sisters = true, width = 1440, height = 900 } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
    for (const f of ['money-view.js', 'app/money.js']) await ctx.route('**/' + f, (r) => r.fulfill({ contentType: 'text/javascript', body: '' })); // le vrai onglet « Dépenses » : test_money_page
    if (sisters) { // « Dépenses » et le mois, tels que leurs fichiers les donneront ; « Groupes » est le vrai
      await ctx.addInitScript(() => {
        window.calls = [];
        window.CortexMoney = { monthHtml: (d) => `<div class="c-amount">${d.spent} €</div><p>dépensés sur ${d.planned} € prévus</p>` };
        window.openMoney = (el, o) => { window.calls.push(['spend', o]); el.textContent = 'Mes dépenses de ' + (o.month || 'ce mois'); };
      });
      await ctx.route('**/api/money/month?*', (r) => r.fulfill({ json: { month: new URL(r.request().url()).searchParams.get('month'), spent: 321, planned: 700, categories: [], at: Date.now() } }));
    }
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.who = `${scheme === 'light' ? 'clair' : 'sombre'}`;
    await m.goto(at + '/', { waitUntil: 'load' });
    await m.waitForFunction(() => { const v = document.querySelector('#spendView'); if (v.classList.contains('hidden')) goScreen('spend'); return !v.classList.contains('hidden') && spendState.read && document.querySelector('#spList :is([data-k], .c-void)'); }, null, { polling: 150 }); // tout est lu, pas seulement la première liste arrivée
    return m;
  }

  async function openPhone(scheme, ready = '#acList [data-k]') {
    const ctx = await browser.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 2, colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    for (const f of ['money-view.js', 'm/money.js']) await ctx.route('**/' + f, (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await ctx.addInitScript(() => {
      window.CortexMoney = {};
      window.moneyReload = () => {};
      window.mMoney = (el) => { el.textContent = 'Mes dépenses'; };
    });
    await ctx.route('**/api/money/month?*', (r) => r.fulfill({ json: { month: new URL(r.request().url()).searchParams.get('month'), spent: 321, planned: 700, categories: [], at: Date.now() } }));
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.who = `telephone-${scheme === 'light' ? 'clair' : 'sombre'}`;
    await m.goto(at + '/m.html', { waitUntil: 'load' });
    await m.click('#moneyTab');
    await m.waitForSelector(ready);
    return m;
  }
  const row = (m, ref) => m.locator(`#spList [data-k="b:${ref}"]`);
  const line = async (m, ref) => plain(await row(m, ref).innerText()).replace(/\s+/g, ' ').slice(2);
  const add = (m, ref) => m.locator(`#spList [data-ac-add="b:${ref}"]`);
  // les boutons d'une ligne viennent avec la souris
  const press = async (m, ref) => { await row(m, ref).hover(); await add(m, ref).click(); };
  const plus = async (m, name) => { await m.click('#acPlus'); await m.locator('#frameMenu [role=menuitem]').filter({ hasText: name }).first().click(); };
  // un seul nombre : la pile, la pastille et le serveur
  const agree = async (m, n) => {
    await m.waitForFunction((k) => {
      const pos = /sur (\d+)$/.exec(document.querySelector('#spPile [data-n]')?.textContent || '')?.[1] || '0';
      return pos === String(k) && (document.querySelector('#btnPending')?.innerText.match(/\d+/)?.[0] || '0') === String(k);
    }, n).catch(async () => { throw new Error(`${n} attendues ; pile : ${await m.innerText('#spPile [data-n]')}, pastille : ${await m.innerText('#btnPending')}`); });
    assert.strictEqual((await (await fetch(srv.url + '/api/pending')).json()).total, n, 'et le serveur');
  };
  const card = (m) => m.locator('#spPile .sp-card');
  const text = async (m, sel = '#spPile .sp-card') => plain(await m.innerText(sel));
  const tabs = async (m) => (await m.locator('#spendTabs [role=tab]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  const until = (m, fn, arg) => m.waitForFunction(fn, arg);
  const state = (m, ref, want) => until(m, ([r, w]) => document.querySelector(`#spList [data-k="b:${r}"]`)?.dataset.state === w, [ref, want]);
  const fits = async (m, what) => {
    const out = await m.evaluate(() => [...document.querySelectorAll('.topbar *, #spendView *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && !x.closest('.c-sr') && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName).slice(0, 5));
    assert.deepStrictEqual(out, [], `${m.who}, ${what} : rien ne sort de l'écran`);
  };

  try {
    // ---------- tout le compte, par jour ----------
    await reset();
    let m = await open('light');
    assert.strictEqual(await m.locator('#spList [data-k^="b:"]').count(), 15, 'toutes les opérations, pas seulement celles à ajouter');
    // le mois en un chiffre, une question, une liste : ni compteur, ni filtre, ni bouton de ligne avant qu'on les demande
    assert.match(plain(await m.innerText('#acSum')), /^Dépensé en [a-zéû]+\s+321,00 €/);
    assert.strictEqual(await m.isVisible('#acTools'), false);
    assert.strictEqual(await m.locator('#spList .ac-add:visible').count(), 0);
    assert.strictEqual(await m.locator('#moAccount .sorts-list .c-num:visible').count(), 0, 'aucun compteur dans la liste');
    await agree(m, ASKS);
    await plus(m, 'Filtrer');
    assert.deepStrictEqual(await tabs(m), ['Tout', 'À ajouter', 'À comparer', 'Rentrées', 'Récurrentes']);
    await m.click('#acShut');
    assert.strictEqual(await m.isVisible('#acTools'), false);
    assert.match(await m.innerText('#spList .ac-dt >> nth=0'), /^[A-ZÉ][a-zé]+ \d+(er)? [a-zéû]+$/);
    assert.match(await line(m, 't1'), /^Tepal .*Alimentation −23,40 €$/);
    assert.strictEqual(await row(m, 't1').locator('small .i').count(), 1, 'déjà dedans : cochée');
    assert.match(await line(m, 'lina'), /pour « Gîte du printemps »/);
    assert.match(await line(m, 'in'), /^Virement de Livret Invente Virement entre tes comptes \? \+150,00 €$/);
    assert.strictEqual(await add(m, 'in').textContent(), 'Regarder');
    assert.strictEqual(await m.evaluate(() => window.piege), undefined);
    await fits(m, 'tout');
    assert.ok(!/solde/i.test(await m.innerText('#spendView')));
    assert.strictEqual(await m.getAttribute('#moneyOpen', 'href'), app.url);
    await snap(m, '1-tout');

    // ---------- en cours : tout en haut, sans bouton, comptées nulle part ----------
    bank.waits = WAITS();
    await m.evaluate(() => bankBlock());
    assert.match(plain(await m.innerText('#spList > :first-child')), /^En cours\s+Le montant peut encore changer\.[\s\S]*Orvane\s+Aujourd'hui\s+−12,40 €[\s\S]*Opération de la banque\s+Date pas encore connue\s+−90,00 €$/);
    assert.strictEqual(await m.locator('#spList .ac-soon button').count(), 0);
    await agree(m, ASKS); // rien de plus à demander
    assert.strictEqual(await m.locator('#spList [data-k^="b:"]').count(), 15);
    await fits(m, 'en cours');
    await snap(m, '1-en-cours');
    await m.fill('#acFind', 'orvane');
    assert.match(plain(await m.innerText('#spList')), /En cours[\s\S]*Orvane/);
    assert(!/Opération de la banque|0 opération/.test(await m.innerText('#spList')));
    await m.fill('#acFind', '');
    bank.waits = [];
    await m.evaluate(() => bankBlock());
    assert.strictEqual(await m.locator('#spList .ac-soon').count(), 0, 'débitées : plus rien en cours');

    // ---------- « Ajouter » depuis la liste : d'un clic, sans quitter sa ligne ----------
    let n = app.db.expenses.length;
    await press(m, 'orline');
    await press(m, 'bar'); // sans attendre la première : l'une après l'autre
    await state(m, 'orline', 'there');
    await state(m, 'bar', 'there');
    assert.deepStrictEqual(app.db.expenses.slice(n).map((x) => [x.desc, x.amount, x.category]), [['Orline', 7.8, 'Transport'], ['Le Comptoir', 18, 'Loisirs']]);
    assert.match(await line(m, 'orline'), /Transport −7,80 €$/);
    assert.strictEqual(await add(m, 'orline').count(), 0);
    // déjà rangée : ce qu'elle est devenue, à la place de la carte
    await row(m, 'orline').click();
    assert.match(await text(m, '#spSeen'), /−7,80 €\s+Orline[\s\S]*Dans tes dépenses\s+Catégorie : Transport\.\s+Voir dans Dépenses/);
    await fits(m, 'déjà rangée');
    await snap(m, '3-deja-rangee');
    // deux achats identiques à trois jours : chacun son ajout, et le second dit qu'il y en a une autre
    n = app.db.expenses.length;
    await press(m, 'k1');
    await state(m, 'k1', 'there');
    await row(m, 'k2').click();
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'k2');
    await until(m, () => /Une autre de 9,90/.test(document.querySelector('#spPile .sp-proof')?.innerText.replace(/[\u00a0\u202f]/g, ' ') || ''));
    assert.match(await text(m), /Pas encore dans tes dépenses, sans doute\s+Une autre de 9,90 € : « Kerbo », le .+\. Vérifié à \d+ h \d\d/);
    await snap(m, '4-deux-identiques');
    await card(m).locator('[data-main]').click();
    await state(m, 'k2', 'there');
    assert.strictEqual(app.db.expenses.length, n + 2, 'deux achats, deux dépenses');

    // ---------- quelque chose à décider : le bouton ouvre la carte, rien ne part ----------
    n = app.db.expenses.length;
    await press(m, 'lina');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'lina');
    let t = await text(m);
    assert.match(t, /^Tu l'ajoutes à tes dépenses \?\s+212,00 €\s+Virement à Lina Dorval\s+Gite du printemps/);
    assert.match(t, /Pas encore dans tes dépenses\s+Aucune autre de 212,00 €, vérifié à \d+ h \d\d/);
    assert.match(t, /Pour le groupe « Gîte du printemps »\s+Le motif du virement parle du gîte\.\s+Total, à 4\s+212,00 €\s+Ta part\s+53,00 €/);
    assert.match(t, /Ignorer\s+Ajouter en entier\s+Ajouter, ma part 53,00 €$/);
    assert.match(t, /Le même jour, 212,00 € sont arrivés\.[\s\S]*Si cet argent vient d'un autre de tes comptes, il ne comptera pas comme un revenu/, 'un vrai achat payé avec son épargne : dit, jamais « ignorer les deux »');
    assert.strictEqual(app.db.expenses.length, n);
    await fits(m, 'groupe');
    await snap(m, '2-groupe');
    // « On t'a déjà remboursé ? » : payé moins reçu, calculé et montré avant l'envoi
    await card(m).locator('[data-got=open]').click();
    await card(m).locator('.bk-in', { hasText: 'Arno Vestri' }).locator('input').check();
    await until(m, () => /ma part 198,00/.test(document.querySelector('#spPile .sp-acts').innerText.replace(/[\u00a0\u202f]/g, ' ')));
    await card(m).locator('[data-got-typed]').fill('100');
    await until(m, () => /ma part 98,00/.test(document.querySelector('#spPile .sp-acts').innerText.replace(/[\u00a0\u202f]/g, ' ')));
    assert.strictEqual(await card(m).locator('[data-sp-mypart]').isVisible(), false, 'une seule part à la fois');
    await fits(m, 'remboursé');
    await snap(m, '5-deja-rembourse');
    await card(m).locator('[data-got=close]').click();
    assert.match(await text(m), /Ajouter en entier\s+Ajouter, ma part 53,00 €$/);
    await card(m).locator('[data-sp-mypart]').click();
    await state(m, 'lina', 'there');
    let e = app.db.expenses.at(-1);
    assert.deepStrictEqual([e.amount, e.myShare, e.sharedWith, e.category], [212, 53, 'Gîte du printemps', 'Loisirs']);
    await until(m, () => /ta part 53,00/.test(document.querySelector('#spList [data-k="b:lina"]').innerText.replace(/[\u00a0\u202f]/g, ' ')));

    // ---------- l'argent venu d'un autre de ses comptes : proposé, modifiable, et le paiement reste une dépense ----------
    await press(m, 'save');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'save');
    t = await text(m);
    assert.match(t, /^C'est un virement entre tes comptes \?[\s\S]*Le même jour, 212,00 € sont partis[\s\S]*Cortex la notera dans « Virements internes » : ni revenu ni dépense, ton budget ne change pas\.[\s\S]*Oui, entre mes comptes\s+Non, une vraie rentrée$/);
    assert.match(await card(m).locator('[data-pile-act=inside]').getAttribute('class'), /main/, 'la réponse proposée');
    await fits(m, 'entre ses comptes');
    await snap(m, '6-entre-mes-comptes');
    n = app.db.expenses.length;
    await card(m).locator('[data-pile-act=inside]').click();
    await state(m, 'save', 'there');
    assert.deepStrictEqual(app.db.expenses.slice(n).map((x) => [x.amount, x.category]), [[212, INSIDE]]);
    assert.match(await line(m, 'save'), /Virements internes \+212,00 €$/);
    await state(m, 'lina', 'there');
    // « Non » : une rentrée comme une autre, avec la catégorie de la carte ; le paiement du même jour s'ajoute sans question
    await press(m, 'in');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'in');
    await card(m).locator('[data-main]').click();
    await state(m, 'in', 'there');
    assert.strictEqual(app.db.expenses.at(-1).category, 'Revenus');
    await row(m, 'out').click();
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'out');
    // la sortie va vers un livret : la même question, jamais « Alimentation » d'un clic
    assert.match(await text(m), /^C'est un virement entre tes comptes \?[\s\S]*Virement à Livret Invente[\s\S]*Cortex la notera dans « Virements internes »[\s\S]*Oui, entre mes comptes\s+Non, l'ajouter$/);
    await snap(m, '6b-l-autre-moitie');
    await card(m).locator('.sp-acts [data-pile-act=inside]').click();
    await state(m, 'out', 'there');
    assert.strictEqual(app.db.expenses.at(-1).category, INSIDE);
    // une rentrée que rien ne désigne : la même réponse, dans « Détails »
    await row(m, 'pay').click();
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'pay');
    await card(m).locator('.sp-more > summary').click();
    await card(m).locator('.sp-more [data-pile-act=inside]').click();
    await state(m, 'pay', 'there');
    assert.strictEqual(app.db.expenses.at(-1).category, INSIDE);

    // ---------- la réponse donnée : sa ligne, pas une autre question, et « Annuler » ----------
    n = app.db.expenses.length;
    await row(m, 'sub').click();
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'sub' && !document.querySelector('.c-new'));
    await card(m).locator('[data-main]').click();
    await until(m, () => /Telefib/.test(document.querySelector('#spAdded').textContent));
    assert.match(plain(await m.innerText('#spAdded .added-tx')).replace(/\n+/g, ' '), /^Ajoutée Telefib 15,50 €/);
    assert.deepStrictEqual(await m.evaluate(() => [document.querySelector('#spSeen .ac-seen')?.dataset.acSeen, document.querySelector('#spPile').classList.contains('hidden'), document.activeElement.dataset.k]), ['sub', true, 'b:sub']);
    assert.match(plain(await row(m, 'sub').innerText()), /Ajoutée, /);
    await fits(m, 'ajoutée');
    await snap(m, '6c-ajoutee');
    await until(m, () => !document.querySelector('.c-new'));
    await m.click('#spAdded .added-undo');
    await state(m, 'sub', 'new');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'sub' && document.querySelector('#spSeen').classList.contains('hidden'));
    assert.match(await m.innerText('#spAdded'), /Ajout annulé/);
    assert.strictEqual(app.db.expenses.length, n, 'elle n\'est plus dans Mes Dépenses');
    assert.ok(!/plusieurs \(/.test(await m.innerText('#moAccount')));

    // ---------- la catégorie, changée sur la ligne ----------
    const cat = (ref) => m.locator(`#spList [data-ac-cat="b:${ref}"]`);
    const catName = async (ref) => (await cat(ref).textContent()).trim();
    assert.strictEqual(await catName('sub'), 'Abonnements');
    n = app.db.expenses.length;
    await row(m, 'sub').hover();
    await cat('sub').click();
    assert.strictEqual(await m.evaluate(() => document.activeElement.dataset.acPick), 'b:sub');
    await snap(m, '8-categorie');
    for (let i = 0; i < 3 && await m.locator('#spList [data-ac-pick]').count(); i++) await m.keyboard.press('Escape'); // la liste du navigateur se ferme d'abord
    assert.strictEqual(await catName('sub'), 'Abonnements', 'Échap : rien ne change');
    await row(m, 'sub').hover();
    await cat('sub').click();
    await m.selectOption('#spList [data-ac-pick="b:sub"]', 'Loisirs');
    await until(m, () => document.querySelector('#spList [data-ac-cat="b:sub"]')?.textContent.trim() === 'Loisirs');
    assert.strictEqual(app.db.expenses.length, n, 'rien n\'est parti');
    await row(m, 'sub').click();
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'sub');
    assert.match(await text(m), /Catégorie choisie par toi/);
    assert.strictEqual(await card(m).locator('[name=category]').inputValue(), 'Loisirs');

    // ---------- les filtres : le mois et la catégorie ----------
    await plus(m, 'Filtrer');
    await m.selectOption('#acFilters [data-ac-f=cat]', 'Alimentation');
    assert.deepStrictEqual(await m.locator('#spList [data-k]').evaluateAll((l) => l.map((x) => x.dataset.k)), ['b:t1', 'b:t2', 'b:t3']);
    assert.match(plain(await m.innerText('#spList .ac-total')), /^3 opérations, 77,00 € sortis$/);
    await fits(m, 'filtres');
    await snap(m, '7-filtres');
    const months = await m.locator('#acFilters [data-ac-f=mon] option').evaluateAll((l) => l.map((x) => x.value));
    await m.selectOption('#acFilters [data-ac-f=mon]', months[1]);
    assert.ok((await m.locator('#spList [data-k]').count()) <= 3);
    await m.click('#acFilters [data-ac-f=clear]');
    assert.strictEqual(await m.locator('#spList [data-k^="b:"]').count(), 15);

    // ---------- « Relire » : ce qu'il en reste, ce qui arrive, la limite ----------
    const reread = async () => { await m.click('#acPlus'); const b = m.locator('#frameMenu [role=menuitem]').filter({ hasText: 'Relire mon compte' }); const said = plain(await b.innerText()); await b.click(); return said; };
    bank.more = [op('SORBIER', 6.2, ymd(0), { ref: 'sorbier' })];
    assert.match(await reread(), /Lu .*, encore 2 fois aujourd'hui, relié jusqu'au \d/);
    await state(m, 'sorbier', 'new');
    await until(m, () => /Compte relu/.test(document.body.textContent));
    assert.match(await reread(), /encore 1 fois/);
    await until(m, () => window.CortexAccount.readText(bankState.data.read).includes('maximum'));
    // la fin de l'accord approche
    Object.assign(bank, { state: 'renew', until: Date.now() + 5 * 864e5, readsLeft: 1 });
    await plus(m, 'Relire mes mails');
    await until(m, () => /L'accord avec ta banque finit le/.test(document.querySelector('#acRead').innerText));
    await fits(m, 'accord');
    await snap(m, '9-accord');
    await m.click('#acRead [data-ac-renew]');
    await m.waitForSelector('#prefsView:not(.hidden)');
    await m.evaluate(() => goScreen('spend'));
    await m.waitForSelector('#spendView:not(.hidden)');
    Object.assign(bank, { state: 'ok', until: Date.now() + 90 * 864e5 });

    // ---------- à comparer ----------
    if (!await m.isVisible('#acTools')) await plus(m, 'Filtrer');
    await m.click('#spendTabs [data-sp-tab=compare]');
    assert.deepStrictEqual(await m.locator('#spList [data-k]').evaluateAll((l) => l.map((x) => x.dataset.k)), ['b:zephyr', 'b:t2']);
    await press(m, 'zephyr');
    assert.match(await text(m), /^C'est la même dépense \?[\s\S]*Pizza avec Zoé/);
    n = app.db.expenses.length;
    await card(m).locator('[data-sp-same]').click();
    await m.click('#spendTabs [data-sp-tab=all]');
    await state(m, 'zephyr', 'there');
    assert.strictEqual(app.db.expenses.length, n);

    // ---------- supprimée dans Mes Dépenses : dit, et proposée de nouveau ----------
    delete app.db.refs.orline;
    app.db.expenses = app.db.expenses.filter((x) => x.desc !== 'Orline');
    await plus(m, 'Relire mes mails');
    await state(m, 'orline', 'gone');
    await row(m, 'orline').click();
    assert.match(await text(m, '#spSeen'), /Retirée de tes dépenses/);
    await m.click('#spSeen [data-ac-do=again]');
    await state(m, 'orline', 'new');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'orline' && !document.querySelector('#spPile').classList.contains('hidden'));

    // ---------- chercher ----------
    await m.keyboard.press('Control+p');
    assert.strictEqual(await m.evaluate(() => document.activeElement.id), 'acFind');
    await m.keyboard.type('kerbo');
    assert.strictEqual(await m.locator('#spList [data-k]').count(), 2);
    await m.fill('#acFind', '15,5');
    assert.deepStrictEqual(await m.locator('#spList [data-k]').evaluateAll((l) => l.map((x) => x.dataset.k)), ['b:sub']);
    await m.fill('#acFind', 'rien du tout');
    assert.match(await m.innerText('#spList'), /Aucune opération pour « rien du tout »/);
    await m.fill('#acFind', 'telefib');
    await m.keyboard.press('Escape');
    assert.strictEqual(await m.inputValue('#acFind'), '');
    // le clavier : la case, puis la liste, puis « Ajouter » de la même ligne
    await m.focus('#acFind');
    await m.keyboard.press('ArrowDown');
    await m.keyboard.press('Home');
    const first = await m.evaluate(() => document.activeElement.dataset.k);
    assert.ok(first, 'la première ligne');
    await m.keyboard.press('ArrowDown');
    assert.notStrictEqual(await m.evaluate(() => document.activeElement.dataset.k), first);
    await m.evaluate(() => document.querySelector('#spList [data-k="b:sub"]').focus());
    await m.keyboard.press('Enter');
    await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'sub');
    await m.evaluate(() => document.querySelector('#spList [data-k="b:sub"]').focus());
    await m.keyboard.press('Tab');
    assert.strictEqual(await m.evaluate(() => document.activeElement.dataset.acAdd), 'b:sub');
    await m.keyboard.press('Enter');
    await state(m, 'sub', 'there');
    assert.strictEqual(await m.evaluate(() => document.activeElement.dataset.k), 'b:sub', 'le focus reste sur sa ligne');

    // ---------- le mois, et les deux autres onglets ----------
    await m.click('#moTabSpend');
    assert.match(await m.innerText('#moSpend'), /^Mes dépenses de ce mois$/);
    assert.strictEqual(await m.locator('#moAccount').isVisible() || await m.locator('#acFind').isVisible(), false);
    await m.focus('#moTabSpend');
    await m.keyboard.press('ArrowRight');
    await m.locator('#moGroups .gp').getByRole('button', { name: 'Nouveau groupe' }).waitFor(); // le vrai onglet (public/app/groups.js)
    await snap(m, 'groupes');
    await m.keyboard.press('Home');
    assert.strictEqual(await m.locator('#moAccount').isVisible(), true);
    await m.context().close();

    // ---------- fenêtres plus étroites, sombre ----------
    await reset();
    for (const [w, h] of [[1920, 1080], [1280, 720], [1000, 700]]) {
      m = await open('dark', { width: w, height: h });
      m.who += '-' + w;
      await fits(m, 'largeur ' + w);
      await snap(m, '1-tout');
      await m.context().close();
    }
    // sans les deux autres onglets ni le mois : l'écran marche seul
    m = await open('dark', { sisters: false });
    m.who += '-seul';
    assert.deepStrictEqual([await m.locator('#moTabGroups').isVisible(), await m.locator('#moTabSpend').isVisible(), await m.locator('#acSum .ac-ink').isVisible()], [true, false, true]);
    await snap(m, '1-tout');
    await m.context().close();

    // ---------- Mes Dépenses injoignable : « pas vérifié », jamais « pas encore dans tes dépenses » ----------
    const { call } = srv.spending.client;
    srv.spending.client.call = async () => { throw new Error('Mes Dépenses ne répond pas.'); };
    srv.spending.rescan();
    srv.bankBox._forget?.();
    m = await open('light');
    m.who += '-muette';
    await until(m, () => document.querySelector('#spList [data-k="b:bar"]')?.dataset.state === 'unchecked');
    t = await m.innerText('#spendView');
    assert.match(t, /Pas vérifié/);
    assert.ok(!/Pas encore dans tes dépenses|Aucune autre/.test(t));
    assert.match(plain(await m.innerText('#spSay')).replace(/\s+/g, ' '), /^Mes Dépenses ne répond pas\. Réessayer/, 'son nom, une fois');
    assert.strictEqual(await m.locator('#spList .ac-add').count(), 0, 'rien à ajouter sans avoir vérifié');
    await row(m, 'bar').click();
    assert.match(await text(m, '#spSeen'), /Pas vérifié[\s\S]*Réessayer/);
    await snap(m, '1-tout');
    srv.spending.client.call = call;
    await m.click('#spSeen [data-sp-do=retry]');
    await state(m, 'bar', 'new');
    await m.context().close();

    // ---------- banque verrouillée ----------
    Object.assign(bank, { state: 'locked', fail: 'La banque est verrouillée.' });
    srv.bankBox._forget?.();
    m = await open('light');
    m.who += '-verrouillee';
    await m.locator('#spList').getByText('Ta banque attend ton mot de passe Cortex').waitFor();
    assert.strictEqual(await m.locator('#spList [data-k^="b:"]').count(), 0);
    await snap(m, '1-tout');
    await m.click('#spList [data-sp-do="bank"]'); // droit à la banque
    await m.locator('#prefsView').getByText('Mes Dépenses').first().waitFor();
    await m.context().close();

    // ---------- l'iPhone sans banque reliée : le bouton est là dès l'ouverture, sans passer par « ⋯ » ----------
    await reset();
    bank.fail = null; bank.state = 'unlinked';
    srv.bankBox._forget?.();
    m = await openPhone('dark', '#acList .c-void');
    m.who += '-sans-banque';
    await m.locator('#acList [data-ac-bank]').waitFor();
    assert.match(await m.innerText('#acList'), /Ton compte n'est pas relié\s+Relie ta banque pour voir tes opérations ici, jour par jour\.\s+Relier ma banque/);
    await snap(m, '1-tout');
    await m.tap('#acList [data-ac-bank]');
    await until(m, () => !document.querySelector('#bankBox').hidden);
    await m.context().close();
    // pas installée sur le serveur : rien de demandé qu'il ne puisse faire
    bank.state = 'absent';
    srv.bankBox._forget?.();
    m = await openPhone('light', '#acList .c-void');
    m.who += '-pas-installee';
    await until(m, () => /pas installée/.test(document.querySelector('#acList').textContent));
    assert.doesNotMatch(await m.innerText('#acList'), /Relie/);
    assert.strictEqual(await m.locator('#acList [data-ac-bank]').count(), 0);
    await snap(m, '1-tout');
    await m.context().close();

    // ---------- le téléphone ----------
    for (const scheme of ['light', 'dark']) {
      await reset();
      bank.fail = null; bank.state = 'ok';
      m = await openPhone(scheme);
      const line2 = (ref) => m.locator(`#acList [data-k="b:${ref}"]`);
      const add2 = (ref) => m.locator(`#acList [data-ac-add="b:${ref}"]`);
      const more = async (name) => { await m.click('#acPlus'); await m.locator('#acMoreList .act').filter({ hasText: name }).first().click(); };
      const show = async (k) => { if (!await m.isVisible('#acFilters')) await more('Filtrer'); await m.selectOption('#acFilters [data-ac-f=show]', k); };
      const is = (ref, want) => until(m, ([r, w]) => document.querySelector(`#acList [data-k="b:${r}"]`)?.dataset.state === w, [ref, want]);
      const shows = (ref) => until(m, (r) => !document.querySelector('#pendBox').hidden && document.querySelector('#spPile .sp-card')?.dataset.sp === r, ref);
      const back = async (ref, re) => {
        await until(m, () => document.querySelector('#pendBox').hidden && document.querySelector('#dadded.show'));
        assert.match(plain(await m.innerText('#dadded .added-tx')).replace(/\n+/g, ' '), re);
        assert.strictEqual(await m.evaluate(() => document.activeElement.dataset.k), 'b:' + ref, 'le focus est sur sa ligne');
        assert.ok(await line2(ref).evaluate((x) => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'et elle est à l\'écran');
      };
      const pendReal = async () => { await m.evaluate(() => Promise.all([pendLoad(), subsLoad()]).then(() => acDraw())); await until(m, () => !document.querySelector('#acList .rb-entry')); };
      const big = async (what) => {
        assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${m.who}, ${what} : rien ne déborde`);
        assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('#account button, #top button, #tabs button, #acSheet button, #acSheet a, #pendBox button')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && (r.height < 43.5 || r.right > innerWidth + 1); }).map((x) => x.textContent.trim() || x.id)), [], `${m.who}, ${what} : 44 px, dans l'écran`);
      };
      assert.deepStrictEqual(await m.$$eval('#tabs button', (l) => l.map((b) => b.textContent.trim())), ['Aujourd\'hui', 'Mails', 'Argent', 'Notes', 'Assistant']);
      assert.strictEqual(await m.getAttribute('#moneyTab', 'aria-current'), 'page');
      assert.match(plain(await m.innerText('#acHead')), new RegExp(`^Dépensé en [a-zéû]+\\s+321,00 €[\\s\\S]*Répondre aux ${ASKS} questions$`));
      assert.strictEqual(await m.locator('#acList .ac-add:visible').count(), 0, 'rien ne part d\'un toucher dans la liste entière');
      assert.strictEqual(await m.locator('#acList [data-k]').count(), 15);
      await big('tout');
      bank.waits = WAITS();
      await m.evaluate(() => pendLoad());
      assert.match(plain(await m.innerText('#acList > :first-child')), /^En cours\s+Le montant peut encore changer\.[\s\S]*Orvane\s+Aujourd'hui\s+−12,40 €/);
      assert.match(plain(await m.innerText('#acHead')), new RegExp(`321,00 €[\\s\\S]*aux ${ASKS} questions`), 'rien ne bouge');
      await big('en cours');
      await snap(m, 'en-cours');
      bank.waits = [];
      await m.evaluate(() => pendLoad());
      await until(m, () => !document.querySelector('#acList .ac-soon'));
      await snap(m, '1-tout');
      // tout ce qui peut être au-dessus de la liste, une ligne chacun : la première opération se lit sans défiler
      await m.evaluate(() => {
        pend.data.tri = { account: { connected: true }, lists: [], cards: [{ from: 'tricount', key: 'x:1', merchant: 'Gaz', desc: 'Gaz', category: 'Autre', note: '', amount: 20, date: '2026-12-01', mails: [], maybe: [] }, { from: 'tricount', key: 'x:2', merchant: 'Pain', desc: 'Pain', category: 'Autre', note: '', amount: 3, date: '2026-12-01', mails: [], maybe: [] }],
          categories: [{ name: 'Autre', icon: '', budget: null }], events: [], spent: {}, due: [{ key: 'due1', desc: 'Muziko', amount: 11.99, date: '2026-12-21', title: 'Coloc des Lilas' }], auto: null };
        subs.data = { connected: true, list: [{}], alerts: [{}], month: { total: 40.48, left: 12 } };
        acDraw();
      });
      assert.match(plain(await m.innerText('#acList')).replace(/\n+/g, ' '), /^Récurrentes, 40,48 € par mois 1 à voir À noter dans Tricount 1(?: |$)/); // les jours pas encore peints ne sont pas dans innerText
      assert.ok(await m.evaluate(() => {
        const low = document.querySelector('#tabs').getBoundingClientRect().top;
        const one = (s) => document.querySelector(s).getBoundingClientRect();
        return ['.rb-entry', '.ta-fold'].every((s) => one('#acList ' + s).height <= 48) && one('#acList .ac-ln .ac-t b').bottom < low && one('#acList .ac-ln .ac-amt').bottom < low;
      }), `${m.who} : la première opération est à l'écran`);
      await snap(m, '1b-haut');
      await m.click('#acList .ta-rest-of > summary');
      await m.waitForSelector('#acList .ta-fold [data-tri-add]');
      await big('Tricount déplié');
      await m.evaluate(() => { acDraw(); return document.querySelector('#acList .ta-rest-of').open; }).then((o) => assert.ok(o, 'déplié : il le reste'));
      await m.click('#acList .ta-rest-of > summary');
      // « Tricount et mails », dans « Plus » : la même file de questions, ouverte sur la première d'entre elles
      const seen = await m.evaluate(() => pend.data.tri);
      await m.route('**/api/tricount', (r) => r.fulfill({ json: seen }));
      await more('Tricount et mails');
      await until(m, (n) => !document.querySelector('#pendBox').hidden && new RegExp(`^Question \\d+ sur ${n}$`).test(document.querySelector('#spPile [data-n]').textContent) && /Gaz|Pain/.test(document.querySelector('#spPile .sp-card').textContent), ASKS + 2);
      await m.unroute('**/api/tricount');
      await m.click('#pendBack');
      await pendReal(m);
      // d'un toucher, sans quitter la liste
      let k = app.db.expenses.length;
      await show('add');
      await add2('orline').click();
      await add2('bar').click();
      await is('orline', 'there');
      await is('bar', 'there');
      assert.strictEqual(app.db.expenses.length, k + 2);
      assert.strictEqual(await m.isVisible('#pendBox'), false);
      // à décider : la carte par-dessus, et Retour ramène à la liste
      await add2('lina').click();
      await shows('lina');
      assert.strictEqual(await m.locator('#dadded.show').count(), 0, 'le bandeau d\'avant ne couvre pas la carte');
      assert.ok(await m.isVisible('#spPile [data-undo]'), '« Annuler » reste au-dessus de la carte');
      assert.match(plain(await m.innerText('#spPile .sp-card')), /^Tu l'ajoutes à tes dépenses \?\s+212,00 €[\s\S]*Pour le groupe « Gîte du printemps »/);
      await big('groupe');
      await snap(m, '2-groupe');
      // le clavier ouvert : « Reçu autrement » reste au-dessus de « Ignorer / Ajouter »
      const was = m.viewportSize();
      await until(m, () => !document.querySelector('#spPile .c-new'));
      await m.click('#spPile [data-got=open]');
      await m.waitForSelector('[data-got-typed]');
      await m.focus('[data-got-typed]');
      await m.setViewportSize({ width: was.width, height: 360 });
      await until(m, () => { const i = document.querySelector('[data-got-typed]').getBoundingClientRect(); return i.top > 0 && i.bottom <= document.querySelector('#spPile .sp-acts').getBoundingClientRect().top; });
      await snap(m, '2a-clavier');
      await m.setViewportSize(was);
      await m.click('#spPile [data-got=close]');
      await m.goBack();
      await until(m, () => document.querySelector('#pendBox').hidden);
      assert.strictEqual(await m.isVisible('#account'), true);
      await line2('lina').click();
      await shows('lina');
      await m.click('#spPile [data-sp-mypart]');
      // retour à cette ligne, pas à une autre question, et de quoi se reprendre
      await back('lina', /^Ajoutée Virement à Lina Dorval 212,00 € · ta part 53,00 € · Loisirs$/);
      await is('lina', 'there');
      assert.match(plain(await line2('lina').innerText()), /Ajoutée, Loisirs/);
      await big('ajoutée');
      await snap(m, '2b-ajoutee');
      assert.strictEqual(app.db.expenses.at(-1).myShare, 53);
      // déjà rangée : une feuille
      await line2('orline').click();
      await m.waitForSelector('#acSheet:not([hidden])');
      assert.match(plain(await m.innerText('#acSheetIn')), /Dans tes dépenses\s+Catégorie : Transport/);
      await big('déjà rangée');
      await snap(m, '3-deja-rangee');
      await m.keyboard.press('Escape');
      await until(m, () => document.querySelector('#acSheet').hidden);
      // le filtre refait ne garde qu'elles ; « Envoyer plusieurs » est dans « Plus », ou dans sa question
      await show('all');
      await show('add');
      assert.deepStrictEqual(await m.locator('#acList [data-k]').evaluateAll((l) => l.map((x) => x.dataset.k).sort()), ['b:evil', 'b:k1', 'b:k2', 'b:out', 'b:sub']);
      await big('à ajouter');
      await snap(m, '4-a-ajouter');
      await m.click('#acPlus');
      const many = m.locator('#acMoreList .act').filter({ hasText: 'Envoyer plusieurs' });
      if (await many.count()) await many.click(); else { await m.keyboard.press('Escape'); await m.click('#acHead [data-ac-ask]'); await m.click('#spPile [data-sl=add]'); }
      await m.waitForSelector('#batchBox:not([hidden]) .sb-row');
      await m.click('#batchBack');
      if (await m.isVisible('#pendBox')) await m.click('#pendBack');
      await m.click('#acFindX');
      // chercher
      await m.click('#find');
      await m.fill('#acFind', 'kerbo');
      assert.strictEqual(await m.locator('#acList [data-k]').count(), 2);
      await m.fill('#acFind', '');
      // les filtres sont avec la recherche : ce qui est montré, le mois, la catégorie
      await m.selectOption('#acFilters [data-ac-f=show]', 'income');
      assert.deepStrictEqual(await m.locator('#acList [data-k]').evaluateAll((l) => l.map((x) => x.dataset.k).sort()), ['b:in', 'b:pay', 'b:save']);
      await m.selectOption('#acFilters [data-ac-f=show]', 'all');
      await m.selectOption('#acFilters [data-ac-f=cat]', 'Transport');
      assert.match(plain(await m.innerText('#acList .ac-total')), /^1 opération, 7,80 € sortis$/);
      await big('filtres');
      await snap(m, '5-filtres');
      await m.click('#acFindX');
      assert.strictEqual(await m.locator('#acList [data-k]').count(), 15, 'refermée : tout revient');
      assert.strictEqual(await m.isVisible('#acFilters'), false);
      // la catégorie, sur la ligne
      await show('add');
      await m.click('#acList [data-ac-cat="b:sub"]');
      await m.selectOption('#acList [data-ac-pick="b:sub"]', 'Loisirs');
      await until(m, () => document.querySelector('#acList [data-ac-cat="b:sub"]')?.textContent.trim() === 'Loisirs');
      // l'argent venu d'un autre de ses comptes
      await show('income');
      await add2('in').click();
      await shows('in');
      assert.match(plain(await m.innerText('#spPile .sp-card')), /^C'est un virement entre tes comptes \?[\s\S]*Oui, entre mes comptes/);
      await big('entre ses comptes');
      await snap(m, '6-entre-mes-comptes');
      await m.click('#spPile [data-pile-act=inside]');
      await back('in', /^Notée/);
      assert.strictEqual(app.db.expenses.at(-1).category, INSIDE);
      await is('in', 'there');
      // « Relire »
      bank.more = [op('SORBIER', 6.2, ymd(0), { ref: 'sorbier' })];
      await show('all');
      await more('Relire mon compte');
      await is('sorbier', 'new');
      // les deux autres onglets
      await m.click('#acTabGroups');
      await m.locator('#acGroups .gp').getByRole('button', { name: 'Nouveau groupe' }).waitFor();
      await snap(m, 'groupes');
      await m.click('#acTabMine');
      // ＋ reste à portée, dans l'en-tête
      await m.click('#plus');
      await m.waitForSelector('#addBox:not([hidden])');
      await m.click('#addClose');
      // Mes Dépenses muette
      srv.spending.client.call = async () => { throw new Error('Mes Dépenses ne répond pas.'); };
      srv.spending.rescan();
      srv.bankBox._forget();
      await m.click('#today');
      await m.click('#moneyTab');
      await is('k1', 'unchecked');
      assert.ok(!/Pas encore dans tes dépenses|Aucune autre/.test(await m.innerText('#account')));
      await snap(m, '5-pas-verifie');
      await m.waitForSelector('#acSay [data-pend-retry]');
      srv.spending.client.call = call;
      await m.evaluate(() => document.querySelector('#acSay [data-pend-retry]')?.click()); // une relecture déjà en route a pu l'enlever
      await is('k1', 'new');
      // la banque verrouillée
      Object.assign(bank, { state: 'locked', fail: 'La banque est verrouillée.' });
      srv.bankBox._forget();
      await m.click('#today');
      await m.click('#moneyTab');
      await m.locator('#acList').getByText('Ta banque attend ton mot de passe Cortex').waitFor();
      await snap(m, '6-verrouillee');
      Object.assign(bank, { state: 'ok', fail: null });
      await m.context().close();
    }

    // ---------- le téléphone : un second appui, une réponse perdue ----------
    {
      await reset();
      m = await openPhone('light');
      await m.click('#acPlus');
      await m.locator('#acMoreList .act').filter({ hasText: 'Filtrer' }).click();
      await m.selectOption('#acFilters [data-ac-f=show]', 'add');
      const at2 = (ref) => m.locator(`#acList [data-ac-add="b:${ref}"]`);
      const now = () => m.evaluate(() => document.querySelector('#spPile .sp-card')?.dataset.sp || null);
      const mid = async (sel) => { const b = await m.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const MAIN = '#spPile .sp-acts button.main';
      let k = app.db.expenses.length;
      // la carte s'ouvre sous le doigt, puis « Mon compte » revient sous le doigt : trois appuis de suite, une seule dépense
      await at2('lina').tap();
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'lina');
      let spot = await mid(MAIN);
      await m.touchscreen.tap(...spot);
      await m.waitForTimeout(200);
      assert.deepStrictEqual([app.db.expenses.length, await now()], [k, 'lina'], 'l\'appui qui l\'ouvre ne l\'envoie pas');
      await m.waitForTimeout(700);
      spot = await mid(MAIN);
      await m.touchscreen.tap(...spot);
      await until(m, () => document.querySelector('#pendBox').hidden);
      await m.touchscreen.tap(...spot);
      await m.waitForTimeout(100);
      await m.touchscreen.tap(...spot);
      await m.waitForTimeout(900);
      assert.deepStrictEqual([app.db.expenses.length, await m.isVisible('#pendBox'), await m.isVisible('#account'), await m.isVisible('#dadded .added-undo')], [k + 1, false, true, true], 'ni une autre carte, ni un autre écran, ni « Annuler »');
      // « Annuler » : elle repart de Mes Dépenses, la ligne attend de nouveau
      await m.tap('#dadded .added-undo');
      await until(m, () => /Ajout annulé/.test(document.querySelector('#dadded').textContent) && document.querySelector('#acList [data-k="b:lina"]').dataset.state === 'new');
      assert.strictEqual(app.db.expenses.length, k);
      await snap(m, '8-annulee');
      await m.waitForTimeout(1200); // les listes relues
      assert.strictEqual(await m.locator('#acList [data-k="b:lina"]').getAttribute('data-state'), 'new');
      // la même, ajoutée de nouveau : une seule fois
      await at2('lina').tap();
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'lina' && !document.querySelector('.c-new'));
      await m.tap(MAIN);
      await until(m, () => document.querySelector('#pendBox').hidden);
      assert.strictEqual(app.db.expenses.length, k + 1);
      await m.waitForTimeout(750);
      await m.tap('#dadded .added-x');
      // « Ajouter » d'une ligne : le même bandeau
      await at2('bar').tap();
      await until(m, () => /Ajoutée/.test(document.querySelector('#dadded').textContent) && /Le Comptoir/.test(document.querySelector('#dadded').textContent));
      await m.tap('#dadded .added-undo');
      await until(m, () => document.querySelector('#acList [data-k="b:bar"]').dataset.state === 'new');
      assert.strictEqual(app.db.expenses.length, k + 1);
      await m.waitForTimeout(750);

      // l'envoi arrive, sa réponse se perd : dit, puis « ajoutée », et jamais une autre carte sous le doigt
      const lose = async (route) => { await route.fetch(); await route.abort(); };
      await m.route('**/api/bank-cards/send', lose, { times: 1 });
      k = app.db.expenses.length;
      await m.locator('#acList [data-k="b:k1"]').tap();
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'k1');
      await m.waitForTimeout(750);
      spot = await mid(MAIN);
      await m.touchscreen.tap(...spot);
      await until(m, () => /Kerbo : ajoutée/.test(document.querySelector('#spPile .c-card').textContent));
      assert.strictEqual(await now(), null, 'pas de carte suivante');
      await snap(m, '7-reponse-perdue');
      await m.touchscreen.tap(...spot); // il réessaie au même endroit
      await m.waitForTimeout(900);
      await m.touchscreen.tap(...spot);
      await m.waitForTimeout(300);
      assert.deepStrictEqual([app.db.expenses.length, await now()], [k + 1, null], 'réessayer n\'envoie pas une autre dépense');
      if (await m.isVisible('#spPile [data-pile-on]')) await m.tap('#spPile [data-pile-on]'); // l'un de ces appuis a pu être le sien
      await until(m, () => document.querySelector('#pendBox').hidden);
      // « Annuler » est là aussi quand la réponse s'est perdue
      await m.route('**/api/bank-cards/send', lose, { times: 1 });
      await m.locator('#acList [data-k="b:k2"]').tap();
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'k2');
      await m.waitForTimeout(750);
      await m.locator(MAIN).tap();
      await until(m, () => /Kerbo : ajoutée/.test(document.querySelector('#spPile .c-card').textContent) || /Ajoutée/.test(document.querySelector('#dadded').textContent));
      assert.strictEqual(app.db.expenses.length, k + 2);
      await snap(m, '7b-perdue-annuler');
      await m.tap(await m.isVisible('#dadded .added-undo') ? '#dadded .added-undo' : '#spPile [data-undo]');
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'k2' || document.querySelector('#acList [data-k="b:k2"]')?.dataset.state === 'new');
      assert.strictEqual(app.db.expenses.length, k + 1, 'retirée de Mes Dépenses');
      await snap(m, '7c-annulee');
      if (await m.isVisible('#pendBox')) await m.goBack();
      await until(m, () => document.querySelector('#pendBox').hidden);
      // la même chose depuis « Ajouter » d'une ligne
      await m.route('**/api/bank-cards/send', lose, { times: 1 });
      await at2('orline').tap();
      await until(m, () => document.querySelector('#acList [data-k="b:orline"]').dataset.state === 'there');
      await m.waitForTimeout(1200);
      assert.strictEqual(app.db.expenses.length, k + 2);
      if (await m.isVisible('#pendBox')) assert.match(await m.innerText('#spPile .c-card'), /Orline : ajoutée/);
      await m.context().close();
    }

    // ---------- payée pour quelqu'un d'autre : aucune question, mais elle se lit, et s'ajoute quand même ----------
    for (const scheme of ['light', 'dark']) for (const phone of [false, true]) {
      const w = world();
      await reset({ ops: [GIFT, ...w.ops.filter((o) => o.ref === 'bar')], expenses: [] });
      srv.bankBox.hintFor = forZoe;
      m = await (phone ? openPhone(scheme) : open(scheme));
      const at3 = (sel) => m.locator(`${phone ? '#acList' : '#spList'} ${sel}`);
      assert.match(plain(await at3('[data-k="b:gift"]').innerText()).replace(/\s+/g, ' '), /La Belle Histoire Payé pour Zoé −26,00 €$/i);
      assert.deepStrictEqual([await at3('[data-ac-add="b:gift"]').count(), await at3('[data-ac-add="b:bar"]').count()], [0, 1], 'rien à répondre pour elle');
      await snap(m, '8-pour-zoe');
      await at3('[data-k="b:gift"]').click();
      const seen = m.locator('[data-ac-seen="gift"]');
      assert.match(plain(await seen.innerText()), /Payé pour Zoé[\s\S]*« Livre », dans le Tricount « Anniversaire »[\s\S]*sorti de ton compte[\s\S]*ta part est de 0 €/);
      await m.waitForTimeout(300);
      await snap(m, '8b-pour-zoe-ouverte');
      await seen.locator('[data-ac-do="again"]').click();
      await until(m, () => document.querySelector('#spPile .sp-card')?.dataset.sp === 'gift');
      assert.strictEqual(app.db.expenses.length, 0, 'sa carte seulement : rien n\'est parti');
      await m.context().close();
    }

    // ---------- téléphone, texte agrandi (260 px) : rien ne sort de sa carte, l'état d'une ligne se lit, l'onglet choisi se voit ----------
    await reset({ expenses: [] });
    m = await openPhone('light');
    await m.setViewportSize({ width: 260, height: 563 });
    assert.deepStrictEqual(await m.evaluate(() => {
      const bad = [];
      const card = document.querySelector('#acHead .ac-ink').getBoundingClientRect();
      for (const b of document.querySelectorAll('#acHead .ac-ink button')) if (b.getBoundingClientRect().right > card.right) bad.push('sort de la carte : ' + b.innerText);
      for (const s of document.querySelectorAll('#acList .has-act .ac-t small')) if (s.offsetHeight > 45) bad.push(`${s.offsetHeight} px de haut : ${s.innerText}`);
      return bad;
    }), []);
    await m.click('#acTabSpend');
    await m.evaluate(() => document.querySelector('#acTabs [data-mo="groups"]').click());
    const seenTab = await m.$eval('#acTabs [aria-selected="true"]', (b) => { const r = b.getBoundingClientRect(); return [b.dataset.mo, r.left >= 0 && r.right <= window.innerWidth]; });
    assert.deepStrictEqual(seenTab, ['groups', true]);
    await m.context().close();

    // ---------- 200 opérations, 3 000 dépenses : sans attendre ----------
    const many = Array.from({ length: 200 }, (_, i) => op(['TEPAL', 'KERBO', 'ORLINE', 'NAVIO'][i % 4], 5 + i / 10, ymd(i % 60), { ref: 'm' + i }));
    await reset({ ops: many, expenses: Array.from({ length: 3000 }, (_, i) => ({ id: 'x' + i, desc: 'Vieux', note: '', amount: 500 + i / 100, category: 'Autre', date: ymd(100 + i % 300), myShare: null, sharedWith: '' })) });
    m = await open('light');
    m.who += '-200';
    await until(m, () => document.querySelectorAll('#spList [data-k]').length === 200);
    const ms = await m.evaluate(() => { const rows = document.querySelectorAll('#spList [data-k]'); const t0 = performance.now(); for (let i = 0; i < 10; i++) { rows[i * 15].isConnected ? rows[i * 15].click() : document.querySelectorAll('#spList [data-k]')[i * 15].click(); void document.body.offsetHeight; } return (performance.now() - t0) / 10; });
    console.log(`   200 opérations : ${Math.round(ms)} ms par clic`);
    assert.ok(ms < 150, `un clic sur une ligne : ${Math.round(ms)} ms`);
    await snap(m, '1-tout');
    await m.context().close();
    assert.deepStrictEqual(errors, []);
    console.log('mon compte : OK');
  } finally { await browser.close(); srv.close(); srv.server.closeAllConnections?.(); app.server.close(); app.server.closeAllConnections(); }
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
