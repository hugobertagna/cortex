// L'agenda « Cortex » (lib/own-calendar.js) : sans aucun agenda branché, un rendez-vous s'ajoute, se lit, se change,
// s'annule et survit à un redémarrage, sur le PC et le téléphone. Un vrai agenda branché prend sa place : plus rien n'y
// va, ce qu'il a reste là. Un fichier illisible n'est jamais remplacé. CORTEX_SHOTS = dossier des captures.
/* global document */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const own = require(repo + '/lib/own-calendar');
const actionsLib = require(repo + '/lib/actions');
const { dataDir } = require(repo + '/lib/items');

const at = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
const root = fs.mkdtempSync(path.join(scratch, 'agenda-'));
fs.writeFileSync(path.join(root, 'Alpha.md'), '# Alpha\n');
const dir = dataDir(root);

// ---------- où écrire : lui seulement quand il n'y a rien d'autre ----------
const cal = (...l) => actionsLib.writableCalendars([...l, own.ACCOUNT]).map((c) => c.account);
assert.deepStrictEqual(cal(), ['cortex']);
assert.deepStrictEqual(cal({ id: 'p', type: 'ics', label: 'Pronote' }), ['cortex'], 'un lien en lecture seule ne reçoit rien : Cortex garde');
assert.deepStrictEqual(cal({ id: 'i', type: 'caldav', label: 'iCloud' }), ['i']);
assert.deepStrictEqual(cal({ id: 'i', type: 'caldav', label: 'iCloud', error: 'mot de passe refusé' }), ['i'], 'un vrai agenda en panne : on le dit, on n\'écrit pas ailleurs en silence');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('agenda Cortex : page sautée, ' + why);
};
(async () => {
  const { startServer } = require(repo + '/server');
  const start = () => startServer({ vaultDir: root, port: 0, log: () => {} });
  let srv = await start();
  const call = async (p, body, headers = {}) => {
    const r = await fetch(srv.url + p, { method: body ? 'POST' : 'GET', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ...(await r.json()) };
  };
  const event = (b, h) => call('/api/calendar/event', b, h);
  const list = async () => (await call('/api/dashboard?days=7')).events;
  try {
    // ---------- ajouté, vu, changé, annulé ----------
    const fav = await call('/api/calendar/favorite');
    assert.deepStrictEqual([fav.chosen.account, fav.chosen.label], ['cortex', 'Cortex']);
    const made = await event({ op: 'create', title: 'Coiffeur', start: at(1, 15, 30), end: at(1, 16, 30), place: 'Rue Haute', accountId: 'cortex' });
    assert.strictEqual(made.status, 200, made.error);
    let [e] = await list();
    assert.deepStrictEqual([e.title, e.start, e.end, e.location, e.calendar, e.blocked, e.recurring], ['Coiffeur', at(1, 15, 30), at(1, 16, 30), 'Rue Haute', 'Cortex', null, false]);
    assert.deepStrictEqual(await fetch(srv.url + '/api/accounts', { headers: { 'X-Cortex': '1' } }).then((r) => r.json()), [], 'pas un compte branché');
    assert.strictEqual((await call('/api/dashboard?days=1')).calendars, 0);
    assert.strictEqual((await event({ op: 'update', event: e.id, start: at(2, 9) })).status, 200);
    [e] = await list();
    assert.deepStrictEqual([e.start, e.end], [at(2, 9), at(2, 10)], 'déplacé, sa durée gardée');
    assert.match((await event({ op: 'create', title: 'coiffeur', start: at(2, 9), end: at(2, 10), accountId: 'cortex' })).error, /Coiffeur/, 'jamais deux fois le même');
    const second = await event({ op: 'create', title: 'Dentiste', start: at(3, 9), end: at(3, 10), accountId: 'cortex' });
    assert.strictEqual((await list()).length, 2);
    assert.strictEqual((await event({ op: 'undo', undo: second.undo })).status, 200);
    assert.deepStrictEqual((await list()).map((x) => x.title), ['Coiffeur']);
    assert.strictEqual((await event({ op: 'create', title: 'X', start: at(1, 1), end: at(1, 2), accountId: 'cortex' }, { 'X-Cortex-Chat': 'c1' })).status, 403, 'refusé à l\'assistant');

    // ---------- « Annuler » d'une phrase dite à l'assistant : l'état exact, et jamais par-dessus un autre changement ----------
    const uid = JSON.parse(fs.readFileSync(own.fileOf(dir), 'utf8')).events[0].uid;
    const was = await srv.accounts.eventPeek('cortex', { uid });
    await srv.accounts.eventWrite('cortex', 'update', { uid, changes: { title: 'Coiffeur Léa' }, expect: was.print });
    await assert.rejects(srv.accounts.eventWrite('cortex', 'update', { uid, changes: { title: 'Autre' }, expect: was.print }), { code: 'changed' });
    await assert.rejects(srv.accounts.eventRestore('cortex', { uid }, { print: was.print, before: was.raw }), { code: 'changed' });
    const now = await srv.accounts.eventPeek('cortex', { uid });
    await srv.accounts.eventRestore('cortex', { uid }, { print: now.print, before: was.raw });
    assert.deepStrictEqual((await srv.accounts.eventPeek('cortex', { uid })).print, was.print);

    // ---------- un redémarrage, puis un vrai agenda ----------
    await srv.close();
    srv = await start();
    assert.deepStrictEqual((await list()).map((x) => x.title), ['Coiffeur'], 'encore là après un redémarrage');
    await srv.close();
    fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
    srv = await start();
    assert.deepStrictEqual((await call('/api/dashboard?days=7')).writable.map((c) => c.account), ['c1'], 'les suivants vont dans le vrai agenda');
    [e] = await list();
    assert.deepStrictEqual([e.title, e.blocked], ['Coiffeur', null], 'rien de perdu');
    assert.strictEqual((await event({ op: 'update', event: e.id, title: 'Coiffeur, 2e étage' })).status, 200, 'et il se change encore');
    assert.strictEqual((await event({ op: 'delete', event: (await list())[0].id })).status, 200);
    assert.deepStrictEqual(await list(), []);
    await srv.close();
    fs.unlinkSync(path.join(dir, 'accounts.json'));

    // ---------- un fichier abîmé : dit, jamais remplacé ----------
    fs.writeFileSync(own.fileOf(dir), '{"events": [{"uid"');
    srv = await start();
    assert.match((await event({ op: 'create', title: 'Kiné', start: at(1, 9), end: at(1, 10), accountId: 'cortex' })).error, /illisible/);
    assert.strictEqual(fs.readFileSync(own.fileOf(dir), 'utf8'), '{"events": [{"uid"');
    fs.unlinkSync(own.fileOf(dir));

    // ---------- la page : la phrase donnée en exemple marche, sur le PC et le téléphone ----------
    let pw; let chrome;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (err) { return skip(err.message.split('\n')[0]); }
    try {
      for (const kind of ['pc', 'phone']) {
        const ctx = await chrome.newContext({ ...(kind === 'phone' ? pw.devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), deviceScaleFactor: 1, colorScheme: kind === 'phone' ? 'dark' : 'light' });
        await env.browserTrust(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', (x) => errors.push(x.message));
        await page.goto(srv.url + (kind === 'phone' ? '/m.html' : '/'), { waitUntil: 'load' });
        if (kind === 'pc') await page.waitForSelector('#dashWeek [data-open-day]'); // la case connaît ses agendas
        const word = kind === 'phone' ? 'Kiné' : 'Coiffeur';
        if (kind === 'phone') { await page.click('#plus'); await page.fill('#addBox textarea', word + ' demain 15h30'); await page.click('#addBox [data-go]'); } else { await page.fill('#dashInput', word + ' demain 15h30'); await page.press('#dashInput', 'Enter'); }
        await page.waitForFunction((w) => [...document.querySelectorAll('#dashAdded, #dadded')].some((b) => b.innerText.includes(w) && b.innerText.includes('Cortex')), word).catch(async (x) => { throw new Error(`${kind}, à l'écran : ${await page.evaluate(() => document.body.innerText.slice(0, 1500))}\n${x.message}`); });
        if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `agenda-cortex-${kind}.png`) });
        assert.ok((await list()).some((x) => x.title === word));
        if (kind === 'pc') await page.waitForFunction((w) => document.querySelector('#dashWeek').innerText.includes(w), word);
        assert.deepStrictEqual(errors, []);
        await ctx.close();
      }
    } finally { await chrome.close(); }
    console.log('agenda Cortex : OK');
  } finally { await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
