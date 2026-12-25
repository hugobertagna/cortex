// Ce que Cortex demande (lib/needs.js) : chaque panne simulée dit une phrase et mène à un bouton, la plus grave d'abord, une
// cause une fois ; ce qui se répare seul se tait tant que ça ne dure pas ; une seule notification ; et le même message sur
// l'accueil du PC et Aujourd'hui du téléphone (clair et sombre), qui part dès que c'est réparé.
// CORTEX_SHOTS=<dossier> : garde les captures.
/* global document, onLive, screenState, prefsState, goScreen, openPending, ml, onAccountsEvent, cortexNeeds, needs -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const health = require(repo + '/lib/health');
const { needsOf, dressed, noticeOf } = require(repo + '/lib/needs');
const V = require(repo + '/public/health-view.js');

const H = 3600e3;
const DAY = 24 * H;
const now = Date.now();
const acc = (id, type, label, more = {}) => ({ id, type, label, user: null, lastSync: now - 9 * H, ...more });
const linked = { installed: true, state: 'ok', until: now + 90 * DAY, lastRead: now - H, certificateUntil: now + 300 * DAY, passwordChanged: false };
const pcs = (e) => [{ id: 'p1', name: 'PC-MAISON', first: now - 9 * DAY, stopped: false, onedrive: { ECOLE: { at: now - 60e3, detail: '', ...e } }, outlook: null }];
const items = (inputs) => health.evaluate({ owner: true, ...inputs }, now);
const asks = (inputs, lasts) => needsOf(items(inputs), lasts).map((n) => [n.say, n.act, n.button]);

// tout va bien, sur un serveur où tout est branché
const FINE = {
  accounts: [acc('g', 'gmail', 'Gmail', { lastSync: now }), acc('c', 'caldav', 'iCloud', { lastSync: now })], sync: { lastSync: now, error: null }, claude: { installed: true, loggedIn: true },
  backup: { last: now, error: null }, money: { connected: true, error: null }, mount: { mounted: true, since: now }, pcs: pcs({ ok: true }), unsent: [], bank: linked, disk: { free: 60, total: 100 }, update: { at: now, result: 'ok', from: 'a', to: 'a' },
};
// chaque panne : ce qui change, la phrase, le geste, le bouton
const BROKEN = [
  ['disque plein', { disk: { free: 4, total: 100 } }, 'Le disque du serveur est presque plein', 'see', 'Voir'],
  ['sauvegarde en échec', { backup: { last: now - H, error: 'x' } }, 'La sauvegarde de Cortex échoue', 'retry', 'Réessayer'],
  ['sauvegarde manquée', { backup: { last: now - 40 * H, error: null } }, "La sauvegarde de la nuit n'a pas été faite", 'retry', 'Réessayer'],
  ['mail non parti', { unsent: [{ name: '1.json', pc: 'p1', pcName: 'PC-MAISON', at: now - H, state: 'failed', detail: 'compte absent' }] }, "Un mail écrit par Cortex n'est pas parti", 'pcs', 'Voir le mail'],
  ['synchro des notes', { sync: { lastSync: now - 3 * H, error: 'x' } }, 'Tes notes ne se synchronisent plus', 'retry', 'Réessayer'],
  ['banque verrouillée', { bank: { ...linked, state: 'locked' } }, 'Ta banque attend ton mot de passe Cortex', 'bank', 'Déverrouiller'],
  ['banque expirée', { bank: { ...linked, state: 'expired' } }, "L'accord avec ta banque est fini", 'bank', 'Relier'],
  ['mot de passe changé', { bank: { ...linked, passwordChanged: true } }, 'Ta banque attend ton ancien mot de passe Cortex', 'bank', 'Mettre à jour'],
  ['connexion finie', { accounts: [acc('g', 'gmail', 'Gmail', { relogin: true })] }, '« Gmail » attend que tu te reconnectes', 'reconnect', 'Reconnecter'],
  ['mot de passe refusé', { accounts: [acc('c', 'caldav', 'iCloud', { error: 'refusé', renew: true })] }, '« iCloud » attend un nouveau mot de passe', 'renew', 'Changer le mot de passe'],
  ['lien refusé', { accounts: [acc('i', 'ics', 'Cours', { error: 'refusé', renew: true })] }, '« Cours » attend un nouveau lien', 'renew', 'Changer le lien'],
  ['Claude déconnecté', { claude: { installed: true, loggedIn: false } }, "L'assistant attend que tu reconnectes Claude", 'claude', 'Reconnecter'],
  ['clé de Mes Dépenses', { money: { connected: true, error: 'x', errorCode: 'auth' } }, 'Mes Dépenses refuse la clé de Cortex', 'money', 'Changer la clé'],
  ['OneDrive débranché', { mount: { mounted: false, uptime: 2 * H } }, "Le serveur n'ouvre plus ton OneDrive", 'see', 'Voir'],
  ['synchro d\'un compte', { accounts: [acc('c', 'caldav', 'iCloud', { error: 'délai dépassé', retry: true })] }, '« iCloud » ne se met plus à jour', 'sync', 'Réessayer'],
  ['copie d\'un PC', { pcs: pcs({ ok: false, detail: 'code 3' }) }, "« OneDrive de l'école · PC-MAISON » ne se copie plus", 'pcs', 'Voir'],
  ['banque muette', { bank: { ...linked, state: 'down' } }, 'Ta banque ne répond plus sur le serveur', 'bank', 'Voir'],
  ['banque plus lue', { bank: { ...linked, lastRead: now - 40 * H, error: { message: 'x' } } }, "Ta banque n'est plus lue", 'bank', 'Voir'],
];

(async () => {
  // ---------- chaque panne, une à une ----------
  assert.deepStrictEqual(asks(FINE), [], 'tout va bien : rien à lire');
  for (const [name, broken, ...want] of BROKEN) assert.deepStrictEqual(asks({ ...FINE, ...broken }), [want], name);
  assert.match(asks({ ...FINE, bank: { ...linked, state: 'renew', until: now + 2 * DAY } })[0][0], /^L'accord avec ta banque finit le \d/);

  // ce qui n'est pas une panne, ou ne demande rien : Santé le montre, personne n'est dérangé
  for (const [name, quiet] of [
    ['mise à jour en attente', { update: { at: now - 5 * H, result: 'fetch' } }], ['place à surveiller', { disk: { free: 10, total: 100 } }], ['PC éteint', { pcs: pcs({ at: now - 2 * DAY, ok: true }) }],
    ['banque pas encore reliée', { bank: { ...linked, state: 'unlinked' } }], ['accord qui finit dans 13 jours', { bank: { ...linked, state: 'renew', until: now + 13 * DAY } }], ['anciennes copies', { copies: 3 }],
    ['panne passagère d\'un compte', { accounts: [acc('c', 'caldav', 'iCloud', { error: 'x', retry: true, lastSync: now - H })] }], ['synchro des notes ratée une fois', { sync: { lastSync: now - H, error: 'x' } }],
    ['banque relue plus tard', { bank: { ...linked, lastRead: now - 20 * H, error: { message: 'x' } } }], ['Mes Dépenses injoignable', { money: { connected: true, error: 'x' } }], ['OneDrive qui se branche', { mount: { mounted: false, uptime: 60e3 } }],
  ]) assert.deepStrictEqual(asks({ ...FINE, ...quiet }), [], name);

  // ---------- ce qui se répare seul : seulement si ça dure, comme la notification ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'needs-'));
    const waits = new Set(['sauvegarde en échec', 'OneDrive débranché', "copie d'un PC", 'banque muette']);
    for (const [name, broken] of BROKEN) {
      const mem = new health.AlertMemory(path.join(dir, name.replace(/\W/g, '') + '.json'));
      const list = items({ ...FINE, ...broken });
      const at = (t) => needsOf(list, (i) => mem.lasts(i, t)).length;
      mem.check(list, now);
      assert.strictEqual(at(now), waits.has(name) ? 0 : 1, name + ' : tout de suite ?');
      mem.check(list, now + H); assert.strictEqual(at(now + H), waits.has(name) ? 0 : 1, name + ' : après une heure');
      mem.check(list, now + 2 * H); assert.strictEqual(at(now + 2 * H), 1, name + ' : après deux heures, dite');
    }
    // réparée au bout d'une heure : jamais dite ; le compte repart
    const mem = new health.AlertMemory(path.join(dir, 'b.json'));
    const bad = items({ ...FINE, backup: { last: now, error: 'x' } });
    mem.check(bad, now); mem.check(items(FINE), now + H); mem.check(items(FINE), now + 2 * H);
    mem.check(bad, now + 2 * H + 60e3);
    assert.deepStrictEqual(needsOf(bad, (i) => mem.lasts(i, now + 2 * H + 60e3)), []);
  }

  // ---------- plusieurs à la fois : la plus grave d'abord, une cause une fois ----------
  {
    const all = asks({ ...FINE, disk: { free: 1, total: 100 }, backup: { last: now, error: 'x' }, bank: { ...linked, state: 'locked' }, money: { connected: true, errorCode: 'auth' }, claude: { installed: true, loggedIn: false },
      accounts: [acc('s', 'caldav', 'Vieux', { error: 'x' }), acc('r', 'caldav', 'iCloud', { error: 'x', renew: true })] }).map((x) => x[0]);
    assert.deepStrictEqual(all, ['Le disque du serveur est presque plein', 'La sauvegarde de Cortex échoue', 'Ta banque attend ton mot de passe Cortex', '« iCloud » attend un nouveau mot de passe',
      "L'assistant attend que tu reconnectes Claude", 'Mes Dépenses refuse la clé de Cortex', '« Vieux » ne se met plus à jour']);

    // une adresse Google : une seule connexion remet tout ; deux adresses : deux
    const g = (id, type, label, user) => acc(id, type, label, { user, relogin: true });
    const three = needsOf(items({ accounts: [g('m', 'gmail', 'Gmail', 'Lea@exemple.fr'), g('a', 'gcal', 'Google Agenda', 'lea@exemple.fr'), g('d', 'google', 'Google Drive', 'lea@exemple.fr'), g('z', 'gmail', 'Autre', 'zoe@exemple.fr')] }));
    assert.deepStrictEqual(three.map((n) => [n.say, n.ids]), [['« lea@exemple.fr » attend que tu te reconnectes', ['m']], ['« Autre » attend que tu te reconnectes', ['z']]]);
    assert.deepStrictEqual(three[0].items, ['account:m', 'account:a', 'account:d']);
    // trois comptes muets : une phrase, un bouton pour les trois
    const [mute, ...none] = needsOf(items({ accounts: ['Un', 'Deux', 'Trois'].map((l) => acc(l, 'caldav', l, { error: 'x' })) }));
    assert.deepStrictEqual([mute.say, mute.why, mute.ids, none.length], ['3 comptes ne se mettent plus à jour', 'Un, Deux, Trois', ['Un', 'Deux', 'Trois'], 0]);
  }

  // ---------- une seule notification ----------
  {
    const list = items({ ...FINE, bank: { ...linked, state: 'locked' }, disk: { free: 1, total: 100 }, accounts: [acc('g', 'gmail', 'Gmail', { relogin: true })] });
    const n = noticeOf(list.filter((i) => i.level !== 'ok'), needsOf(list));
    assert.strictEqual(n.body, 'Le disque du serveur est presque plein. Et 2 autres choses à réparer');
    assert.deepStrictEqual([n.url, n.title], ['/m.html#sante', 'Cortex a besoin de toi']);
    // la dernière tombée seule est nommée, le reste est compté ; une étiquette par panne : l'une n'efface pas l'autre
    const late = noticeOf(list.filter((i) => i.id === 'account:g'), needsOf(list));
    assert.strictEqual(late.body, '« Gmail » attend que tu te reconnectes. Et 2 autres choses à réparer'); assert.notStrictEqual(late.tag, n.tag);
    assert.strictEqual(noticeOf([], needsOf(list)), null, 'rien de neuf : rien');
    // prévenu deux semaines avant la fin de l'accord, comme avant
    const soon = items({ ...FINE, bank: { ...linked, state: 'renew', until: now + 13 * DAY } });
    assert.match(noticeOf(soon.filter((i) => i.alert), needsOf(soon)).body, /^Accord de la banque : se termine le .*renouveler$/);
    for (const [name, broken] of BROKEN) { const l = items({ ...FINE, ...broken }); const bad = l.filter((i) => i.level === 'bad' || i.alert); if (bad.length) assert.strictEqual(noticeOf(bad, needsOf(l)).body, needsOf(l)[0].say, name); }
    assert.ok(!items({ ...FINE, money: { connected: true, errorCode: 'auth' } }).some((i) => i.level === 'bad' || i.alert), 'la clé de Mes Dépenses : à l\'écran, pas de notification de plus');
  }

  // ---------- l'écran : une phrase, un bouton ; masqué, rien de grave ne l'est pour de bon ; tout est échappé ----------
  {
    const list = needsOf(items({ ...FINE, disk: { free: 1, total: 100 }, accounts: [acc('g', 'gmail', '<img src=x>', { relogin: true })] }));
    const html = V.say(list);
    assert.ok(!html.includes('<img')); assert.strictEqual(V.say([]), '');
    const off = { disk: { key: 'bad', at: now }, g: 'reconnect|' + (now - 9 * H) };
    assert.deepStrictEqual(V.shown(list, off, now + H), []);
    assert.deepStrictEqual(V.shown(list, off, now + DAY).map((n) => n.id), ['disk'], 'un jour après : le disque revient, le compte masqué exprès non');
    assert.deepStrictEqual(V.shown(list, { ...off, g: 'autre' }, now).map((n) => n.id), ['account:g'], 'une autre panne : montrée');
    assert.strictEqual(V.summary(items(FINE), []), 'Tout marche');
    assert.match(V.summary(items({ ...FINE, backup: { last: now, error: 'x' } }), []), /Cortex réessaie tout seul/);
    const rows = V.html(items({ disk: { free: 1, total: 100 } }).map(dressed));
    assert.match(rows, /Le disque du serveur est presque plein/); assert.ok(!/<button/.test(rows), 'Santé ne renvoie pas à Santé');
  }

  // ---------- deux lectures qui se croisent (l'ouverture et un événement) : la dernière demandée fait foi, une perdue n'en jette pas une bonne ----------
  {
    const [bank, disk] = [{ bank: { ...linked, state: 'locked' } }, { disk: { free: 1, total: 100 } }].map((x) => needsOf(items({ ...FINE, ...x })));
    const race = () => { const asked = []; const c = V.mount({ get: () => new Promise((ok, no) => { asked.push({ ok: (needs) => ok({ needs }), no: () => no(new Error('coupé')) }); }), changed() {} }); return { c, asked, reads: [c.load(), c.load()] }; };
    const ids = (c) => c.needs().map((n) => n.id);
    for (const lostFirst of [true, false]) {
      const { c, asked: [a, b], reads } = race();
      if (lostFirst) { b.no(); await reads[1]; a.ok(bank); } else { a.ok(bank); await reads[0]; b.no(); }
      await Promise.all(reads);
      assert.deepStrictEqual(ids(c), ['bank'], 'la seconde perdue : la panne lue par la première est dite');
    }
    for (const lateFirst of [true, false]) {
      const { c, asked: [a, b], reads } = race();
      if (lateFirst) { b.ok(disk); await reads[1]; a.ok(bank); } else { a.ok(bank); await reads[0]; b.ok(disk); }
      await Promise.all(reads);
      assert.deepStrictEqual(ids(c), ['disk'], 'la plus récente gagne, quel que soit l\'ordre des réponses');
    }
  }

  await onScreen();
  console.log('test_needs OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });

async function onScreen() {
  const skip = (why) => { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('navigateur exigé : ' + why); console.log('Chromium sauté : ' + why); };
  let pw; try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome; try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const root = fs.mkdtempSync(path.join(scratch, 'needs-vault-'));
  fs.writeFileSync(path.join(root, 'Idées.md'), '# Idées\n');
  require(repo + '/lib/ai-claude').status = async () => ({ installed: false, loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, fallbackPort: false, log: () => {} });
  const shots = process.env.CORTEX_SHOTS;
  try {
    // les routes, pour de vrai
    const call = (p, o = {}) => fetch(srv.url + p, { ...o, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...o.headers } });
    assert.deepStrictEqual((await (await call('/api/health')).json()).needs, []);
    assert.strictEqual((await call('/api/health/retry', { method: 'POST', body: '{"id":"backup"}', headers: { 'X-Cortex-Chat': 'c' } })).status, 403, "refusé à l'assistant");
    assert.strictEqual((await call('/api/health/retry', { method: 'POST', body: '{"id":"autre"}' })).status, 404);

    let inputs = {};
    const posts = [];
    const answer = () => { const l = items({ ...FINE, ...inputs }); return { owner: true, items: l.map(dressed), needs: needsOf(l) }; };
    const open = async (o, at) => {
      const ctx = await chrome.newContext({ deviceScaleFactor: 1, reducedMotion: 'reduce', ...o });
      await env.browserTrust(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      page.bad = [];
      page.on('pageerror', (e) => page.bad.push(e.message));
      await page.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, o.colorScheme);
      await page.route(/\/api\/health$/, (r) => r.fulfill({ json: answer() }));
      for (const p of ['**/api/accounts/sync', '**/api/health/retry']) await page.route(p, (r) => { posts.push([new URL(r.request().url()).pathname, r.request().postDataJSON().id]); inputs = {}; return r.fulfill({ json: { ok: true } }); });
      await page.goto(srv.url + at, { waitUntil: 'load' });
      return page;
    };
    const THREE = { bank: { ...linked, state: 'locked' }, money: { connected: true, errorCode: 'auth' }, accounts: [acc('c', 'caldav', 'Mon agenda des cours et des rendez-vous', { error: 'Le serveur ne répond pas.' })] };
    for (const phone of [false, true]) for (const colorScheme of ['dark', 'light']) {
      const where = `${phone ? 'iPhone' : 'PC'} ${colorScheme}`;
      inputs = {};
      const page = phone ? await open({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1, colorScheme }, '/m.html') : await open({ viewport: { width: 1440, height: 900 }, colorScheme }, '/');
      const box = phone ? '#day' : '#dashHealth';
      const again = () => page.evaluate((m) => (m ? needs.load() : cortexNeeds.load()), phone);
      await page.waitForFunction((m) => (m ? document.querySelector('#day .c-page') && !document.querySelector('#day [aria-busy]') : document.querySelector('#layout')?.dataset.main === 'empty' && document.querySelector('#dashHealth')), phone);
      await again();
      assert.strictEqual(await page.locator('.need').count(), 0, where + ' : tout va bien, rien à lire');

      inputs = { ...THREE };
      await again();
      const need = page.locator(box + ' .need');
      await need.waitFor();
      assert.strictEqual(await need.count(), 1, where);
      assert.strictEqual((await need.locator('> p').innerText()).replace(/\s+/g, ' ').trim(), 'Ta banque attend ton mot de passe Cortex. Et 2 autres', where);
      assert.deepStrictEqual(await need.locator('.c-b:visible').allInnerTexts(), ['Déverrouiller'], where + ' : un seul bouton');
      if (shots) await page.screenshot({ path: path.join(shots, `panne-${phone ? 'iphone' : 'pc'}-${colorScheme}.png`) });
      await need.locator('[data-need-more]').click();
      assert.deepStrictEqual(await need.locator('.c-b:visible').allInnerTexts(), ['Déverrouiller', 'Changer la clé', 'Réessayer'], where + ' : dépliées, chacune son bouton');
      assert.strictEqual(await page.evaluate(() => { const d = document.documentElement; return d.scrollWidth - d.clientWidth; }), 0, where + ' : rien ne dépasse');
      for (const b of await need.locator('button:visible').all()) { const r = await b.boundingBox(); assert.ok(r.x >= 0 && r.x + r.width <= (phone ? 390 : 1440) && (!phone || r.height >= 40), `${where} : ${await b.innerText()} ${JSON.stringify(r)}`); }
      if (shots) await page.screenshot({ path: path.join(shots, `pannes-${phone ? 'iphone' : 'pc'}-${colorScheme}.png`) });

      // « Réessayer » : fait d'ici, puis tout est réparé, le message s'en va
      posts.length = 0;
      await need.locator('.c-b', { hasText: 'Réessayer' }).click();
      await need.waitFor({ state: 'detached' });
      assert.deepStrictEqual(posts, [['/api/accounts/sync', 'c']], where);

      // « × » ne masque que ce qui est à l'écran : repliées, les autres restent dites
      inputs = { ...THREE };
      await again();
      await need.locator('[data-need-hide]').click();
      await need.locator('p', { hasText: 'Mes Dépenses refuse la clé de Cortex' }).first().waitFor();
      assert.match((await need.locator('> p').innerText()).replace(/\s+/g, ' '), /^Mes Dépenses .* Et 1 autre$/, where);
      await page.evaluate(() => localStorage.removeItem('cortexHealthHidden'));

      // « × » : masqué ici, même après un rechargement ; une autre panne revient
      inputs = { bank: { ...linked, state: 'locked' } };
      await again();
      await need.locator('[data-need-hide]').click();
      await need.waitFor({ state: 'detached' });
      await again();
      assert.strictEqual(await need.count(), 0, where);
      inputs = { bank: { ...linked, state: 'expired' } };
      await again();
      assert.match(await need.innerText(), /L'accord avec ta banque est fini/, where);

      // le bouton mène au geste
      if (phone) {
        await need.locator('.c-b').click();
        await page.waitForSelector('#bankBox:not([hidden])');
        await page.goBack();
        inputs = { money: { connected: true, errorCode: 'auth' } };
        await again();
        await need.locator('.c-b', { hasText: 'Changer la clé' }).click(); // la page complète, droit sur la clé
        await page.waitForFunction(() => document.querySelector('#prefsView') && document.querySelector('#accSpend')?.getClientRects().length);
        assert.strictEqual(new URL(page.url()).hash, '', 'l\'adresse ne garde rien');
        // Argent et « À valider » : le même bouton, jamais « Réessayer » devant une clé refusée
        await page.route(/\/api\/spending(\?.*)?$/, (r) => r.fulfill({ json: { account: { connected: true, error: 'refusée', errorCode: 'auth' }, error: 'refusée', cards: [], likely: [] } }));
        for (const [say, go] of [['#acSay', () => goScreen('account')], ['#pendSay', () => openPending({ money: true })]]) {
          await page.goto(new URL('/m.html', page.url()).href, { waitUntil: 'load' });
          await page.evaluate(go);
          const said = page.locator(say, { hasText: 'Mes Dépenses refuse la clé de Cortex.' });
          await said.waitFor();
          assert.deepStrictEqual(await said.locator('button').allInnerTexts(), ['Changer la clé'], `${where} ${say}`);
          await said.locator('button').click();
          await page.waitForFunction(() => document.querySelector('#prefsView') && document.querySelector('#accSpend')?.getClientRects().length);
        }
      } else {
        assert.match(await page.getAttribute('#actPrefs', 'aria-label') || '', /à réparer/);
        await need.locator('.c-b').click();
        await page.waitForFunction(() => screenState.name === 'prefs' && prefsState.rub === 'money');
        // l'événement de la banque suffit : le message part sans recharger
        inputs = {};
        await page.evaluate(() => onLive({ type: 'bank' }));
        await page.waitForFunction(() => !document.querySelector('#actPrefs').classList.contains('alert') && !document.querySelector('.need'));
      }
      assert.deepStrictEqual(page.bad, [], where);
      await page.context().close();
    }

    // Santé dit la même phrase et le même bouton que l'accueil
    inputs = { ...THREE };
    const page = await open({ viewport: { width: 1300, height: 850 }, colorScheme: 'light' }, '/#sante');
    await page.waitForSelector('#healthList [data-hid="bank"]');
    assert.match(await page.innerText('#healthList [data-hid="bank"]'), /Ta banque attend ton mot de passe Cortex\.[\s\S]*Déverrouiller/);
    assert.strictEqual(await page.innerText('#healthSummary'), '3 choses à réparer');
    assert.deepStrictEqual(await page.$$eval('#healthList li', (l) => l.slice(0, 3).map((x) => x.dataset.hid)), ['bank', 'money', 'account:c'], "même ordre que l'accueil");
    assert.doesNotMatch(await page.innerText('#healthList [data-hid="money"]'), /Mes Dépenses[\s\S]*Mes Dépenses/, 'dit une fois');
    if (shots) await page.screenshot({ path: path.join(shots, 'sante-pc.png') });
    // Mails et Argent : les mots et le bouton de l'accueil, droit au geste
    // la boîte et son compte par les vraies lectures de l'écran : posés à la main, la liste relue par goScreen les effaçait
    await page.route(/\/api\/accounts$/, (r) => r.fulfill({ json: inputs.accounts }));
    await page.route(/\/api\/mails\?/, (r) => r.fulfill({ json: { items: [], boxes: [{ id: 'c', label: 'x' }], next: null } }));
    await page.evaluate((list) => { onAccountsEvent(list); goScreen('mails'); }, inputs.accounts);
    await page.waitForFunction(() => screenState.name === 'mails' && ml.loaded && !ml.loading && ml.boxes.length === 1);
    assert.match(await page.innerText('#mlSay'), /« Mon agenda des cours et des rendez-vous » ne se met plus à jour\. Le serveur ne répond pas\.\s*Réessayer/);
    await page.route(/\/api\/spending(\?.*)?$/, (r) => r.fulfill({ json: { account: { connected: true, error: 'refusée', errorCode: 'auth' }, error: 'refusée', cards: [], likely: [] } }));
    await page.evaluate(() => { goScreen('spend'); });
    await page.locator('#spSay', { hasText: 'Mes Dépenses refuse la clé de Cortex.' }).locator('button', { hasText: 'Changer la clé' }).click();
    await page.waitForFunction(() => screenState.name === 'prefs' && prefsState.rub === 'money');
    await page.context().close();
    // une panne réparée entre-temps : l'adresse du téléphone n'ouvre plus rien d'autre que Santé
    inputs = {};
    const late = await open({ viewport: { width: 1300, height: 850 }, colorScheme: 'light' }, '/#reparer=money');
    await late.waitForFunction(() => screenState.name === 'prefs' && prefsState.rub === 'health');
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
}
