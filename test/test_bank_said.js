// « C'était quoi ? » sur une carte de la banque : la phrase lue (lib/spend-said.js), l'habitude d'une personne qu'elle ne
// change pas (lib/bank-box.js, lib/spend-sense.js), et la carte du PC et du téléphone (sayer de public/bank-card-view.js) :
// ce qui est compris se voit, rien ne part sans « Ajouter », un choix fait à la main ne bouge plus, ce qui est tapé reste.
// Personnes, phrases et montants inventés. Captures : CORTEX_SHOTS=<dossier>.
/* global document, innerWidth, goScreen, pendGo, pendLoad, spendReload -- dans page.evaluate, côté page */
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'bank-said-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const { explain, MAX } = require(repo + '/lib/spend-said');
const View = require(repo + '/public/spending-view.js');
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

// ---------- la phrase ----------
const MINE = ['Alimentation', 'Transport', 'Loisirs', 'Logement', 'Cadeaux', 'Moto', 'Autre', 'Revenus', 'Virements internes'];
const GIFT = 'Elle a commandé pour moi le cadeau du tirage au sort de Noël';
for (const [text, desc, category] of [
  [GIFT, 'Cadeau du tirage au sort de Noël', 'Cadeaux'],
  ['c\'était ma part du resto avec Zoé', 'Part du resto avec Zoé', 'Alimentation'],
  ['C’est le loyer de décembre', 'Loyer de décembre', 'Logement'],
  ['je lui ai remboursé les places de concert', 'Places de concert', 'Loisirs'],
  ['le resto que Zoé a payé samedi', 'Resto', 'Alimentation'],
  ['c\'est pas un cadeau, c\'est le loyer', 'Loyer', 'Logement'], // ce qui est nié ne compte pas
  ['pas un cadeau', 'Pas un cadeau', null],
  ['rembourser Zoé', 'Rembourser Zoé', null], // un nom seul ne dit pas quoi
  ['resto pour l\'anniversaire de Zoé', 'Resto pour l\'anniversaire de Zoé', 'Alimentation'], // le premier dit
  ['huile pour la moto', 'Huile pour la moto', 'Moto'], // sa catégorie, par son nom
  ['un truc pour Jules au début du mois', 'Truc pour Jules au début du mois', null], // ni enseigne ni prénom deviné
  ['un virement interne', 'Virement interne', null],
  // une enseigne n'est pas la chose, quand la phrase la dit
  ['un virement a une personne qui a fait une commande amazon pour moi, c\'est le cadeau du jeu de Noël', 'Cadeau du jeu de Noël', 'Cadeaux'],
  ['commande amazon pour le cadeau de mars de la cousine', 'Cadeau de mars de la cousine', 'Cadeaux'],
  ['un virement a une personne qui a fait une commande zephyr pour moi, c\'est le cadeau du jeu de Noël', 'Cadeau du jeu de Noël', 'Cadeaux'],
  ['commande zephyr pour le cadeau de mars de la cousine', 'Cadeau de mars de la cousine', 'Cadeaux'],
  ['elle a commandé sur Zephyr le cadeau de Zoé', 'Cadeau de Zoé', 'Cadeaux'],
  ['cadeau de Zoé commandé sur Zephyr', 'Cadeau de Zoé', 'Cadeaux'],
  ['Zoé a commandé sur Zephyr', 'Zephyr', null],
  ['un virement à Zoé, c\'est le loyer', 'Loyer', 'Logement'],
  ['Zoé a fait une commande Zephyr pour moi, c\'est le cadeau du jeu', 'Cadeau du jeu', 'Cadeaux'],
  ['commande zephyr', 'Zephyr', null], // rien de mieux : l'enseigne
  ['elle a fait une commande amazon pour moi', 'Amazon', null],
  ['uber pour le resto', 'Uber pour le resto', 'Transport'], // là, l'enseigne est la chose
  ['courses pour l\'anniversaire de Zoé', 'Courses pour l\'anniversaire de Zoé', 'Alimentation'],
]) assert.deepStrictEqual(explain(text, MINE), { desc, note: text.replace('’', '\''), category }, text);
assert.strictEqual(explain('un cadeau', ['Loisirs', 'Autre']).category, 'Loisirs', 'sans « Cadeaux » : la plus proche des siennes');
assert.strictEqual(explain('un cadeau', ['Transport', 'Autre']).category, null, 'aucune ne va : rien');
for (const bad of ['', '  ', '12', null]) assert.throws(() => explain(bad, MINE), (e) => e.status === 400);
const long = explain('participation à ' + 'la très longue cagnotte '.repeat(30), MINE);
assert.ok(long.desc.length <= 60 && long.note.length <= MAX && MAX === View.NOTE_ROOM, 'tient dans Mes Dépenses');
const t0 = Date.now();
for (const s of ['pas ', 'pour ', 'd\'', 'que ', ' ']) try { explain(s.repeat(60000) + 'x', MINE); } catch { /* rien à lire */ }
assert.ok(Date.now() - t0 < 1000, 'lecture bornée');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const out = (ref, label, amount, ago) => ({ ref, label, amount: -amount, bookedOn: ymd(ago), paidOn: null });
const LINA = 'VIREMENT A MLE LINA DORVAL';
const world = () => [
  out('lina', LINA, 27.4, 1), op('ZEPHYR', 18, ymd(2), { ref: 'shop' }), out('oscar', 'VIREMENT A MR OSCAR VELIN', 33, 3),
  op('PIZZA DU PORT', 12, ymd(5), { ref: 'like' }), { ref: 'pay', label: 'VIREMENT DE MME INVENTEE', amount: 40, bookedOn: ymd(6), paidOn: null },
  out('mirror', 'VIREMENT A LIVRET BLEU', 80, 8), { ref: 'mirror2', label: 'VIREMENT DE LIVRET BLEU', amount: 80, bookedOn: ymd(8), paidOn: null },
];

