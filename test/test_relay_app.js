// « Copies de ce PC » (appli Windows) : la logique sans Electron (lib/relay-app.js), les sources de l'appli lues en
// texte (Electron ne tourne pas ici), puis la fenêtre public/relay.html dans Chromium avec un faux pont, en sombre et
// en clair. Les vraies copies, Outlook et les tâches planifiées se vérifient à la main sous Windows (docs/RECETTE.md).
'use strict';
/* global document, window, getComputedStyle -- dans page.evaluate et addInitScript, côté page */
const [repo, scratch] = require('./env').args;
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require(repo + '/lib/relay-app');
const TrayLogic = require(repo + '/lib/tray');
const client = require(repo + '/lib/relay-client');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');

// ---------- les réglages gardés dans config.json ----------
assert.deepStrictEqual(A.settingsOf(undefined), { answered: false, origin: null, token: null, onedrive: [], outlook: [] });
assert.deepStrictEqual(A.settingsOf({ answered: 1, origin: 'https://s.ts.net', token: 'abc', onedrive: ['ECOLE', 5, ''], outlook: ['A@Ecole.fr', 'pas une adresse'] }),
  { answered: true, origin: 'https://s.ts.net', token: 'abc', onedrive: ['ECOLE'], outlook: ['a@ecole.fr'] });
assert.strictEqual(A.settingsOf({ token: 5, origin: 7 }).token, null);

// ---------- quel Outlook : ce que le script a vu, en un mot pour la fenêtre ----------
const probe = (code, o) => ({ code, out: o === undefined ? '' : 'bruit\r\n' + JSON.stringify(o) + '\r\n' });
const seen = (installed, r) => { const o = A.outlookSeen({ installed, probe: r }); assert.strictEqual(o.open, o.state === 'open'); assert.strictEqual(o.installed, installed); return [o.state, o.addresses]; };
assert.deepStrictEqual(seen(true, probe(0, { open: true, addresses: ['A@Ecole.fr'] })), ['open', ['a@ecole.fr']]);
assert.deepStrictEqual(seen(true, probe(0, { open: true, addresses: 'seule@ecole.fr' })), ['open', ['seule@ecole.fr']]);
assert.deepStrictEqual(seen(true, probe(3, { open: false, classic: false, newOutlook: true })), ['new', []], 'le nouvel Outlook seul');
assert.deepStrictEqual(seen(true, probe(3, { open: false, classic: true, newOutlook: true })), ['starting', []], "l'Outlook classique est là, mais ne répond pas encore");
assert.deepStrictEqual(seen(true, probe(3, { open: false, classic: false, newOutlook: false })), ['closed', []]);
assert.deepStrictEqual(seen(true, probe(3)), ['closed', []]);
assert.deepStrictEqual(seen(true, probe(1, undefined)), ['error', []], 'un script en échec n\'est pas « fermé »');
assert.deepStrictEqual(seen(true, { code: 0, out: 'boum' }), ['error', []]);
assert.deepStrictEqual(seen(false, null), ['missing', []]);

// ---------- proposer : seulement connecté au serveur, avec quelque chose à copier, une seule fois ----------
const S = 'https://s.ts.net';
const found = { onedrive: [{ org: 'ECOLE', path: 'C:\\U\\OneDrive - ECOLE' }], outlook: true };
const none = A.settingsOf();
assert.strictEqual(A.shouldOffer({ settings: none, found, brainOn: S, signedIn: true }), true);
assert.strictEqual(A.shouldOffer({ settings: none, found, brainOn: null, signedIn: true }), false, "pas de serveur : rien à proposer");
assert.strictEqual(A.shouldOffer({ settings: none, found, brainOn: S, signedIn: false }), false, 'pas connecté');
assert.strictEqual(A.shouldOffer({ settings: none, found: { onedrive: [], outlook: false }, brainOn: S, signedIn: true }), false, 'rien à copier (le PC télé)');
assert.strictEqual(A.shouldOffer({ settings: none, found: { onedrive: [], outlook: true }, brainOn: S, signedIn: true }), true);
assert.strictEqual(A.shouldOffer({ settings: A.settingsOf({ answered: true, origin: S }), found, brainOn: S, signedIn: true }), false, 'déjà répondu : on ne redemande pas');
assert.strictEqual(A.shouldOffer({ settings: A.settingsOf({ answered: true, origin: 'https://autre.ts.net' }), found, brainOn: S, signedIn: true }), true, 'un autre serveur : une autre réponse');

