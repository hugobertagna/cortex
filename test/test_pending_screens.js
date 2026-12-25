// Dépenses et À valider à l'écran (public/spending-view.js, public/pending-view.js, public/pile.js), PC et téléphone, dans
// Chromium avec des réponses inventées : un clic = un envoi, rien sans clic ; ressemblances, montant du PDF, pannes dites
// sans jamais affirmer « pas envoyée » à tort, « Annuler », compte à rebours d'un mail arrêté, adresse jamais vue à cocher,
// clavier, Retour du téléphone, rien qui déborde ; et ce que le serveur rend pour « Ignorées récemment ».
// CORTEX_SHOTS : un dossier où garder les captures.
'use strict';
/* global document, window, innerWidth, state, goScreen, spendState, waitState, pend -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const View = require(repo + '/public/spending-view');
const Pending = require(repo + '/public/pending-view');
const S = require(repo + '/lib/spending');

// ---------- ce qui est écrit : échappé, et juste ----------
{
  const X = '<img src=x onerror=1>"';
  const all = Pending.items({
    actions: [{ id: X, type: 'mail', to: X, cc: X, subject: X, body: X, unknown: [X], files: [{ name: X, size: 1 }], reply: { from: X, subject: X }, blocked: X, autoError: X, canSend: true },
      { id: '2', type: 'event', title: X, start: '2026-12-26T10:00:00Z', place: X, notes: X, targets: [{ id: X, label: X }], google: X },
      { id: '3', type: 'event_update', title: X, notes: X, place: X, current: { title: X, start: '2026-12-26T10:00:00Z', calendar: X }, blocked: X },
      { id: '4', type: 'note', title: X, folder: X, body: X, renamed: true, target: X }, { id: '5', type: 'mail_tidy', op: 'trash', items: [{ id: X, from: X, subject: X, date: '2026-12-01' }] },
      { id: '6', type: 'web_booking' }],
    found: [{ id: '7', type: 'event', title: X, start: '2026-12-26', allDay: true, mailId: X, subject: X, why: X, place: X }, { id: '8', type: 'task', text: X, due: '2026-12-26' }],
    writable: [{ label: X, of: X }, { label: X, of: 'b' }], profile: [{ id: '9', fact: X, section: X, replaces: X, reason: X }, { id: '10', fact: X, remove: true, fiche: 'Moi/' + X }],
  });
  assert.deepStrictEqual(all.map((x) => x.key.slice(0, 2) + x.group), ['a:mail', 'a:mail', 'a:agenda', 'a:agenda', 'f:agenda', 'f:agenda', 'a:note', 'p:profile', 'p:profile'], 'une réservation reste dans sa conversation');
  for (const it of all) assert.ok(!/<img/.test(Pending.cardHtml(it, { chat: true })), it.key);
  const once = Pending.items({ actions: [{ id: '11', type: 'event', title: 'Yoga', start: '2026-12-29T07:00:00Z', targets: [], once: 'Une seule fois : ' + X }, { id: '12', type: 'task', text: 'Bac jaune', due: '2026-12-29', once: 'Une seule fois : ' + X }] });
  for (const it of once) { const h = Pending.cardHtml(it, { chat: true }); assert.ok(/Une seule fois/.test(h) && !/<img/.test(h), `${it.key} : la carte dit « une seule fois »`); }
  const f = (d, status) => View.failure(Object.assign(new Error('x'), { status, data: d }), 'Mes Dépenses ne répond pas : réessaie dans un moment');
  assert.match(f({}, 502), /^Pas envoyée\. Mes Dépenses ne répond pas\. Rien n'est perdu/);
  for (const t of [f({ unsure: true }, 502), f({}, 0)]) assert.ok(!/Pas envoyée/.test(t), t);
}
// ---------- « Ignorées récemment », et la remettre ----------
{
  const it = require(repo + '/lib/items').mailItem({ uid: 1, messageId: '<a@x>', to: [{ address: 'moi@x.fr' }], from: { name: 'Boutique', address: 'commande@boutique.fr' }, subject: 'Confirmation de commande', text: 'Total : 12,00 €', date: new Date().toISOString() }, { id: 'a', type: 'gmail', address: 'moi@x.fr', label: 'Gmail' });
  const sp = new S.Spending({ items: new Map([[it.id, it]]) }, { dir: fs.mkdtempSync(path.join(scratch, 'ignorees-')), client: { status: () => ({ connected: true }), call: async () => [] }, own: () => new Set(['moi@x.fr']) });
  (async () => {
    const key = (await sp.list()).cards[0].key;
    sp.ignore([key]);
    let l = await sp.list();
    assert.deepStrictEqual([l.cards.length, l.ignored.map((x) => [x.key, x.amount])], [0, [[key, 12]]]);
    sp.undoIgnore(key);
    l = await sp.list();
    assert.deepStrictEqual([l.cards.length, l.ignored.length], [1, 0]);
  })().then(onScreen).then(() => { console.log('pending_screens OK'); }, (e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
}

// ---------- à l'écran ----------
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const at = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 30, 0, 0); return d.toISOString(); };
// the cards are up to two days old: on the 1st and 2nd of a month, their budget is last month's
const base = { categories: [{ name: 'Loisirs', budget: 80 }, { name: 'Autre' }], events: [], spent: Object.fromEntries([0, -1, -2].map((n) => [day(n).slice(0, 7), { Loisirs: 62.4 }])) };
const card = (key, merchant, amount, n, o = {}) => ({ key, ref: key, mails: ['Mail/' + key], merchant, desc: merchant, amount, date: day(n), category: 'Loisirs', subject: 'Commande', note: '', maybe: [], ...o });
const like = (id, amount) => ({ id, desc: 'Achat ' + id, amount, date: day(-1), category: 'Loisirs', myShare: null, why: ['même montant'] });
const DATA = {
  mails: { account: { connected: true }, canRead: true, cards: [card('b', 'Boulanger', 49.99, 0), card('f', 'Fnac', 12.5, 0), card('p', 'Assurance', null, -1, { needsRead: true }), card('u', 'Station', 38.2, -2, { unsure: true })], likely: [card('l', 'Uber', 21.4, -2, { maybe: [like('x', 21.4), like('y', 21.4)] })], older: 0, ignored: [{ key: 'z', merchant: 'Journal', amount: 4, date: day(-5), at: Date.now() }], ...base },
  tri: { lists: [{ id: '1', title: 'Annecy', me: 'm', members: [] }], account: { connected: true }, likely: [], older: 0, ignored: [], ...base,
    cards: [{ ...card('to', 'Courses', 18.3, -1), mails: [], from: 'tricount', owed: true, alert: 'Paul a payé.' }], apart: [{ ...card('tr', 'Remboursement', null, -1), mails: [], from: 'tricount', apart: 'refund', alert: 'Un remboursement.' }],
    changes: [{ key: 'c1', desc: 'Hôtel', title: 'Annecy', was: { amount: 120, share: 60, currency: 'EUR', date: day(-9), mine: true, kind: 'n' }, now: { amount: 140, share: 70, currency: 'EUR', date: day(-9), mine: true, kind: 'n' } }] },
  actions: [{ id: 'm1', type: 'mail', chatId: 'c', to: 'hugo@exemple.fr', cc: '', subject: 'Planning', body: 'Bonjour Hugo', canSend: true, unknown: ['hugo@exemple.fr'], files: [] },
    { id: 't1', type: 'mail_tidy', op: 'archive', chatId: 'c', items: [{ id: '1', from: 'A', subject: 'x', date: at(-3, 9) }, { id: '2', from: 'B', subject: 'y', date: at(-4, 9) }] },
    { id: 'e1', type: 'event', chatId: 'c', title: 'Coiffeur', start: at(2, 15), end: at(2, 16), targets: [{ id: 'g1', label: 'Perso' }, { id: 'g2', label: 'Famille' }] },
    { id: 'e2', type: 'event_delete', chatId: 'c', current: { title: 'Dentiste', start: at(4, 9), end: at(4, 10) } }, { id: 'n1', type: 'note', chatId: 'c', title: 'Fiche', folder: '', body: '# Fiche', target: 'Fiche' }],
  found: [{ id: 'f1', type: 'event', title: 'Réunion', start: at(6, 18), end: null, mailId: 'Mail/r', subject: 'Réunion' }],
  profile: [{ id: 'p1', fact: 'Joue au basket à Lyon', section: 'Loisirs' }, { id: 'p3', remove: true, fact: 'Fait du judo', section: 'Loisirs' }],
};
async function fake(page) {
  const gone = new Set();
  const log = [];
  const f = { log, fail: null };
  const cut = (o) => { const x = structuredClone(o); for (const l of ['cards', 'likely', 'apart', 'changes']) if (x[l]) x[l] = x[l].filter((y) => !gone.has(y.key)); return x; };
  const left = (l) => l.filter((x) => !gone.has(x.id));
  await page.route(/\/api\/(spending|tricount|expenses|pending|mail-actions|profile|actions)(\/|\?|$)/, async (r) => {
    const q = r.request();
    const p = new URL(q.url()).pathname;
    if (q.method() === 'GET') {
      const mails = cut(DATA.mails); const tri = cut(DATA.tri);
      const n1 = mails.cards.length + mails.likely.length; const n2 = tri.cards.length + tri.apart.length + tri.changes.length;
      const json = { '/api/spending': mails, '/api/tricount': tri, '/api/expenses': { list: [], total: 0 }, '/api/profile': { exists: true, filled: true, suggestions: left(DATA.profile), sorts: [], sorting: false },
        '/api/mail-actions': { pending: left(DATA.found), history: [], writable: [{ account: 'a', id: '1', label: 'Perso', of: 'Google' }, { account: 'a', id: '2', label: 'Famille', of: 'Google' }], chosen: null },
        '/api/pending': { total: n1 + n2 + left(DATA.actions).length + left(DATA.found).length + left(DATA.profile).length, spending: n1, tricount: n2, mail: 2, agenda: 2, note: 1, task: 0, profile: 2, actions: left(DATA.actions) } }[p];
      return json ? r.fulfill({ json }) : r.continue();
    }
    const b = q.postDataJSON() || {};
    log.push([p, b]);
    const bad = f.fail?.(p);
    if (bad) return r.fulfill({ status: bad[0], json: bad[1] });
    if (/un(ignore|same)$/.test(p)) gone.delete(b.key); else if (!/spending\/read/.test(p)) gone.add(b.key || b.id);
    return r.fulfill({ json: /spending\/read/.test(p) ? { amount: 118.4 } : /actions\/send/.test(p) ? { ok: true, to: b.to } : /tidy/.test(p) ? { done: b.only.length } : /actions\/note/.test(p) ? { id: 'Fiche' } : /mail-actions\/accept/.test(p) ? { ok: true, done: { id: 'd', label: 'Réunion ajoutée', undo: true } } : /profile\/accept/.test(p) ? { added: true, section: 'Loisirs' } : { ok: true } });
  });
  return f;
}
async function onScreen() {
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('Chromium absent : écrans non vérifiés');
    return;
  }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'valider-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  try {
    for (const phone of [false, true]) {
      const ctx = await chrome.newContext({ ...(phone ? { ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 } } : { viewport: { width: 1366, height: 768 } }), reducedMotion: 'reduce', colorScheme: phone ? 'light' : 'dark' });
      await env.browserTrust(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const f = await fake(page);
      await page.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
      await page.evaluate(() => { window.CortexPending.LIMITS.tick = 80; });
      const who = phone ? 'téléphone : ' : 'PC : ';
      const wait = async (fn, what) => { for (const t = Date.now() + 8000; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 30)); } throw new Error(who + 'attendu : ' + what); };
      const last = () => f.log[f.log.length - 1];
      const sent = async (n, what) => { await wait(() => f.log.length === n, what); return last(); };
      const seen = (sel) => page.locator(sel).isVisible();
      const SP = '#spPile '; const PV = '#pvPile ';
      const said = (box, re) => wait(async () => re.test(await page.textContent(box + '[data-said]')), String(re));
      const KIND = { 'a:m1': 'mail', 'a:t1': 'mail', 'a:n1': 'note', p: 'profile' };
      const go = async (k) => { // comme l'utilisateur : la puce ou l'écran, puis la carte
        const money = /^[mtc]:/.test(k);
        if (phone) await page.click(`#pendKinds [data-pend-kind="${money ? 'spend' : KIND[k] || KIND[k[0]] || 'agenda'}"]`);
        else { await page.click(money ? '#actSpend' : '#btnPending'); await page.click(`${money ? '#spList' : '#pvList'} [data-k="${k}"]`); }
        if (phone) await page.evaluate(([x, m]) => (m ? pend.piles.spend : pend.piles.rest).go(x), [k, money]);
        await wait(() => page.evaluate(([x, m]) => { const n = document.querySelector((m ? '#spPile' : '#pvPile') + ' .c-card'); return n && n.getClientRects().length > 0 && !n.getAttribute('aria-busy') && (!window.spendState || (m ? spendState.at : waitState.at) === x); }, [k, money]), k);
      };
      await page.click(phone ? '[data-pend]' : '#actSpend');
      await page.waitForSelector(SP + '.sp-card');
      assert.strictEqual(f.log.length, 0, 'rien ne part en ouvrant');
      assert.ok(!/tout envoyer/i.test(await page.evaluate(() => document.body.innerText)));
      if (process.env.CORTEX_SHOTS) await page.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `valider-${phone ? 'tel' : 'pc'}.png`) });

      // un clic = un envoi ; Entrée dans un champ n'envoie rien
      await go('m:b');
      await page.click(SP + '[data-sp-open="amount"]');
      await page.press(SP + '[name=amount]', 'Enter');
      assert.strictEqual(f.log.length, 0, 'Entrée n\'envoie pas');
      await page.click(SP + '[data-main]');
      assert.deepStrictEqual([(await sent(1, 'envoi'))[0], last()[1].key, last()[1].amount, last()[1].anyway], ['/api/spending/send', 'b', '49.99', []]);
      await said(SP, /Boulanger : ajoutée/);
      assert.strictEqual(f.log.length, 1);

      // le montant du PDF, tapé dans la carte, jamais envoyé seul
      await go('m:p');
      assert.ok(await page.locator(SP + '[data-main]').isDisabled(), 'sans montant');
      await page.click(SP + '[data-sp-read]');
      await wait(async () => /118,40/.test(await page.textContent(SP + '.c-amount')), 'le montant lu');
      assert.deepStrictEqual([await page.locator(SP + '[data-main]').isDisabled(), last()[0]], [false, '/api/spending/read']);

      // ignorer, puis revenir
      await go('m:u');
      assert.match(await page.textContent(SP + '.sp-card'), /Montant à vérifier/);
      await page.click(SP + '[data-skip]');
      await said(SP, /Station : ignorée/);
      await page.click(SP + '[data-undo]');
      await wait(async () => last()[0] === '/api/spending/unignore' && (await page.textContent(SP + '.sp-name')) === 'Station', 'Station revenue');
      // sa part : le budget suit ; vide, elle ne part pas
      await page.click(SP + '.sp-more summary');
      await page.click(SP + '[data-sp-open="shared"]');
      await page.click(SP + '[data-sp-split="2"]');
      assert.match(await page.textContent(SP + '[data-sp-open="shared"]'), /ta part 19,10/);
      assert.match(await page.textContent(SP + '.sp-bud'), /81,50.*sur 80,00.*budget dépassé/s);
      await page.fill(SP + '[name=myShare]', '');
      const n0 = f.log.length;
      await page.click(SP + '[data-main]');
      assert.deepStrictEqual([await page.evaluate(() => document.activeElement.name), f.log.length], ['myShare', n0]);

      // celle qui ressemble : ses raisons, « C'est la même »
      await go('m:l');
      assert.strictEqual((await page.textContent(SP + '[data-main]')).trim(), 'Non, l\'ajouter');
      assert.strictEqual(await page.textContent(SP + '.sp-q'), 'C\'est la même dépense ?');
      await page.click(SP + '[data-sp-same="y"]');
      await said(SP, /rien n'est parti/);
      assert.deepStrictEqual(last(), ['/api/spending/same', { key: 'l', remoteId: 'y' }]);
      // « Annuler » tout de suite : la carte revient, et elle se répond de nouveau
      await page.click(SP + '[data-undo]:visible');
      await wait(async () => (await page.locator(SP + '[data-sp-same="y"]').count()) === 1, 'la carte est revenue');
      assert.deepStrictEqual(last(), ['/api/spending/unsame', { key: 'l' }]);
      await page.click(SP + '[data-sp-same="y"]');
      await said(SP, /rien n'est parti/);

      // les pannes : rien parti, on ne sait pas, déjà traitée ailleurs
      await go('m:f');
      const fails = async (answer, re) => { f.fail = () => answer; await page.click(SP + '[data-main]'); await wait(async () => re.test(await page.textContent(SP)), String(re)); f.fail = null; };
      await fails([502, { error: 'Mes Dépenses ne répond pas : réessaie dans un moment' }], /Pas envoyée.*Rien n'est perdu/s);
      assert.strictEqual((await page.textContent(SP + '[data-main]')).trim(), 'Réessayer');
      await fails([502, { error: 'Mes Dépenses n\'a pas répondu : la dépense est peut-être partie.', unsure: true }], /peut-être partie/);
      assert.ok(!/Pas envoyée/.test(await page.textContent(SP)));
      await fails([409, { error: 'Cette dépense est déjà traitée', done: true }], /Fnac : déjà traitée/);

      // Tricount : sa part sans partage, le remboursement « Ignorer » d'abord, la dépense changée
      await go('t:to');
      await page.click(SP + '[data-main]');
      await said(SP, /Courses : ajoutée/);
      assert.deepStrictEqual([last()[0], last()[1].owed, last()[1].shared], ['/api/tricount/send', true, false]);
      await go('t:tr');
      assert.deepStrictEqual([await page.locator(SP + '[data-main]').isDisabled(), await page.locator(SP + '[data-skip].main').count()], [true, 1]);
      await go('c:c1');
      assert.match(await page.textContent(SP + '.sp-change'), /Modifiée dans Tricount.*Mes Dépenses n'a pas bougé/s);
      await page.click(SP + '[data-main]');
      await said(SP, /Hôtel : vue/);
      assert.deepStrictEqual(last(), ['/api/tricount/seen', { key: 'c1' }]);

      // un mail : l'adresse à vérifier, le compte à rebours s'arrête, puis part avec ce qui est écrit
      await go('a:m1');
      const main = page.locator(PV + '[data-main]');
      assert.ok(await main.isDisabled(), 'adresse jamais vue');
      await page.check(PV + '[name=known]');
      let n = f.log.length;
      await main.click();
      await page.click(PV + '[data-pv-stop]');
      await new Promise((r) => setTimeout(r, 600));
      assert.deepStrictEqual([f.log.length, (await main.textContent()).trim()], [n, 'Envoyer'], 'arrêté : rien n\'est parti');
      await main.click();
      await page.click(phone ? '#pendBack' : '#actHome'); // parti ailleurs pendant le compte : rien ne part non plus
      await new Promise((r) => setTimeout(r, 700));
      assert.strictEqual(f.log.length, n, 'carte quittée : rien n\'est parti');
      if (phone) await page.click('[data-pend]');
      await go('a:m1');
      if (await main.isDisabled()) await page.check(PV + '[name=known]');
      await page.click(PV + '[data-pv="more"]');
      await page.click(PV + '[data-pv="edit"]');
      await page.fill(PV + '[name=body]', 'Changé');
      await main.click();
      const [url, body] = await sent(n + 1, 'le mail');
      assert.deepStrictEqual([url, body.id, body.body, body.confirmUnknown], ['/api/actions/send', 'm1', 'Changé', true]);
      await said(PV, /Mail envoyé à hugo@exemple.fr/);

      // rangement, agenda, note, profil
      await go('a:t1');
      await page.uncheck(PV + '[data-mid="1"]');
      await main.click();
      await said(PV, /Archiver : 1 mail/);
      assert.deepStrictEqual(last(), ['/api/actions/tidy', { id: 't1', only: ['2'] }]);
      await go('a:e1');
      await page.click(PV + '[data-pv="more"]');
      await page.click(PV + '[data-acct="g2"]');
      await said(PV, /Coiffeur.*dans ton agenda/);
      assert.deepStrictEqual(last(), ['/api/actions/event', { id: 'e1', accountId: 'g2' }]);
      await go('a:e2');
      assert.strictEqual((await main.textContent()).trim(), 'Supprimer');
      await page.click(PV + '[data-skip]');
      await said(PV, /ignoré/);
      assert.deepStrictEqual(last(), ['/api/actions/dismiss', { id: 'e2' }]);
      await go('f:f1');
      await page.selectOption(PV + '[name=calendar]', '1');
      await main.click();
      await said(PV, /Réunion ajoutée/);
      assert.deepStrictEqual([last()[1].calendarId, last()[1].changes], ['2', {}]);
      await page.click(PV + '[data-undo]');
      await wait(() => last()[0] === '/api/mail-actions/undo', 'annulé');
      await go('a:n1');
      await page.click(PV + '[data-pv="more"]');
      await page.click(PV + '[data-pv="edit"]');
      await page.fill(PV + '[name=title]', 'Autre');
      await main.click();
      await said(PV, /enregistrée/);
      assert.strictEqual(last()[1].title, 'Autre');
      await go('p:p3');
      await page.click(PV + '[data-skip]');
      await said(PV, /Gardée dans ton profil/);

      // rien ne déborde, et le doigt trouve les boutons
      assert.deepStrictEqual(await page.evaluate((ph) => [document.documentElement.scrollWidth > innerWidth, [...document.querySelectorAll('#pendBox button, #pendBox select')].filter((b) => ph && b.getClientRects().length && b.offsetHeight < 44).map((b) => b.textContent)], phone), [false, []]);
      if (phone) {
        // un mail par-dessus ; Retour revient à la page, puis à Aujourd'hui
        await go('m:u');
        await page.click(SP + '[data-note]');
        await wait(() => seen('#mailBox'), 'le mail');
        await page.goBack();
        await wait(async () => !(await seen('#mailBox')) && await seen('#pendBox'), 'retour à la page');
        await page.goBack();
        await wait(async () => !(await seen('#pendBox')), 'retour à Aujourd\'hui');
        assert.strictEqual(await page.evaluate(() => state.view), 'day');
      } else {
        // la liste au clavier, les onglets, « Ignorées récemment »
        await page.evaluate(() => goScreen('spend'));
        await page.focus('#spList [data-k][tabindex="0"]');
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.k === spendState.at || document.activeElement.hasAttribute('aria-disabled')), true);
        await page.click('#spList .sorts-ign summary');
        await page.click('#spList [data-sp-back="z"]');
        await wait(() => last()[0] === '/api/spending/unignore' && last()[1].key === 'z', 'remise');
        // les onglets de la liste sont derrière « Plus » ; demandés, ils restent, et les flèches passent de l'un à l'autre
        await page.click('#acPlus');
        await page.locator('#frameMenu [role=menuitem]').filter({ hasText: 'Récurrentes' }).click();
        await page.keyboard.press('ArrowLeft');
        assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'spTabSend');
        await page.keyboard.press('ArrowRight');
        assert.deepStrictEqual([await page.evaluate(() => document.activeElement.id), await seen('#spAgain')], ['spTabAgain', true]);
      }
      assert.deepStrictEqual(errors, [], who + 'aucune erreur');
      await ctx.close();
    }
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
}
