// The quick capture when the window of the application shows the Cortex of a server: what is asked and said
// (lib/capture-app.js, a fake server), a line sent twice written once (lib/once.js), then the capture page of a PC in
// Chromium writing on a real server.js in mode serveur: session ended, server out of reach, answer lost, Entrée twice,
// the home page of the server showing the line at once, nothing written on the PC.
'use strict';
/* global document, window -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { sendCapture, captureContext, SAY } = require(repo + '/lib/capture-app');
const { Once, KEEP } = require(repo + '/lib/once');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');
const ID1 = 'a'.repeat(32); const ID2 = 'b'.repeat(32);
const tasksOf = (dir) => { try { return fs.readFileSync(path.join(dir, 'Tâches.md'), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- [ ]')); } catch { return []; } };

(async () => {
  // ---------- once ----------
  {
    const dir = fs.mkdtempSync(path.join(scratch, 'once-'));
    let n = 0; const write = async () => ({ n: ++n });
    const o = new Once(dir);
    assert.deepStrictEqual(await o.run('/a', ID1, write), { n: 1 });
    assert.deepStrictEqual(await o.run('/a', ID1, write), { n: 1, again: true });
    assert.deepStrictEqual(await new Once(dir).run('/a', ID1, write), { n: 1, again: true }, 'le serveur a redémarré entre les deux');
    assert.deepStrictEqual(await o.run('/b', ID1, write), { n: 2 }, 'une autre route');
    assert.deepStrictEqual(await Promise.all([o.run('/a', ID2, write), o.run('/a', ID2, write)]), [{ n: 3 }, { n: 3, again: true }], 'deux demandes en même temps');
    for (const id of [undefined, 'x', 7, ID1 + 'a']) await o.run('/a', id, write);
    assert.strictEqual(n, 7, 'sans identifiant : comme avant');
    await assert.rejects(o.run('/a', 'c'.repeat(32), async () => { throw new Error('non'); }), /non/);
    assert.deepStrictEqual(await o.run('/a', 'c'.repeat(32), write), { n: 8 }, 'un échec se réessaie');
    assert.deepStrictEqual(await o.run('/a', ID1, write, Date.now() + KEEP + 1), { n: 9 }, 'oublié après 48 h');
    assert.deepStrictEqual(await new Once(null).run('/a', ID1, write), { n: 10 });
  }

  // ---------- what is asked, what is said ----------
  {
    const run = async (answers, line = {}) => {
      const asked = [];
      const r = await sendCapture({ kind: 'task', value: { title: 'Lait' }, id: ID1, ...line }, async (p, body) => { asked.push([p, body]); const a = answers[asked.length - 1]; if (!a) throw new Error('coupé'); return a; });
      return { r, asked };
    };
    const hello = { status: 200, json: { id: 'Journal/2026-12-22', exists: true, once: true } };
    const old = { status: 200, json: { id: 'Journal/2026-12-22', exists: true } };
    const done = { status: 200, json: { ok: true, task: { note: 'Tâches' } } };
    let x = await run([hello, done]);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(x.asked)), [['/api/capture', null], ['/api/tasks', { text: 'Lait', important: false, kind: 'task', once: ID1 }]]);
    assert.deepStrictEqual(x.r, { ok: true, out: done.json });
    assert.deepStrictEqual((await run([hello, done], { kind: 'note' })).asked[1], ['/api/capture', { text: 'Lait', once: ID1 }]);
    assert.deepStrictEqual((await run([hello, done], { kind: 'link', value: { url: 'https://a.fr' } })).asked[1], ['/api/read-later', { url: 'https://a.fr', once: ID1 }]);
    // an appointment, an expense: the same routes as the page; an answer lost, only the expense may be sent again
    const event = { kind: 'event', value: { title: 'Coiffeur', date: '2026-12-25', time: '15:30', calendar: { account: 'c1', calendar: 'Perso' } } };
    const spend = { kind: 'spend', value: { title: 'Café', amount: 2.5, date: '2026-12-22', category: 'Autre' } };
    x = await run([hello, { status: 200, json: { ok: true, title: 'Coiffeur' } }], event);
    assert.deepStrictEqual([x.r.ok, x.asked[1][0], x.asked[1][1].op, x.asked[1][1].accountId], [true, '/api/calendar/event', 'create', 'c1']);
    assert.strictEqual((await run([hello, null], event)).r.error, SAY.lostOld, 'un rendez-vous : on ne promet rien');
    x = await run([old, null], spend);
    assert.deepStrictEqual([x.asked[1][0], x.asked[1][1].id, x.r.error], ['/api/spending/add', ID1, SAY.lost]);
    assert.deepStrictEqual((await run([hello, { status: 409, json: { error: 'Ressemble.', maybe: [{ id: '7' }] } }], spend)).r, { ok: false, error: 'Ressemble.', maybe: [{ id: '7' }] });
    // what the box must know, read there; signed out or cut: a task is still possible, no calendar is said missing
    const about = await captureContext(async (p) => ({ status: 200, json: { '/api/calendar/favorite': { writable: [{ account: 'c1' }], chosen: { account: 'c1' } }, '/api/dashboard?days=1': { subjects: ['Maths'] }, '/api/spending/form': { account: { connected: false } } }[p] }));
    assert.deepStrictEqual([about.subjects, about.canEvent, about.canSpend], [['Maths'], true, false]);
    assert.strictEqual((await captureContext(async () => ({ status: 401, json: {} }))).canEvent, null);
    for (const [first, say] of [[null, SAY.offline], [{ status: 401, json: {} }, SAY.signin], [{ status: 502, json: null }, SAY.offline], [{ status: 200, json: null }, SAY.offline], [{ status: 429, json: { error: 'Attends.' } }, 'Attends.']]) {
      x = await run([first]);
      assert.deepStrictEqual([x.r, x.asked.length], [{ ok: false, error: say }, 1], 'rien n\'est envoyé');
    }
    assert.strictEqual((await run([hello, null])).r.error, SAY.lost);
    assert.strictEqual((await run([hello, { status: 502, json: null }])).r.error, SAY.lost);
    assert.strictEqual((await run([old, null])).r.error, SAY.lostOld, 'un serveur plus ancien ne reconnaît pas la ligne : on ne promet rien');
    assert.strictEqual((await run([{ status: 404, json: null }, done])).r.ok, true);
    assert.strictEqual((await run([old, done])).r.ok, true, 'un serveur plus ancien ajoute');
    assert.strictEqual((await run([hello, { status: 400, json: { error: 'Trop long.' } }])).r.error, 'Trop long.');
    assert.strictEqual((await run([hello, { status: 401, json: {} }])).r.error, SAY.signin);
    for (const bad of [{ kind: 'toString' }, { kind: '/api/note' }, { value: { title: '' } }, { value: { title: 'x'.repeat(13e3) } }, { value: 'Lait' }, { value: null }, { id: 'x' }, { ...event, value: { ...event.value, time: null } }, { ...event, value: { ...event.value, time: '9' } }, { ...spend, value: { ...spend.value, category: null } }]) { x = await run([hello, done], bad); assert.deepStrictEqual([x.r.ok, x.asked.length], [false, 0]); }
  }

  // ---------- electron/main.js and the preload (read as text) ----------
  const main = read('electron/main.js');
  assert.match(main, /ipcMain\.handle\('cortex:capture-save', async \(e, line\) => \{\n {2}if \(!fromCapture\(e\)\) return \{ ok: false[^\n]*\n {2}if \(!brainUrl\(\)\) return \{ here: true \};\n {2}const r = await sendCapture\(line \|\| \{\}, brainAsk\);/, 'la page de saisie seulement ; sans serveur, comme avant');
  assert.match(main, /'cortex:capture-about', async \(e\) => \{\n {2}if \(!fromCapture\(e\)\) return null;\n {2}if \(!brainUrl\(\)\) return \{ here: true \};/);
  assert.match(main, /!capWin\.isVisible\(\)\) notifyKept\(/, 'fenêtre rangée entre-temps : l\'échec est dit');
  assert.ok(!/X-Cortex-Chat/i.test(read('lib/capture-app.js')));

  // ---------- the page of a PC, a real server ----------
  let chrome;
  try { chrome = await require('playwright').chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('capture app : OK (navigateur sauté)'); process.exit(0);
  }
  const there = fs.mkdtempSync(path.join(scratch, 'serveur-')); const here = fs.mkdtempSync(path.join(scratch, 'pc-'));
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir: there, port: 0, log: () => {}, remote: true });
  const pc = await startServer({ vaultDir: here, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const far = { 'X-Forwarded-For': '100.64.0.7', Host: 'cortex.tailnet.ts.net' };
  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) });
  try {
    await post('/api/remote/password', { password: 'mot de passe du serveur' });
    let cookie = ''; let cut = ''; let wait = 0; let posts = 0; let server = true;
    const ask = async (p, body) => { // brainAsk of electron/main.js
      if (cut === 'all') throw new Error('coupé');
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (body !== undefined) posts++;
      const r = await fetch(base + p, body === undefined ? { headers: { ...far, Cookie: cookie } } : { method: 'POST', headers: { ...far, Cookie: cookie, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await r.json();
      if (cut === 'answer' && body !== undefined) { cut = ''; throw new Error('réponse perdue'); }
      return { status: r.status, json };
    };
    const ctx = await chrome.newContext({ viewport: { width: 640, height: 344 } });
    await require('./env').browserTrust(ctx, pc);
    const page = await ctx.newPage();
    const said = []; const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('testSave', (line) => (server ? sendCapture(line, ask) : { here: true }));
    await page.exposeFunction('testDone', (m) => { said.push(m); });
    await page.exposeFunction('testAbout', () => (server ? captureContext(ask) : { here: true }));
    await page.addInitScript(() => { window.cortexCapture = { about: () => window.testAbout(), save: (l) => window.testSave(l), done: (m) => window.testDone(m), close: () => {}, onOpen: (cb) => { window.testOpen = cb; } }; });
    await page.goto(`http://127.0.0.1:${pc.port}/capture.html`);
    const ok = () => page.waitForFunction(() => document.querySelector('#capDone').textContent).then(() => page.textContent('#capDone'));
    const why = () => page.waitForSelector('.c-add-note .c-say').then(() => page.textContent('.c-add-note'));
    const failed = async (say, text) => {
      assert.strictEqual(await why(), say);
      assert.strictEqual(await page.inputValue('#capInput'), text, 'le texte reste');
      const over = await page.evaluate(() => document.querySelector('[data-go]').getBoundingClientRect().bottom - window.innerHeight);
      assert.ok(over <= 0, 'le message tient dans la fenêtre : ' + over);
    };
    await page.fill('#capInput', 'Acheter du pain demain');
    await page.press('#capInput', 'Enter');
    await failed(SAY.signin, 'Acheter du pain demain');
    if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, 'capture-session.png') });
    await page.evaluate(() => window.testOpen());
    assert.strictEqual(await page.textContent('.c-add-note'), SAY.signin, 'rouverte : la raison est encore là');
    cookie = (await post('/api/auth/login', { password: 'mot de passe du serveur' }, far)).headers.get('set-cookie').split(';')[0];
    cut = 'all';
    await page.press('#capInput', 'Enter');
    await failed(SAY.offline, 'Acheter du pain demain');
    assert.strictEqual(posts, 0);
    // the home page of the server, open: the line shows by itself
    const [name, value] = cookie.split('=');
    const homeCtx = await chrome.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '100.64.0.7' } });
    await homeCtx.addCookies([{ name, value, url: base }]);
    const home = await homeCtx.newPage();
    await home.goto(base + '/');
    await home.waitForFunction(() => document.readyState === 'complete' && !document.querySelector('#sbLive')?.classList.contains('off'));
    // the answer lost after the line was written, then Entrée again: once
    cut = 'answer';
    await page.press('#capInput', 'Enter');
    await failed(SAY.lost, 'Acheter du pain demain');
    assert.strictEqual(tasksOf(there).length, 1, 'écrite, mais la réponse s\'est perdue');
    await page.press('#capInput', 'Enter');
    assert.match(await ok(), /^Déjà ajouté dans Tâches · demain$/);
    assert.strictEqual(tasksOf(there).length, 1);
    await home.waitForFunction(() => document.body.innerText.includes('Acheter du pain'), null, { timeout: 5000 });
    // the same words later are another line; Entrée twice, Échap meanwhile: once, the text not lost
    wait = 300;
    await page.fill('#capInput', 'Acheter du pain demain');
    await page.press('#capInput', 'Enter'); await page.press('#capInput', 'Enter'); await page.press('#capInput', 'Escape');
    assert.strictEqual(await page.inputValue('#capInput'), 'Acheter du pain demain', 'Échap pendant l\'envoi : gardé jusqu\'à la réponse');
    assert.match(await ok(), /^Ajouté dans Tâches/);
    assert.strictEqual(await page.inputValue('#capInput'), '');
    assert.strictEqual(tasksOf(there).length, 2);
    wait = 0;
    // a quick note
    await page.click('[data-k=note]');
    await page.fill('#capInput', 'Idée : un vélo');
    cut = 'answer'; await page.press('#capInput', 'Enter'); await failed(SAY.lost, 'Idée : un vélo');
    await page.press('#capInput', 'Enter');
    assert.match(await ok(), /^Note rapide déjà ajoutée au journal du jour/);
    const day = fs.readdirSync(path.join(there, 'Journal')).filter((f) => f.endsWith('.md'));
    assert.strictEqual(fs.readFileSync(path.join(there, 'Journal', day[0]), 'utf8').split('Idée : un vélo').length, 2, 'une seule ligne');
    assert.strictEqual(said.length, 3);
    assert.deepStrictEqual([tasksOf(here), fs.existsSync(path.join(here, 'Journal'))], [[], false], 'rien sur le PC');
    // no server for this folder of notes: this PC's own Cortex, as before
    server = false;
    await page.fill('#capInput', 'Ranger');
    await page.press('#capInput', 'Enter');
    await ok();
    assert.deepStrictEqual([tasksOf(here).length, tasksOf(there).length], [1, 2]);
    assert.strictEqual((await post('/api/capture', { text: 'x', once: ID2 }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'toujours refusée à l\'assistant');
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); await srv.close?.(); await pc.close?.(); }
  console.log('capture app : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
