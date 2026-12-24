// « Corriger » une phrase mal entendue quand Cortex a déjà agi : la dépense ou le rendez-vous faux s'en va, puis le bon
// arrive, jamais les deux ; annulation refusée ou perdue : dit, et rien de nouveau. La vraie page du téléphone dans
// Chromium, le vrai serveur ; faux Mes Dépenses, faux iCloud, faux modèle, fausse écoute d'Apple, tout est inventé et muet.
/* global window, document, talk, openVoice, state -- dans page.evaluate, côté page */
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');
const { start, day } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');

(async () => {
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('voice fix: OK (sauté)'); return; }
  const { F, M, srv, close } = await start(repo, scratch);
  Object.assign(require(repo + '/lib/direct-run').LIMITS, { read: 0, hour: 200 });
  const app = await fakeApp();
  const { db } = app;
  const spent = () => db.expenses.map((e) => e.amount);
  const agenda = (re) => [...F.ics.values()].filter((r) => re.test(r.data)).map((r) => /DTSTART[^:]*:(\S+)/.exec(r.data)[1]);
  const dentist = (h) => [[{ name: 'prepare_action', input: { type: 'event', title: 'Dentiste', start: day(3, h).toISOString() } }], 'C\'est ajouté.'];
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris', reducedMotion: 'reduce' });
    await browserTrust(ctx, srv);
    // l'écoute d'Apple : la page lui fait dire une phrase par window.__say
    await ctx.addInitScript(() => {
      class Rec {
        start() { window.__rec = this; setTimeout(() => this.onstart?.(), 0); }
        stop() { setTimeout(() => this.onend?.(), 0); }
        abort() { this.stop(); }
      }
      window.SpeechRecognition = window.webkitSpeechRecognition = Rec;
      window.__say = (t) => {
        const r = window.__rec; const res = [Object.assign([{ transcript: t, confidence: 0.9 }], { isFinal: true })];
        r.onspeechstart?.(); r.onresult?.({ resultIndex: 0, results: res }); setTimeout(() => r.onend?.(), 0);
      };
      localStorage.setItem('cortexEarPick', 'apple');
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(srv.url + '/m.html');
    const hear = async (text, steps = []) => {
      await p.evaluate(() => { if (!talk.isOpen()) openVoice(); else talk.again(); });
      await p.waitForSelector('#voice[data-phase="listen"]');
      M.script(steps);
      await p.evaluate((t) => window.__say(t), text);
      await p.waitForFunction((t) => document.querySelector('#vyou').textContent === t, text);
    };
    const did = () => p.waitForFunction(() => /Annuler/.test(document.querySelector('#vredo').textContent) && !state.busy);
    const fixTo = async (text, steps = []) => {
      M.script(steps);
      if (await p.isHidden('#vedit')) await p.click('#vedits');
      await p.fill('#veditText', text);
      await p.click('#vedit [type="submit"]');
    };
    const hush = () => p.evaluate(() => { document.querySelector('#toast').textContent = ''; }); // le message d'avant n'est pas pris pour le suivant
    const said = (re) => p.waitForFunction((x) => new RegExp(x).test(document.body.textContent) && !document.querySelector('#vedit [type="submit"]').disabled, re.source);

    // ---------- une dépense : 12 € entendus pour 15 ----------
    await hear('Ajoute 12 € de resto');
    await did();
    assert.deepStrictEqual(spent(), [12]);
    await fixTo('Ajoute 15 € de resto');
    await p.waitForFunction(() => document.querySelector('#vyou').textContent === 'Ajoute 15 € de resto');
    await did();
    assert.deepStrictEqual(spent(), [15], 'la fausse partie, la bonne arrivée');
    assert.strictEqual(M.requests.length, 0, 'la phrase corrigée est un ordre : lue sans le modèle');

    // ---------- changée entre-temps dans Mes Dépenses : l'annulation est refusée ----------
    db.expenses[0].desc = 'Resto avec Zoé';
    await fixTo('Ajoute 18 € de resto');
    await said(/a changé depuis dans Mes Dépenses.*Rien de nouveau n'est parti/);
    assert.deepStrictEqual([spent(), await p.inputValue('#veditText')], [[15], 'Ajoute 18 € de resto'], 'dit, rien de nouveau, et sa phrase reste');
    await hush();
    await p.click('#veditNo');
    await said(/Rien de nouveau n'est parti/);
    assert.deepStrictEqual([spent(), await p.isVisible('#vedit')], [[15], true], '« Annuler et répéter » non plus');

    // ---------- une autre phrase est une autre dépense : celle d'avant n'est plus touchée ----------
    await hear('Ajoute 40 € de train');
    await did();
    await fixTo('Ajoute 45 € de train');
    await p.waitForFunction(() => document.querySelector('#vyou').textContent === 'Ajoute 45 € de train');
    await did();
    assert.deepStrictEqual(spent().sort(), [15, 45]);

    // ---------- Cortex a oublié comment annuler (redémarré) ----------
    await p.route('**/api/actions?*', async (route) => { const r = await (await route.fetch()).json(); await route.fulfill({ json: { ...r, done: [], undone: [] } }); });
    await fixTo('Ajoute 48 € de train');
    await said(/ne peut plus annuler.*Rien de nouveau/);
    assert.deepStrictEqual(spent().sort(), [15, 45], 'jamais une seconde');
    await p.unroute('**/api/actions?*');

    // ---------- un rendez-vous ajouté sans carte : une seule fois dans l'agenda ----------
    const d = day(3).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
    await hear(`Ajoute dentiste le ${d} à 14h à mon agenda`, dentist(14));
    await did();
    assert.strictEqual(agenda(/Dentiste/).length, 1);
    await fixTo(`Ajoute dentiste le ${d} à 16h à mon agenda`, dentist(16));
    await p.waitForFunction(() => /16h/.test(document.querySelector('#vyou').textContent));
    await did();
    const at = agenda(/Dentiste/);
    assert.strictEqual(at.length, 1, at.join());
    assert.match(at[0], /T1[56]0000/, 'le bon : 16 h, en heure de Paris ou universelle');
    assert.deepStrictEqual(errors, []);
    console.log('voice fix: OK');
  } finally {
    await chrome.close(); await close(); await app.close?.();
  }
})().catch((e) => { console.error(e); process.exit(1); }).then(() => process.exit());
