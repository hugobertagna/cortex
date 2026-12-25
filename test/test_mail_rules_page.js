// « Ranger à part » à l'écran (public/pending-view.js, public/mail-rules-view.js, écran Mails, Réglages), PC et iPhone,
// clair et sombre, dans Chromium avec une fausse boîte Gmail : la carte et son « Annuler », « Ignorer », un mail ouvert, les
// dossiers choisis comme une boîte, la liste des règles. Expéditeurs inventés. CORTEX_SHOTS : dossier des captures.
/* global document, window, innerWidth, state, goScreen, openNote, openPrefs, moreOpen, pend, pendLoad -- dans page.evaluate */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-rules-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const { mail, git, LIST, fakeGmail, account, hold } = require('./fakes/mail-box');
const Pending = require(repo + '/public/pending-view');
const Rules = require(repo + '/public/mail-rules-view');
const until = async (fn, what) => { for (const t = Date.now() + 12000; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 30)); } throw new Error('attendu : ' + what); };
const times = (k, fn) => Array.from({ length: k }, (_, i) => fn(i));
const MAIN = 'Ranger, et les prochains aussi';

// ce qui est écrit : échappé, et juste
{
  const X = '<img src=x onerror=1>"';
  const offer = { box: X, boxLabel: X, who: X, domains: [X, 'b.fr'], folder: X, exists: true, count: 132, here: 12, inbox: 12, examples: [X] };
  for (const asked of [true, false]) assert.ok(!/<img/.test(Pending.cardHtml(Pending.items({ rule: { ...offer, asked } })[0])));
  const rule = { id: X, box: 'g1', boxLabel: X, folder: X, domains: [X], state: 'on', moved: 3, left: { code: 1, reply: 2, auth: 0, known: 0, wait: 0 }, busy: false, done: true, error: X, stuck: true };
  assert.ok(!/<img/.test(Rules.listHtml([rule])));
  assert.match(Rules.stateText(rule), /3 mails rangés\. Restés dans la boîte de réception : 1 code ou alerte de sécurité, 2 réponses à tes mails\./);
  assert.match(Rules.stateText({ ...rule, state: 'off', moved: 0, left: {} }), /^Arrêtée/);
}
const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('rangement à l\'écran : sauté, ' + why);
};

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const box = await fakeGmail([
    ...times(24, (i) => git(i, i > 2 ? {} : { seen: false })),
    mail({ from: 'GitHub <noreply@github.com>', subject: '[GitHub] Please verify your device', text: 'Verification code: 482913', at: 0.3 }),
    ...times(5, (i) => mail({ from: 'SNCF <info@connect.sncf>', subject: `Ton billet pour Lyon ${i + 1}`, at: 1 + i, labels: ['SNCF'], seen: i > 1, text: 'Voiture 12, place 48.' })),
    ...times(3, (i) => mail({ from: 'TCL <info@tcl.exemple>', subject: `Info trafic ${i + 1}`, at: 2 + i, labels: ['TCL'], text: 'Ligne B.' })),
    ...times(22, (i) => mail({ from: 'Boutique du Parc <lettre@boutique.exemple>', subject: `Nouveautés de la semaine ${i + 1}`, at: 0.5 + i, more: LIST })),
    mail({ from: 'Club <chef@club.exemple>', subject: 'Match de samedi', at: 0.4, text: 'On joue à 14 h.' }),
  ], { SNCF: [2, 3], TCL: [0, 3] });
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
  const fresh = async (day) => { // la carte du jour : ce qui a été répondu avant est oublié
    await until(() => !srv.accounts.running.size, 'la boîte libre');
    if (day) { const s = JSON.parse(fs.readFileSync(store, 'utf8')); fs.writeFileSync(store, JSON.stringify({ ...s, askedAt: 0, ...day })); }
  };
  const calm = () => until(() => !srv.accounts.running.size, 'la boîte libre');
  const open = async (phone, scheme) => {
    const ctx = await chrome.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 768 } }), colorScheme: scheme, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript((s) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', s); } catch { /* */ } }, scheme);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push('page : ' + e.message));
    page.on('request', (q) => { if (!q.url().startsWith(`http://localhost:${srv.port}`) && !q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url()); });
    await page.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
    await page.waitForFunction((m) => typeof goScreen === 'function' && (m || state.notes.length), phone);
    return page;
  };
  const snap = async (page, name) => { if (shots) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
  const fits = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `rien ne déborde : ${where}`);
  const still = (page) => page.waitForFunction(() => !document.querySelector('.c-new')); // la carte prend les gestes
  const card = async (page, pile, re) => { await page.waitForFunction(([p, r]) => new RegExp(r).test(document.querySelector(p + ' [data-pv-kind="rule"]')?.textContent || ''), [pile, re.source]).catch(async (e) => { await snap(page, 'echec'); throw new Error(`carte « ${re.source} » attendue : ${(await page.innerText('body')).slice(0, 600)}`, { cause: e }); }); await still(page); };
  const press = (page, pile, text) => page.locator(`${pile} button`, { hasText: text }).first().click();
  const inside = () => box.inbox().filter((s) => /GitHub #/.test(s)).length;

  try {
    await srv.accounts.sync('g1');
    assert.strictEqual(srv.accounts.list()[0].error, null);
    const start = box.inbox();
    for (const phone of [true, false]) {
      const name = phone ? 'iphone' : 'pc';
      const PILE = '#pvPile';
      const toCard = (p) => p.evaluate((m) => (m ? window.openPending() : goScreen('pending')), phone);
      const light = await open(phone, 'light');

      // ---------- la carte ----------
      await toCard(light);
      await card(light, PILE, /GitHub t'a écrit \d+ fois ce mois-ci\. Les ranger à part \?/);
      const text = await light.innerText(PILE);
      for (const re of [/2\d mails déjà là, par exemple/, /Restent dans ta boîte de réception : les codes de connexion/, /Ignorer/]) assert.match(text, re);
      // une lecture dépassée sans qu'une autre la suive : finie, jamais en attente d'elle-même
      if (phone) await light.evaluate(async () => { const late = pendLoad(); pend.seq++; await late; await pendLoad(); });
      const examples = await light.locator(`${PILE} [data-pv-kind="rule"] .pv-ex li`).allInnerTexts();
      assert.ok(examples.length === 3 && examples.every((x) => /Corrige la page/.test(x)), `trois mails qui partent vraiment : ${examples}`);
      assert.strictEqual(await light.locator('[data-pv-kind="rule"]').count(), 1, 'une à la fois');
      await fits(light, name + ', carte');
      await snap(light, `carte-${name}-clair`);
      const dark = await open(phone, 'dark');
      await toCard(dark);
      await card(dark, PILE, /GitHub/);
      await snap(dark, `carte-${name}-sombre`);

      // un nom refusé : la raison, et rien n'est rangé
      await light.fill(`${PILE} [name="folder"]`, 'Corbeille');
      await press(light, PILE, MAIN);
      await light.waitForFunction((p) => /dossier de la boîte elle-même/.test(document.querySelector(p).textContent), PILE);
      assert.strictEqual(inside(), 24);

      // le oui, sous un nom à lui, puis « Annuler »
      await light.fill(`${PILE} [name="folder"]`, 'Mes projets');
      await press(light, PILE, MAIN);
      await until(() => inside() === 0, 'les mails rangés');
      assert.ok(box.inbox().includes('[GitHub] Please verify your device'), 'le code reste');
      assert.ok(box.labels('[equipe/projet] Corrige la page 1 (GitHub #1)').includes('Mes projets'));
      await light.locator(`${PILE} button`, { hasText: 'Annuler' }).first().waitFor();
      assert.match(await light.innerText(PILE), /24 mails de GitHub rangés dans « Mes projets »/, 'le nombre vrai, sans le code resté là');
      if (!phone) await light.waitForFunction(() => !/GitHub/.test(document.querySelector('#pvList').textContent) && document.querySelector('#btnPending').getAttribute('aria-label') === 'À valider : 0'); // plus rien n'attend
      await snap(light, `oui-${name}-clair`);
      await calm();
      await press(light, PILE, 'Annuler');
      await until(() => JSON.stringify(box.inbox()) === JSON.stringify(start), 'tout remis');
      await dark.context().close();

      // « Annuler » pendant que la boîte range encore : tout revient, rien ne reste dans le dossier
      const whole = async (why) => {
        await until(async () => !srv.mailRules.view().length, 'plus de règle : ' + why);
        assert.deepStrictEqual(box.inbox(), start, why);
        assert.ok(times(24, (i) => box.labels(`[equipe/projet] Corrige la page ${i} (GitHub #${i})`)).every((l) => l.join() === '\\Inbox'), 'aucune étiquette de Cortex : ' + why);
      };
      await whole('après le rangement');
      await fresh({ no: {} });
      await light.reload();
      await light.waitForFunction(() => typeof goScreen === 'function');
      await light.evaluate(() => { window.CortexPending.LIMITS.rule = 100; });
      await toCard(light);
      await card(light, PILE, /GitHub/);
      let held = hold('messageFlagsRemove');
      await press(light, PILE, MAIN);
      await held.reached;
      await light.waitForFunction((p) => /Rangement en cours : les mails de GitHub/.test(document.querySelector(p).textContent), PILE);
      await press(light, PILE, 'Annuler');
      await until(() => srv.mailRules.view()[0]?.state === 'undo', 'annulée');
      held.go();
      await whole('carte annulée pendant le rangement');

      // « Ignorer » : plus jamais pour cet expéditeur ; le lendemain, un autre
      await fresh({ no: {} });
      await light.reload();
      await light.waitForFunction(() => typeof goScreen === 'function');
      await toCard(light);
      await card(light, PILE, /GitHub/);
      await press(light, PILE, 'Ignorer');
      await light.waitForFunction((p) => !document.querySelector(p + ' [data-pv-kind="rule"]'), PILE);
      await fresh({});
      await light.reload();
      await light.waitForFunction(() => typeof goScreen === 'function');
      await toCard(light);
      await card(light, PILE, /Boutique t'a écrit/);

      // ---------- depuis un mail ouvert, même après « Ignorer » ----------
      const id = [...srv.vault.items.values()].find((x) => x.mail?.subject.includes('GitHub #3)')).id;
      const ASK = phone ? '#ruleIn' : '#mailRuleBody';
      if (phone) {
        await light.click('#pendBack');
        await light.click('#mailsTab');
        await light.click(`#mlist [data-mid="${id}"]`);
        await light.waitForSelector('#mailIn .mv-body');
        await light.click('#mMore');
        await light.click('#mRule');
      } else {
        await light.evaluate((i) => openNote(i), id);
        await light.waitForSelector('#docBody .mv');
        await light.click('#mailActs [data-ma="more"]');
        await light.getByText('Ranger les mails de cet expéditeur').click();
      }
      await card(light, ASK, /Ranger à part les mails de GitHub \?/);
      await fits(light, name + ', mail ouvert');
      await snap(light, `mail-ouvert-${name}-clair`);
      await press(light, ASK, MAIN);
      await until(() => inside() === 0, 'rangés depuis le mail');
      await light.waitForFunction((p) => /C'est demandé à ta boîte|Annuler/.test(document.querySelector(p).textContent), ASK);
      await calm();
      await light.click(phone ? '#ruleBack' : '#mailRuleModal [data-close]');

      // ---------- Mails : les dossiers, comme une boîte ----------
      await light.evaluate(() => goScreen('mails'));
      const OPEN = phone ? '#boxes' : '#mlBox';
      const list = phone ? '#mlist' : '#mlList';
      await light.click(OPEN);
      await light.getByText('2 non lus').waitFor();
      const places = await light.evaluate(() => document.body.innerText);
      for (const f of ['GitHub', 'SNCF', 'TCL', 'Boîte de réception']) assert.ok(places.includes(f), f);
      await snap(light, `mails-dossiers-${name}-clair`);
      await light.locator(`${phone ? '#boxList' : '#frameMenu'} button`, { hasText: 'SNCF' }).click();
      await light.waitForFunction((l) => { const t = document.querySelector(l).textContent; return /Ton billet pour Lyon 1/.test(t) && !/Match de samedi/.test(t); }, list);
      assert.strictEqual(await light.locator(`${list} .ml`).count(), 5);
      await fits(light, name + ', dossier');
      await snap(light, `mails-sncf-${name}-clair`);

      // ---------- Réglages : la liste, « Arrêter », « Tout remettre » ----------
      if (phone) await light.evaluate(() => moreOpen()); else await light.evaluate(() => openPrefs('mail'));
      const SET = phone ? '#moreRules' : '#prefsMailRules';
      const row = light.locator(`${SET} [data-rule]`);
      await row.waitFor();
      assert.match(await row.innerText(), /GitHub[\s\S]*24 mails rangés[\s\S]*1 code/);
      await row.scrollIntoViewIfNeeded();
      await snap(light, `reglages-${name}-clair`);
      if (phone) for (const b of await row.locator('button').all()) assert.ok((await b.boundingBox()).height >= 44, 'assez grand pour un doigt');
      await row.locator('[data-rule-op="stop"]').click();
      await row.locator('[data-rule-op="start"]').waitFor();
      assert.strictEqual(inside(), 0, 'arrêtée : ce qui est rangé le reste');
      await calm();
      await row.locator('[data-rule-op="undo"]').click();
      await until(() => JSON.stringify(box.inbox()) === JSON.stringify(start), 'tout remis depuis Réglages');
      await light.waitForFunction((s) => !document.querySelector(s + ' [data-rule]'), SET);
      await whole('Réglages');
      await fresh({ no: {} });
      held = hold('messageFlagsRemove');
      srv.mailRules.create({ box: 'g1', domains: ['github.com'], folder: 'GitHub' });
      await held.reached;
      await row.waitFor();
      assert.match(await row.innerText(), /Rangement en cours/);
      await row.locator('[data-rule-op="undo"]').click();
      await until(() => srv.mailRules.view()[0]?.state === 'undo', 'demandé dans Réglages');
      held.go();
      await whole('Réglages, pendant le rangement');
      await fresh({ no: {} });
      // la boîte garde ce dossier, vide : pour l'autre appareil, une boîte où il n'a jamais existé
      const known = path.join(dir, 'mail', 'g1.folders.json'); const was = JSON.parse(fs.readFileSync(known, 'utf8'));
      fs.writeFileSync(known, JSON.stringify({ ...was, list: was.list.filter((f) => ['SNCF', 'TCL'].includes(f.name)) }));
      await light.context().close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('rangement à l\'écran : OK');
  } finally { await chrome.close(); await srv.close(); await box.close(); }
})().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e); process.exit(1); });
