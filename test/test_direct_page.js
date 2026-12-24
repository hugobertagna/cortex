// What the assistant does at once, on the screen (public/direct.js): the PC's panel and the phone's page, light and dark,
// in Chromium, against the real server with fake agendas and a scripted model (test/fakes/direct.js). One line, « Annuler »
// and « Modifier »; one question with answers to touch; the cards that keep a click are short. CORTEX_SHOTS = a folder
// for the screenshots. Skipped without Playwright.
/* global window, document, innerWidth, askAssistant, askHere, aiState, state, CortexTheme -- in page.evaluate */
process.env.TZ = 'Europe/Paris';
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch], browserTrust } = require('./env');
const { start, day } = require('./fakes/direct');
const shots = process.env.CORTEX_SHOTS;
const iso = (n, h, m) => day(n, h, m).toISOString();

(async () => {
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; console.log('direct page: OK (sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const { F, M, srv, close } = await start(repo, scratch);
  Object.assign(require(repo + '/lib/direct-run').LIMITS, { read: 0, hour: 200 }); // the agenda is emptied between two schemes: always read again
  const act = (input) => [{ name: 'prepare_action', input }];
  const count = (re) => [...F.ics.values()].filter((r) => re.test(r.data)).length;
  const errors = []; let page = null;
  const views = {
    pc: { ctx: { viewport: { width: 1366, height: 768 } }, url: '/', box: '#aiInput', strip: '#aiDirect', card: '#aiActions .pv-card', me: '.ai-msg.user', bot: '.ai-msg.bot', min: 34,
      open: (p) => p.evaluate(() => { window.setPanel(true); window.setRightTab('ai'); }), fresh: (p) => p.click('#aiNew'), chat: () => aiState.chatId, page: (t) => askAssistant(t), more: '[data-pv="more"]', main: '[data-main]' },
    phone: { ctx: { ...pw.devices['iPhone 13'] }, url: '/m.html', box: '#q', strip: '#direct', card: '.card', me: '.me', bot: '.bot', min: 44,
      open: (p) => p.evaluate(() => window.goScreen('chat')), fresh: (p) => p.evaluate(() => document.querySelector('#new').click()), chat: () => state.chatId, page: (t) => askHere(t), more: '[data-act="more"]', main: '.go, .danger' },
  };
  try {
    for (const [name, v] of Object.entries(views).filter(([k]) => !process.env.CORTEX_VIEW || k === process.env.CORTEX_VIEW)) for (const scheme of ['light', 'dark'].filter((k) => !process.env.CORTEX_SCHEME || k === process.env.CORTEX_SCHEME)) {
      const at = `${name} ${scheme}`;
      F.ics.clear(); await srv.accounts.sync('ic');
      const ctx = await chrome.newContext({ ...v.ctx, colorScheme: scheme, reducedMotion: 'reduce', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
      await browserTrust(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(8000);
      page = p;
      p.on('pageerror', (e) => errors.push(`${at} : ${e.message}`));
      p.on('request', (r) => { if (!r.url().startsWith(srv.url) && !/^(data|blob):/.test(r.url())) errors.push(`${at} : ${r.url()}`); });
      await p.goto(srv.url + v.url);
      if (name === 'pc') await p.evaluate((s) => CortexTheme.set(s), scheme);
      await v.open(p);
      const shot = async (what) => { if (shots) await p.screenshot({ path: path.join(shots, `direct-${name}-${scheme}-${what}.png`) }); };
      const ask = async (text, steps) => { M.script(steps); await p.fill(v.box, text); await p.press(v.box, 'Enter'); if (name === 'phone') await p.evaluate(() => { const b = document.querySelector('#q'); if (b.value.trim()) document.querySelector('#f').requestSubmit(); }); };
      const idle = () => p.waitForFunction(({ s }) => (s === 'pc' ? !aiState.busy : !state.busy), { s: name });
      const last = () => p.locator(v.bot).last().innerText();
      const buttons = () => p.locator(`${v.strip} button:visible`).allInnerTexts();
      const fits = async (what) => {
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${at}, ${what} : rien ne dépasse`);
        for (const b of await p.locator(`${v.strip} button:visible`).all()) assert.ok((await b.boundingBox()).height >= v.min, `${at}, ${what} : ${await b.innerText()} assez grand`);
      };
      await v.fresh(p);

      // ---------- « ok » is worth the click on the card he sees; never on one he is changing ----------
      await ask('tu proposes quoi pour bouger ?', [act({ type: 'event', title: 'Escalade', start: iso(6, 10) }), 'Je te propose ça.']);
      await p.waitForSelector(v.card); await idle();
      await shot('accord-carte');
      if (name === 'pc') await p.locator(`${v.card} ${v.more}`).first().click().catch(() => {});
      await ask('ok je valide', []); await idle();
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`);
      assert.match(await last(), /^Ajouté : Escalade, .* à 10 h, iCloud/, at);
      assert.deepStrictEqual([await p.locator(v.card).count(), count(/Escalade/), await buttons()], [0, 1, ['Annuler', 'Modifier']], at);
      await shot('accord-fait');
      // a card he is changing: his words are only on this screen
      await ask('tu proposes quoi d\'autre ?', [act({ type: 'note', title: 'Bagages', body: '- pull' }), 'Je te propose ça.']);
      await p.waitForSelector(v.card); await idle();
      await p.locator(`${v.card} ${v.more}`).first().click(); await p.locator(`${v.card} :is([data-pv="edit"], [data-act="edit"])`).first().click().catch(() => {});
      await p.locator(`${v.card} :is([name="title"], [data-f="title"])`).first().fill('Bagages de Léa');
      await ask('ok', []); await idle();
      assert.match(await last(), /Tu es en train de modifier cette carte[\s\S]*touche son bouton/, at); assert.ok(![...srv.vault.notes.keys()].includes('Bagages'), at);
      await v.fresh(p);

      await ask('tu proposes quoi pour bouger ?', [act({ type: 'event', title: 'Escalade', start: iso(9, 10) }), 'Je te propose ça.']);
      await p.waitForSelector(v.card); await idle(); await ask('vas-y', []); await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      await p.click(`${v.strip} [data-dr="undo"]`); await p.waitForFunction((s) => /Annulé : Escalade/.test(document.querySelector(s)?.innerText || ''), v.strip);
      await v.fresh(p);

      // ---------- already in an agenda: the card says which one, and « Ajouter quand même » is one more click ----------
      await ask('tu proposes quoi pour souffler ?', [act({ type: 'event', title: 'Yoga doux', start: iso(12, 18) }), 'Je te propose ça.']);
      await p.waitForSelector(v.card); await idle(); await ask('vas-y', []); await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle(); await v.fresh(p);
      await ask('tu proposes quoi pour souffler ?', [act({ type: 'event', title: 'Yoga au parc', start: iso(12, 18) }), 'Je te propose ça.']);
      await p.waitForSelector(v.card); await idle();
      const add = p.locator(`${v.card} :is(${v.main})`).first();
      await add.click(); await p.locator(v.card, { hasText: 'Ajouter quand même' }).waitFor();
      await add.evaluate((b) => b.click()); // a second tap at the same place
      assert.match(await p.locator(v.card).innerText(), /déjà dans[\s\S]*Yoga doux/, at); assert.strictEqual(await add.innerText(), 'Ajouter quand même');
      assert.ok((await add.boundingBox()).height >= v.min, at); await shot('doublon');
      await p.waitForFunction(() => !document.querySelector('.c-new')); assert.strictEqual(count(/Yoga au parc/), 0, at);
      await add.click(); await p.waitForFunction((s) => !document.querySelector(s), v.card); assert.strictEqual(count(/Yoga au parc/), 1, at);
      await v.fresh(p);

      // ---------- the question, touched ----------
      await ask("demain j'ai repas de noël chez X, ajoute-le à mon calendrier", [act({ type: 'event', title: 'Repas de Noël chez X', start: iso(1, 12) }), "Je te demande l'heure."]);
      await p.waitForSelector(`${v.strip} [data-dr-say]`); await idle();
      assert.strictEqual((await last()).trim(), 'À quelle heure ?', at);
      assert.deepStrictEqual((await buttons()).map((x) => x.replace(/\s+/g, ' ')), ['Midi', 'Soir 19 h', 'Toute la journée'], at);
      assert.strictEqual(await p.locator(v.card).count(), 0, 'pas de carte');
      await fits('question'); await shot('question');
      await p.click(`${v.strip} [data-dr-say="Midi"]`);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      assert.strictEqual((await p.locator(v.me).last().innerText()).trim(), 'Midi');
      assert.match(await last(), /^Ajouté : Repas de Noël chez X, .* à 12 h, iCloud/);
      assert.deepStrictEqual(await buttons(), ['Annuler', 'Modifier'], at); assert.strictEqual(count(/Repas/), 1);
      assert.strictEqual(await p.locator(`${v.strip} .dr-line`).count(), 0, 'dite une fois, dans la réponse');
      await fits('fait'); await shot('fait');

      // ---------- « Modifier » ----------
      await p.click(`${v.strip} [data-dr="edit"]`);
      assert.strictEqual(await p.evaluate(() => document.activeElement.name), 'title', 'le curseur dans le formulaire');
      assert.deepStrictEqual([await p.inputValue(`${v.strip} [name="start"]`), await p.inputValue(`${v.strip} [name="end"]`)], ['12:00', '13:00']);
      await p.fill(`${v.strip} [name="start"]`, '12:30'); assert.strictEqual(await p.inputValue(`${v.strip} [name="end"]`), '13:30', 'la durée suit');
      await p.fill(`${v.strip} [name="place"]`, 'Voiron');
      await fits('formulaire'); await shot('modifier');
      await p.click(`${v.strip} [data-dr="save"]`);
      await p.waitForFunction((s) => /12 h 30/.test(document.querySelector(s)?.innerText || ''), v.strip);
      assert.match(F.find(/Repas/), /LOCATION:Voiron/); assert.strictEqual(await p.locator(`${v.strip} form:visible`).count(), 0);
      // whole day: no hour asked
      await p.click(`${v.strip} [data-dr="edit"]`); await p.check(`${v.strip} [name="allDay"]`); assert.strictEqual(await p.isVisible(`${v.strip} [name="start"]`), false);
      await p.click(`${v.strip} [data-dr="edit"]`);

      // ---------- « Annuler » ----------
      await p.click(`${v.strip} [data-dr="undo"]`);
      await p.waitForFunction((s) => /Annulé : Repas de Noël/.test(document.querySelector(s)?.innerText || ''), v.strip);
      assert.deepStrictEqual([await buttons(), count(/Repas/)], [[], 0], at);

      // ---------- « Annuler » without an answer: what really happened is read again, and said ----------
      const said = (re) => p.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(`${s} .dr-say`)?.textContent || ''), [v.strip, re.source]);
      await v.fresh(p);
      await ask('ajoute orthodontiste demain à 10h à mon agenda', [act({ type: 'event', title: 'Orthodontiste', start: iso(1, 10) }), 'Ok.']);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      await p.route('**/api/actions/undo', (route) => route.abort()); // never reached Cortex
      await p.click(`${v.strip} [data-dr="undo"]`); await said(/Pas annulé : « Orthodontiste » est toujours là/);
      assert.deepStrictEqual([await buttons(), count(/Orthodontiste/)], [['Annuler', 'Modifier'], 1], at);
      await p.route('**/api/actions?chat=*', (route) => route.abort()); // Cortex does not answer at all
      await p.click(`${v.strip} [data-dr="undo"]`); await said(/impossible de dire si « Orthodontiste » est annulé/);
      await p.unroute('**/api/actions?chat=*'); await p.unroute('**/api/actions/undo');
      // « Modifier »: saved, its answer lost
      await p.route('**/api/actions/edit', async (route) => { await route.fetch(); await route.abort(); });
      await p.click(`${v.strip} [data-dr="edit"]`); await p.fill(`${v.strip} [name="place"]`, 'Voiron'); await p.click(`${v.strip} [data-dr="save"]`);
      await p.waitForFunction((s) => /Voiron/.test(document.querySelector(`${s} .dr-line`)?.textContent || '') && !document.querySelector(`${s} form`), v.strip);
      assert.match(F.find(/Orthodontiste/), /LOCATION:Voiron/);
      await p.route('**/api/actions/undo', async (route) => { await route.fetch(); await route.abort(); }); // done, its answer lost
      await p.click(`${v.strip} [data-dr="undo"]`); await said(/^Annulé : Orthodontiste$/);
      assert.deepStrictEqual([await buttons(), count(/Orthodontiste/)], [[], 0], at);
      await p.unroute('**/api/actions/undo'); await p.unroute('**/api/actions/edit');

      // ---------- the answer cut off after it was written: what was added is said above « Annuler » ----------
      await p.route('**/api/ai/chat', async (route) => { await route.fetch(); await route.abort(); });
      await ask('ajoute kiosque demain à 9h à mon agenda', [act({ type: 'event', title: 'Kiosque', start: iso(1, 9) }), 'Ok.']);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      assert.ok(!/Ajouté/.test(await last()), `${at} : la réponse est coupée`);
      assert.match(await p.locator(`${v.strip} .dr-line`).innerText(), /^Ajouté : Kiosque, .* à 9 h, iCloud$/, at);
      await fits('coupée'); await shot('coupee');
      await p.unroute('**/api/ai/chat');

      // ---------- a double click on « Envoyer »: sent once, not stopped by its own second click ----------
      await v.fresh(p);
      M.script(['Bonjour à toi.']); await p.fill(v.box, 'bonjour');
      await p.dblclick(name === 'pc' ? '#aiSend' : '#send'); await idle();
      assert.match(await last(), /Bonjour à toi/, `${at} : double clic`);

      // ---------- a remark on the date: other days to touch ----------
      const ymd = (n) => { const d = day(n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      await ask('ajoute podologue demain à 11h à mon agenda', [act({ type: 'event', title: 'Podologue', start: iso(1, 11) }), act({ type: 'other_days', days: [ymd(4), ymd(5)] }), 'Attention, demain est férié : le cabinet sera sûrement fermé.']);
      await p.waitForSelector(`${v.strip} [data-day="${ymd(4)}"]`); await idle();
      assert.match(await last(), /^Ajouté : Podologue[\s\S]*férié/, at);
      const days = await buttons();
      assert.deepStrictEqual([days.length, /^Garder /.test(days[0]), days[3], days[4]], [5, true, 'Annuler', 'Modifier'], `${at} : ${days}`);
      await fits('autres jours'); await shot('jours');
      await p.click(`${v.strip} [data-day="${ymd(4)}"]`);
      await p.waitForFunction((s) => !document.querySelector(`${s} [data-day]`), v.strip);
      assert.match(F.find(/Podologue/), new RegExp(`DTSTART[^:]*:${iso(4, 11).replace(/[-:]|\.\d+/g, '')}`)); assert.deepStrictEqual(await buttons(), ['Annuler', 'Modifier']);
      assert.ok((await p.innerText(v.strip)).includes(`Podologue, ${day(4).toLocaleDateString('fr-FR', { weekday: 'long' })}`), 'la ligne dit le nouveau jour');

      // ---------- beside a fold: the line, « Annuler » and « Modifier » stay in sight ----------
      await ask('ajoute vaccin demain à 16h et dis-moi où me garer', [[{ text: 'Le parking est rue des Lilas.\n\n### Plus de détails\nIl ouvre à 7 h.\n' }, act({ type: 'event', title: 'Vaccin', start: iso(1, 16) })[0]], 'Ok.']);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      assert.match(await last(), /Le parking est rue des Lilas\.\s+Ajouté : Vaccin[\s\S]*Plus de détails/, at);
      assert.deepStrictEqual([await buttons(), await p.locator(`details ${v.strip}, details [data-dr]`).count(), await p.getByText('Il ouvre à 7 h.').isVisible()], [['Annuler', 'Modifier'], 0, false], at);
      await fits('pli'); await shot('pli');
      // the question of Cortex, once, with its own answers; the model's are left out
      await ask('ajoute piano demain à mon agenda', [act({ type: 'event', title: 'Piano', start: iso(1, 12) }), 'À quelle heure ?\nChoix : Midi | 18 h']);
      await p.waitForSelector(`${v.strip} [data-dr-say]`); await idle();
      assert.deepStrictEqual([(await last()).trim(), await p.locator('[data-say]:visible').count(), (await buttons()).length], ['À quelle heure ?', 0, 3], at);
      // an answer the model offers and he touches: its words, not his; a card, nothing written alone
      await v.fresh(p);
      await ask('des idées pour demain ?', ['Une séance de cinéma.\nSuite : Ajoute cinéma demain à 20h à mon agenda']);
      await p.waitForSelector('[data-say]:visible'); await idle();
      M.script([act({ type: 'event', title: 'Cinéma', start: iso(1, 20) }), 'Une carte est prête.']);
      await p.click('[data-say]:visible'); await p.waitForSelector(v.card); await idle();
      assert.strictEqual(count(/Cinéma/), 0, `${at} : rien d'écrit`);
      await v.fresh(p);

      // ---------- refused: said in place, nothing touched ----------
      await ask('ajoute garagiste demain à 8h à mon agenda', [act({ type: 'event', title: 'Garagiste', start: iso(1, 8) }), 'Ok.']);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`); await idle();
      assert.ok(!/Annulé/.test(await p.innerText(v.strip)), 'le mot d\'avant est parti');
      await p.waitForTimeout(400); F.touch(/Garagiste/, 'SUMMARY:Garagiste', 'SUMMARY:Garagiste Durand');
      await p.click(`${v.strip} [data-dr="undo"]`);
      await p.waitForFunction((s) => /a changé depuis/.test(document.querySelector(s)?.innerText || ''), v.strip);
      assert.strictEqual(count(/Garagiste Durand/), 1);
      // reloaded: the buttons are still there with the conversation
      await p.reload(); await v.open(p);
      await p.waitForSelector(`${v.strip} [data-dr="undo"]`);

      // ---------- a note: « Ouvrir » ----------
      await v.fresh(p);
      const title = `Idées ${name} ${scheme}`;
      await ask(`crée une note ${title} avec : un livre`, [act({ type: 'note', title, body: '- un livre' }), 'Ok.']);
      await p.waitForSelector(`${v.strip} [data-dr="open"]`); await idle();
      assert.deepStrictEqual(await buttons(), ['Annuler', 'Ouvrir']);
      await p.click(`${v.strip} [data-dr="undo"]`); await p.waitForFunction((s) => /Annulé/.test(document.querySelector(s)?.innerText || ''), v.strip);

      // ---------- a request the page wrote is not the user's: a card, short ----------
      await v.fresh(p);
      M.script([act({ type: 'event', title: 'Rendez-vous banque', start: iso(2, 10) }), 'Une carte est prête.']);
      await p.evaluate(v.page, 'ajoute Rendez-vous banque après-demain à 10h à mon agenda');
      await p.waitForSelector(v.card); await idle();
      assert.strictEqual(count(/banque/), 0, 'rien d\'écrit');
      const card = p.locator(v.card).first();
      const seen = (await card.locator('button:visible, a:visible').allInnerTexts()).map((x) => x.trim());
      assert.deepStrictEqual(seen, ['Ignorer', 'Plus', 'Ajouter à iCloud'], `${at} : une action principale`);
      await shot('carte');
      await card.locator(v.more).click();
      const all = (await card.locator('button:visible, a:visible').allInnerTexts()).map((x) => x.trim());
      assert.strictEqual(new Set(all).size, all.length, `jamais deux boutons du même nom : ${all}`);
      await card.locator(v.main).first().click();
      await p.waitForFunction((s) => !document.querySelector(s), v.card); assert.strictEqual(count(/banque/), 1);

      // ---------- the same left in the box while the assistant answers, sent from there: still the page's words ----------
      await v.fresh(p);
      await p.evaluate(({ n, t }) => { const st = n === 'pc' ? aiState : state; st.busy = true; const go = n === 'pc' ? askAssistant : askHere; return Promise.resolve(go(t)).then(() => { st.busy = false; }); }, { n: name, t: 'ajoute Rendez-vous impôts après-demain à 9h à mon agenda\n' });
      M.script([act({ type: 'event', title: 'Rendez-vous impôts', start: iso(2, 9) }), 'Une carte est prête.']);
      await p.focus(v.box); await p.evaluate((n) => { if (n === 'pc') window.aiSubmit(); else document.querySelector('#f').requestSubmit(); }, name);
      await p.waitForSelector(v.card); assert.strictEqual(count(/impôts/), 0, `${at} : rien d'écrit`);
      await ctx.close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('direct page OK');
  } catch (e) { console.error(e, errors, (await page?.innerText('body').catch(() => '') || '').slice(-900)); process.exitCode = 1; }
  await chrome.close(); await close();
  setTimeout(() => process.exit(), 500).unref();
})();