// ---------- le jeton ne sert que pour le serveur qui l'a donné ----------
const on = A.settingsOf({ answered: true, origin: S, token: 'chiffré', onedrive: ['ECOLE'], outlook: [] });
assert.strictEqual(A.mayUse({ settings: on, brainOn: S }), true);
assert.strictEqual(A.mayUse({ settings: on, brainOn: 'https://autre.ts.net' }), false);
assert.strictEqual(A.mayUse({ settings: on, brainOn: null }), false);
assert.strictEqual(A.mayUse({ settings: { ...on, token: null }, brainOn: S }), false);
assert.strictEqual(A.mayUse({ settings: { ...on, onedrive: [] }, brainOn: S }), false, 'rien de choisi');

// ---------- les minuteurs : 1 min après le démarrage, puis 15 min / 2 min ----------
const t = 1e12; const MIN = 60e3;
assert.deepStrictEqual(A.dueNow({ last: { start: t, onedrive: 0, outlook: 0 }, now: t + MIN - 1 }), { onedrive: false, outlook: false });
assert.deepStrictEqual(A.dueNow({ last: { start: t, onedrive: 0, outlook: 0 }, now: t + MIN }), { onedrive: true, outlook: true });
assert.deepStrictEqual(A.dueNow({ last: { start: t, onedrive: t + MIN, outlook: t + MIN }, now: t + 3 * MIN - 1 }), { onedrive: false, outlook: false });
assert.deepStrictEqual(A.dueNow({ last: { start: t, onedrive: t + MIN, outlook: t + MIN }, now: t + 3 * MIN }), { onedrive: false, outlook: true });
assert.deepStrictEqual(A.dueNow({ last: { start: t, onedrive: t + MIN, outlook: t + 15 * MIN }, now: t + 16 * MIN }), { onedrive: true, outlook: false });

// ---------- ce que la fenêtre rend : seulement ce que le PC a vraiment ----------
const have = { onedrive: [{ org: 'ECOLE' }, { org: 'TRAVAIL' }], addresses: ['a@ecole.fr', 'b@ecole.fr'] };
assert.deepStrictEqual(A.choiceOf({ onedrive: ['ECOLE', 'INCONNU', 5], outlook: ['A@ecole.fr', 'x@y.fr'], login: 1 }, have), { onedrive: ['ECOLE'], outlook: ['a@ecole.fr'], login: true });
assert.deepStrictEqual(A.choiceOf(null, have), { onedrive: [], outlook: [], login: false });
assert.deepStrictEqual(A.tasksToRemove({ onedrive: ['ECOLE'], outlook: [] }), ['Cortex - OneDrive ecole']);
assert.deepStrictEqual(A.tasksToRemove({ onedrive: [], outlook: ['a@ecole.fr'] }), ['Cortex - Outlook du PC']);
assert.deepStrictEqual(A.tasksToRemove({ onedrive: [], outlook: [] }), []);

// ---------- l'icône près de l'horloge ----------
const menu = TrayLogic.menuTemplate();
assert.deepStrictEqual(menu.find((i) => i.id === 'relay'), { id: 'relay', label: 'Copies de ce PC…' });
assert.ok(menu.findIndex((i) => i.id === 'relay') < menu.findIndex((i) => i.id === 'quit'));
assert.ok(!TrayLogic.menuTemplate({ relay: false }).some((i) => i.id === 'relay'));

