// Le calendrier en grand (accueil du PC, public/big-calendar.js) : où va chaque chose dans une semaine (pur), puis la
// fenêtre dans Chromium : ouverte sur aujourd'hui, un an défilé sans remplir la page ni empiler les demandes, un séjour en
// barre, un jour chargé qui s'ouvre, un rendez-vous modifié par la fenêtre de l'accueil, un ajout sur le jour touché,
// le clavier, Échap, une petite fenêtre, un agenda relu. Faux agenda iCloud, données inventées. Sans Playwright ou sans
// navigateur, la partie écran est sautée (échec avec CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : un dossier pour les captures.
/* global document, window, requestAnimationFrame, innerWidth, innerHeight */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { browserTrust } = require('./env');
const { dataDir } = require(repo + '/lib/items');
const { layout, isBar } = require(repo + '/public/big-calendar');
const T = require(repo + '/public/task-parse');

// ---------- a week ----------
{
  const ev = (id, start = '2026-12-21T10:00:00', o = {}) => ({ id, title: id, start, end: null, ...o });
  const week = (o) => Array.from({ length: 7 }, (_, i) => ({ events: [], lines: [], tasks: [], ...o[i] }));
  const trip = ev('trip', '2026-12-21T00:00:00', { allDay: true });
  const day = ev('day', '2026-12-22T00:00:00', { allDay: true });
  assert.deepStrictEqual([isBar(trip), isBar(ev('a')), isBar(ev('late', '2026-12-21T22:00:00', { end: '2026-12-22T02:00:00' })), isBar(ev('camp', '2026-12-21T22:00:00', { end: '2026-12-23T02:00:00' }))], [true, false, false, true], 'an evening past midnight is a line, not a stay');
  let l = layout(week({ 0: { events: [trip], lines: [ev('a')] }, 1: { events: [trip, day], tasks: [{ text: 't' }] }, 2: { events: [trip] } }), 4);
  assert.deepStrictEqual(l.bars.map((b) => [b.e.id, b.col, b.span, b.lane]), [['trip', 0, 3, 0], ['day', 1, 1, 1]], 'one bar over its days');
  assert.deepStrictEqual(l.lines.map((x) => [x.x.id || x.x.text, x.col, x.lane]), [['a', 0, 1], ['t', 1, 2]], 'the lines under the bars');
  assert.deepStrictEqual(l.more, [0, 0, 0, 0, 0, 0, 0]);
  // full: nothing hidden; one more: the last place says how many are not shown, and nothing else is drawn there
  const many = (n) => Array.from({ length: n }, (_, i) => ev('e' + i));
  l = layout(week({ 3: { lines: many(4) } }), 4);
  assert.deepStrictEqual([l.lines.length, l.more[3]], [4, 0]);
  l = layout(week({ 3: { lines: many(6) } }), 4);
  assert.deepStrictEqual([l.lines.length, l.more[3]], [3, 3], '« + 3 »');
  // a stay on the last place of a day that is too full: counted in each of its days, never drawn under « + »
  const pile = [0, 1, 2].map((i) => ev('p' + i, '2026-12-21T00:00:00', { allDay: true }));
  const low = ev('low', '2026-12-21T00:00:00', { allDay: true });
  l = layout(week({ 0: { events: [...pile, low], lines: many(2) }, 1: { events: [...pile, low] } }), 4);
  for (let c = 0; c < 2; c++) {
    const shown = l.bars.filter((b) => b.col <= c && b.col + b.span > c).length + l.lines.filter((x) => x.col === c).length;
    assert.strictEqual(shown + l.more[c], c ? 4 : 6, 'everything is shown or counted');
    if (l.more[c]) assert.ok(![...l.bars.filter((b) => b.col <= c && b.col + b.span > c), ...l.lines.filter((x) => x.col === c)].some((x) => x.lane >= 3), 'the last place is for « + »');
  }
}

