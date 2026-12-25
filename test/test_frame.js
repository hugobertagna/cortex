// Le cadre du PC (public/app/screens.js) dans Chromium : la barre à cinq, les écrans et leur focus, « À valider » et
// Réglages (chaque ligne mène à quelque chose), le bouton ＋, l'assistant par-dessus la page, les raccourcis.
/* global document, state, aiState, goScreen, registerScreen, screens, screenState, readPending, renderHealth, accState, openNote, getComputedStyle, innerHeight */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('cadre : sauté, ' + why);
};

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const root = fs.mkdtempSync(path.join(scratch, 'cadre-'));
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  write('Alpha.md', '# Alpha\n\nVoir [[Beta]].\n');
  write('Beta.md', '# Beta\n');
  write('Tâches.md', '# Tâches\n\n- [ ] Rendre le livre\n');
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir: root, port: 0, log: () => {} });
  const item = require(repo + '/lib/items').mailItem({ uid: 1, date: Date.now(), subject: 'Sortie au musée', text: 'Rendez-vous à 8 h.', from: { address: 'x@exemple.fr' } }, { id: 'essai', label: 'Moi' });
  srv.vault.items.set(item.id, item); srv.vault._ver++;
  const wait = async (fn, what, ms = 6000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error('attendu : ' + what); };
  try {
    for (const theme of ['dark', 'light']) {
      const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
      const page = await ctx.newPage();
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
      page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url()); });
      const pend = { total: 6, spending: 2, tricount: 0, mail: 1, agenda: 1, note: 0, task: 1, profile: 1, actions: [{ id: 'a1', chatId: 'c-perdue', type: 'mail', subject: 'Réponse <b>au lycée</b>', to: ['a@exemple.fr'] }] };
      await page.route('**/api/pending*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(pend) }));
      // la liste des mails : test_mail_reply l'essaie avec une vraie (fausse) boîte
      await page.route('**/api/mails*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: [{ id: item.id, from: 'x@exemple.fr', addr: 'x@exemple.fr', subject: 'Sortie au musée', snippet: 'Rendez-vous à 8 h.', date: item.mail.date, box: 'essai', att: 0 }], boxes: [{ id: 'essai', label: 'Moi', type: 'gmail', reply: true, tidy: true }], next: null }) }));
      await page.goto(srv.url + '/', { waitUntil: 'load' });
      await page.waitForFunction(() => typeof goScreen === 'function' && state.notes.length >= 3);
      const shown = (sel) => page.evaluate((s) => Boolean(document.querySelector(s)?.getClientRects().length), sel);
      const lit = () => page.$$eval('.activity [aria-current="page"]', (b) => b.map((x) => x.id));
      const focus = () => page.evaluate(() => document.activeElement.id);
      const at = () => page.evaluate(() => ({ screen: document.querySelector('#layout').dataset.screen, main: document.querySelector('#layout').dataset.main }));

      // ---- Aujourd'hui : ni colonne, ni onglets ----
      assert.deepStrictEqual([await lit(), await shown('.sidebar.left'), await shown('#tabBar'), await shown('#btnPanel')], [['actHome'], false, false, false]);
      assert.strictEqual(await shown('#actSpend'), false, 'Dépenses : seulement quand il y a quelque chose');
      // les textes du cadre se lisent, dans les deux palettes
      const contrast = await page.evaluate(() => {
        const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
        const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
        return [...document.querySelectorAll('.activity .act, .search-trigger span')].filter((e) => e.getClientRects().length).map((e) => { const a = lum(rgb(getComputedStyle(e).color)); const b = lum(bg(e)); return [e.id || e.textContent, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)]; }).filter(([, c]) => c < 4.5);
      });
      assert.deepStrictEqual(contrast, [], theme + ' : contraste');

      // ---- Notes : la colonne, rien d'ouvert, le focus sur le titre ----
      await page.click('#actNotes');
      assert.deepStrictEqual([await lit(), await at(), await focus()], [['actNotes'], { screen: 'notes', main: 'void' }, 'spaceTitle']);
      assert.ok(await shown('#voidView [data-void="new"]') && await shown('#tree'));
      await page.focus('#sideTabs [data-side="files"]');
      await page.keyboard.press('ArrowRight');
      assert.deepStrictEqual([await shown('#calGrid'), await page.evaluate(() => document.activeElement.dataset.side)], [true, 'journal']);
      await page.click('#sideTabs [data-side="files"]');
      await page.click('#tree .file[data-id="Alpha"]');
      await wait(async () => (await at()).main === 'note', 'Alpha ouverte');
      // l'aller-retour garde la note
      await page.click('#actHome');
      assert.deepStrictEqual([await lit(), (await at()).main], [['actHome'], 'empty']);
      await page.click('#actNotes');
      await wait(async () => (await at()).main === 'note' && await page.evaluate(() => state.current.id === 'Alpha'), 'Alpha retrouvée');

      // ---- Mails : la liste des mails seulement, puis un mail, et chacun son onglet ----
      await page.click('#actMails');
      await wait(async () => (await page.$$('#mlList .ml')).length === 1, 'le mail listé');
      assert.deepStrictEqual([await at(), await focus(), await page.textContent('#mailsTitle'), await shown('#sideTabs')], [{ screen: 'mails', main: 'void' }, 'mailsTitle', 'Mails', false]);
      await page.click('#mlList .ml');
      await wait(async () => (await at()).main === 'note', 'le mail ouvert');
      assert.deepStrictEqual([await lit(), await shown('#mlList')], [['actMails'], true]);
      // chercher dans les mails, puis revenir à la liste
      await page.click('#viewMails [data-ml="find"]');
      assert.strictEqual(await page.getAttribute('#swFilters [data-k="mails"]', 'aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      assert.deepStrictEqual([await shown('#mlList'), await page.evaluate(() => document.activeElement.dataset.ml)], [true, 'find']);
      await page.click('#actNotes');
      await wait(() => page.evaluate(() => state.current?.id === 'Alpha'), 'la dernière note, pas le mail');
      assert.ok(await shown('#tree'));
      await page.click('#actMails');
      await wait(() => page.evaluate(() => state.current?.id.startsWith('Mail/')), 'le dernier mail, pas la note');
      await page.keyboard.press('Control+w');
      await wait(async () => (await at()).main === 'void', 'le mail fermé : la liste reste');
      assert.strictEqual((await at()).screen, 'mails');

      // ---- un texte pas enregistré l'est avant de quitter la note ----
      await page.evaluate(() => openNote('Beta', { pin: true }));
      await wait(async () => (await at()).main === 'note', 'Beta');
      await page.click('#modeSeg [data-mode="edit"]');
      await page.click('#editor');
      await page.keyboard.press('Control+End');
      await page.keyboard.type('Ligne ' + theme);
      await page.click('#actMails');
      await wait(() => fs.readFileSync(path.join(root, 'Beta.md'), 'utf8').includes('Ligne ' + theme), 'Beta enregistrée');

      // ---- À valider : le compte, chaque ligne, le clavier ----
      await page.evaluate(() => readPending());
      await wait(() => shown('#btnPending'), 'le compteur');
      assert.strictEqual(await page.textContent('#pendingN'), '6');
      await page.focus('#btnPending');
      await page.keyboard.press('Enter');
      await wait(async () => (await page.$$('#pvList [data-k]')).length === 2, 'la liste');
      assert.deepStrictEqual(await page.$$eval('#pvList [data-k] b', (b) => b.map((x) => x.textContent)), ['2 questions sur ton argent', 'Réponse <b>au lycée</b>'], 'tout échappé');
      assert.deepStrictEqual([await at(), await focus(), await shown('.sidebar.left'), await lit(), await page.getAttribute('#btnPending', 'aria-current')], [{ screen: 'pending', main: 'pending' }, 'pendTitle', false, [], 'page']);
      // les flèches dans la liste ; Entrée ouvre les dépenses
      await page.focus('#pvList [data-k][tabindex="0"]');
      await page.keyboard.press('Home');
      assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.k), 'spend');
      await page.keyboard.press('ArrowDown');
      assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.k), 'a:a1');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      await wait(() => shown('#spendView'), 'les dépenses');
      assert.deepStrictEqual([await at(), await focus(), await lit()], [{ screen: 'spend', main: 'spend' }, 'spendTitle', ['actSpend']]);
      await page.click('#btnPending');
      await page.click('#pvPile [data-pv="chat"]'); // sa conversation n'est plus gardée : la carte quand même
      await wait(() => page.evaluate(() => aiState.chatId === 'c-perdue'), 'la conversation de la carte');
      assert.strictEqual(await page.getAttribute('#actAI', 'aria-expanded'), 'true');
      await page.click('#actMails'); // zéro : le compteur s'en va, sauf sur son propre écran
      pend.total = 0;
      await page.evaluate(() => readPending());
      await wait(async () => !(await shown('#btnPending')), 'zéro : rien à l\'écran');
      pend.total = 6;

      // ---- un mail reste entier à côté de l'assistant dès 1280 px ; ailleurs il passe par-dessus ----
      const apart = () => page.evaluate(() => document.querySelector('.layout > .main').getBoundingClientRect().right <= document.querySelector('#rightPanel').getBoundingClientRect().left);
      assert.ok(await apart(), 'le mail et l\'assistant côte à côte');
      await page.click('#actHome');
      assert.ok(!(await apart()), 'l\'accueil dessous');
      // ---- par-dessus : la page ne bouge pas, Échap ferme et rend le focus ----
      await page.evaluate(() => document.querySelector('#rightPanel .ai-head [data-panel-close]').click());
      const before = await page.$eval('.layout > .main', (m) => m.getBoundingClientRect().width);
      await page.click('#actAI');
      assert.ok(await shown('#rpAI'));
      assert.strictEqual(await page.$eval('.layout > .main', (m) => m.getBoundingClientRect().width), before, 'par-dessus');
      await page.focus('#rightPanel [data-panel-close]:visible');
      await page.keyboard.press('Escape');
      assert.deepStrictEqual([await shown('#rightPanel'), await focus()], [false, 'actAI']);
      await page.setViewportSize({ width: 1920, height: 1000 });
      const wide = await page.$eval('.layout > .main', (m) => m.getBoundingClientRect().width);
      await page.click('#actAI');
      assert.ok(await page.$eval('.layout > .main', (m) => m.getBoundingClientRect().width) < wide - 400, 'ancré à 1920');
      await page.click('#actAI');
      await page.setViewportSize({ width: 1366, height: 768 });
      // Ctrl+L : les liens d'une note seulement
      await page.keyboard.press('Control+l');
      assert.strictEqual(await shown('#rightPanel'), false, 'pas de note : pas de liens');
      await page.evaluate(() => openNote('Alpha'));
      await wait(() => page.evaluate(() => state.current?.id === 'Alpha'), 'Alpha');
      await page.keyboard.press('Control+l');
      assert.ok(await shown('#rpLinks'));
      await page.keyboard.press('Control+l');

      // ---- Réglages : l'engrenage ouvre l'écran, ses rubriques changent sur place (détail : test_prefs_screen) ----
      await page.click('#actPrefs');
      await page.click('#prefsMore');
      for (const [label, win] of [['Mails et agendas', '#accShare'], ['Dossiers de notes', '#prefsTrash'], ['Ce PC', '#prefsRemote'], ['Santé de Cortex', '#healthSummary'], ['Aide et raccourcis', '.help-cols']]) {
        await page.click(`#prefsNav button:has-text("${label}")`);
        await wait(() => shown(win), label + ' montre ' + win);
      }
      assert.strictEqual(await page.getAttribute('#actPrefs', 'aria-current'), 'page');
      await page.keyboard.press('Escape');
      await wait(async () => !(await shown('#prefsView')), 'Échap referme les Réglages');
      // le point rouge : un compte à réparer
      assert.strictEqual(await page.$eval('#actPrefs', (b) => b.classList.contains('alert')), false);
      await page.evaluate(() => { accState.list = [{ id: 'z', type: 'gmail', label: 'Moi', error: 'refusé', errorCode: 'auth', lastSync: 1 }]; renderHealth(); });
      assert.match(await page.getAttribute('#actPrefs', 'aria-label') || '', /à réparer/);

      // ---- Cortex ne répond pas : jamais « introuvable », l'onglet reste ----
      await page.route('**/api/note?id=*', (r) => r.abort());
      await page.evaluate("Tabs.open(tabs, 'Beta', { pin: true }); openNote('Beta')");
      assert.doesNotMatch(await page.textContent('#toast'), /[Ii]ntrouvable/);
      assert.ok(await page.evaluate("tabs.list.some((t) => t.id === 'Beta')"), 'son onglet reste');
      await page.unroute('**/api/note?id=*');

      // ---- une fenêtre fermée rend le clavier à ce qui l'avait ----
      await page.focus('#actNotes');
      await page.evaluate(() => { document.querySelector('#fcModal').classList.remove('hidden'); document.querySelector('#fcModal [data-close], #fcModal button').focus(); });
      await page.evaluate(() => document.querySelector('#fcModal').classList.add('hidden'));
      await wait(async () => await focus() === 'actNotes', 'le focus rendu');

      // ---- ＋ : une tâche, sans quitter l'écran ; annulée ; la saisie reste à la fermeture ----
      await page.focus('#actNotes');
      await page.keyboard.press('Control+Shift+N');
      await wait(async () => await focus() === 'addInput', 'la case');
      await page.keyboard.type('à moitié');
      await page.keyboard.press('Escape');
      assert.deepStrictEqual([await shown('#addModal'), await focus()], [false, 'actNotes']);
      await page.click('#actAdd');
      assert.strictEqual(await page.inputValue('#addInput'), 'à moitié');
      await page.fill('#addInput', 'Acheter du pain ' + theme);
      const inside = await page.evaluate(() => { const out = []; const m = document.querySelector('#addModal'); for (let i = 0; i < 3; i++) out.push(m.contains(document.activeElement)); return out.every(Boolean); });
      assert.ok(inside);
      await page.keyboard.press('Enter');
      await wait(() => fs.readFileSync(path.join(root, 'Tâches.md'), 'utf8').includes('Acheter du pain ' + theme), 'la tâche écrite');
      await wait(async () => !(await shown('#addModal')), 'la fenêtre fermée');
      assert.match(await page.textContent('#toast'), /Tâche ajoutée : Acheter du pain/);
      assert.strictEqual((await at()).screen, 'notes', 'l\'écran n\'a pas changé');
      await page.click('#toast button');
      await wait(() => !fs.readFileSync(path.join(root, 'Tâches.md'), 'utf8').includes('Acheter du pain ' + theme), 'annulée');
      await page.keyboard.press('Control+n');
      assert.strictEqual(await page.$eval('#addModal .c-kinds [aria-pressed="true"]', (b) => b.dataset.k), 'note', 'Ctrl+N : sur « Note »');
      await page.keyboard.press('Escape');

      // ---- Rechercher ----
      await page.click('#btnSwitcher');
      assert.deepStrictEqual(await page.$$eval('#switcherList .sw-hint', (h) => h.map((x) => x.textContent)), ['Ouverts récemment', 'Aller à']);
      await page.keyboard.type('musée');
      await wait(() => page.evaluate(() => /Créer la note « musée »/.test(document.querySelector('#switcherList').lastElementChild?.textContent || '')), 'créer, en dernier');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+p');
      await page.keyboard.type('carte');
      await page.click('#switcherList .sw-item:has-text("Carte du cerveau")');
      await wait(() => shown('#graphView'), 'la carte');
      assert.deepStrictEqual(await lit(), ['actNotes']);
      const over = await page.evaluate(() => { const g = document.querySelector('#graphView').getBoundingClientRect(); const t = document.querySelector('#tabBar').getBoundingClientRect(); return [Math.round(g.top - t.bottom), g.bottom <= innerHeight]; });
      assert.deepStrictEqual(over, [0, true], 'la carte commence sous les onglets');

      // ---- un écran qui refuse de se fermer garde sa place ----
      assert.strictEqual(await page.evaluate(async () => {
        registerScreen('essai', { open: () => { screenState.name = 'essai'; }, close: () => false, title: () => '#spaceTitle' });
        await goScreen('essai');
        const r = await goScreen('today');
        delete screens.essai; screenState.name = 'notes';
        return r;
      }), false);
      assert.deepStrictEqual(errors, [], theme);
      await ctx.close();
    }
  } finally { await chrome.close(); await srv.close(); }
  console.log('OK cadre (barre, écrans, À valider, Réglages, ＋, assistant, recherche ; sombre et clair)');
})().catch((e) => { console.error(e); process.exit(1); });
