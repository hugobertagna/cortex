// Le calendrier des notes du jour (panneau Journal du PC, « Mois » du téléphone) : la grille d'un mois (février
// bissextile, un mois qui commence un dimanche, les changements d'heure de Paris), les notes du jour trouvées comme
// la page les nomme (Journal/AAAA-MM-JJ d'abord, puis une note AAAA-MM-JJ d'un autre dossier), les devoirs et
// contrôles comptés, fériés et vacances (GET /api/journal/month, permise à l'assistant), la création d'un autre jour
// (POST /api/daily : date vérifiée, refusée à l'assistant). Puis la page dans Chromium : clic, demande avant de
// créer, Ctrl+clic à côté, clavier, thèmes clair et sombre ; le téléphone (lecture seule). Faux agendas.
/* global document, window, openDaily, getComputedStyle, calState, renderJournal, state, sideState, CortexTheme -- dans page.evaluate, côté page */
process.env.TZ = 'Europe/Paris'; // the days below are those of a PC in France, whatever the machine running the tests
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');
const C = require(repo + '/public/journal-cal.js');

assert.strictEqual(new Date(2026, 11, 1).getTimezoneOffset(), -60, 'the time zone of Paris is applied');

// ---------- the grid of a month ----------
const flat = (m) => C.weeks(m).flat();
const consecutive = (m) => { const all = flat(m); for (let i = 1; i < all.length; i++) assert.strictEqual(all[i].date, C.addDays(all[i - 1].date, 1), `${m} : ${all[i].date}`); };
// February 2028: a leap year, the 1st a Tuesday
assert.strictEqual(C.daysIn('2028-02'), 29);
assert.strictEqual(C.daysIn('2027-02'), 28);
{
  const w = C.weeks('2028-02');
  assert.strictEqual(w.length, 5);
  assert.deepStrictEqual(w[0].map((c) => c.date), ['2028-01-31', '2028-02-01', '2028-02-02', '2028-02-03', '2028-02-04', '2028-02-05', '2028-02-06'], 'from Monday');
  assert.deepStrictEqual(w[4].map((c) => [c.day, c.out]), [[28, false], [29, false], [1, true], [2, true], [3, true], [4, true], [5, true]]);
  assert.strictEqual(flat('2028-02').filter((c) => !c.out).length, 29);
  consecutive('2028-02');
}
// a month that begins on a Sunday (November 2026): six weeks, the first one ends on the 1st
{
  const w = C.weeks('2026-11');
  assert.strictEqual(w.length, 6);
  assert.deepStrictEqual(w[0].map((c) => c.day), [26, 27, 28, 29, 30, 31, 1]);
  assert.deepStrictEqual(w[5].map((c) => c.date), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  consecutive('2026-11');
}
// February 2027 begins on a Monday and has 28 days: four weeks, nothing faded
assert.strictEqual(C.weeks('2027-02').length, 4);
assert.ok(flat('2027-02').every((c) => !c.out));
// the changes of time in Paris (29 March and 25 October 2026, 28 March 2027): no day lost nor repeated
for (const m of ['2026-03', '2026-10', '2027-03']) {
  consecutive(m);
  assert.strictEqual(flat(m).filter((c) => !c.out).length, C.daysIn(m));
}
assert.deepStrictEqual(flat('2026-03').filter((c) => c.date >= '2026-03-28' && c.date <= '2026-03-30').map((c) => c.day), [28, 29, 30]);
assert.deepStrictEqual(flat('2026-10').filter((c) => c.date >= '2026-10-24' && c.date <= '2026-10-26').map((c) => c.day), [24, 25, 26]);
// months and days: what exists, of a sensible year
assert.strictEqual(C.shiftMonth('2026-12', 1), '2027-01');
assert.strictEqual(C.shiftMonth('2027-01', -1), '2026-12');
assert.strictEqual(C.shiftMonth('2026-03', 0), '2026-03');
assert.strictEqual(C.monthLabel('2026-12'), 'décembre 2026');
assert.strictEqual(C.dayName('2026-12-08'), 'mardi 8 décembre');
assert.deepStrictEqual(['2026-12', '1900-01', '2199-12'].map(C.isMonth), [true, true, true]);
assert.deepStrictEqual(['2026-13', '2026-00', '1899-12', '2200-01', '26-12', '2026-1', '', null, '2026-12-01'].map(C.isMonth), Array(9).fill(false));
assert.deepStrictEqual(['2028-02-29', '2026-12-31', '1900-01-01'].map(C.isDay), [true, true, true]);
assert.deepStrictEqual(['2027-02-29', '2026-02-30', '2026-04-31', '0001-01-01', '9999-12-31', '2026-12-8', '08/12/2026', '2026-12-08T00:00', ' 2026-12-08'].map(C.isDay), Array(9).fill(false));
// the keyboard: a day, a week, the week's ends, a month (the same day, or the last of a shorter month)
assert.deepStrictEqual(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter'].map((k) => C.keyMove('2026-12-31', k)),
  ['2026-12-30', '2027-01-01', '2026-12-24', '2027-01-07', '2026-12-28', '2027-01-03', '2026-11-30', '2027-01-31', null]);
assert.strictEqual(C.keyMove('2028-01-31', 'PageDown'), '2028-02-29');
assert.strictEqual(C.keyMove('2026-03-29', 'ArrowRight'), '2026-03-30', 'across the change of time');
// what a day says, its dot
assert.strictEqual(C.summary({ devoirs: 3, controles: 1, note: 'Journal/2026-12-08', words: 240 }), '3 devoirs · 1 contrôle · note de 240 mots');
assert.strictEqual(C.summary({ ferie: 'Noël', devoirs: 1, note: 'x', words: 1 }), 'férié (Noël) · 1 devoir · note de 1 mot');
assert.strictEqual(C.summary({ vacances: true, controles: 2, events: 1, activity: 3 }), 'vacances · 2 contrôles · 1 événement · 3 notes modifiées');
assert.strictEqual(C.dayLabel('2026-12-09', {}), 'mercredi 9 décembre · pas de note du jour');
assert.deepStrictEqual([0, 5, 99, 100, 399, 400, 5000].map(C.dotSize), [1, 1, 1, 2, 2, 3, 3]);
// the HTML: one button per day, the label escaped, the Tab key on one day only
{
  const html = C.gridHtml({ month: '2026-12', days: { '2026-12-08': { note: 'Journal/2026-12-08', words: 450, devoirs: 1, controles: 1 }, '2026-12-25': { ferie: 'Noël <b>' } }, today: '2026-12-08', sel: '2026-12-10' });
  assert.strictEqual((html.match(/<button /g) || []).length, 35);
  assert.strictEqual((html.match(/tabindex="0"/g) || []).length, 1);
  assert.match(html, /class="today has-note w3" data-day="2026-12-08" tabindex="-1" aria-current="date" title="mardi 8 décembre · 1 devoir · 1 contrôle · note de 450 mots"/);
  assert.match(html, /<span class="mks"><i class="mk hw"><\/i><i class="mk ex"><\/i><\/span>/);
  assert.match(html, /class="sel" data-day="2026-12-10" tabindex="0"/, 'the selected day takes the Tab key');
  assert.match(html, /class="off" data-day="2026-12-25"[^>]*title="vendredi 25 décembre · férié \(Noël &lt;b&gt;\)"/);
  assert.ok(!/<b>/.test(html));
}

// ---------- a vault, fake calendars, the server ----------
const pad = (n) => String(n).padStart(2, '0');
const icsDay = (s) => s.replace(/-/g, '');
const cal = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//FR\r\n${body}END:VCALENDAR\r\n`;
const allDay = (uid, from, to, summary) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${icsDay(from)}\r\nDTEND;VALUE=DATE:${icsDay(to)}\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\n`;
const timed = (uid, day, h, summary) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${icsDay(day)}T${pad(h)}0000\r\nDTEND:${icsDay(day)}T${pad(h + 1)}0000\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\n`;
const ZONE = cal(allDay('noel', '2026-12-19', '2027-01-04', 'Vacances de Noël'));
const PERSO = cal(timed('svt', '2026-12-15', 8, 'Contrôle de SVT') + timed('dent', '2026-12-16', 14, 'Dentiste'));
const asked = [];
const fake = http.createServer((req, res) => {
  asked.push(req.url);
  const body = req.url === '/zones/C.ics' ? ZONE : req.url === '/perso.ics' ? PERSO : null;
  res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/calendar' });
  res.end(body || 'introuvable');
});

const root = fs.mkdtempSync(path.join(scratch, 'journal-cal-'));
const vaultDir = path.join(root, 'vault');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
const w = (name, text) => { fs.mkdirSync(path.dirname(path.join(vaultDir, name)), { recursive: true }); fs.writeFileSync(path.join(vaultDir, name), text); };
w('Journal/2026-12-01.md', '# 2026-12-01\n\n' + 'mot '.repeat(450) + '\n');
w('Journal/2026-12-08.md', '# 2026-12-08\n\nUne journée.\n');
w('Carnet/2026-12-03.md', '# Un jour à part\n\ndans un autre dossier\n'); // e.g. an Obsidian vault: still a daily note
w('Carnet/2026-12-05.md', '# Doublon\n');
w('Journal/2026-12-05.md', '# 2026-12-05\n'); // the one of Cortex first
w('Carnet/2026-12-32.md', '# pas un jour\n');
w('_templates/2026-12-04.md', '# un modèle\n');
w('_templates/Journal.md', '# Journal du {{date}}\n\n## Humeur\n\n');
w('Hubs/2026-12-06.md', '# une page de Cortex\n');
w('Devoirs.md', ['# Devoirs', '', '## Maths', '',
  '- [ ] Exercices 12 et 13 📅 2026-12-10',
  '- [ ] DS de maths 📅 2026-12-11',
  '- [x] DM rendu ✅ 2026-12-02 📅 2026-12-10', '',
  '## Anglais', '', '- [ ] Rédaction 📅 2026-12-10',
  '- [ ] Vocabulaire 📅 2027-01-05', ''].join('\n'));
w('Tâches.md', '# Tâches\n\n- [ ] Appeler mamie 📅 2026-12-10\n'); // a task, not homework

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return true; }
  console.log('journal calendar: navigateur sauté : ' + why);
  return true;
};

