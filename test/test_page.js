// La page dans Chromium (Playwright) : public/index.html sur un dossier de notes d'essai, ses vues principales
// (accueil, note ouverte, tapée et enregistrée, Ctrl+P, recherche, carte en 2D, Réglages, assistant ouvert sans
// rien envoyer, Comptes, corbeille, onglets), puis public/m.html en téléphone et ses vues. Échoue sur une erreur
// de la page (pageerror), une erreur de la console, ou une requête vers une autre adresse que le serveur
// d'essai : rien ne part sur Internet.
// Playwright n'est pas une dépendance de Cortex : sans lui ou sans navigateur, la suite est sautée, sauf avec
// CORTEX_TEST_BROWSER=1 (la CI sur Linux), où c'est un échec.
/* global document, state -- dans page.evaluate, côté page */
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
w(path.join(vaultDir, 'Projets', 'Delta.md'), '# Delta\n\nProjet lié à [[Alpha]]. #projet\n\n- [ ] Finir Delta 📅 2030-01-15\n');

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
    page.setDefaultTimeout(5000);
    const shown = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return Boolean(e && !e.classList.contains('hidden') && !e.hidden && e.getClientRects().length > 0); }, sel);
    const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
    const current = () => page.evaluate(() => state.current?.id);
    const tabCount = () => page.$$eval('#tabList .tab', (t) => t.length);

    step = 'accueil';
    await page.goto(origin + '/', { waitUntil: 'load' });
    await until(() => page.evaluate(() => document.querySelector('#layout')?.dataset.main === 'empty'), 'l\'accueil');
    await until(() => page.$('#tree .file[data-id="Alpha"]'), 'la note Alpha dans l\'arbre');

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

    step = 'carte';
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

    step = 'comptes';
    await page.click('#actAccounts');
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
    await ctx.close();

    // ---------- the phone: / sends it to /m.html ----------
    step = 'téléphone';
    const phone = await chrome.newContext({ ...pw.devices['Pixel 7'] });
    await watch(phone);
    const m = await phone.newPage();
    m.setDefaultTimeout(5000);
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
    await m.click('#notesBtn');
    await until(async () => (await view()) === 'log', 'la vue de l\'assistant');
    await m.reload({ waitUntil: 'load' });
    await until(async () => (await view()) === 'log', 'la vue gardée');
    step = 'téléphone : version complète';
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
