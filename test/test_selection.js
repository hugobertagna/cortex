// Un passage sélectionné dans la note ouverte part avec la question (public/app/assistant.js, context.selection) :
// l'éditeur et l'aperçu, la puce « Sélection », les questions proposées, le bouton près du passage, le passage gardé
// pour « Réessayer » et retiré une fois répondu. L'assistant est intercepté : aucun moteur n'est appelé. Le bloc
// envoyé au modèle est testé par test_third_party et test_chats. Sautée sans Playwright.
/* global document, state, aiState, openNote, KeyboardEvent -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;

const strict = process.env.CORTEX_TEST_BROWSER === '1';
const skip = (why) => { if (strict) { console.error('selection : ' + why); process.exit(1); } console.log(`selection : sauté (${why})`); process.exit(0); };

(async () => {
  let pw;
  try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'sel-'));
  fs.writeFileSync(path.join(vaultDir, 'Cours.md'), '# Cours\n\nLa photosynthèse transforme la lumière en énergie chimique.\n\nUn autre paragraphe, sans rapport.\n');
  fs.writeFileSync(path.join(vaultDir, 'Autre.md'), '# Autre\n\nRien ici.\n');
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const errors = [];
  const asked = [];
  let answer = 'ok';
  try {
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin) return r.abort();
      if (u.pathname === '/api/ai/status') return r.fulfill({ json: { engine: 'api', account: { installed: true, loggedIn: false }, api: { configured: true } } });
      if (u.pathname === '/api/ai/chat') {
        asked.push(JSON.parse(r.request().postData() || '{}'));
        const body = answer === 'error' ? 'data: {"type":"error","message":"Claude est surchargé.","retry":true}\n\ndata: {"type":"done"}\n\n' : 'data: {"type":"text","delta":"D\'accord."}\n\ndata: {"type":"done"}\n\n';
        return r.fulfill({ status: 200, contentType: 'text/event-stream', body });
      }
      return r.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.byId.size > 0);
    const open = async (id) => { await page.evaluate((x) => openNote(x), id); await page.waitForFunction((x) => state.current?.id === x, id); };
    const chips = () => page.$$eval('#aiCtx span', (xs) => xs.map((x) => x.textContent.replace('✕', '').trim()));
    const sugg = () => page.$$eval('#aiLog .ai-sugg button', (xs) => xs.map((x) => x.textContent));
    // selects a sentence of the preview with the mouse, as a user does
    const selectInPreview = async (text) => {
      const box = await page.evaluate((t) => {
        const w = document.createTreeWalker(document.querySelector('#preview'), 4);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.data.indexOf(t);
          if (i < 0) continue;
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + t.length);
          const b = r.getBoundingClientRect();
          return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 };
        }
        return null;
      }, text);
      assert.ok(box, 'le texte est dans l\'aperçu : ' + text);
      await page.mouse.move(box.x1, box.y); await page.mouse.down(); await page.mouse.move(box.x2, box.y, { steps: 6 }); await page.mouse.up();
    };
    await open('Cours');
    await page.evaluate(() => document.querySelector('.seg [data-mode="preview"], [data-mode="preview"]')?.click());
    await page.waitForFunction(() => document.querySelector('#preview').textContent.includes('photosynthèse') && document.querySelector('#preview').getClientRects().length > 0);

    // ---------- the preview: the button next to the passage opens the assistant with it ----------
    assert.ok(await page.$eval('#selAsk', (b) => b.classList.contains('hidden')));
    await selectInPreview('photosynthèse transforme la lumière');
    await page.waitForFunction(() => !document.querySelector('#selAsk').classList.contains('hidden'));
    await page.click('#selAsk');
    await page.waitForFunction(() => document.activeElement?.id === 'aiInput');
    assert.ok((await chips()).some((c) => /^Sélection 4 mots$/.test(c)), JSON.stringify(await chips()));
    assert.deepStrictEqual(await sugg(), ['Explique-moi ce passage simplement', 'Résume ce passage', 'Fais des fiches de révision de ce passage', 'Interroge-moi sur ce passage']);
    assert.ok(await page.$eval('#selAsk', (b) => b.classList.contains('hidden')));

    // ---------- an answer in error keeps the passage for « Réessayer »; answered, it leaves ----------
    answer = 'error';
    await page.click('#aiLog .ai-sugg button');
    await page.waitForFunction(() => document.querySelector('#aiLog .ai-msg.bot') && !aiState.busy);
    assert.deepStrictEqual([asked[0].text, asked[0].context.note, asked[0].context.selection], ['Explique-moi ce passage simplement', 'Cours', 'photosynthèse transforme la lumière']);
    assert.ok((await chips()).some((c) => /^Sélection/.test(c)), 'gardée après une erreur');
    answer = 'ok';
    await page.fill('#aiInput', 'Et en plus simple ?');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !aiState.busy && !aiState.selection);
    assert.strictEqual(asked[1].context.selection, 'photosynthèse transforme la lumière');
    assert.ok(!(await chips()).some((c) => /^Sélection/.test(c)), 'retirée une fois répondue');
    await page.fill('#aiInput', 'Merci');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !aiState.busy);
    assert.ok(!('selection' in asked[2].context), 'la question suivante part sans le passage');

    // ---------- the editor (textarea), the chip dropped, a click that unselects, another note ----------
    await page.evaluate(() => document.querySelector('[data-mode="edit"]')?.click());
    await page.waitForFunction(() => document.querySelector('#editor').getClientRects().length > 0);
    const pick = (from, to) => page.evaluate(([a, b]) => { const ed = document.querySelector('#editor'); ed.focus(); ed.setSelectionRange(ed.value.indexOf(a), ed.value.indexOf(b) + b.length); ed.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true })); }, [from, to]);
    await pick('Un autre', 'rapport.');
    assert.ok((await chips()).some((c) => /^Sélection 5 mots$/.test(c)), JSON.stringify(await chips()));
    await page.click('#aiCtx [data-drop="selection"]');
    assert.ok(!(await chips()).some((c) => /^Sélection/.test(c)));
    await pick('Un autre', 'rapport.');
    await page.evaluate(() => { const ed = document.querySelector('#editor'); ed.setSelectionRange(3, 3); ed.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true })); });
    assert.ok(!(await chips()).some((c) => /^Sélection/.test(c)), 'plus rien de sélectionné : plus de puce');
    await pick('Un autre', 'rapport.');
    await open('Autre');
    await page.fill('#aiInput', 'Autre question');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !aiState.busy);
    assert.ok(!('selection' in asked.at(-1).context), 'le passage d\'une autre note ne part jamais');
    assert.ok(!(await chips()).some((c) => /^Sélection/.test(c)));
    // a long passage: only its beginning, and the chip says so
    await open('Cours');
    await page.evaluate(() => { const ed = document.querySelector('#editor'); ed.value = 'mot '.repeat(5000); ed.focus(); ed.setSelectionRange(0, ed.value.length); ed.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true })); });
    assert.ok((await chips()).some((c) => /\(début\)/.test(c)), JSON.stringify(await chips()));
    assert.strictEqual(await page.evaluate(() => aiState.selection.text.length), 8000);
    await ctx.close();
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
  assert.deepStrictEqual(errors, []);
  console.log('selection : OK (Chromium)');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
