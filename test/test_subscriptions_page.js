// « Récurrentes » de l'écran Argent et le point argent du bilan de la semaine, de bout en bout : le vrai serveur, une fausse
// banque, un faux Mes Dépenses, PC et téléphone, clair et sombre. Ce que l'utilisateur répond est gardé chiffré, l'assistant
// est refusé, rien n'est écrit dans Mes Dépenses ni dans la note du bilan. Tout est inventé ; la partie écran est sautée sans
// Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, innerWidth, window, goScreen, openWeekly -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'subscriptions-page-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { dataDir } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { linesOf, spanOf } = require(repo + '/lib/money-week');
const View = require(repo + '/public/subscriptions-view.js');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');

const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// le jour d'il y a `ago` jours, `months` mois plus tôt ; le 31 devient le dernier jour d'un mois plus court
const back = (ago, months = 0) => { const n = new Date(); const d = new Date(n.getFullYear(), n.getMonth(), n.getDate() - ago, 12); const end = new Date(d.getFullYear(), d.getMonth() - months + 1, 0).getDate(); return ymd(new Date(d.getFullYear(), d.getMonth() - months, Math.min(d.getDate(), end), 12)); };
const each = (ago, count, make) => Array.from({ length: count }, (_, i) => make(back(ago, i), i));
const direct = (who, amount, day, ref) => ({ ref, label: `PRELEVEMENT DE ${who} REF : AB12`, amount: -amount, bookedOn: day, paidOn: null });

function world() {
  return [
    ...each(12, 5, (d, i) => op('ZIKMU.COM', i ? 10.99 : 12.99, d, { ref: 'z' + i })), // une hausse
    ...each(9, 5, (d, i) => direct('SALLE KRONO', 29.9, d, 'k' + i)), direct('SALLE KRONO', 29.9, back(6), 'k-bis'), // débitée deux fois
    ...each(20, 5, (d, i) => direct('TELEFIB MOBILE', 9.99, d, 't' + i)),
    ...each(3, 4, (d, i) => op('NUAGEO <b>', 2.99, d, { ref: 'n' + i })),
    ...Array.from({ length: 20 }, (_, i) => op('SUPERMARCHE U', 18 + (i * 7.3) % 30, back(i * 7 + 2), { ref: 's' + i })),
    { ref: 'ami', label: 'VIREMENT A MLE LINA DORVAL COURSES', amount: -30, bookedOn: back(4), paidOn: null },
  ];
}