(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  process.env.CORTEX_HOLIDAYS_BASE = base + '/zones';
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const api = async (p, method = 'GET', body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    return { status: r.status, ...j };
  };
  const until = async (fn, what) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error('attendu : ' + what); };
  let chrome = null;
  try {
    assert.strictEqual((await api('/api/accounts', 'POST', { type: 'ics', zone: 'C' })).status, 200);
    assert.strictEqual((await api('/api/accounts', 'POST', { type: 'ics', url: base + '/perso.ics', label: 'Perso' })).status, 200);
    await until(async () => (await api('/api/agenda?from=2026-12-01&to=2026-12-31')).status === 200 && asked.includes('/perso.ics') && asked.includes('/zones/C.ics'), 'the calendars read');

    // ---------- GET /api/journal/month ----------
    const month = await until(async () => { const r = await api('/api/journal/month?month=2026-12'); return r.days['2026-12-15'].controles && r.days['2026-12-21'].vacances ? r : null; }, 'the agenda in the month');
    assert.strictEqual(month.month, '2026-12');
    assert.strictEqual(Object.keys(month.days).length, 31, 'every day of the month, and only them');
    const d = month.days;
    assert.deepStrictEqual([d['2026-12-01'].note, d['2026-12-01'].words > 400], ['Journal/2026-12-01', true]);
    assert.deepStrictEqual([d['2026-12-03'].note, d['2026-12-05'].note, d['2026-12-08'].note], ['Carnet/2026-12-03', 'Journal/2026-12-05', 'Journal/2026-12-08']);
    assert.deepStrictEqual([d['2026-12-04'].note, d['2026-12-06'].note, d['2026-12-02'].note], [null, null, null], 'never a template nor a page of Cortex');
    assert.strictEqual(d['2026-12-08'].words, 4);
    // homework due that day, not ticked, the test apart; a plain task is no homework
    assert.deepStrictEqual([d['2026-12-10'].devoirs, d['2026-12-10'].controles], [2, 0]);
    assert.deepStrictEqual([d['2026-12-11'].devoirs, d['2026-12-11'].controles], [0, 1], 'the DS is a test, counted once');
    assert.deepStrictEqual([d['2026-12-15'].controles, d['2026-12-16'].controles], [1, 0], 'a test of the agenda, not the dentist');
    assert.strictEqual(d['2026-12-25'].ferie, 'Noël');
    assert.deepStrictEqual(['2026-12-18', '2026-12-19', '2026-12-31'].map((k) => Boolean(d[k].vacances)), [false, true, true]);
    const jan = await api('/api/journal/month?month=2027-01');
    assert.deepStrictEqual([jan.days['2027-01-01'].ferie, jan.days['2027-01-03'].vacances, Boolean(jan.days['2027-01-04'].vacances), jan.days['2027-01-05'].devoirs], ["Jour de l'An", true, false, 1], 'the last day of the holidays is the 3rd');
    // this month when none is given; a month that does not exist; the assistant reads it too
    assert.strictEqual((await api('/api/journal/month')).month, C.monthOf(new Date()));
    for (const bad of ['2026-13', '2026-1', 'x', '1800-01']) assert.deepStrictEqual([(await api('/api/journal/month?month=' + bad)).status], [400], bad);
    assert.strictEqual((await api('/api/journal/month?month=2026-12', 'GET', null, { 'X-Cortex-Chat': 'c1' })).status, 200, 'a reading the assistant may do');

    // ---------- POST /api/daily: another day, checked; never the assistant ----------
    const file = (day) => path.join(vaultDir, 'Journal', day + '.md');
    const chat = await api('/api/daily', 'POST', { date: '2026-12-12' }, { 'X-Cortex-Chat': 'c1' });
    assert.deepStrictEqual([chat.status, chat.error], [403, "L'assistant ne crée pas de note du jour : il propose une note sur une carte."]);
    assert.ok(!fs.existsSync(file('2026-12-12')));
    for (const bad of ['2026-02-30', '2027-02-29', '08/12/2026', '0001-01-01', '9999-12-31', '2026-12-12/../../x', 12, null]) {
      const r = await api('/api/daily', 'POST', { date: bad });
      assert.deepStrictEqual([r.status, r.error], [400, 'Date invalide : un jour qui existe, au format AAAA-MM-JJ.'], String(bad));
    }
    assert.deepStrictEqual(fs.readdirSync(path.join(vaultDir, 'Journal')).sort(), ['2026-12-01.md', '2026-12-05.md', '2026-12-08.md'], 'nothing written by a refusal');
    assert.deepStrictEqual(await api('/api/daily', 'POST', { date: '2028-02-29' }), { status: 200, ok: true, id: 'Journal/2028-02-29' });
    assert.strictEqual(fs.readFileSync(file('2028-02-29'), 'utf8'), '# Journal du 2028-02-29\n\n## Humeur\n\n', 'the template of « Journal du jour », at that date');
    const before = fs.readFileSync(file('2026-12-08'), 'utf8');
    assert.deepStrictEqual(await api('/api/daily', 'POST', { date: '2026-12-08' }), { status: 200, ok: true, id: 'Journal/2026-12-08' });
    assert.strictEqual(fs.readFileSync(file('2026-12-08'), 'utf8'), before, 'an existing note kept as it is');
    fs.unlinkSync(file('2028-02-29'));

    // ---------- the page, in Chromium ----------
    let pw;
    try { pw = require('./browser'); } catch { skip('Playwright absent'); return; }
    try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); return; }
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 }, deviceScaleFactor: 1 });
    await browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
    // the page's clock: a day of December 2026 that no click below touches. « Today » acts differently from another day
    // (its note is created without asking): on the real clock, the suite failed on 14 and 22 December
    const DAY = new Date(2026, 11, 9, 10);
    await ctx.clock.setFixedTime(DAY);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
    page.on('request', (r) => { if (!r.url().startsWith(srv.url) && !r.url().startsWith('data:')) errors.push('requête : ' + r.url()); });
    await page.goto(srv.url + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof renderJournal === 'function' && state.notes.length > 0);
    await page.click('#actNotes');
    await page.click('#sideTabs [data-side="journal"]');
    await page.evaluate(() => { calState.month = '2026-12'; calState.sel = '2026-12-08'; renderJournal(); });
    await page.waitForSelector('#calGrid [data-day="2026-12-15"] .mk.ex');
    const cell = (day) => page.$eval(`#calGrid [data-day="${day}"]`, (b) => ({ cls: b.className, label: b.getAttribute('aria-label'), marks: [...b.querySelectorAll('.mk')].map((i) => i.className) }));
    assert.strictEqual(await page.textContent('#calMonth'), 'décembre 2026');
    assert.match((await cell('2026-12-01')).cls, /\bhas-note w3\b/);
    assert.match((await cell('2026-12-08')).cls, /\bhas-note w1\b/);
    assert.match((await cell('2026-12-03')).cls, /\bhas-note\b/);
    const c10 = await cell('2026-12-10');
    assert.deepStrictEqual(c10.marks, ['mk hw']);
    assert.match(c10.label, /^jeudi 10 décembre · 2 devoirs( · \d+ notes? modifiées?)?$/);
    assert.match((await cell('2026-12-11')).label, /^vendredi 11 décembre · 1 contrôle/);
    assert.match((await cell('2026-12-15')).label, /^mardi 15 décembre · 1 contrôle · 1 événement/);
    assert.match((await cell('2026-12-25')).cls, /\boff\b/);
    assert.match((await cell('2026-12-21')).cls, /\bvac\b/);
    assert.match((await cell('2026-11-30')).cls, /\bout\b/);
    const shot = (name) => page.screenshot({ path: path.join(scratch, `journal-cal-${name}.png`), clip: { x: 0, y: 0, width: 420, height: 560 } });
    await shot('sombre');

    // a click on a day with a note opens it
    await page.click('#calGrid [data-day="2026-12-08"]');
    await page.waitForFunction(() => state.current?.id === 'Journal/2026-12-08');
    // a day without a note: asked first, nothing written before « Créer »
    await page.click('#calGrid [data-day="2026-12-14"]');
    await page.waitForSelector('#calAsk:not(.hidden)');
    assert.match(await page.textContent('#calAskText'), /^(Créer|Préparer) la note du 14 décembre( 2026)? \?$/);
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'calAskYes');
    await shot('demande');
    assert.ok(!fs.existsSync(file('2026-12-14')), 'never created without the click');
    await page.click('#calAskNo');
    await page.waitForSelector('#calAsk.hidden', { state: 'attached' });
    assert.ok(!fs.existsSync(file('2026-12-14')));
    // Échap closes it too
    await page.click('#calGrid [data-day="2026-12-14"]');
    await page.waitForSelector('#calAsk:not(.hidden)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#calAsk.hidden', { state: 'attached' });
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.day), '2026-12-14', 'back on the day');
    assert.ok(!fs.existsSync(file('2026-12-14')));
    // hovering creates nothing; « Créer » does, with the content of « Journal du jour »
    await page.hover('#calGrid [data-day="2026-12-17"]');
    await page.click('#calGrid [data-day="2026-12-14"]');
    await page.click('#calAskYes');
    await page.waitForFunction(() => state.current?.id === 'Journal/2026-12-14');
    assert.strictEqual(fs.readFileSync(file('2026-12-14'), 'utf8'), '# Journal du 2026-12-14\n\n## Humeur\n\n');
    assert.ok(!fs.existsSync(file('2026-12-17')));
    await page.waitForFunction(() => /\bhas-note\b/.test(document.querySelector('#calGrid [data-day="2026-12-14"]').className), null, { timeout: 5000 });
    // « Journal du jour » refused (a note still online, Cortex stopped): said, never a button that does nothing
    await page.route('**/api/daily', (r) => r.fulfill({ status: 409, json: { error: 'Ton journal est encore en ligne.' } }));
    await page.evaluate(() => { openDaily(); });
    await page.waitForFunction(() => /encore en ligne/.test(document.querySelector('#toast:not(.hidden)')?.textContent || ''));
    await page.unroute('**/api/daily');
    assert.match(errors.splice(0).join(), /^console : Failed to load resource[^,]*409[^,]*$/, 'le refus voulu, rien d\'autre');
    // Ctrl+click: beside, when the note exists; a day without one opens nothing and asks nothing
    await page.click('#calGrid [data-day="2026-12-01"]', { modifiers: ['Control'] });
    await page.waitForFunction(() => sideState.id === 'Journal/2026-12-01');
    assert.strictEqual(await page.evaluate(() => state.current.id), 'Journal/2026-12-14', 'the note on screen stays');
    await page.click('#calGrid [data-day="2026-12-22"]', { modifiers: ['Control'] });
    assert.ok(await page.$eval('#calAsk', (x) => x.classList.contains('hidden')));
    // the keyboard: the arrows move the day that takes Tab, Page suivante changes month
    await page.focus('#calGrid [data-day="2026-12-14"]');
    await page.keyboard.press('ArrowRight');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.day), '2026-12-15');
    await page.keyboard.press('ArrowDown');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.day), '2026-12-22');
    await page.keyboard.press('PageDown');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.day), '2027-01-22');
    assert.strictEqual(await page.textContent('#calMonth'), 'janvier 2027');
    assert.strictEqual(await page.$$eval('#calGrid [tabindex="0"]', (l) => l.length), 1);
    await page.waitForFunction(() => /\boff\b/.test(document.querySelector('#calGrid [data-day="2027-01-01"]').className));
    await page.click('#calPrev');
    assert.strictEqual(await page.textContent('#calMonth'), 'décembre 2026');
    // a homework added in a note: the grid follows (SSE change), without a reload
    fs.appendFileSync(path.join(vaultDir, 'Devoirs.md'), '- [ ] Lire le chapitre 5 📅 2026-12-17\n');
    await page.waitForSelector('#calGrid [data-day="2026-12-17"] .mk.hw', { timeout: 8000 });
    // the light theme: the same grid, readable
    await page.evaluate(() => CortexTheme.set('light'));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await shot('clair');
    const colors = await page.$eval('#calGrid [data-day="2026-12-10"] .mk.hw', (i) => getComputedStyle(i).backgroundColor);
    assert.ok(colors && colors !== 'rgba(0, 0, 0, 0)', 'the mark has its color');
    await page.evaluate(() => CortexTheme.set('dark'));

    // ---------- the phone: « Mois » in the view Aujourd'hui, read only ----------
    const phone = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1 });
    await browserTrust(phone, srv);
    await phone.clock.setFixedTime(DAY);
    const m = await phone.newPage();
    m.on('pageerror', (e) => errors.push('téléphone : ' + e.message));
    await m.goto(srv.url + '/m.html', { waitUntil: 'load' });
    await m.click('#today');
    await m.click('#more');
    await m.click('#monthBtn');
    await m.waitForSelector('#dmonth .dmgrid button');
    // the next month and back
    const label = (t) => m.waitForFunction((x) => document.querySelector('#dmonth .dmnav b')?.textContent === x, t);
    await label('décembre 2026');
    await m.click('#dmonth [data-mshift="1"]'); await label('janvier 2027');
    await m.click('#dmonth [data-mshift="-1"]'); await label('décembre 2026');
    await m.waitForSelector('#dmonth [data-day="2026-12-15"] .mk.ex');
    await m.screenshot({ path: path.join(scratch, 'journal-cal-telephone.png') });
    const files = fs.readdirSync(path.join(vaultDir, 'Journal')).sort();
    await m.click('#dmonth [data-day="2026-12-22"]'); // no note: said, never created
    await m.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Pas de note du jour le 22 décembre'));
    assert.deepStrictEqual(fs.readdirSync(path.join(vaultDir, 'Journal')).sort(), files, 'the phone creates no note of another day');
    await m.click('#dmonth [data-day="2026-12-01"]');
    await m.waitForFunction(() => window.history.state?.note === 'Journal/2026-12-01');
    await m.waitForSelector('#nread:not([hidden])');
    assert.deepStrictEqual(errors, []);
  } finally {
    if (chrome) await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
    fake.close();
  }
  console.log('journal calendar OK');
})().catch((e) => { console.error(e); process.exit(1); });