(async () => {
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  app.db.categories.push({ id: 'c9', name: 'Cadeaux', icon: '🎁', color: '#f00', budget: null });
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank([]);
  const logs = [];
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: (...x) => logs.push(x.join(' ')), bank });
  const at = `http://localhost:${srv.port}`;
  const box = srv.bankBox;
  const reset = async () => {
    bank.list = world();
    Object.assign(app.db, { expenses: [{ id: 'E9', desc: 'Pizza avec Zoé', note: '', amount: 12, category: 'Loisirs', date: ymd(6), myShare: null, sharedWith: '' }], shops: [], refs: {}, fail: null, seen: [] });
    Object.assign(srv.spending.state, { mails: {}, manual: {}, refused: {} });
    box.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {} };
    await srv.spending.list({ fresh: true });
    await box.list({ fresh: true });
  };
  const cardOf = async (ref) => { const l = await box.list({ fresh: true }); assert.ifError(l.error); return [...l.cards, ...l.likely, ...l.income].find((c) => c.key === ref); };

  // ---------- une phrase vaut pour une fois, pas pour toute la personne ----------
  await reset();
  assert.deepStrictEqual(await box.explain('lina', GIFT), { desc: 'Cadeau du tirage au sort de Noël', note: GIFT, category: 'Cadeaux' });
  assert.strictEqual(Object.keys(app.db.refs).length, 0, 'lire la phrase n\'envoie rien');
  assert.ok(!JSON.stringify(box.state).includes('tirage'), 'ni ne la garde');
  await assert.rejects(box.explain('pay', GIFT), (e) => e.status === 400);
  await assert.rejects(box.explain('inconnue', GIFT), (e) => e.status === 404);
  await box.send('lina', { desc: 'Cadeau pour Lina Dorval', note: GIFT, category: 'Cadeaux', said: true });
  assert.deepStrictEqual([box.state.marks.lina.said, JSON.stringify(box.state).includes('tirage')], [true, false]);
  // Mes Dépenses reprend le dernier nom donné à ce libellé : pas ici
  app.db.shops = [{ word: 'lina dorval', name: 'Cadeau pour Lina Dorval', category: 'Cadeaux' }];
  const unsure = box.app.check.bind(box.app);
  box.app.check = async (ops) => { const r = await unsure(ops); for (const x of r.values()) x.sure = false; return r; };
  bank.list.push(out('lina2', LINA, 50, 0), out('lina3', LINA + ' COURSES', 51, 0), out('lina4', LINA + ' CADEAU MAMAN', 52, 0));
  let c = await cardOf('lina2');
  assert.deepStrictEqual([c.merchant, c.note, c.category === 'Cadeaux', c.categoryFrom], ['Virement à Lina Dorval', '', false, 'usual'], 'sans motif : rien n\'est repris');
  assert.deepStrictEqual([(await cardOf('lina3')).category, (await cardOf('lina4')).category], ['Alimentation', 'Cadeaux'], 'le motif parle');
  // l'habitude que l'appli a pour cette personne : le motif passe avant, elle sert sans motif
  app.db.shops = [{ word: 'lina dorval', name: 'Virement à Lina', category: 'Transport' }];
  assert.deepStrictEqual([(await cardOf('lina3')).category, (await cardOf('lina2')).category], ['Alimentation', 'Transport']);
  box.app.check = unsure;

  // ---------- la carte ----------
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('« C\'était quoi ? », écrans : sautés (pas de Chromium) OK');
  }
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  async function tour({ who, phone = false, scheme = 'light', width = 0 }) {
    await reset();
    const ctx = await browser.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 2, ...(width ? { viewport: { width, height: 700 } } : {}) } : { viewport: { width: 1440, height: 900 } }), colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
    const m = await ctx.newPage();
    m.setDefaultTimeout(15000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.goto(at + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    if (phone) await m.click('[data-pend]');
    else await m.waitForFunction(() => { const v = document.querySelector('#spendView'); if (v.classList.contains('hidden')) goScreen('spend'); return !v.classList.contains('hidden') && document.querySelector('#spList [data-k]'); }, null, { polling: 150 });
    const card = m.locator('#spPile .sp-card');
    await m.locator('#spPile .c-card').waitFor(); // un lot passe avant les cartes
    const said = card.locator('[name=said]');
    const snap = async (name) => { if (shots) { await m.waitForTimeout(200); await m.screenshot({ path: path.join(shots, `${who}-${name}.png`) }); } };
    const go = async (ref) => {
      if (!phone) { await m.click(`#spList [data-k="b:${ref}"]`); await m.waitForSelector(`.sp-card[data-sp="${ref}"]`); return; }
      await m.evaluate((k) => pendGo(k), 'b:' + ref); // comme depuis sa ligne : la pizza est dans un lot, sans carte dans la pile
      assert.strictEqual(await card.getAttribute('data-sp'), ref);
    };
    const val = (n) => card.locator(`[name=${n}]`).inputValue();
    const heard = (re) => m.waitForFunction((s) => new RegExp(s).test(document.querySelector('#spPile [data-bk-heard]:not([hidden]) p')?.textContent || ''), re.source);
    const picked = () => card.locator('.sp-cat [aria-pressed=true]').innerText().then((x) => x.replace(/^\S+ /, ''));
    const fits = async (what) => {
      assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('#spPile *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName).slice(0, 5)), [], `${who}, ${what} : rien ne sort de l'écran`);
      if (phone) assert.deepStrictEqual(await m.evaluate(() => [...document.querySelectorAll('#spPile .bk-say :is(input, button)')].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.name || x.textContent)), [], `${who}, ${what} : 44 px`);
    };

    // là où c'est utile seulement
    for (const ref of ['like', 'pay', 'mirror2']) { await go(ref); assert.strictEqual(await said.count(), 0, `${who} : pas de champ sur ${ref}`); }
    await go('lina');
    // visible sans rien ouvrir, juste sous la date ; vide, rien ne change
    const [day, field] = [await card.locator('.sp-day').boundingBox(), await said.boundingBox()];
    assert.ok(field.y > day.y && field.y - day.y < 90, `${who} : sous la date`);
    assert.strictEqual(await card.locator('.sp-more').evaluate((d) => d.open), false);
    const was = [await val('desc'), await val('note'), await val('category')];
    await fits('vide');
    await snap('1-vide');
    // une courte pause : compris, montré, rien d'envoyé
    await said.fill(GIFT);
    await heard(/^Nom : Cadeau du tirage au sort de Noël\. Catégorie : Cadeaux\. Note : ta phrase$/);
    assert.deepStrictEqual([await val('desc'), await val('note'), await val('category'), await picked()], ['Cadeau du tirage au sort de Noël', GIFT, 'Cadeaux', 'Cadeaux']);
    assert.match(await card.locator('.sp-catq').innerText(), /d'après ta phrase/);
    assert.deepStrictEqual(app.db.refs, {});
    await fits('compris');
    await snap('2-compris');
    // effacée : la carte d'avant
    await said.fill('');
    await m.waitForFunction(() => document.querySelector('#spPile [data-bk-heard]').hidden);
    assert.deepStrictEqual([await val('desc'), await val('note'), await val('category')], was);
    // Entrée lit la phrase, n'envoie rien
    await said.fill(GIFT);
    await said.press('Enter');
    await heard(/tirage/);
    assert.deepStrictEqual(app.db.refs, {});
    // sa catégorie ne bouge plus ; le nom et la note se changent, et restent
    await card.locator('[data-sp-pick="Loisirs"]').click();
    await card.locator('[data-bk-edit]').click();
    await fits('modifier');
    await card.locator('[name=desc]').fill('Cadeau de Noël');
    await said.fill('elle a payé le train');
    await m.waitForFunction(() => document.querySelector('#spPile [name=note]').value === 'elle a payé le train');
    assert.deepStrictEqual([await val('desc'), await val('category')], ['Cadeau de Noël', 'Loisirs'], 'ce qu\'il a choisi');
    assert.match(await card.locator('.sp-catq').innerText(), /choisie par toi/);
    // la suivante puis retour, et une liste relue
    await go('oscar');
    assert.deepStrictEqual([await said.inputValue(), await val('note')], ['', ''], 'une phrase par carte');
    await go('lina');
    const kept = async (what) => assert.deepStrictEqual([await said.inputValue(), await val('desc'), await val('note'), await val('category')], ['elle a payé le train', 'Cadeau de Noël', 'elle a payé le train', 'Loisirs'], `${who}, ${what}`);
    await kept('retour');
    bank.list.push(op('TEPAL', 5, ymd(0), { ref: 'neuve' }));
    await m.evaluate(() => (typeof pendLoad === 'function' ? pendLoad(true) : spendReload({ fresh: true })));
    await m.waitForFunction(() => / sur 8$/.test(document.querySelector('#spPile [data-n]').textContent)); // sept cartes, et le lot « À relier » de la pizza
    await kept('liste relue');
    // tapée puis « Ajouter » tout de suite, réponse lente : la phrase est lue avant l'envoi
    await go('oscar');
    await m.route('**/api/bank-cards/explain', async (r) => { await new Promise((x) => setTimeout(x, 400)); await r.continue(); });
    await said.fill('c\'était le loyer');
    await card.locator('[data-main]').last().click();
    await m.waitForFunction(() => /Oscar Velin : ajoutée/.test(document.querySelector('#spPile [data-said]').textContent));
    await m.unroute('**/api/bank-cards/explain');
    const e = app.db.expenses.at(-1);
    assert.deepStrictEqual([e.desc, e.note, e.amount], ['Loyer', 'c\'était le loyer', 33]);
    assert.strictEqual(Object.keys(app.db.refs).length, 1, 'une seule est partie');
    // pas lue : dit, rien ne part
    await go('shop');
    await m.route('**/api/bank-cards/explain', (r) => r.abort());
    await said.fill('un cadeau');
    await card.locator('[data-main]').last().click();
    await m.waitForFunction(() => /Rien n'est parti : ta phrase n'est pas lue/.test(document.querySelector('#spPile [data-pile-say]').textContent));
    await fits('pas lue');
    assert.strictEqual(Object.keys(app.db.refs).length, 1);
    await m.unroute('**/api/bank-cards/explain');
    await card.locator('[data-main]').last().click();
    await m.waitForFunction(() => /Zephyr : ajoutée/.test(document.querySelector('#spPile [data-said]').textContent));
    assert.deepStrictEqual([app.db.expenses.at(-1).desc, app.db.expenses.at(-1).category], ['Cadeau', 'Cadeaux']);
    await ctx.close();
  }
  try {
    if (browser) {
      await tour({ who: 'pc-clair' });
      await tour({ who: 'pc-sombre', scheme: 'dark' });
      await tour({ who: 'telephone-clair', phone: true });
      await tour({ who: 'telephone-sombre', phone: true, scheme: 'dark' });
      await tour({ who: 'telephone-260', phone: true, width: 260 });
    }
    assert.deepStrictEqual(errors, []);
    assert.ok(!/tirage|DORVAL|Dorval|loyer/i.test(logs.join('\n')), 'ni phrase ni opération dans le journal');
    console.log('« C\'était quoi ? » OK');
  } finally {
    await browser?.close();
    await srv.close();
    app.server.close();
    app.server.closeAllConnections();
  }
})().catch((e) => { console.error(e); process.exit(1); });
