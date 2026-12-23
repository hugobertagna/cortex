// La page dans Chromium (Playwright) : public/index.html sur un dossier de notes d'essai, ses vues principales
// (accueil, note ouverte, tapée et enregistrée, Ctrl+P, recherche, carte en 2D, Réglages, assistant ouvert sans
// rien envoyer, Comptes, corbeille, onglets), puis public/m.html en téléphone et ses vues. Échoue sur une erreur
// de la page (pageerror), une erreur de la console, ou une requête vers une autre adresse que le serveur
// d'essai : rien ne part sur Internet.
// Playwright n'est pas une dépendance de Cortex : sans lui ou sans navigateur, la suite est sautée, sauf avec
// CORTEX_TEST_BROWSER=1 (la CI sur Linux), où c'est un échec.
/* global document, history, setScope, searchFor, runSearch, state, openNote, innerHeight, getComputedStyle, window, spendState, learnSt:writable, renderLearn -- dans page.evaluate, côté page */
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
// a loaded day: 15 tasks late, under « En retard » in today's column of the week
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
  try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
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
    await ctx.addInitScript(() => { try { if (!localStorage.getItem('cortex.graph3d')) localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } }); // the map in 2D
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
    // the Studio grid on one screen at 1440 × 900, with a loaded day (15 tasks late): only today's column scrolls
    await page.setViewportSize({ width: 1440, height: 900 });
    await until(() => page.evaluate(() => !document.querySelector('#dashWeek').hasAttribute('aria-busy') && document.querySelector('#dashWeek .today .trow')), 'la semaine remplie');
    await until(() => page.evaluate(() => !document.querySelector('#dash').classList.contains('st-enter')), 'l\'entrée des tuiles finie'); // measures are taken once the tiles have landed
    const home = await page.evaluate(() => ({
      pageScroll: document.documentElement.scrollHeight - innerHeight,
      tiles: [...document.querySelectorAll('#dash .tile')].filter((t) => t.offsetParent).map((t) => t.className),
    }));
    assert.ok(home.pageScroll <= 0, 'l\'accueil tient dans la fenêtre');
    assert.ok(home.tiles.some((c) => c.includes('t-hero')) && home.tiles.some((c) => c.includes('t-week')), 'tuiles violette et semaine : ' + home.tiles);
    // the mouse away from the tiles, all of them flat again: a tilted one shifts what is measured by a few pixels
    const flatten = async (p) => { await p.mouse.move(3, 3); await until(() => p.evaluate(() => [...document.querySelectorAll('#dash .tile')].every((t) => { const m = getComputedStyle(t).transform; return m === 'none' || new window.DOMMatrix(m).isIdentity; })), 'les tuiles à plat'); };
    const dashScroll = () => page.evaluate(() => { const d = document.querySelector('#dash'); return d.scrollHeight - d.clientHeight; });
    assert.ok(await dashScroll() <= 1, 'l\'accueil ne défile pas à 1440 × 900 : ' + await dashScroll());
    // nothing crushed nor cut: the week keeps its height, the fixed tiles (and the head of the tests) show all they hold,
    // with every top row (the test vault has no test nor deck: both tiles are shown here for the measure, then hidden)
    const fit = () => page.evaluate(() => {
      const out = [];
      const week = document.querySelector('.t-week').getBoundingClientRect().height;
      if (week < 300) out.push('semaine écrasée : ' + Math.round(week) + ' px');
      for (const sel of ['.t-hero', '.t-ring', '.t-cards', '.t-exams']) {
        const t = document.querySelector(sel); const r = t.getBoundingClientRect();
        // what is in the flow of the tile (not its scrolling list, not the options of the quick add, over the tiles)
        for (const c of t.querySelectorAll(':scope > :not(.tile-scroll, .sr), :scope > * > *, #dashAdd > .dash-add-row')) {
          if (c.closest('.tile-scroll, .dash-add-opts, .sr') || getComputedStyle(c).position === 'absolute') continue;
          const b = c.getBoundingClientRect();
          if (b.bottom > r.bottom + 1 || b.right > r.right + 1) out.push(`${sel} coupe ${c.id || c.getAttribute('class') || c.tagName} (${Math.round(b.bottom - r.bottom)} px en bas, ${Math.round(b.right - r.right)} px à droite)`);
        }
      }
      return out;
    });
    for (const top of ['xc', 'x', 'c', 'none']) {
      await page.evaluate((v) => {
        document.querySelector('#dashExamsBlock').classList.toggle('hidden', !v.includes('x'));
        document.querySelector('#dashCardsBlock').classList.toggle('hidden', !v.includes('c'));
        document.querySelector('#dashExamsCount').textContent = '2 dans les 3 semaines';
        document.querySelector('#dashCardsCount').textContent = '12 fiches à revoir aujourd\'hui';
        document.querySelector('.dash-grid').dataset.top = v;
      }, top);
      const bad = await fit();
      assert.deepStrictEqual(bad, [], `tuiles coupées à 1440 × 900, rangée du haut ${top} : ${bad.join(' ; ')}`);
      // the longest date, in the wide letters of a PC without Bahnschrift (Linux, macOS)
      const cutDate = await page.evaluate(() => { const h = document.querySelector('#dashDate'); const was = h.innerHTML; h.innerHTML = 'Mercredi <span>30 septembre</span>'; h.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif'; const over = h.scrollWidth - h.clientWidth; h.innerHTML = was; h.style.fontFamily = ''; return over; });
      assert.ok(cutDate <= 1, `date coupée, rangée du haut ${top} : ${cutDate} px`);
    }
    await page.evaluate(() => { for (const id of ['#dashExamsBlock', '#dashCardsBlock']) document.querySelector(id).classList.add('hidden'); document.querySelector('.dash-grid').dataset.top = 'none'; });
    // all of them shown (« + 9 autres »): the column of the day gets longer than the tile, the page does not
    step = 'jour chargé';
    await page.click('#dashWeek .today [data-more="late"]');
    await until(() => page.$$eval('#dashWeek .today .trow', (r) => r.length >= 15), 'les 15 retards dans la colonne du jour');
    await flatten(page);
    assert.ok(await dashScroll() <= 1, 'l\'accueil ne défile pas avec un jour chargé : ' + await dashScroll());
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'la page ne défile pas avec un jour chargé');
    assert.ok(await page.evaluate(() => { const b = document.querySelector('#dashWeek .today .day-body'); return b.scrollHeight > b.clientHeight; }), 'la colonne du jour défile en elle-même');
    // a small window (or the assistant open wide): one column that scrolls, nothing wider than the window
    step = 'petite fenêtre';
    await page.setViewportSize({ width: 1000, height: 600 });
    await until(async () => (await dashScroll()) > 0, 'l\'accueil défile en une colonne');
    assert.ok(await page.evaluate(() => { const d = document.querySelector('#dash'); return d.scrollWidth <= d.clientWidth; }), 'pas de débordement à l\'horizontale');
    await page.setViewportSize({ width: 1440, height: 900 });
    // the expenses moved to a window (outside #dash): the source of a card still opens its mail, and the window closes
    step = 'fenêtre des dépenses';
    await page.evaluate(() => {
      window.spendingBlock = async () => {}; spendState.seq++; // the real (empty) answer, late, would take the place of this card
      const card = { key: 'k1', mails: ['Alpha'], subject: 'Votre commande', merchant: 'Boutique', date: '2026-12-10', desc: 'Commande', amount: 12, category: '', maybe: [] };
      document.querySelector('#dashSpend').innerHTML = window.CortexSpending.cardHtml(card, { categories: [], events: [] });
      document.querySelector('#dashSpendBlock').classList.remove('hidden');
      spendState.data = { account: { connected: true }, cards: [card], likely: [] };
      window.Dashboard.moneyChanged();
    });
    await page.click('#dashMoreTile [data-tab="money"]');
    const moneySum = () => page.evaluate(() => ({ text: document.querySelector('#dashMoneySum').textContent, warn: document.querySelector('#dashTabMoney').classList.contains('warn') }));
    assert.deepStrictEqual(await moneySum(), { text: '1 dépense à envoyerMes Dépenses', warn: false }, 'le résumé des dépenses');
    // a key revoked in Mes Dépenses: the summary says it (never « Rien à envoyer »), a dot on the tab
    await page.evaluate(() => { spendState.data = { account: { connected: true, error: 'Mes Dépenses refuse la clé <b>x</b> : change-la dans Comptes.' }, cards: [], likely: [] }; window.Dashboard.moneyChanged(); });
    let sum = await moneySum();
    assert.ok(sum.text.startsWith('Mes Dépenses : Mes Dépenses refuse la clé <b>x</b>') && !sum.text.includes('Rien à envoyer') && sum.warn, 'l\'erreur de Mes Dépenses dans le résumé : ' + JSON.stringify(sum));
    await page.evaluate(() => { spendState.data = { account: { connected: true }, cards: [], likely: [], error: 'Mes Dépenses ne répond pas.' }; window.Dashboard.moneyChanged(); });
    sum = await moneySum();
    assert.ok(sum.text.startsWith('Mes Dépenses : Mes Dépenses ne répond pas.') && sum.warn, 'erreur de la liste : ' + JSON.stringify(sum));
    await page.evaluate(() => { spendState.data = { account: { connected: true }, cards: [], likely: [] }; window.Dashboard.moneyChanged(); });
    assert.deepStrictEqual(await moneySum(), { text: 'Rien à envoyerMes Dépenses', warn: false }, 'rien à envoyer, sans erreur');
    await page.click('#dashMoneyOpen');
    await until(() => shown('#dashMoneyModal'), 'la fenêtre des dépenses');
    // the window is out of .dash: it keeps its rules (headings without margin, the warm color of .dash)
    assert.deepStrictEqual(await page.evaluate(() => { const b = document.querySelector('#dashMoneyModal .dash-modal-body'); return [getComputedStyle(b.querySelector('h2')).marginTop, getComputedStyle(b).getPropertyValue('--late').trim() !== '']; }), ['0px', true], 'les règles de .dash dans la fenêtre');
    await page.click('#dashSpend .sp-src');
    await until(async () => (await current()) === 'Alpha', 'le mail de la carte ouvert');
    assert.ok(!(await shown('#dashMoneyModal')), 'la fenêtre fermée');
    await page.keyboard.press('Control+Shift+D');
    await until(() => page.evaluate(() => document.querySelector('#layout')?.dataset.main === 'empty'), 'retour à l\'accueil');
    // « Apprendre de tes dossiers »: its window closes when nothing is left to ask and nothing runs
    step = 'apprendre de tes dossiers';
    await page.evaluate(() => { learnSt = { ...learnSt, running: false, ask: [{ name: 'v', label: 'Cours', docs: 3 }] }; renderLearn(); });
    await page.click('#dashLearnOpen');
    await until(() => shown('#dashLearnModal'), 'la fenêtre des dossiers');
    await page.evaluate(() => { learnSt = { ...learnSt, running: false, ask: [] }; renderLearn(); });
    assert.ok(!(await shown('#dashLearnModal')), 'plus rien à demander : la fenêtre se ferme');
    // the options of « Ajouter… » while its date is picked (the focus in #dashPop): over the tiles below, not under
    step = 'date de l\'ajout';
    await page.click('#dashInput');
    await page.click('#dashWhen');
    await until(() => page.evaluate(() => document.querySelector('#dashPop').matches(':popover-open') && document.querySelector('#dashAdd').classList.contains('pick')), 'le choix de la date');
    const over = await page.evaluate(() => {
      const o = document.querySelector('.dash-add-opts').getBoundingClientRect();
      const p = document.querySelector('#dashPop').getBoundingClientRect();
      const hero = document.querySelector('.t-hero').getBoundingClientRect();
      const pts = [];
      for (let x = o.left + 6; x < o.right - 6; x += 20) for (const y of [o.top + 4, o.bottom - 4]) if (y > hero.bottom + 2 && !(x >= p.left - 2 && x <= p.right + 2 && y >= p.top - 2 && y <= p.bottom + 2)) pts.push([x, y]);
      return { n: pts.length, miss: pts.filter(([x, y]) => !document.elementFromPoint(x, y)?.closest('.dash-add-opts')).map(([x, y]) => `${Math.round(x)},${Math.round(y)} : ${document.elementFromPoint(x, y)?.className}`) };
    });
    assert.ok(over.n > 0 && !over.miss.length, 'les options de l\'ajout passent sous les tuiles : ' + JSON.stringify(over));
    await page.keyboard.press('Escape');
    await until(() => page.evaluate(() => !document.querySelector('#dashPop').matches(':popover-open')), 'le choix de la date fermé');
    await page.evaluate(() => document.activeElement?.blur());

    // the tiles with tabs: one panel shown, the arrows move between tabs, the choice kept on this PC
    step = 'onglets de l\'accueil';
    const tabState = () => page.evaluate(() => [...document.querySelectorAll('#dashListsTile [role="tab"]')].map((b) => {
      const p = document.getElementById(b.getAttribute('aria-controls'));
      return `${b.dataset.tab}:${b.getAttribute('aria-selected')}:${b.tabIndex}:${Boolean(p && p.getClientRects().length)}`;
    }).join(' '));
    assert.strictEqual(await tabState(), 'hw:true:0:true tasks:false:-1:false', 'Devoirs d\'abord, un seul panneau');
    await page.focus('#dashListsTile [data-tab="hw"]');
    await page.keyboard.press('ArrowRight');
    assert.strictEqual(await tabState(), 'hw:false:-1:false tasks:true:0:true', 'flèche droite : Tâches');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.tab), 'tasks', 'le focus suit');
    await page.keyboard.press('Home');
    assert.strictEqual(await tabState(), 'hw:true:0:true tasks:false:-1:false', 'Début : Devoirs');
    // a task ticked in the list: ticked everywhere and the ring moves at once
    step = 'case cochée';
    assert.strictEqual(await page.textContent('#dashRingDone'), '0');
    assert.strictEqual(await page.textContent('#dashRingTotal'), '16', '15 en retard et une pour aujourd\'hui');
    await page.click('#dashListsTile [data-tab="tasks"]');
    assert.ok(await page.isVisible('#dashTasks'), 'onglet Tâches');
    if (await page.$('#dashTasks [data-more="tasks"]')) await page.click('#dashTasks [data-more="tasks"]'); // the 15 late first
    // the server held back: what follows is drawn before its answer
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/api/tasks/toggle', async (r) => { await held; return r.fallback(); });
    await page.click('#dashTasks .trow:has-text("Appeler mamie") .tcheck');
    await until(() => page.evaluate(() => document.querySelector('#dashRingDone').textContent === '1'), 'l\'anneau avance');
    const mamie = await page.evaluate(() => [...document.querySelectorAll('.trow')].filter((r) => r.textContent.includes('Appeler mamie')).map((r) => r.classList.contains('done') && r.querySelector('.tcheck').checked));
    assert.ok(mamie.length >= 2 && mamie.every(Boolean), 'cochée partout (semaine et liste) : ' + mamie);
    const answered = page.waitForResponse((r) => r.url().includes('/api/tasks/toggle'));
    release();
    await answered;
    await page.unroute('**/api/tasks/toggle');
    await until(() => fs.readFileSync(path.join(vaultDir, 'Tâches.md'), 'utf8').includes('- [x] Appeler mamie'), 'la case écrite dans la note');
    await page.reload({ waitUntil: 'load' });
    await until(() => page.isVisible('#dashTasks'), 'onglet retenu');
    await until(() => page.evaluate(() => document.querySelector('#dashRingDone').textContent === '1' && document.querySelector('#dashRingTotal').textContent === '16'), 'l\'anneau relu du serveur');
    assert.ok(await page.evaluate(() => Number(document.querySelector('#dashRing .ring-v').style.strokeDashoffset) > 200), 'l\'anneau presque vide : 1 sur 16');
    assert.strictEqual(await page.evaluate(() => document.querySelector('.dash-grid').dataset.top), 'none', 'ni contrôle ni fiche');
    assert.match(await page.textContent('#dashWeekNo'), /^Semaine \d{1,2}$/, 'la semaine dans la tuile violette');
    assert.ok(await page.$('#dashRibbon .rtrack') && await page.$('#dashRibbon .rticks span'), 'le ruban, même sans événement');
    // more than two accounts in trouble: one line, its « × » hides them all
    step = 'comptes en panne';
    await page.evaluate(() => window.Dashboard.health(['a', 'b', 'c'].map((id) => ({ id, key: id + '1', label: 'Compte ' + id, text: 'ne se met plus à jour', action: 'sync' }))));
    assert.deepStrictEqual(await page.$$eval('#dashHealth .dh-row', (r) => r.map((x) => x.textContent.trim())), ['3 comptes ne se mettent plus à jourMails et agendas'], 'une seule ligne');
    await page.click('#dashHealth [data-dh="hide"]');
    assert.ok(await page.evaluate(() => document.querySelector('#dashHealth').hidden), 'ligne cachée');
    assert.deepStrictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cortexHealthHidden'))), { a: 'a1', b: 'b1', c: 'c1' });
    await page.evaluate(() => window.Dashboard.health(['a', 'b'].map((id) => ({ id, key: id + '2', label: 'Compte ' + id, text: 'ne se met plus à jour', action: 'sync' }))));
    assert.strictEqual(await page.$$eval('#dashHealth .dh-row', (r) => r.length), 2, 'deux comptes : une ligne chacun');
    await page.evaluate(() => { window.Dashboard.health([]); localStorage.removeItem('cortexHealthHidden'); });

    // the ribbon at 6:30 with three events at the same time: each block whole under the mouse, the line of the hour
    // waiting at the start of the band (8 h to 21 h)
    step = 'ruban';
    const early = await ctx.newPage();
    early.setDefaultTimeout(5000); early.setDefaultNavigationTimeout(20000);
    await early.clock.setFixedTime(new Date(`${ymdNow()}T06:30:00`));
    const at = (hm) => new Date(`${ymdNow()}T${hm}:00`).toISOString();
    const openTask = { text: 'Tâche du jour ouvert', note: 'Tâches', line: 99, raw: '- [ ] Tâche du jour ouvert', due: ymdNow(), done: false, kind: 'task' };
    const evs = [
      { id: 'ev-long', title: 'Cours long', start: at('10:00'), end: at('12:00'), location: 'Salle 3' },
      { id: 'ev-court', title: 'Appel court', start: at('10:00'), end: at('10:30') },
      { id: 'ev-milieu', title: 'Réunion', start: at('11:00'), end: at('13:00') },
    ];
    await early.route('**/api/dashboard*', async (r) => { const resp = await r.fetch(); const j = await resp.json(); j.events = evs; j.calendars = 1; j.tasks = [...(j.tasks || []), openTask]; return r.fulfill({ response: resp, json: j }); });
    await early.goto(origin + '/', { waitUntil: 'load' });
    await until(() => early.evaluate(() => document.querySelectorAll('#dashRibbon .rb').length === 3), 'trois blocs dans le ruban');
    const hits = await early.evaluate(() => [...document.querySelectorAll('#dashRibbon .rb')].map((b) => {
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b ? b.dataset.ev : 'caché : ' + b.dataset.ev;
    }));
    assert.deepStrictEqual(hits.sort(), ['ev-court', 'ev-long', 'ev-milieu'], 'chaque bloc sous la souris');
    for (const ev of evs) {
      await early.click(`#dashRibbon .rb[data-ev="${ev.id}"]`);
      await until(() => early.evaluate((t) => document.querySelector('#evPop').matches(':popover-open') && document.querySelector('#evPopTitle').textContent === t, ev.title), 'la fenêtre de ' + ev.title);
      await early.keyboard.press('Escape');
    }
    await early.hover('#dashRibbon .rb[data-ev="ev-long"]');
    assert.strictEqual(await early.textContent('#dashRibbonEv'), '10:00–12:00 · Cours long · Salle 3', 'l\'horaire, le titre et le lieu sous le ruban');
    const mark = await early.evaluate(() => { const l = document.querySelector('#dashRibbon .rnow'); const t = document.querySelector('#dashRibbon .rtrack').getBoundingClientRect(); const r = l.getBoundingClientRect(); return { shown: Boolean(l.getClientRects().length) && !l.hidden, left: l.style.left, x: Math.round(r.left + r.width / 2 - t.left) }; });
    assert.deepStrictEqual([mark.shown, mark.left], [true, '0%'], 'avant 8 h, le repère attend au début de la bande');
    assert.ok(Math.abs(mark.x) <= 1, 'au bord de la bande : ' + mark.x);
    // the next event to start today pulses (the ribbon block and its row of the week); one already over or going on does not
    await early.clock.setFixedTime(new Date(`${ymdNow()}T10:45:00`)); // Appel court is over, Cours long goes on, Réunion comes
    await early.reload({ waitUntil: 'load' });
    await until(() => early.evaluate(() => document.querySelectorAll('#dashRibbon .rb').length === 3 && document.querySelector('#dashWeek .today .ev')), 'le ruban de 10 h 45');
    const marks = await early.evaluate(() => ({
      rb: [...document.querySelectorAll('#dashRibbon .rb.next')].map((b) => b.dataset.ev),
      ev: [...document.querySelectorAll('#dashWeek .today .ev.next')].map((b) => b.dataset.ev),
      past: document.querySelector('#dashRibbon .rb[data-ev="ev-court"]').classList.contains('past'),
    }));
    assert.deepStrictEqual([marks.rb, marks.ev, marks.past], [['ev-milieu'], ['ev-milieu'], true], 'seul le prochain événement porte le repère : ' + JSON.stringify(marks));
    await early.clock.setFixedTime(new Date(`${ymdNow()}T06:30:00`));
    // a day that opens: the frieze (two events at once both reachable, a title with markup shown as text), what is to do
    step = 'jour ouvert';
    evs.push({ id: 'ev-html', title: 'Réunion <b>gras</b>', start: at('10:15'), end: at('11:15'), location: 'Salle <i>4</i>' });
    await early.reload({ waitUntil: 'load' });
    await until(() => early.evaluate(() => document.querySelectorAll('#dashWeek .today .day-head[data-open-day]').length === 1), 'l\'en-tête du jour est un bouton');
    await early.focus('#dashWeek .today .day-head[data-open-day]');
    await early.keyboard.press('Enter'); // by the keyboard
    await until(() => early.isVisible('#dashDayOpen .frise'), 'le jour s\'ouvre');
    assert.ok(await early.evaluate(() => document.activeElement.id === 'dashDayClose'), 'le focus sur Fermer');
    assert.strictEqual(await early.getAttribute('#dashWeek .today .day-head', 'aria-expanded'), 'true');
    assert.strictEqual(await early.getAttribute('#dashWeek .today .day-head', 'aria-controls'), 'dashDayOpen');
    // the week under the panel is out of reach: Tab and Shift+Tab from Fermer never land in a column (the heads stay)
    assert.ok(await early.evaluate(() => [...document.querySelectorAll('#dashWeek .day-body')].every((b) => b.inert)), 'les colonnes sous le panneau sont inertes');
    for (const key of ['Shift+Tab', 'Tab']) {
      await early.focus('#dashDayClose');
      for (let i = 0; i < 14; i++) {
        await early.keyboard.press(key);
        const under = await early.evaluate(() => (document.activeElement?.closest('#dashWeek .day-body') ? document.activeElement.outerHTML.slice(0, 80) : ''));
        assert.strictEqual(under, '', `${key} atteint la semaine sous le panneau`);
      }
    }
    // Escape in the decks popover closes the popover only, the day stays open
    await early.evaluate(() => { const b = document.createElement('button'); b.type = 'button'; b.id = 'tmpDeck'; b.textContent = 'Paquet'; document.querySelector('#dashCards').append(b); document.querySelector('#dashDecks').showPopover(); b.focus(); });
    await early.keyboard.press('Escape');
    assert.ok(await early.evaluate(() => !document.querySelector('#dashDecks').matches(':popover-open')), 'Échap ferme les paquets');
    assert.ok(await early.isVisible('#dashDayOpen .frise'), 'Échap dans les paquets laisse le jour ouvert');
    await early.evaluate(() => document.querySelector('#tmpDeck').remove());
    await early.focus('#dashDayClose');
    await early.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null)))); // the blocks have come in
    assert.match(await early.textContent('#dashDayOpen .dname'), /^[A-ZÉ][a-zéû]+ \d{1,2} [a-zéû]+$/, 'Mercredi 16 décembre, pas 16 Décembre Mercredi');
    assert.deepStrictEqual(await early.$$eval('#dashDayOpen .frise .hr span', (s) => s.map((x) => x.textContent)), ['8 h', '10 h', '12 h', '14 h', '16 h', '18 h', '20 h'], 'une graduation toutes les 2 h');
    const open = await early.evaluate(() => [...document.querySelectorAll('#dashDayOpen .frise .blk')].map((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ev: b.dataset.ev, ok: hit === b || b.contains(hit), w: Math.round(r.width) };
    }));
    assert.deepStrictEqual(open.map((o) => o.ev).sort(), ['ev-court', 'ev-html', 'ev-long', 'ev-milieu'], 'un bloc par événement');
    assert.deepStrictEqual(open.filter((o) => !o.ok).map((o) => o.ev), [], 'chaque bloc atteignable au centre');
    const html = await early.evaluate(() => { const b = document.querySelector('#dashDayOpen .blk[data-ev="ev-html"]'); return { text: b.textContent, tags: b.querySelectorAll('.bw *:not(.btt):not(small)').length }; });
    assert.ok(html.text.includes('Réunion <b>gras</b>') && html.text.includes('Salle <i>4</i>') && html.tags === 0, 'titre et lieu en texte : ' + html.text);
    assert.ok(await early.isVisible('#dashDayOpen .dopen-todo'), 'à faire ce jour');
    assert.ok(await early.evaluate(() => { const l = document.querySelector('#dashDayOpen .dopen-label'); const p = document.createElement('i'); p.style.color = 'var(--fg2)'; l.append(p); const same = getComputedStyle(l).color === getComputedStyle(p).color; p.remove(); return l.textContent === 'À faire ce jour' && same && !document.querySelector('#dashDayOpen .day-label'); }), '« À faire ce jour » en --fg2, pas le style « En retard »');
    // a task ticked in the opened day: the same row of the week ticked, the ring moves; a refresh keeps the panel and the focus
    let answerToggle; const toggleHeld = new Promise((r) => { answerToggle = r; }); // the answer waits: the page reloads (and puts the task back) only once it comes
    await early.route('**/api/tasks/toggle', async (r) => { await toggleHeld; await r.fulfill({ json: { ok: true } }).catch(() => {}); });
    const ringBefore = Number(await early.textContent('#dashRingDone'));
    await early.click('#dashDayOpen .trow:has-text("Tâche du jour ouvert") .tcheck');
    await until(() => early.evaluate(() => [...document.querySelectorAll('#dashWeek .trow')].filter((r) => r.textContent.includes('Tâche du jour ouvert')).every((r) => r.classList.contains('done'))), 'cochée aussi dans la semaine');
    assert.strictEqual(Number(await early.textContent('#dashRingDone')), ringBefore + 1, 'l\'anneau avance ' + ringBefore);
    answerToggle();
    const reloaded = early.waitForResponse((r) => r.url().includes('/api/dashboard'));
    await early.evaluate(() => window.Dashboard.changed());
    await reloaded;
    await early.waitForTimeout(300);
    assert.ok(await early.isVisible('#dashDayOpen .frise'), 'le jour reste ouvert après un rafraîchissement');
    assert.ok(await early.evaluate(() => document.activeElement.matches('#dashDayOpen .trow .tcheck')), 'le focus reste sur la case : ' + await early.evaluate(() => document.activeElement.outerHTML.slice(0, 80)));
    await early.focus('#dashDayClose');
    const again = early.waitForResponse((r) => r.url().includes('/api/dashboard'));
    await early.evaluate(() => window.Dashboard.changed());
    await again;
    await early.waitForTimeout(300);
    assert.ok(await early.evaluate(() => document.activeElement.id === 'dashDayClose'), 'le focus reste sur Fermer');
    await early.keyboard.press('Escape');
    await until(() => early.isHidden('#dashDayOpen'), 'Échap le referme');
    assert.ok(await early.evaluate(() => document.activeElement.matches('.day-head[data-open-day]')), 'le focus revient au jour');
    assert.ok(await early.evaluate(() => [...document.querySelectorAll('#dashWeek .day-body')].every((b) => !b.inert)), 'la semaine de nouveau atteignable');
    assert.strictEqual(await early.getAttribute('#dashWeek .today .day-head', 'aria-expanded'), 'false');
    await early.click('#dashWeek .day-head[data-open-day]');
    await until(() => early.isVisible('#dashDayOpen .frise'), 'le jour s\'ouvre au clic');
    await early.click('#dashDayClose');
    await until(() => early.isHidden('#dashDayOpen'), 'Fermer le referme');
    // a narrow window and a short one: the panel lies inside the window and its Fermer button is the one under the mouse
    for (const [w, h] of [[800, 700], [1300, 600]]) {
      await early.setViewportSize({ width: w, height: h });
      await early.click('#dashWeek .today .day-head[data-open-day]');
      await until(() => early.isVisible('#dashDayOpen .frise'), `le jour s'ouvre à ${w} × ${h}`);
      await early.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
      const fit = await early.evaluate(() => {
        const r = document.querySelector('#dashDayOpen').getBoundingClientRect();
        const c = document.querySelector('#dashDayClose').getBoundingClientRect();
        return { inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, r: [r.left, r.top, r.right, r.bottom].map(Math.round), hit: document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)?.id };
      });
      assert.ok(fit.inside, `le panneau tient dans la fenêtre à ${w} × ${h} : ${fit.r}`);
      assert.strictEqual(fit.hit, 'dashDayClose', `Fermer sous la souris à ${w} × ${h}`);
      await early.click('#dashDayClose');
      await until(() => early.isHidden('#dashDayOpen'), 'refermé');
    }
    await early.close();

    // six events at the same time: the ribbon stops growing at four lanes (the hero keeps its height, the page does not
    // scroll), each block keeps a few pixels and opens its event
    step = 'ruban chargé';
    const crowd = await ctx.newPage();
    crowd.setDefaultTimeout(5000); crowd.setDefaultNavigationTimeout(20000);
    await crowd.setViewportSize({ width: 1440, height: 900 });
    await crowd.clock.setFixedTime(new Date(`${ymdNow()}T06:30:00`));
    let many = 4;
    await crowd.route('**/api/dashboard*', async (r) => { const resp = await r.fetch(); const j = await resp.json(); j.events = Array.from({ length: many }, (_, i) => ({ id: 'c' + i, title: 'Ensemble ' + i, start: at('14:00'), end: at('15:00') })); j.calendars = 1; return r.fulfill({ response: resp, json: j }); });
    const crowdState = async (n) => {
      await crowd.goto(origin + '/', { waitUntil: 'load' });
      await until(() => crowd.evaluate((k) => document.querySelectorAll('#dashRibbon .rb').length === k && !document.querySelector('#dash').classList.contains('st-enter'), n), n + ' blocs dans le ruban');
      return crowd.evaluate(() => ({
        hero: document.querySelector('.t-hero').offsetHeight,
        week: document.querySelector('.t-week').offsetHeight,
        scroll: document.querySelector('#dash').scrollHeight - document.querySelector('#dash').clientHeight + document.documentElement.scrollHeight - innerHeight,
        blocks: [...document.querySelectorAll('#dashRibbon .rb')].map((b) => b.getBoundingClientRect().height),
      }));
    };
    const four = await crowdState(4);
    many = 6;
    const six = await crowdState(6);
    assert.strictEqual(six.hero, four.hero, `la tuile violette garde sa hauteur : ${four.hero} puis ${six.hero}`);
    assert.ok(six.scroll <= 1, 'l\'accueil ne défile pas avec 6 événements : ' + six.scroll);
    assert.ok(six.week >= 300, 'la semaine garde 300 px : ' + six.week);
    assert.ok(six.blocks.every((h) => h >= 3), 'chaque bloc garde 3 px : ' + six.blocks);
    for (let i = 0; i < 6; i++) {
      await crowd.focus(`#dashRibbon .rb[data-ev="c${i}"]`);
      await crowd.keyboard.press('Enter');
      await until(() => crowd.evaluate((t) => document.querySelector('#evPop').matches(':popover-open') && document.querySelector('#evPopTitle').textContent === t, 'Ensemble ' + i), 'la fenêtre de l\'événement ' + i);
      await crowd.keyboard.press('Escape');
    }
    await crowd.close();

    // the panels open (the assistant is 380px wide): what counts is the room left for the home page, not the window.
    // 1534 × 935 is a full HD screen at 125 %. Seven columns on one screen, nothing out of its day, no short word cut
    step = 'panneaux ouverts';
    const side = await ctx.newPage();
    side.setDefaultTimeout(5000); side.setDefaultNavigationTimeout(20000);
    await side.clock.setFixedTime(new Date(`${ymdNow()}T06:30:00`));
    const plus = (n) => { const d = new Date(`${ymdNow()}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const when = (n, hm) => new Date(`${plus(n)}T${hm}:00`).toISOString();
    const weekEvs = [{ id: 'pj', title: 'Anniversaire de Noé', start: when(0, '00:00'), end: when(1, '00:00'), allDay: true }];
    for (let i = 0; i < 7; i++) {
      weekEvs.push({ id: 'pd' + i, title: 'Dentiste', start: when(i, '17:00'), end: when(i, '18:00'), location: 'Gymnase' }, { id: 'pc' + i, title: 'Cinéma', start: when(i, '19:00'), end: when(i, '21:00') });
      for (const [k, a, b] of [['Maths', '08:00', '10:00'], ['Anglais', '14:00', '16:00']]) weekEvs.push({ id: 'pl' + i + k, title: k, start: when(i, a), end: when(i, b), lesson: true });
    }
    const weekTasks = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ text: 'Contrôle à revoir', subject: 'Maths', note: 'Tâches', line: 200 + i, raw: '- [ ] x', due: plus(i), done: false, kind: 'devoir' }));
    const weekExams = [3, 5, 9].map((n, i) => ({ key: 'x' + n, date: plus(n), title: ['Contrôle sur les dérivées', 'DS sur la guerre froide et la décolonisation', 'Interro de vocabulaire'][i], subject: ['Maths', 'Histoire', 'Anglais'][i], countdown: `dans ${n} jours`, revisions: [plus(n - 1)], planned: i === 1 ? [plus(n - 1)] : [] }));
    // the buttons of the tests: those of the first one on the screen at once, those of each one whole once scrolled to, never one half cut
    const examState = () => side.evaluate(async () => {
      const box = document.querySelector('#dashExams'); const rows = [...box.querySelectorAll('.xrow')];
      const frame = () => new Promise((r) => { window.requestAnimationFrame(() => window.requestAnimationFrame(() => setTimeout(r, 0))); });
      const seen = (row) => { // how many buttons show, how many of them are cut by the tile or under its fade
        const b = box.getBoundingClientRect(); const acts = row.querySelector('.xacts'); if (getComputedStyle(acts).opacity === '0') return [0, 0];
        const r = [...acts.children].map((x) => x.getBoundingClientRect()).filter((x) => x.bottom > b.top && x.top < b.bottom);
        return [r.length, r.filter((x) => x.top < b.top - 1 || x.bottom > b.bottom - 13 || x.right > b.right + 1).length];
      };
      box.scrollTop = 0; await frame();
      const out = { first: seen(rows[0]), cut: 0, reach: [] };
      for (let y = 0; ; y += 9) { box.scrollTop = y;
        const cut = () => rows.reduce((n, r) => n + seen(r)[1], 0);
        await frame(); for (let i = 0; cut() && i < 20; i++) await frame(); // the browser says a little later what is whole
        out.cut += cut(); if (box.scrollTop < y) break;
      }
      for (const r of rows) { box.scrollTop += r.getBoundingClientRect().top - box.getBoundingClientRect().top; await frame(); for (let i = 0; !seen(r)[0] && i < 20; i++) await frame(); out.reach.push(seen(r)[0]); }
      box.scrollTop = 0; await frame();
      return out;
    });
    await side.route('**/api/dashboard*', async (r) => { const resp = await r.fetch(); const j = await resp.json(); j.events = weekEvs; j.calendars = 1; j.tasks = weekTasks; j.exams = weekExams; return r.fulfill({ response: resp, json: j }); });
    await side.setViewportSize({ width: 1440, height: 900 });
    await side.goto(origin + '/', { waitUntil: 'load' });
    await until(() => side.evaluate(() => document.querySelectorAll('#dashWeek .day .ev').length > 14 && !document.querySelector('#dash').classList.contains('st-enter')), 'la semaine chargée');
    const setSide = (panel) => side.evaluate((w) => { window.setPanel(w !== 'aucun'); if (w !== 'aucun') window.setRightTab(w); }, panel);
    const weekState = () => side.evaluate(() => {
      const dash = document.querySelector('#dash'); const days = [...document.querySelectorAll('#dashWeek .day')];
      const out = []; const cut = [];
      for (const day of days) {
        const d = day.getBoundingClientRect();
        for (const e of day.querySelectorAll('.day-head, .day-body, .ev, .ev .t, .ev .w, .trow, .ttext')) { const r = e.getBoundingClientRect(); if (r.width < 8 || r.left < d.left - 1 || r.right > d.right + 1) out.push(e.className + ' : ' + e.textContent.slice(0, 20)); }
      }
      for (const box of [...days.map((d) => d.querySelector('.day-body')), document.querySelector('#dashExams')]) {
        const walk = document.createTreeWalker(box, window.NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) for (const m of n.data.matchAll(/\p{L}{3,8}/gu)) {
          const g = document.createRange(); g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length);
          if (new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.push(m[0]);
        }
      }
      return { width: dash.clientWidth, scroll: dash.scrollHeight - dash.clientHeight, rows: new Set(days.map((x) => Math.round(x.getBoundingClientRect().top))).size, out: [...new Set(out)], cut: [...new Set(cut)] };
    });
    for (const [w, h] of [[1440, 900], [1534, 935], [1920, 1080]]) {
      await side.setViewportSize({ width: w, height: h });
      for (const panel of ['aucun', 'links', 'ai']) {
        await setSide(panel);
        await flatten(side);
        const s = await weekState();
        const where = `${w} × ${h}, panneau ${panel} (${s.width} px pour l'accueil)`;
        assert.strictEqual(s.rows, 1, 'les sept jours côte à côte : ' + where);
        assert.ok(s.scroll <= 1, `l'accueil ne défile pas : ${where}, ${s.scroll}`);
        assert.deepStrictEqual([s.out, s.cut], [[], []], 'rien hors de son jour, aucun mot court coupé : ' + where);
        assert.deepStrictEqual(await examState(), { first: [3, 0], cut: 0, reach: [3, 3, 3] }, 'les trois boutons de chaque contrôle : ' + where);
        // the day opened: whole on the screen, its boxes beside their text
        if (panel === 'ai' && w < 1600) await setSide('aucun'); // l'assistant passe par-dessus l'accueil : fermé pour ouvrir le jour
        await side.click('#dashWeek .today .day-head');
        await until(() => side.isVisible('#dashDayOpen .frise'), "le jour s'ouvre : " + where);
        await side.evaluate(() => Promise.all(document.querySelector('#dashDayOpen').getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));
        const day = await side.evaluate(() => {
          const r = (q) => document.querySelector('#dashDayOpen ' + q).getBoundingClientRect();
          const home = document.querySelector('.home').getBoundingClientRect(); const box = document.querySelector('#dashDayOpen').getBoundingClientRect();
          return { inside: box.left >= home.left - 1 && box.right <= home.right + 1 && box.bottom <= home.bottom + 1, frise: r('.frise').height, gap: r('.ttext').left - r('.tcheck').right };
        });
        assert.ok(day.inside && day.frise >= 250 && day.gap >= 0, `le jour ouvert : ${where} ${JSON.stringify(day)}`);
        await side.click('#dashDayClose');
      }
    }
    // really narrow: one day per line, its name on the left, what it holds beside it (not pushed out of the tile)
    await side.setViewportSize({ width: 700, height: 800 });
    await setSide('aucun');
    const thin = await weekState();
    assert.strictEqual(thin.rows, 7, 'un jour par ligne à ' + thin.width);
    assert.deepStrictEqual([thin.out, thin.cut], [[], []], 'rien hors de son jour, un jour par ligne');
    await side.close();

    // « Paquets » open: the redraw of every minute leaves its rows (and the focus in them) alone
    step = 'paquets ouverts';
    const tick = await ctx.newPage();
    tick.setDefaultTimeout(5000); tick.setDefaultNavigationTimeout(20000);
    await tick.setViewportSize({ width: 1440, height: 900 });
    await tick.clock.install({ time: new Date(`${ymdNow()}T09:00:00`) });
    await tick.route('**/api/dashboard*', async (r) => { const resp = await r.fetch(); const j = await resp.json(); j.flashcards = { decks: [{ key: 'maths', name: 'Maths', due: 2, fresh: 0, total: 5 }], aside: [], due: 2, fresh: 0 }; return r.fulfill({ response: resp, json: j }); });
    await tick.goto(origin + '/', { waitUntil: 'load' });
    await until(() => tick.$('#dashCards [data-fc-go]'), 'un paquet');
    await tick.click('#dashDecksBtn');
    await until(() => tick.evaluate(() => document.querySelector('#dashDecks').matches(':popover-open')), 'les paquets ouverts');
    await tick.evaluate(() => { const b = document.querySelector('#dashCards [data-fc-go]'); b.dataset.mark = '1'; b.focus(); });
    await tick.clock.runFor(61000);
    assert.ok(await tick.evaluate(() => { const b = document.querySelector('#dashCards [data-fc-go]'); return b.dataset.mark === '1' && document.activeElement === b; }), 'les paquets ne sont pas redessinés sous le focus');
    await tick.close();

    // the motion: the entrance once per display, the tilt of the small tiles under the mouse, all cut under reduced motion
    step = 'mouvement';
    const motionPage = async (reducedMotion) => {
      const p = await ctx.newPage();
      p.setDefaultTimeout(5000); p.setDefaultNavigationTimeout(20000);
      await p.emulateMedia({ reducedMotion });
      await p.addInitScript(() => { // counts the times #dash gets st-enter
        window.__enters = 0;
        new window.MutationObserver((list) => { for (const m of list) { const el = m.target; if (el.id === 'dash' && el.classList.contains('st-enter') && !String(m.oldValue || '').split(' ').includes('st-enter')) window.__enters++; } })
          .observe(document, { attributes: true, attributeFilter: ['class'], attributeOldValue: true, subtree: true });
      });
      await p.setViewportSize({ width: 1440, height: 900 });
      await p.goto(origin + '/', { waitUntil: 'load' });
      await until(() => p.evaluate(() => document.querySelector('#dashWeek .today .trow') && !document.querySelector('#dashWeek').hasAttribute('aria-busy')), 'l\'accueil rempli (mouvement)');
      return p;
    };
    const tilt = (p, sel) => p.evaluate((s) => getComputedStyle(document.querySelector(s)).transform, sel);
    const flat = (t) => t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)';
    const calm = await motionPage('reduce');
    await calm.hover('#dashRing');
    await calm.mouse.move(700, 450);
    await calm.hover('#dashRing');
    await calm.waitForTimeout(500);
    assert.ok(flat(await tilt(calm, '#dashRing')), 'sans mouvement : la tuile ne s\'incline pas');
    const calmState = await calm.evaluate(() => ({ enters: window.__enters, tiles: [...document.querySelectorAll('#dash .tile')].map((t) => getComputedStyle(t).transform), anims: document.querySelector('#dash').getAnimations({ subtree: true }).filter((a) => a.animationName === 'st-in').length }));
    assert.strictEqual(calmState.enters, 0, 'sans mouvement : jamais st-enter');
    assert.ok(calmState.tiles.every(flat), 'sans mouvement : aucune tuile transformée : ' + calmState.tiles);
    assert.strictEqual(calmState.anims, 0, 'sans mouvement : aucune animation d\'entrée');
    await calm.close();

    const lively = await motionPage('no-preference');
    await until(() => lively.evaluate(() => window.__enters >= 1), 'l\'entrée en cascade');
    await lively.waitForTimeout(1500);
    assert.ok(await lively.evaluate(() => !document.querySelector('#dash').classList.contains('st-enter')), 'st-enter retirée après 1,2 s');
    await lively.evaluate(() => window.Dashboard.changed()); // a redraw (live update) plays no entrance
    await lively.waitForTimeout(900);
    assert.strictEqual(await lively.evaluate(() => window.__enters), 1, 'un redessin ne rejoue pas l\'entrée');
    // one read of the box per entry into a tile, whatever the number of moves (a spy on getBoundingClientRect)
    const reads = await lively.evaluate(async () => {
      const ring = document.querySelector('#dashRing'); const r = ring.getBoundingClientRect();
      let n = 0; const orig = window.Element.prototype.getBoundingClientRect;
      window.Element.prototype.getBoundingClientRect = function () { if (this === ring) n++; return orig.call(this); };
      const fire = (type, x, y) => ring.dispatchEvent(new window.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse' }));
      document.querySelector('#dash .t-hero').dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
      fire('pointerover', r.left + 5, r.top + 5);
      for (let i = 0; i < 20; i++) { fire('pointermove', r.left + 5 + i, r.top + 5 + i); if (i % 5 === 4) await new Promise((f) => window.requestAnimationFrame(f)); }
      await new Promise((f) => window.requestAnimationFrame(() => window.requestAnimationFrame(f)));
      window.Element.prototype.getBoundingClientRect = orig;
      return n;
    });
    assert.ok(reads <= 1, '20 déplacements sur une tuile : ' + reads + ' lectures de sa boîte');
    // a tile drawn again while hovered: the state is dropped, no error, and the next tile tilts
    await lively.evaluate(() => { const t = document.querySelector('#dashRing'); const c = t.cloneNode(true); t.replaceWith(c); });
    await lively.mouse.move(5, 5);
    const mid = await lively.evaluate(() => { const r = document.querySelector('#dashRing').getBoundingClientRect(); return { x: r.left + r.width * .85, y: r.top + r.height * .2 }; });
    await lively.mouse.move(mid.x - 3, mid.y);
    await lively.mouse.move(mid.x, mid.y);
    await lively.waitForTimeout(600);
    assert.ok(!flat(await tilt(lively, '#dashRing')), 'la petite tuile s\'incline sous la souris');
    const weekTilt = await lively.evaluate(() => { const t = document.querySelector('.t-week'); const m = getComputedStyle(t).transform.match(/matrix3d\((.*)\)/); return m ? m[1].split(',').map(Number) : null; });
    assert.strictEqual(weekTilt, null, 'la grande tuile Semaine ne bouge pas encore');
    // the tilt never makes a click miss: the buttons of the tilted tile are under their own centre
    await lively.hover('#dashListsTile .tile-tabs button');
    await lively.waitForTimeout(600);
    assert.ok(!flat(await tilt(lively, '#dashListsTile')), 'la tuile des listes s\'incline');
    const missed = await lively.evaluate(() => [...document.querySelectorAll('#dashListsTile button, #dashListsTile input')].filter((b) => b.getClientRects().length && !b.closest('[hidden]')).filter((b) => { // the ones in view (a long list scrolls inside its tile)
      const r = b.getBoundingClientRect(); const box = (b.closest('.tile-scroll') || b.closest('.tile')).getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right;
    }).map((b) => {
      const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === b || b.contains(hit) ? '' : (b.className || b.id || b.tagName);
    }).filter(Boolean));
    assert.deepStrictEqual(missed, [], 'clic manqué sur une tuile inclinée : ' + missed);
    await lively.mouse.move(5, 5);
    await lively.waitForTimeout(900);
    assert.ok(flat(await tilt(lively, '#dashRing')) && flat(await tilt(lively, '#dashListsTile')), 'les tuiles reviennent à plat quand la souris part');
    await lively.close();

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
    await page.keyboard.press('Control+Shift+F');
    await page.fill('#search', 'lien');
    await until(() => page.$$eval('#searchResults .result', (r) => r.length >= 2), 'des résultats');
    await page.click('#searchResults .result');
    await until(async () => ['Beta', 'Gamma'].includes(await current()), 'un résultat ouvert');

    step = 'recherche dans les mails';
    for (const [uid, subject, text, days] of [[1, 'Offre de novembre', 'Un lien, des liens, encore un lien et ce lien.', 40], [2, 'lien', 'lien', 0], [3, 'Lien du cours', 'Le lien demandé.', 3]]) {
      const m = require(repo + '/lib/items').mailItem({ uid, date: Date.now() - days * 864e5, subject, text, from: { address: 'x@exemple.fr' } }, { id: 'essai', label: 'Moi' });
      srv.vault.items.set(m.id, m);
    }
    srv.vault._ver++;
    const found = () => page.$$eval('#searchResults .result .r-title', (l) => l.map((e) => e.firstChild ? e.textContent.replace(/MAIL$/, '') : ''));
    const pressed = (sel) => page.getAttribute(sel, 'aria-pressed');
    await page.fill('#search', '');
    await page.fill('#search', 'lien');
    await until(async () => (await found())[0] === 'lien', 'le mail dont l\'objet est la recherche, en premier');
    assert.ok((await found()).includes('Beta'), 'les notes aussi');
    await page.click('#searchMails');
    await until(async () => (await found()).length === 3, 'les mails seulement');
    assert.deepStrictEqual([await pressed('#searchMails'), await pressed('#searchRecent')], ['true', 'false']);
    await page.click('#searchRecent');
    await until(async () => (await found()).join('|') === 'lien|Lien du cours|Offre de novembre', 'par date');
    assert.match(await page.textContent('#searchResults .result .r-where'), /\d/, 'la date du mail');
    await page.fill('#search', '');
    await until(async () => (await found()).join('|') === 'lien|Lien du cours|Offre de novembre', 'rien de tapé : les derniers mails');
    // a folder chosen in the explorer holds no mail: the filter looks everywhere, and says so
    await page.evaluate(() => setScope('Projets'));
    await page.fill('#search', 'lien');
    await until(async () => (await found()).length === 3, 'les mails malgré le dossier choisi');
    assert.strictEqual(await shown('#searchScope'), false);
    // the search by meaning has neither filter
    await page.click('#searchSense');
    assert.deepStrictEqual([await pressed('#searchMails'), await pressed('#searchRecent'), await pressed('#searchSense')], ['false', 'false', 'true']);
    await page.click('#searchMails');
    assert.deepStrictEqual([await pressed('#searchMails'), await pressed('#searchSense')], ['true', 'false']);
    // a tag clicked in a note is looked for everywhere, not in the mails
    await page.evaluate(() => { setScope(''); searchFor('#projet'); });
    await until(async () => (await found()).includes('Delta'), 'l\'étiquette dans les notes');
    assert.strictEqual(await pressed('#searchMails'), 'false');
    await page.evaluate(() => { document.querySelector('#search').value = ''; runSearch(); });

    step = 'carte';
    await page.click('#sideTabs [data-side="files"]');
    await page.click('#btnGraph');
    await until(() => shown('#graphView'), 'la carte');
    assert.strictEqual(await page.isChecked('#g3d'), false, 'la carte en 2D');
    await until(() => page.$('#graphCanvas canvas'), 'la carte dessinée');
    await page.waitForTimeout(500);
    await page.click('#gClose');
    await until(async () => !(await shown('#graphView')), 'la carte fermée');

    step = 'Réglages';
    await page.keyboard.press('Control+,');
    await until(() => shown('#prefsModal'), 'les Réglages');
    await esc();
    await until(async () => !(await shown('#prefsModal')), 'les Réglages fermés');

    step = 'assistant';
    await page.keyboard.press('Control+Shift+A');
    await until(() => shown('#aiInput'), 'l\'assistant');
    await page.click('#aiConvs');
    await page.waitForTimeout(300);
    if (await shown('#aiChatsClose')) await page.click('#aiChatsClose');
    // without an engine (no Claude account nor key, as in the CI) the list of conversations has no close button
    if (!(await shown('#aiInput'))) { await page.click('#aiConvs'); await page.waitForTimeout(200); } // the list again
    if (await shown('#aiInput')) {
      await page.fill('#aiInput', 'Rien ne part : la question n\'est jamais envoyée.');
      await page.fill('#aiInput', '');
    }

    await page.focus('#aiInput').catch(() => {});
    await page.evaluate(() => window.closePanel());

    step = 'comptes';
    await page.click('#actPrefs');
    await page.click('#frameMenu [role=menuitem]:has-text("Mails et agendas")');
    await until(() => shown('#accModal'), 'la fenêtre Comptes');
    for (const t of await page.$$eval('#accTypes [data-acc]', (bs) => bs.map((b) => b.dataset.acc))) {
      await page.click(`#accTypes [data-acc="${t}"]`);
      await page.waitForTimeout(80);
    }
    await esc();
    await until(async () => !(await shown('#accModal')), 'Comptes fermé');

    step = 'corbeille';
    await page.keyboard.press('Control+Shift+E');
    await page.click('#tree .file[data-id="Gamma"]');
    await until(async () => (await current()) === 'Gamma', 'Gamma ouverte');
    await page.click('#btnDelete');
    await until(() => !fs.existsSync(path.join(vaultDir, 'Gamma.md')), 'Gamma à la corbeille');
    await page.click('#vaultBtn');
    await page.click('#vaultMenu [data-act="trash"]');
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
    await m.waitForSelector('#q');
    const view = () => m.evaluate(() => ['log', 'day', 'notes'].filter((id) => !document.getElementById(id).hidden).join());
    step = 'téléphone : Aujourd\'hui';
    await m.click('#today');
    await until(async () => (await view()) === 'day', 'la vue Aujourd\'hui');
    await until(() => m.evaluate(() => document.querySelector('#day').textContent.includes('Finir Delta') || document.querySelector('#day').children.length > 0), 'la vue Aujourd\'hui remplie');
    step = 'téléphone : notes';
    await m.click('#notesBtn');
    await until(async () => (await view()) === 'notes', 'la vue Notes');
    await m.fill('#nq', 'lien');
    await until(() => m.$('#nlist .nitem'), 'des notes trouvées');
    await m.click('#nlist .nitem');
    await until(() => m.$('#nbody .ntext, #nbody'), 'une note lue');
    step = 'téléphone : conversations';
    await m.click('#chats');
    await until(() => m.evaluate(() => !document.querySelector('#convs').hidden), 'les conversations');
    await m.click('#chats');
    step = 'téléphone : assistant';
    await m.click('#chatTab');
    await until(async () => (await view()) === 'log', 'la vue de l\'assistant');
    // le bouton Retour du téléphone ferme la vue ouverte au lieu de quitter Cortex
    step = 'téléphone : retour';
    await m.click('#today');
    await until(async () => (await view()) === 'day', 'la vue Aujourd\'hui (retour)');
    await m.goBack();
    await until(async () => (await view()) === 'log', 'Retour ramène à l\'assistant');
    // la page saute ensuite les entrées périmées (la note lue, la vue quittée par son onglet), un history.back() à la fois :
    // recharger avant la dernière annulerait le rechargement (ERR_ABORTED)
    await until(() => m.evaluate(() => history.state?.depth === 0), 'Retour revient à l\'entrée de départ, sans entrée périmée');
    assert.strictEqual(new URL(m.url()).pathname, '/m.html', 'toujours dans Cortex');
    await m.reload({ waitUntil: 'load' });
    await until(async () => (await view()) === 'log', 'la vue gardée');
    step = 'téléphone : version complète';
    await m.click('#more');
    await m.click('#full');
    await until(() => new URL(m.url()).pathname === '/', 'la version complète');
    await until(() => m.$('#layout'), 'la page du PC');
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
