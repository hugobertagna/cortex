// The reminders shown by the application when its window shows the Cortex of a server (lib/reminders-app.js): asked with
// a fake server and a fake clock (once per PC, never late, never on an old answer, a session that ended said once, an
// older server), then against a real server.js in mode serveur; how electron/main.js uses it (read as text).
'use strict';
/* global document, openPrefs, remState -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const A = require(repo + '/lib/reminders-app');
const R = require(repo + '/lib/reminders');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');
const MIN = 60e3;

// a PC: its clock, what the server answers, what is shown
function pc({ shown = new R.Shown(null), memory = {}, answer } = {}) {
  const w = { t: Date.now(), asked: [], shown: [], told: [], memory, answer, from: 'https://cortex.test' };
  w.app = new A.RemindersApp({
    ask: async (p, body) => { w.asked.push([p, body]); const r = await w.answer(p, body); if (r instanceof Error) throw r; return r; },
    claim: async (id) => shown.claim(id, w.t), show: (r) => w.shown.push(r), tell: (n) => w.told.push(n),
    memory: { get: () => w.memory, set: (x) => { w.memory = { ...w.memory, ...x }; } },
    origin: () => w.from, now: () => w.t, tz: () => 'America/Montreal',
  });
  w.run = async (ms) => { const end = w.t + ms; while (w.t < end) { w.t += 30e3; await w.app.tick(); } };
  return w;
}
// Réglages → Rappels of the server's page, in Chromium: set from the application, only read elsewhere
async function settingsPage(base, cookie) {
  let chrome;
  try { chrome = await require('playwright').chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('(navigateur sauté)'); return;
  }
  const open = async (more) => {
    const ctx = await chrome.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '100.64.0.7' }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 ' + more });
    const [name, value] = cookie.split('=');
    await ctx.addCookies([{ name, value, url: base }]);
    const p = await ctx.newPage();
    await p.goto(base + '/');
    await p.waitForFunction(() => typeof openPrefs === 'function' && document.readyState === 'complete');
    await p.evaluate(() => openPrefs('reminders'));
    await p.waitForFunction(() => document.querySelector('#remPerm')?.textContent);
    return p;
  };
  const look = (p) => p.evaluate(() => ({ off: document.querySelector('#remOn').disabled, at: document.querySelector('#remEveAt').disabled, text: document.querySelector('#remPerm').textContent, essai: document.querySelector('#remTry').classList.contains('hidden'), list: remState.list.length }));
  const setting = async () => (await (await fetch(base + '/api/reminders')).json()).settings;
  try {
    const app = await open('cortex/1.9.0 Electron/38.0.0 Safari/537.36 CortexRappels/1');
    const a = await look(app);
    assert.deepStrictEqual([a.off, a.at, a.essai], [false, false, true], 'réglables depuis l\'application');
    assert.match(a.text, /notifications de Windows/);
    await app.fill('#remEveAt', '19:05'); await app.dispatchEvent('#remEveAt', 'change');
    for (let i = 0; i < 50 && (await setting()).eveAt !== '19:05'; i++) await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual((await setting()).eveAt, '19:05');
    assert.strictEqual((await look(app)).list, 0, 'la page n\'en montre aucun elle-même');
    const old = await look(await open('cortex/1.9.0 Electron/38.0.0 Safari/537.36'));
    assert.strictEqual(old.off, true); assert.match(old.text, /Mets à jour l'application/);
    const web = await look(await open('Safari/537.36'));
    assert.strictEqual(web.off, true); assert.match(web.text, /un téléphone ne les reçoit pas/);
  } finally { await chrome.close(); }
}
const ok = (reminders, on = true) => ({ status: 200, json: { app: true, settings: { ...R.DEFAULTS, on }, reminders } });
const rem = (id, at, late = 10 * MIN, more = {}) => ({ id, at: new Date(at).toISOString(), until: new Date(at + late).toISOString(), title: 'Dentiste', body: '15:00', kind: 'event', target: { home: true }, ...more });
const E1 = 'ev:0123456789';

(async () => {
  // ---------- in time, once ----------
  {
    const w = pc(); const at = w.t + 12 * MIN;
    w.answer = () => ok([rem(E1, at)]);
    await w.app.tick();
    assert.match(w.asked[0][0], /^\/api\/reminders\?app=1&tz=America%2FMontreal$/, 'la zone de ce PC');
    await w.run(11 * MIN);
    assert.deepStrictEqual(w.shown, [], 'pas avant son heure');
    assert.ok(w.asked.length <= 12, 'une fois par minute au plus : ' + w.asked.length);
    await w.run(2 * MIN);
    assert.deepStrictEqual(w.shown.map((r) => [r.title, r.body, r.target]), [['Dentiste', '15:00', { home: true }]]);
    await w.run(30 * MIN);
    assert.strictEqual(w.shown.length, 1, 'une seule fois');
  }
  // the application started again, or this PC's own page: the same list of ids shown
  {
    const shown = new R.Shown(path.join(scratch, 'pc'));
    const a = pc({ shown }); a.answer = () => ok([rem(E1, a.t)]);
    await a.app.tick();
    const b = pc({ shown: new R.Shown(path.join(scratch, 'pc')) }); b.answer = () => ok([rem(E1, b.t)]);
    await b.app.tick();
    assert.deepStrictEqual([a.shown.length, b.shown.length], [1, 0], 'jamais deux fois sur ce PC, même après un redémarrage');
    const other = pc(); other.answer = () => ok([rem(E1, other.t)]);
    await other.app.tick();
    assert.strictEqual(other.shown.length, 1, 'un autre PC a les siens');
    // this PC's Cortex does not answer: shown rather than missed, once
    const c = pc(); c.app.claim = async () => { throw new Error('x'); }; c.answer = () => ok([rem(E1, c.t)]);
    await c.run(5 * MIN);
    assert.strictEqual(c.shown.length, 1);
  }

  // a time set for the minute that comes: shown at once, not at a later round
  {
    const w = pc(); let list = [];
    w.answer = () => ok(list);
    await w.app.tick(); list = [rem('eve:2026-12-07', w.t + MIN)];
    await w.run(2 * MIN);
    assert.strictEqual(w.shown.length, 1);
  }

  // ---------- asked again just before: nothing on an old answer ----------
  {
    const w = pc(); const at = w.t + 2 * MIN; let gone = false;
    w.answer = () => ok(gone ? [] : [rem(E1, at)]);
    await w.app.tick(); gone = true; // the appointment deleted, or « Me prévenir » off
    await w.run(10 * MIN);
    assert.deepStrictEqual(w.shown, []);
  }
  // no server at that moment: nothing, then shown when it answers, if still in time
  for (const [cut, n] of [[4 * MIN, 1], [15 * MIN, 0]]) {
    const w = pc(); const at = w.t + 2 * MIN; const back = at + cut;
    w.answer = () => (w.t >= at && w.t < back ? new Error('net::ERR_INTERNET_DISCONNECTED') : ok([rem(E1, at)]));
    await w.app.tick();
    await w.run(cut);
    assert.deepStrictEqual([w.shown.length, w.app.menu()], [0, { note: 'Rappels en pause : le serveur ne répond pas', open: false }]);
    await w.run(8 * MIN);
    assert.strictEqual(w.shown.length, n, n ? 'encore à l\'heure' : 'plus de 10 minutes : jamais');
    assert.deepStrictEqual(w.told, [], 'pas de réseau : dit par le menu seulement');
  }
  // the PC slept past it; the morning goes on until noon
  {
    const w = pc(); const at = w.t + 2 * MIN;
    w.answer = () => ok([rem(E1, at), rem('morning:2026-12-07', at, 240 * MIN, { title: 'Aujourd\'hui : 2 devoirs' })]);
    await w.app.tick(); w.t += 60 * MIN; await w.app.tick();
    assert.deepStrictEqual(w.shown.map((r) => r.id), ['morning:2026-12-07']);
  }

  // ---------- the session ended ----------
  {
    const w = pc({ memory: { on: true } }); let signed = true;
    w.answer = () => (signed ? ok([]) : { status: 401, json: { error: 'Connexion requise.' } });
    await w.app.tick(); signed = false;
    await w.run(9 * MIN);
    assert.deepStrictEqual(w.told, [], 'le serveur redémarre peut-être');
    await w.run(24 * 60 * MIN);
    assert.strictEqual(w.told.length, 1, 'dit une seule fois');
    assert.match(w.told[0].body, /reconnecte-toi/);
    assert.deepStrictEqual(w.app.menu(), { note: 'Rappels en pause : reconnecte-toi à Cortex…', open: true });
    const again = pc({ memory: w.memory }); again.answer = w.answer; await again.run(60 * MIN);
    assert.deepStrictEqual(again.told, [], 'pas redit au redémarrage');
    signed = true; await w.run(5 * MIN);
    assert.deepStrictEqual([w.app.menu(), w.memory.told], [{ on: true }, false]);
    signed = false; await w.run(30 * MIN);
    assert.strictEqual(w.told.length, 2, 'la fois suivante, oui');
    for (const memory of [{}, { on: false }]) { const n = pc({ memory }); n.answer = w.answer; await n.run(60 * MIN); assert.deepStrictEqual(n.told, [], 'jamais connecté, ou rappels coupés : rien'); }
  }

  // ---------- an older server, a server's answer that is not one ----------
  {
    const w = pc(); w.answer = () => ({ status: 200, json: { remote: true, settings: R.DEFAULTS, reminders: [] } });
    await w.run(10 * MIN);
    assert.deepStrictEqual([w.shown, w.told, w.app.menu()], [[], [], { note: 'Pas de rappels : le Cortex du serveur doit être mis à jour', open: false }]);
    for (const odd of [{ status: 200, json: null }, { status: 200, json: { app: true } }, { status: 500, json: {} }]) { w.answer = () => odd; await w.run(2 * MIN); assert.strictEqual(w.app.status, 'offline'); }
    assert.strictEqual(A.reminderOf({ ...rem(E1, 0), id: 'ev:<script>' }), null);
    for (const bad of [null, {}, { ...rem(E1, 0), at: 'x' }, { ...rem(E1, 0), title: ' ' }]) assert.strictEqual(A.reminderOf(bad), null);
    assert.deepStrictEqual(['x', { note: 3 }, { weekly: 'lundi' }, { url: 'https://a' }].map(A.targetOf), Array(4).fill({ home: true }));
    assert.deepStrictEqual([A.targetOf({ note: 'Devoirs' }), A.targetOf({ weekly: '2026-12-07' })], [{ note: 'Devoirs' }, { weekly: '2026-12-07' }]);
  }
  // the window for this PC's own Cortex: nothing asked; another server: started afresh
  {
    const w = pc(); w.from = null; w.answer = () => ok([]);
    await w.run(10 * MIN);
    assert.deepStrictEqual([w.asked.length, w.app.menu()], [0, null]);
    w.from = 'https://a.test'; await w.app.tick(); assert.strictEqual(w.asked.length, 1);
    w.from = 'https://b.test'; await w.app.tick(); assert.strictEqual(w.asked.length, 2);
  }

  // ---------- against a real server ----------
  {
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'rapp-'));
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
    const base = `http://127.0.0.1:${srv.port}`;
    const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
    const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) });
    try {
      await post('/api/remote/password', { password: 'mot de passe du serveur' });
      let cookie = '';
      const w = pc();
      w.answer = async (p, body) => {
        const r = await fetch(base + p, body === undefined ? { headers: { ...far, Cookie: cookie } } : { method: 'POST', headers: { ...far, Cookie: cookie, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: r.status, json: await r.json() };
      };
      await w.app.refresh();
      assert.strictEqual(w.app.status, 'signin');
      cookie = (await post('/api/auth/login', { password: 'mot de passe du serveur' }, far)).headers.get('set-cookie').split(';')[0];
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montreal', dateStyle: 'short' }).format(new Date(Date.now() + 864e5));
      await post('/api/tasks', { text: 'Contrôle de SVT', kind: 'devoir', subject: 'SVT', due: day });
      await w.app.refresh();
      assert.strictEqual(w.app.status, 'ok');
      assert.ok(w.app.list.length, 'la veille ou le matin du contrôle');
      await w.app.setOn(false);
      assert.deepStrictEqual([w.app.menu(), w.app.list], [{ on: false }, []]);
      assert.strictEqual((await (await fetch(base + '/api/reminders')).json()).settings.on, false, 'le réglage du serveur');
      await w.app.setOn(true);
      assert.ok(w.app.list.length);
      await settingsPage(base, cookie);
      w.answer = async () => ({ status: 403, json: { error: 'Non.' } });
      await assert.rejects(w.app.setOn(false), /Non\./);
      assert.deepStrictEqual(w.app.menu(), { on: true }, 'pas changé : la case dit vrai');
    } finally { await srv.close?.(); }
  }

  // ---------- electron/main.js, the page ----------
  const main = read('electron/main.js');
  const ask = main.slice(main.indexOf('async function brainAsk('), main.indexOf('const remApp = '));
  assert.ok(/credentials: 'include'/.test(ask) && /redirect: 'manual'/.test(ask) && /AbortSignal\.timeout/.test(ask), 'la session de la fenêtre, jamais suivie ailleurs');
  assert.ok(/const origin = brainUrl\(\);/.test(ask) && /origin \+ p/.test(ask), 'au serveur de ce dossier de notes seulement');
  assert.ok(!/X-Cortex-Chat/i.test(ask));
  assert.match(main, /setInterval\(\(\) => \{ if \(srv\) remApp\.tick\(\)/, 'toutes les 30 secondes, une fois le Cortex de ce PC prêt');
  assert.match(main, /setUserAgent\([^)]*\(\) \+ ' CortexRappels\/1'\)/, 'la page du serveur sait que cette appli montre les rappels');
  const preload = read('electron/preload.js');
  assert.ok(/const expose = local \? /.test(preload), 'aucun pont pour la page du serveur');
  const page = read('public/app/reminders.js');
  assert.ok(/CortexRappels\\\/1/.test(page));
  assert.ok(/remState\.list = remState\.remote \? \[\] : out\.reminders/.test(page), 'la page du serveur n\'en montre aucun elle-même');
  console.log('reminders app : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
