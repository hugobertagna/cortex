// Les flèches de « Les jours suivants » (accueil du PC) : la mémoire des jours (public/agenda-days.js : lue d'avance par
// paquets, deux demandes au plus, relue quand un agenda change), la route allégée (GET /api/dashboard?only=days), puis la
// page dans Chromium avec un serveur qui met 5 secondes à répondre : un clic montre les jours tout de suite et ne relit
// qu'eux. Agenda inventé. Sans Playwright ou sans navigateur, la partie écran est sautée (échec avec CORTEX_TEST_BROWSER=1).
/* global document, window */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { browserTrust } = require('./env');
const { dataDir } = require(repo + '/lib/items');
const Days = require(repo + '/public/agenda-days');
const T = require(repo + '/public/task-parse');

const plus = (n, day = new Date()) => T.ymd(T.addDays(day, n));
const tick = () => new Promise((r) => setImmediate(r));

async function memory() {
  // blocks of two weeks from a Monday, the same through a change of hour
  assert.strictEqual(T.fromYmd(Days.startOf(Days.blockOf('2026-12-24'))).getDay(), 1);
  assert.strictEqual(Days.blockOf(Days.startOf(7)), 7);
  assert.strictEqual(Days.blockOf(Days.startOf(-7)), -7);
  // the days of an event, in local time: one that ends at midnight is not on the day after
  const at = (d, h, m = 0) => new Date(2026, 2, d, h, m).toISOString();
  assert.deepStrictEqual(Days.cover({ start: at(28, 20), end: at(29, 0) }), ['2026-03-28', '2026-03-28']);
  assert.deepStrictEqual(Days.cover({ start: at(28, 0), end: at(31, 0), allDay: true }), ['2026-03-28', '2026-03-30'], 'the change of hour of 29 March');
  assert.deepStrictEqual(Days.cover({ start: at(28, 9) }), ['2026-03-28', '2026-03-28']);

  let clock = 0;
  const asked = [];
  const told = [];
  const D = Days.create({ now: () => clock, changed: (from, to) => told.push([from, to]), read: (from, count) => new Promise((resolve, reject) => asked.push({ from, count, resolve, reject })) });
  const first = Days.startOf(1000); // whatever block
  const day = (n) => T.ymd(T.addDays(T.fromYmd(first), n));
  const trip = { id: 't', title: 'Séjour', start: T.fromYmd(day(12)).toISOString(), end: T.fromYmd(day(16)).toISOString(), allDay: true };
  const answer = (a, more = {}) => a.resolve({ events: [trip], holidays: [{ date: day(3), name: 'Férié' }], ...more });

  assert.strictEqual(D.day(first).known, false);
  // held arrow: whatever is wanted, two readings under way at most, and what nobody wants any more never leaves
  for (let i = 0; i < 60; i++) D.want(day(i * 6), day(i * 6 + 17));
  assert.strictEqual(asked.length, 2, 'two at most');
  for (const a of asked.splice(0)) answer(a);
  await tick();
  const span = [day(59 * 6), day(59 * 6 + 17)];
  assert.ok(asked.length >= 1 && asked.length <= 2 && asked.every((a) => a.count <= 42), 'then only the last ones wanted');
  assert.ok(asked.some((a) => a.from <= span[1] && a.from >= day(59 * 6 - 14)), 'the days on screen');
  for (const a of asked.splice(0)) answer(a);
  await tick();
  assert.strictEqual(asked.length, 0);
  assert.ok(told.length >= 3, 'each arrival is told');
  D.want(...span);
  assert.strictEqual(asked.length, 0, 'read once');

  // an event over two blocks is in each of its days
  D.want(first, day(20));
  for (const a of asked.splice(0)) answer(a);
  await tick();
  assert.deepStrictEqual([11, 12, 13, 14, 15, 16].map((n) => D.day(day(n)).events.length), [0, 1, 1, 1, 1, 0]);
  assert.strictEqual(D.day(day(3)).holiday, 'Férié');
  assert.strictEqual(D.find('t').title, 'Séjour');
  assert.strictEqual(D.all().length, 1);

  // an agenda changed: still shown, read again; an answer asked before the change is read once more
  D.old();
  assert.strictEqual(D.day(day(12)).events.length, 1, 'what is read stays in sight');
  D.want(first, day(5));
  const before = asked.splice(0);
  assert.strictEqual(before.length, 1);
  D.old();
  answer(before[0], { events: [] });
  await tick();
  assert.strictEqual(asked.length, 1, 'asked before the change: read again');
  answer(asked.pop(), { events: [{ ...trip, title: 'Séjour déplacé' }] });
  await tick();
  assert.strictEqual(D.day(day(12)).events[0].title, 'Séjour déplacé');

  // moved four weeks later: its window opens on the new date, even with the old days not read again yet
  D.old();
  D.want(day(28), day(41));
  const moved = { ...trip, start: T.fromYmd(day(30)).toISOString(), end: null };
  for (const a of asked.splice(0)) answer(a, { events: [moved] });
  await tick();
  assert.strictEqual(D.find('t').start, moved.start);

  // the page is already reading these days: not asked twice; once it is over without them, asked
  D.old();
  const over = D.hold(first, 14);
  D.want(first, day(5));
  assert.strictEqual(asked.length, 0);
  over();
  assert.strictEqual(asked.length, 1);

  // a failure is told, never asked in a loop
  asked.pop().reject(new Error('x'));
  await tick();
  assert.strictEqual(D.day(first).failed, true);
  D.want(first, day(5));
  assert.strictEqual(asked.length, 0);
  clock += 6000;
  D.want(first, day(5));
  assert.strictEqual(asked.length, 1);
}

