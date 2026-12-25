// L'écran Aujourd'hui du téléphone (public/m/day.js, public/m/review.js) dans Chromium. L'affichage : une journée fixe,
// celle de la maquette (mercredi 23 décembre 2026, 10:19, heure de Paris). Tout ce qui écrit : le vrai serveur, de vraies
// notes et un faux agenda iCloud. Sauté sans Playwright. CORTEX_DAY_SCENE filtre les scènes ; CORTEX_SHOTS = dossier des
// captures (390 × 844).
/* global window, document, innerHeight, getComputedStyle, loadDay, needs, Touch, TouchEvent -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const T = require(repo + '/public/task-parse');
const base = fs.mkdtempSync(path.join(scratch, 'phone-day-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const until = async (fn, what) => { for (let i = 0; i < 300; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };

// ---------- la journée de la maquette ----------
const NOW = '2026-12-23T10:19:00+01:00';
const TD = '2026-12-23';
const at = (d, h) => new Date(`${d}T${h}:00+01:00`).toISOString();
let line = 0;
const task = (text, due, more = {}) => ({ note: 'Tâches', noteTitle: 'Tâches', line: ++line, raw: '- [ ] ' + text, text, due, done: false, doneAt: null, kind: 'task', subject: null, important: false, ...more });
const event = (id, title, start, end, more = {}) => ({ id: 'Agenda/' + id, title, start, end, allDay: false, location: '', calendar: 'Agenda perso', blocked: null, recurring: false, ...more });
const lesson = (id, title, d, a, b) => event(id, title, at(d, a), at(d, b), { lesson: true, calendar: 'Pronote', blocked: 'Un emploi du temps ne se modifie pas d\'ici.' });
const DAY = () => ({
  today: TD, open: 9, calendars: 3, writable: [], projects: [], readLater: [], subjects: [],
  tasks: [
    task('Résilier l\'ancienne assurance', '2026-12-11'), task('Envoyer le dossier de logement', '2026-12-21', { important: true }),
    task('Exercices 12 à 18 page 94', TD, { subject: 'Maths', kind: 'devoir', note: 'Devoirs', noteTitle: 'Devoirs' }), task('Appeler mamie', TD), task('Payer la cotisation du club', TD, { done: true, doneAt: TD }),
    task('Acheter un cadeau pour Jules', '2026-12-24'), task('Expression écrite', '2026-12-25', { subject: 'Anglais', kind: 'devoir' }), task('Rendre les clés', '2027-01-20'), task('Trier les photos', null),
  ],
  events: [
    lesson('l1', 'Maths', TD, '08:00', '09:00'), lesson('l2', 'Anglais', TD, '09:00', '10:00'),
    event('t', 'Point avec le tuteur', at(TD, '10:59'), at(TD, '12:00'), { location: 'Bureau 204' }), event('k', 'Kiné', at(TD, '14:00'), at(TD, '15:00'), { location: 'Lyon 3' }), event('b', 'Entraînement de basket', at(TD, '18:00'), at(TD, '20:00'), { location: 'Gymnase Bellecombe' }),
    event('v', 'Vacances de Noël', '2026-12-26', '2027-01-04', { allDay: true, vacances: true }),
    lesson('l3', 'Maths', '2026-12-24', '08:00', '09:00'), lesson('l4', 'SVT', '2026-12-24', '09:00', '10:00'), lesson('l5', 'Histoire', '2026-12-24', '10:00', '11:00'),
    event('d', 'Dentiste', at('2026-12-24', '17:00'), at('2026-12-24', '18:00'), { location: 'Lyon' }), event('r', 'Repas de famille', at('2026-12-25', '12:00'), at('2026-12-25', '16:00'), { location: 'Chez mamie' }),
  ],
  holidays: [{ date: '2026-12-25', name: 'Noël' }],
  exams: [
    { key: 'k1', title: 'Contrôle sur les dérivées', subject: 'Maths', date: '2026-12-31', time: null, countdown: 'dans 8 jours', revisions: ['2026-12-28', '2026-12-30'], planned: [], note: 'Devoirs' },
    { key: 'k2', title: 'DS', subject: 'Histoire', date: '2027-01-08', time: null, countdown: 'dans 16 jours', revisions: ['2027-01-05', '2027-01-07'], planned: ['2027-01-05', '2027-01-07'], note: 'Devoirs' },
  ],
  flashcards: { due: 6, fresh: 2, decks: [{ key: 'maths', name: 'Maths', due: 4, fresh: 2, unseen: 3, total: 20 }, { key: 'svt', name: 'SVT', due: 2, fresh: 0, unseen: 0, total: 9 }], aside: [{ key: 'latin', name: 'Latin', total: 12 }] },
});
const EMPTY = { today: TD, open: 0, calendars: 0, writable: [], projects: [], readLater: [], subjects: [], tasks: [], events: [], holidays: [], exams: [], flashcards: { due: 0, fresh: 0, decks: [], aside: [] } };

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { console.log('phone day: OK (sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('phone day: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }

  // ---------- le vrai serveur ----------
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  const file = path.join(vaultDir, 'Tâches.md');
  const dayN = (n) => T.ymd(T.addDays(new Date(), n));
  const local = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).toISOString(); };
  fs.writeFileSync(file, `# Tâches\n\n- [ ] Envoyer le dossier 📅 ${dayN(-2)}\n- [ ] Ranger le garage 📅 ${dayN(0)}\n- [ ] Acheter du pain 📅 ${dayN(0)}\n`);
  const card = (q) => `${q}::réponse ${q}\n`;
  fs.writeFileSync(path.join(vaultDir, 'Fiches maths.md'), '#flashcards/maths\n\n' + card('Dérivée de x²') + card('Dérivée de ln x'));
  fs.writeFileSync(path.join(vaultDir, 'Fiches svt.md'), '#flashcards/svt\n\n' + card('ADN'));
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  let agenda = [
    { uid: 'u1', start: local(1, 10), end: local(1, 11, 30), summary: 'Dentiste', location: 'Lyon', calendar: 'Perso' },
    { uid: 'u2', start: local(2, 18), end: local(2, 19), summary: '<img src=x onerror=PWNED=1>', calendar: 'Perso' },
  ];
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: agenda }));
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const cal = [];
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar,
    syncCalDav: async () => ({ events: agenda, calendars: ['Perso'] }),
    calDavUpdate: async (o) => { cal.push(['update', o.uid, o.changes]); agenda = agenda.map((e) => (e.uid === o.uid ? { ...e, ...(o.changes.title ? { summary: o.changes.title } : {}), ...(o.changes.start ? { start: o.changes.start } : {}), ...(o.changes.end ? { end: o.changes.end } : {}) } : e)); },
    calDavDelete: async (o) => { cal.push(['delete', o.uid]); agenda = agenda.filter((e) => e.uid !== o.uid); } };
  const url = `http://localhost:${srv.port}`;
  const shots = process.env.CORTEX_SHOTS;
  const errors = [];
  const note = () => fs.readFileSync(file, 'utf8');

  // fix : la journée de la maquette (un objet, 'down' : le serveur ne répond pas, 'hang' : il ne répond pas encore)
  async function open({ fix = null, scheme = 'light', more = {}, wait = true } = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: 'reduce', timezoneId: fix ? 'Europe/Paris' : undefined, ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(6000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.fix = fix;
    m.sent = [];
    if (fix) {
      await m.clock.install({ time: new Date(NOW) });
      await m.route('**/api/dashboard?*', (r) => (m.fix === 'down' ? r.abort() : m.fix === 'hang' ? null : r.fulfill({ json: m.fix })));
      await m.route('**/api/health', (r) => { const items = require(repo + '/lib/health').evaluate({ accounts: m.accounts || [] }, Date.parse(NOW)); return r.fulfill({ json: { items, needs: require(repo + '/lib/needs').needsOf(items) } }); });
      for (const p of ['**/api/tasks/*', '**/api/calendar/event', '**/api/school/revisions', '**/api/accounts/sync']) await m.route(p, (r) => { m.sent.push([new URL(r.request().url()).pathname, r.request().postDataJSON()]); return r.fulfill({ json: { ok: true, added: 2, days: ['2026-12-28', '2026-12-30'] } }); });
    }
    await m.goto(url + '/m.html', { waitUntil: 'load' });
    if (wait) await m.waitForSelector('#day .c-page [data-i], #day .c-page [data-ev], #day .dayvoid');
    return m;
  }
  const row = (m, text) => m.locator('#day .c-ln', { hasText: text }).first();
  const openRow = async (m, text) => { await row(m, text).locator('.ttext').click(); await m.waitForSelector('#daySheet:not([hidden])'); };
  const openEvent = async (m, text) => { await row(m, text).click(); await m.waitForSelector('#daySheet:not([hidden])'); };
  const act = (m, text) => m.locator('#daySheet button', { hasText: text });
  const shut = (m) => m.waitForSelector('#daySheet', { state: 'hidden' }).catch(async () => { throw new Error('la feuille reste ouverte : ' + await m.innerText('#daySheet')); });
  const flat = (m, sel) => m.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ').trim());
  const says = (m, sel, re) => m.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ''), [sel, re.source]).catch(async () => { throw new Error(`« ${re.source} » attendu dans ${sel} : ${await m.textContent(sel).catch(() => 'absent')}`); });
  const snap = async (m, name) => { if (shots) { await m.waitForTimeout(150); await m.screenshot({ path: path.join(shots, `${name}.png`) }); } };

  // un vrai doigt (Chromium le voit comme l'écran tactile) : de from, par des points [dx, dy] ; keep : il reste posé
  async function finger(m, from, moves, { keep = false } = {}) {
    m.cdp ||= await m.context().newCDPSession(m);
    const send = (type, p) => m.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
    await send('touchStart', from);
    let at = [0, 0];
    for (const to of moves) {
      for (let i = 1; i <= 8; i++) await send('touchMove', [from[0] + at[0] + ((to[0] - at[0]) * i) / 8, from[1] + at[1] + ((to[1] - at[1]) * i) / 8]);
      at = to;
    }
    if (!keep) await send('touchEnd');
    return () => send('touchEnd');
  }
  // le milieu d'une ligne, à x du bord gauche
  const spot = async (m, text, x = 180) => { await row(m, text).evaluate((e) => e.scrollIntoView({ block: 'center' })); const b = await row(m, text).boundingBox(); return [x, b.y + b.height / 2]; };
  const still = async (m, text, why) => { // la ligne est là, à sa place, rien ne part
    await m.waitForTimeout(150);
    assert.strictEqual(await row(m, text).count(), 1, why);
    assert.strictEqual(await m.locator('#day .swdel').count(), 0, why + ' : le rouge est parti');
    assert.ok(await row(m, text).locator('.t').evaluate((e) => ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(e).transform)), why + ' : revenue à sa place');
    assert.ok(await m.locator('#mundo').isHidden(), why + ' : rien n\'est supprimé');
  };

  const scenes = {
    async 'la journée : l\'en-tête, l\'ordre et les textes'() {
      const m = await open({ fix: DAY() });
      assert.strictEqual(await flat(m, '#title'), 'Mercredi 23 déc.');
      assert.strictEqual(await flat(m, '#sub'), '2 en retard, Point avec le tuteur dans 40 min');
      // ce qui est lu de haut en bas, l'étoile comprise
      const read = await m.$$eval('#day .c-sec, #day .c-ln, #day .c-now, #day .gorow', (l) => l.map((x) => (x.matches('.c-now') ? '★ ' : '') + x.innerText.replace(/\s+/g, ' ').trim()));
      assert.deepStrictEqual(read, [
        'En retard', '11 déc. Résilier l\'ancienne assurance', '21 déc. Envoyer le dossier de logement',
        '8:00 2 cours jusqu\'à 10:00 Maths, Anglais', '★ 10:19', '10:59 Point avec le tuteur Bureau 204, dans 40 min', '14:00 Kiné Lyon 3', '18:00 Entraînement de basket Gymnase Bellecombe',
        'À faire aujourd\'hui', 'Maths Exercices 12 à 18 page 94', 'Appeler mamie', 'Payer la cotisation du club',
        'Réviser Fiches de maths et de SVT 8', 'Contrôle dans 8 jours Maths, les dérivées, et 1 autre ensuite', 'Calendrier',
        'Demain, jeudi 24', '8:00 3 cours jusqu\'à 11:00 Maths, SVT, Histoire', '17:00 Dentiste Lyon', 'Acheter un cadeau pour Jules',
        'Vendredi 25, Noël', '12:00 Repas de famille Chez mamie', 'Anglais Expression écrite',
        'Plus tard', '20 janv. Rendre les clés', 'Sans date', 'Trier les photos',
      ]);
      assert.ok(await row(m, '2 cours').evaluate((e) => e.classList.contains('past')), 'les cours finis pâlissent');
      assert.strictEqual(await m.locator('#day .c-flag').count(), 1);
      assert.strictEqual(await m.locator('path[d="undefined"]').count(), 0, 'chaque icône est dessinée');
      // le chiffre et le mot à droite du filet de la marge
      const x = await row(m, 'Kiné').evaluate((e) => ({ w: e.querySelector('.w').getBoundingClientRect().right, t: e.querySelector('.t').getBoundingClientRect().left, gut: parseFloat(getComputedStyle(e).getPropertyValue('--gut')) }));
      assert.ok(x.w < x.gut && x.t > x.gut, JSON.stringify(x));
      // les cours s'ouvrent, et le restent quand l'écran est relu
      await row(m, '2 cours').click();
      await m.waitForFunction(() => [...document.querySelectorAll('#day .c-ln')].some((r) => /^9:00\s*Anglais/.test(r.innerText.trim())));
      await m.evaluate(() => loadDay());
      await m.waitForTimeout(200);
      assert.ok(await row(m, 'Anglais').isVisible());
      await m.click('#day >> text=Regrouper les cours');
      await row(m, '2 cours').waitFor();
      // l'heure avance : l'étoile aussi
      await m.clock.runFor(61e3);
      assert.match(await flat(m, '#day .c-now'), /10:2[01]/);
    },
    async 'beaucoup de retard : les trois premières, puis les autres'() {
      const d = DAY();
      for (let i = 0; i < 4; i++) d.tasks.push(task('Vieille ' + i, '2026-12-1' + i));
      const m = await open({ fix: d });
      assert.strictEqual(await m.locator('#day .c-is-late').count(), 3);
      await m.click('#day >> text=Voir les 3 autres');
      assert.strictEqual(await m.locator('#day .c-is-late').count(), 6);
    },
    async 'vide, en cours, erreur'() {
      const v = await open({ fix: { ...EMPTY } });
      assert.strictEqual(await flat(v, '#sub'), 'Ta journée est libre.');
      assert.match(await flat(v, '#day'), /Rien de prévu aujourd'hui\. Touche ＋ et écris comme tu parles : « DM de maths pour jeudi »\. Pour voir tes rendez-vous, branche ton agenda depuis ton PC\./);
      const on = await open({ fix: { ...EMPTY, calendars: 2 } });
      assert.doesNotMatch(await flat(on, '#day'), /branche/, 'un agenda est déjà branché');
      const c = await open({ fix: 'hang', wait: false });
      await c.waitForSelector('#day .c-sk');
      assert.strictEqual(await flat(c, '#sub'), 'Un instant…');
      const e = await open({ fix: 'down', wait: false });
      await says(e, '#day', /ne répond pas/);
      assert.strictEqual(await flat(e, '#sub'), '');
      e.fix = DAY();
      await e.click('#day >> text=Réessayer');
      await row(e, 'Kiné').waitFor();
      // déjà lue : elle reste, avec son âge, et rien ne s'écrit
      e.fix = 'down';
      await e.clock.runFor(12 * 60e3);
      await e.evaluate(() => loadDay());
      await says(e, '#day .c-say', /Le Cortex de ton serveur ne répond pas\. Voici ta journée d'il y a 12 min\. Tu ne peux rien ajouter pour l'instant\./);
      assert.ok(await row(e, 'Kiné').isVisible());
      assert.ok(await e.$$eval('#day .c-ck', (l) => l.length && l.every((x) => x.disabled)), 'les cases éteintes');
      await openRow(e, 'Appeler mamie');
      for (const t of ['Demain', 'Marquer comme fait', 'Changer le texte', 'Supprimer']) assert.ok(await act(e, t).isDisabled(), t);
      assert.ok(await act(e, 'Ouvrir la note').isEnabled());
      await e.goBack(); await shut(e);
      // le serveur revient : le réseau retrouvé suffit
      e.fix = DAY();
      await e.evaluate(() => window.dispatchEvent(new Event('online')));
      await e.waitForFunction(() => !document.querySelector('#day .c-say') && !document.querySelector('#day .c-ck').disabled);
      for (const [p, n] of [[v, 'vide'], [c, 'encours']]) await snap(p, 'jour-' + n);
      e.fix = 'down'; await e.clock.runFor(12 * 60e3); await e.evaluate(() => loadDay()); await e.waitForSelector('#day .c-say'); await snap(e, 'jour-erreur');
    },
    async 'un compte qui ne se met plus à jour'() {
      const m = await open({ fix: DAY() });
      m.accounts = [{ id: 'o', type: 'outlook', label: 'Outlook', relogin: true, lastSync: Date.parse(NOW) - 864e5 }];
      await m.evaluate(() => needs.load());
      await says(m, '#day .c-say', /« Outlook » attend que tu te reconnectes/);
      assert.ok(await m.locator('#day .c-say button', { hasText: 'Reconnecter' }).isVisible(), 'le geste se fait d\'ici');
      m.accounts = [{ id: 'g', type: 'gmail', label: 'Gmail', error: 'réseau coupé', lastSync: Date.parse(NOW) - 864e5 }];
      await m.evaluate(() => needs.load());
      await m.click('#day .c-say button >> text=Réessayer');
      await until(() => m.sent.some(([p, b]) => p === '/api/accounts/sync' && b.id === 'g'), 'la synchro redemandée');
      m.accounts = ['Gmail', 'iCloud', 'Drive'].map((label, i) => ({ id: 'x' + i, type: 'gmail', label, error: 'réseau coupé', lastSync: Date.parse(NOW) - 864e5 }));
      m.sent.length = 0;
      await m.evaluate(() => needs.load());
      await says(m, '#day .c-say', /3 comptes ne se mettent plus à jour/);
      assert.strictEqual(await m.locator('#day .c-say').count(), 1, 'une seule ligne');
      await m.click('#day .c-say button >> text=Réessayer');
      await until(() => m.sent.filter(([p]) => p === '/api/accounts/sync').length === 3, 'les trois redemandés d\'un seul toucher');
    },
    async 'cocher : tout de suite, puis la note'() {
      const m = await open();
      const box = row(m, 'Acheter du pain').locator('.c-ck');
      await box.check();
      await until(() => /- \[x\] Acheter du pain/.test(note()), 'la note cochée');
      await m.waitForTimeout(700);
      assert.ok(await box.isChecked(), 'faite aujourd\'hui : elle reste, à décocher');
      await box.uncheck();
      await until(() => /- \[ \] Acheter du pain/.test(note()), 'la note décochée');
      // connexion lente : décochée avant la réponse à la coche. Le second geste attend le premier, et compte
      const asked = []; let free; const go = new Promise((r) => { free = r; });
      await m.route('**/api/tasks/toggle', async (r) => { asked.push(r.request().postDataJSON().done); const out = await r.fetch(); await go; await r.fulfill({ response: out }); });
      await m.route('**/api/dashboard?*', async (r) => { await go; await r.continue(); });
      await box.check();
      await until(() => /- \[x\] Acheter du pain/.test(note()), 'la note cochée de nouveau');
      await box.uncheck();
      free();
      await until(() => /- \[ \] Acheter du pain/.test(note()), 'décochée malgré la réponse en retard');
      await m.waitForTimeout(700);
      assert.deepStrictEqual([asked, await box.isChecked(), await m.getByText('La tâche a changé ailleurs').count()], [[true, false], false, 0]);
    },
    async 'une tâche : déplacer, changer le texte, ouvrir sa note'() {
      const m = await open();
      await openRow(m, 'Envoyer le dossier');
      assert.match(await flat(m, '#daySheet'), /Envoyer le dossier En retard, .* Aujourd'hui Demain Lundi Autre jour Sans date Marquer comme fait Changer le texte Ouvrir la note « Tâches » Supprimer/);
      await act(m, 'Demain').click();
      await shut(m);
      await until(() => note().includes(`Envoyer le dossier 📅 ${dayN(1)}`), 'pour demain');
      await says(m, '#toast', /demain/i);
      await m.waitForFunction(() => !document.querySelector('#day .c-sec.late'));
      await openRow(m, 'Envoyer le dossier');
      assert.strictEqual(await act(m, 'Demain').getAttribute('aria-pressed'), 'true');
      await m.fill('#daySheet input[type=date]', dayN(-2));
      await until(() => note().includes(`Envoyer le dossier 📅 ${dayN(-2)}`), 'un autre jour');
      await shut(m);
      await m.waitForSelector('#day .c-sec.late');
      await openRow(m, 'Envoyer le dossier');
      await act(m, 'Changer le texte').click();
      assert.strictEqual(await m.inputValue('#daySheet textarea'), 'Envoyer le dossier');
      await m.fill('#daySheet textarea', '  ');
      await act(m, 'Enregistrer').click();
      await says(m, '#daySheet', /Il manque le texte/);
      await m.fill('#daySheet textarea', 'Envoyer le dossier de logement');
      await act(m, 'Enregistrer').click();
      await until(() => note().includes(`- [ ] Envoyer le dossier de logement 📅 ${dayN(-2)}`), 'le texte changé, la date gardée');
      await shut(m);
      await openRow(m, 'Envoyer le dossier de logement');
      await act(m, 'Ouvrir la note').click();
      await m.waitForSelector('#nread:not([hidden])');
      assert.strictEqual(await flat(m, '#ntitle'), 'Tâches');
    },
    async 'la note a changé ailleurs : dit dans la feuille, on recommence'() {
      const m = await open();
      await openRow(m, 'Ranger le garage');
      await act(m, 'Changer le texte').click();
      await m.fill('#daySheet textarea', 'Ranger tout le garage');
      // un autre PC change la ligne (la date) sans que la page le sache encore
      const raw = note().split('\n').find((l) => l.includes('Ranger le garage'));
      const r = await fetch(url + '/api/tasks/due', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'Tâches', line: note().split('\n').indexOf(raw), raw, due: dayN(3) }) });
      assert.strictEqual(r.status, 200);
      await act(m, 'Enregistrer').click();
      await says(m, '#daySheet', /La tâche a changé ailleurs\. Ton texte est gardé/);
      assert.strictEqual(await m.inputValue('#daySheet textarea'), 'Ranger tout le garage', 'le texte tapé reste');
      await act(m, 'Enregistrer').click();
      await until(() => note().includes(`Ranger tout le garage 📅 ${dayN(3)}`), 'le second essai');
      await shut(m);
    },
    async 'supprimer une tâche : cinq secondes pour annuler'() {
      const m = await open();
      await openRow(m, 'Acheter du pain');
      await act(m, 'Supprimer').click();
      await shut(m);
      await says(m, '#mundo', /Tâche supprimée.*Acheter du pain/);
      assert.strictEqual(await row(m, 'Acheter du pain').count(), 0);
      assert.ok(note().includes('Acheter du pain'), 'rien d\'écrit avant');
      await m.click('#mundoBack');
      await row(m, 'Acheter du pain').waitFor();
      await openRow(m, 'Acheter du pain');
      await act(m, 'Supprimer').click();
      await until(() => !note().includes('Acheter du pain'), 'supprimée après le délai');
      await m.waitForSelector('#mundo', { state: 'hidden' });
      // la page quittée pendant le délai : elle part tout de suite
      fs.appendFileSync(file, `- [ ] Laver la voiture 📅 ${dayN(0)}\n`);
      await row(m, 'Laver la voiture').waitFor({ timeout: 15000 });
      await openRow(m, 'Laver la voiture');
      await act(m, 'Supprimer').click();
      await says(m, '#mundo', /Laver/);
      await m.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await until(() => !note().includes('Laver la voiture'), 'partie avec la page');
    },
    async 'glisser une tâche vers la droite : supprimée, « Annuler » la remet'() {
      const m = await open();
      const up = await finger(m, await spot(m, 'Ranger'), [[90, 4]], { keep: true });
      await m.waitForSelector('#day .swdel');
      assert.match(await m.innerText('#day .swdel'), /Supprimer/);
      assert.ok(await m.$eval('#day', (e) => e.scrollWidth <= e.clientWidth), 'la page ne glisse pas de côté');
      await up();
      await still(m, 'Ranger', 'pas assez loin');
      assert.ok(await m.locator('#daySheet').isHidden(), 'la feuille ne s\'ouvre pas');
      await finger(m, await spot(m, 'Ranger'), [[190, 4], [60, 4]]);
      await still(m, 'Ranger', 'ramenée avant de lâcher');
      await finger(m, await spot(m, 'Ranger'), [[190, 6]]);
      await says(m, '#mundo', /Tâche supprimée.*Ranger/);
      assert.strictEqual(await row(m, 'Ranger').count(), 0);
      assert.ok(note().includes('Ranger'), 'rien d\'écrit avant cinq secondes');
      await m.tap('#mundoBack');
      await still(m, 'Ranger', 'annulée');
      await finger(m, await spot(m, 'Ranger'), [[190, 6]]);
      await until(() => !note().includes('Ranger'), 'supprimée après le délai');
      await m.waitForSelector('#mundo', { state: 'hidden' });
      assert.strictEqual(await m.locator('#day .swdel').count(), 0);
    },
    async 'glisser une tâche changée ailleurs : dit, rien n\'est perdu'() {
      fs.appendFileSync(file, `- [ ] Rendre le livre 📅 ${dayN(0)}\n`);
      const m = await open();
      await row(m, 'Rendre le livre').waitFor({ timeout: 15000 });
      await finger(m, await spot(m, 'Rendre le livre'), [[190, 0]]);
      await says(m, '#mundo', /Tâche supprimée/);
      const lines = note().split('\n');
      const at = lines.findIndex((l) => l.includes('Rendre le livre'));
      const r = await fetch(url + '/api/tasks/due', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'Tâches', line: at, raw: lines[at], due: dayN(1) }) });
      assert.strictEqual(r.status, 200);
      await m.waitForFunction(() => /Pas supprimée\..*La tâche a changé ailleurs/.test(document.querySelector('#mundo').textContent), null, { timeout: 12000 });
      assert.ok(note().includes(`Rendre le livre 📅 ${dayN(1)}`), 'la note garde la tâche');
      await row(m, 'Rendre le livre').waitFor();
    },
    async 'glisser : ni en défilant, ni depuis le bord, ni la case, ni vers la gauche, ni un rendez-vous'() {
      const d = DAY();
      for (let i = 0; i < 12; i++) d.tasks.push(task('Sans jour ' + i, null));
      const m = await open({ fix: d });
      const top = () => m.$eval('#day', (e) => e.scrollTop);
      let reads = 0;
      m.on('request', (r) => { if (/\/api\/dashboard/.test(r.url())) reads++; });
      await finger(m, await spot(m, 'Appeler mamie', 20), [[250, 0]]);
      await still(m, 'Appeler mamie', 'depuis le bord : le Retour de Safari');
      await finger(m, await spot(m, 'Appeler mamie'), [[-170, 0]]);
      await still(m, 'Appeler mamie', 'vers la gauche');
      const box = await row(m, 'Appeler mamie').locator('.c-ck').boundingBox();
      await finger(m, [box.x + 12, box.y + 12], [[200, 0]]);
      await still(m, 'Appeler mamie', 'depuis la case');
      assert.ok(!(await row(m, 'Appeler mamie').locator('.c-ck').isChecked()));
      await finger(m, await spot(m, 'Kiné'), [[190, 0]]);
      await still(m, 'Kiné', 'un rendez-vous');
      // le défilement, même s'il part ensuite de côté
      await m.$eval('#day', (e) => { e.scrollTop = 0; });
      await finger(m, await spot(m, 'Appeler mamie'), [[4, -160], [190, -170]]);
      assert.ok(await top() > 60, 'la page a défilé');
      await still(m, 'Appeler mamie', 'en défilant');
      // tirer pour relire, puis de côté
      await m.$eval('#day', (e) => { e.scrollTop = 0; });
      reads = 0;
      await finger(m, await spot(m, 'Résilier'), [[3, 120], [190, 125]]);
      await until(() => reads === 1, 'la journée relue');
      await still(m, 'Résilier', 'en tirant pour relire');
      // et une tâche glissée en biais ne relit rien
      reads = 0;
      await finger(m, await spot(m, 'Résilier'), [[60, 8], [70, 140]]);
      await still(m, 'Résilier', 'en biais');
      assert.strictEqual(reads, 0);
      // un toucher ouvre la feuille, la case coche
      const [x, y] = await spot(m, 'Appeler mamie');
      await m.touchscreen.tap(x, y);
      await m.waitForSelector('#daySheet:not([hidden])');
      assert.ok(await act(m, 'Supprimer').isEnabled(), 'la feuille garde « Supprimer »');
      await m.goBack(); await shut(m);
      // en retard, un autre jour, sans date
      for (const t of ['Envoyer le dossier', 'Expression écrite', 'Sans jour 3']) {
        await finger(m, await spot(m, t), [[190, 0]]);
        await m.waitForFunction((k) => document.querySelector('#mundo:not([hidden])')?.textContent.includes(k) && ![...document.querySelectorAll('#day .trow')].some((r) => r.textContent.includes(k)), t).catch(async () => { throw new Error(`${t} : ${await m.textContent('#mundo')} ; ${JSON.stringify(await row(m, t).boundingBox())}`); });
      }
      // l'écran relu sous le doigt : la ligne reste sous lui
      const up = await finger(m, await spot(m, 'Payer la cotisation'), [[100, 0]], { keep: true });
      await m.evaluate(() => loadDay());
      await m.waitForTimeout(200);
      assert.strictEqual(await m.locator('#day .swdel').count(), 1);
      await up();
      await m.waitForTimeout(150);
      assert.strictEqual(await row(m, 'Payer la cotisation').count(), 1);
      // Cortex injoignable : rien ne s'écrit, le geste non plus
      m.fix = 'down';
      await m.evaluate(() => loadDay());
      await m.waitForSelector('#day .dsay .c-say');
      await finger(m, await spot(m, 'Appeler mamie'), [[190, 0]]);
      await m.waitForTimeout(150);
      assert.strictEqual(await row(m, 'Appeler mamie').count(), 1, 'injoignable');
    },
    // mesurée à l'instant où elle est dessinée : une animation « réduite » mais lancée laisse une image décalée et transparente
    async 'l\'entrée : les lignes se posent une fois, jamais sous « Réduire les animations »'() {
      for (const [reducedMotion, want] of [['reduce', { enters: 0, left: 0, opacity: '1' }], ['no-preference', { enters: 1, left: -8, opacity: '0' }]]) {
        const m = await open({ fix: 'hang', more: { reducedMotion }, wait: false });
        await m.evaluate(() => {
          const box = document.getElementById('dayIn');
          const seen = (window.__in = { enters: 0 });
          new window.MutationObserver(() => {
            const l = box.querySelector('.c-ln');
            if (!l) return;
            if (box.classList.contains('c-enter')) seen.enters = 1;
            if (seen.left === undefined) { const s = getComputedStyle(l); seen.left = s.transform === 'none' ? 0 : new window.DOMMatrix(s.transform).m41; seen.opacity = s.opacity; }
          }).observe(box, { attributes: true, attributeFilter: ['class'], childList: true });
        });
        m.fix = DAY();
        await m.evaluate(() => loadDay());
        await m.waitForFunction(() => window.__in.left !== undefined);
        assert.deepStrictEqual(await m.evaluate(() => window.__in), want, reducedMotion);
      }
    },
    async 'glisser, avec les animations : deux de suite, sans attendre'() {
      const m = await open({ fix: DAY(), more: { reducedMotion: 'no-preference' } });
      await m.waitForTimeout(1500); // la page s'est posée
      const gone = (t) => m.waitForFunction((k) => ![...document.querySelectorAll('#day .trow')].some((r) => r.textContent.includes(k)), t);
      await finger(m, await spot(m, 'Appeler mamie'), [[80, 0]]);
      await m.waitForFunction(() => !document.querySelector('#day .swdel'));
      await still(m, 'Appeler mamie', 'revenue en glissant');
      await m.$eval('#day', (e) => { e.scrollTop = 0; });
      const [first, next] = await Promise.all(['Exercices 12', 'Résilier'].map(async (t) => { const b = await row(m, t).boundingBox(); return [180, b.y + b.height / 2]; }));
      await finger(m, first, [[190, 0]]);
      await finger(m, next, [[190, 0]]); // la première n'a pas fini de partir
      await gone('Exercices 12'); await gone('Résilier');
      await until(() => m.sent.filter(([p]) => p === '/api/tasks/remove').length === 2, 'les deux partent');
    },
    async 'glisser : le rouge sous la ligne, clair et sombre'() {
      for (const scheme of ['light', 'dark']) {
        const m = await open({ fix: DAY(), scheme });
        for (const [dx, name] of [[110, 'court'], [190, 'loin']]) {
          const up = await finger(m, await spot(m, 'Exercices 12', 150), [[dx, 0]], { keep: true });
          assert.strictEqual(await m.locator('#day .swdel.far').count(), name === 'loin' ? 1 : 0);
          await snap(m, `jour-glisser-${name}-${scheme}`);
          if (name === 'court') await up(); else await m.cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
          await still(m, 'Exercices 12', 'un geste annulé par le téléphone ne supprime rien');
        }
      }
    },
    async 'un rendez-vous : l\'heure, le titre, supprimer'() {
      const m = await open();
      assert.strictEqual(await m.evaluate(() => window.PWNED), undefined, 'le titre d\'un tiers reste du texte');
      await openEvent(m, 'Dentiste');
      assert.match(await flat(m, '#daySheet'), /Dentiste Demain, 10:00 à 11:30\. Lyon Perso.* Changer l'heure ou le jour Changer le titre Demander à l'assistant Supprimer de l'agenda/);
      await act(m, 'Changer l\'heure').click();
      await m.fill('#daySheet [name=start]', '14:00');
      assert.strictEqual(await m.inputValue('#daySheet [name=end]'), '15:30', 'il garde sa durée');
      await m.fill('#daySheet [name=end]', '13:00');
      await act(m, 'Enregistrer').click();
      await says(m, '#daySheet', /La fin doit être après le début/);
      await m.fill('#daySheet [name=end]', '15:00');
      await act(m, 'Enregistrer').click();
      await shut(m);
      assert.deepStrictEqual(cal, [['update', 'u1', { start: local(1, 14), end: local(1, 15) }]]);
      await m.waitForFunction(() => /14:00\s*Dentiste/.test(document.querySelector('#day').innerText));
      await openEvent(m, 'Dentiste');
      await act(m, 'Changer le titre').click();
      await m.fill('#daySheet [name=title]', 'Dentiste, contrôle');
      await act(m, 'Enregistrer').click();
      await shut(m);
      assert.deepStrictEqual(cal[1], ['update', 'u1', { title: 'Dentiste, contrôle' }]);
      await openEvent(m, 'Dentiste, contrôle');
      await act(m, 'Supprimer de l\'agenda').click();
      assert.strictEqual(cal.length, 2, 'demandé d\'abord');
      await act(m, 'Garder').click();
      await act(m, 'Supprimer de l\'agenda').click();
      await m.click('#daySheet .danger');
      await shut(m);
      assert.deepStrictEqual(cal[2], ['delete', 'u1']);
      await m.waitForFunction(() => !/Dentiste/.test(document.querySelector('#day').innerText));
    },
    async 'un rendez-vous qui a changé d\'identifiant, pendant que la journée se relit déjà'() {
      const m = await open({ fix: DAY() });
      const moved = DAY();
      const id = moved.events.find((e) => e.title === 'Dentiste').id;
      moved.events.find((e) => e.title === 'Dentiste').id = 'autre';
      const asked = [];
      const reads = [];
      await m.route('**/api/calendar/event', (r) => {
        const b = r.request().postDataJSON();
        asked.push([b.op, b.event]);
        return b.event === 'autre' ? r.fulfill({ json: { ok: true } }) : r.fulfill({ status: 400, json: { error: 'Événement introuvable : donne son identifiant exact.' } });
      });
      await m.route('**/api/dashboard?*', (r) => { reads.push(() => r.fulfill({ json: moved })); });
      const read = async (n) => { for (let i = 0; i < 200 && reads.length < n; i++) await m.waitForTimeout(25); assert.ok(reads.length >= n, 'la journée est relue'); };
      await openEvent(m, 'Dentiste');
      await act(m, 'Supprimer de l\'agenda').click();
      await m.click('#daySheet .danger');
      await read(1); // introuvable : la page relit la journée pour le retrouver…
      await m.evaluate(() => { loadDay(); }); // … et une autre relecture la double, comme celle qui suit une écriture
      await read(2);
      await reads[0]();
      await m.waitForTimeout(150); // la première réponse est arrivée, la seconde pas encore
      await reads[1]();
      await shut(m);
      assert.deepStrictEqual(asked, [['delete', id], ['delete', 'autre']]);
    },
    async 'un rendez-vous qui ne se modifie pas, ou se répète'() {
      const m = await open({ fix: DAY() });
      await row(m, '2 cours').click();
      await openEvent(m, 'Anglais');
      assert.match(await flat(m, '#daySheet'), /Un emploi du temps ne se modifie pas d'ici\./);
      assert.strictEqual(await act(m, 'Changer').count() + await act(m, 'Supprimer').count(), 0);
      await act(m, 'Demander à l\'assistant').click();
      await m.waitForSelector('#about:not([hidden])');
      assert.strictEqual(await flat(m, '#aboutText'), 'Anglais');
      const d = DAY();
      d.events.push(event('w', 'Séjour', '2026-12-23', '2026-12-26', { allDay: true, recurring: true }));
      const n = await open({ fix: d });
      await openEvent(n, 'Séjour');
      assert.match(await flat(n, '#daySheet'), /seule cette fois sera changée.*son jour et ses heures, dans ton agenda/);
      assert.strictEqual(await act(n, 'Changer l\'heure').count(), 0);
    },
    async 'un contrôle : les révisions, l\'assistant, le suivant'() {
      const m = await open({ fix: DAY() });
      await m.click('#day .gorow >> text=Contrôle dans 8 jours');
      assert.match(await flat(m, '#daySheet'), /Contrôle sur les dérivées Maths, jeudi 31 décembre, dans 8 jours Prévoir les révisions Interroge-moi Créer des fiches/);
      assert.strictEqual(await flat(m, '#daySheet h2 .c-hl'), 'Contrôle');
      await snap(m, 'jour-controle');
      await act(m, 'DS').click();
      assert.match(await flat(m, '#daySheet'), /DS Histoire, vendredi 8 janvier, dans 16 jours Révisions prévues/);
      await act(m, 'Contrôle sur les dérivées').click();
      await act(m, 'Prévoir les révisions').click();
      await says(m, '#toast', /Révisions ajoutées/);
      assert.deepStrictEqual(m.sent.at(-1), ['/api/school/revisions', { key: 'k1' }]);
      await shut(m);
      await m.click('#day .gorow >> text=Contrôle dans 8 jours');
      await act(m, 'Interroge-moi').click();
      await m.waitForFunction(() => document.querySelector('#chatTab').getAttribute('aria-current') === 'page');
    },
    async 'réviser : les fiches, les paquets, rien à revoir'() {
      const m = await open();
      await m.click('#day .gorow >> text=Réviser');
      await m.waitForSelector('#rcard:not([hidden]) #rq');
      await says(m, '#rprog', /^1 sur 3$/);
      await m.click('#rshow');
      assert.match(await flat(m, '#rgrades'), /À revoir demain Difficile .* Bien .* Facile .*/);
      await snap(m, 'jour-reviser');
      await m.click('#rdecks');
      assert.match(await flat(m, '#rlist'), /Tout réviser.*Maths.*Svt/i);
      await m.click('#rlist [data-deck] >> text=/svt/i');
      await says(m, '#rprog', /1 sur 1/);
      await m.click('#rshow');
      await m.click('#rgrades .g-easy');
      await says(m, '#rend', /Terminé/);
      await m.click('#rend [data-rdone]');
      await m.waitForSelector('#review', { state: 'hidden' });
      await says(m, '#day .gorow', /2/);
      // rien à revoir : dit, et les paquets restent là
      const n = await open({ fix: { ...DAY(), flashcards: { due: 0, fresh: 0, decks: [{ key: 'maths', name: 'Maths', due: 0, fresh: 0, unseen: 3, total: 20 }], aside: [] } } });
      assert.match(await flat(n, '#day .gorow'), /^Réviser Rien à revoir aujourd'hui$/);
      await n.route('**/api/flashcards/session*', (r) => r.fulfill({ json: { cards: [] } }));
      await n.route('**/api/flashcards', (r) => r.fulfill({ json: n.fix.flashcards }));
      await n.click('#day .gorow >> text=Réviser');
      await says(n, '#rend', /Rien à revoir.*Tes prochaines fiches reviennent demain\./);
      await snap(n, 'jour-reviser-vide');
    },
    async 'À valider : sa ligne ouvre la page, « Ajouter une dépense » reste'() {
      const m = await open({ fix: DAY(), wait: false });
      await m.route('**/api/pending*', (r) => r.fulfill({ json: { total: 20, spending: 12, tricount: 1, mail: 5, agenda: 2, note: 0, task: null, profile: 0 } }));
      await m.evaluate(() => loadDay());
      await says(m, '#day .gorow', /À valider.*Dépenses, mails, rendez-vous.*20/);
      await snap(m, 'jour');
      assert.strictEqual(await m.locator('#day button.gorow[data-pend]').count(), 1, 'spend.js écoute [data-pend]');
      await m.click('#day [data-pend]');
      await m.waitForSelector('#pendBox:not([hidden])');
      await m.goBack();
      await m.waitForSelector('#pendBox', { state: 'hidden' });
      // « Ajouter une dépense » reste là, même quand Mes Dépenses met longtemps à répondre
      assert.strictEqual(await m.locator('#day [data-spend-add]').count(), 0, 'pas branché');
      let answer; const slow = new Promise((r) => { answer = r; });
      await m.route('**/api/spending/form', async (r) => { await slow; await r.fulfill({ json: { account: { connected: true } } }); });
      await m.evaluate(() => { loadDay(); });
      await says(m, '#day .gorow', /À valider/);
      answer();
      await m.waitForSelector('#day [data-spend-add]');
      // un évènement du serveur : la page « À valider » le reçoit aussi
      await m.evaluate(() => { window.pendChanged = (ev) => { (window.GOT = window.GOT || []).push(ev.type); }; return fetch('/api/capture', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: '{"text":"Essai"}' }); });
      await m.waitForFunction(() => window.GOT?.length);
      await m.route('**/api/pending*', (r) => r.fulfill({ json: { total: 0 } }));
      await m.evaluate(() => loadDay());
      await m.waitForFunction(() => !/À valider/.test(document.querySelector('#day').textContent));
    },
    async 'le bilan : dimanche et lundi matin seulement'() {
      const m = await open({ fix: DAY() });
      assert.strictEqual(await m.locator('#day [data-weekly]').count(), 0);
      await m.clock.setFixedTime(new Date('2026-12-27T18:00:00+01:00'));
      await m.evaluate(() => loadDay());
      await m.waitForSelector('#day [data-weekly]');
    },
    async 'tirer pour relire'() {
      const m = await open({ fix: DAY() });
      let n = 0;
      m.on('request', (r) => { if (/\/api\/dashboard/.test(r.url())) n++; });
      const pull = (dy) => m.evaluate((d) => {
        const el = document.querySelector('#day');
        const t = (y) => new Touch({ identifier: 1, target: el, clientX: 100, clientY: y });
        const fire = (type, y, end) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: end ? [] : [t(y)], changedTouches: [t(y)] }));
        fire('touchstart', 200); fire('touchmove', 200 + d / 2); fire('touchmove', 200 + d); fire('touchend', 200 + d, true);
      }, dy);
      await pull(40); await m.waitForTimeout(150);
      assert.strictEqual(n, 0, 'un petit geste ne relit rien');
      await pull(220);
      await until(() => n === 1, 'la journée relue');
    },
    async 'cibles, clair et sombre, captures'() {
      const wrong = [];
      for (const scheme of ['light', 'dark']) {
        const m = await open({ fix: DAY(), scheme });
        const look = async (name) => {
          wrong.push(...(await m.evaluate(() => {
            const bad = [];
            const top = document.querySelector('.panel:not([hidden])') || document.querySelector('#day');
            for (const el of top.querySelectorAll('button, input, textarea')) {
              const r = (el.matches('.c-ck, [type=date]') && el.closest('label') ? el.closest('label') : el).getBoundingClientRect();
              if (r.width && r.top < innerHeight && r.bottom > 0 && (r.width < 43.5 || r.height < 43.5)) bad.push(`${el.className || el.name} « ${el.textContent.trim().slice(0, 25)} » ${Math.round(r.width)}×${Math.round(r.height)}`);
              if (el.matches('input:not([type=checkbox]), textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) bad.push('champ trop petit ' + el.name);
            }
            if (document.documentElement.scrollWidth > document.documentElement.clientWidth) bad.push('dépasse');
            return bad;
          })).map((x) => `${name} ${scheme} : ${x}`));
          await snap(m, `jour-${name}-${scheme}`);
        };
        await look('haut');
        await m.$eval('#day', (e) => { e.scrollTop = e.scrollHeight; });
        await look('bas');
        await m.$eval('#day', (e) => { e.scrollTop = 0; });
        await openRow(m, 'Envoyer le dossier'); await look('tache');
        await act(m, 'Changer le texte').click(); await look('texte');
        await m.goBack(); await shut(m);
        await openEvent(m, 'Kiné'); await look('evenement');
        await act(m, 'Changer l\'heure').click(); await look('heure');
        await m.goBack(); await shut(m);
      }
      assert.deepStrictEqual(wrong, []);
    },
    async 'au clavier et au lecteur d\'écran'() {
      const m = await open({ fix: DAY() });
      assert.strictEqual(await row(m, 'Appeler mamie').locator('.c-ck').getAttribute('aria-label'), 'Terminer : Appeler mamie');
      await row(m, 'Appeler mamie').locator('.ttext').focus();
      await m.keyboard.press('Enter');
      await m.waitForSelector('#daySheet:not([hidden])');
      assert.strictEqual(await m.evaluate(() => document.activeElement.id), 'daySheetTitle');
      assert.ok(await m.evaluate(() => document.querySelector('#day').inert));
      await m.evaluate(() => loadDay()); // l'écran redessiné dessous
      await m.waitForTimeout(150);
      await m.keyboard.press('Escape');
      await shut(m);
      assert.match(await m.evaluate(() => document.activeElement.textContent), /Appeler mamie/, 'le focus revient sur sa ligne');
    },
  };

  let failed = 0;
  const only = process.env.CORTEX_DAY_SCENE;
  try {
    for (const [name, run] of Object.entries(scenes)) {
      if (only && !name.includes(only)) continue;
      try { await run(); if (only) console.log('  ok', name); } catch (e) { failed++; console.error(`✗ ${name}\n`, e.stack || e); }
      for (const c of chrome.contexts()) await c.close();
    }
    assert.deepStrictEqual(errors, []);
  } catch (e) { failed++; console.error(e); }
  await chrome.close();
  srv.close(); srv.server.closeAllConnections?.();
  if (failed) { console.error(`${failed} scène(s) en échec`); process.exit(1); }
  console.log('phone day: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
