// La confirmation d'un ajout (public/added.js) : ce qu'elle dit (fonctions pures), « Annuler » d'un rendez-vous (POST
// /api/calendar/event, op undo : le même événement, une seule fois, jamais par l'assistant), le rappel annoncé, puis
// la case de l'accueil et celle de la vue Aujourd'hui du téléphone dans Chromium. Faux agenda iCloud, données inventées.
// Sans Playwright ou sans navigateur, la partie écran est sautée (échec avec CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : un
// dossier où garder les captures.
/* global document, getComputedStyle, remState, window */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { browserTrust } = require('./env');
const { dataDir } = require(repo + '/lib/items');
const A = require(repo + '/public/added');
const T = require(repo + '/public/task-parse');
const { eventReminder } = require(repo + '/lib/reminders');

// ---------- what is said ----------
const now = new Date(2026, 11, 22, 10, 0);
const ev = { title: 'Match', start: new Date(2026, 11, 26, 15, 30), end: new Date(2026, 11, 26, 16, 30), calendar: 'Perso' };
assert.deepStrictEqual(A.event({ ...ev, reminder: new Date(2026, 11, 26, 15, 15).toISOString() }, now), { head: 'Rendez-vous ajouté', title: 'Match', lines: ['samedi 26 décembre, 15:30\u00a0–\u00a016:30', 'Agenda « Perso »', 'Rappel à 15:15'] });
assert.deepStrictEqual(A.event(ev, now).lines, ['samedi 26 décembre, 15:30\u00a0–\u00a016:30', 'Agenda « Perso »'], 'no reminder: nothing said about it');
assert.strictEqual(A.event({ ...ev, start: new Date(2026, 11, 26, 0, 30), reminder: new Date(2026, 11, 25, 23, 30) }, now).lines[2], 'Rappel la veille à 23:30');
assert.deepStrictEqual([A.dayText('2026-12-22', now), A.dayText('2026-12-23', now), A.dayText('2027-01-04', now)], ["aujourd'hui, mardi 22 décembre", 'demain, mercredi 23 décembre', 'lundi 4 janvier 2027']);
assert.deepStrictEqual(A.task({ kind: 'devoir', text: 'DM', subject: 'Maths', due: '2026-12-24', noteTitle: 'Devoirs', important: true }, now), { head: 'Devoir ajouté', title: 'DM', lines: ['pour jeudi 24 décembre', 'Maths', 'important', 'Dans « Devoirs »'] });
assert.deepStrictEqual(A.task({ kind: 'task', text: 'Ranger', note: 'Tâches' }, now), { head: 'Tâche ajoutée', title: 'Ranger', lines: ['sans date', 'Dans « Tâches »'] });
const refused = Object.assign(new Error('Déjà là.'), { status: 400 });
assert.deepStrictEqual(A.failure(refused), { head: 'Pas ajouté', title: '', lines: ['Déjà là.'] });
for (const e of [Object.assign(new Error('x'), { status: 0 }), Object.assign(new Error('x'), { status: 502 }), Object.assign(new Error('x'), { status: 400, retry: true })]) assert.strictEqual(A.failure(e).head, 'Ajout non confirmé', 'an answer lost on the way: never « not added » for sure');
// the reminder announced is the one of dueReminders: on, not « aucun », its time still to come
const iso = { title: 'Match', start: ev.start.toISOString(), end: ev.end.toISOString() };
assert.strictEqual(eventReminder(iso, null, now), new Date(2026, 11, 26, 15, 15).toISOString(), 'even beyond 24 hours');
assert.strictEqual(eventReminder(iso, { before: 60 }, now), new Date(2026, 11, 26, 14, 30).toISOString());
for (const [raw, at] of [[{ on: false }, now], [{ before: 0 }, now], [null, new Date(2026, 11, 26, 15, 20)], [null, new Date(2026, 11, 26, 16, 0)]]) assert.strictEqual(eventReminder(iso, raw, at), null);

