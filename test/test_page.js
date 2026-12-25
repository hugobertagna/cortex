// La page dans Chromium (Playwright) : public/index.html sur un dossier de notes d'essai, ses vues principales
// (accueil, note ouverte, tapée et enregistrée, Ctrl+P, recherche, carte en 2D, Réglages, assistant ouvert sans
// rien envoyer, Comptes, corbeille, onglets), puis public/m.html en téléphone et ses vues. Échoue sur une erreur
// de la page (pageerror), une erreur de la console, ou une requête vers une autre adresse que le serveur
// d'essai : rien ne part sur Internet.
// Playwright n'est pas une dépendance de Cortex : sans lui ou sans navigateur, la suite est sautée, sauf avec
// CORTEX_TEST_BROWSER=1 (la CI sur Linux), où c'est un échec.
/* global document, history, searchFor, sw, state, openNote, getComputedStyle, window, spendState, spendingBlock, bankBlock, bankState, moneyChanged, learnSt:writable, renderLearn, openAccForm, cortexNeeds -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;

const must = process.env.CORTEX_TEST_BROWSER === '1';
const skip = (why) => {
  if (must) { console.error(`ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ${why}`); process.exit(1); }
  console.log(`page: OK (navigateur sauté : ${why})`);
  process.exit(0);
};

const w = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const vaultDir = path.join(scratch, 'page-vault');
w(path.join(vaultDir, 'Alpha.md'), '# Alpha\n\nVoir [[Beta]] et [[Projets/Delta]]. #idee\n\n- [ ] Écrire le plan\n');
w(path.join(vaultDir, 'Beta.md'), '---\ntags: [cours]\n---\n# Beta\n\nRetour vers [[Alpha]], puis [[Gamma]].\n\n## Partie\n\nUn lien de plus.\n');
w(path.join(vaultDir, 'Gamma.md'), '# Gamma\n\nUne note de lien vers [[Beta]].\n');
// « en ligne uniquement » (simulated below): a PDF and the image of a note, never loaded without a click
const pdfObjs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'];
let pdfText = '%PDF-1.4\n';
const pdfOffs = pdfObjs.map((o, i) => { const at = pdfText.length; pdfText += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
pdfText += `xref\n0 ${pdfObjs.length + 1}\n0000000000 65535 f \n${pdfOffs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${pdfObjs.length + 1} /Root 1 0 R >>\nstartxref\n${pdfText.length}\n%%EOF\n`;
w(path.join(vaultDir, 'Nuage', 'Cours.pdf'), pdfText);
w(path.join(vaultDir, 'Nuage', 'Photo.md'), '# Photo\n\n![](n.png)\n');
w(path.join(vaultDir, 'Nuage', 'n.png'), 'png');
w(path.join(vaultDir, 'Projets', 'Delta.md'), '# Delta\n\nProjet lié à [[Alpha]]. #projet\n\n- [ ] Finir Delta 📅 2030-01-15\n');
// a loaded day: 15 tasks late, under « En retard » of « La journée »
// and one task due today, ticked from the list: the ring moves, the same task ticked everywhere
const ymdNow = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
w(path.join(vaultDir, 'Tâches.md'), '# Tâches\n\n' + Array.from({ length: 15 }, (_, i) => `- [ ] Retard ${i + 1} 📅 2026-01-${String(i + 1).padStart(2, '0')}\n`).join('') + `- [ ] Appeler mamie 📅 ${ymdNow()}\n`);

const t0 = Date.now();
let step = 'démarrage';
const until = async (fn, what, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) throw new Error(`${what} : rien après ${ms} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  // no public holiday: on 1 January or 25 December the sentence of the home page would begin by naming it
  assert.strictEqual((await fetch(origin + '/api/school', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{"holidays":"none"}' })).status, 200);
  const errors = [];
  const away = [];
  // every page of the test: errors collected, and nothing but the test server reached (the rest is refused)
  const watch = async (ctx) => {
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
      away.push(`${step} : ${r.request().method()} ${r.request().url()}`);
      return r.abort();
    });
    ctx.on('page', (p) => {
      p.on('pageerror', (e) => errors.push(`${step} : pageerror : ${e.message}`));
      p.on('console', (m) => { if (m.type() === 'error') errors.push(`${step} : console : ${m.text()}`); });
      p.on('dialog', (d) => { errors.push(`${step} : boîte ${d.type()} inattendue : ${d.message()}`); d.dismiss(); });
    });
  };
  try {
    // ---------- the page of the PC ----------
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
    await watch(ctx);
    await ctx.addInitScript(() => { try { if (!localStorage.getItem('cortex.graph3d')) { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortex.extras', '{"since":0,"map":true,"term":true}'); } } catch { /* */ } }); // the map in 2D, on a PC where Cortex has served (a first time: test_extras)
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000); page.setDefaultNavigationTimeout(20000); // a whole load is slow when other suites run on the same PC
    const shown = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return Boolean(e && !e.classList.contains('hidden') && !e.hidden && e.getClientRects().length > 0); }, sel);
    const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
    const current = () => page.evaluate(() => state.current?.id);
    const tabCount = () => page.$$eval('#tabList .tab', (t) => t.length);

    // without the secret of this launch: the page only says how to open Cortex (lib/local-auth.js)
    step = 'sans le secret local';
    const bare = await page.goto(origin + '/', { waitUntil: 'load' });
    assert.strictEqual(bare.status(), 401);
    assert.match(await page.textContent('h1'), /Ouvre Cortex/);
    errors.splice(0, errors.length, ...errors.filter((e) => !/^sans le secret local : console : .*401/.test(e))); // the 401 itself, expected
    // the address that `npm run serve` prints: sets the cookie (HttpOnly) and goes to the page; used once
    step = 'adresse d\'ouverture';
    const boot = origin + '/?k=' + new URL(srv.bootUrl()).searchParams.get('k');
    await page.goto(boot, { waitUntil: 'load' });
    assert.strictEqual(new URL(page.url()).pathname + new URL(page.url()).search, '/', 'redirected to the page');
    const cookie = (await ctx.cookies(origin)).find((c) => c.name === 'cortex_local_' + srv.port);
    assert.ok(cookie && cookie.httpOnly && cookie.sameSite === 'Strict' && cookie.value === srv.token, 'the cookie of the secret');
    assert.strictEqual((await (await chrome.newContext()).newPage().then((p) => p.goto(boot))).status(), 401, 'the address works once');

    step = 'accueil';
    await page.goto(origin + '/', { waitUntil: 'load' });
    await until(() => page.evaluate(() => document.querySelector('#layout')?.dataset.main === 'empty'), 'l\'accueil');
    await until(() => page.$('#tree .file[data-id="Alpha"]'), 'la note Alpha dans l\'arbre');
    // a closed popover (the event window of the home page...) is never drawn: a display rule must not override it
    const shownPops = await page.evaluate(() => [...document.querySelectorAll('[popover]')].filter((e) => !e.matches(':popover-open') && e.getClientRects().length).map((e) => e.id));
    assert.deepStrictEqual(shownPops, [], 'fenêtre fermée affichée sur l\'accueil');
    // ---------- Aujourd'hui (public/dashboard.js): one screen at 1440 × 900, a tile too full scrolls in itself ----------
    await page.setViewportSize({ width: 1440, height: 900 });
    await until(() => page.evaluate(() => !document.querySelector('#dashWeek').hasAttribute('aria-busy') && document.querySelector('#dashDay .trow')), 'la journée remplie');
    const homeScroll = (p) => p.evaluate(() => { const d = document.querySelector('.home'); return d.scrollHeight - d.clientHeight; });
    assert.ok(await homeScroll(page) <= 1, 'l\'accueil ne défile pas à 1440 × 900 : ' + await homeScroll(page));
    assert.strictEqual((await page.textContent('#dashSummary')).trim(), '15 en retard et 1 chose à faire.', 'la phrase');
    assert.strictEqual(await page.$$eval('#dashDay .c-is-late', (r) => r.length), 3, 'les premiers retards');
    assert.deepStrictEqual(await page.$$eval('#dashWeek .wd', (d) => d.map((x) => x.dataset.openDay)), Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i + 1); return ymdNow(d); }), 'six jours à partir de demain');
    assert.strictEqual(await shown('#dashRev'), false, 'rien à réviser : pas de tuile');
    // « 15 en retard »: all of them, the first one under the focus; the page does not grow
    step = 'jour chargé';
    await page.click('#dashSummary [data-late]');
    assert.strictEqual(await page.$$eval('#dashDay .c-is-late', (r) => r.length), 15, 'les 15 retards');
    assert.ok(await page.evaluate(() => document.activeElement.matches('#dashDay .c-is-late:nth-of-type(1) .ttext')), 'le focus sur le premier retard');
    assert.ok(await homeScroll(page) <= 1, 'l\'accueil ne défile pas avec un jour chargé');
    assert.ok(await page.evaluate(() => { const b = document.querySelector('#dashDay'); return b.scrollHeight > b.clientHeight; }), 'la journée défile en elle-même');
    // a small window: one column that scrolls, nothing wider than the window
    step = 'petite fenêtre';
    await page.setViewportSize({ width: 800, height: 600 });
    await until(async () => (await homeScroll(page)) > 0, 'l\'accueil défile en une colonne');
    assert.ok(await page.evaluate(() => { const d = document.querySelector('.home'); return d.scrollWidth <= d.clientWidth; }), 'pas de débordement à l\'horizontale');
    await page.setViewportSize({ width: 1440, height: 900 });

    // the expenses: « Dépenses » of the bar opens their screen; a card opens its mail
    step = 'écran des dépenses';
    // a reading overtaken with no other after it: over, never waiting for itself; and the next one reads
    await page.evaluate(async () => { for (const [read, st] of [[spendingBlock, spendState], [bankBlock, bankState]]) { const late = read(); st.seq++; await late; await read(); } });
    await page.evaluate(() => {
      window.spendingBlock = async () => {}; spendState.seq++; // the real (empty) answer, late, would take the place of this card
      const card = { key: 'k1', mails: ['Alpha'], subject: 'Votre commande', merchant: 'Boutique', date: '2026-12-10', desc: 'Commande', amount: 12, category: '', maybe: [] };
      window.testMoney = { account: { connected: true }, cards: [card], likely: [], categories: [], events: [], spent: {} };
      spendState.data = window.testMoney;
      moneyChanged();
    });
    const spendAct = () => page.evaluate(() => { const b = document.querySelector('#actSpend'); return [b.getClientRects().length > 0, b.classList.contains('alert')]; });
    assert.deepStrictEqual(await spendAct(), [true, false], '« Dépenses » dans la barre');
    // a key revoked in Mes Dépenses, or no answer: a dot on the button
    for (const d of [{ account: { connected: true, error: 'Mes Dépenses refuse la clé.' }, cards: [], likely: [] }, { account: { connected: true }, cards: [], likely: [], error: 'Mes Dépenses ne répond pas.' }]) {
      await page.evaluate((x) => { spendState.data = { categories: [], events: [], ...x }; moneyChanged(); }, d);
      assert.deepStrictEqual(await spendAct(), [true, true], 'un problème de Mes Dépenses se voit dans la barre');
    }
    await page.evaluate(() => { spendState.data = window.testMoney; moneyChanged(); });
    assert.deepStrictEqual(await spendAct(), [true, false]);
    await page.click('#actSpend');
    await until(() => shown('#spPile .sp-card'), 'l\'écran des dépenses');
    assert.strictEqual(await page.evaluate(() => { const d = document.documentElement; return d.scrollWidth - d.clientWidth; }), 0);
    await page.click('#spPile [data-note]');
    await until(async () => (await current()) === 'Alpha', 'le mail de la carte ouvert');
    assert.ok(!(await shown('#spendView')), 'l\'écran des dépenses quitté');
    await page.keyboard.press('Control+Shift+D');
    await until(() => page.evaluate(() => document.querySelector('#layout')?.dataset.main === 'empty'), 'retour à l\'accueil');
    // « Apprendre de tes dossiers »: its window closes when nothing is left to ask and nothing runs
    step = 'apprendre de tes dossiers';
    await page.evaluate(() => { learnSt = { ...learnSt, running: false, ask: [{ name: 'v', label: 'Cours', docs: 3 }] }; renderLearn(); });
    // one band at most: an account in trouble first, then the folders
    step = 'comptes en panne';
    const trouble = (ids, n) => page.evaluate(([l, k]) => cortexNeeds.set(!l.length ? [] : [{ id: 'account:' + l[0], items: l.map((id) => 'account:' + id), ids: l, keys: Object.fromEntries(l.map((id) => [id, id + k])), say: l.length > 1 ? `${l.length} comptes ne se mettent plus à jour` : `« Compte ${l[0]} » ne se met plus à jour`, why: '', act: 'sync', button: 'Réessayer', again: false }]), [ids, n]);
    const bands = () => page.$$eval('#dashBands > *', (l) => l.filter((x) => x.getClientRects().length).map((x) => x.id));
    assert.deepStrictEqual(await bands(), ['dashLearnBand']);
    await trouble(['a', 'b', 'c'], 1);
    assert.deepStrictEqual(await bands(), ['dashHealth'], 'une seule bande, la panne d\'abord');
    assert.deepStrictEqual(await page.$$eval('#dashHealth .need', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim())), ['3 comptes ne se mettent plus à jour. Réessayer'], 'une seule ligne');
    await page.click('#dashHealth [data-need-hide]');
    assert.deepStrictEqual(await bands(), ['dashLearnBand'], 'masquée : la suivante prend sa place');
    assert.deepStrictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cortexHealthHidden'))), { a: 'a1', b: 'b1', c: 'c1' });
    await trouble(['a'], 2);
    assert.strictEqual(await page.$$eval('#dashHealth .c-b', (r) => r.length), 1, 'un compte : son nom et le bouton qui répare');
    await page.evaluate(() => { cortexNeeds.set([]); localStorage.removeItem('cortexHealthHidden'); });
    step = 'apprendre de tes dossiers';
    await page.click('#dashLearnOpen');
    await until(() => shown('#dashLearnModal'), 'la fenêtre des dossiers');
    await page.evaluate(() => { learnSt = { ...learnSt, running: false, ask: [] }; renderLearn(); });
    assert.ok(!(await shown('#dashLearnModal')), 'plus rien à demander : la fenêtre se ferme');
    assert.deepStrictEqual(await bands(), []);

    // what the box understood lies over the tiles, moves nothing, and steps aside when the user goes elsewhere
    step = 'case d\'ajout';
    const dayTop = () => page.evaluate(() => document.querySelector('.day-g').getBoundingClientRect().top);
    const top0 = await dayTop();
    await page.fill('#dashInput', 'Coiffeur vendredi 15h30');
    await until(() => page.isVisible('#dashAdd .c-add-got'), 'ce que la case a compris');
    const over = await page.evaluate(() => { const o = document.querySelector('#dashAdd .c-add-got').getBoundingClientRect(); return [[o.left + 6, o.bottom - 6], [o.right - 6, o.bottom - 6], [o.left + o.width / 2, o.top + 6]].map(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.c-add-got'))); });
    assert.deepStrictEqual([over, await dayTop()], [[true, true, true], top0], 'par-dessus les tuiles, rien ne bouge');
    await page.click('#dashDayTitle');
    assert.deepStrictEqual([await page.isVisible('#dashAdd .c-add-got'), await page.inputValue('#dashInput')], [false, 'Coiffeur vendredi 15h30'], 'le volet s\'écarte, la phrase reste');
    await page.fill('#dashInput', '');

    // a task ticked: ticked everywhere and the ring moves at once, before the server answers
    step = 'case cochée';
    assert.deepStrictEqual([await page.textContent('#dashRingDone'), await page.textContent('#dashRingTotal')], ['0', '16'], '15 en retard et une pour aujourd\'hui');
    let release;
    const held = new Promise((r) => { release = r; });
    const toggles = [];
    await page.route('**/api/tasks/toggle', async (r) => { const out = await r.fetch(); toggles.push([r.request().postDataJSON().done, out.status()]); await held; return r.fulfill({ response: out }); });
    await page.route('**/api/dashboard*', async (r) => { await held; return r.fallback(); });
    await page.click('#dashTasks .trow:has-text("Appeler mamie") .tcheck');
    await until(() => page.evaluate(() => document.querySelector('#dashRingDone').textContent === '1'), 'l\'anneau avance');
    const mamie = await page.evaluate(() => [...document.querySelectorAll('.trow')].filter((r) => r.textContent.includes('Appeler mamie')).map((r) => r.classList.contains('done') && r.querySelector('.tcheck').checked));
    assert.ok(mamie.length === 2 && mamie.every(Boolean), 'cochée partout (journée et liste) : ' + mamie);
    // décochée puis recochée, l'une dans la journée, l'autre dans la liste, avant la première réponse : chaque geste compte
    await until(() => toggles.length === 1, 'la première coche partie');
    await page.click('#dashDay .trow:has-text("Appeler mamie") .tcheck');
    await page.click('#dashTasks .trow:has-text("Appeler mamie") .tcheck');
    release();
    await until(() => toggles.length === 3, 'les trois gestes partis');
    assert.deepStrictEqual(toggles, [[true, 200], [false, 200], [true, 200]], 'aucun geste refusé');
    await page.unroute('**/api/tasks/toggle');
    await page.unroute('**/api/dashboard*');
    const tasksMd = () => fs.readFileSync(path.join(vaultDir, 'Tâches.md'), 'utf8');
    await until(() => tasksMd().includes('- [x] Appeler mamie'), 'la case écrite dans la note');
    await page.reload({ waitUntil: 'load' });
    await until(() => page.evaluate(() => document.querySelector('#dashRingDone').textContent === '1' && document.querySelector('#dashRingTotal').textContent === '16'), 'l\'anneau relu du serveur');
    assert.ok(await page.evaluate(() => Number(document.querySelector('#dashRing .ring-v').style.strokeDashoffset) > 55), 'l\'anneau presque vide : 1 sur 16');

    // the menu of a task: its text changed (the date stays), put off, deleted in two clicks
    step = 'menu d\'une tâche';
    const menu = async (text) => { await page.click(`#dashDay .trow:has-text("${text}") .ttext`); await until(() => page.evaluate(() => document.querySelector('#dashPop').matches(':popover-open')), 'le menu de ' + text); };
    await menu('Retard 1');
    await page.click('#dashPopEdit');
    await page.fill('#dashPopText', 'Rappeler Léa');
    // the note changed meanwhile: the text typed stays, and can be sent again
    await page.route('**/api/tasks/edit', (r) => r.fulfill({ status: 409, json: { error: 'changé' } }));
    await page.keyboard.press('Enter');
    await until(() => page.evaluate(() => /Ton texte est gardé ici/.test(document.querySelector('#dashPopErr').textContent)), 'la note a changé : dit dans le menu');
    assert.strictEqual(await page.inputValue('#dashPopText'), 'Rappeler Léa');
    await page.unroute('**/api/tasks/edit');
    errors.splice(0, errors.length, ...errors.filter((e) => !/^menu d'une tâche : console : .*409/.test(e))); // the 409 itself, expected
    await until(() => page.isEnabled('#dashPopSave'), 'prêt pour un autre essai');
    await page.click('#dashPopSave');
    await until(() => tasksMd().includes('- [ ] Rappeler Léa 📅 2026-01-01'), 'le texte changé dans la note, sa date gardée');
    await until(() => page.evaluate(() => [...document.querySelectorAll('#dashDay .ttext')].some((b) => b.textContent === 'Rappeler Léa')), 'écrit sur la page');
    assert.ok(await page.evaluate(() => !document.querySelector('#dashPop').matches(':popover-open')), 'le menu fermé');
    await menu('Rappeler');
    await page.click('#dashPop [data-due="tomorrow"]');
    await until(() => page.evaluate(() => /Rappeler/.test(document.querySelector('#dashWeek .wd').textContent)), 'reportée à demain');
    await menu('Retard 2');
    await page.click('#dashPopRemove');
    assert.ok(tasksMd().includes('Retard 2 '), 'un clic ne supprime pas');
    await page.click('#dashPopRemove');
    await until(() => !tasksMd().includes('Retard 2 '), 'supprimée au second clic');

    // ---------- a full home page, made of false data ----------
    const plus = (n) => { const d = new Date(`${ymdNow()}T12:00:00`); d.setDate(d.getDate() + n); return ymdNow(d); };
    const when = (n, hm) => new Date(`${plus(n)}T${hm}:00`).toISOString();
    const ev = (id, title, n, a, b, more = {}) => ({ id, title, start: when(n, a), end: b ? when(n, b) : null, allDay: false, ...more });
    const LONG = 'Réunion parents-professeurs exceptionnellement longue avec anticonstitutionnellement';
    const full = () => ({
      events: [ev('l1', 'Maths', 0, '08:00', '09:00', { lesson: true }), ev('l2', 'Anglais', 0, '09:00', '10:00', { lesson: true }), ev('now', 'Cours long', 0, '10:00', '12:00', { location: 'Salle 3' }), ev('next', 'Point <b>gras</b>', 0, '11:15'), ev('soir', LONG, 0, '18:00', '19:00', { location: 'Gymnase' }),
        ev('d1', 'Appel court', 1, '10:00', '10:30'), ev('d2', 'Réunion <b>gras</b>', 1, '10:15', '11:15', { location: 'Salle <i>4</i>' }), ev('d3', LONG, 1, '11:00', '13:00'), { ...ev('v', 'Vacances de Noël - Zone A', 2, '00:00'), allDay: true, vacances: true }],
      tasks: Array.from({ length: 12 }, (_, i) => ({ text: (i % 3 ? 'DM sur les suites ' : LONG + ' ') + i, subject: i % 2 ? 'Maths' : 'Sciences économiques et sociales', note: 'Tâches', noteTitle: 'Tâches', line: 200 + i, raw: '- [ ] x', due: plus(i - 3), done: false, kind: i % 4 ? 'devoir' : 'task' })),
      exams: [{ key: 'x1', title: 'Contrôle commun de sciences économiques et sociales sur la mondialisation', subject: 'Maths', date: plus(8), countdown: 'dans 8 jours', revisions: [plus(5)], planned: [] }, { key: 'x2', title: 'Oral blanc', subject: 'Français', date: plus(14), countdown: 'dans 14 jours', revisions: [plus(11)], planned: [plus(11)] }],
      flashcards: { due: 9, fresh: 5, decks: [{ key: 'maths', name: 'Maths', due: 9, fresh: 5, total: 40 }], aside: [] },
      holidays: [{ date: plus(3), name: 'Noël' }], projects: [{ name: 'Permis', note: 'Projets/Delta', done: 3, total: 8, next: { text: 'Déposer le dossier' } }], readLater: [{ id: 'Alpha', title: 'Un article', site: 'exemple.fr', saved: plus(-1) }],
      calendars: 1,
    });
    const openHome = async ({ hour = '10:45', change = () => {}, before = null, media = null } = {}) => {
      const p = await ctx.newPage();
      p.setDefaultTimeout(5000); p.setDefaultNavigationTimeout(20000);
      if (media) await p.emulateMedia(media);
      if (before) await before(p); else await p.clock.setFixedTime(new Date(`${ymdNow()}T${hour}:00`));
      await p.setViewportSize({ width: 1440, height: 900 });
      await p.route('**/api/dashboard*', async (r) => { const resp = await r.fetch(); const j = Object.assign(await resp.json(), full()); change(j); return r.fulfill({ response: resp, json: j }); });
      await p.goto(origin + '/', { waitUntil: 'load' });
      await until(() => p.evaluate(() => document.querySelector('#dashDay .trow') && !document.querySelector('#dashWeek').hasAttribute('aria-busy') && !document.querySelector('#dash').classList.contains('c-enter')), 'l\'accueil rempli');
      return p;
    };

    step = 'la journée';
    const side = await openHome();
    const lines = () => side.$$eval('#dashDay > *', (l) => l.map((x) => (x.matches('.c-now') ? '★ ' + x.textContent : x.dataset.ev || (x.dataset.lessons ? 'cours ' + x.dataset.lessons : x.matches('.c-sec') ? x.textContent : x.matches('.trow') ? 'tâche' : x.textContent))));
    assert.deepStrictEqual(await lines(), ['En retard', 'tâche', 'tâche', 'tâche', 'cours 1', 'now', '★ 10:45', 'next', 'soir', "À faire aujourd'hui", 'tâche'], 'retards, rendez-vous, l\'heure à sa place, puis à faire');
    assert.match(await side.textContent('#dashSummary'), /^3 en retard et 1 chose à faire\. Dans 30 min : Point <b>gras<\/b>\.$/);
    assert.deepStrictEqual(await side.evaluate(() => [document.querySelector('#dashDay [data-lessons]').classList.contains('past'), document.querySelector('#dashDay [data-ev="now"]').classList.contains('cur'), document.querySelectorAll('#dashDay b').length]), [true, true, 0], 'fini, en cours, et un titre jamais en HTML');
    await side.click('#dashDay [data-lessons="1"]');
    assert.deepStrictEqual((await lines()).slice(4, 8), ['cours 0', 'l1', 'l2', 'now'], 'les cours un par un');
    await side.keyboard.press('Enter'); // the focus is on « Regrouper les cours »
    assert.strictEqual((await lines())[4], 'cours 1');
    await side.click('#dashDay [data-ev="next"]');
    await until(() => side.evaluate(() => document.querySelector('#evPop').matches(':popover-open') && document.querySelector('#evPopTitle').textContent === 'Point <b>gras</b>'), 'la fenêtre du rendez-vous');
    await side.keyboard.press('Escape');
    assert.deepStrictEqual(await side.$$eval('#dashWeek .wh em', (l) => l.map((x) => [x.textContent, x.title])), [['vacances', 'Vacances de Noël - Zone A'], ['Noël', 'Noël']], 'vacances et férié à côté de la date');

    step = 'réviser';
    assert.match(await side.textContent('#dashExam'), /dans 8 jours.*1 autre.*Contrôle commun/s);
    await side.click('#dashExamMore');
    await side.click('#frameMenu [role="menuitem"]:has-text("Oral blanc")');
    assert.match(await side.textContent('#dashExam'), /dans 14 jours.*Oral blanc/s, 'l\'autre contrôle');
    assert.deepStrictEqual([await side.isVisible('#dashExamPlan'), await side.evaluate(() => document.activeElement.id)], [false, 'dashExamMore'], 'ses révisions sont prévues');
    assert.match(await side.textContent('#dashExamOk'), /^Révisions prévues /);

    // the lists: an empty one has no tab, the arrows move between tabs, the choice kept on this PC
    step = 'onglets de l\'accueil';
    const tabState = () => side.evaluate(() => [...document.querySelectorAll('#dashListsTile [role="tab"]')].filter((b) => b.getClientRects().length).map((b) => {
      const p = document.getElementById(b.getAttribute('aria-controls'));
      return `${b.dataset.tab}:${b.getAttribute('aria-selected')}:${b.tabIndex}:${Boolean(p && p.getClientRects().length)}`;
    }).join(' '));
    assert.strictEqual(await tabState(), 'hw:true:0:true tasks:false:-1:false proj:false:-1:false read:false:-1:false', 'Devoirs d\'abord, un seul panneau');
    await side.focus('#dashListsTile [data-tab="hw"]');
    await side.keyboard.press('ArrowRight');
    assert.strictEqual(await tabState(), 'hw:false:-1:false tasks:true:0:true proj:false:-1:false read:false:-1:false', 'flèche droite : Tâches');
    assert.strictEqual(await side.evaluate(() => document.activeElement.dataset.tab), 'tasks', 'le focus suit');
    await side.keyboard.press('End');
    assert.match(await tabState(), /read:true:0:true$/, 'Fin : À lire');
    await side.reload({ waitUntil: 'load' });
    await until(() => side.isVisible('#dashRead [data-note="Alpha"]'), 'onglet retenu');
    await side.keyboard.press('Control+p');
    await side.keyboard.type('nouveau projet');
    await side.keyboard.press('Enter');
    await until(() => side.evaluate(() => document.activeElement.id === 'dashProjectName'), '« Nouveau projet » depuis la recherche');
    await side.keyboard.press('Escape');
    await side.click('#dashListsTile [data-tab="hw"]');

    // every tile holds what it shows, whatever the size, the panel beside it and the width of the font
    step = 'tailles et polices';
    const fits = () => side.evaluate(() => {
      const out = []; const home = document.querySelector('.home');
      if (home.scrollWidth > home.clientWidth) out.push('défile en largeur');
      if (home.scrollHeight > home.clientHeight + 1) out.push('défile');
      for (const t of document.querySelectorAll('.t-hero, .dash .c-tile, .fc, .wd, .dash .c-th')) {
        if (!t.getClientRects().length) continue;
        const T = t.getBoundingClientRect();
        for (const e of t.querySelectorAll('button, h1, h2, b, p, input, span, em, small')) {
          const r = e.getBoundingClientRect(); const c = getComputedStyle(e);
          if (r.width < 2 || c.clipPath !== 'none' || e.closest('.c-tabs, .c-add, .c-now')) continue;
          const n = `${t.id || t.className} : ${e.id || e.className || e.tagName} « ${e.textContent.trim().slice(0, 20)} »`;
          if (r.right > T.right + 1 || r.left < T.left - 1) out.push(`sort de ${n}`);
          if (!t.matches('.wd') && (r.bottom > T.bottom + 1 || r.top < T.top - 1) && !e.closest('.t-scroll, .week, .exam')) out.push('sort en bas de ' + n);
          if (e.matches('.c-b')) { const g = document.createRange(); g.selectNodeContents(e); if (new Set([...g.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.top / 8))).size > 1) out.push('sur deux lignes : ' + n); }
        }
      }
      // « Prévoir les révisions » : entier, au-dessus des fiches, sous la souris, sans défiler, même sous un titre de deux lignes
      const plan = document.querySelector('#dashExamPlan');
      if (plan.getClientRects().length && home.scrollHeight <= home.clientHeight + 1) {
        const P = plan.getBoundingClientRect(); const F = document.querySelector('#dashCardsBlock').getBoundingClientRect();
        if (F.height && P.bottom > F.top + 1) out.push('« Prévoir les révisions » passe sous les fiches');
        const over = document.querySelector('#rightPanel').getBoundingClientRect(); // l'assistant ouvert par-dessus la page
        const x = P.left + P.width / 2;
        if (!(over.width && x > over.left)) for (const y of [P.top + 3, P.bottom - 3]) if (document.elementFromPoint(x, y) !== plan) out.push('« Prévoir les révisions » est couvert');
      }
      return [...new Set(out)];
    });
    const font = (f) => side.evaluate((x) => { document.querySelector('#tmpFont')?.remove(); if (!x) return; const s = document.createElement('style'); s.id = 'tmpFont'; document.head.append(s); s.sheet.insertRule(`* { font-family: ${x} !important; }`); }, f);
    for (const f of ['', 'Arial, "Liberation Sans"', 'Verdana, "DejaVu Sans"']) {
      await font(f);
      for (const [w, h] of [[1000, 600], [1093, 614], [1366, 768], [1440, 900], [1534, 935], [1920, 1080]]) for (const panel of [false, true]) {
        await side.setViewportSize({ width: w, height: h });
        await side.evaluate((on) => { window.setPanel(on); if (on) window.setRightTab('ai'); }, panel);
        await until(() => side.evaluate(() => !document.querySelector('.c-enter')), 'les lignes posées');
        const bad = await fits();
        assert.ok(!bad.length, `${w} × ${h}, assistant ${panel ? 'ouvert' : 'fermé'}, police ${f || 'de Cortex'} : ${bad.join(' ; ')}`);
      }
    }
    await font('');
    await side.evaluate(() => window.setPanel(false));
    await side.setViewportSize({ width: 700, height: 800 });
    assert.deepStrictEqual((await fits()).filter((x) => x !== 'défile'), [], 'une colonne');
    assert.deepStrictEqual(await side.$$eval('.day-g > .c-tile', (l) => l.map((x) => [x.getBoundingClientRect().top, x.className.split(' ')[1]]).sort((a, b) => a[0] - b[0]).map((x) => x[1])), ['t-day', 't-rev', 't-list', 't-week'], 'l\'ordre en une colonne');

    // a day that opens in its tile: the frieze (events at the same time all reachable, a title as text), what is to do
    step = 'jour ouvert';
    await side.setViewportSize({ width: 1440, height: 900 });
    await side.focus('#dashWeek .wd');
    await side.keyboard.press('Enter');
    await until(() => side.isVisible('#dashDayOpen .frise'), 'le jour s\'ouvre');
    assert.ok(await side.evaluate(() => document.activeElement.matches('[data-day-close]')), 'le focus sur Fermer');
    assert.strictEqual(await side.isVisible('#dashWeek'), false, 'à la place de la semaine : rien à atteindre dessous');
    assert.match(await side.textContent('#dashDayOpen h3'), /^[A-ZÉ][a-zéû]+ \d{1,2} [a-zéû]+$/);
    assert.strictEqual((await side.$$eval('#dashDayOpen .hr', (s) => s.map((x) => x.textContent))).join(' '), '8 h 9 h 10 h 11 h 12 h 13 h 14 h 15 h 16 h 17 h 18 h 19 h 20 h');
    const blocks = await side.evaluate(() => [...document.querySelectorAll('#dashDayOpen .blk')].map((b) => {
      const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 8));
      return [b.dataset.ev, hit === b || b.contains(hit)];
    }));
    assert.deepStrictEqual(blocks.sort(), [['d1', true], ['d2', true], ['d3', true]], 'chaque bloc visible et atteignable');
    const html = await side.evaluate(() => { const b = document.querySelector('#dashDayOpen .blk[data-ev="d2"]'); return { text: b.textContent, tags: b.querySelectorAll('i, b b').length }; });
    assert.ok(html.text.includes('Réunion <b>gras</b>') && html.text.includes('Salle <i>4</i>') && html.tags === 0, 'titre et lieu en texte : ' + html.text);
    // a refresh keeps the day and the focus; Escape in a popover closes it alone
    const refresh = async () => { const w = side.waitForResponse((r) => r.url().includes('/api/dashboard')); await side.evaluate(() => window.Dashboard.changed()); await w; await side.waitForTimeout(200); };
    await side.focus('#dashDayOpen .trow .tcheck');
    await refresh();
    assert.ok(await side.evaluate(() => document.activeElement.matches('#dashDayOpen .trow .tcheck')), 'le focus reste sur la case');
    await side.click('#dashDecksBtn');
    await side.keyboard.press('Escape');
    assert.ok(await side.isVisible('#dashDayOpen .frise'), 'Échap dans les paquets laisse le jour ouvert');
    await side.focus('#dashDayOpen [data-day-close]');
    await side.keyboard.press('Escape');
    assert.deepStrictEqual([await side.isVisible('#dashDayOpen'), await side.evaluate(() => document.activeElement.matches('#dashWeek .wd'))], [false, true], 'Échap le referme, le focus revient au jour');
    // six days further, and back
    await side.click('#dashNext');
    await until(() => side.evaluate((d) => document.querySelector('#dashWeek .wd').dataset.openDay === d, plus(7)), 'les six jours d\'après');
    assert.strictEqual(await side.isVisible('#dashToday'), true);
    await side.click('#dashToday');
    await until(() => side.evaluate((d) => document.querySelector('#dashWeek .wd').dataset.openDay === d, plus(1)), 'retour');
    await side.close();

    // nothing planned, no agenda: what to do about it. A page that does not load says so, and tries again
    step = 'vide et en panne';
    let down = true;
    const bareHome = await ctx.newPage();
    bareHome.setDefaultTimeout(5000);
    await bareHome.route('**/api/dashboard*', (r) => (down ? r.fulfill({ status: 500, json: { error: 'Disque illisible.' } }) : r.fulfill({ json: { tasks: [], events: [], holidays: [], exams: [], projects: [], readLater: [], flashcards: null, calendars: 0, writable: [], subjects: [] } })));
    await bareHome.goto(origin + '/', { waitUntil: 'load' });
    await until(() => bareHome.isVisible('#dashDay [data-retry]'), 'la panne dite');
    assert.match(await bareHome.textContent('#dashDay'), /Ta journée ne se charge pas\..*Disque illisible/s);
    down = false;
    await bareHome.click('#dashDay [data-retry]');
    await until(() => bareHome.isVisible('#dashDay [data-accounts]'), 'vide');
    assert.match(await bareHome.textContent('#dashDay'), /Rien de prévu aujourd'hui\..*Brancher un agenda/s);
    assert.match(await bareHome.textContent('#dashHomework'), /Aucun devoir/);
    errors.splice(0, errors.length, ...errors.filter((e) => !/^vide et en panne : console : .*500/.test(e))); // the 500 itself, expected
    await bareHome.close();

    // « Paquets » open: the redraw of every minute leaves its rows (and the focus in them) alone
    step = 'paquets ouverts';
    const tick = await openHome({ before: (p) => p.clock.install({ time: new Date(`${ymdNow()}T09:00:00`) }) }).catch((e) => { throw e; });
    await tick.click('#dashDecksBtn');
    await until(() => tick.evaluate(() => document.querySelector('#dashDecks').matches(':popover-open')), 'les paquets ouverts');
    await tick.evaluate(() => { const b = document.querySelector('#dashCards [data-fc-go]'); b.dataset.mark = '1'; b.focus(); });
    await tick.clock.runFor(61000);
    assert.ok(await tick.evaluate(() => { const b = document.querySelector('#dashCards [data-fc-go]'); return b.dataset.mark === '1' && document.activeElement === b; }), 'les paquets ne sont pas redessinés sous le focus');
    await tick.keyboard.press('Escape');
    // and the star follows the hour
    await tick.clock.runFor(61000);
    assert.match(await tick.textContent('#dashDay .c-now'), /9:0[2-4]/, 'l\'étoile suit l\'heure');
    await tick.close();

    // the lines settle once per opening, never at a redraw, never under reduced motion; no tile tilts any more
    step = 'mouvement';
    const enters = (p) => p.addInitScript(() => {
      window.__enters = 0;
      new window.MutationObserver((list) => { if (list.some((m) => m.target.id === 'dash' && m.target.classList.contains('c-enter') && !String(m.oldValue || '').split(' ').includes('c-enter'))) window.__enters++; })
        .observe(document, { attributes: true, attributeFilter: ['class'], attributeOldValue: true, subtree: true });
    });
    for (const [reducedMotion, n] of [['reduce', 0], ['no-preference', 1]]) {
      const p = await openHome({ media: { reducedMotion }, before: enters });
      await until(() => p.evaluate((k) => window.__enters === k, n), 'l\'entrée, ' + reducedMotion);
      await p.waitForTimeout(1200);
      assert.ok(await p.evaluate(() => !document.querySelector('#dash').classList.contains('c-enter')), 'c-enter retirée');
      await p.evaluate(() => window.Dashboard.changed());
      await p.waitForTimeout(700);
      assert.strictEqual(await p.evaluate(() => window.__enters), n, 'un redessin ne rejoue pas l\'entrée');
      await p.hover('#dashListsTile');
      assert.ok(await p.evaluate(() => [...document.querySelectorAll('#dash .c-tile')].every((t) => getComputedStyle(t).transform === 'none')), 'une tuile ne bouge pas sous la souris');
      await p.close();
    }

    step = 'cadre';
    await page.click('#actNotes');
    await until(() => shown('#tree'), 'Notes, avec ses dossiers');
    // a row of the notes panel slides 3 px under the mouse
    await page.hover('#tree .file[data-id="Alpha"]');
    await until(() => page.evaluate(() => /matrix\(1, 0, 0, 1, 3, 0\)/.test(getComputedStyle(document.querySelector('#tree .file[data-id="Alpha"]')).transform)), 'la ligne glisse de 3 px', 2000);
    await page.mouse.move(700, 450);
    // no label of the left bar is clipped by its button
    const clipped = await page.evaluate(() => [...document.querySelectorAll('.act')].filter((a) => a.offsetParent && a.scrollWidth > a.clientWidth).map((a) => a.id || a.textContent.trim()));
    assert.deepStrictEqual(clipped, [], 'libellés rognés dans la barre de gauche');
    // each button lies inside the dock (nothing cut by its edge), at two sizes
    const dockCheck = () => page.evaluate(() => {
      const d = document.querySelector('.activity'); const r = d.getBoundingClientRect(); const out = [];
      if (d.scrollWidth > d.clientWidth) out.push('dock défile à l\'horizontale');
      for (const a of d.querySelectorAll('.act')) { if (!a.offsetParent) continue; const b = a.getBoundingClientRect(); if (b.left < r.left + 1 || b.right > r.right - 1) out.push((a.id || a.textContent.trim()) + ' sort de la barre'); }
      return out;
    });
    for (const [w, h] of [[1440, 900], [1000, 800]]) {
      await page.setViewportSize({ width: w, height: h });
      assert.deepStrictEqual(await dockCheck(), [], 'boutons coupés par le dock à ' + w);
    }
    // a narrow window: the responsive rules win, the main view is not squeezed into the rail column
    await page.setViewportSize({ width: 700, height: 800 });
    await page.click('#actHome');
    const homeW = await page.evaluate(() => document.querySelector('.layout > .main').getBoundingClientRect().width);
    assert.ok(homeW >= 600, 'vue principale écrasée à 700 px : ' + homeW);
    await page.click('#actNotes');
    await page.setViewportSize({ width: 1000, height: 800 });
    const strip = await page.evaluate(() => { const m = document.querySelector('.layout > .main').getBoundingClientRect(); return document.documentElement.clientWidth - m.right; });
    assert.ok(strip <= 13, 'bande vide à droite à 1000 px : ' + strip);
    await page.setViewportSize({ width: 1300, height: 850 });

    step = 'note';
    await page.click('#tree .file[data-id="Alpha"]');
    await until(async () => (await current()) === 'Alpha', 'Alpha ouverte');
    await page.click('#modeSeg button[data-mode="edit"]');
    await page.click('#editor');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\nUne ligne tapée dans Chromium.');
    await page.keyboard.press('Control+s');
    await until(() => fs.readFileSync(path.join(vaultDir, 'Alpha.md'), 'utf8').includes('Une ligne tapée dans Chromium.'), 'Alpha enregistrée');
    for (const m of ['read', 'split', 'edit']) await page.click(`#modeSeg button[data-mode="${m}"]`);
    await page.dblclick('#tabList .tab.active'); // kept: no longer a preview

    step = 'Ctrl+P';
    await page.keyboard.press('Control+p');
    await until(() => shown('#switcher'), 'la fenêtre Ctrl+P');
    await page.keyboard.type('Delta');
    await until(() => page.$('#switcherList :is(.item, .sw-item, div, button)'), 'une proposition');
    await page.keyboard.press('Enter');
    await until(async () => (await current()) === 'Projets/Delta', 'Delta ouverte par Ctrl+P');
    await page.dblclick('#tabList .tab.active');

    step = 'recherche';
    const ready = () => until(() => page.evaluate(() => !sw.busy), 'la réponse');
    await page.keyboard.press('Control+Shift+F');
    await page.fill('#switcherInput', 'lien');
    await ready();
    await page.click('#switcherList .sw-item:not(.cmd)');
    await until(async () => ['Beta', 'Gamma'].includes(await current()), 'un résultat ouvert');

    step = 'recherche dans les mails';
    for (const [uid, subject, text, days] of [[1, 'Offre de novembre', 'Un lien, des liens, encore un lien et ce lien.', 40], [2, 'lien', 'lien', 0], [3, 'Lien du cours', 'Le lien demandé.', 3]]) {
      const m = require(repo + '/lib/items').mailItem({ uid, date: Date.now() - days * 864e5, subject, text, from: { address: 'x@exemple.fr' } }, { id: 'essai', label: 'Moi' });
      srv.vault.items.set(m.id, m);
    }
    srv.vault._ver++;
    const found = () => page.$$eval('#switcherList .sw-item:not(.create) .t b', (l) => l.map((e) => e.textContent.trim()));
    await page.keyboard.press('Control+p');
    await page.fill('#switcherInput', 'lien');
    await ready();
    assert.strictEqual((await found())[0], 'lien', 'le mail dont l\'objet est la recherche, en premier');
    assert.ok((await found()).includes('Beta'), 'les notes aussi');
    await page.click('#swFilters [data-k="mails"]');
    await page.click('#swRecent');
    await ready();
    assert.strictEqual((await found()).join('|'), 'lien|Lien du cours|Offre de novembre', 'les mails seulement, par date');
    await page.fill('#switcherInput', '');
    await ready();
    assert.strictEqual((await found()).join('|'), 'lien|Lien du cours|Offre de novembre', 'rien de tapé : les derniers mails');
    // an étiquette clicked in a note is looked for everywhere
    await page.evaluate(() => searchFor('#projet'));
    await ready();
    assert.ok((await found()).includes('Delta'), 'l\'étiquette dans les notes');
    await page.keyboard.press('Escape');

    step = 'carte';
    await page.click('#sideTabs [data-side="files"]');
    await page.keyboard.press('Control+g');
    await until(() => shown('#graphView'), 'la carte');
    assert.strictEqual(await page.isChecked('#g3d'), false, 'la carte en 2D');
    await until(() => page.$('#graphCanvas canvas'), 'la carte dessinée');
    await page.waitForTimeout(500);
    await page.click('#gClose');
    await until(async () => !(await shown('#graphView')), 'la carte fermée');

    step = 'Réglages';
    await page.keyboard.press('Control+,');
    await until(() => shown('#prefsView'), 'les Réglages');
    await esc();
    await until(async () => !(await shown('#prefsView')), 'les Réglages fermés');

    step = 'assistant';
    await page.keyboard.press('Control+Shift+A');
    await until(() => shown('#aiInput'), 'l\'assistant');
    await page.waitForFunction(() => aiState.configured !== null); // eslint-disable-line no-undef -- côté page
    await page.waitForTimeout(200);
    // without an engine (no Claude account nor key, as in the CI): its set-up, and nothing else to click
    assert.strictEqual(await shown('#aiConvs'), !(await shown('#aiSetup')), 'Conversations, ou le branchement');
    if (await shown('#aiConvs')) {
      await page.click('#aiConvs');
      await until(() => shown('#aiChatsClose'), 'les conversations');
      await page.click('#aiChatsClose');
      await until(() => shown('#aiInput'), 'la case revient');
      await page.fill('#aiInput', 'Rien ne part : la question n\'est jamais envoyée.');
      await page.fill('#aiInput', '');
    }

    await page.focus('#aiInput').catch(() => {});
    await page.evaluate(() => window.closePanel());

    step = 'comptes';
    await page.click('#actPrefs');
    await page.click('#prefsNav button:has-text("Mails et agendas")');
    await until(() => shown('#accShare'), 'la rubrique Mails et agendas');
    if (!(await shown('#accTypes'))) await page.evaluate(() => openAccForm('gall')); // aucun compte : « Brancher un compte » n'est pas encore là
    for (const t of await page.$$eval('#accTypes [data-acc]', (bs) => bs.map((b) => b.dataset.acc))) {
      await page.click(`#accTypes [data-acc="${t}"]`);
      await page.waitForTimeout(80);
    }
    await esc();
    await until(async () => !(await shown('#prefsView')), 'les Réglages fermés');

    step = 'corbeille';
    await page.keyboard.press('Control+Shift+E');
    await page.click('#tree .file[data-id="Gamma"]');
    await until(async () => (await current()) === 'Gamma', 'Gamma ouverte');
    await page.click('#btnNoteMore');
    await page.click('#frameMenu [role=menuitem]:has-text("Supprimer")');
    await until(() => !fs.existsSync(path.join(vaultDir, 'Gamma.md')), 'Gamma à la corbeille');
    await page.click('#vaultBtn');
    await page.click('#frameMenu [role=menuitem]:has-text("Corbeille")');
    await until(() => shown('#trashModal'), 'la corbeille');
    await until(() => page.$('#trashList [data-restore]'), 'Gamma dans la corbeille');
    await page.click('#trashList [data-restore]');
    await until(() => fs.existsSync(path.join(vaultDir, 'Gamma.md')), 'Gamma restaurée');
    await esc();

    step = 'onglets';
    await page.click('#tree .file[data-id="Beta"]');
    await until(async () => (await current()) === 'Beta', 'Beta ouverte');
    await page.dblclick('#tabList .tab.active');
    const before = await tabCount();
    assert.ok(before >= 3, `des onglets gardés : ${before}`);
    await page.keyboard.press('Control+w');
    await until(async () => (await tabCount()) === before - 1, 'un onglet fermé');
    await page.keyboard.press('Control+Shift+T');
    await until(async () => (await tabCount()) === before, 'l\'onglet rouvert');
    await page.keyboard.press('Control+Tab');
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+Shift+D');
    await until(() => page.evaluate(() => document.querySelector('#layout')?.dataset.main === 'empty'), 'retour à l\'accueil');
    step = 'rechargement';
    await page.reload({ waitUntil: 'load' });
    await until(async () => (await tabCount()) === before, 'les onglets gardés après rechargement');

    // a PDF and an image « en ligne uniquement »: « Lire ce fichier » and a placeholder, the server never asked for them
    step = 'en ligne uniquement';
    const realCloud = srv.vault.cloud;
    srv.vault.cloud = { isCloudOnly: async (f) => /Cours\.pdf$|n\.png$/.test(f) };
    const served = [];
    page.on('response', (r) => { if (/\/api\/file\?|\/file\//.test(r.url())) served.push(r.status()); });
    await page.evaluate(() => openNote('Nuage/Cours.pdf'));
    await until(() => shown('#pdfCloud [data-cloud-read]'), '« Lire ce fichier » du PDF');
    assert.ok(!(await shown('#pdfFrame')), 'no viewer loaded');
    await page.evaluate(() => openNote('Nuage/Photo'));
    await page.click('#modeSeg button[data-mode="read"]');
    await until(() => page.$('.img-cloud'), 'the place of the image says so');
    assert.ok(served.every((st) => st === 409), 'nothing served: ' + served);
    errors.splice(0, errors.length, ...errors.filter((e) => !/^en ligne uniquement : console : .*409/.test(e))); // the refusal itself
    srv.vault.cloud = realCloud;
    await ctx.close();

    // ---------- the phone: / sends it to /m.html ----------
    step = 'téléphone';
    const phone = await chrome.newContext({ ...pw.devices['Pixel 7'] });
    await require('./env').browserTrust(phone, srv);
    await watch(phone);
    const m = await phone.newPage();
    m.setDefaultTimeout(5000); m.setDefaultNavigationTimeout(20000);
    await m.goto(origin + '/', { waitUntil: 'load' });
    await until(() => new URL(m.url()).pathname === '/m.html', 'la page du téléphone');
    await m.waitForSelector('#tabs');
    const view = () => m.evaluate(() => ['log', 'day', 'notes'].filter((id) => !document.getElementById(id).hidden).join());
    step = 'téléphone : Aujourd\'hui';
    await m.click('#today');
    await until(async () => (await view()) === 'day', 'la vue Aujourd\'hui');
    await until(() => m.evaluate(() => document.querySelector('#day').textContent.includes('Finir Delta') || document.querySelector('#day').children.length > 0), 'la vue Aujourd\'hui remplie');
    step = 'téléphone : notes';
    await m.click('#notesBtn');
    await until(async () => (await view()) === 'notes', 'la vue Notes');
    await m.click('#find');
    await m.fill('#nq', 'lien');
    await until(() => m.$('#nfound .nitem mark'), 'des notes trouvées');
    await m.click('#nfound .nitem[data-nid="Beta"]');
    await until(() => m.isVisible('#nread'), 'une note lue');
    await m.click('#nback');
    await until(() => m.isVisible('#nfound'), 'la recherche comme avant');
    await m.click('#nsback');
    await until(() => m.isVisible('#tabs'), 'la liste et les onglets');
    step = 'téléphone : assistant';
    await m.click('#chatTab');
    await until(async () => (await view()) === 'log', 'la vue de l\'assistant');
    step = 'téléphone : conversations';
    await m.click('#chats');
    await until(() => m.isVisible('#convs'), 'les conversations');
    await m.click('#convsBack');
    await until(async () => (await view()) === 'log', 'l\'assistant (retour)');
    // le bouton Retour du téléphone ferme la vue ouverte au lieu de quitter Cortex
    step = 'téléphone : retour';
    await m.goBack();
    await until(async () => (await view()) === 'day', 'Retour ramène à Aujourd\'hui');
    // la page saute ensuite les entrées périmées (la note lue, la vue quittée par son onglet), un history.back() à la fois :
    // recharger avant la dernière annulerait le rechargement (ERR_ABORTED)
    await until(() => m.evaluate(() => history.state?.depth === 0), 'Retour revient à l\'entrée de départ, sans entrée périmée');
    assert.strictEqual(new URL(m.url()).pathname, '/m.html', 'toujours dans Cortex');
    await m.reload({ waitUntil: 'load' });
    await until(async () => (await view()) === 'day', 'la vue gardée');
    await phone.close();
  } catch (e) {
    errors.unshift(`${step} : ${e.message.split('\n')[0]}`);
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
  // away: what the page asked elsewhere than the test server (refused); errors: what went wrong in it
  assert.deepStrictEqual({ away, errors }, { away: [], errors: [] }, 'rien ne part sur Internet, aucune erreur dans la page');
  console.log(`page: OK (PC et téléphone dans Chromium, ${Math.round((Date.now() - t0) / 100) / 10} s)`);
  process.exit(0); // accounts.start() keeps a timer of its first sync
})().catch((e) => { console.error(e); process.exit(1); });
