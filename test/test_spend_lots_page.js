// « À ranger d'un coup » (public/spend-lots.js) : Argent du PC et « À valider » du téléphone, clair et sombre. Chaque lot est une question
// de la pile, dans leur ordre ; un seul nombre partout ; une ligne décochée, un seul clic, « Annuler » ; relier attend, s'annule, puis se dit ; une paire douteuse ; « Déjà
// rangé » ; « Envoyer plusieurs » attend aussi ; réponse perdue ; deux écrans ; clavier. Fausse banque, faux Mes Dépenses, faux
// Tricount, tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, window, innerWidth, requestAnimationFrame, goScreen, acLook, acRows, spendTab, spendLots, spendPile, pend, pendGo, pendLoad, pendLots, pendPiles, openPending, spendGo, spendReload, spendItems, spendState -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'lots-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ');
const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SHOPS = [['tepal', 'Tepal', 'Alimentation'], ['velta', 'Velta', 'Autre'], ['roxy', 'Cinéma Roxy', 'Loisirs'], ['lunor', 'Lunor', 'Loisirs'], ['comptoir', 'Le Comptoir', 'Loisirs'], ['cafe', 'Café Bleu', 'Loisirs']];
const EVIL = '<img src=x onerror="window.piege=1">';
function world() {
  const spent = (id, desc, amount, ago, more = {}) => ({ id, desc, note: '', amount, category: 'Loisirs', date: ymd(ago), myShare: null, sharedWith: '', bankDate: null, ...more });
  const shared = (uuid, desc, amount, ago) => ({ key: 'L:' + uuid, desc, date: ymd(ago), amount, currency: 'EUR', local: null, kind: 'expense', coherent: true, category: '', payer: 'me', shares: { me: amount / 2, bob: amount / 2 }, active: true });
  const noted = Array.from({ length: 24 }, (_, i) => op(['TEPAL', 'VELTA', 'ROXY'][i % 3], 11 + i * 1.3, ymd(3 + i * 2)));
  return {
    ops: [...noted, op('CAFE BLEU', 2.5, ymd(6)), op('CAFE BLEU', 2.5, ymd(6)), ...[7.9, 14.2, 31.5, 9.4, 22.8].map((a, i) => op('LUNOR', a, ymd(2 + i))), op('COMPTOIR', 44, ymd(4)), op('SARL DUPIN', 63.1, ymd(5)), op('TEPAL', 1.05, ymd(80))],
    shops: SHOPS.map(([word, name, category]) => ({ word, name, category })),
    expenses: [...noted.map((o, i) => spent('n' + i, SHOPS[i % 3][1], -o.amount, 3 + i * 2)), spent('c', 'Café Bleu', 2.5, 6), spent('x', 'Tepal', 1.05, 80),
      spent('k0', 'Location canoë', 96, 9), spent('k1', 'Pizzas', 41, 10, { myShare: 20.5 }), spent('k2', 'Péage', 18.6, 11), ...Array.from({ length: 38 }, (_, i) => spent('o' + i, 'Avant', 200 + i, 100 + i))],
    tri: [shared('k0', 'Location canoë', 96, 9), shared('k1', 'Pizzas ' + EVIL, 41, 10), shared('k2', 'Péage', 18.6, 11), shared('t', 'Le Comptoir', 44, 4), shared('o1', 'Courses du gîte', 88, 90), shared('o2', 'Essence', 52, 95)],
  };
}

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('lots, écrans : sautés (pas de Chromium) OK');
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
  let tri = [];
  Object.assign(srv.groups.tricount, { status: () => ({ lists: [{ id: 'L', title: 'Gîte', me: 'me', members: [{ uuid: 'me', name: 'Moi' }, { uuid: 'bob', name: 'Bob' }], count: tri.length }] }), entries: () => tri, refreshDue: async () => 0 });
  const reset = async () => {
    const w = world();
    tri = w.tri;
    bank.list = w.ops;
    await srv.bankBox.linked;
    await srv.spendBatch.done;
    if (srv.spendBatch.status().items.length) srv.spendBatch.seen();
    Object.assign(app.db, { expenses: w.expenses, shops: w.shops, refs: {}, fail: null, links: 0, seen: [] });
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {}, back: {} });
    Object.assign(srv.tricountCards, { marks: {}, back: {} });
    Object.assign(srv.bankBox, { state: { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {} }, linking: null, linkWaitMs: 60e3 });
    srv.spendLots.state = { runs: [], behind: {}, no: {} };
    Object.assign(srv.spendBatch, { gapMs: 5, delayMs: 60e3 });
    srv.bankBox._forget();
    await srv.spending.list({ fresh: true });
    await srv.bankBox.list({ fresh: true });
  };
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(200); await m.screenshot({ path: path.join(shots, `lots-${m.who}-${name}.png`) }); } };
  async function open(phone, scheme) {
    const ctx = await browser.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }), colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    Object.assign(m, { phone, who: `${phone ? 'telephone' : 'pc'}-${scheme === 'light' ? 'clair' : 'sombre'}`, box: phone ? '#pendLots' : '#spLots' });
    // connexion lente : les cartes de la banque, les premières de la pile, arrivent en dernier ; elle s'ouvre quand même sur « 1 sur N »
    await m.route('**/api/bank-cards*', async (r) => { const out = await r.fetch(); await new Promise((ok) => { setTimeout(ok, 600); }); await r.fulfill({ response: out }); });
    await m.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    if (phone) await m.click('[data-pend]');
    else await m.waitForFunction(() => { const v = document.querySelector('#spendView'); if (v.classList.contains('hidden')) goScreen('spend'); return !v.classList.contains('hidden') && document.querySelector('#spPile .c-card'); }, null, { polling: 150 });
    await m.waitForSelector('#spPile .c-card');
    await m.unrouteAll({ behavior: 'wait' });
    return m;
  }
  // les questions qui sont des lots, puis ce que « Plus » garde sans rien demander
  const lots = (m) => m.evaluate((phone) => { const l = phone ? pendLots() : spendLots(); return [...l.asks().map((x) => [x.lot, x.n]), ...l.rest().map((x) => [x.id, x.n])]; }, m.phone);
  const count = (m) => m.evaluate(() => Number(/^Question \d+ sur (\d+)$/.exec(document.querySelector('#spPile [data-n]')?.textContent || '')?.[1] || 0));
  const badge = async () => (await (await fetch(srv.url + '/api/pending')).json()).total;
  /** Un seul nombre : la pile, la pastille (ou la sorte, au téléphone, qui n'en a qu'une) et le serveur */
  const agree = async (m, n) => {
    await m.waitForFunction((k) => (/ sur (\d+)$/.exec(document.querySelector('#spPile [data-n]')?.textContent || '')?.[1] || '0') === String(k), n).catch(async () => { throw new Error(`${m.who} : ${n} attendues, la pile dit « ${await m.innerText('#spPile [data-n]')} »`); });
    if (!m.phone) assert.strictEqual(Number(/\d+/.exec(await m.innerText('#btnPending'))[0]), n, 'la pastille');
    assert.strictEqual(await badge(), n, 'le serveur');
  };
  // redemandée tant qu'elle n'est pas là : après un geste, une question revient dans la pile avec la liste relue
  const go = (m, key) => m.waitForFunction(([k, phone]) => { const p = phone ? pendPiles().spend : spendPile(); if (p.key() !== k) p.go(k); return p.key() === k; }, [key, m.phone], { polling: 50 });
  const plus = async (m, name) => {
    if (m.phone && await m.isVisible('#pendBox')) await m.click('#pendBack');
    if (m.phone && !await m.isVisible('#account')) await m.click('#moneyTab');
    await m.click('#acPlus');
    await m.locator(m.phone ? '#acMoreList .act' : '#frameMenu [role=menuitem]').filter({ hasText: name }).first().click();
  };
  const until = (m, sel, re) => m.waitForFunction(([s, src]) => new RegExp(src).test((document.querySelector(s)?.innerText || '').replace(/[\u00a0\u202f]/g, ' ')), [sel, re.source]);
  const REST = { old: 'Trop vieux pour servir', done: 'Déjà rangé', pairs: 'Des liens à vérifier' };
  const enter = async (m, id) => {
    if (REST[id]) await plus(m, REST[id]); else { await go(m, 'l:' + id); await m.click(`#spPile [data-sl="${id}"]`); }
    await m.waitForSelector('.sl-in :is(.sl-item, .c-void, .sl-pair)');
  };
  const fits = async (m, what) => {
    assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${m.who}, ${what} : rien ne déborde`);
    assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('.sl *, .sl-in *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && !x.closest('.c-sr') && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName).slice(0, 5)), [], `${m.who}, ${what} : rien ne sort de l'écran`);
    if (m.phone) assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('.sl button, #lotBox button, .sl-in label')].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent)), [], `${m.who}, ${what} : 44 px`);
  };
  const ALL = [['known', 3], ['link', 25], ['twice', 1], ['add', 5], ['old', 2]];

  async function tour(phone, scheme) {
    await reset();
    const m = await open(phone, scheme);
    const { box } = m;
    // le plus sûr d'abord, une question par lot, puis les cartes ; le trop vieux ne demande rien
    assert.deepStrictEqual((await lots(m)).slice(0, 5), ALL, m.who);
    assert.match(plain(await m.innerText('#spPile .sl-ask')), /^3 achats sont déjà notés\. Ranger leurs cartes \? 155,60 € Location canoë, Pizzas .*, Péage Relire les 3$|^3 achats sont déjà notés\. Ranger leurs cartes \? .*Relire les 3$/);
    const asks = await count(m);
    assert.ok(asks > 4, 'des cartes derrière les lots');
    await agree(m, asks);
    assert.strictEqual(await m.evaluate(() => window.piege), undefined);
    await fits(m, 'les lots');
    await snap(m, '1-lots');

    if (!phone) {
      // une opération déjà rangée à droite : son bouton dit le nombre de la pile, et « Cortex hésite » montre une question
      const kept = await m.evaluate(() => { const r = acRows().find((x) => x.state === 'there'); acLook('b:' + r.ref); return r.ref; });
      assert.ok(kept);
      assert.strictEqual(await m.innerText('#spSeen [data-ac-do=back]'), `Voir les ${asks} questions`);
      await m.click('#spSeen [data-ac-do=back]');
      await m.waitForFunction(() => document.querySelector('#spSeen').classList.contains('hidden'));
      assert.ok(await m.isVisible('#spPile .c-card'));
      // un filtre de la liste ne change ni les questions ni leur nombre
      await m.evaluate(() => spendTab('else'));
      await agree(m, asks);
      await m.evaluate(() => spendTab('all'));
      await agree(m, asks);
    }

    // déjà dans tes dépenses : une ligne décochée au clavier, un seul clic, « Annuler »
    await go(m, 'l:known');
    await m.waitForFunction(() => !document.querySelector('.c-new'));
    await m.focus('#spPile [data-sl="known"]');
    await m.keyboard.press('Enter');
    await m.waitForSelector('.sl-in .sl-item');
    assert.strictEqual(await m.locator('.sl-in input:checked').count(), 3, 'tout est coché');
    assert.match(plain(await m.innerText('.sl-in')), /déjà ta dépense « Location canoë »/);
    assert.match(plain(await m.innerText('.sl-tell')), /sont déjà dans Mes Dépenses.*Rien n'est ajouté, changé ni effacé.*Par exemple : « (Location canoë|Pizzas .*|Péage) », [\d,]+ €, vu dans Tricount/);
    // notée au prix entier : dit sur sa ligne, avant de ranger ; une question viendra après
    assert.strictEqual(plain(await m.innerText('.sl-item:has-text("Location canoë") .sb-why')), 'Notée au prix entier. Ta part dans Tricount : 48,00 €.');
    assert.strictEqual(await m.locator('.sl-item:has-text("Pizzas") .sb-why').count(), 0);
    assert.match(await m.innerText('.sl-in'), /une carte te proposera de corriger ta part/);
    await fits(m, 'un lot');
    await snap(m, '2-deja-la');
    assert.strictEqual(await m.innerText('[data-sl-go]'), 'Ranger 3 cartes');
    // un second appui au même endroit que « 3 déjà dans tes dépenses » : rien n'est rangé sans être lu
    await m.evaluate(() => document.querySelector('[data-sl-go]').click());
    assert.strictEqual(await m.innerText('[data-sl-go]'), 'Ranger 3 cartes');
    await m.waitForFunction(() => !document.querySelector('.c-new'));
    await m.focus('.sl-item:has-text("Péage") input');
    await m.keyboard.press('Space');
    assert.strictEqual(await m.innerText('[data-sl-go]'), 'Ranger 2 cartes');
    assert.strictEqual(await m.innerText('[data-sl-tick]'), 'Tout cocher');
    await m.focus('[data-sl-go]');
    await m.keyboard.press('Enter');
    await until(m, `${box} .sl-said`, /2 rangées\./);
    assert.strictEqual(await m.evaluate(() => document.activeElement.className), 'sl-said', 'le clavier reste là où ça se dit');
    assert.ok(!(await lots(m)).some(([id]) => id === 'known'), 'décochée : elle a sa carte');
    await agree(m, asks - 1 + 2); // le lot répondu ; Péage, et la part du canoë
    await m.click(`${box} [data-sl-undo-last]`);
    await until(m, `${box} .sl-said`, /2 remises\./);
    await until(m, '#spPile', /2 achats sont déjà notés|sur/);
    await m.waitForFunction((p) => (p ? pendLots() : spendLots()).asks()[0]?.lot === 'known', phone);
    assert.deepStrictEqual((await lots(m))[0], ['known', 2]);

    // relier : rien avant dix secondes, « Annuler », puis tout d'un clic ; Mes Dépenses n'a ni ajout ni changement
    const before = JSON.stringify(app.db.expenses.map((e) => [e.id, e.desc, e.amount, e.date, e.category]));
    await enter(m, 'link');
    assert.ok(!(await m.innerText('.sl-in')).includes('..'));
    assert.match(await m.innerText('.sl-in'), /25 lignes[\s\S]*Cortex hésite[\s\S]*2 paiements au même prix/);
    // se comprend sans aide : déjà notées, rien d'ajouté ni payé, à quoi ça sert, et la première ligne en exemple
    const tell = plain(await m.innerText('.sl-tell'));
    for (const re of [/sont déjà notées/, /Rien n'est ajouté, rien n'est payé, ton total ne change pas/, /quel paiement de ta banque va avec/, /plus jamais proposés, donc pas de doublon/, /dix secondes pour annuler/]) assert.match(tell, re);
    const [one1, sum1] = await m.evaluate(() => [document.querySelector('.sl-item b').innerText, document.querySelector('.sl-item .sp-amt').innerText]);
    assert.match(tell, new RegExp(`Par exemple : le paiement « ${one1} » de ${plain(sum1)}, le .* va avec ta dépense « `));
    assert.match(await m.innerText('[data-sl-go]'), /^Relier 25 dépenses à leur paiement$/);
    await fits(m, 'relier');
    await snap(m, '3-relier');
    await m.click('[data-sl-go]');
    await until(m, `${box} .sl-run`, /25 dépenses à relier, départ dans \d+ s/);
    await fits(m, 'l\'attente');
    await snap(m, '4-attente');
    await m.click(`${box} [data-sl-stop]`);
    await until(m, `${box} .sl-run`, /Annulé : rien n'est relié/);
    assert.strictEqual(app.db.links, 0);
    srv.bankBox.linkWaitMs = 0;
    await enter(m, 'link');
    await m.click('[data-sl-go]');
    await until(m, `${box} .sl-run`, /25 dépenses reliées à leur paiement\. Rien n'a été ajouté/);
    assert.strictEqual(app.db.links, 25);
    assert.strictEqual(JSON.stringify(app.db.expenses.map((e) => [e.id, e.desc, e.amount, e.date, e.category])), before);
    // la paire douteuse, seule : « Ce n'est pas la même » rend une carte
    await m.waitForFunction((p) => { const l = p ? pendLots() : spendLots(); return l.rest().some((x) => x.id === 'link') && !l.asks().some((x) => x.lot === 'link'); }, phone);
    await enter(m, 'pairs');
    await m.click('[data-sl-apart]');
    await m.waitForFunction((p) => !(p ? pendLots() : spendLots()).rest().some((x) => x.id === 'link'), phone);
    if (phone) { if (await m.isVisible('#lotBox')) await m.click('#lotBack'); await m.evaluate(() => openPending({ money: true })); }
    assert.strictEqual(app.db.links, 25);

    // les doublons et le trop vieux ; « Déjà rangé » les rend un par un
    await enter(m, 'twice');
    assert.match(plain(await m.innerText('.sl-in')), /Par exemple : « .*omptoir », .*44,00.€, vu à ta banque, est le même achat que « Le Comptoir », vu dans Tricount/);
    await m.click('[data-sl-go]');
    await until(m, `${box} .sl-said`, /1 rangée\./);
    // la ligne de la banque dit à quoi elle est rattachée
    const twin = await m.evaluate(async () => { const { rows } = await (await fetch('/api/bank-cards')).json(); return rows.find((r) => r.why === 'twice'); });
    assert.strictEqual(twin?.twin, 'Le Comptoir');
    if (!phone) {
      await until(m, `#spList [data-k="b:${twin.ref}"]`, /Même achat que « Le Comptoir », dans Tricount/);
      await m.click(`#spList [data-k="b:${twin.ref}"]`);
      await until(m, '#spSeen', /réponds sur la carte de Tricount/);
      await snap(m, '5-meme-achat');
    }
    await enter(m, 'old');
    await m.click('[data-sl-go]');
    await until(m, `${phone ? '#acLots' : box} .sl-said`, /2 rangées\./);
    await m.waitForFunction((p) => { const x = (p ? pendLots() : spendLots()).rest().at(-1); return x?.id === 'done' && x.n === 3; }, phone); // une fois la liste relue
    await enter(m, 'done');
    assert.match(plain(await m.innerText('.sl-in')), /38 dépenses datent d'avant le .* Ta banque ne remonte pas si loin : rien à faire\./);
    await fits(m, 'déjà rangé');
    await snap(m, '5-deja-range');
    await m.click('.sl-item:has-text("Essence") [data-sl-undo]');
    await m.waitForFunction(() => !/Essence/.test(document.querySelector('.sl-in').innerText));
    await m.click(phone ? '#lotBack' : '#spLotBack');
    assert.strictEqual(app.db.seen.filter((x) => x.method === 'POST' && x.url === '/api/expenses').length, 0, 'rien n\'est parti');

    // à ajouter : « Envoyer plusieurs », qui attend aussi ; annulé, rien n'est parti
    const had = app.db.expenses.length;
    if (phone) await m.evaluate(() => openPending({ money: true })); else await m.click('#spSeen [data-ac-do=back]'); // la ligne regardée tout à l'heure
    await go(m, 'l:add');
    await m.click('#spPile [data-sl="add"]');
    await m.waitForSelector('.sb-row');
    await m.click('[data-sb-send]');
    await until(m, '.sb-prog:not([hidden])', /Départ dans \d+ s/);
    await m.waitForTimeout(850); // un double appui n'annule pas
    assert.strictEqual(await m.innerText('[data-sb-stop]'), 'Annuler');
    await snap(m, '6-depart');
    await m.click('[data-sb-stop]');
    await until(m, '.sb-report', /Annulé : rien n'est parti/);
    assert.strictEqual(app.db.expenses.length, had);
    srv.spendBatch.delayMs = 0;
    await m.click('[data-sb-seen]');
    await m.click('[data-sb-send]');
    await until(m, '.sb-report', /5 envoyées/);
    assert.strictEqual(app.db.expenses.length, had + 5);
    await m.context().close();
  }

  try {
    await Promise.resolve();
    for (const phone of [false, true]) for (const scheme of ['light', 'dark']) await tour(phone, scheme);

    // ---------- téléphone : « Ajouter » n'est là qu'avec le nom et le montant de sa carte ----------
    await reset();
    const one = await open(true, 'light');
    const firstCard = () => one.evaluate(() => { const p = pendPiles().spend; p.go('l:' + pendLots().asks().at(-1).lot); p.next(); });
    await firstCard();
    await one.waitForSelector('#spPile .sp-card');
    const bar = () => one.evaluate(() => {
      const scr = document.querySelector('#pendBox .scr');
      const box = scr.getBoundingClientRect();
      const acts = document.querySelector('#spPile .sp-acts');
      const r = document.querySelector('#spPile [data-main]').getBoundingClientRect();
      const seen = (x) => { const a = x.getBoundingClientRect(); return a.top >= box.top - 1 && a.bottom <= Math.min(box.bottom, acts.getBoundingClientRect().top) + 1; };
      return { there: r.top < box.bottom && r.bottom > box.top, card: [...document.querySelectorAll('#spPile :is(.sp-name, .c-amount)')].every(seen), of: acts.dataset.of || '', top: scr.scrollTop, name: document.querySelector('#spPile .sp-name').textContent, amount: document.querySelector('#spPile .c-amount').textContent };
    });
    const safe = async (what) => { const b = await bar(); assert.ok(!b.there || b.card || (b.of.includes(b.name) && b.of.includes(b.amount)), `${what} : ${JSON.stringify(b)}`); return b; };
    await safe('à l\'arrivée');
    await snap(one, 'pile-1-arrivee');
    for (let y = 0, shown = 0; ; y += 40) {
      const at0 = await one.evaluate(async (v) => { const s = document.querySelector('#pendBox .scr'); s.scrollTop = v; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return s.scrollTop; }, y);
      const b = await safe(`défilé de ${y}`);
      if (b.there) shown++;
      if (at0 < y) { assert.ok(shown, 'en défilant, « Ajouter » arrive'); break; }
    }
    await snap(one, 'pile-2-bas');
    // une réponse, ou la flèche : la carte suivante est en vue
    await one.click('#spPile [data-next]');
    let b1 = await safe('la suivante');
    assert.ok(b1.card && b1.there, 'son nom, son montant et son bouton : ' + JSON.stringify(b1));
    await one.waitForFunction(() => !document.querySelector('.c-new'));
    await one.click('#spPile [data-skip]');
    await one.waitForFunction((n) => document.querySelector('#spPile .sp-name')?.textContent !== n || document.querySelector('#spPile [data-said]').textContent, b1.name);
    await one.waitForFunction(() => !document.querySelector('#spPile [aria-busy]'));
    b1 = await safe('après une réponse');
    assert.ok(b1.card && b1.there, JSON.stringify(b1));
    await snap(one, 'pile-3-suivante');
    // refermée, rouverte : la question où l'on était, son haut en vue
    const was = await one.innerText('#spPile [data-n]');
    await one.click('#pendBack');
    await one.click('[data-pend]');
    await one.waitForSelector('#spPile .sp-card');
    assert.strictEqual(await one.innerText('#spPile [data-n]'), was);
    await safe('rouverte');
    assert.strictEqual(await one.evaluate(() => document.querySelector('#pendBox .scr').scrollTop), 0);
    await one.context().close();

    // ---------- plus un seul lot : la question reste ; un tri illisible se dit ----------
    for (const phone of [false, true]) {
      await reset();
      const m = await open(phone, phone ? 'dark' : 'light');
      tri = [];
      app.db.expenses = app.db.expenses.filter((e) => /^o/.test(e.id));
      bank.list = [op('SARL DUPIN', 63.1, ymd(5), { ref: 'seul1' })];
      srv.bankBox.state.marks = {};
      srv.bankBox._forget();
      await srv.spending.list({ fresh: true });
      await m.reload({ waitUntil: 'load' });
      if (phone) await m.click('[data-pend]'); else await m.waitForFunction(() => { if (document.querySelector('#spendView').classList.contains('hidden')) goScreen('spend'); return document.querySelector('#spPile .c-card'); }, null, { polling: 150 });
      await m.waitForSelector('#spPile .sp-card');
      assert.deepStrictEqual(await m.evaluate((p) => (p ? pendLots() : spendLots()).asks(), phone), [], `${m.who} : aucun lot`);
      await agree(m, 1);
      assert.strictEqual(await m.innerText(m.box), '', 'rien à dire au-dessus');
      await fits(m, 'une question');
      await snap(m, '7-une-question');
      // illisible : dit, avec « Réessayer » ; les cartes restent
      await m.route('**/api/spending/lots', (r) => r.fulfill({ status: 500, json: { error: 'x' } }));
      await m.reload({ waitUntil: 'load' });
      if (phone) await m.click('[data-pend]'); else await m.waitForFunction(() => { if (document.querySelector('#spendView').classList.contains('hidden')) goScreen('spend'); return document.querySelector('#spLots .sl-bad'); }, null, { polling: 150 });
      await until(m, m.box, /Cortex n'arrive pas à trier tes cartes\. Elles sont toutes là, une par une\. Rien n'est perdu\./);
      await m.waitForSelector('#spPile .sp-card');
      await fits(m, 'illisible');
      await snap(m, '8-illisible');
      await m.unrouteAll({ behavior: 'wait' });
      await m.click(`${m.box} [data-sl-retry]`);
      await m.waitForFunction((s) => !document.querySelector(s + ' .sl-bad'), m.box);
      await m.context().close();
    }

    // ---------- deux écrans ; la réponse du clic perdue ; Échap ----------
    await reset();
    const pc = await open(false, 'light');
    const tel = await open(true, 'light');
    await enter(pc, 'known');
    await pc.keyboard.press('Escape');
    assert.strictEqual(await pc.evaluate(() => document.activeElement.dataset.sl), 'known', 'Échap : retour à sa ligne');
    await enter(pc, 'known');
    await enter(tel, 'known');
    let lost = 0;
    const ids = [];
    await tel.route('**/api/spending/lots/apply', async (r) => { ids.push(r.request().postDataJSON().id); if (!lost++) { await r.fetch(); await r.abort(); } else await r.continue(); });
    await tel.click('[data-sl-go]');
    await tel.waitForFunction(() => /rien ne se fera deux fois/.test(document.querySelector('#lotIn .sb-live').textContent) || document.querySelector('#lotBox').hidden);
    assert.strictEqual(ids.length, 1);
    await pc.waitForFunction(() => !document.querySelector('#moAccount').classList.contains('lotting'), null); // rangé ailleurs : le lot ouvert ici se ferme
    assert.strictEqual(srv.spendLots.state.runs.length, 1);
    assert.strictEqual(srv.spendLots.state.runs[0].keys.length, 3);
    // une carte commencée reste sous les doigts, même quand un autre achat fait naître un lot
    await tel.unroute('**/api/spending/lots/apply');
    for (const m of [pc, tel]) {
      await reset();
      const all = bank.list;
      const lunor = all.filter((o) => /LUNOR/.test(o.label));
      bank.list = all.filter((o) => !lunor.slice(1).includes(o));
      srv.bankBox._forget();
      await srv.bankBox.list({ fresh: true });
      await m.reload({ waitUntil: 'load' });
      if (m.phone) await m.click('[data-pend]'); else await m.waitForFunction(() => { if (document.querySelector('#spendView').classList.contains('hidden')) goScreen('spend'); return document.querySelector('#spPile .c-card'); }, null, { polling: 150 });
      const has = (id, want) => m.waitForFunction(([k, w, p]) => { const l = p ? pendLots() : spendLots(); return l.known() && l.has(k) === w; }, [id, want, m.phone]);
      await has('known', true);
      await has('add', false); // une seule prête : sa carte
      const pick = (k) => m.evaluate(([key, phone]) => (phone ? pendGo(key) : spendGo(key)), [k, m.phone]);
      await pick('b:' + lunor[0].ref);
      await m.evaluate((phone) => { if (phone) pend.pick = null; else spendState.pick = null; }, m.phone);
      const said = m.locator('#spPile [name=said]');
      await said.fill('un cadeau pour Zoé');
      bank.list = all;
      srv.bankBox._forget();
      await m.evaluate((phone) => (phone ? pendLoad(true) : spendReload({ fresh: true })), m.phone);
      await has('add', true);
      assert.deepStrictEqual([await m.innerText('#spPile .sp-name'), await said.inputValue()], ['Lunor', 'un cadeau pour Zoé'], m.who);
    }
    // la liste en lots ne se lit pas : toutes les cartes, comme avant
    await tel.context().close();
    const alone = await open(false, 'dark');
    const shown = () => Number(/\d+$/.exec(document.querySelector('#spPile [data-n]')?.textContent)?.[0] || 0);
    const asked = await alone.evaluate(shown); // avec les lots : seulement les questions
    await alone.route('**/api/spending/lots', (r) => r.abort());
    await alone.reload({ waitUntil: 'load' });
    await alone.waitForFunction(() => { if (document.querySelector('#spendView').classList.contains('hidden')) goScreen('spend'); return spendState.read && document.querySelector('#spPile .sp-card'); }, null, { polling: 150 }).catch(async () => { throw new Error('sans les lots : ' + await alone.innerText('#spPile')); });
    const every = await alone.evaluate(() => spendItems().length);
    assert.ok(every > asked && asked > 0, `des cartes étaient dans les lots : ${asked} sur ${every}`);
    assert.strictEqual(await alone.evaluate(shown), every, 'sans les lots, toutes les cartes');
    // sur le téléphone, elle ne répond jamais : les cartes ne l'attendent que quelques secondes
    await alone.context().close();
    const mute = await open(true, 'dark');
    await mute.route('**/api/spending/lots', () => {});
    await mute.reload({ waitUntil: 'load' });
    await mute.click('[data-pend]');
    await mute.waitForSelector('#spPile .sp-card');
    assert.deepStrictEqual(errors, []);
    console.log('lots, écrans : OK');
  } finally { await browser.close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