// ---------- un débit dont le jour est passé, sans page ----------
{
  const s = { key: 'k', name: 'Salle Krono', price: 29.9, times: 1, pace: 1, on: 5, last: '2026-11-05', next: '2026-12-05', late: true, perMonth: 29.9, paid: [] };
  const d = { connected: true, list: [s], ended: [], not: [], alerts: [], month: { total: 29.9, left: 0, count: 0, late: 29.9 } };
  const text = (html) => plain(html.replace(/<[^>]*>/g, ' '));
  assert.match(text(View.listHtml({ ...d, lastRead: Date.parse('2026-12-03T08:00') })), /Encore à venir ce mois-ci 0,00 € 29,90 € attendus avant aujourd'hui, pas encore vus sur ton compte\./);
  assert.match(text(View.oneHtml(s, { lastRead: Date.parse('2026-12-03T08:00') })), /Attendu le 5 décembre\. Ta banque n'a pas été relue depuis\./);
  assert.match(text(View.oneHtml(s, { lastRead: Date.parse('2026-12-08T08:00') })), /Attendu le 5 décembre, pas encore débité\./);
}

// ---------- le point argent, sans page ----------
{
  const month = { spent: 612.4, budget: { planned: 430, spent: 406 }, categories: [{ name: 'Loisirs', spent: 92, budget: 80 }, { name: 'Transport', spent: 43, budget: 40 }, { name: 'Alimentation', spent: 210, budget: 250 }, { name: 'Sorties', spent: 61, budget: 60 }, { name: 'Autre', spent: 9, budget: null }] };
  const on = (week, today) => linesOf({ span: spanOf(week, today), spent: 84.5, month, coming: { count: 2, total: 25.98 }, cards: { count: 3, more: false } }).map((l) => plain(`${l.label} : ${l.value}`));
  assert.deepStrictEqual(on('2026-12-28', '2026-12-30'), ['Dépensé cette semaine : 84,50 €', 'Dépensé en décembre : 612,40 €, dont 406 € sur 430 € de budget', 'Au-dessus du budget : Loisirs (+12 €), Transport (+3 €) et 1 autre', 'Abonnements la semaine prochaine : 25,98 € (2 débits)', 'À valider : 3 cartes']);
  assert.deepStrictEqual(spanOf('2026-12-28', '2027-01-05'), { from: '2026-12-28', to: '2027-01-03', month: '2027-01', current: false, near: true, next: '2027-01-04', nextEnd: '2027-01-10' }, 'une semaine à cheval sur deux années');
  assert.deepStrictEqual(on('2026-11-02', '2026-12-30').length, 3, 'une vieille semaine : ni ce qui vient, ni ce qui attend');
  assert.deepStrictEqual(linesOf({ span: spanOf('2026-12-28', '2026-12-30') }), [], 'rien de branché : rien');
  assert.strictEqual(View.pointHtml([]), '');
  assert.ok(!/<b>|onerror=/.test(View.pointHtml([{ kind: 'over', label: '<b>', value: '<img onerror=1>' }]).replace(/&lt;.*?&gt;/g, '')), 'tout est échappé');
}

(async () => {
  const mk = new MasterKey({ dir: path.join(base, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  const app = await fakeApp();
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const bank = fakeBank(world());
  Object.assign(bank, { lastRead: Date.now() - 60e3, until: Date.now() + 90 * 864e5, readsLeft: 2 });
  app.db.expenses = [{ id: 'y1', desc: 'Outildesign', note: '', amount: 59.99, category: 'Abonnements', date: back(40, 12), myShare: null, sharedWith: '' }, { id: 'w1', desc: 'Marché', note: '', amount: 31.5, category: 'Alimentation', date: back(0), myShare: null, sharedWith: '' }];
  bank.list.push(op('OUTILDESIGN PRO', 59.99, back(40), { ref: 'o1' }));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, bank });
  const at = `http://localhost:${srv.port}`;
  const head = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const get = async (p, h = {}) => { const r = await fetch(at + p, { headers: { ...head, ...h } }); return { status: r.status, body: await r.json() }; };
  const post = async (p, body, h = {}) => { const r = await fetch(at + p, { method: 'POST', headers: { ...head, ...h }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const writes = () => app.db.seen.filter((x) => !/^GET|\/api\/bank$/.test(typeof x === 'string' ? x : `${x.method} ${x.url || x.path}`)).length;
  const file = path.join(dataDir(vaultDir), 'subscriptions.json');
  let browser = null;
  try {
    // ---------- le serveur ----------
    const before = writes();
    let d = (await get('/api/subscriptions')).body;
    const names = (l) => l.map((s) => s.name).sort();
    assert.deepStrictEqual(names(d.list), ['Nuageo B', 'Outildesign', 'Salle Krono', 'Telefib Mobile', 'Zikmu Com']);
    assert.deepStrictEqual(d.alerts.map((a) => a.kind).sort(), ['double', 'rise']);
    assert.strictEqual(d.month.total, 60.87, '12,99 + 29,90 + 9,99 + 2,99 + 59,99 / 12');
    assert.ok(!/ZIKMU|"ref"|"m":|"cs":/.test(JSON.stringify(d)), 'ni référence de la banque ni empreinte interne');
    const of = (n) => d.list.find((s) => s.name === n);
    assert.strictEqual((await post('/api/subscriptions/say', { key: 'inconnue', say: 'not' })).status, 404);
    assert.strictEqual((await post('/api/subscriptions/say', { key: of('Zikmu Com').key, say: 'autre' })).status, 400);
    for (const p of ['/api/subscriptions', '/api/money-week']) assert.strictEqual((await get(p, { 'X-Cortex-Chat': 'c1' })).status, 403, p);
    const [zikmu, krono] = [of('Zikmu Com').key, of('Salle Krono').key];
    await post('/api/subscriptions/say', { key: krono, say: 'ended' });
    await post('/api/subscriptions/seen', { ids: d.alerts.map((a) => a.id) });
    d = (await get('/api/subscriptions')).body;
    assert.deepStrictEqual([names(d.ended), d.alerts, d.month.total], [['Salle Krono'], [], 30.97]);
    // gardé après un redémarrage, chiffré, sans nom ni montant
    const kept = fs.readFileSync(file, 'utf8');
    // que du chiffré : un mot ou un nombre cherché dedans peut y tomber par hasard
    assert.match(kept, /^mk1:[\w+/=]+$/, 'chiffré');
    const clear = await secrets.unprotect(kept);
    assert.ok(/"ended"/.test(clear) && !/krono|zikmu|29\.9|2990|k-bis/i.test(clear), 'des empreintes seulement');
    // débité de nouveau, demain : une alerte
    const tomorrow = back(-1);
    bank.list = [direct('SALLE KRONO', 29.9, tomorrow, 'k-new'), ...bank.list];
    const now = Date.now;
    Date.now = () => now() + 864e5;
    bank.lastRead = Date.now();
    d = (await get('/api/subscriptions')).body;
    Date.now = now;
    assert.deepStrictEqual(d.alerts.map((a) => [a.kind, a.after]), [['again', 29.9]]);
    await post('/api/subscriptions/say', { key: krono, say: null });
    bank.list = bank.list.slice(1);
    bank.lastRead = Date.now();
    await post('/api/subscriptions/say', { key: zikmu, say: 'not' });
    d = (await get('/api/subscriptions')).body;
    assert.deepStrictEqual([names(d.not), names(d.ended)], [['Zikmu Com'], []]);
    await post('/api/subscriptions/say', { key: zikmu, say: null });
    // Mes Dépenses muette : la banque suffit, et c'est dit
    const remote = srv.spending._remote;
    srv.spending._remote = async () => { throw new Error('Mes Dépenses ne répond pas.'); };
    d = (await get('/api/subscriptions')).body;
    assert.ok(d.partial && names(d.list).includes('Salle Krono') && !names(d.list).includes('Outildesign'));
    srv.spending._remote = remote;
    // la banque verrouillée : dit, jamais une liste vide
    await get('/api/bank-cards'); // une banque déjà lue ici
    bank.state = 'locked';
    assert.deepStrictEqual(Object.keys((await get('/api/subscriptions')).body).sort(), ['connected', 'error', 'shut']);
    bank.state = 'ok';
    // le point argent : à part du bilan que l'assistant lit, jamais dans la note
    const week = (await get('/api/money-week')).body.lines;
    assert.ok(week.length >= 2 && week.length <= 5);
    assert.strictEqual(plain(week[0].value), '31,50 €');
    assert.strictEqual((await get('/api/money-week?week=nimporte')).status, 400);
    const review = JSON.stringify([(await get('/api/weekly')).body, (await post('/api/weekly/card', { week: back(0) })).body]);
    assert.ok(!/€|31,50|Krono|abonnement|budget/i.test(review), 'rien de l\'argent dans le bilan ni sa note');
    assert.strictEqual(writes(), before, 'rien écrit dans Mes Dépenses');
    assert.ok(!fs.readdirSync(vaultDir, { recursive: true }).some((f) => /abonn|subscr/i.test(String(f))), 'rien dans le dossier de notes');
    console.log('abonnements, serveur : OK');

    // ---------- les écrans ----------
    let pw;
    try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) {
      if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
      console.log('abonnements, écrans : sauté (pas de Chromium) OK');
      return;
    }
    const errors = [];
    const shots = process.env.CORTEX_SHOTS;
    const snap = async (m, name) => { if (shots) { await m.waitForTimeout(300); await m.screenshot({ path: path.join(shots, `recurrentes-${name}.png`) }); } };
    const open = async (scheme, phone) => {
      const ctx = await browser.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }), colorScheme: scheme, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
      const m = await ctx.newPage();
      m.setDefaultTimeout(15000);
      m.on('pageerror', (e) => errors.push(e.message));
      return m;
    };
    const until = (m, fn, arg) => m.waitForFunction(fn, arg);
    const fits = (m, sel) => m.evaluate((s) => [...document.querySelectorAll(s + ' *')].filter((x) => { const r = x.getClientRects()[0]; return r && r.width > 1 && !x.closest('.c-sr') && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.className || x.tagName), sel);
    const small = (m, sel) => m.evaluate((s) => [...document.querySelectorAll(s + ' button')].filter((x) => { const r = x.getClientRects()[0]; return r && r.height < 43.5; }).map((x) => x.textContent), sel);
    const reset = async () => { srv.subscriptions.state = { v: 1, answers: [], seen: {} }; await srv.subscriptions._save(); };

    for (const scheme of ['light', 'dark']) {
      const who = scheme === 'light' ? 'clair' : 'sombre';
      await reset();
      const m = await open(scheme);
      await m.goto(at + '/', { waitUntil: 'load' });
      await until(m, async () => { const v = document.querySelector('#spendView'); if (v.classList.contains('hidden')) await goScreen('spend'); return !v.classList.contains('hidden') && document.querySelector('#spList .rb-entry'); });
      assert.match(plain(await m.innerText('#spList .rb-entry')), /2 choses à voir dans tes abonnements/);
      await m.click('#spList .rb-entry');
      await m.waitForSelector('#dashExp .rb-row');
      const text = plain(await m.innerText('#dashExp'));
      assert.match(text, /Zikmu Com a augmenté : 12,99 € au lieu de 10,99 €, soit 24 € de plus par an\./);
      assert.match(text, /Salle Krono débité deux fois : 29,90 € /);
      assert.match(text, /Par mois 60,87 € Encore à venir ce mois-ci /);
      assert.ok(!/Supermarche|Lina/.test(text), 'ni les courses ni le virement à une amie');
      assert.strictEqual(await m.locator('#dashExp .rb-row b, #spAgain b b').count(), 0, 'un libellé piégé reste du texte');
      await snap(m, `pc-${who}`);
      assert.deepStrictEqual(await fits(m, '#spendView'), []);
      await m.locator('#dashExp .rb-row', { hasText: 'Salle Krono' }).click();
      await until(m, () => /Salle Krono/.test(document.querySelector('#spAgain .sp-name').textContent));
      assert.match(plain(await m.innerText('#spAgain')), /29,90 € par mois Prochain débit vers le /);
      // les flèches, puis « J'ai vu » : une alerte de moins, dite une fois
      await m.locator('#dashExp .rb-row[tabindex="0"]').press('ArrowDown');
      await m.locator('[data-rb-seen]').first().click();
      await until(m, () => document.querySelectorAll('#dashExp .rb-alert').length === 1);
      await m.locator('#dashExp .rb-row', { hasText: 'Telefib' }).click();
      await until(m, () => /Telefib/.test(document.querySelector('#spAgain .sp-name').textContent));
      await m.click('#spAgain [data-rb-say="ended"]');
      await until(m, () => /Résiliés \(1\)/.test(document.querySelector('#dashExp').textContent));
      await m.locator('#dashExp .rb-row', { hasText: 'Nuageo' }).click();
      await until(m, () => /Nuageo/.test(document.querySelector('#spAgain .sp-name').textContent));
      await m.click('#spAgain [data-rb-say="not"]');
      await until(m, () => /Pas des abonnements \(1\)/.test(document.querySelector('#dashExp').textContent));
      await m.locator('.rb-fold summary', { hasText: 'Résiliés' }).click();
      await m.locator('.rb-fold [data-rb-say]').first().click();
      await until(m, () => !/Résiliés/.test(document.querySelector('#dashExp').textContent));
      // le bilan : le point argent à part, jamais dans le texte de la note
      await m.evaluate(() => openWeekly());
      await m.waitForSelector('#weeklyMoney dl');
      await m.waitForSelector('#weeklyCard:not([hidden])');
      assert.match(plain(await m.innerText('#weeklyMoney')), /^Ton argent Dépensé cette semaine/);
      assert.ok((await m.locator('#weeklyMoney dl > div').count()) <= 5);
      assert.ok(!/€|Ton argent/.test(await m.inputValue('#weeklyText') + await m.innerText('#weeklyPreview')));
      await snap(m, `bilan-pc-${who}`);
      await m.context().close();
    }

    for (const scheme of ['light', 'dark']) {
      const who = scheme === 'light' ? 'clair' : 'sombre';
      await reset();
      const m = await open(scheme, true);
      await m.goto(at + '/m.html', { waitUntil: 'load' });
      await m.click('#moneyTab');
      await m.waitForSelector('#acList .rb-entry');
      assert.match(plain(await m.innerText('#acList .rb-entry')), /Récurrentes, 60,87 € par mois 2 à voir/);
      await snap(m, `telephone-compte-${who}`);
      await m.click('#acList .rb-entry');
      await m.waitForSelector('#subsBody .rb-row');
      await snap(m, `telephone-${who}`);
      assert.deepStrictEqual(await fits(m, '#subsBox'), []);
      await m.locator('#subsBody .rb-row', { hasText: 'Zikmu' }).click();
      await m.waitForSelector('#subsBody .rb-in');
      assert.deepStrictEqual([await fits(m, '#subsBox'), await small(m, '#subsBox')], [[], []]);
      await snap(m, `telephone-detail-${who}`);
      await m.click('#subsBody [data-rb-say="ended"]');
      await until(m, () => /Résiliés \(1\)/.test(document.querySelector('#subsBody').textContent));
      await m.click('#subsBack');
      await until(m, () => document.querySelector('#subsBox').hidden && !document.querySelector('#acList .rb-hot')?.textContent.includes('2 à voir'));
      // « Mois et bilan »
      await m.evaluate(() => { goScreen('day'); window.monthOpen(); });
      await m.waitForSelector('#monthIn .rb-point dl');
      assert.deepStrictEqual(await fits(m, '#monthBox'), []);
      await snap(m, `telephone-bilan-${who}`);
      await m.context().close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('abonnements, écrans : OK');
  } finally { await browser?.close(); srv.close(); srv.server.closeAllConnections?.(); app.server.close(); app.server.closeAllConnections(); }
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
