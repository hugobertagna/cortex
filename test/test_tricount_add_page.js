// « Ajouter au Tricount » et « À noter dans Tricount » dans la page (public/tricount-add.js), PC et téléphone, clair et sombre :
// depuis une dépense et une opération de la banque, prérempli, partage, ligne qui ressemble, « Annuler », ignorer, clavier.
// Faux Tricount, fausse banque, faux Mes Dépenses : tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : dossier des captures.
/* global document, innerWidth, window, goScreen, openSpendAdd, spendOpen -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'tri-add-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { fake, URL_OK, entry, eur, member } = require('./fakes/tricount');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
const EVIL = 'Zoé <img src=x onerror="window.piege=1">';
const [MOI, LINA, ZOE] = [member('m-moi', 'Testeur'), member('m-lina', 'Lina'), member('m-zoe', EVIL)];
const three = (total, a, b, c) => ({ amount: eur(`-${total}`), membership_owned: MOI, allocations: [[MOI, eur(`-${a}`)], [LINA, eur(`-${b}`)], [ZOE, eur(`-${c}`)]] });

(async () => {
  let pw = null;
  let browser = null;
  try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('ajouter au Tricount, la page : sauté (pas de Chromium) OK');
    return;
  }
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const tri = await fake();
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank([
    op('TEPAL', 23.4, ymd(1), { ref: 'courses' }), op('LE COMPTOIR', 18, ymd(2), { ref: 'bar' }),
    { ref: 'loyer', label: 'PRELEVEMENT DE AGENCE LOYER', amount: -640, bookedOn: ymd(4), paidOn: null },
  ]);
  bank.lastRead = Date.now() - 60e3;
  Object.assign(app.db, { bank: true, shops: [{ word: 'tepal', name: 'Tepal', category: 'Alimentation' }, { word: 'comptoir', name: 'Le Comptoir', category: 'Loisirs' }], expenses: [
    { id: 'e1', desc: 'Courses', note: '', amount: 42.31, category: 'Alimentation', date: ymd(3), myShare: null, sharedWith: '' },
    { id: 'e2', desc: 'Tepal', note: '', amount: 23.4, category: 'Alimentation', date: ymd(1), myShare: null, sharedWith: '' }] });
  const { st } = tri;
  Object.assign(st.registry, { title: 'Coloc des Lilas', memberships: [MOI, LINA, ZOE], all_registry_entry: [
    entry('l1', { description: 'Loyer', date: `${ymd(64)} 11:00:00.000000`, ...three('640.00', '240.00', '200.00', '200.00') }),
    entry('l2', { description: 'Loyer', date: `${ymd(34)} 11:00:00.000000`, ...three('640.00', '240.00', '200.00', '200.00') }),
    entry('c1', { description: 'Courses', date: `${ymd(20)} 11:00:00.000000`, ...three('30.00', '15.00', '15.00', '0.00') }),
  ] });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const at = `http://localhost:${srv.port}`;
  const api = async (p, body) => { const r = await fetch(at + p, { method: body ? 'POST' : 'GET', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); assert(r.ok, `${p} : ${r.status} ${r.ok ? "" : await r.clone().text()}`); return r.json(); };
  const l = await api('/api/tricount/add', { link: URL_OK });
  await api('/api/tricount/me', { id: l.id, member: 'm-moi' });
  st.registry.all_registry_entry.unshift(entry('mus', { description: 'Musique novembre', date: `${ymd(50)} 11:00:00.000000`, ...three('12.00', '6.00', '6.00', '0.00') }));
  await api('/api/tricount/refresh', { id: l.id });
  const start = [...st.registry.all_registry_entry];
  const lines = () => st.registry.all_registry_entry.slice(4).map((x) => x.RegistryEntry);

  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  async function open(who, theme, screen) {
    const phone = who === 'telephone';
    const ctx = await browser.newContext(phone ? { ...pw.devices['iPhone 13'], colorScheme: theme, reducedMotion: 'reduce' } : { viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { localStorage.setItem('cortexTheme', t); }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => { if (!r.url().startsWith(at) && !/^(data|blob):/.test(r.url())) errors.push('hors du serveur : ' + r.url()); });
    await page.goto(at + (phone ? '/m.html' : '/'));
    await page.evaluate(([name, tab]) => goScreen(name, tab ? { tab } : {}), [phone ? 'account' : 'spend', screen]);
    const box = page.locator(phone ? '#triBox' : '#triAddModal');
    const m = {
      page, box, phone,
      text: async () => plain(await box.innerText()),
      snap: async (name) => {
        if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `tricount-${who}-${theme === 'dark' ? 'sombre' : 'clair'}-${name}.png`) }); }
        const wide = await page.evaluate((s) => [...document.querySelectorAll(`${s} *, .ta-due *`)].filter((x) => x.offsetParent && x.getBoundingClientRect().right > innerWidth + 1).map((x) => x.className || x.tagName), phone ? '#triBox' : '#triAddModal');
        assert.deepStrictEqual(wide, [], 'déborde : ' + name);
        await m.touch(name);
      },
      // au doigt : 44 px au moins, partout où ces boutons vont
      touch: async (name) => { if (phone) assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#triBox button, .ta-due button, .ta-due summary, .ta-in button, [data-tri-add]')].filter((x) => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map((x) => x.textContent)), [], 'trop petit : ' + name); },
      form: () => box.locator('.ta-form').waitFor(),
      go: () => box.locator('[type=submit]'),
      close: () => ctx.close(),
    };
    return m;
  }

  for (const [who, theme] of [['pc', 'dark'], ['telephone', 'light']]) {
    // ---------- « À noter » : le loyer ; ignorer, remettre, noter ----------
    let m = await open(who, theme, null);
    const due = m.page.locator('.ta-due');
    await due.waitFor();
    assert.match(plain(await due.innerText()), /^À noter dans Tricount\s+1$/); // une ligne, qui s'ouvre et le reste
    await due.locator('summary').click();
    assert.match(plain(await due.innerText()), /À noter dans Tricount[\s\S]*Loyer 640,00 €[\s\S]*pas encore dans « Coloc des Lilas »/);
    await m.snap('a-noter');
    await due.locator('[data-tri-skip]').click();
    await due.getByText('Ignorée pour ce mois').waitFor();
    assert.deepStrictEqual((await api('/api/tricount')).due, []);
    await due.locator('[data-tri-back]').click();
    await due.locator('[data-tri-add]').click();
    await m.form();
    assert.strictEqual(lines().length, 0, 'ouvrir n\'envoie rien');
    let t = await m.text();
    assert.match(t, /Loyer, 640,00 €, payé par toi le/);
    assert.match(t, /Lina te doit 200,00 €[\s\S]*Ta part : 240,00 €/, 'comme la dernière fois');
    assert(t.includes(EVIL), 'un nom piégé reste du texte');
    await m.snap('loyer');
    assert.strictEqual(await m.box.locator('[data-ta-mode=euros]').getAttribute('aria-pressed'), 'true');
    await m.box.locator('[data-ta-mode=even]').click();
    assert.match(await m.text(), /Lina te doit 213,33 €[\s\S]*Ta part : 213,34 €/, 'parts égales, le centime pour lui');
    await m.go().click();
    await m.box.getByText('Ajoutée dans').waitFor();
    assert.deepStrictEqual(lines().map((x) => [x.description, x.amount.value]), [['Loyer', '-640.00']]);
    await m.snap('ajoutee');
    await m.box.locator('[data-ta-undo]').click();
    await m.box.getByText('Retirée de Tricount').waitFor();
    assert.deepStrictEqual(st.registry.all_registry_entry, start, 'les lignes d\'avant sont intactes');
    await m.box.locator('[data-ta=close]').click();
    await m.box.waitFor({ state: 'hidden' });

    // ---------- depuis une carte de la banque ----------
    const row = m.page.locator('[data-k="b:bar"]').first();
    await row.click();
    const btn = m.page.locator('[data-tri-add="bank:bar"]:visible');
    await m.touch('la fiche de la banque');
    await btn.click();
    await m.form();
    assert.strictEqual(await m.box.locator('[name=desc]').inputValue(), 'Le Comptoir');
    assert.strictEqual(await m.box.locator('[name=who]:checked').count(), 3, 'nouveau nom : tout le monde');
    assert.match(await m.text(), /Partagé entre les 3\./, 'tout le monde : dit avant d\'ajouter');
    // le mois d'avant : le même partage, et d'où il vient
    await m.box.locator('[name=desc]').fill('Musique décembre');
    assert.strictEqual(await m.box.locator('[name=who]:checked').count(), 2);
    assert.match(await m.text(), /Comme « Musique novembre » du [^:]+ : 2 personnes\.[\s\S]*Partagé entre 2 personnes sur 3\./);
    await m.snap('mois-avant');
    // le nom change le partage tant qu'il n'y a pas touché
    await m.box.locator('[name=desc]').fill('courses');
    assert.strictEqual(await m.box.locator('[name=who]:checked').count(), 2, 'comme les dernières courses');
    // ---------- en montants : juste au centime, sinon rien ne part ----------
    const part = (kind, who) => m.box.locator(`[name="${kind}:m-${who}"]`);
    await m.box.locator('[data-ta-mode=euros]').click();
    assert.strictEqual(await part('euros', 'lina').inputValue(), '9,00', 'le partage en cours est repris');
    await part('euros', 'lina').fill('6');
    await part('euros', 'moi').fill('3,50');
    t = await m.text();
    assert.match(t, /Il manque 8,50 €[\s\S]*Mettre le reste sur/);
    await m.go().click();
    assert.match(await m.text(), /ne tombe pas juste : il manque 8,50 €/);
    assert.strictEqual(lines().length, 0);
    await m.snap('montants');
    await m.box.locator('[data-ta-rest=m-zoe]').click();
    assert.strictEqual(await part('euros', 'zoe').inputValue(), '8,50');
    assert.match(await m.text(), /Le compte est juste[\s\S]*Lina te doit 6,00 €[\s\S]*Ta part : 3,50 €/);
    await part('euros', 'zoe').fill('10');
    assert.match(await m.text(), /1,50 € en trop[\s\S]*Le retirer à/);
    await part('euros', 'zoe').fill('huit');
    assert.match(await m.text(), /Le montant de Zoé .* ne se lit pas/);
    // ---------- en parts ----------
    await part('euros', 'zoe').fill('0');
    await part('euros', 'lina').fill('12');
    await part('euros', 'moi').fill('6');
    await m.box.locator('[data-ta-mode=parts]').click();
    assert.deepStrictEqual([await part('parts', 'moi').inputValue(), await part('parts', 'lina').inputValue(), await part('parts', 'zoe').inputValue()], ['1', '2', '']);
    await m.box.locator('[data-ta-step="1"][data-u=m-zoe]').click();
    assert.strictEqual(await part('parts', 'zoe').inputValue(), '½');
    assert.match(await m.text(), /Lina te doit 10,29 €[\s\S]*te doit 2,57 €[\s\S]*Ta part : 5,14 €/);
    await m.snap('parts');
    // ---------- les raccourcis ----------
    await m.box.locator('[data-ta-mode=even]').click();
    await m.box.locator('[data-ta-all=m-lina]').click();
    assert.match(await m.text(), /Lina te doit 18,00 €\. Ta part : 0,00 €/);
    await m.box.locator('[data-ta=last]').click();
    assert.match(await m.text(), /Lina te doit 9,00 €\. Ta part : 9,00 €/);
    await m.close();
    m = await open(who, theme, null);
    await m.page.locator('[data-k="b:bar"]').first().click();
    await m.page.locator('[data-tri-add="bank:bar"]:visible').click();
    await m.form();
    await m.box.locator('[name=desc]').fill('Apéro');
    await m.box.locator('[name=who][value=m-zoe]').uncheck();
    await m.box.locator('[name=desc]').fill('Apéro de lundi');
    assert.strictEqual(await m.box.locator('[name=who]:checked').count(), 2, 'son choix reste');
    // Entrée n'envoie rien ; un montant vide non plus
    await m.box.locator('[name=desc]').press('Enter');
    await m.box.locator('[name=amount]').fill('');
    await m.go().click();
    assert.match(await m.text(), /Il manque le montant/);
    assert.strictEqual(lines().length, 0);
    await m.close();

    // ---------- depuis une dépense de Mes Dépenses ; une ligne qui ressemble ----------
    st.registry.all_registry_entry.push(entry('double', { description: 'Marché', date: `${ymd(4)} 11:00:00.000000`, amount: eur('-42.31'), membership_owned: LINA, allocations: [[LINA, eur('-42.31')]] }));
    m = await open(who, theme, 'spend');
    // the expense is three days old: from the 1st to the 3rd, it is listed with last month
    if (ymd(3).slice(0, 7) !== ymd(0).slice(0, 7)) await m.page.locator('[data-money-go="-1"]').click();
    await m.page.locator('.mo-row[data-mo-id="e1"]').click();
    await m.page.locator('[data-tri-add="spend:e1"]').click();
    await m.form();
    assert.strictEqual(await m.box.locator('[name=who]:checked').count(), 2);
    await m.go().click();
    await m.box.getByText('Est-ce la même ?').waitFor();
    assert.match(await m.text(), /Marché, 42,31 €, le .*, payée par Lina[\s\S]*Ajouter quand même/);
    assert.strictEqual(lines().length, 1, 'rien n\'est parti');
    await m.snap('ressemble');
    await m.go().click();
    await m.box.getByText('Ajoutée dans').waitFor();
    assert.strictEqual(lines().length, 2);
    assert.match(await m.text(), /Lina te doit 21,15 €\. Ta part : 21,16 €/, 'relu dans Tricount');
    await m.box.locator('[data-ta=close]').click();
    // « Fermer » : la fiche dit où elle est, « Voir » et « Annuler l'ajout »
    const card = m.page.locator('.ta-in:visible');
    await card.waitFor();
    assert.match(plain(await card.innerText()), /Dans « Coloc des Lilas »[\s\S]*Voir[\s\S]*Annuler l'ajout/);
    await m.snap('fiche');
    // rouverte : elle dit qu'elle y est, et l'annule
    await m.page.locator('[data-tri-add="spend:e1"]').click();
    await m.box.getByText('Déjà dans').waitFor();
    if (m.phone) await m.box.locator('[data-ta-undo]').click(); else { await m.page.keyboard.press('Escape'); await m.box.waitFor({ state: 'hidden' }); await m.page.locator('[data-tri-add="spend:e1"]').click(); await m.box.locator('[data-ta-undo]').click(); }
    await m.box.getByText('Retirée de Tricount').waitFor();
    assert.strictEqual(lines().length, 1);
    // sans ouvrir la fenêtre ; depuis le compte, l'opération de la même dépense ; après un jour, dans l'appli
    await m.box.locator('[data-ta=close]').click();
    const put = (n, from, desc, amount, day) => api('/api/tricount/write', { id: String(n).padStart(32, who === 'pc' ? 'a' : 'b'), from, list: l.id, desc, amount, date: day, shares: { 'm-lina': amount * 100 }, anyway: ['double'] });
    const { uuid } = await put(1, 'spend:e1', 'Courses', 42, ymd(3));
    await card.locator(`[data-tri-undo="${uuid}"]`).click(); // celle-ci : la fiche peut encore montrer la ligne retirée
    await m.page.locator('[data-tri-add="spend:e1"].ta-open').waitFor();
    assert.strictEqual(lines().length, 1);
    await put(2, 'spend:e2', 'Tepal', 23, ymd(1));
    await m.close();
    m = await open(who, theme, null);
    await m.page.locator('[data-k="b:courses"]').first().click();
    await m.page.locator('.ta-in:visible').waitFor();
    assert.match(plain(await m.page.locator('.ta-in:visible').innerText()), /Dans « Coloc des Lilas »/);
    await m.page.locator('.ta-in:visible [data-tri-undo]').click();
    await m.page.locator('.ta-in:visible').waitFor({ state: 'detached' });
    assert.strictEqual(lines().length, 1);
    const html = await m.page.evaluate(() => window.CortexTricountAdd.spot({ lines: { 'spend:x': [{ uuid: 'u', title: '<b>A', undo: false }] } }, 'spend:x'));
    assert(/passe par l'appli Tricount/.test(html) && !/data-tri-undo|<b>A/.test(html));
    // ---------- « Ajouter une dépense » tapée à la main : le Tricount est proposé juste après ----------
    {
      const add = m.page.locator(m.phone ? '#spendBox' : '#spendAddModal');
      const open2 = () => m.page.evaluate((phone) => (phone ? spendOpen() : openSpendAdd()), m.phone);
      const type = async (phrase) => {
        await add.locator('[name=category] option', { hasText: 'Loisirs' }).waitFor({ state: 'attached' });
        await add.locator('[name=phrase]').fill(phrase);
        await add.locator('[name=category]').selectOption('Loisirs');
        await add.locator('.spa-form [type=submit]').click();
        await add.locator('.spa-next').waitFor();
      };
      const before = lines().length;
      const had = app.db.expenses.length;
      await open2();
      await type('patinoire 27,30');
      assert.match(plain(await add.innerText()), /« Patinoire » ajoutée à Mes Dépenses\./);
      assert.strictEqual(lines().length, before, 'proposé, rien de parti');
      await m.touch('après une dépense');
      if (shots) await m.page.screenshot({ path: path.join(shots, `depense-puis-tricount-${who}.png`) });
      await add.locator('[data-tri-add]').click();
      await m.form();
      await add.waitFor({ state: 'hidden' });
      assert.deepStrictEqual([await m.box.locator('[name=desc]').inputValue(), await m.box.locator('[name=amount]').inputValue()], ['Patinoire', '27,30']);
      assert.strictEqual(lines().length, before, 'encore son propre clic');
      await m.go().click();
      await m.box.getByText('Ajoutée dans').waitFor();
      assert.deepStrictEqual(lines().slice(before).map((x) => [x.description, x.amount.value]), [['Patinoire', '-27.30']]);
      await m.box.locator('[data-ta=close]').click();
      await m.box.waitFor({ state: 'hidden' });
      // « Terminé » ferme ; rouverte, la fenêtre est prête pour une autre dépense
      await open2();
      await type('manège 4,10');
      await add.locator('[data-spa=end]').click();
      await add.waitFor({ state: 'hidden' });
      await open2();
      await add.locator('.spa-form').waitFor();
      assert.strictEqual(await add.locator('[name=phrase]').inputValue(), '');
      assert.ok(await add.locator('.spa-next').isHidden());
      assert.deepStrictEqual([lines().length, app.db.expenses.length], [before + 1, had + 2]);
      app.db.expenses.length = had;
    }
    // jamais une carte « Tricount » pour une ligne écrite d'ici
    assert.strictEqual((await api('/api/tricount')).cards.filter((c) => c.desc === 'Courses' && c.amount === 42.31).length, 0);
    assert.strictEqual(await m.page.evaluate(() => window.piege), undefined);
    await m.close();
    st.registry.all_registry_entry = [...start];
    await api('/api/tricount/refresh', { id: l.id });
  }
  assert.deepStrictEqual(errors, []);
  await browser.close();
  srv.close();
  srv.server.closeAllConnections?.();
  for (const s of [app.server, tri.server]) { s.close(); s.closeAllConnections(); }
  console.log('ajouter au Tricount, la page OK');
})().catch((e) => { console.error(e); process.exit(1); });
