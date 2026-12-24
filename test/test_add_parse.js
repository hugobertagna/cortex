// « Ajouter, une seule case » (public/add-parse.js): which kind a sentence is, what is understood and where it is written
// (what the box highlights), what is missing, the request sent, what the box must know. Then the box itself
// (public/add-box.js) in Chromium: kinds, facts corrected in place, keyboard, failures, nothing sent by Entrée for an expense.
'use strict';
/* global document, getComputedStyle, window -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const A = require(repo + '/public/add-parse');
const T = require(repo + '/public/task-parse');
const now = new Date(2026, 11, 23, 10, 20); // mercredi
const categories = ['Alimentation', 'Transport', 'Loisirs', 'Revenus'].map((name) => ({ name }));
const ctx = { categories, canSpend: true, subjects: ['Spé théâtre', ...T.SUBJECTS] };
const u = (s, o = {}) => A.understand(s, now, { ...ctx, ...o });
const lit = (s, o) => u(s, o).marks.map((m) => [m.what, s.slice(m.from, m.to)]);

// ---------- the kind: the first rule that is true ----------
for (const [s, kind] of [
  ['https://exemple.fr/article?x=1', 'link'], ['  https://exemple.fr  ', 'link'], ['Lire https://exemple.fr demain', 'task'],
  ['note : rappeler que le casier est au 2e', 'note'], ['Note rapide: vélo', 'note'], ['Noter les heures', 'task'], ['note : 12 € à 15h', 'note'],
  ['courses 34,20 € Carrefour', 'spend'], ['déjeuner 12 €', 'spend'], ['loyer 600 euros', 'spend'], ['Boulanger 4€50', 'spend'], ['bière 4 €', 'spend'], ['train 25 € vendredi 15h30', 'spend'],
  ['Payer 50 € à Jules', 'task'], ['Rembourser Léa 12 euros demain', 'task'], ['Récupérer 20 € chez Paul', 'task'], ['courses 34', 'task'], ['2 europes', 'task'],
  ['coiffeur vendredi 15h30', 'event'], ['Kiné à 14h', 'event'], ['Match à Voiron samedi de 14h à 16h', 'event'], ['DS de maths jeudi à 10h', 'event'],
  ['DM de maths pour jeudi', 'devoir'], ['Rendre le DM vendredi', 'devoir'], ['exposé lundi', 'devoir'], ['Exercices 4 à 7', 'devoir'], ['Spé théâtre : apprendre la scène 2', 'devoir'], ['DS lundi', 'devoir'],
  ['Dentiste demain', 'task'], ['on part ds une semaine', 'task'], ['contrôle technique lundi', 'task'], ['écouter de la musique', 'task'], ['Réviser 3h demain', 'task'], ['', 'task'],
]) assert.strictEqual(u(s).kind, kind, `« ${s} »`);
assert.strictEqual(u('courses 34 €', { canSpend: false }).kind, 'task', 'sans Mes Dépenses, le montant reste dans la tâche');
assert.strictEqual(u('courses 34 €', { canSpend: false }).title, 'Courses 34 €');

// ---------- what is understood, and where ----------
const pick = (o, ...k) => k.map((x) => o[x]);
assert.deepStrictEqual(pick(u('coiffeur vendredi 15h30'), 'title', 'date', 'time', 'end'), ['Coiffeur', '2026-12-25', '15:30', null]);
assert.deepStrictEqual(lit('coiffeur vendredi 15h30'), [['date', 'vendredi'], ['time', '15h30']]);
assert.deepStrictEqual(pick(u('Match à Voiron samedi de 14h à 16h'), 'title', 'date', 'time', 'end'), ['Match à Voiron', '2026-12-26', '14:00', '16:00']);
assert.deepStrictEqual(lit('à 14h  kiné   demain'), [['time', 'à 14h'], ['date', 'demain']], 'l\'heure avant le jour, espaces doubles');
assert.deepStrictEqual(lit('demain soir 20h ciné'), [['date', 'demain soir'], ['time', '20h']]);
assert.deepStrictEqual(lit('ciné ce soir à 20h30'), [['date', 'ce soir'], ['time', 'à 20h30']]);
assert.deepStrictEqual(pick(u('Rendre le DM de maths pour jeudi !!'), 'title', 'date', 'subject', 'important'), ['Rendre le DM de maths', '2026-12-24', 'Maths', true]);
assert.deepStrictEqual(lit('Rendre le DM de maths pour jeudi !!'), [['subject', 'maths'], ['date', 'pour jeudi'], ['important', '!!']]);
assert.deepStrictEqual(lit('HG : fiche pour lundi'), [['subject', 'HG'], ['date', 'pour lundi']]);
assert.deepStrictEqual(lit('Spé théâtre : apprendre la scène 2'), [['subject', 'Spé théâtre']]);
assert.deepStrictEqual(pick(u('courses 34,20 € Carrefour hier'), 'title', 'amount', 'date', 'category'), ['Courses Carrefour', 34.2, '2026-12-22', 'Alimentation']);
assert.deepStrictEqual(lit('courses 34,20 € Carrefour hier'), [['amount', '34,20 €'], ['date', 'hier']]);
assert.strictEqual(u('pizza 12 € et bière 5 €').amount, null, 'deux montants : à dire');
assert.deepStrictEqual(pick(u('note : idée\nde vélo'), 'title', 'date'), ['idée\nde vélo', null]);
assert.deepStrictEqual(lit('note : idée'), [['note', 'note :']]);
assert.deepStrictEqual(lit('https://a.fr/b'), [['url', 'https://a.fr/b']]);
assert.strictEqual(u('Lire https://exemple.fr demain').url, 'https://exemple.fr', 'un lien parmi d\'autres mots : proposé, pas choisi');
assert.deepStrictEqual(pick(u('Dentiste demain'), 'title', 'date', 'time'), ['Dentiste', '2026-12-24', null]);
// every mark is a piece of what was typed, in order, never two on the same letters
for (const s of ['Rendre  le DM de maths\tpour jeudi !!', 'urgent : appeler Paul demain', '  coiffeur   vendredi   15h30  ', 'courses samedi 34,20 € Carrefour', 'cafe\u0301 2,50 € hier', 'réviser l\'éco pour le 12/01', '€€€', '12/12 12/12 12h 12h']) {
  for (const kind of [null, ...A.KINDS]) {
    let at = 0;
    for (const m of u(s, { kind }).marks) { assert.ok(m.from >= at && m.to > m.from && m.to <= s.length, `${kind} ${s}`); assert.ok(!/^\s|\s$/.test(s.slice(m.from, m.to)), `${kind} « ${s.slice(m.from, m.to)} »`); at = m.to; }
  }
}
// the same reading as the task route itself: the day highlighted is the day kept
for (const s of ['DM pour le 15 janvier', 'Dentiste le 12/01', 'rdv lundi en huit', 'dans 3 jours', 'fin du mois', 'cette nuit']) assert.strictEqual(T.marks(s, now).some((m) => m.what === 'date'), Boolean(T.parseQuick(s, now).due), s);

// ---------- another kind, chosen by the user ----------
assert.deepStrictEqual(pick(u('coiffeur vendredi 15h30', { kind: 'task' }), 'kind', 'title', 'date', 'time'), ['task', 'Coiffeur 15h30', '2026-12-25', null], 'en tâche, l\'heure reste dans le texte');
assert.deepStrictEqual(pick(u('Dentiste demain', { kind: 'event' }), 'title', 'date', 'time'), ['Dentiste', '2026-12-24', null]);
// le jour touché dans le calendrier : pris si la phrase n'en dit pas un autre, et une heure seule est alors une heure
const on = (s) => pick(u(s, { kind: 'event', day: '2027-01-07' }), 'title', 'date', 'time', 'end');
assert.deepStrictEqual(on('Coiffeur 15h30'), ['Coiffeur', '2027-01-07', '15:30', null]);
assert.deepStrictEqual(on('Coiffeur à 15h30'), ['Coiffeur', '2027-01-07', '15:30', null], 'ni aujourd\'hui ni demain');
assert.deepStrictEqual(on('Piscine de 14h à 16h'), ['Piscine', '2027-01-07', '14:00', '16:00']);
assert.deepStrictEqual(on('Dentiste'), ['Dentiste', '2027-01-07', null, null]);
assert.deepStrictEqual(on('Coiffeur vendredi 15h30'), ['Coiffeur', '2026-12-25', '15:30', null], 'le jour écrit gagne');
assert.deepStrictEqual(on('Réviser 3h'), ['Réviser 3h', '2027-01-07', null, null], 'une durée');
assert.deepStrictEqual(u('Coiffeur 15h30', { kind: 'event', day: '2027-01-07' }).marks.map((m) => m.what), ['time']);
assert.deepStrictEqual(pick(u('Coiffeur 15h30'), 'kind', 'title', 'time'), ['task', 'Coiffeur 15h30', null], 'sans jour touché, comme avant');
assert.strictEqual(u('Maths : exercices 4 à 7', { kind: 'task' }).title, 'Maths : Exercices 4 à 7', 'la matière n\'est pas perdue');
assert.strictEqual(u('Acheter un livre de maths', { kind: 'task' }).title, 'Acheter un livre de maths');
assert.deepStrictEqual(pick(u('courses 34', { kind: 'spend' }), 'title', 'amount'), ['Courses', 34]);
assert.strictEqual(u('https://a.fr', { kind: 'task' }).title, 'https://a.fr');
assert.strictEqual(u('x', { kind: 'constructor' }).kind, 'task');

// ---------- what is missing, the request ----------
const names = (k, v) => A.missing(k, v).map((x) => x[0]);
assert.deepStrictEqual(names('task', { title: 'x' }), []);
assert.deepStrictEqual(names('note', { title: '' }), ['text']);
assert.deepStrictEqual(names('event', { title: 'x', date: '2026-12-24' }), ['time', 'calendar']);
assert.deepStrictEqual(names('spend', { title: 'x', amount: 3, date: '2026-12-24', shared: true }), ['category', 'myShare']);
assert.deepStrictEqual(names('spend', { title: 'x', amount: 3, date: '2026-12-24', category: 'Loisirs', shared: true, myShare: 0 }), []);
const ID = 'a'.repeat(32);
assert.deepStrictEqual(JSON.parse(JSON.stringify(A.request('task', { title: 'Lait', date: '2026-12-24', important: true, project: 'Club' }, ID))), { path: '/api/tasks', body: { text: 'Lait', due: '2026-12-24', important: true, kind: 'task', project: 'Club', once: ID } });
assert.deepStrictEqual(JSON.parse(JSON.stringify(A.request('devoir', { title: 'DM', subject: 'Maths' }))), { path: '/api/tasks', body: { text: 'DM', important: false, kind: 'devoir', subject: 'Maths' } });
const calendar = { account: 'c1', calendar: 'Perso', id: 'k', label: 'Perso' };
const ev = A.request('event', { title: 'Coiffeur', date: '2026-12-25', time: '15:30', calendar }, ID);
assert.deepStrictEqual([ev.path, ev.body.op, ev.body.accountId, ev.body.calendarId, new Date(ev.body.start).getHours(), Date.parse(ev.body.end) - Date.parse(ev.body.start), ev.body.once], ['/api/calendar/event', 'create', 'c1', 'k', 15, 36e5, undefined]);
assert.throws(() => A.request('event', { title: 'x', date: '2026-12-25', time: '15:30', end: '15:00', calendar }), /fin doit être après/);
assert.throws(() => A.request('event', { title: 'x', date: '2026-12-25', time: '3', calendar }), /illisible/);
assert.throws(() => A.request('/api/note', {}), /inconnu/);
assert.deepStrictEqual(A.request('link', { url: 'https://a.fr' }, ID), { path: '/api/read-later', body: { url: 'https://a.fr', once: ID } });
assert.deepStrictEqual(A.request('link', { url: 'https://a.fr', keep: false }), { path: '/api/capture', body: { text: 'https://a.fr' } });
assert.deepStrictEqual(A.request('spend', { title: 'Café', amount: 2.5, date: '2026-12-23', category: 'Loisirs', shared: true, myShare: 1, sharedWith: 'Léa', anyway: ['7'] }, ID).body, { id: ID, desc: 'Café', amount: 2.5, date: '2026-12-23', category: 'Loisirs', shared: true, myShare: 1, sharedWith: 'Léa', anyway: ['7'] });

(async () => {
  // ---------- what the box must know ----------
  const answers = {
    '/api/dashboard?days=1': { subjects: ['Maths'], projects: [{ name: 'Club' }, { name: 'Vieux', archived: true }], writable: [calendar] },
    '/api/calendar/favorite': { writable: [calendar], chosen: calendar },
    '/api/spending/form': { account: { connected: true }, categories: [{ name: 'Loisirs', icon: '🎬', budget: 50 }, { name: 'Revenus' }] },
  };
  const get = (over = {}) => async (p) => { const a = p in over ? over[p] : answers[p]; if (!a) throw new Error('coupé'); return a; };
  assert.deepStrictEqual(await A.context(get()), { subjects: ['Maths'], projects: ['Club'], calendars: [calendar], calendar, canEvent: true, canSpend: true, categories: [{ name: 'Loisirs', icon: '🎬' }] });
  const off = await A.context(get({ '/api/dashboard?days=1': null, '/api/calendar/favorite': null, '/api/spending/form': null }));
  assert.deepStrictEqual([off.canEvent, off.canSpend], [null, false], 'pas de réponse : jamais « aucun agenda »');
  assert.strictEqual((await A.context(get({ '/api/calendar/favorite': { writable: [], chosen: null } }))).canEvent, false);
  assert.strictEqual((await A.context(get({ '/api/spending/form': { account: { connected: true }, error: 'panne' } }))).canSpend, false);
  await box();
  console.log('add parse : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// The box in the quick capture window (public/capture.html), a real server, a fake iCloud, a fake Mes Dépenses.
async function box() {
  let chrome;
  try { chrome = await require('./browser').chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('(essai dans le navigateur sauté)'); return;
  }
  const { fakeApp, WRITE } = require('./fakes/mes-depenses');
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'case-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ id: 'c1', type: 'caldav', label: 'iCloud', user: 'lea@exemple.fr', server: 'http://127.0.0.1:9/', secret: 'plain:' + Buffer.from('abcd').toString('base64') }]));
  fs.writeFileSync(path.join(dir, 'calendar', 'c1.json'), JSON.stringify({ synced: 1, events: [] }));
  const app = await fakeApp();
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const ics = []; let deny = null;
  srv.accounts.deps.calendar = { ...srv.accounts.deps.calendar, syncCalDav: async () => ({ events: [], calendars: ['Perso'] }), calDavCreate: async (o) => { if (deny) throw new Error(deny); ics.push(o.ics); } };
  const errors = [];
  const shots = process.env.CORTEX_SHOTS;
  const lines = (f) => { try { return fs.readFileSync(path.join(vaultDir, f), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- ')); } catch { return []; } };
  const day = (n) => T.ymd(T.addDays(new Date(), n));
  try {
    const conn = await fetch(srv.url + '/api/spending/account', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ url: app.url, key: WRITE }) });
    assert.strictEqual(conn.status, 200, await conn.text());
    for (const colorScheme of ['dark', 'light']) {
      const c = await chrome.newContext({ viewport: { width: 640, height: 344 }, colorScheme, reducedMotion: 'reduce' });
      await require('./env').browserTrust(c, srv);
      await c.addInitScript(() => { try { localStorage.setItem('cortexTheme', 'system'); } catch { /* */ } });
      const page = await c.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); });
      await page.goto(srv.url + '/capture.html');
      await page.waitForSelector('[data-k=spend]:not([hidden])');
      const type = (s) => page.fill('#capInput', s);
      const kind = () => page.getAttribute('[data-k][aria-pressed=true]', 'data-k');
      const facts = () => page.$$eval('.c-facts > *', (l) => l.map((x) => x.textContent.trim() + (x.classList.contains('miss') ? ' (vide)' : '')));
      const marks = () => page.$$eval('.c-ghost mark', (l) => l.map((x) => x.textContent));
      const goText = () => page.textContent('[data-go]');
      const done = async (re) => { await page.waitForFunction(() => document.querySelector('#capDone').textContent); assert.match(await page.textContent('#capDone'), re); assert.strictEqual(await page.inputValue('#capInput'), ''); };
      const notice = async (re) => { await page.waitForSelector('.c-add-note .c-say'); assert.match(await page.textContent('.c-add-note'), re); };
      const active = () => page.evaluate(() => document.activeElement.id || document.activeElement.dataset.k || document.activeElement.dataset.f || document.activeElement.name || (document.activeElement.hasAttribute('data-go') ? 'go' : document.activeElement.tagName));

      // what was asked for: « coiffeur vendredi 15h30 » is an appointment
      await type('coiffeur vendredi 15h30');
      assert.deepStrictEqual([await kind(), await marks(), await goText()], ['event', ['vendredi', '15h30'], 'Mettre à l\'agenda']);
      const f = await facts();
      assert.deepStrictEqual([/^(ven\.|Demain)/.test(f[0]), ...f.slice(1)], [true, '15:30, 1 h', 'Lieu (vide)', 'iCloud']);
      // the copy under the field and the field itself lay the words at the same place
      const same = await page.evaluate(() => { const a = document.querySelector('#capInput').getBoundingClientRect(); const b = document.querySelector('.c-ghost').getBoundingClientRect(); return [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height]; });
      assert.ok(same.every((x) => Math.abs(x) < 1), String(same));
      if (shots) await page.screenshot({ path: path.join(shots, `case-rdv-${colorScheme}.png`) });
      const over = await page.evaluate(() => document.querySelector('[data-go]').getBoundingClientRect().bottom - window.innerHeight);
      assert.ok(over < 0, 'le bouton tient dans la fenêtre');
      // the focus is seen on the ink and on the panel, in both themes
      await page.focus('[data-f=date]'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => { const g = (e) => getComputedStyle(e); const d = document.querySelector('[data-f=date]'); return [g(d).outlineStyle, g(d).outlineColor, g(document.querySelector('.c-add-got')).backgroundColor]; });
      assert.ok(ring[0] === 'solid' && ring[1] !== ring[2], 'contour du focus : ' + ring);
      await page.focus('#capInput');
      if (colorScheme === 'light') { await c.close(); continue; }
      // a place given in its fact, by the keyboard alone: Tab to the kind, Tab to the facts, Entrée opens, Entrée closes
      await page.keyboard.press('Tab'); assert.strictEqual(await active(), 'event', 'un seul arrêt pour les types');
      await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
      assert.strictEqual(await active(), 'place');
      await page.keyboard.press('Enter'); await page.keyboard.type('Lyon <b>3</b>'); await page.keyboard.press('Enter');
      assert.deepStrictEqual([await active(), (await facts())[2]], ['place', 'Lyon <b>3</b>'], 'le focus revient sur la puce, le texte reste du texte');
      deny = 'Refusé par iCloud.';
      await page.press('#capInput', 'Enter');
      await notice(/Refusé par iCloud\./);
      assert.strictEqual(await page.inputValue('#capInput'), 'coiffeur vendredi 15h30', 'la phrase reste');
      assert.strictEqual((await facts())[2], 'Lyon <b>3</b>', 'et ce qui était corrigé');
      if (shots) await page.screenshot({ path: path.join(shots, 'case-echec-dark.png') });
      deny = null;
      await page.press('#capInput', 'Enter');
      await done(/^« Coiffeur » ajouté à l'agenda, .* à 15:30$/);
      assert.strictEqual(ics.length, 1);
      assert.match(ics[0], /SUMMARY:Coiffeur\r/); assert.match(ics[0], /LOCATION:Lyon <b>3<\/b>/);
      assert.strictEqual(await active(), 'capInput');
      assert.deepStrictEqual(lines('Tâches.md'), [], 'pas une tâche en plus');

      // no hour: a task, « Quelle heure ? » in dashes; given, it is an appointment
      await type('Dentiste demain');
      assert.deepStrictEqual([await kind(), await facts()], ['task', [`Demain, ${new Date(day(1) + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`, 'Quelle heure ? (vide)', 'Important (vide)']]);
      await page.click('[data-f=time]');
      await page.fill('[name=time]', '09:15');
      assert.strictEqual(await kind(), 'event');
      assert.strictEqual(await active(), 'time', 'la puce reste ouverte pendant la saisie');
      await page.click('[data-go]');
      await done(/^« Dentiste » ajouté à l'agenda, demain à 09:15$/);
      assert.strictEqual(ics.length, 2);

      // another kind, chosen with a click, kept while typing; the arrows too
      await type('Match samedi 14h');
      await page.click('[data-k=task]');
      assert.strictEqual(await active(), 'capInput');
      await page.keyboard.type(' à Voiron');
      assert.strictEqual(await kind(), 'task', 'gardé jusqu\'à l\'ajout');
      await page.keyboard.press('Tab'); await page.keyboard.press('ArrowRight');
      assert.deepStrictEqual([await kind(), await active()], ['devoir', 'devoir']);
      await page.keyboard.press('ArrowLeft');
      await page.click('[data-f=important]');
      await page.press('#capInput', 'Enter');
      await done(/^Ajouté dans Tâches/);
      assert.match(lines('Tâches.md')[0], /^- \[ \] Match 14h à Voiron ⏫ 📅 \d{4}/);
      assert.strictEqual(await kind(), 'task');
      // homework: the subject corrected in its list
      await type('Rendre le DM pour demain');
      assert.deepStrictEqual([await kind(), (await facts())[0]], ['devoir', 'Matière (vide)']);
      await page.click('[data-f=subject]'); await page.selectOption('[name=subject]', 'Maths');
      await page.press('#capInput', 'Enter');
      await done(/^Ajouté dans Devoirs · Maths · demain$/);
      assert.match(fs.readFileSync(path.join(vaultDir, 'Devoirs.md'), 'utf8'), new RegExp(`## Maths\\n+- \\[ \\] Rendre le DM 📅 ${day(1)}`));

      // an expense never leaves with Entrée
      await type('courses 34,20 € Carrefour hier');
      assert.strictEqual(await kind(), 'spend');
      assert.deepStrictEqual((await facts()).slice(0, 1).concat((await facts()).slice(2)), ['34,20\u00a0€', 'Alimentation', 'Partagée ? (vide)']);
      await page.press('#capInput', 'Enter');
      assert.strictEqual(await active(), 'go', 'Entrée mène au bouton');
      assert.strictEqual(app.db.expenses.length, 0);
      await page.click('[data-f=shared]');
      assert.strictEqual(await active(), 'myShare', 'ta part, tout de suite');
      await page.keyboard.press('Enter');
      await page.click('[data-go]');
      await notice(/Il manque ta part\./);
      assert.strictEqual(app.db.expenses.length, 0);
      await page.fill('[name=myShare]', '10'); await page.keyboard.press('Enter');
      if (shots) await page.screenshot({ path: path.join(shots, 'case-depense-dark.png') });
      await page.click('[data-go]');
      await done(/^« Courses Carrefour » ajoutée à Mes Dépenses$/);
      assert.deepStrictEqual(app.db.expenses.map((e) => [e.desc, e.amount, e.myShare, e.date, e.category]), [['Courses Carrefour', 34.2, 10, day(-1), 'Alimentation']]);
      // the same again: « Déjà envoyée ? », then the user's own click
      await type('courses 34,20 € Carrefour hier');
      await page.click('[data-go]');
      await notice(/Déjà envoyée \? « Courses Carrefour », 34,20\s€, le .*déjà dans Mes Dépenses/);
      assert.strictEqual(app.db.expenses.length, 1);
      await page.click('.c-add-note button:has-text("Ajouter quand même")');
      await done(/ajoutée à Mes Dépenses/);
      assert.strictEqual(app.db.expenses.length, 2);

      // a note keeps its lines
      await type('note : idée');
      assert.strictEqual(await kind(), 'note');
      await page.press('#capInput', 'End'); await page.press('#capInput', 'Shift+Enter'); await page.keyboard.type('de vélo');
      await page.press('#capInput', 'Enter');
      await done(/^Note rapide ajoutée au journal du jour/);
      assert.match(fs.readFileSync(path.join(vaultDir, 'Journal', day(0) + '.md'), 'utf8'), /- \d\d:\d\d idée\n\s+de vélo/);
      // HTML typed is text
      await type('<img src=x onerror=alert(1)> demain');
      assert.strictEqual(await page.$('#capBox img'), null);
      assert.deepStrictEqual(await marks(), ['demain']);
      // Échap closes the open fact first, then the window (the field emptied)
      await page.click('[data-f=date]'); await page.keyboard.press('Escape');
      assert.deepStrictEqual([await active(), (await page.inputValue('#capInput')).length > 0], ['date', true]);
      // slow: sent before the calendars are read, it waits for them, then goes
      let free; const go = new Promise((r) => { free = r; });
      await page.route('**/api/calendar/favorite', async (r) => { await go; await r.continue(); });
      await page.reload();
      await type('Dentiste demain 9h');
      await page.press('#capInput', 'Enter');
      await page.waitForSelector('[data-go]:disabled .c-spin');
      assert.strictEqual((await page.textContent('.c-add-note')).trim(), '', 'elle attend, rien à refaire');
      free();
      await done(/Dentiste/);
      await page.unroute('**/api/calendar/favorite');
      assert.match(ics.pop(), /Dentiste/);
      // no calendar, no Mes Dépenses: said, never sent
      await page.route('**/api/calendar/favorite', (r) => r.fulfill({ contentType: 'application/json', body: '{"writable":[],"chosen":null}' }));
      await page.route('**/api/spending/form', (r) => r.fulfill({ contentType: 'application/json', body: '{"account":{"connected":false}}' }));
      await page.reload();
      await type('Kiné demain 15h, 20 €');
      await notice(/Aucun agenda que Cortex peut modifier\. Branche-le dans la fenêtre de Cortex, « Mails et agendas »/);
      assert.deepStrictEqual([await kind(), await page.isVisible('[data-k=spend]'), await page.isVisible('[data-go]')], ['event', false, false]);
      if (shots) await page.screenshot({ path: path.join(shots, 'case-sans-agenda-dark.png') });
      await page.press('#capInput', 'Enter');
      await page.click('.c-add-note button:has-text("En faire une tâche")');
      await page.press('#capInput', 'Enter');
      await done(/^Ajouté dans Tâches · demain$/);
      assert.ok(lines('Tâches.md').some((l) => /Kiné 15h, 20 €/.test(l)), lines('Tâches.md').join('\n'));
      assert.strictEqual(ics.length, 2);
      await c.close();
    }
    assert.deepStrictEqual(errors, []);
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); app.close?.(); }
}
