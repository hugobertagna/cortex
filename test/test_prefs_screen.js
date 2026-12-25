// L'écran Réglages du PC (public/app/prefs.js) dans Chromium : l'essentiel d'abord, le reste sous « Plus de réglages », dix rubriques
// dans une seule vue, chaque ancien point d'entrée ouvre la sienne, un compte en panne se voit et se répare en un clic, aucun mot de passe ne reste dans un
// champ, tout au clavier, clair et sombre, sans rien qui dépasse. CORTEX_SHOTS = dossier des captures.
/* global document, window, innerHeight, state, goScreen, screenState, getComputedStyle, openPrefs, openAccounts, openHealth, toggleHelp, openVolumes, openVaultManager, openRemote, openNote, onAccountsEvent */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('réglages : sauté, ' + why);
};
// Pronote est branché : École est avec l'essentiel ; ni Mes Dépenses ni banque : l'argent est dessous
const RUBS = ['look', 'mail', 'school', 'folders', 'ai', 'reminders', 'help', 'money', 'pc', 'health'];
const NAMES = ['Apparence', 'Mails et agendas', 'École', 'Dossiers de notes', 'Assistant', 'Rappels', 'Aide et raccourcis', 'Mes Dépenses, Tricount', 'Ce PC', 'Santé de Cortex'];

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const root = fs.mkdtempSync(path.join(scratch, 'reglages-'));
  fs.writeFileSync(path.join(root, 'Alpha.md'), '# Alpha\n\nUn texte.\n');
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir: root, port: 0, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  const wait = async (fn, what, ms = 6000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error('attendu : ' + what); };
  const H = 3600e3;
  const sane = [
    { id: 'g1', type: 'gmail', typeLabel: 'Gmail', label: 'camille@exemple.fr', user: 'camille@exemple.fr', clientKind: 'desktop', count: 8900, mails: 8900, lastSync: Date.now() - 6 * 60e3 },
    { id: 'g2', type: 'gcal', typeLabel: 'Google Agenda', label: 'Agenda', user: 'camille@exemple.fr', clientKind: 'desktop', events: 214, lastSync: Date.now() - 6 * 60e3 },
    { id: 'p1', type: 'ics', typeLabel: 'Agenda', label: 'Pronote', timetable: true, events: 120, renewable: 'url', lastSync: Date.now() - 6 * 60e3 },
    { id: 'z1', type: 'ics', typeLabel: 'Agenda', label: 'Vacances, zone A', zone: 'A', events: 12, lastSync: Date.now() - 6 * 60e3 },
  ];
  const ill = { id: 'o1', type: 'outlook', typeLabel: 'Outlook', label: 'Outlook école', user: 'camille@lycee.fr', mails: 640, events: 30, lastSync: Date.now() - 40 * H, error: 'Microsoft a mis fin à l\'accès de Cortex.', errorCode: 'relogin', relogin: true };
  let accounts = [...sane, ill];
  try {
    for (const theme of ['dark', 'light']) {
      const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
      const page = await ctx.newPage();
      page.setDefaultTimeout(6000);
      const errors = [];
      const posts = [];
      page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
      page.on('dialog', (d) => d.dismiss());
      page.on('request', (q) => {
        if (!q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url());
        if (q.method() === 'POST') posts.push({ path: new URL(q.url()).pathname, body: q.postDataJSON() });
      });
      const json = (r, body) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      let remote = false;
      let signedIn = false;
      await page.route(/\/api\/accounts$/, (r) => json(r, accounts));
      await page.route('**/api/accounts/settings', (r) => json(r, { msClientId: 'app-id' }));
      await page.route('**/api/accounts/sync', (r) => json(r, { ok: true }));
      await page.route(/\/api\/accounts\/microsoft(\?.*)?$/, (r) => json(r, r.request().method() === 'POST' ? { flowId: 'f1', userCode: 'ABCD-EFGH', url: 'https://microsoft.com/link' } : signedIn ? { status: 'done', user: 'camille@lycee.fr' } : { status: 'waiting' }));
      await ctx.route(/^https:/, (r) => r.abort()); // la page de Microsoft s'ouvre à part : jamais la vraie
      await page.route(/\/api\/remote$/, (r) => json(r, { remote, enabled: true, active: true, hasPassword: true, sessions: 1 }));
      await page.route(/\/api\/places(\?.*)?$/, (r) => json(r, [{ kind: 'onedrive', path: 'D:\\OneDrive', label: 'OneDrive' }, { kind: 'away', status: 'proposed', name: '@Cours', label: 'Cours', detail: 'D:\\Cours' }]));
      await ctx.addInitScript(() => { window.open = () => null; });
      const open = async (hash = '') => {
        await page.goto(srv.url + '/' + hash, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof goScreen === 'function' && state.notes.length >= 1);
        await page.waitForFunction(() => document.querySelector('#layout').dataset.screen);
      };
      const shown = (sel) => page.evaluate((s) => Boolean(document.querySelector(s)?.getClientRects().length), sel);
      const rub = () => page.$$eval('#prefsView .prefs-page', (ps) => ps.filter((p) => p.getClientRects().length).map((p) => p.dataset.rub));
      const at = async (r) => { await wait(async () => (await rub()).join() === r, 'la rubrique ' + r); assert.strictEqual(await page.getAttribute('#prefsNav [aria-current="page"]', 'data-rub'), r); };

      // ---- l'engrenage ouvre l'écran, sans menu ; un compte est en panne : sa rubrique d'abord ----
      await open();
      await wait(() => page.$eval('#actPrefs', (b) => b.classList.contains('alert')), 'le point rouge de l\'engrenage');
      await page.click('#actPrefs');
      await at('mail');
      assert.strictEqual(await page.$eval('#frameMenu', (m) => m.matches(':popover-open')), false, 'plus de menu');
      assert.strictEqual(await page.getAttribute('#actPrefs', 'aria-current'), 'page');
      await wait(async () => (await page.$$('#prefsNav [data-rub]')).length === 7, 'l\'essentiel seulement');
      await page.click('#prefsMore');
      assert.deepStrictEqual(await page.$$eval('#prefsNav [data-rub]', (b) => b.map((x) => x.querySelector('span').textContent)), NAMES);
      assert.deepStrictEqual(await page.$$eval('#prefsNav [data-rub]', (b) => b.map((x) => x.dataset.rub)), RUBS);

      // ---- le compte en panne : en premier, dit depuis quand, réparé en un clic ----
      await page.waitForSelector('#accList .acc-item');
      const first = await page.$eval('#accList .acc-item', (e) => e.textContent);
      assert.match(first, /Outlook école/); assert.match(first, /Arrêté depuis/); assert.match(first, /Microsoft a mis fin/);
      assert.strictEqual(await page.$$eval('#accList .c-b.main', (b) => b.map((x) => x.textContent.trim()).join()), 'Reconnecter', 'un seul bouton plein, celui qui répare');
      assert.ok(await page.$('#prefsNav [data-rub="mail"] .prefs-dot'), 'la pastille de la rubrique');
      if (shots) await page.screenshot({ path: path.join(shots, `mail-panne-${theme}.png`) });
      posts.length = 0;
      await page.click('#accList [data-aact="reconnect"]');
      await page.waitForSelector('.ms-code .code');
      assert.deepStrictEqual(posts.filter((p) => p.path === '/api/accounts/microsoft').map((p) => p.body.clientId), ['app-id'], 'un clic suffit');
      assert.ok(await page.$eval('.ms-code .code', (e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), 'le code se voit sans défiler');
      assert.strictEqual(await page.textContent('#accAddTitle'), 'Reconnecter « camille@lycee.fr »');
      if (shots) await page.screenshot({ path: path.join(shots, `mail-repare-${theme}.png`) });
      await page.click('#msCancel');
      assert.strictEqual(await shown('#accAdd'), false, 'annulé : le panneau se referme');
      // reconnecté pour de bon : dit, puis le panneau se referme seul
      await page.click('#accList .c-b.main');
      await page.waitForSelector('.ms-code .code');
      signedIn = true;
      await page.waitForFunction(() => /Connecté/.test(document.querySelector('.ms-code')?.textContent || ''));
      await wait(async () => !(await shown('#accAdd')), 'le panneau refermé après la connexion');
      signedIn = false;

      // ---- réparé : plus de rouge, « Synchroniser » est dans ⋯ ou « Tout relire » ----
      accounts = sane;
      await page.evaluate((l) => onAccountsEvent(l), sane);
      assert.strictEqual(await page.$('#prefsNav [data-rub="mail"] .prefs-dot'), null);
      assert.strictEqual(await page.$$eval('#accList .c-b.main', (b) => b.length), 0);
      posts.length = 0;
      await page.click('#accAll');
      await wait(() => posts.filter((p) => p.path === '/api/accounts/sync').length === 2, 'les deux comptes de cette rubrique relus');

      // ---- l'école : ses agendas et ses jours fériés, pas dans Mails et agendas ----
      assert.doesNotMatch(await page.textContent('#accList'), /Pronote|Vacances/);
      await page.click('#prefsNav [data-rub="school"]');
      await at('school');
      assert.match(await page.textContent('#schoolList'), /Pronote[\s\S]*Vacances/);
      assert.ok(await shown('#accHolidays'));
      await page.click('[data-acc-open="pronote"]');
      assert.ok(await shown('#accForm [name="url"]'), 'le lien de Pronote se colle ici');
      await page.click('[data-acc-open="school"]');
      assert.ok(await page.$eval('#accForm [name="zone"] option[value="A"]', (o) => o.disabled), 'une zone déjà là n\'est plus proposée');

      // ---- chaque rubrique : une seule à l'écran, un titre, quelque chose dedans, rien ne dépasse ----
      for (const [w, h] of [[1366, 768], [1093, 614], [760, 700]]) {
        await page.setViewportSize({ width: w, height: h });
        for (const r of RUBS) {
          await page.click(`#prefsNav [data-rub="${r}"]`);
          await at(r);
          await wait(async () => (await page.innerText(`#prefsView .prefs-page[data-rub="${r}"]`)).trim().length > 40, r + ' : vide');
          const p = `#prefsView .prefs-page[data-rub="${r}"]`;
          assert.ok((await page.textContent(p + ' h1')).trim());
          const wide = await page.$eval('#prefsBody', (b) => b.scrollWidth - b.clientWidth);
          assert.ok(wide <= 0, `${r} à ${w} px : dépasse de ${wide}`);
          if (shots) await page.screenshot({ path: path.join(shots, `${r}-${w}-${theme}.png`) });
        }
      }
      await page.setViewportSize({ width: 1366, height: 768 });

      // ---- les textes se lisent, les commandes se touchent ----
      for (const r of RUBS) {
        await page.click(`#prefsNav [data-rub="${r}"]`);
        await page.waitForTimeout(40);
        const faults = await page.evaluate(() => {
          const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
          const lum = (c) => { const [r1, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r1 + 0.7152 * g + 0.0722 * b; };
          const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
          const out = [];
          for (const e of document.querySelectorAll('#prefsView *')) {
            if (!e.getClientRects().length || e.disabled || e.closest('.c-sr, option')) continue;
            const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
            const s = getComputedStyle(e);
            if (own) {
              const a = lum(rgb(s.color)); const b = lum(bg(e));
              const k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
              if (k < 4.5) out.push(`${e.className || e.tagName} « ${e.textContent.trim().slice(0, 30)} » ${k.toFixed(2)}`);
              if (parseFloat(s.fontSize) < 12) out.push(`${e.className || e.tagName} « ${e.textContent.trim().slice(0, 30)} » ${s.fontSize}`);
            }
            if (e.matches('button') && e.getBoundingClientRect().height < 28) out.push(`bouton « ${e.textContent.trim() || e.title} » trop bas`);
            if (e.matches('button') && !(e.textContent.trim() || e.getAttribute('aria-label'))) out.push('bouton sans nom ' + e.outerHTML.slice(0, 80));
          }
          return [...new Set(out)];
        });
        assert.deepStrictEqual(faults, [], `${theme}, ${r}`);
      }

      // ---- les anciens points d'entrée ----
      for (const [name, call, want] of [
        ['openAccounts', () => openAccounts(), 'mail'], ['openHealth', () => openHealth(), 'health'], ['toggleHelp', () => toggleHelp(true), 'help'],
        ['openVolumes', () => openVolumes(), 'folders'], ['openPrefs(look)', () => openPrefs('look'), 'look'], ['openVaultManager', () => openVaultManager(), 'folders'], ['openRemote', () => openRemote(), 'pc'],
      ]) {
        await page.evaluate(() => goScreen('today'));
        await page.evaluate(call);
        await at(want).catch((e) => { throw new Error(name + ' : ' + e.message); });
      }
      assert.ok(await page.$eval('#remoteOn', (e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), 'Accès à distance : amené à l\'écran');
      await page.evaluate(() => goScreen('today'));
      await page.keyboard.press('Control+Shift+M'); await at('folders');
      await page.keyboard.press('Control+,'); assert.strictEqual((await rub()).length, 1);
      await page.keyboard.press('F1'); await at('help');
      await page.keyboard.press('F1'); await wait(async () => !(await shown('#prefsView')), 'F1 referme l\'aide');

      // ---- les dossiers : un dossier proposé attend un oui, la corbeille est là ----
      await page.evaluate(() => openVaultManager());
      await page.waitForSelector('#volList [data-vprop="@Cours"]');
      await page.click('#prefsTrash');
      await wait(() => shown('#trashModal'), 'la corbeille');
      await page.keyboard.press('Escape');
      assert.deepStrictEqual([await shown('#trashModal'), await shown('#prefsView')], [false, true], 'Échap ne ferme que la corbeille');

      // ---- au clavier : ↑ ↓ dans les rubriques, le focus à l'ouverture, Échap revient d'où l'on vient ----
      await page.focus('#prefsNav [data-rub="folders"]');
      await page.keyboard.press('ArrowDown'); await at('ai');
      assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.rub), 'ai');
      await page.keyboard.press('End'); await at('health');
      await page.keyboard.press('Home'); await at('look');
      await page.evaluate(() => openNote('Alpha'));
      await wait(() => page.evaluate(() => state.current?.id === 'Alpha'), 'Alpha');
      await page.evaluate(() => openPrefs('look'));
      await at('look');
      assert.strictEqual(await page.evaluate(() => document.activeElement.closest('.prefs-page')?.dataset.rub), 'look', 'le focus sur le titre');
      await page.keyboard.press('Escape');
      await wait(() => page.evaluate(() => state.current?.id === 'Alpha' && screenState.name === 'notes'), 'la note revient');

      // ---- un mot de passe tapé n'est jamais là au retour ----
      await page.evaluate(() => openRemote());
      await page.fill('#remotePw', 'un mot de passe secret');
      await page.click('#prefsNav [data-rub="mail"]');
      await page.click('#accAddOpen');
      await page.click('#accTypes [data-acc="gmail"]');
      await page.fill('#accForm [name="password"]', 'abcd efgh ijkl mnop');
      await page.click('#prefsNav [data-rub="money"]');
      await page.waitForSelector('#accSpend [name="key"]', { state: 'attached' });
      for (const r of RUBS) {
        await page.click(`#prefsNav [data-rub="${r}"]`);
        assert.deepStrictEqual(await page.$$eval('#prefsView input[type="password"]', (i) => i.map((x) => x.value).filter(Boolean)), [], r);
      }

      // ---- la santé : « Reconnecter » mène au compte, dans la même vue ----
      accounts = [...sane, ill];
      // la réponse est celle de l'essai : la vraie dépend de la machine (sans Claude Code, aucune ligne)
      let items = [];
      await page.route(/\/api\/health$/, (r) => json(r, { owner: false, items, needs: [] }));
      await page.evaluate(() => openHealth());
      assert.match(await page.innerText('#healthList'), /Rien à surveiller/, 'rien à montrer : dit clairement');
      items = [{ id: 'account:o1', label: 'Outlook école', level: 'bad', text: 'x', action: 'reconnect' }];
      await page.evaluate(() => openHealth());
      posts.length = 0;
      await page.click('#healthList [data-health-act="reconnect"]');
      await at('mail');
      await page.waitForSelector('.ms-code .code');
      assert.strictEqual(posts.filter((p) => p.path === '/api/accounts/microsoft').length, 1);

      // ---- rien de branché : par où commencer ----
      accounts = [];
      await page.evaluate(() => { onAccountsEvent([]); return openAccounts(); });
      await page.waitForSelector('#accList .c-void');
      if (shots) await page.screenshot({ path: path.join(shots, `mail-vide-${theme}.png`) });
      await page.click('#accList [data-acc-open="gall"]');
      assert.ok(await shown('#accForm [name="part"]'));

      // ---- depuis un autre appareil : ce qui touche au PC le dit et ne se règle pas ----
      remote = true;
      await open('#comptes');
      await at('mail'); // le téléphone renvoie ici
      await page.click('#prefsNav [data-rub="folders"]');
      await wait(async () => /sur le PC où Cortex tourne/.test(await page.innerText('.prefs-page[data-rub="folders"]')), 'la phrase');
      assert.deepStrictEqual([await shown('#volList'), await shown('#vmAdd'), await shown('#vmOpen')], [false, false, false]);
      if (!(await shown('#prefsNav [data-rub="pc"]'))) await page.click('#prefsMore');
      await page.click('#prefsNav [data-rub="pc"]');
      await wait(() => page.$eval('#remoteOn', (e) => e.disabled), 'l\'accès à distance ne se change pas d\'ici');
      remote = false; accounts = [...sane, ill];

      // ---- connexion lente : ouvert avant que Cortex ait dit ce qu'il est, l'écran se remplit quand il répond ----
      for (const [id, there] of [['folders', () => page.textContent('#vmName')], ['pc', async () => (await shown('#prefsPcs h4')) && (await shown('#prefsSelfRow'))]]) {
        let free;
        const held = new Promise((r) => { free = r; });
        await page.route('**/api/info', async (r) => { await held; await json(r, { ...(await (await r.fetch()).json()), relay: true, selfUpdate: true }); });
        await page.route('**/api/relay/pcs', (r) => json(r, { pcs: [], unsent: [] }));
        await page.goto('about:blank');
        await page.goto(srv.url + '/', { waitUntil: 'load' });
        await page.click('#actPrefs');
        if (id === 'pc') await page.click('#prefsMore');
        await page.click(`#prefsNav [data-rub="${id}"]`);
        await at(id);
        assert.ok(!(await there()), id + ' : pas encore su');
        free();
        await wait(there, id + ' : rempli une fois la réponse là');
        await page.unroute('**/api/info');
      }
      assert.deepStrictEqual(errors, [], theme);
      await ctx.close();
    }
    console.log('réglages : OK');
  } finally { await chrome.close(); await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
