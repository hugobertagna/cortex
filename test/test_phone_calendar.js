// Le calendrier en grand du téléphone (public/m/calendar.js), au doigt, dans Chromium en iPhone 13 : ouvert depuis
// Aujourd'hui, un an défilé, un jour touché, son rendez-vous changé puis supprimé, sa tâche cochée, un ajout ce jour-là,
// Retour, Cortex muet. Vrai serveur, vraies notes, faux agenda iCloud, données inventées. Sauté sans Playwright (échec avec
// CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : un dossier pour les captures.
/* global document, window, requestAnimationFrame, innerWidth, innerHeight, history, calRead, calSaid -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const { dataDir } = require(repo + '/lib/items');
const T = require(repo + '/public/task-parse');

const plus = (n) => T.ymd(T.addDays(new Date(), n));
const at = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 25); }); } throw new Error('délai dépassé : ' + what); };
const FAR = 200; // des jours : bien après ce que lit Aujourd'hui

(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'phonecal-'));
  const homework = path.join(vaultDir, 'Devoirs.md');
  fs.writeFileSync(homework, `# Devoirs\n\n## Maths\n- [ ] Contrôle sur les suites 📅 ${plus(4)}\n- [ ] Exercices 12 à 15 📅 ${plus(9)}\n- [ ] Lire le chapitre 3 📅 ${plus(9)}\n`);
  const dir = dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  let agenda = [
    { uid: 'tuteur', start: at(0, 10), end: at(0, 11), summary: 'Point avec le tuteur', calendar: 'Perso' },
    { uid: 'dentiste', start: at(9, 10), end: at(9, 11), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' },
    { uid: 'cinema', start: at(9, 20), end: at(9, 22), summary: 'Cinéma', calendar: 'Perso' },
    { uid: 'ski', start: at(12, 0), end: at(15, 0), allDay: true, summary: 'Séjour au ski', calendar: 'Perso' },
    { uid: 'loin', start: at(FAR, 14), end: at(FAR, 15), summary: '<img src=x onerror=PWNED=1>', calendar: 'Perso' },
  ];
  for (let n = -400; n <= 400; n++) if (n % 3 === 0 && ![9, 12].includes(n)) agenda.push({ uid: 'w' + n, start: at(n, 17), end: at(n, 18), summary: ['Basket', 'Piano', 'Courses'][Math.abs(n / 3) % 3], calendar: 'Perso' });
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
    calDavUpdate: async (o) => { wrote.push(['update', o.uid, o.changes]); agenda = agenda.map((e) => (e.uid === o.uid ? { ...e, summary: o.changes.title || e.summary, start: o.changes.start || e.start, end: o.changes.end || e.end } : e)); },
    calDavDelete: async (o) => { wrote.push(['delete', o.uid]); agenda = agenda.filter((e) => e.uid !== o.uid); } };
  let chrome = null;
  try {
    let pw;
    try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
      if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
      console.log('phone calendar: OK (navigateur sauté)');
      return;
    }
    const errors = [];
    async function open(more = {}) {
      const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce', ...more });
      await env.browserTrust(ctx, srv);
      const m = await ctx.newPage();
      m.setDefaultTimeout(15000);
      m.on('pageerror', (e) => errors.push(e.message));
      m.asked = []; m.under = 0; m.most = 0; m.read = Date.now();
      const isDays = (r) => r.url().includes('only=days');
      m.on('request', (r) => { if (r.url().includes('/api/dashboard')) m.read = Date.now(); if (isDays(r)) { m.asked.push(r.url()); m.most = Math.max(m.most, ++m.under); } });
      for (const k of ['requestfinished', 'requestfailed']) m.on(k, (r) => { if (isDays(r)) m.under--; });
      await m.goto(srv.url + '/m.html', { waitUntil: 'load' });
      await m.waitForSelector('#day [data-cal]');
      return m;
    }
    const snap = async (m, name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); };
    const cell = (d) => `#calBox [data-day="${d}"]`;
    const month = (d) => { const s = T.fromYmd(d).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
    const list = (m) => m.$eval('#calDay', (e) => e.innerText.replace(/\s+/g, ' ').trim());
    const lists = (m, text, there = true) => m.waitForFunction(([t, y]) => document.getElementById('calDay').innerText.includes(t) === y, [text, there]).catch(async () => { throw new Error(`« ${text} » ${there ? 'attendu' : 'de trop'} : ${await list(m)}`); });
    const back = (m) => m.evaluate(() => { history.back(); });
    const shown = (m, sel) => m.waitForSelector(sel, { state: 'visible' });
    const gone = (m, sel) => m.waitForSelector(sel, { state: 'hidden' });
    const cal = async (m) => { await m.tap('#day [data-cal]'); await shown(m, '#calBox'); };

    const m = await open();
    // ---------- ouvert sur aujourd'hui ----------
    await cal(m);
    assert.strictEqual(await m.textContent('#calTitle'), month(plus(0)), 'le mois d\'aujourd\'hui');
    assert.deepStrictEqual(await m.$eval(cell(plus(0)), (c) => [c.getAttribute('aria-pressed'), c.getAttribute('aria-current')]), ['true', 'date']);
    await lists(m, 'Point avec le tuteur');
    assert.ok(await m.$eval(cell(plus(0)), (c) => { const r = c.getBoundingClientRect(); const s = document.getElementById('calScroll').getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom; }), 'il est à l\'écran');

    // ---------- un jour touché : ses rendez-vous, ses tâches ----------
    for (const n of [9, 13]) await m.waitForSelector(`${cell(plus(n))}:not([aria-label*="pas encore lu"])`); // les tâches se montrent avant l'agenda
    assert.match(await m.getAttribute(cell(plus(9)), 'aria-label'), /2 rendez-vous, 2 à faire/);
    assert.match(await m.getAttribute(cell(plus(13)), 'aria-label'), /1 rendez-vous/, 'un séjour est sur chacun de ses jours');
    await m.tap(cell(plus(9)));
    await lists(m, 'Dentiste');
    assert.match(await list(m), /10:00 Dentiste Lyon .*20:00 Cinéma .*Exercices 12 à 15/);
    await snap(m, 'calendrier-clair');
    // rien de trop petit, rien qui dépasse
    const small = await m.$$eval('#calBox button, #calBox .ckz', (l) => l.filter((x) => x.getClientRects().length).map((x) => [x.id || x.className, x.getBoundingClientRect()]).filter(([, r]) => r.width < 44 || r.height < 44 || r.left < -1 || r.right > innerWidth + 1).map(([n, r]) => `${n} ${r.width}×${r.height}`));
    assert.deepStrictEqual(small, [], 'cibles de 44 px');

    // ---------- Retour : la feuille, puis le calendrier, puis plus rien ----------
    await m.locator('#calDay [data-ev]', { hasText: 'Dentiste' }).tap();
    await shown(m, '#daySheet');
    await back(m); await gone(m, '#daySheet');
    assert.ok(await m.isVisible('#calBox'), 'le calendrier reste sous la feuille');
    await back(m); await gone(m, '#calBox');
    assert.deepStrictEqual([await m.isVisible('#day'), await m.evaluate(() => history.state.depth)], [true, 0], 'sur Aujourd\'hui, rien derrière');

    // ---------- un rendez-vous changé, déplacé, supprimé : montré tout de suite ----------
    await cal(m); await m.tap(cell(plus(9))); await lists(m, 'Dentiste');
    await m.locator('#calDay [data-ev]', { hasText: 'Dentiste' }).tap();
    await m.tap('#daySheet [data-act=title]');
    await m.fill('#daySheet [name=title]', 'Dentiste, contrôle annuel');
    await m.tap('#daySheet [type=submit]');
    await gone(m, '#daySheet');
    await lists(m, 'Dentiste, contrôle annuel');
    // la relecture est retenue : ce qui se voit ne vient que de l'écran
    let hold = null;
    const held = new Promise((r) => { hold = r; });
    await m.route('**/api/dashboard?*', async (r) => { if (!r.request().url().endsWith('&days=1')) await held; await r.continue(); });
    await m.locator('#calDay [data-ev]', { hasText: 'Dentiste' }).tap();
    await m.tap('#daySheet [data-act=time]');
    await m.fill('#daySheet [name=day]', plus(10));
    await m.tap('#daySheet [type=submit]');
    await gone(m, '#daySheet');
    await lists(m, 'Dentiste', false);
    await m.tap(cell(plus(10))); await lists(m, 'Dentiste, contrôle annuel');
    await m.tap(cell(plus(9)));
    await m.locator('#calDay [data-ev]', { hasText: 'Cinéma' }).tap();
    await m.tap('#daySheet [data-act=sure]'); await m.tap('#daySheet [data-act=delete]');
    await gone(m, '#daySheet');
    await lists(m, 'Cinéma', false);
    // un autre morceau de l'agenda relu, ou relu en échec, ne fait pas revenir l'ancien jour
    assert.deepStrictEqual(await m.evaluate(([d9, d10]) => {
      const seen = () => [d9, d10].map((d) => calRead(d).events.filter((e) => /Dentiste|Cinéma/.test(e.title)).length);
      const before = seen();
      for (const c of cal.changed.values()) c.stale = true;
      calSaid('2020-01-06', '2020-01-19'); // un paquet lointain
      return [before, seen()];
    }, [plus(9), plus(10)]), [[0, 1], [0, 1]], 'le changement tient');
    hold(); // le barrage reste posé et laisse tout passer : le retirer pendant qu'une demande repart la perdrait
    assert.deepStrictEqual(wrote.map((w) => w.slice(0, 2)), [['update', 'dentiste'], ['update', 'dentiste'], ['delete', 'cinema']]);

    // ---------- une tâche cochée, une autre supprimée puis rendue ----------
    await m.locator('#calDay .trow', { hasText: 'Exercices 12 à 15' }).locator('.ckz').tap();
    await until(() => /\[x\] Exercices 12 à 15/.test(fs.readFileSync(homework, 'utf8')), 'la case est cochée dans la note');
    await m.waitForFunction(() => [...document.querySelectorAll('#calDay .trow.done')].some((x) => x.textContent.includes('Exercices')));
    await m.locator('#calDay .trow', { hasText: 'chapitre 3' }).locator('.ttext').tap();
    await m.tap('#daySheet [data-act=remove]');
    await gone(m, '#daySheet'); await lists(m, 'chapitre 3', false);
    await m.tap('#mundoBack');
    await lists(m, 'chapitre 3');
    assert.match(fs.readFileSync(homework, 'utf8'), /Lire le chapitre 3/);

    // ---------- un ajout, le jour touché ----------
    await m.tap(cell(plus(8)));
    await m.tap('#calAdd');
    await shown(m, '#addBox');
    assert.strictEqual(await m.getAttribute('#addBox [data-k="event"]', 'aria-pressed'), 'true', 'un rendez-vous d\'office');
    await m.fill('#addInput', 'Coiffeur à 15h30');
    await m.waitForFunction(() => { const c = document.querySelector('#addBox [data-f="calendar"]'); return c && !c.classList.contains('miss'); });
    await m.tap('#addBox [data-go]');
    await gone(m, '#addBox');
    await lists(m, 'Coiffeur');
    assert.deepStrictEqual(wrote.at(-1), ['create', 'Coiffeur', at(8, 15, 30)]);
    assert.ok(await m.$eval('#dadded .added-undo', (b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; }), '« Annuler » est par-dessus le calendrier');
    await back(m); await gone(m, '#calBox');
    await m.tap('#plus'); // le jour touché ne reste pas dans la case
    await m.fill('#addInput', 'Coiffeur à 15h30');
    await m.waitForSelector('#addBox .c-add-got:not([hidden])');
    assert.ok(!(await m.innerText('#addBox')).includes(T.fromYmd(plus(8)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })), 'le jour du calendrier est oublié');
    await m.fill('#addInput', ''); await m.tap('#addClose');

    // ---------- un an défilé : peu de lignes, peu de demandes, puis un rendez-vous lointain ----------
    await cal(m);
    await until(() => m.under === 0 && Date.now() - m.read > 3500, 'plus rien en route'); // un ajout fait relire l'agenda, deux fois et plus tard
    m.asked.length = 0; m.most = 0;
    const rows = await m.evaluate(async () => {
      const s = document.getElementById('calScroll');
      const h = document.querySelector('.cal-w').offsetHeight;
      let most = 0;
      for (let i = 0; i < 104; i++) { s.scrollTop += h / 2; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); most = Math.max(most, document.querySelectorAll('.cal-w').length); }
      return most;
    });
    assert.ok(rows <= 24, `${rows} semaines dans la page`);
    assert.ok(m.most <= 2, `${m.most} demandes à la fois`);
    const blocks = m.asked.flatMap((u) => { const q = new URL(u).searchParams; return Array.from({ length: q.get('days') / 14 }, (_, i) => T.ymd(T.addDays(T.fromYmd(q.get('from')), i * 14))); });
    assert.strictEqual(new Set(blocks).size, blocks.length, 'aucun jour demandé deux fois');
    assert.ok([month(plus(350)), month(plus(364)), month(plus(378))].includes(await m.textContent('#calTitle')), 'le titre suit : ' + await m.textContent('#calTitle'));
    await m.evaluate(([n]) => { const s = document.getElementById('calScroll'); s.scrollTop -= Math.round((364 - n) / 7) * document.querySelector('.cal-w').offsetHeight; }, [FAR]);
    await m.tap(cell(plus(FAR)));
    await lists(m, '<img src=x');
    assert.strictEqual(await m.evaluate(() => window.PWNED), undefined);
    await m.locator('#calDay [data-ev]', { hasText: '<img' }).tap();
    assert.match(await m.innerText('#daySheetTitle'), /<img/, 'sa feuille s\'ouvre, à des mois d\'ici');
    await back(m); await gone(m, '#daySheet');
    await m.tap('#calNow');
    await m.waitForFunction((d) => document.querySelector(`#calBox [data-day="${d}"]`)?.getAttribute('aria-pressed') === 'true', plus(0));
    assert.strictEqual(await m.textContent('#calTitle'), month(plus(0)));

    // ---------- l'agenda change ailleurs ----------
    await m.tap(cell(plus(8)));
    agenda = agenda.map((e) => (e.summary === 'Coiffeur' ? { ...e, summary: 'Barbier' } : e));
    await srv.accounts.sync('c1');
    await lists(m, 'Barbier');
    await m.context().close();

    // ---------- Cortex muet, puis revenu ; sombre ----------
    const d = await open({ colorScheme: 'dark' });
    await d.route('**/api/dashboard?only=days*', (r) => r.abort());
    await cal(d);
    await lists(d, 'Point avec le tuteur'); // déjà lu par Aujourd'hui
    await d.tap(cell(plus(9)));
    await d.waitForSelector('#calDay [data-cretry]');
    assert.ok(!/Rien de prévu/.test(await list(d)), 'un jour pas lu n\'est pas dit vide');
    await d.unroute('**/api/dashboard?only=days*');
    await d.tap('#calDay [data-cretry]');
    await lists(d, 'chapitre 3');
    await d.waitForFunction(() => !document.querySelector('#calDay [data-cretry]'));
    await d.tap(cell(plus(10))); await lists(d, 'Dentiste');
    await snap(d, 'calendrier-sombre');

    // ---------- petit, couché ----------
    for (const [name, width, height] of [['petit', 320, 568], ['couche', 844, 390]]) {
      await d.setViewportSize({ width, height });
      await d.waitForFunction(() => { const [w, l, a] = ['calScroll', 'calDay', 'calAdd'].map((id) => document.getElementById(id).getBoundingClientRect()); return w.height > 150 && l.height > 90 && a.bottom <= innerHeight && document.getElementById('calBox').scrollWidth <= innerWidth && [...document.querySelectorAll('.cal-d')].every((x) => x.getBoundingClientRect().width >= 43.5); });
      await d.waitForSelector(cell(plus(10)));
      await snap(d, 'calendrier-' + name);
    }
    assert.deepStrictEqual(errors, []);
    console.log(`phone calendar: OK (un an : ${rows} semaines dans la page)`);
  } finally {
    await chrome?.close();
    await srv.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