const must = process.env.CORTEX_TEST_BROWSER === '1';
const plus = (n) => T.ymd(T.addDays(new Date(), n));
const at = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'bigcal-'));
  fs.writeFileSync(path.join(vaultDir, 'Devoirs.md'), `# Devoirs\n\n## Maths\n- [ ] Contrôle sur les suites 📅 ${plus(4)}\n- [ ] Exercices 12 à 15 📅 ${plus(1)}\n`);
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  let agenda = [
    { uid: 'dentiste', start: at(2, 10), end: at(2, 11), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' },
    { uid: 'ski', start: at(3, 0), end: at(6, 0), allDay: true, summary: 'Séjour au ski', calendar: 'Perso' },
    ...['Petit-déjeuner', 'Course à pied', 'Réunion du club', 'Déjeuner chez Zoé', 'Piscine', 'Répétition', 'Cinéma', 'Dîner'].map((s, i) => ({ uid: 'plein' + i, start: at(8, 8 + i), end: at(8, 9 + i), summary: s, calendar: 'Perso' })),
  ];
  const weekly = ['Basket', 'Cours de piano', 'Courses', 'Yoga'];
  for (let n = -420; n <= 420; n++) if (n % 3 === 0 && ![3, 6].includes(n)) agenda.push({ uid: 'w' + n, start: at(n, 17), end: at(n, 18), summary: weekly[Math.abs(n / 3) % 4], calendar: 'Perso' });
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const wrote = [];
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar,
    syncCalDav: async () => ({ events: agenda, calendars: ['Perso'] }),
    calDavCreate: async (o) => {
      const g = (k) => { const [, y, mo, d, h, mi] = new RegExp(k + ':(\\d{4})(\\d\\d)(\\d\\d)T(\\d\\d)(\\d\\d)').exec(o.ics); return `${y}-${mo}-${d}T${h}:${mi}:00.000Z`; };
      const e = { uid: o.uid, start: g('DTSTART'), end: g('DTEND'), summary: /SUMMARY:(.*)\r/.exec(o.ics)[1], calendar: 'Perso' };
      wrote.push(['create', e.summary, e.start]);
      agenda = [...agenda, e];
    },
    calDavUpdate: async (o) => { wrote.push(['update', o.changes.title]); agenda = agenda.map((x) => (x.uid === o.uid ? { ...x, summary: o.changes.title } : x)); } };
  let chrome = null;
  try {
    let pw;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
      if (must) throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
      console.log('big-calendar: OK (navigateur sauté)');
      return;
    }
    const ctx = await chrome.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    await browserTrust(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    const asked = [];
    const sent = [];
    let under = 0; let most = 0;
    page.on('pageerror', (e) => errors.push(e.message));
    const isDays = (r) => r.url().includes('only=days');
    let lastRead = Date.now(); // of the agenda: an add makes the page read it again, twice and later
    page.on('request', (r) => { if (r.url().includes('/api/dashboard')) lastRead = Date.now(); if (isDays(r)) { asked.push(r.url()); most = Math.max(most, ++under); } if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname); });
    for (const k of ['requestfinished', 'requestfailed']) page.on(k, (r) => { if (isDays(r)) under--; });
    const shot = async (name) => { if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); };
    const cell = (day) => `#calModal [data-day="${day}"]`;
    const inCell = (day, text) => page.waitForFunction(([d, t]) => [...document.querySelectorAll('#calModal .bc-e')].some((x) => x.dataset.in === d && x.textContent.includes(t)), [day, text]);
    const focused = () => page.evaluate(() => document.activeElement.dataset.day || document.activeElement.id || document.activeElement.className);
    const isOpen = (sel) => page.$eval(sel, (e) => e.matches(':popover-open'));
    const month = (day) => { const s = T.fromYmd(day).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };

    await page.goto(srv.url + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#dashWeek [data-we]') && !document.querySelector('.c-enter'));

    await shot('calendrier-bouton');

    // ---------- opened on today ----------
    await page.click('#dashCalOpen');
    assert.strictEqual(await focused(), plus(0), 'on today');
    assert.ok(await page.$eval(cell(plus(0)), (c) => { const r = c.getBoundingClientRect(); const s = document.querySelector('.bc-scroll').getBoundingClientRect(); return c.classList.contains('today') && r.top >= s.top - 1 && r.bottom <= s.bottom; }), 'today in sight');
    assert.strictEqual(await page.textContent('#calModal .bc-title'), month(plus(0)), 'the month of today');
    await inCell(plus(2), 'Dentiste');
    assert.match(await page.$eval(`#calModal .bc-e[data-in="${plus(2)}"]`, (e) => e.textContent), /^10:00 Dentiste/, 'with its hour');
    await page.waitForFunction(() => !document.querySelector('#calModal .c-sk'));
    // the stay: one bar a week, over its three days
    const bars = await page.$$eval('#calModal .bc-e.bar', (l) => l.map((x) => ({ t: x.textContent, w: x.getBoundingClientRect().width / document.querySelector('.bc-d').getBoundingClientRect().width })));
    assert.ok(bars.length && bars.every((b) => b.t === 'Séjour au ski') && Math.round(bars.reduce((s, b) => s + b.w, 0)) === 3, 'three days: ' + JSON.stringify(bars));
    assert.ok(await page.$eval(`#calModal .todo[data-in="${plus(4)}"]`, (e) => e.textContent.includes('Contrôle') && Boolean(e.querySelector('.c-hl'))), 'a test, marked');
    assert.match(await page.getAttribute(cell(plus(2)), 'aria-label'), /1 rendez-vous/);
    await shot('calendrier-sombre');

    // ---------- a full day ----------
    const more = await page.$eval(`#calModal .more[data-in="${plus(8)}"]`, (e) => e.textContent);
    const drawn = await page.$$eval(`#calModal .bc-e[data-in="${plus(8)}"]:not(.more)`, (l) => l.length);
    assert.strictEqual(more, `+ ${8 - drawn}`);
    await page.click(`#calModal .more[data-in="${plus(8)}"]`);
    assert.strictEqual(await page.$$eval('#bcDay [data-ev]', (l) => l.length), 8, 'the whole day');
    await shot('calendrier-jour');
    await page.click('#bcDay [data-ev]:has-text("Dîner")');
    assert.deepStrictEqual([await isOpen('#bcDay'), await isOpen('#evPop'), await page.textContent('#evPopTitle')], [false, true, 'Dîner'], 'the window that already exists');
    // Escape: what is on top first, then the calendar; the focus on the day, then on the button
    await page.keyboard.press('Escape');
    assert.deepStrictEqual([await isOpen('#evPop'), await page.isVisible('#calModal'), await focused()], [false, true, plus(8)]);

    // ---------- changed from here, and read again ----------
    await page.click(`#calModal .bc-e[data-in="${plus(2)}"]`);
    await page.fill('#evPopName', 'Dentiste, contrôle annuel');
    await page.click('#evPopSave');
    await inCell(plus(2), 'Dentiste, contrôle annuel');
    assert.deepStrictEqual(wrote, [['update', 'Dentiste, contrôle annuel']]);

    // ---------- an empty day: the box of the page, on that day; nothing written before its words ----------
    sent.length = 0;
    const box = await page.$eval(cell(plus(7)), (c) => { const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - 8]; });
    await page.mouse.click(...box);
    await page.waitForSelector('#addModal:not(.hidden) #addInput');
    assert.strictEqual(await page.getAttribute('#addModal [data-k="event"]', 'aria-pressed'), 'true');
    const chip = T.fromYmd(plus(7)).toLocaleDateString('fr-FR', { day: 'numeric' });
    await page.waitForFunction((n) => document.querySelector('#addModal [data-f="date"]').textContent.includes(n), chip);
    assert.deepStrictEqual(sent.filter((p) => /calendar|tasks|capture/.test(p)), [], 'nothing written by the click');
    await page.keyboard.press('Escape');
    assert.deepStrictEqual([await page.isVisible('#addModal'), await page.isVisible('#calModal'), await focused()], [false, true, plus(7)]);
    await page.mouse.click(...box);
    await page.fill('#addInput', 'x');
    await page.fill('#addInput', ''); // started again: still that day
    await page.fill('#addInput', 'Coiffeur à 15h30');
    await page.waitForFunction(() => !document.querySelector('#addModal [data-f="calendar"]')?.classList.contains('miss'));
    await page.press('#addInput', 'Enter');
    await inCell(plus(7), 'Coiffeur');
    assert.strictEqual(wrote.length, 2);
    assert.strictEqual(new Date(wrote[1][2]).toISOString(), at(7, 15, 30));

    // ---------- the keyboard ----------
    await page.focus(cell(plus(0)));
    await page.keyboard.press('ArrowRight');
    assert.strictEqual(await focused(), plus(1));
    await page.keyboard.press('ArrowDown');
    assert.strictEqual(await focused(), plus(8));
    await page.keyboard.press('Enter');
    assert.ok(await isOpen('#bcDay'), 'Entrée opens the day');
    await page.keyboard.press('Escape');
    for (let i = 0; i < 12; i++) await page.keyboard.press('PageDown');
    const year = await focused();
    assert.strictEqual(year.slice(0, 4), String(Number(plus(8).slice(0, 4)) + 1), 'twelve months further');
    assert.ok(await page.$eval(cell(year), (c) => { const r = c.getBoundingClientRect(); const s = document.querySelector('.bc-scroll').getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; }), 'in sight');
    await page.click('#calModal .bc-today');
    await page.waitForSelector(cell(plus(0)));
    await page.waitForFunction((l) => l.includes(document.querySelector('.bc-title').textContent), [month(plus(0))]);

    // ---------- a year scrolled ----------
    while (under || Date.now() - lastRead < 3500) await new Promise((r) => { setTimeout(r, 100); });
    asked.length = 0; most = 0;
    const run = await page.evaluate(async () => {
      const s = document.querySelector('.bc-scroll');
      const h = document.querySelector('.bc-w').offsetHeight;
      let rows = 0; let slow = 0;
      for (let i = 0; i < 156; i++) { // a third of a week a frame
        const t = performance.now();
        s.scrollTop += h / 3;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        rows = Math.max(rows, document.querySelectorAll('.bc-w').length);
        slow = Math.max(slow, performance.now() - t);
      }
      return { rows, slow };
    });
    assert.ok(run.rows <= 11, `${run.rows} weeks in the page`); // seven at most touch the screen, two more on each side
    const blocks = asked.flatMap((u) => { const q = new URL(u).searchParams; return Array.from({ length: q.get('days') / 14 }, (_, i) => T.ymd(T.addDays(T.fromYmd(q.get('from')), i * 14))); });
    assert.ok(blocks.length > 5 && new Set(blocks).size === blocks.length, 'no day asked twice: ' + blocks.join(' '));
    assert.ok(blocks.length <= 26 + 4, `${blocks.length} fortnights for a year, and what is read ahead`);
    assert.ok(most <= 2, `${most} at the same time`);
    const far = await page.evaluate(() => { const l = [...document.querySelectorAll('.bc-w')]; return l[Math.floor(l.length / 2)].children[3].dataset.day; });
    assert.ok(far > plus(330), far);
    await page.waitForFunction(() => !document.querySelector('#calModal .c-sk') && document.querySelectorAll('#calModal .bc-e').length >= 10);
    assert.ok([month(far), month(T.ymd(T.addDays(T.fromYmd(far), 7))), month(T.ymd(T.addDays(T.fromYmd(far), -7)))].includes(await page.textContent('#calModal .bc-title')), 'the month being read');
    // back over what was read: nothing asked again
    asked.length = 0;
    await page.evaluate(async () => { const s = document.querySelector('.bc-scroll'); for (let i = 0; i < 10; i++) { s.scrollTop -= 600; await new Promise((r) => requestAnimationFrame(r)); } });
    assert.strictEqual(asked.length, 0, 'kept');

    // ---------- an agenda that changes ----------
    await page.click('#calModal .bc-today');
    agenda = agenda.map((e) => (e.uid === 'plein0' ? { ...e, summary: 'Brunch' } : e));
    await srv.accounts.sync('c1');
    await inCell(plus(8), 'Brunch');

    // ---------- light, and a small window ----------
    await page.evaluate(() => window.CortexTheme.set?.('light'));
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await shot('calendrier-clair');
    await page.setViewportSize({ width: 700, height: 560 });
    await page.waitForFunction(() => { const b = document.querySelector('.bc-box').getBoundingClientRect(); return b.right <= innerWidth && b.bottom <= innerHeight && document.querySelector('.bc-scroll').scrollWidth <= document.querySelector('.bc-scroll').clientWidth; });
    await page.waitForSelector(cell(plus(0)));
    await shot('calendrier-petit');
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.focus('#calModal .bc-close');
    await page.keyboard.press('Shift+Tab');
    assert.notStrictEqual(await focused(), 'dashCalOpen', 'Tab stays in the window');
    await page.keyboard.press('Escape');
    assert.deepStrictEqual([await page.isVisible('#calModal'), await focused(), await page.$$eval('.bc-w', (l) => l.length)], [false, 'dashCalOpen', 0]);
    assert.strictEqual(wrote.length, 2, 'nothing else written');
    assert.deepStrictEqual(errors, []);
    console.log(`big-calendar: OK (un an : ${run.rows} semaines dans la page, ${Math.round(run.slow)} ms au plus par image)`);
  } finally {
    await chrome?.close();
    await srv.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