const must = process.env.CORTEX_TEST_BROWSER === '1';
(async () => {
  await memory();

  const vaultDir = fs.mkdtempSync(path.join(scratch, 'days-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), `# Note\n\n- [ ] Rendre le livre 📅 ${plus(9)}\n`);
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  const at = (n, h) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h).toISOString(); };
  // one appointment a day, over a year each way
  const events = [];
  for (let n = -400; n <= 400; n++) events.push({ uid: `u${n}`, start: at(n, 10), end: at(n, 11), summary: `Jour ${n}`, calendar: 'Perso' });
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events }));
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar, syncCalDav: async () => ({ events, count: events.length }) };
  let chrome = null;
  try {
    const light = await (await fetch(`${srv.url}/api/dashboard?only=days&from=${plus(20)}&days=14`, { headers: { 'X-Cortex': '1' } })).json();
    assert.deepStrictEqual(Object.keys(light).sort(), ['days', 'events', 'from', 'holidays'], 'the days, nothing else');
    assert.strictEqual(light.events.length, 14);
    assert.ok('blocked' in light.events[0], 'whether it may be changed from the page');

    let pw;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
      if (must) throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
      console.log('agenda-days: OK (navigateur sauté)');
      return;
    }
    const ctx = await chrome.newContext({ viewport: { width: 1440, height: 900 } });
    await browserTrust(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#dashWeek [data-we]'));

    // from now on Cortex takes 5 seconds to answer
    const asked = []; let under = 0; let most = 0;
    const SLOW_MS = 5000;
    await page.route('**/api/**', async (r) => {
      const u = new URL(r.request().url());
      const days = u.searchParams.get('only') === 'days';
      asked.push(u.pathname + u.search);
      if (days) most = Math.max(most, ++under);
      await new Promise((ok) => setTimeout(ok, SLOW_MS));
      if (days) under--;
      await r.continue().catch(() => {});
    });
    // the click and what is on screen right after it, in the same turn: nothing was waited for
    const press = (id, times = 1) => page.evaluate(([sel, n]) => {
      for (let i = 0; i < n; i++) document.querySelector(sel).click();
      return { days: [...document.querySelectorAll('#dashWeek .wd')].map((b) => b.dataset.openDay), text: [...document.querySelectorAll('#dashWeek .wd')].map((b) => [...b.querySelectorAll('.wi')].map((x) => x.textContent).join(' | ')), busy: document.querySelector('#dashWeek').hasAttribute('aria-busy') };
    }, [id, times]);
    const six = (n) => [0, 1, 2, 3, 4, 5].map((i) => plus(n + i));
    const next = await press('#dashNext');
    assert.deepStrictEqual(next.days, six(7));
    assert.ok(next.text.every((t, i) => t.includes(`Jour ${7 + i}`)) && !next.busy, 'the next page at once: ' + next.text);
    assert.ok(next.text[2].includes('Rendre le livre'), 'with its tasks');
    await press('#dashToday');
    const back = await press('#dashPrev');
    assert.deepStrictEqual(back.days, six(-5));
    assert.ok(back.text.every((t, i) => t.includes(`Jour ${i - 5}`)), 'the one before too');

    // thirty clicks in a row: the dates follow at once, the days come alone, two requests at a time, and only for days
    await press('#dashToday');
    asked.length = 0;
    const far = await press('#dashNext', 30);
    assert.deepStrictEqual([far.days, far.busy], [six(181), true], 'the dates at once, the rest waited for');
    await page.waitForFunction((t) => document.querySelector('#dashWeek').textContent.includes(t) && !document.querySelector('#dashWeek').hasAttribute('aria-busy'), 'Jour 186');
    const days = asked.filter((u) => u.startsWith('/api/dashboard?only=days&'));
    assert.ok(days.length >= 1 && days.length <= 5, 'thirty clicks, not thirty requests: ' + days);
    // what the page reads by itself at that moment (its health) is not the arrows'
    assert.deepStrictEqual(asked.filter((u) => /^\/api\/(dashboard\?from|weekly|calendar|spending|bank|tricount|subscriptions|expenses|groups)/.test(u)), [], 'the money, the box and the review are not read again');
    assert.ok(most <= 2, `${most} at the same time`);

    // the window of one of these days: the event is known
    await page.click('#dashWeek .wd');
    await page.click('#dashDayOpen .blk');
    await page.waitForFunction(() => document.querySelector('#evPop').matches(':popover-open') && document.querySelector('#evPopTitle').textContent === 'Jour 181');
    await page.keyboard.press('Escape');
    await page.click('[data-day-close]');

    // days that cannot be read say so, and are read again on demand
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    let down = true;
    await page.route('**/api/dashboard?only=days*', (r) => (down ? r.fulfill({ status: 500, json: { error: 'Disque illisible.' } }) : r.continue()));
    await press('#dashNext', 20);
    await page.waitForSelector('#dashWeek [data-days-retry]');
    assert.ok(await page.isVisible('#dashDay .c-now svg'), 'the rest of the page stays');
    down = false;
    await page.click('#dashWeek [data-days-retry]');
    await page.waitForFunction((t) => document.querySelector('#dashWeek').textContent.includes(t) && !document.querySelector('[data-days-retry]'), 'Jour 301');

    // an agenda that changes while other days are shown: they follow
    await page.evaluate(() => { window.firstBefore = document.querySelector('#dashWeek .wd').dataset.openDay; });
    const i = events.findIndex((e) => e.uid === 'u301');
    events[i] = { ...events[i], summary: 'Déplacé' };
    await srv.accounts.sync('c1');
    await page.waitForFunction(() => document.querySelector('#dashWeek').textContent.includes('Déplacé'));
    assert.strictEqual(await page.evaluate(() => document.querySelector('#dashWeek .wd').dataset.openDay === window.firstBefore), true, 'still the same days');
    assert.deepStrictEqual(errors, []);
    console.log('agenda-days: OK');
  } finally {
    await chrome?.close();
    await srv.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
