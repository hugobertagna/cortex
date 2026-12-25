// La recherche unique (public/search-view.js, public/app/switcher.js, public/m/notes.js) : une fenêtre sur PC, un plein
// écran sur téléphone. Le mail au titre exact d'abord, « Mails » et « Plus récents », une ligne qui ne bouge plus sous le
// curseur, « Créer la note » toujours dernière, rien d'un tiers en HTML, vide / en cours / erreur, tout au clavier.
// CORTEX_SHOTS : dossier où garder des captures.
/* global document, window, state, setScope, searchFor, innerWidth, innerHeight, getComputedStyle, sw, sense, goScreen */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const S = require(repo + '/public/search-view');
const { mailItem, eventItem } = require(repo + '/lib/items');
const { search } = require(repo + '/lib/search');

// ---------- les règles, sans page ----------
const now = new Date(2026, 11, 23, 10, 0);
assert.strictEqual(S.when(new Date(2026, 11, 23, 8, 5), now), '8:05');
assert.strictEqual(S.when(new Date(2026, 11, 22, 8, 5), now), 'hier');
assert.strictEqual(S.when(new Date(2026, 8, 4), now), '4 sept.');
assert.strictEqual(S.when(new Date(2025, 8, 4), now), '4 sept. 25');
assert.ok(S.exact('Re: Été', 'ete') && S.exact('TEST', 'test') && !S.exact('Test 2', 'test'));
assert.match(S.line({ id: 'Agenda/Lycée/x', kind: 'event', title: 'DS', mtime: +new Date(2026, 11, 26, 14, 5), hits: [{ text: 'Événement : DS', ranges: [] }] }, { now }), /<small>samedi à 14:05 · Lycée<\/small>/);
// un extrait se lit sans les signes du Markdown, et ce qui est surligné reste le bon mot
{
  const t = '…- [ ] **DM** sur les [[suites]] 📅 2026-12-27';
  const at = t.indexOf('suites');
  const u = S.unmark(t, [[at, at + 6]]);
  assert.strictEqual(u.text, '…DM sur les suites 2026-12-27');
  assert.strictEqual(u.text.slice(...u.ranges[0]), 'suites');
  assert.strictEqual(S.unmark('2 - 3 et snake_case').text, '2 - 3 et snake_case', 'rien d\'autre ne bouge');
}
assert.match(S.line({ id: 'Mail/Moi/x', kind: 'mail', title: 'DS', from: 'A <a@b.fr>', mtime: 0, hits: [] }), /<small>A<\/small>/);
assert.ok(!/undefined/.test(Object.values({ a: 'mail', b: 'event', c: 'task', d: 'pdf', e: 'doc', f: 'drive', g: 'remote', h: 'folder', i: 'md' }).map((kind) => require(repo + '/public/icons').icon(S.iconOf(kind))).join()), 'chaque icône est dessinée');
const g = (l) => l.map((x) => [x.key, x.items.map((i) => i.id)]);
assert.deepStrictEqual(g(S.arrange([{ id: 'm', kind: 'mail' }, { id: 'n', kind: 'md' }, { id: 'p', kind: 'pdf' }, { id: 'e', kind: 'event' }], [{ id: 't', kind: 'task' }])),
  [['mails', ['m']], ['notes', ['n', 'p']], ['when', ['e', 't']]], 'le groupe du meilleur résultat d\'abord');
assert.deepStrictEqual(g(S.arrange([{ id: 'n', kind: 'md' }, { id: 'm', kind: 'mail' }], [])), [['notes', ['n']], ['mails', ['m']]]);
assert.strictEqual(S.url('été', { kind: 'mails', recent: true }), '/api/search?hits=1&limit=80&q=%C3%A9t%C3%A9&type=mail&sort=date');
assert.strictEqual(S.url('', { kind: 'files' }), '/api/search?hits=1&limit=80&q=&type=files&sort=date', 'rien de tapé : les derniers');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('recherche unique : règles OK, navigateur sauté, ' + why);
};
const until = async (fn, what, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };

(async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'search-one-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  put('Projets/Mes tests.md', '# Mes tests\n\nUn test de la pompe, un test du capteur.\n');
  put('Projets/Delta.md', '# Delta\n\nLe test du delta. #projet\n');
  put('Alpha.md', '# Alpha\n\nVoir [[Delta]].\n');
  put('Notes.txt', 'Un test dans un fichier texte');
  put('Tâches.md', '# Tâches\n\n- [ ] Finir le test de maths 📅 2027-01-08\n- [ ] Acheter du pain\n');
  put('Piège.md', '# Piège\n\n<img src=x onerror="window.PWNED=1"> piégé <b>gras</b>\n');
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const acct = { id: 'essai', label: 'Moi' };
  const add = (it) => { srv.vault.items.set(it.id, it); srv.vault._ver++; return it.id; };
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const exact = add(mailItem({ uid: 1, date: day(0), subject: 'test', text: 'un essai', from: { name: 'Claire Durand', address: 'c@exemple.fr' } }, acct));
  add(mailItem({ uid: 2, date: day(40), subject: 'Résultat du test', text: 'test test test test', from: { address: 'labo@exemple.fr' } }, acct));
  add(mailItem({ uid: 3, date: day(3), subject: 'Un <img src=x onerror="window.PWNED=1"> test', text: 'test <b>x</b>', from: { name: '<b>Pirate</b>', address: 'p@exemple.fr' } }, acct));
  add(eventItem({ summary: 'Test de physique', start: day(-3), end: day(-3), uid: 'ev1' }, { id: 'ag', label: 'Lycée' }));

  await until(() => srv.vault.notes.get('Notes.txt')?.content?.includes('fichier texte'), 'Notes.txt lu');

  try {
    // ---------- le serveur : les quatre filtres, l'expéditeur ----------
    const kinds = (type) => [...new Set(search(srv.vault, 'test', { type, withHits: true }).map((r) => r.kind))].sort();
    assert.deepStrictEqual([kinds('mail'), kinds('event'), kinds('md'), kinds('files')], [['mail'], ['event'], ['md'], ['doc']]);
    assert.match(search(srv.vault, 'test', { withHits: true })[0].from, /^Claire Durand/);
    const auth = { headers: { 'X-Cortex': '1' } };
    const viaHttp = await (await fetch(`http://127.0.0.1:${srv.port}/api/search?hits=1&q=test&type=files`, auth)).json();
    assert.deepStrictEqual(viaHttp.map((r) => r.id), ['Notes.txt']);

    let pw;
    try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
    let chrome;
    try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
    const shots = process.env.CORTEX_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const errors = [];
    try {
      for (const theme of ['light', 'dark']) await desk({ chrome, theme, shots, errors });
      for (const scheme of ['light', 'dark']) await phone({ pw, chrome, scheme, shots, errors });
      assert.deepStrictEqual(errors, []);
    } finally { await chrome.close(); }
    console.log('OK recherche unique (règles, serveur, PC et téléphone, clair et sombre)');
  } finally { await srv.close(); }

  async function desk({ chrome, theme, shots, errors }) {
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((t) => { try { localStorage.setItem('cortexTheme', t); localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortex.extras', '{"since":0,"map":true,"term":true}'); } catch { /* */ } }, theme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${srv.port}/`, { waitUntil: 'load' });
    await until(() => page.evaluate(() => state.notes.length >= 5), 'les notes');
    const shown = (sel) => page.$eval(sel, (e) => Boolean(e.getClientRects().length)).catch(() => false);
    const rows = () => page.$$eval('#switcherList .sw-item', (l) => l.map((x) => x.querySelector('.t b').textContent.trim()));
    const heads = () => page.$$eval('#switcherList .sw-hint', (l) => l.map((x) => x.textContent));
    const settled = () => until(() => page.evaluate(() => !sw.busy), 'la réponse');
    const type = async (t) => { await page.fill('#switcherInput', t); await settled(); };
    const cur = () => page.$eval('#switcherList .sel .t b', (x) => x.textContent.trim());
    const snap = (name) => shots && page.screenshot({ path: path.join(shots, `recherche-${name}-${theme}.png`) });
    const pressed = () => page.$$eval('#swFilters [aria-pressed="true"]', (l) => l.map((x) => x.textContent.trim()));

    // ---- vide : les derniers ouverts, puis « Aller à » ----
    await page.evaluate((id) => window.openNote('Alpha').then(() => window.openNote(id)), exact);
    await page.focus('#btnSwitcher');
    await page.keyboard.press('Enter');
    assert.deepStrictEqual([await shown('#switcher'), await page.evaluate(() => document.activeElement.id)], [true, 'switcherInput']);
    assert.deepStrictEqual(await heads(), ['Ouverts récemment', 'Aller à']);
    const empty = await rows();
    assert.deepStrictEqual(empty.slice(0, 2), ['test', 'Alpha'], 'le mail ouvert aussi');
    for (const x of ['Carte du cerveau', 'Journal du jour', 'Bilan de la semaine', 'Nouveau schéma', 'Corbeille']) assert.ok(empty.includes(x), x);
    await snap('vide');
    await page.keyboard.press('Escape');
    assert.deepStrictEqual([await shown('#switcher'), await page.evaluate(() => document.activeElement.id)], [false, 'btnSwitcher'], 'Échap rend le focus');

    // ---- « test » : le mail qui porte ce titre, en premier ----
    await page.keyboard.press('Control+Shift+F');
    await type('test');
    assert.deepStrictEqual(await heads(), ['Mails', 'Notes et fichiers', 'Tâches et rendez-vous']);
    assert.strictEqual(await cur(), 'test');
    assert.match(await page.textContent('#switcherList .sel small'), /^Claire Durand/);
    const all = await rows();
    for (const x of ['Mes tests', 'Delta', 'Notes.txt', 'Test de physique', 'Finir le test de maths']) assert.ok(all.includes(x), x + ' dans ' + all);
    assert.strictEqual(all.at(-1), 'Créer la note « test »');
    assert.strictEqual(await page.$$eval('#switcherList img, #switcherList b b, #switcherList script', (l) => l.length), 0, 'le texte d\'un tiers reste du texte');
    assert.ok(all.includes('Un <img src=x onerror="window.PWNED=1"> test'));
    await snap('test');

    // ---- les filtres, au clavier ----
    await page.keyboard.press('Tab');
    assert.deepStrictEqual(await pressed(), ['Tout']);
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await settled();
    assert.deepStrictEqual([await pressed(), await heads()], [['Mails'], ['Mails']]);
    assert.strictEqual((await rows()).filter((x) => !/^Créer/.test(x)).length, 3);
    await page.click('#swRecent');
    await settled();
    assert.deepStrictEqual((await rows()).slice(0, 3), ['test', 'Un <img src=x onerror="window.PWNED=1"> test', 'Résultat du test'], 'par date');
    await type('');
    assert.strictEqual((await rows())[0], 'test', 'rien de tapé : les derniers mails');
    await page.click('#swRecent');
    for (const [k, want] of [['notes', ['Delta', 'Mes tests', 'Tâches']], ['events', ['Test de physique']], ['files', ['Notes.txt']]]) {
      await page.click(`#swFilters [data-k="${k}"]`);
      await type('test');
      assert.deepStrictEqual((await rows()).filter((x) => !/^Créer/.test(x)).sort(), want, k);
    }
    await page.click('#swFilters [data-k="all"]');
    await settled();

    // ---- le focus reste dans la fenêtre ----
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.querySelector('#switcher').contains(document.activeElement)), 'Tab ' + i); }

    // ---- une ligne trouvée ne bouge plus sous le curseur ----
    let free = null;
    await page.route('**/api/search?*', async (r) => { await new Promise((ok) => { free = ok; }); await r.continue(); });
    await page.fill('#switcherInput', 'delta');
    await until(() => free, 'la demande partie');
    assert.deepStrictEqual(await rows(), ['Delta'], 'le nom, tout de suite, et rien à créer avant la réponse');
    assert.ok(await shown('#swSpin'));
    await snap('en-cours');
    free(); free = null; await settled();
    await page.fill('#switcherInput', 'tes');
    await until(() => free, 'la demande partie');
    await page.focus('#switcherInput');
    const first = await rows();
    assert.ok(first.includes('Mes tests'), first.join());
    const at = () => page.$eval('#switcherList .sel', (x) => Math.round(x.getBoundingClientRect().top));
    await page.keyboard.press('ArrowDown');
    const before = await at();
    free(); free = null; await settled();
    assert.deepStrictEqual([await cur(), await at(), (await heads())[0], (await rows()).slice(0, first.length)], [first[1], before, 'Notes et fichiers', first], 'ce qui arrive va dessous');
    assert.ok((await heads()).includes('Mails'));
    // Entrée avant la réponse : le meilleur résultat, pas le premier nom venu
    await page.fill('#switcherInput', 'test');
    await until(() => free, 'la demande partie');
    await page.focus('#switcherInput');
    await page.keyboard.press('Enter');
    assert.ok(await shown('#switcher'), 'attend la réponse');
    free();
    await until(async () => !(await shown('#switcher')), 'la recherche refermée'); // ce mail est déjà ouvert depuis le début : lui seul ne dit rien
    await until(() => page.evaluate((id) => state.current?.id === id, exact), 'le mail « test » ouvert');
    await page.unroute('**/api/search?*');

    // ---- Ctrl+Entrée : à côté ; un dossier ; une tâche ----
    await page.keyboard.press('Control+p');
    await type('Delta');
    await page.keyboard.press('Control+Enter');
    await until(() => shown('#sideView'), 'Delta à côté');
    assert.strictEqual(await page.evaluate(() => state.current.id), exact, 'le mail reste');
    await page.keyboard.press('Control+p');
    await type('projets');
    assert.strictEqual(await cur(), 'Projets');
    await page.keyboard.press('Enter');
    await until(() => page.evaluate(() => state.scope === 'Projets'), 'le dossier');
    await page.keyboard.press('Control+p');
    await type('test maths');
    await page.click('#switcherList .sw-item:has-text("Finir le test de maths")');
    await until(() => page.evaluate(() => state.current?.id === 'Tâches'), 'la note de la tâche');

    // une commande passe devant les textes, jamais devant un titre qui porte le mot
    await page.keyboard.press('Control+p');
    await type('projet');
    assert.deepStrictEqual([await cur(), (await rows()).includes('Nouveau projet')], ['Projets', true]);
    await type('corbeille');
    assert.strictEqual(await cur(), 'Corbeille');
    await page.keyboard.press('Escape');

    // ---- le dossier choisi : partout d'abord, dedans au clic ----
    await page.keyboard.press('Control+p');
    await type('test');
    assert.ok((await rows()).includes('Notes.txt'), 'partout');
    await page.click('#swHere');
    await settled();
    assert.deepStrictEqual((await rows()).filter((x) => !/^Créer/.test(x)).sort(), ['Delta', 'Mes tests']);
    await page.evaluate(() => setScope(''));
    await page.keyboard.press('Escape');

    // ---- d'ailleurs : une étiquette, « Chercher un mail » ----
    await page.evaluate(() => searchFor('#projet'));
    await settled();
    assert.deepStrictEqual([await page.inputValue('#switcherInput'), await rows()], ['#projet', ['Delta']], 'rien à créer pour une étiquette');
    await page.keyboard.press('Escape');
    await page.evaluate(() => goScreen('mails'));
    await until(() => shown('#viewMails'), 'Mails');
    await page.click('#viewMails [data-ml="find"]');
    await settled();
    assert.deepStrictEqual(await pressed(), ['Mails']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+p');
    assert.deepStrictEqual(await pressed(), ['Tout'], 'le filtre ne reste pas');

    // ---- rien, puis une erreur : dits, avec quoi faire ----
    await type('zzzintrouvable');
    assert.match(await page.textContent('#swMsg'), /Rien avec « zzzintrouvable »/);
    assert.deepStrictEqual(await rows(), ['Créer la note « zzzintrouvable »']);
    assert.strictEqual(await page.$('#switcherList .sense'), null, 'pas de recherche par le sens tant qu\'elle n\'est pas activée');
    await snap('rien');
    await page.evaluate(() => { sense.status = { enabled: true, here: true, state: 'ready', indexed: 4, total: 4 }; });
    await page.route('**/api/semantic/search?*', (r) => r.fulfill({ json: [{ id: 'Alpha', kind: 'md', excerpt: 'Une <b>idée</b> proche', score: 0.8 }] }));
    await type('zzzencore');
    assert.strictEqual(await cur(), 'Chercher par le sens');
    await page.keyboard.press('Enter');
    await until(async () => (await heads()).includes('Par le sens'), 'les notes proches');
    assert.deepStrictEqual([await cur(), await rows()], ['Alpha', ['Alpha', 'Créer la note « zzzencore »']]);
    await page.route('**/api/search?*', (r) => r.fulfill({ status: 500, json: { error: 'Panne.' } }));
    await type('delta');
    assert.match(await page.textContent('#swMsg'), /La recherche ne répond pas/);
    assert.strictEqual((await rows())[0], 'Delta', 'les noms restent');
    await snap('erreur');
    await page.unroute('**/api/search?*');
    await page.click('#swMsg [data-sw="retry"]');
    await until(async () => !(await page.textContent('#swMsg')).trim(), 'réparé');

    // ---- « Chercher plus précisément » : la syntaxe et la recherche par le sens ----
    await page.click('#swTips summary');
    await page.click('#swTips [data-ex="type:pdf"]');
    assert.strictEqual(await page.inputValue('#switcherInput'), 'delta type:pdf ', 's\'ajoute à ce qui est tapé');
    await page.evaluate(() => { sense.status = { enabled: false, state: 'off', modelSizeMb: 280 }; window.renderTips(); });
    assert.match(await page.textContent('#swTips'), /280 Mo/, 'son coût avant de l\'activer');

    // ---- une petite fenêtre : tout tient ----
    await page.setViewportSize({ width: 1093, height: 614 });
    await type('test');
    const fit = await page.evaluate(() => { const r = document.querySelector('#switcher .sw-sheet').getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; });
    assert.ok(fit, 'la fenêtre tient');
    await snap('petit');
    assert.strictEqual(await page.evaluate(() => window.PWNED), undefined);
    // un clic à côté ferme ; créer
    await page.mouse.click(5, 300);
    assert.strictEqual(await shown('#switcher'), false);
    await page.keyboard.press('Control+p');
    await type('Neuve ' + theme);
    await page.keyboard.press('Enter');
    await until(() => page.evaluate((t) => state.current?.id.endsWith('Neuve ' + t), theme), 'la note créée');
    await ctx.close();
  }

  async function phone({ pw, chrome, scheme, shots, errors }) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.goto(`http://localhost:${srv.port}/m.html`, { waitUntil: 'load' });
    const rows = () => m.$$eval('#nfound .nitem', (l) => l.map((x) => x.querySelector('.t b').textContent.trim()));
    const heads = () => m.$$eval('#nfound .c-sec', (l) => l.map((x) => x.textContent));
    const has = (x) => m.waitForFunction((t) => [...document.querySelectorAll('#nfound .nitem b')].some((b) => b.textContent.trim() === t), x);
    const snap = async (name) => {
      const bad = await m.evaluate(() => {
        const out = document.documentElement.scrollWidth > innerWidth ? ['dépasse'] : [];
        for (const el of document.querySelectorAll('#nsearch button, #nsearch input')) { const r = el.getBoundingClientRect(); if (r.width && (r.height < 43.5 || r.width < 43.5)) out.push(el.id || el.textContent.trim()); }
        if (parseFloat(getComputedStyle(document.querySelector('#nq')).fontSize) < 16) out.push('zoom de Safari');
        return out;
      });
      assert.deepStrictEqual(bad, [], name);
      if (shots) await m.screenshot({ path: path.join(shots, `tel-recherche-${name}-${scheme}.png`) });
    };
    // depuis Aujourd'hui : plein écran, puis Retour y ramène
    await m.click('#find');
    await m.waitForSelector('#nsearch:not([hidden])');
    assert.deepStrictEqual([await m.evaluate(() => document.activeElement.id), await m.isVisible('#tabs'), await m.isVisible('#top'), await m.isVisible('#nlist')], ['nq', false, false, false]);
    await m.waitForSelector('#nfound .nitem');
    assert.deepStrictEqual(await heads(), ['Modifiées récemment']);
    await snap('vide');
    await m.fill('#nq', 'test');
    await has('Finir le test de maths');
    assert.deepStrictEqual([(await heads())[0], (await rows())[0]], ['Mails', 'test'], 'le mail au titre exact d\'abord');
    assert.ok((await rows()).includes('Mes tests'));
    assert.strictEqual(await m.$$eval('#nfound img, #nfound b b', (l) => l.length), 0);
    await snap('test');
    // les filtres
    await m.click('#nkinds [data-k="mails"]');
    await m.waitForFunction(() => document.querySelectorAll('#nfound .nitem').length === 3);
    await m.click('#nrecent');
    await m.waitForFunction(() => document.querySelectorAll('#nfound .nitem b')[2]?.textContent.trim() === 'Résultat du test');
    await m.click('#nrecent');
    await m.click('#nkinds [data-k="all"]');
    await has('Delta');
    // une note, puis Retour : la recherche comme on l'a laissée ; Retour encore : Aujourd'hui
    await m.click('#nfound .nitem:has-text("Delta")');
    await m.waitForSelector('#nread:not([hidden])');
    await m.goBack();
    await m.waitForSelector('#nsearch:not([hidden])');
    assert.deepStrictEqual([await m.inputValue('#nq'), (await rows()).includes('Delta')], ['test', true]);
    await m.click('#nfound .nitem >> nth=0');
    await m.waitForSelector('#mailIn .mv-body');
    await m.goBack();
    await m.waitForSelector('#mailBox', { state: 'hidden' });
    assert.ok(await m.isVisible('#nsearch'));
    await m.click('#nclear');
    assert.deepStrictEqual([await m.inputValue('#nq'), await m.evaluate(() => document.activeElement.id)], ['', 'nq']);
    await m.goBack();
    await m.waitForFunction(() => state.view === 'day');
    assert.deepStrictEqual([await m.isVisible('#day'), await m.isVisible('#nsearch')], [true, false]);
    // depuis Mails : le filtre « Mails », et le bouton Retour de la page
    await m.click('#mailsTab');
    await m.click('#find');
    await m.waitForSelector('#nkinds [data-k="mails"][aria-pressed="true"]');
    await m.waitForFunction(() => document.querySelectorAll('#nfound .nitem').length === 3);
    await m.click('#nsback');
    await m.waitForFunction(() => state.view === 'mails');
    // depuis Notes : rien, puis une panne
    await m.click('#notesBtn');
    await m.waitForSelector('#nlist .nitem');
    await m.click('#find');
    await m.fill('#nq', 'zzzrien');
    await m.waitForFunction(() => /Rien avec « zzzrien »/.test(document.querySelector('#nfound').textContent));
    await snap('rien');
    await m.route('**/api/search?*', (r) => r.abort());
    await m.fill('#nq', 'delta');
    await m.waitForSelector('#nfound [data-nretry]');
    await snap('panne');
    await m.unroute('**/api/search?*');
    await m.click('#nfound [data-nretry]');
    await has('Delta');
    await m.goBack();
    await m.waitForSelector('#nsearch', { state: 'hidden' });
    assert.deepStrictEqual([await m.isVisible('#nlist'), await m.isVisible('#tabs')], [true, true]);
    assert.strictEqual(await m.evaluate(() => window.PWNED), undefined);
    await ctx.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