(async () => {
  // ---------- les requêtes du PC : le jeton, jamais un cookie ; un refus (401) est signalé ----------
  const seen = []; let refused = 0;
  const call = client.makeCall({ base: S, token: 'JETON', onRefused: () => refused++, fetch: async (u, o) => { seen.push({ u, o }); return { status: u.includes('pass') ? 401 : 200, json: async () => ({ ok: true }) }; } });
  assert.deepStrictEqual(await call('POST', '/api/relay/mail', { json: { id: 'x' } }), { status: 200, json: { ok: true } });
  assert.strictEqual(seen[0].u, S + '/api/relay/mail'); assert.strictEqual(seen[0].o.headers.Authorization, 'Bearer JETON'); assert.strictEqual(seen[0].o.headers['X-Cortex'], '1');
  assert.strictEqual(seen[0].o.credentials, 'omit'); assert.strictEqual(seen[0].o.redirect, 'error'); assert.strictEqual(seen[0].o.body, '{"id":"x"}');
  await call('PUT', '/api/relay/onedrive/file', { query: { rel: 'a b/é.txt', offset: 0 }, body: Buffer.from('x') });
  assert.strictEqual(seen[1].u, S + '/api/relay/onedrive/file?rel=a+b%2F%C3%A9.txt&offset=0'); assert.ok(Buffer.isBuffer(seen[1].o.body));
  assert.strictEqual(refused, 0); assert.strictEqual((await call('POST', '/api/relay/pass', { json: {} })).status, 401); assert.strictEqual(refused, 1);
  assert.throws(() => client.makeCall({ base: 'http://s.example', token: 'x' }), /https/);

  // ---------- les sources de l'appli ----------
  const pre = read('electron/relay-preload.js');
  assert.deepStrictEqual([...pre.matchAll(/^\s+(\w+): \(/gm)].map((m) => m[1]), ['state', 'save', 'refuse', 'close'], 'le pont de la fenêtre : rien d\'autre');
  assert.match(pre, /exposeInMainWorld\('cortexRelay'/); assert.ok(!/require\('(?!electron')/.test(pre));
  const main = read('electron/main.js');
  assert.match(main, /const fromRelay = \(e\) => Boolean\(srv && relayWin && !relayWin\.isDestroyed\(\) && e\.sender === relayWin\.webContents && e\.senderFrame && AppOrigin\.isPage\(e\.senderFrame\.url, srv\.url, RELAY_PAGE\)\);/);
  for (const ch of ['state', 'save', 'refuse', 'close']) assert.match(main, new RegExp(`ipcMain\\.handle\\('cortex:relay-${ch}', (async )?\\(e[^)]*\\) => \\{?\\s*(if \\(!fromRelay\\(e\\)\\) return|\\(?fromRelay\\(e\\) \\?)`), ch);
  // le jeton : écrit seulement chiffré, jamais donné à une page, jamais dans le journal
  const writes = [...main.matchAll(/writeRelay\(\{[^}]*token:\s*([^,}]+)/g)].map((m) => m[1].trim());
  assert.ok(writes.length >= 2); for (const w of writes) assert.ok(w === 'null' || /^safeStorage\.encryptString\(/.test(w), w);
  assert.match(main, /const relayView = [^\n]*token: undefined/, 'la fenêtre ne reçoit jamais le jeton');
  assert.match(main, /fromApp = \(e\) =>[^\n]*relayWin/, 'la fenêtre des copies n\'a pas les IPC de la page');
  assert.match(main, /system32\('schtasks\.exe'\)/); assert.ok(!/execFile\('schtasks/.test(main));
  assert.match(main, /RelayClient\.makeCall\(\{ base: origin, token, fetch: \(u, o\) => net\.fetch\(u, o\)/, 'les copies : le jeton par makeCall (sans cookie), jamais par la page');
  const html = read('public/relay.html');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html) && !/\son[a-z]+=/i.test(html), 'ni script écrit dans la page ni attribut on…=');
  const js = read('public/relay.js');
  for (const m of js.matchAll(/\$\('#([\w-]+)'\)/g)) assert.ok(html.includes(`id="${m[1]}"`), '#' + m[1] + ' existe dans relay.html');
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.ok(!/#[0-9a-f]{3,8}\b|rgb\(/i.test(style), 'toute couleur par une variable de la palette');

  // ---------- la fenêtre dans Chromium ----------
  let pw;
  try { pw = require('playwright'); } catch { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('Playwright absent'); console.log('test_relay_app OK (navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('test_relay_app OK (navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = path.join(scratch, 'vault'); fs.mkdirSync(vaultDir, { recursive: true }); fs.writeFileSync(path.join(vaultDir, 'Accueil.md'), '# Accueil\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const errors = [];
  const open = async (scheme, state) => {
    const ctx = await chrome.newContext({ viewport: { width: 560, height: 420 }, colorScheme: scheme });
    await require('./env').browserTrust(ctx, srv);
    await ctx.addInitScript((st) => {
      try { localStorage.setItem('cortexTheme', 'system'); } catch { /* */ }
      window.calls = [];
      window.cortexRelay = {
        state: async () => {
          window.calls.push(['state']);
          const n = window.calls.filter((c) => c[0] === 'state').length;
          if (n > 1 && st.slow) await new Promise((ok) => { window.answer = ok; });
          if (n > 1 && st.fails) throw new Error('le pont ne répond pas');
          return n > 1 && st.then ? { ...st, found: { ...st.found, outlook: st.then } } : st;
        },
        save: async (c) => { window.calls.push(['save', c]); return st.saveAnswer || { ok: true, message: 'Copies activées sur ce PC.' }; },
        refuse: async () => { window.calls.push(['refuse']); return true; },
        close: async () => { window.calls.push(['close']); return true; },
      };
    }, state);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(scheme + ' : ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(scheme + ' : ' + m.text()); });
    page.on('request', (r) => { if (!r.url().startsWith(base)) errors.push('requête hors du serveur : ' + r.url()); });
    await page.goto(base + '/relay.html');
    await page.waitForSelector('body[data-ready]');
    return { ctx, page };
  };
  const full = {
    pc: 'PC-MAISON <b>', signedIn: true, receives: true, canLogin: true, startsWithWindows: false,
    found: { onedrive: [{ org: 'ECOLE' }, { org: 'TRAVAIL' }], outlook: { installed: true, state: 'open', open: true, addresses: ['a@ecole.fr', 'perso@gmail.com'], known: ['perso@gmail.com'] } },
    settings: { answered: false, active: false, onedrive: [], outlook: [] }, last: {},
  };
  try {
    const bg = {};
    for (const scheme of ['dark', 'light']) {
      const { ctx, page } = await open(scheme, full);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), scheme);
      bg[scheme] = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.strictEqual(await page.textContent('#relayPc'), 'PC-MAISON <b>', 'le nom Windows du PC, en texte');
      const boxes = await page.$$eval('#relayList input[type=checkbox]', (els) => els.map((el) => [el.dataset.kind, el.value, el.checked, el.closest('label').textContent.trim()]));
      assert.deepStrictEqual(boxes.map((b) => b.slice(0, 3)), [['onedrive', 'ECOLE', true], ['onedrive', 'TRAVAIL', true], ['outlook', 'a@ecole.fr', true], ['outlook', 'perso@gmail.com', false]]);
      assert.match(boxes[3][3], /déjà dans Cortex/); assert.match(boxes[0][3], /OneDrive – ECOLE/);
      assert.strictEqual(await page.textContent('#relayGo'), 'Activer'); assert.strictEqual(await page.textContent('#relayNo'), 'Pas sur ce PC');
      assert.strictEqual(await page.isChecked('#relayLogin'), true, 'démarrer avec Windows : proposé coché');
      await page.uncheck('#relayList input[value="TRAVAIL"]');
      await page.click('#relayGo');
      await page.waitForFunction(() => document.querySelector('#relayStatus').textContent.includes('Copies activées'));
      assert.deepStrictEqual((await page.evaluate(() => window.calls)).find((c) => c[0] === 'save')[1], { onedrive: ['ECOLE'], outlook: ['a@ecole.fr'], login: true });
      await page.click('#relayNo');
      await page.waitForFunction(() => window.calls.some((c) => c[0] === 'refuse'));
      await page.waitForFunction(() => window.calls.some((c) => c[0] === 'close'), null, { timeout: 5000 });
      if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `relay-${scheme}.png`) });
      await ctx.close();
    }
    assert.notStrictEqual(bg.dark, bg.light, 'deux thèmes');
    // rien à copier (le PC télé)
    let w = await open('dark', { ...full, found: { onedrive: [], outlook: { installed: false, state: 'missing', open: false, addresses: [], known: [] } } });
    assert.match(await w.page.textContent('#relayEmpty'), /Rien à copier depuis ce PC/); assert.strictEqual(await w.page.isVisible('#relayGo'), false);
    await w.ctx.close();
    // les boîtes ne se voient pas : la fenêtre dit pourquoi, et quoi faire
    const box = (state, addresses = []) => ({ installed: state !== 'missing', state, open: state === 'open', addresses, known: [] });
    const withOutlook = (o, more) => ({ ...full, found: { onedrive: [{ org: 'ECOLE' }], outlook: o }, ...more });
    for (const [state, says] of [
      ['closed', /Outlook est fermé.*« Outlook \(classic\) »/],
      ['new', /nouvel Outlook.*« Outlook \(classic\) ».*interrupteur « Nouvel Outlook »/],
      ['starting', /ne répond pas encore/],
      ['missing', /n'est pas installé/],
      ['error', /n'a pas pu/],
      ['open', /aucune boîte/],
    ]) {
      w = await open(state === 'new' ? 'light' : 'dark', withOutlook(box(state)));
      assert.ok(await w.page.isVisible('#relayOutlook'), state); assert.match(await w.page.textContent('#relayOutlookText'), says, state);
      assert.ok(await w.page.isVisible('#relayAgain'), state); assert.strictEqual(await w.page.isVisible('#relayGo'), true, state);
      assert.strictEqual(await w.page.isVisible('#relayEmpty'), false, state); assert.strictEqual(await w.page.isVisible('#relayLooked'), false, state);
      assert.ok(await w.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), state);
      if (process.env.CORTEX_SHOTS) await w.page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `relay-outlook-${state}.png`) });
      await w.ctx.close();
    }
    // « Regarder à nouveau » : le bouton dit qu'il cherche, puis ce qu'il a trouvé, même si rien n'a changé
    w = await open('dark', withOutlook(box('new'), { slow: true }));
    const answer = () => w.page.evaluate(() => { const a = window.answer; window.answer = null; a(); });
    const asked = () => w.page.waitForFunction(() => window.answer);
    await w.page.uncheck('#relayList input[value="ECOLE"]'); await w.page.uncheck('#relayLogin');
    await w.page.click('#relayAgain'); await asked();
    assert.strictEqual(await w.page.textContent('#relayAgain'), 'Je regarde…'); assert.ok(await w.page.isDisabled('#relayAgain')); assert.ok(await w.page.isDisabled('#relayGo'));
    await answer(); await w.page.waitForSelector('#relayLooked:not([hidden])');
    const looked = await w.page.textContent('#relayLooked');
    assert.match(looked, /Regardé à \d\d:\d\d:\d\d : toujours pas d'Outlook classique, seulement le nouvel Outlook/);
    assert.strictEqual(await w.page.textContent('#relayAgain'), 'Regarder à nouveau'); assert.strictEqual(await w.page.isDisabled('#relayAgain'), false); assert.strictEqual(await w.page.isDisabled('#relayGo'), false);
    assert.strictEqual(await w.page.isChecked('#relayList input[value="ECOLE"]'), false, 'ce qui était décoché le reste'); assert.strictEqual(await w.page.isChecked('#relayLogin'), false);
    await w.page.waitForTimeout(1100); await w.page.click('#relayAgain'); await asked(); await answer();
    await w.page.waitForFunction((t) => document.querySelector('#relayLooked').textContent !== t && !document.querySelector('#relayAgain').disabled, looked);
    await w.ctx.close();
    // l'Outlook classique vient d'être ouvert : ses boîtes, et leur nombre
    w = await open('dark', withOutlook(box('closed'), { then: box('open', ['a@ecole.fr', 'b@ecole.fr']) }));
    await w.page.click('#relayAgain'); await w.page.waitForSelector('#relayList input[value="b@ecole.fr"]:checked');
    assert.match(await w.page.textContent('#relayLooked'), /2 boîtes trouvées/); assert.strictEqual(await w.page.isVisible('#relayOutlook'), false);
    assert.strictEqual(await w.page.evaluate(() => document.activeElement.value), 'a@ecole.fr', 'le clavier continue sur la première boîte');
    await w.ctx.close();
    // la recherche échoue : dit, et on peut recommencer
    w = await open('dark', withOutlook(box('closed'), { fails: true }));
    await w.page.click('#relayAgain'); await w.page.waitForSelector('#relayLooked:not([hidden])');
    assert.match(await w.page.textContent('#relayLooked'), /le pont ne répond pas/); assert.strictEqual(await w.page.isDisabled('#relayAgain'), false); assert.strictEqual(await w.page.isDisabled('#relayGo'), false);
    await w.ctx.close();
    // pas connecté au serveur, ou un serveur qui ne reçoit pas de copies
    w = await open('dark', { ...full, signedIn: false });
    assert.match(await w.page.textContent('#relayStatus'), /Connecte-toi/); assert.strictEqual(await w.page.isDisabled('#relayGo'), true);
    await w.ctx.close();
    w = await open('dark', { ...full, signedIn: false, receives: false });
    assert.match(await w.page.textContent('#relayEmpty'), /ne reçoit pas de copies/);
    await w.ctx.close();
    // déjà activé : ce qui est choisi, « Enregistrer », « Tout arrêter », le dernier passage ; un refus du serveur dit
    w = await open('light', { ...full, startsWithWindows: true, settings: { answered: true, active: true, onedrive: ['TRAVAIL'], outlook: [] },
      last: { 'onedrive:TRAVAIL': { at: Date.now() - 180e3, ok: false, detail: 'serveur <i>injoignable</i>' } }, saveAnswer: { ok: false, message: 'Le serveur a refusé.' } });
    assert.deepStrictEqual(await w.page.$$eval('#relayList input:checked', (els) => els.map((el) => el.value)), ['TRAVAIL']);
    assert.strictEqual(await w.page.textContent('#relayGo'), 'Enregistrer'); assert.strictEqual(await w.page.textContent('#relayNo'), 'Tout arrêter sur ce PC');
    assert.match(await w.page.textContent('#relayList'), /serveur <i>injoignable<\/i>/, 'le détail en texte, jamais en HTML');
    await w.page.click('#relayGo'); await w.page.waitForFunction(() => document.querySelector('#relayStatus').textContent.includes('Le serveur a refusé.'));
    assert.ok(await w.page.evaluate(() => document.querySelector('#relayStatus').classList.contains('err')));
    await w.ctx.close();
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
  console.log('test_relay_app OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
