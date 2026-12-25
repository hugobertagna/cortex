// Ce qui est rangé tant que ça ne sert pas (public/app/extras.js, « Plus de réglages » de public/app/prefs.js) et le dossier
// de notes de quelqu'un qui commence (lib/start-folder.js). Deux personnes, dans Chromium : celle qui ouvre Cortex pour la
// première fois ne voit ni carte, ni terminal, ni outils de sécurité, et les trouve par Ctrl+P ; chez celle qui
// s'en sert déjà, carte et terminal sont éteints aussi, ce qui était ouvert marche encore, et ses rapports restent. CORTEX_SHOTS = dossier des captures.
/* global document, extras, state, learnSt:writable, renderLearn, openNote, openPrefs, extraOn, extraKey, openGraph, termState */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const { prepareFolder, codeFolder } = require(repo + '/lib/start-folder');

const base = fs.mkdtempSync(path.join(scratch, 'extras-'));
const tree = (d, at = '') => fs.readdirSync(path.join(d, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(d, at + e.name + '/') : [at + e.name])).sort();
const mk = (...p) => { const d = path.join(base, ...p); fs.mkdirSync(d, { recursive: true }); return d; };

// ---------- le dossier de notes de quelqu'un qui commence ----------
const seeded = mk('neuf');
fs.mkdirSync(path.join(seeded, '.git')); // caché : ne compte pas
assert.strictEqual(prepareFolder(seeded, { root: repo, full: true }), true);
assert.deepStrictEqual(tree(seeded), ['Bienvenue.md', 'CLAUDE.md', '_templates/Journal.md', '_templates/Note.md']);
for (const f of tree(seeded)) assert.doesNotMatch(fs.readFileSync(path.join(seeded, f), 'utf8'), /hackerone|bug bounty|idor|finding|faille/i, f + ' : rien de la chasse aux failles');
assert.strictEqual(prepareFolder(seeded, { root: repo, full: true }), false, 'une seule fois');
const plain = mk('dossier choisi');
prepareFolder(plain, { root: repo, full: false });
assert.deepStrictEqual(tree(plain), ['CLAUDE.md', '_templates/Journal.md', '_templates/Note.md'], 'un dossier choisi : pas de note de bienvenue');
// un dossier qui a quelque chose, même un seul fichier à lui, n'est jamais touché
const mine = mk('à moi');
fs.writeFileSync(path.join(mine, 'photo.jpg'), 'x');
assert.strictEqual(prepareFolder(mine, { root: repo, full: true }), false);
assert.deepStrictEqual(tree(mine), ['photo.jpg']);
// lancé depuis le code : notes/, sauf chez qui se sert déjà de vault/
const code = mk('code');
mk('code', 'vault');
assert.strictEqual(codeFolder(code), path.join(code, 'notes'));
mk('code', 'vault', '_brain');
assert.strictEqual(codeFolder(code), path.join(code, 'vault'), 'ses notes restent où elles sont');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('outils en plus : page sautée, ' + why);
};
(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const { startServer } = require(repo + '/server');
  const start = (vaultDir) => startServer({ vaultDir, port: 0, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  const open = async (srv, init, theme = 'light') => {
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(([kv, t]) => { try { if (localStorage.getItem('cortexTheme')) return; localStorage.setItem('cortexTheme', t); localStorage.setItem('cortex.graph3d', 'false'); for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } }, [init, theme]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url()); });
    await page.goto(srv.url + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof extraOn === 'function' && state.notes.length && document.querySelector('#layout').dataset.screen);
    return page;
  };
  const menu = async (page, sel) => {
    await page.click(sel);
    await page.waitForSelector('#frameMenu:popover-open');
    const l = await page.$$eval('#frameMenu button', (b) => b.map((x) => x.textContent));
    await page.keyboard.press('Escape');
    return l.join('|');
  };
  const palette = async (page, q) => {
    await page.keyboard.press('Control+p');
    await page.fill('#switcher input', q);
    await page.waitForFunction((n) => [...document.querySelectorAll('#switcher [role="option"]')].some((o) => o.textContent.includes(n)), q);
    await page.locator('#switcher [role="option"]', { hasText: q }).first().click();
  };
  const seen = (page, sel) => page.isVisible(sel);
  const ask = (page) => page.evaluate(() => { learnSt = { ...learnSt, running: false, ask: [{ name: 'v', label: 'Cours', docs: 3 }] }; renderLearn(); });
  const rubs = (page) => page.$$eval('#prefsNav [data-rub]', (b) => b.map((x) => x.dataset.rub).join());
  let srv = await start(seeded);
  try {
    // ---------- la première fois ----------
    let page = await open(srv, {});
    await ask(page);
    assert.strictEqual(await seen(page, '#dashLearnBand'), false, 'pas de question sur le profil la première fois');
    assert.doesNotMatch(await menu(page, '#vaultBtn').catch(async () => { await page.evaluate(() => openNote('Bienvenue')); return menu(page, '#vaultBtn'); }), /Terminal/);
    await page.evaluate(() => openNote('Bienvenue'));
    assert.doesNotMatch(await menu(page, '#btnTreeMore'), /Carte/);
    assert.strictEqual(await seen(page, '#btnFmtMore'), false, 'pas d\'outils de sécurité dans la barre d\'écriture');
    assert.strictEqual(await seen(page, '#toolbar [data-fmt="bold"]'), true);

    // le raccourci tapé par erreur n'ouvre rien ; il dit quoi faire
    await page.keyboard.press('Control+g');
    await page.getByRole('button', { name: 'Allumer' }).waitFor();
    assert.strictEqual(await seen(page, '#graphView'), false);
    assert.strictEqual(await page.evaluate(() => extraOn('map')), false);
    // demandée par son nom : elle s'ouvre, et reste
    await palette(page, 'Carte du cerveau');
    await page.waitForSelector('#graphView:not(.hidden)');
    await page.click('#gClose');
    assert.match(await menu(page, '#btnTreeMore'), /Carte/);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof extraOn === 'function' && state.notes.length);
    assert.deepStrictEqual(await page.evaluate(() => [extraOn('map'), extraOn('term'), extraOn('reports')]), [true, false, false], 'le choix est gardé ; revenir ne rallume pas le reste');

    // Réglages : l'essentiel, puis le reste d'un clic
    await page.click('#actPrefs');
    await page.waitForSelector('#prefsMore');
    assert.strictEqual(await rubs(page), 'look,mail,folders,ai,reminders,help');
    if (shots) await page.screenshot({ path: path.join(shots, 'extras-neuf.png') });
    await page.click('#prefsMore');
    assert.strictEqual(await rubs(page), 'look,mail,folders,ai,reminders,help,school,money,pc,health');
    await page.click('#prefsNav [data-rub="pc"]');
    await page.click('#prefsMore');
    assert.strictEqual(await page.getAttribute('#prefsNav [aria-current="page"]', 'data-rub'), 'look', 'replié : la rubrique ouverte ne reste pas cachée');
    // un lien vers une rubrique rangée l'ouvre
    await page.evaluate(() => openPrefs('health'));
    await page.waitForSelector('#prefsNav [data-rub="health"][aria-current="page"]');

    // les rapports de sécurité : rien n'est écrit sans le clic, puis les quatre modèles sont là
    await page.click('#prefsNav [data-rub="look"]');
    await page.click('[data-extra-set="reports"]');
    assert.strictEqual(fs.existsSync(path.join(seeded, '_templates', 'Finding.md')), false);
    await page.click('[data-extra-models]');
    await page.waitForFunction(() => state.byId.has('_templates/Technique'));
    await page.waitForSelector('[data-extra-models]', { state: 'detached' });
    assert.deepStrictEqual(fs.readdirSync(path.join(seeded, '_templates')).sort(), ['Finding.md', 'Journal.md', 'Note.md', 'Programme.md', 'Rapport bug bounty.md', 'Technique.md']);
    await page.evaluate(() => openNote('Bienvenue'));
    await page.waitForSelector('#btnFmtMore');
    // éteindre range, sans rien enlever du dossier
    await page.evaluate(() => openPrefs('look'));
    await page.click('[data-extra-set="reports"]');
    assert.strictEqual(await page.evaluate(() => document.querySelector('#btnFmtMore').hidden), true);
    assert.strictEqual(fs.existsSync(path.join(seeded, '_templates', 'Finding.md')), true);
    // quelques jours plus tard, la question du profil arrive (une bande à la fois : le tout début passé avant)
    await page.evaluate(() => { extras.since = Date.now() - 4 * 864e5; });
    await page.evaluate(() => document.querySelector('#actHome').click());
    await page.click('#welcome [data-w="skip"]');
    await ask(page);
    await page.waitForSelector('#dashLearnBand');
    await page.context().close();
    await srv.close();

    // ---------- un PC où Cortex a déjà servi : carte et terminal éteints aussi, le reste ne bouge pas ----------
    const used = mk('installé');
    fs.writeFileSync(path.join(used, 'Alpha.md'), '# Alpha\n');
    fs.mkdirSync(path.join(used, '_templates'));
    fs.writeFileSync(path.join(used, '_templates', 'Finding.md'), '# {{title}}\n');
    srv = await start(used);
    page = await open(srv, { 'cortex.recent': ['Alpha'] }, 'dark');
    await ask(page);
    await page.waitForSelector('#dashLearnBand');
    await page.evaluate(() => openNote('Alpha'));
    await page.waitForSelector('#btnFmtMore');
    assert.deepStrictEqual(await page.evaluate(() => [extraOn('map'), extraOn('term'), extraOn('reports'), extras.since]), [false, false, true, 0]);
    assert.doesNotMatch(await menu(page, '#btnTreeMore'), /Carte/);
    assert.doesNotMatch(await menu(page, '#btnNoteMore'), /carte/);
    assert.doesNotMatch(await menu(page, '#vaultBtn'), /Terminal/);
    await page.keyboard.press('Control+g');
    await page.getByRole('button', { name: 'Allumer' }).waitFor();
    assert.strictEqual(await seen(page, '#graphView'), false);
    // la carte était ouverte dans un onglet : il revient, il marche, et Ctrl+G y mène sans rien demander
    await page.evaluate(() => openGraph());
    await page.reload({ waitUntil: 'load' });
    const card = page.locator('#tabBar').getByText('Carte', { exact: true });
    await card.click();
    await page.waitForSelector('#graphView:not(.hidden)');
    await page.evaluate(() => openNote('Alpha'));
    await page.waitForSelector('#graphView', { state: 'hidden' });
    await page.keyboard.press('Control+g');
    await page.waitForSelector('#graphView:not(.hidden)');
    assert.strictEqual(await page.evaluate(() => extraOn('map')), false, 'rien ne l\'a allumée');
    // fermée : le raccourci redemande, « Allumer » l'ouvre et elle reste
    await page.click('#gClose');
    await page.keyboard.press('Control+g');
    await page.getByRole('button', { name: 'Allumer' }).click();
    await page.waitForSelector('#graphView:not(.hidden)');
    assert.match(await menu(page, '#btnTreeMore'), /Carte/);
    // un terminal ouvert (la connexion à Claude) : son raccourci le range, sans dire qu'il est éteint
    assert.deepStrictEqual(await page.evaluate(() => {
      let n = 0;
      termState.open = true; extraKey('term', () => { n++; });
      termState.open = false; extraKey('term', () => { n++; });
      return [n, extraOn('term')];
    }), [1, false]);
    assert.deepStrictEqual(tree(used).filter((f) => !/^(_brain|Hubs|Thèmes)\//.test(f)), ['Alpha.md', '_templates/Finding.md'], 'rien n\'est ajouté ni changé dans ses notes');
    await page.context().close();
    assert.deepStrictEqual(errors, []);
    console.log('outils en plus : OK');
  } finally { await chrome.close(); await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
