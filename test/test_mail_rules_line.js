// « GitHub t'a écrit 134 fois ce mois-ci. Les ranger à part ? », en haut de la boîte de réception (line de
// public/mail-rules-view.js), PC et iPhone, dans Chromium avec une fausse boîte Gmail : posée avec la liste, jamais sous
// le doigt ; la même carte derrière « Voir » ; partie dès la réponse, d'ici ou d'ailleurs. Expéditeurs inventés.
// CORTEX_SHOTS : dossier des captures.
/* global document, window, goScreen, state -- dans page.evaluate */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-rules-line-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const { mail, git, LIST, fakeGmail, account } = require('./fakes/mail-box');
const until = async (fn, what) => { for (const t = Date.now() + 12000; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 30)); } throw new Error('attendu : ' + what); };
const times = (k, fn) => Array.from({ length: k }, (_, i) => fn(i));
const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('ligne de rangement : sauté, ' + why);
};

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const box = await fakeGmail([
    ...times(24, (i) => git(i)),
    ...times(3, (i) => mail({ from: 'TCL <info@tcl.exemple>', subject: `Info trafic ${i + 1}`, at: 2 + i, labels: ['TCL'], text: 'Ligne B.' })),
    ...times(16, (i) => mail({ from: 'Boutique du Parc <lettre@boutique.exemple>', subject: `Nouveautés de la semaine ${i + 1}`, at: 0.5 + i, more: LIST })),
    mail({ from: 'Club <chef@club.exemple>', subject: 'Match de samedi', at: 0.1, text: 'On joue à 14 h.' }),
  ], { TCL: [0, 3] });
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir);
  fs.writeFileSync(path.join(vaultDir, 'Alpha.md'), '# Alpha\n');
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([account(box.port)]));
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const errors = [];
  const store = path.join(dir, 'mail', 'g1.rules.json');
  const calm = () => until(() => !srv.accounts.running.size, 'la boîte libre');
  const again = async () => { await calm(); if (fs.existsSync(store)) fs.writeFileSync(store, JSON.stringify({ ...JSON.parse(fs.readFileSync(store, 'utf8')), askedAt: 0, no: {} })); }; // rien n'a été répondu
  const isCard = (r) => new URL(r.url()).pathname === '/api/mail/rules' && r.request().method() === 'GET';

  try {
    await srv.accounts.sync('g1');
    assert.strictEqual(srv.accounts.list()[0].error, null);
    const start = box.inbox();
    for (const phone of [true, false]) {
      const name = phone ? 'iphone' : 'pc';
      const LINE = phone ? '#mRuleLine' : '#mlRule';
      const LISTE = phone ? '#mlist' : '#mlList';
      const SCROLL = phone ? '#mails' : '#mlList';
      const CARD = phone ? '#ruleIn' : '#mailRuleBody';
      const CLOSE = phone ? '#ruleBack' : '#mailRuleModal [data-close]';
      const open = async (scheme, before = async () => {}) => {
        const ctx = await chrome.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 768 } }), colorScheme: scheme, reducedMotion: 'reduce' });
        await env.browserTrust(ctx, srv);
        await ctx.addInitScript((s) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', s); } catch { /* */ } }, scheme);
        const page = await ctx.newPage();
        page.setDefaultTimeout(8000);
        page.on('pageerror', (e) => errors.push('page : ' + e.message));
        await before(page);
        await page.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
        await page.waitForFunction((m) => typeof goScreen === 'function' && (m || state.notes.length), phone);
        return page;
      };
      // Cortex ouvert, la carte lue ; puis l'écran Mails
      const mails = async (scheme = 'light') => { let read; const page = await open(scheme, async (p) => { read = p.waitForResponse(isCard); }); await (await read).finished(); await page.evaluate(() => goScreen('mails')); await page.waitForSelector(`${LISTE} .ml`); return page; };
      const snap = async (page, what) => { if (shots) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `${what}-${name}.png`) }); } };
      const lines = (page) => page.locator(`${LINE} button`).count();
      const onRow = (page) => page.waitForFunction((l) => document.activeElement?.matches(l + ' .ml'), LISTE);
      const ready = (page) => page.waitForFunction((c) => document.querySelector(c + ' [data-pv-kind="rule"]') && !document.querySelector('.c-new'), CARD);
      const first = (page, known = null) => page.evaluate(([l, s, k]) => { const top = document.querySelector(s).getBoundingClientRect().top; const r = [...document.querySelectorAll(l + ' .ml')].map((x) => [x.textContent, x.getBoundingClientRect()]).find(([t, b]) => (k ? t === k : b.bottom > top + 80)); return [r[0], Math.round(r[1].top)]; }, [LISTE, SCROLL, known]);

      // ---------- la carte se fait attendre : la liste s'affiche sans elle, et ne bouge pas quand elle arrive ----------
      await again();
      let free; const gate = new Promise((r) => { free = r; });
      const slow = await open('light', (p) => p.route((u) => u.pathname === '/api/mail/rules', async (r) => { await gate; await r.continue(); }));
      await slow.evaluate(() => goScreen('mails'));
      await slow.waitForSelector(`${LISTE} .ml`);
      const at = await first(slow);
      const came = slow.waitForResponse(isCard);
      free();
      await (await came).finished();
      await slow.evaluate(() => fetch('/api/info').then((r) => r.text())); // la page a eu le temps de la lire
      assert.strictEqual(await lines(slow), 0, name + ' : rien ne pousse la liste affichée');
      assert.deepStrictEqual(await first(slow), at);
      await slow.evaluate((d) => goScreen(d), phone ? 'day' : 'today');
      await slow.evaluate(() => goScreen('mails'));
      await slow.waitForSelector(LINE + ' button');
      await slow.context().close();

      // ---------- à sa place : une seule ligne, dans la boîte de réception ----------
      const page = await mails();
      assert.strictEqual(await lines(page), 1, name);
      assert.match(await page.innerText(LINE), /^GitHub t'a écrit 24 fois ce mois-ci\. Les ranger à part \?\s+Voir$/);
      await page.getByRole('button', { name: 'Voir : ranger à part les mails de GitHub' }).waitFor(); // au lecteur d'écran, « Voir » seul ne dit rien
      const count = await page.evaluate(() => fetch('/api/pending').then((r) => r.json()));
      assert.deepStrictEqual([count.mail, count.total], [1, 1], 'comptée une fois');
      if (!phone) await page.waitForFunction(() => document.querySelector('#btnPending').getAttribute('aria-label') === 'À valider : 1');
      await snap(page, 'ligne-clair');
      const dark = await mails('dark');
      assert.strictEqual(await lines(dark), 1);
      await snap(dark, 'ligne-sombre');
      await dark.context().close();
      for (const width of phone ? [320, 260] : [800, 700]) {
        const was = page.viewportSize();
        await page.setViewportSize({ width, height: 640 });
        const over = await page.evaluate(([l, s]) => { const b = document.querySelector(l + ' button').getBoundingClientRect(); const e = document.querySelector(l); const box = document.querySelector(s); return { side: Math.max(e.scrollWidth - e.clientWidth, box.scrollWidth - box.clientWidth), right: b.right <= window.innerWidth, high: b.height, text: Math.round(document.querySelector(l + ' p').getBoundingClientRect().width) }; }, [LINE, SCROLL]);
        assert.ok(over.side <= 0 && over.right && over.text >= 120, `rien ne déborde à ${width} : ${JSON.stringify(over)}`);
        if (phone) assert.ok(over.high >= 44, 'assez grand pour un doigt');
        if (width === 260) await snap(page, 'ligne-zoom');
        await page.setViewportSize(was);
      }

      // dans un dossier, non ; de retour, oui
      const place = async (label) => { await page.click(phone ? '#boxes' : '#mlBox'); await page.locator(`${phone ? '#boxList' : '#frameMenu'} button`, { hasText: label }).click(); };
      await place('TCL');
      await page.waitForFunction((l) => /Info trafic 1/.test(document.querySelector(l).textContent), LISTE);
      assert.strictEqual(await lines(page), 0, 'pas dans un dossier');
      await place('Boîte de réception');
      await page.waitForFunction((l) => /Match de samedi/.test(document.querySelector(l).textContent), LISTE);
      assert.strictEqual(await lines(page), 1, 'de retour');

      // ---------- « Voir » : la carte de « À valider » ; refermée sans réponse, rien ne change ----------
      await page.click(LINE + ' button');
      await ready(page);
      for (const re of [/GitHub t'a écrit 24 fois ce mois-ci\. Les ranger à part \?/, /Ranger, et les prochains aussi/, /Ignorer/]) assert.match(await page.innerText(CARD), re);
      await snap(page, 'carte-ouverte');
      await page.click(CLOSE);
      await page.waitForFunction((l) => document.activeElement?.closest(l), LINE);
      assert.strictEqual(await lines(page), 1);

      // ---------- répondu sur un autre appareil : partie, sans que la lecture bouge ; la carte ouverte le dit ----------
      await page.evaluate((s) => { document.querySelector(s).scrollTop = 700; }, SCROLL);
      const reading = await first(page);
      srv.mailRules.ignore({ box: 'g1', domains: ['github.com'] });
      await page.waitForSelector(LINE + ' button', { state: 'detached' });
      const now = await first(page, reading[0]);
      assert.ok(Math.abs(now[1] - reading[1]) <= 1, `ce qui est lu reste à sa place : ${reading} → ${now}`);
      await page.context().close();
      await again();
      const other = await mails();
      await other.click(LINE + ' button');
      await ready(other);
      srv.mailRules.ignore({ box: 'g1', domains: ['github.com'] });
      await other.waitForFunction((c) => /Déjà répondu/.test(document.querySelector(c).textContent), CARD);
      assert.ok(!/C'est demandé/.test(await other.innerText(CARD)));
      await other.locator(CARD + ' button', { hasText: 'Fermer' }).click();
      await onRow(other);
      await other.context().close();

      // ---------- « Ignorer » : la fenêtre se ferme, la ligne n'est plus là, le clavier est dans la liste ----------
      await again();
      const no = await mails();
      await no.click(LINE + ' button');
      await ready(no);
      await no.locator(CARD + ' button', { hasText: 'Ignorer' }).click();
      await onRow(no);
      assert.strictEqual(await lines(no), 0);
      assert.ok(!await no.locator(CARD).isVisible(), 'refermée');
      assert.match(await no.innerText('#toast'), /GitHub : je ne le proposerai plus/);
      assert.ok(JSON.parse(fs.readFileSync(store, 'utf8')).no['github.com']);
      await no.context().close();

      // ---------- le oui : partie tout de suite ; « Annuler » est sur la carte ; refermée, le clavier est dans la liste ----------
      await again();
      const yes = await mails();
      await yes.click(LINE + ' button');
      await ready(yes);
      await yes.locator(CARD + ' button', { hasText: 'Ranger, et les prochains aussi' }).click();
      await yes.waitForSelector(LINE + ' button', { state: 'detached' });
      await yes.waitForFunction((c) => /24 mails de GitHub rangés dans « GitHub »/.test(document.querySelector(c).textContent), CARD);
      await yes.click(CLOSE);
      await onRow(yes);
      await calm();
      srv.mailRules.change(srv.mailRules.view()[0].id, 'undo');
      await until(() => !srv.mailRules.view().length, 'tout remis');
      assert.deepStrictEqual(box.inbox(), start);
      await yes.context().close();
      await calm();
      // la boîte garde ce dossier, vide : pour l'autre appareil, une boîte où il n'a jamais existé
      const known = path.join(dir, 'mail', 'g1.folders.json'); const was = JSON.parse(fs.readFileSync(known, 'utf8'));
      fs.writeFileSync(known, JSON.stringify({ ...was, list: was.list.filter((f) => f.name === 'TCL') }));
    }
    assert.deepStrictEqual(errors, []);
    console.log('ligne de rangement : OK');
  } finally { await chrome.close(); await srv.close(); await box.close(); }
})().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e); process.exit(1); });
