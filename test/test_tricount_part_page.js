/* global getComputedStyle, document, window, innerWidth, moreOpen, openPrefs */
// « Quand un ami paie, ma part compte » à l'écran (PC et iPhone) : d'office quand je rembourse, plus rien à valider mais tout à lire ; le
// choix de Réglages rend les cartes ; une part réglée sans virement s'ajoute d'un clic, jamais si un achat au prix entier la compte déjà. Faux Tricount, faux Mes Dépenses, aucune
// banque. Données inventées.
const [repo, scratch] = require('./env').args;
const { browserTrust } = require('./env');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { fake, URL_OK } = require('./fakes/tricount');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');

(async () => {
  let pw;
  let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('ma part au remboursement, écrans : sautés (pas de Chromium)');
    process.exit(0);
  }
  const tri = await fake();
  const base = fs.mkdtempSync(path.join(scratch, 'part-page-'));
  process.env.CORTEX_DATA_DIR = path.join(base, 'data');
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const day = new Date().toLocaleDateString('sv-SE');
  const reg = tri.st.registry;
  const row = (uuid) => reg.all_registry_entry.find((x) => x.RegistryEntry.uuid === uuid);
  reg.title = 'Week-end <img src=x onerror="window.piege=1">';
  reg.all_registry_entry = [row('e-courses'), row('e-pizza')]; // Bob a payé 30, ta part 10 ; tu as payé 20, sa part 10 : quittes, sans virement
  for (const e of reg.all_registry_entry) e.RegistryEntry.date = `${day} 12:00:00.000000`;
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir);
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const errors = [];
  try {
    const { id } = await srv.tricountCards.tricount.add(URL_OK, { click: true });
    srv.tricountCards.tricount.choose(id, 'm-moi');
    for (const phone of [false, true]) {
      srv.accounts._setSetting('tricountPart', null); // jamais réglé
      srv.tricountCards.marks = {};
      app.db.expenses = [];
      srv.spending.state.manual = {};
      srv.spending.cache = null;
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }), colorScheme: phone ? 'light' : 'dark', reducedMotion: 'reduce' });
      await browserTrust(ctx, srv);
      const m = await ctx.newPage();
      m.setDefaultTimeout(20000);
      m.on('pageerror', (e) => errors.push(e.message));
      const shot = async (name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `quand-${phone ? 'tel' : 'pc'}-${name}.png`) }); };
      const flat = async (what) => assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${what} : rien ne déborde`);
      const cards = async () => { const t = await srv.tricountCards.list({ fresh: true, all: true }); return [...t.cards, ...t.likely, ...t.apart].filter((c) => c.owed).length; };
      const at = async (where) => {
        await m.goto(srv.url + (phone ? '/m.html' : ''), { waitUntil: 'load' });
        if (where === 'reglages') { if (phone) await m.evaluate(() => moreOpen()); else await m.evaluate(() => openPrefs('money')); } else if (phone) await m.click('[data-pend]'); else await m.click('#actSpend');
      };
      const box = phone ? '#moreTriPart' : '#prefsTriPart';
      const set = async (from, to) => {
        await at('reglages');
        await m.locator(`${box} input[value="${from}"]:checked:enabled`).waitFor();
        const done = m.waitForResponse((r) => r.url().endsWith('/api/tricount') && r.request().method() === 'GET');
        await m.locator(`${box} label`, { has: m.locator(`input[value="${to}"]`) }).click();
        await done;
        await m.locator(`${box} input[value="${to}"]:checked:enabled`).waitFor();
        assert.strictEqual(srv.tricountCards.part().when, to);
      };
      assert.strictEqual(await cards(), 0, 'd\'office, sa part ne demande rien');
      const note = m.locator(phone ? '#pendPart' : '#spPart');
      const part = m.locator('#spPile .tp-ask'); // comptée nulle part : une question de la pile
      const pizza = srv.tricountCards.tricount.entries(id).find((x) => x.uuid === 'e-pizza');
      const whole = (o = {}) => ({ id: 'PIZZA', desc: pizza.desc, note: '', amount: 20, category: 'Loisirs', date: pizza.date, myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null, ...o });
      const reread = () => { srv.spending.cache = null; };

      // une part réglée sans virement : d'office, aucune question ; allumée dans Réglages, elle vient
      const asks = m.locator(`${box} [name=tpAsk]`);
      await at('valider');
      await m.locator(phone ? '#pendWaits' : '#spWaits').locator('summary').first().waitFor();
      assert.deepStrictEqual([await part.count(), (await note.textContent()).trim()], [0, ''], 'd\'office, rien n\'est demandé');
      await at('reglages');
      await m.locator(`${box} [name=tpAsk]:enabled`).waitFor();
      assert.strictEqual(await asks.isChecked(), false);
      await asks.scrollIntoViewIfNeeded();
      await shot('reglage-demander');
      await flat('réglage');
      const kept = m.waitForResponse((r) => r.url().endsWith('/api/tricount/part'));
      await asks.click();
      assert.strictEqual((await kept).status(), 200);
      assert.strictEqual(srv.tricountCards.part().ask, true);

      // sa pizza semble notée au prix entier, qui compte déjà cette part : pas d'« Ajouter » avant sa réponse
      app.db.expenses = [whole()];
      reread();
      await at('valider');
      await note.locator('[data-tp]').waitFor();
      assert.match(await note.textContent(), /10,00\s€ de ta part, peut-être déjà comptés.*Réponds d'abord pour « Pizza »\./s);
      assert.deepStrictEqual([await note.locator('[data-tp-open]').count(), await note.locator('[data-tp-no]').count()], [0, 1]);
      await shot('peut-etre');
      await flat('peut-être');
      // « C'est la même » : rien à ajouter ; la carte dit la correction et ce qui s'ajoutera ensuite
      srv.tricountCards._mark(pizza, 'm-moi', 'same', 'PIZZA');
      await at('valider');
      const card = m.locator('.sp-change');
      await card.locator('[data-sp-whole]').waitFor();
      assert.match(await card.textContent(), /met ta part à 10,00\s€.*te proposera d'ajouter 10,00\s€ juste après/s);
      assert.strictEqual(await note.textContent(), '');
      await shot('prix-entier');
      await flat('prix entier');
      srv.tricountCards.marks = {};
      app.db.expenses = [];
      reread();

      // plus rien à valider pour elle, mais elle se lit encore
      await at('valider');
      const fold = m.locator(phone ? '#pendWaits' : '#spWaits');
      await part.locator('[data-tp-open]').waitFor();
      assert.match(await part.textContent(), /10,00\s€ de ta part, comptés nulle part/);
      assert.match(await fold.locator('summary').textContent(), /Payé par tes amis \(1\), ta part : 10,00\s€/);
      await fold.locator('summary').click();
      assert.match(await fold.textContent(), /Payé par Bob/);
      await fold.scrollIntoViewIfNeeded();
      await shot('a-lire');
      await flat('à lire');

      // l'ajouter : rien ne part avant le second clic, ni sans catégorie ; une relecture n'efface pas ce qui est rempli
      await part.locator('[data-tp-open]').click();
      const form = part.locator('.tp-form');
      await form.locator('[name=desc]').fill('Ma part du week-end');
      await form.locator('[name=category]').selectOption('');
      await form.locator('[type=submit]').click();
      assert.match(await form.locator('.tp-msg').textContent(), /Il manque la catégorie/);
      await m.evaluate(async () => { const d = await (await fetch('/api/tricount')).json(); d.later.amount = 11; window.CortexTricountPart.set(d); });
      assert.strictEqual(await form.locator('[name=desc]').inputValue(), 'Ma part du week-end');
      await form.locator('[name=category]').selectOption('Loisirs');
      assert.strictEqual(await form.locator('.tp-msg').textContent(), '', 'le manque comblé ne se dit plus');
      await form.scrollIntoViewIfNeeded();
      await shot('ajouter');
      // le bouton qui ajoute se lit : la couleur du bouton principal, pas celle du fond
      await m.mouse.move(0, 0); // survolé, il change de teinte, puis y revient peu à peu
      await m.waitForTimeout(400);
      const [bg, accent] = await form.locator('[type=submit]').evaluate((b) => { const probe = document.createElement('i'); probe.style.background = 'var(--accent)'; b.append(probe); const r = [getComputedStyle(b).backgroundColor, getComputedStyle(probe).backgroundColor]; probe.remove(); return r; });
      assert.strictEqual(bg, accent, 'le bouton principal garde sa couleur');
      await flat('ajouter');
      assert.strictEqual(app.db.expenses.length, 0);
      // une dépense qui y ressemble est arrivée entre-temps : montrée, et rien ne part sans un clic de plus
      const day = await form.locator('[name=date]').inputValue();
      app.db.expenses = [{ id: 'DEJA', desc: 'Ma part du week-end', note: '', amount: 10, category: 'Loisirs', date: day, myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null }];
      await form.locator('[type=submit]').click();
      await form.locator('[type=submit]', { hasText: 'Ajouter quand même' }).waitFor();
      assert.match(await form.locator('.tp-msg').textContent(), /Déjà dans Mes Dépenses \? « Ma part du week-end », 10,00/);
      assert.strictEqual(app.db.expenses.length, 1);
      await form.locator('[type=submit]').click();
      await part.locator('[data-tp]').waitFor({ state: 'detached' });
      assert.deepStrictEqual(app.db.expenses.filter((e) => e.id !== 'DEJA').map((e) => [e.desc, e.amount, e.category, /sans débit bancaire/.test(e.note)]), [['Ma part du week-end', 10, 'Loisirs', true]]);

      // il remet ensuite sa pizza au prix entier : comptée deux fois, dit au même endroit, corrigé d'un clic
      app.db.expenses.push(whole());
      reread();
      srv.tricountCards._mark(pizza, 'm-moi', 'same', 'PIZZA');
      await at('valider');
      await part.locator('[data-tp-fix]').waitFor();
      assert.match(await part.textContent(), /10,00\s€ comptés deux fois/);
      assert.strictEqual((await (await m.request.get(srv.url + '/api/pending')).json()).tricount, 1, 'compté dans la pastille, même sans carte');
      assert.strictEqual(await m.locator('.sp-change').count(), 0, 'à un seul endroit');
      await shot('deux-fois');
      await flat('deux fois');
      await part.locator('[data-tp-fix]').click();
      await part.locator('[data-tp]').waitFor({ state: 'detached' });
      assert.strictEqual(Number(app.db.expenses.find((x) => x.id === 'PIZZA').myShare), 10);
      app.db.expenses = app.db.expenses.filter((x) => x.id !== 'PIZZA');
      srv.tricountCards.marks = {};
      reread();

      // un billet de train au prix de la pizza, quatre jours plus tôt : la carte ne pousse pas « Oui, la même », et ce oui se défait
      const ago = (d) => new Date(Date.now() - d * 864e5).toLocaleDateString('sv-SE');
      const manual = app.db.expenses;
      app.db.expenses = [whole({ id: 'TRAIN', desc: 'Billet de train <img src=x onerror="window.piege=1">', date: ago(4) })];
      const velo = JSON.parse(JSON.stringify(row('e-pizza')));
      Object.assign(velo.RegistryEntry, { uuid: 'e-velo', description: 'Réparation du vélo' });
      const [a0, a1] = velo.RegistryEntry.allocations;
      const [none, all] = [{ ...a0.amount, value: '0.00' }, { ...velo.RegistryEntry.amount }];
      for (const [x, v] of [[a0, all], [a1, none]]) { x.amount = { ...v }; x.amount_local = { ...v }; }
      reg.all_registry_entry.push(velo);
      await srv.tricountCards.tricount.refresh(id, { click: true });
      reread();
      const mark = () => srv.tricountCards.marks[pizza.key]?.remoteId || null;
      const wait = async (want) => { for (let i = 0; i < 100 && mark() !== want; i++) await m.waitForTimeout(100); assert.strictEqual(mark(), want); };
      await at('valider');
      const ask = m.locator('#spPile .sp-card', { hasText: 'Au même prix dans Mes Dépenses' });
      await ask.waitFor();
      assert.match(await ask.textContent(), /seul le prix est pareil, 4 jours d'écart/);
      assert.strictEqual(await ask.locator('.sp-acts .main').count(), 0);
      await shot('meme-prix');
      await flat('même prix');
      await ask.locator('[data-pile-act="same"]').click();
      await wait('TRAIN');
      await m.locator('#spPile [data-undo]:visible').click();
      await wait(null);
      await ask.waitFor();
      await ask.locator('[data-pile-act="same"]').click();
      await wait('TRAIN');
      await card.locator('[data-sp-whole]').waitFor();
      assert.match(await card.textContent(), /Billet de train.*« Pizza » du Tricount.*Seul le prix est pareil/s);
      assert.strictEqual(await card.locator('.sp-acts .main').count(), 0);
      await shot('deux-noms');
      await flat('deux noms');
      await card.locator('[data-pile-act="unsame"]').click();
      await wait(null);
      await ask.waitFor();
      // plus tard, depuis la liste repliée ; et le vélo payé pour Bob se lit, sans carte
      srv.tricountCards._mark(pizza, 'm-moi', 'same', 'TRAIN');
      await at('valider');
      assert.match(await fold.locator('[data-tp-fold="others"]').textContent(), /Payé pour d'autres \(1\).*ta part est de 0 €.*Réparation du vélo, 20,00\s€Pour Bob/s);
      await fold.locator('[data-tp-fold="others"] summary').click();
      const linked = fold.locator('[data-tp-fold="linked"]');
      await linked.locator('summary').click();
      assert.match(await linked.textContent(), /Pizza, 20,00.*La même que « Billet de train/s);
      await linked.scrollIntoViewIfNeeded();
      await shot('defaire');
      await flat('défaire');
      await linked.locator('[data-tp-unsame]').click();
      await wait(null);
      await linked.waitFor({ state: 'detached' });
      await ask.waitFor();
      assert.strictEqual(app.db.expenses.length === 1 && app.db.expenses[0].myShare, null, 'rien n\'est écrit dans Mes Dépenses');
      reg.all_registry_entry.pop();
      await srv.tricountCards.tricount.refresh(id, { click: true });
      app.db.expenses = manual;
      srv.tricountCards.marks = {};
      srv.tricountCards.back = {};
      reread();

      // « tout de suite » rend la carte, avec un avertissement puisqu'il vient d'ajouter cette part ; revenir la tait
      await set('back', 'now');
      await m.locator(box).scrollIntoViewIfNeeded();
      await shot('reglage');
      await flat('réglage');
      assert.strictEqual(await cards(), 1);
      await at('valider');
      await m.waitForFunction((s) => document.querySelector(s) && !document.querySelector(s).textContent, phone ? '#pendWaits' : '#spWaits');
      await set('now', 'back');
      assert.strictEqual(await cards(), 0);
      assert.strictEqual(await m.evaluate(() => window.piege), undefined);
      await ctx.close();
    }
    assert.deepStrictEqual([errors, app.db.expenses.length], [[], 2], 'un seul envoi, au clic');
    console.log('ma part au remboursement, écrans : OK');
  } finally {
    await chrome.close();
    srv.close();
    srv.server.closeAllConnections?.();
    tri.server.close();
    app.server.close();
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
