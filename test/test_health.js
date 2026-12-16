// Le carnet de santé (lib/health.js) : chaque élément (comptes, synchro des notes, Claude, sauvegarde, OneDrive
// monté, relais du PC, mise à jour, disque) en vert / orange / rouge, rouge d'abord ; lignes « serveur » pour le
// propriétaire seulement ; push une fois par panne.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const health = require(repo + '/lib/health');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('Chromium sauté : ' + why);
};
const H = 3600e3;
const now = Date.parse('2026-12-16T10:00:00Z');
const by = (items, id) => items.find((i) => i.id === id);

(async () => {
  // ---------- évaluation ----------
  {
    const ev = (inputs) => health.evaluate({ owner: true, ...inputs }, now);
    assert.strictEqual(by(ev({ backup: { last: now - 37 * H, error: null } }), 'backup').level, 'bad', 'sauvegarde de plus de 36 h');
    assert.strictEqual(by(ev({ backup: { last: now - 20 * H, error: null } }), 'backup').level, 'ok');
    assert.strictEqual(by(ev({ backup: { last: now - 1 * H, error: 'disque plein' } }), 'backup').level, 'bad');
    assert.strictEqual(by(ev({ backup: { last: null, error: null } }), 'backup').level, 'warn', 'pas encore de sauvegarde');

    assert.strictEqual(by(ev({ disk: { free: 10, total: 100 } }), 'disk').level, 'warn');
    assert.strictEqual(by(ev({ disk: { free: 4, total: 100 } }), 'disk').level, 'bad');
    assert.strictEqual(by(ev({ disk: { free: 50, total: 100 } }), 'disk').level, 'ok');

    const guest = health.evaluate({ owner: false, disk: { free: 1, total: 100 }, mount: { mounted: true, since: now, error: null }, update: { at: now, result: 'ok' } }, now);
    assert.ok(!guest.some((i) => i.scope === 'server'), 'un invité ne voit aucune ligne du serveur');
    assert.ok(ev({ disk: { free: 1, total: 100 } }).every((i) => i.scope === 'server'), 'disque = serveur');

    assert.ok(!by(ev({ claude: { installed: false, loggedIn: false } }), 'claude'), 'Claude absent : pas de ligne');
    const cl = by(ev({ claude: { installed: true, loggedIn: false } }), 'claude');
    assert.strictEqual(cl.level, 'bad'); assert.strictEqual(cl.action, 'claude');
    assert.strictEqual(by(ev({ claude: { installed: true, loggedIn: true } }), 'claude').level, 'ok');

    assert.strictEqual(by(ev({ update: { at: now, result: 'rollback', from: 'a', to: 'b' } }), 'update').level, 'warn');
    assert.strictEqual(by(ev({ update: { at: now, result: 'ok', from: 'a', to: 'b' } }), 'update').level, 'ok');
    assert.strictEqual(by(ev({ update: { at: now, result: 'waiting', from: 'a', to: 'b' } }), 'update').level, 'warn');

    const accs = [
      { id: 'g1', type: 'gmail', label: 'Gmail', lastSync: now - 30 * H, relogin: true },
      { id: 'c1', type: 'caldav', label: 'iCloud', lastSync: now - 600e3 },
      { id: 'i1', type: 'ics', label: 'Lien', shownBy: 'Google' },
    ];
    const a = ev({ accounts: accs });
    assert.strictEqual(by(a, 'account:g1').level, 'bad'); assert.strictEqual(by(a, 'account:g1').action, 'reconnect');
    assert.strictEqual(by(a, 'account:c1').level, 'ok');
    assert.ok(!by(a, 'account:i1'), 'un lien iCal caché derrière Google : pas de ligne');
    assert.ok(a.every((i) => i.scope === 'own'));

    assert.strictEqual(by(ev({ sync: { lastSync: now - 1 * H, error: 'réseau' } }), 'sync').level, 'ok', 'panne passagère');
    assert.strictEqual(by(ev({ sync: { lastSync: now - 3 * H, error: 'réseau' } }), 'sync').level, 'bad');

    const mix = ev({ backup: { last: now - 1 * H, error: null }, disk: { free: 10, total: 100 }, claude: { installed: true, loggedIn: false } });
    assert.deepStrictEqual(mix.map((i) => i.level), ['bad', 'warn', 'ok'], 'rouge, puis orange, puis vert');
    for (const i of mix) for (const k of ['id', 'label', 'scope', 'level', 'text', 'cause']) assert.ok(k in i, `champ ${k}`);
  }

  // ---------- relais du PC ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'relays-'));
    const f = path.join(dir, 'ecole.json');
    assert.strictEqual(health.readRelay(f), null, 'fichier absent : null');
    assert.ok(!by(health.evaluate({ owner: true, relays: health.readRelays(dir) }, now), 'relay:ecole'), 'pas de signal : pas de ligne');

    fs.writeFileSync(f, '{"at":');
    const half = health.readRelay(f);
    assert.strictEqual(half.ok, null); assert.strictEqual(half.detail, 'signal illisible');
    const t = fs.statSync(f).mtimeMs;
    assert.strictEqual(health.relayItem('ecole', 'x', half, t + 1 * H).level, 'ok', 'illisible mais récent');
    assert.match(health.relayItem('ecole', 'x', half, t + 25 * H).text, /éteint ou hors ligne/);

    const it = (r) => health.relayItem('outlook', 'Outlook du PC', r, now);
    const ahead = it({ at: now + 3 * H, ok: true, detail: '' });
    assert.strictEqual(ahead.last, now, 'horloge du PC en avance : ramenée à maintenant'); assert.strictEqual(ahead.level, 'ok');
    const old = it({ at: now - 25 * H, ok: true, detail: '' });
    assert.strictEqual(old.level, 'warn'); assert.match(old.text, /éteint ou hors ligne/);
    const closed = it({ at: now - 600e3, ok: true, detail: 'Outlook fermé' });
    assert.strictEqual(closed.level, 'warn'); assert.match(closed.text, /Outlook est fermé/);
    assert.strictEqual(it({ at: now - 600e3, ok: false, detail: 'code 3' }).level, 'bad');

    fs.writeFileSync(path.join(dir, 'outlook.json'), JSON.stringify({ at: now - 60e3, pc: 'PC-MATHEO', ok: true, detail: '' }));
    const items = health.evaluate({ owner: true, relays: health.readRelays(dir) }, now);
    assert.strictEqual(by(items, 'relay:outlook').level, 'ok');
    assert.ok(!health.evaluate({ owner: false, relays: health.readRelays(dir) }, now).length, 'invité : aucun relais');
  }

  // ---------- alertes : une fois par panne, gardées après un redémarrage ----------
  {
    const red = { id: 'backup', label: 'Sauvegarde de la nuit', scope: 'own', level: 'bad', last: now - 40 * H, text: 'x', action: null, cause: 'old' };
    let r = health.alertsFor([red], new Set());
    assert.strictEqual(r.send.length, 1, 'premier rouge : envoyé');
    r = health.alertsFor([red], r.sent);
    assert.strictEqual(r.send.length, 0, 'même panne : pas deux fois');
    const after = health.alertsFor([{ ...red, level: 'ok', cause: 'ok' }], r.sent);
    assert.strictEqual(after.send.length, 0, 'retour au vert : rien');
    assert.strictEqual(after.sent.size, 0, 'la panne réparée est oubliée');
    assert.strictEqual(health.alertsFor([{ ...red, last: now - 1 * H }], after.sent).send.length, 1, 'une nouvelle panne : envoyée');
    assert.strictEqual(health.alertsFor([{ ...red, level: 'warn' }], new Set()).send.length, 0, 'orange : jamais de push');

    const file = path.join(fs.mkdtempSync(path.join(scratch, 'alerts-')), 'health-alerts.json');
    const mem = new health.AlertMemory(file);
    const first = mem.check([red]);
    assert.strictEqual(first.length, 1);
    assert.strictEqual(new health.AlertMemory(file).check([red]).length, 0, 'après un redémarrage : pas de second push');
    fs.writeFileSync(file, 'pas du json');
    assert.strictEqual(new health.AlertMemory(file).check([red]).length, 1, 'fichier abîmé : on repart de zéro');
  }

  // ---------- mise à jour et disque ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'update-'));
    const f = path.join(dir, 'update.json');
    assert.strictEqual(health.readUpdate(f), null);
    fs.writeFileSync(f, JSON.stringify({ at: now, result: 'rollback', from: 'aaaaaaa', to: 'bbbbbbb' }));
    assert.deepStrictEqual(health.readUpdate(f), { at: now, result: 'rollback', from: 'aaaaaaa', to: 'bbbbbbb' });
    fs.writeFileSync(f, '{');
    assert.strictEqual(health.readUpdate(f), null, 'illisible : pas de ligne');
    const d = await health.diskOf(scratch);
    assert.ok(d.total > 0 && d.free >= 0 && d.free <= d.total, 'place sur le disque lue');
  }

  // ---------- l'affichage partagé (public/health-view.js) ----------
  {
    const V = require(repo + '/public/health-view.js');
    const out = V.html([
      { id: 'disk', label: 'Disque', level: 'ok', last: null, text: '50 % libres', action: null },
      { id: 'account:x', label: '<img src=x onerror=alert(1)>', level: 'bad', last: now - 3 * H, text: '"<b>"', action: 'reconnect' },
    ], now);
    assert.ok(!out.includes('<img') && !out.includes('<b>"'), 'tout est échappé');
    assert.ok(out.indexOf('health-bad') < out.indexOf('health-ok'), 'rouge avant vert');
    assert.match(out, /il y a 3 h/);
    assert.match(out, /data-health-act="reconnect" data-id="account:x">Reconnecter</);
    assert.match(V.html([], now), /Rien à surveiller/);
    assert.strictEqual(V.summary([{ level: 'bad' }, { level: 'bad' }, { level: 'warn' }]), '2 choses à réparer');
    assert.strictEqual(V.summary([{ level: 'ok' }]), 'Tout marche');
  }

  // ---------- la route ----------
  {
    const root = fs.mkdtempSync(path.join(scratch, 'health-vault-'));
    fs.writeFileSync(path.join(root, 'Idées.md'), '# Idées\n');
    const relays = fs.mkdtempSync(path.join(scratch, 'health-relays-'));
    fs.writeFileSync(path.join(relays, 'ecole.json'), JSON.stringify({ at: Date.now(), pc: 'PC', ok: true, detail: '' }));
    process.env.CORTEX_RELAY_DIR = relays;
    process.env.CORTEX_UPDATE_STATE = path.join(relays, 'absent.json');
    delete process.env.CORTEX_OWNER;
    require(repo + '/lib/ai-claude').status = async () => ({ installed: true, loggedIn: false });
    const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, fallbackPort: false, log: () => {} });
    const url = `http://127.0.0.1:${srv.port}/api/health`;
    try {
      let r = await fetch(url);
      assert.strictEqual(r.status, 200);
      let j = await r.json();
      assert.strictEqual(j.owner, false);
      assert.ok(!j.items.some((i) => i.scope === 'server'), 'sans CORTEX_OWNER : aucune ligne du serveur, même avec des signaux');
      process.env.CORTEX_OWNER = '1';
      j = await (await fetch(url)).json();
      assert.strictEqual(j.owner, true);
      assert.strictEqual(by(j.items, 'relay:ecole').level, 'ok', 'propriétaire : le relais');
      assert.ok(by(j.items, 'disk'), 'propriétaire : le disque');
      r = await fetch(url, { headers: { 'X-Cortex-Chat': 'c1' } });
      assert.strictEqual(r.status, 403, "refusé à l'assistant");

      // ---------- la page, dans Chromium : PC (sombre et clair) et téléphone ----------
      let pw = null;
      try { pw = require('playwright'); } catch { skip('Playwright absent'); }
      let chrome = null;
      if (pw) try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); }
      if (chrome) {
        try {
          const watch = (page, errors) => {
            page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
            page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
            page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !q.url().startsWith('data:')) errors.push('requête : ' + q.url()); });
          };
          for (const theme of ['dark', 'light']) {
            const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 }, deviceScaleFactor: 1 });
            await env.browserTrust(ctx, srv);
            await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
            const page = await ctx.newPage();
            const errors = [];
            watch(page, errors);
            await page.goto(srv.url + '/', { waitUntil: 'load' });
            await page.waitForFunction(() => typeof openHealth === 'function');
            await page.click('#actHealth');
            await page.waitForSelector('#healthModal:not(.hidden) .health-row');
            const rows = await page.$$eval('#healthList .health-row', (els) => els.map((e) => e.dataset.hid));
            const want = (await (await fetch(url)).json()).items.map((i) => i.id);
            assert.deepStrictEqual(rows.slice().sort(), want.slice().sort(), `${theme} : une ligne par élément de la route`);
            assert.ok(rows.includes('relay:ecole'), `${theme} : le relais du PC`);
            assert.ok((await page.textContent('#healthSummary')).length > 0, 'la phrase du haut');
            assert.ok(await page.isVisible('#actHealth .act-label'), 'le bouton porte un libellé');
            await page.click('#healthModal [data-close]');
            await page.waitForSelector('#healthModal.hidden', { state: 'attached' });
            assert.deepStrictEqual(errors, [], `${theme} : aucune erreur de la page`);
            await ctx.close();
          }
          const phone = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1 });
          await env.browserTrust(phone, srv);
          const m = await phone.newPage();
          const errors = [];
          watch(m, errors);
          await m.goto(srv.url + '/m.html', { waitUntil: 'load' });
          await m.click('#more');
          await m.click('#healthBtn');
          await m.waitForSelector('#healthBox:not([hidden]) .health-row');
          assert.ok(await m.isVisible('#healthList [data-hid="relay:ecole"]'), 'téléphone : le relais');
          await m.goBack();
          await m.waitForSelector('#healthBox[hidden]', { state: 'attached' });
          await m.goto(srv.url + '/m.html#sante', { waitUntil: 'load' });
          await m.waitForSelector('#healthBox:not([hidden]) .health-row');
          assert.deepStrictEqual(errors, [], 'téléphone : aucune erreur de la page');
          await phone.close();
        } finally { await chrome.close(); }
      }
    } finally {
      delete process.env.CORTEX_OWNER; delete process.env.CORTEX_RELAY_DIR; delete process.env.CORTEX_UPDATE_STATE;
      srv.close(); srv.server.closeAllConnections?.();
    }
  }

  console.log('test_health OK');
  process.exit(process.exitCode || 0); // le serveur d'essai garde des minuteries (synchro, OCR) : inutile de les attendre
})().catch((e) => { console.error(e); process.exit(1); });
