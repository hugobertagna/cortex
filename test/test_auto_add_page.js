// « Ajouter tout seul les paiements sûrs » à l'écran (public/auto-add.js), PC et iPhone, clair et sombre : éteint par défaut, allumé dans Réglages
// d'où mène « Plus », la ligne du jour dans Argent, « Annuler » qui rend la carte, une dépense changée depuis, un nom piégé, rien à dire = rien à
// l'écran. Fausse banque, faux Mes Dépenses, tout est inventé ; sauté sans Playwright. CORTEX_SHOTS : le dossier des captures.
/* global document, goScreen, innerWidth, window -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const { fakeBank, op } = require('./fakes/bank');
const { start } = require('./fakes/money-page');
const env = require('./env');
const Aa = require(env.args[0] + '/public/auto-add.js');

const ymd = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plain = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
const EVIL = '<img src=x onerror="window.piege=1">';

// ---------- sans page ----------
{
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  const it = (name, amount, more = {}) => ({ key: 'k', name, amount, category: 'Loisirs', date: '2026-12-23', changed: false, ...more });
  const st = { days: [{ day: '2026-12-24', n: 3, cents: 2460, items: [it('Tepal', 24.6)] }, { day: '2026-12-23', n: 1, cents: 500, items: [it(EVIL, 5, { changed: true })] }, { day: '2026-12-21', n: 1, cents: 700, items: [it('Vieux', 7)] }] };
  const html = plain(Aa.lineHtml(st, now));
  assert.match(html, /Aujourd(?:'|&#39;)hui : 3 paiements ajoutés, 24,60 €/);
  assert.match(html, /Hier : 1 paiement ajouté, 5,00 €/);
  assert(!html.includes('Vieux') && !html.includes('<img') && html.includes('Changée depuis'));
  assert.strictEqual((html.match(/data-aa-undo/g) || []).length, 1, 'pas de bouton qui refuserait');
  assert.strictEqual(Aa.lineHtml({ days: [] }, now) + Aa.lineHtml({}, now), '');
  assert.strictEqual(Aa.dayName('2026-12-21', now), 'Lundi 21 décembre');
}

(async () => {
  const bank = fakeBank([]);
  const w = await start('ajouts tout seuls, écrans', { bank });
  if (!w) return;
  const { srv, app } = w;
  const auto = srv.autoAdd;
  const { db } = app;
  let n = 0;
  async function reset() {
    await auto.running;
    await auto.set(false);
    await auto._update((s) => { Object.assign(s, { items: {}, stops: {}, count: 0 }); });
    Object.assign(db, { expenses: [], refs: {}, shops: [{ word: 'tepal', name: 'Tepal', category: 'Alimentation' }], fail: null });
    bank.list = [op('TEPAL', 12, ymd(30), { ref: 'a' + ++n }), op('TEPAL', 12.5, ymd(25), { ref: 'c' + n }), op('TEPAL', 18, ymd(20), { ref: 'b' + n })];
    srv.bankBox.state = { v: 1, ready: false, marks: {}, links: {}, early: {}, cats: {}, apart: {}, asked: {} };
    srv.bankBox.cache = srv.spending.cache = srv.groups.soon = null;
    await srv.bankBox.list({ fresh: true });
    for (const o of [...bank.list]) await srv.bankBox.send(o.ref, { desc: 'Tepal', category: 'Alimentation' });
  }
  const pays = async (ref, amount) => { bank.list.push(op('TEPAL', amount, ymd(0), { ref: ref + n, bookedOn: ymd(0) })); srv.groups.soon = null; const r = await auto.tick(); return r; };

  async function tour({ phone = false, theme = 'light' }) {
    const who = `${phone ? 'telephone' : 'pc'}-${theme}`;
    await reset();
    const m = await w.open({ phone, theme });
    const line = phone ? '#acAuto' : '#spAuto';
    const box = phone ? '#moreAutoAdd' : '#prefsAutoAdd';
    const money = () => m.evaluate((p) => { goScreen(p ? 'account' : 'spend', { tab: 'account' }); }, phone);
    await money();
    const fits = async (what) => {
      assert.strictEqual(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${who}, ${what}`);
      if (phone) assert.deepStrictEqual(await m.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} summary`)].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent), line), [], `${who}, ${what} : 44 px`);
    };
    await m.waitForSelector('#acPlus');
    assert.strictEqual(await m.isVisible(line), false, `${who} : rien ajouté, rien d'écrit`);

    // « Plus » mène au réglage, éteint ; allumé là
    await m.click('#acPlus');
    await m.click(phone ? '#acMoreList .act:has-text("Ajout automatique")' : '[role=menu] :text("Ajout automatique")');
    const sw = m.locator(`${box} [data-aa-on]`);
    await m.waitForFunction((s) => { const x = document.querySelector(`${s} [data-aa-on]`); return x && !x.disabled; }, box);
    assert.strictEqual(await sw.isChecked(), false, `${who} : éteint par défaut`);
    await sw.click();
    await m.waitForFunction((s) => /Rien ajouté tout seul cette semaine/.test(document.querySelector(s).innerText), box);
    assert.strictEqual(auto.on(), true);
    await auto.running;
    await w.shot(m, `${who}-reglage`);
    await fits('réglage');
    if (phone) await m.click('#moreBack');
    await money();

    // deux paiements sûrs : une ligne, à déplier
    assert.strictEqual(await pays('n1', 14), 1);
    await m.waitForFunction((s) => /1 paiement ajouté/.test(document.querySelector(s).innerText), line);
    assert.strictEqual(await pays('n2', 10.6), 1);
    await m.waitForFunction((s) => /2 paiements ajoutés/.test(document.querySelector(s).innerText), line);
    assert.strictEqual(plain(await m.innerText(`${line} summary`)), 'Aujourd\'hui : 2 paiements ajoutés, 24,60 €');
    await m.click(`${line} summary`);
    // le reste de l'écran a suivi : plus de question, et le mois les compte
    await m.waitForFunction((p) => !(p ? /Répondre à|pas encore comptés/ : /Question \d|pas encore comptés/).test(document.querySelector(p ? '#account' : '#spendView').innerText), phone);
    await fits('la ligne');
    await w.shot(m, `${who}-ligne`);

    // « Annuler » : retirée, sa carte revient en question ; la liste reste ouverte
    await m.click(`${line} [data-aa-undo="n1${n}"]`);
    await m.waitForFunction((s) => /1 paiement ajouté, 10,60/.test(document.querySelector(s).innerText.replace(/\u00a0/g, ' ')), line);
    assert.deepStrictEqual([db.expenses.map((e) => e.amount).sort((a, b) => a - b), await m.evaluate((s) => document.querySelector(`${s} details`).open, line)], [[10.6, 12, 12.5, 18], true]);
    await m.waitForFunction((k) => document.querySelector(`[data-k="b:${k}"] .ac-add, [data-k="b:${k}"] .has-act`) || /14,00/.test(document.querySelector('#spList, #acList').innerText), 'n1' + n);
    const l = await srv.bankBox.list({ fresh: true });
    assert.deepStrictEqual(l.cards.map((c) => c.key), ['n1' + n]);
    assert.strictEqual(await pays('n3', 15), 0, `${who} : ce magasin est redemandé`);

    // changée depuis dans l'appli : dit, sans bouton ; et un nom piégé reste du texte
    Object.assign(db.expenses.find((e) => e.amount === 10.6), { desc: EVIL });
    srv.spending.cache = null;
    await m.evaluate(() => window.CortexAutoAdd.load());
    await m.waitForFunction((s) => /Changée depuis/.test(document.querySelector(s).innerText), line);
    assert.deepStrictEqual([await m.locator(`${line} [data-aa-undo]`).count(), await m.evaluate(() => window.piege)], [0, undefined]);
    await fits('changée');
    await m.context().close();
  }
  try {
    for (const phone of [false, true]) for (const theme of ['light', 'dark']) await tour({ phone, theme });
    assert.deepStrictEqual(w.errors, []);
    console.log('ajouts tout seuls, écrans : OK');
  } finally { await w.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