const must = process.env.CORTEX_TEST_BROWSER === '1';
(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'added-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n\n- [ ] Rendre le livre\n');
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  const at = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
  let agenda = [
    { uid: 'u1', start: at(1, 10), end: at(1, 11), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' },
    { uid: 'u2', start: at(3, 18), end: at(3, 19), summary: 'Basket', calendar: 'Perso' },
  ];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const cal = []; let deny = null; let slow = 0;
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar,
    syncCalDav: async () => { if (slow) await new Promise((r) => setTimeout(r, slow)); return { events: agenda, calendars: ['Perso'] }; },
    calDavCreate: async (o) => {
      if (deny) throw new Error(deny);
      cal.push(['create', o.uid]);
      const g = (k) => { const [, y, mo, d, h, mi] = new RegExp(k + ':(\\d{4})(\\d\\d)(\\d\\d)T(\\d\\d)(\\d\\d)').exec(o.ics); return `${y}-${mo}-${d}T${h}:${mi}:00.000Z`; };
      agenda = [...agenda, { uid: o.uid, start: g('DTSTART'), end: g('DTEND'), summary: /SUMMARY:(.*)\r/.exec(o.ics)[1], calendar: 'Perso' }];
    },
    calDavDelete: async (o) => { if (deny) throw new Error(deny); cal.push(['delete', o.uid]); agenda = agenda.filter((e) => e.uid !== o.uid); } };
  const post = async (body, headers = {}) => { const r = await fetch(srv.url + '/api/calendar/event', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  let chrome = null;
  try {
    // ---------- the route: « Annuler » takes away the event just created, once, and only it ----------
    const made = await post({ op: 'create', accountId: 'c1', title: 'Essai', start: at(2, 9), end: at(2, 10) });
    assert.deepStrictEqual([made.status, made.title, made.reminder], [200, 'Essai', at(2, 8, 45)]);
    assert.match(made.undo, /^[0-9a-f]{32}$/);
    assert.strictEqual((await post({ op: 'undo', undo: made.undo }, { 'X-Cortex-Chat': 'c' })).status, 403, 'never the assistant');
    for (const undo of [undefined, 'u1', cal[0][1]]) assert.strictEqual((await post({ op: 'undo', undo })).status, 404, 'only the id given at the creation');
    deny = 'Refusé par iCloud.';
    assert.match((await post({ op: 'undo', undo: made.undo })).error, /Refusé/);
    deny = null;
    assert.strictEqual((await post({ op: 'undo', undo: made.undo })).status, 200, 'a failed undo can be tried again');
    assert.deepStrictEqual(cal, [['create', cal[0][1]], ['delete', cal[0][1]]], 'the very event created');
    assert.strictEqual((await post({ op: 'undo', undo: made.undo })).status, 404, 'once');

    // ---------- in Chromium ----------
    let pw;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
      if (must) throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
      console.log('added: OK (navigateur sauté)');
      return;
    }
    const errors = [];
    const open = async (opts, url, clock) => {
      const ctx = await chrome.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
      await browserTrust(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (e) => errors.push(e.message));
      if (clock) await page.clock.install();
      await page.goto(srv.url + url, { waitUntil: 'load' });
      return page;
    };
    const shot = async (page, name) => { if (!process.env.CORTEX_SHOTS) return; await new Promise((r) => setTimeout(r, 600)); await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); };
    const said = (page, sel) => page.$eval(sel + ' [role="status"]', (e) => e.innerText.replace(/\s+/g, ' ').trim());
    const card = (page, state, text, sel = '#dashAdded') => page.waitForFunction(([s, st, t]) => { const b = document.querySelector(s); return b.dataset.state === st && b.classList.contains('show') && b.innerText.includes(t); }, [sel, state, text]);
    const add = async (page, text) => { await page.fill('#dashInput', text); await page.press('#dashInput', 'Enter'); };
    const ready = (page) => page.waitForFunction(() => document.querySelector('#dashWeek [data-we]') && !document.querySelector('#dash').classList.contains('c-enter'));

    const page = await open({ colorScheme: 'dark' }, '/');
    await ready(page);
    assert.strictEqual(await page.$eval('#dashAdded [role="status"]', (e) => getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && !e.querySelector('button')), true, 'the region is known before it speaks, without the buttons');
    // an appointment: said right under the box
    slow = 600;
    await add(page, 'Match amical demain 15h30');
    assert.strictEqual(await page.$eval('#dashInput', (i) => i.value), 'Match amical demain 15h30', 'the sentence stays until the answer');
    await card(page, 'ok', 'Rendez-vous ajouté');
    slow = 0;
    const tomorrow = A.dayText(T.ymd(T.addDays(new Date(), 1)));
    assert.strictEqual(await said(page, '#dashAdded'), `Rendez-vous ajouté Match amical ${tomorrow}, 15:30 – 16:30 · Agenda « ${await page.evaluate(() => fetch('/api/dashboard?days=1', { headers: { 'X-Cortex': '1' } }).then((r) => r.json()).then((d) => d.writable[0].label || d.writable[0].calendar))} » · Rappel à 15:15`);
    const box = await page.evaluate(() => { const c = document.querySelector('#dashAdded').getBoundingClientRect(); const b = document.querySelector('#dashAdd .c-add').getBoundingClientRect(); const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2); return { gap: c.top - b.bottom, on: Boolean(top.closest('#dashAdded')), val: document.querySelector('#dashInput').value, focus: document.activeElement.id }; });
    assert.ok(box.gap >= 0 && box.gap < 30 && box.on, 'right under the bar, over the tiles ' + JSON.stringify(box));
    assert.deepStrictEqual([box.val, box.focus], ['', 'dashInput'], 'the bar ready for the next one');
    assert.strictEqual(await page.isVisible('#dashAdd .c-add-got'), false, 'the panel out of the way');
    await page.waitForFunction(() => { const e = document.querySelector('#dashWeek .c-fresh'); return e?.dataset.we && e.textContent.includes('Match amical'); });
    await shot(page, 'pc-sombre-rendez-vous');
    // the very event goes away with « Annuler »
    const uid = cal.at(-1)[1];
    await page.click('#dashAdded .added-undo');
    await card(page, 'ok', 'Ajout annulé');
    assert.deepStrictEqual(cal.at(-1), ['delete', uid]);
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'dashInput', 'the focus is not lost with the button');
    await page.waitForFunction(() => !document.querySelector('#dashWeek').textContent.includes('Match amical'));

    // a homework: the panel comes back with the first word; its line is marked; undone, the note is as before
    await page.fill('#dashInput', 'D');
    assert.strictEqual(await page.isVisible('#dashAdd .c-add-got'), true);
    await add(page, 'DM de maths pour demain');
    await card(page, 'ok', 'Devoir ajouté');
    assert.match(await said(page, '#dashAdded'), new RegExp(`pour ${tomorrow} · Maths · Dans « `));
    await page.waitForFunction(() => /DM/.test(document.querySelector('#dashWeek .c-fresh')?.textContent));
    await shot(page, 'pc-sombre-devoir');
    const notes = () => fs.readdirSync(vaultDir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(vaultDir, f), 'utf8')).join('\n');
    assert.match(notes(), /- \[ \] DM/);
    await page.click('#dashAdded .added-undo');
    await card(page, 'ok', 'Ajout annulé');
    assert.doesNotMatch(notes(), /- \[ \] DM/);
    // changed meanwhile: not removed, and said
    await add(page, 'Appeler Zoé demain');
    await card(page, 'ok', 'Tâche ajoutée');
    await page.waitForFunction(() => [...document.querySelectorAll('#dashTasks .trow')].some((r) => /Appeler Zoé/.test(r.textContent)));
    await page.evaluate(() => [...document.querySelectorAll('#dashTasks .trow')].find((r) => /Appeler Zoé/.test(r.textContent)).querySelector('.tcheck').click());
    await page.waitForFunction(() => [...document.querySelectorAll('#dashTasks .trow.done')].some((r) => /Appeler Zoé/.test(r.textContent)));
    for (let i = 0; i < 100 && !/- \[x\] Appeler Zoé/.test(notes()); i++) await page.waitForTimeout(30);
    await page.click('#dashAdded .added-undo');
    await card(page, 'bad', 'Pas annulé');
    assert.match(notes(), /- \[x\] Appeler Zoé/, 'the task ticked meanwhile stays');
    assert.ok(await page.$eval('#dashAdded .added-undo', (b) => b.hidden));

    // a failure: another look, the text kept, there until something changes
    await page.waitForFunction(() => !document.querySelector('.fresh-add')); // les ajouts d'avant ne brillent plus
    deny = 'Cet agenda refuse les nouveaux événements.';
    await add(page, 'Dîner demain 20h');
    const note = (text) => page.waitForFunction((t) => document.querySelector('#dashAdd [role="alert"]')?.innerText.includes(t), text);
    await note('Pas ajouté');
    const bad = await page.evaluate(() => ({ val: document.querySelector('#dashInput').value, text: document.querySelector('#dashAdd [role="alert"]').innerText, card: document.querySelector('#dashAdded').classList.contains('show'), fresh: document.querySelectorAll('#dash .c-fresh').length }));
    assert.deepStrictEqual([bad.val, bad.card, bad.fresh], ['Dîner demain 20h', false, 0]);
    assert.match(bad.text, /Cet agenda refuse/);
    assert.doesNotMatch(bad.text, /[Rr]endez-vous ajouté/);
    await shot(page, 'pc-sombre-echec');
    deny = null;
    await page.press('#dashInput', 'End'); await page.keyboard.type('0');
    await page.waitForFunction(() => !document.querySelector('#dashAdd [role="alert"]').innerText.trim()); // gone once the text changes
    // the hour missing: said the same way, the field to fill under the cursor
    await page.fill('#dashInput', 'Coiffeur demain');
    await page.click('#dashAdd [data-k="event"]');
    await page.press('#dashInput', 'Enter');
    await note("Il manque l'heure");
    assert.strictEqual(await page.evaluate(() => document.activeElement.type), 'time');
    // Cortex does not answer: never « not added » for sure
    await page.fill('#dashInput', 'Lire demain');
    await page.click('#dashAdd [data-k="task"]');
    await page.route('**/api/tasks', (r) => r.abort());
    await page.press('#dashInput', 'Enter');
    await note('Ajout non confirmé');
    assert.strictEqual(await page.inputValue('#dashInput'), 'Lire demain');
    await page.unroute('**/api/tasks');
    // a title is text, never markup
    await add(page, '<img src=x onerror=alert(1)> **gras**');
    await card(page, 'ok', 'Tâche ajoutée');
    assert.strictEqual(await page.$$eval('#dashAdded img, #dashAdded strong', (l) => l.length), 0);
    // the page of a server in a plain browser shows no reminder: none is announced; reminders off: neither
    for (const set of [{ remote: true }, { remote: false, elsewhere: true }]) {
      await page.evaluate((s) => Object.assign(remState, { elsewhere: false }, s), set);
      await add(page, `Sortie ${set.remote ? 'une' : 'deux'} demain ${set.remote ? '12h' : '13h'}`);
      await card(page, 'ok', 'Sortie');
      assert.doesNotMatch(await said(page, '#dashAdded'), /Rappel/);
    }
    await page.context().close();

    // light, both panels open, reduced motion, the time that passes: still under the bar, whole, then gone by itself
    const calm = await open({ reducedMotion: 'reduce', viewport: { width: 1700, height: 900 } }, '/', true);
    await calm.evaluate(() => window.CortexTheme.set('light'));
    await ready(calm);
    await calm.click('#actAI').catch(() => {});
    await add(calm, 'Conseil de classe demain 17h');
    await card(calm, 'ok', 'Rendez-vous ajouté');
    const still = await calm.evaluate(() => { const b = document.querySelector('#dashAdded'); const r = b.getBoundingClientRect(); const h = document.querySelector('.home').getBoundingClientRect(); return { anim: getComputedStyle(b).animationName, tick: getComputedStyle(b.querySelector('path')).animationName, inside: r.left >= h.left && r.right <= h.right && r.bottom <= h.bottom, over: b.scrollWidth - b.clientWidth }; });
    assert.deepStrictEqual(still, { anim: 'none', tick: 'none', inside: true, over: 0 });
    await calm.clock.runFor(3000);
    await calm.waitForFunction(() => document.querySelector('#dashWeek .c-fresh'));
    assert.strictEqual(await calm.$eval('#dashWeek .c-fresh', (e) => getComputedStyle(e).animationName), 'none');
    await shot(calm, 'pc-clair-panneaux');
    await calm.hover('#dashAdded');
    await calm.clock.runFor(15000);
    await card(calm, 'ok', 'Rendez-vous ajouté'); // under the mouse, it waits
    assert.strictEqual(await calm.$$eval('#dash .c-fresh', (l) => l.length), 0, 'the mark is over');
    await calm.mouse.move(5, 5);
    await calm.clock.runFor(5000);
    assert.strictEqual(await calm.$eval('#dashAdded', (b) => b.classList.contains('show') || b.innerText.trim() !== ''), false, 'gone by itself');
    await calm.context().close();

    // ---------- the phone, view Aujourd'hui ----------
    const phone = await open({ ...pw.devices['iPhone 13'], colorScheme: 'light' }, '/m.html');
    await phone.click('#today');
    await phone.waitForSelector('#day .trow');
    await phone.click('#plus');
    await phone.fill('#addInput', 'Exposé d\'histoire pour demain');
    await phone.click('#addIn .c-add-got .main');
    await card(phone, 'ok', 'ajouté', '#dadded');
    assert.match(await said(phone, '#dadded'), new RegExp(tomorrow));
    await phone.waitForSelector('#day .fresh-add');
    const low = await phone.evaluate(() => ({ gap: document.querySelector('#tabs').getBoundingClientRect().top - document.querySelector('#dadded').getBoundingClientRect().bottom, undo: document.querySelector('#dadded .added-undo').offsetHeight, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    assert.ok(low.gap >= 0 && low.gap < 30 && low.undo >= 44 && low.wide <= 0, JSON.stringify(low));
    await shot(phone, 'telephone-clair');
    await phone.click('#dadded .added-undo');
    await card(phone, 'ok', 'Ajout annulé', '#dadded');
    assert.doesNotMatch(notes(), /Exposé/);
    await phone.route('**/api/tasks', (r) => r.abort());
    await phone.click('#plus');
    await phone.fill('#addInput', 'Ranger');
    await phone.click('#addIn .c-add-got .main');
    await phone.waitForSelector('#addIn .c-add-note .c-say'); // said in the sheet, the words kept
    assert.strictEqual(await phone.inputValue('#addInput'), 'Ranger');
    await phone.click('#addClose');
    await phone.click('#notesBtn');
    assert.strictEqual(await phone.$eval('#dadded', (b) => b.classList.contains('show')), false, 'it belongs to the view');
    assert.deepStrictEqual(errors, []);
    console.log('added: OK');
  } catch (err) { console.error(err); process.exitCode = 1; } finally {
    await chrome?.close().catch(() => {});
    srv.close(); srv.server.closeAllConnections?.();
    process.exit(process.exitCode || 0);
  }
})();
