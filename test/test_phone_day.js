// La vue Aujourd'hui du téléphone (public/m.js, loadDay) dans Chromium : aujourd'hui d'abord, puis « En retard » ;
// une case cochée s'annule 5 s (« Cochée · Annuler ») ; une lecture en échec garde ce qui était à l'écran, dit pas à
// jour ; la vue est relue quand la page revient ou que le jour a changé. Sautée sans Playwright.
/* global document, window, dayLoaded:writable -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { startServer } = require(repo + '/server');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const strict = process.env.CORTEX_TEST_BROWSER === '1';
const skip = (why) => { if (strict) { console.error('phone day : ' + why); process.exit(1); } console.log(`phone day : sauté (${why})`); process.exit(0); };

(async () => {
  let pw;
  try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }

  const vaultDir = fs.mkdtempSync(path.join(scratch, 'pd-'));
  const inbox = path.join(vaultDir, 'Tâches.md');
  fs.writeFileSync(inbox, `# Tâches\n\n- [ ] Rendre le livre 📅 ${day(-2)}\n- [ ] Acheter du pain 📅 ${day(0)}\n- [ ] Appeler mamie 📅 ${day(1)}\n- [ ] Ranger le bureau\n`);
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const errors = [];
  let fail = false; // the dashboard refused, as on a bad network
  try {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1 });
    await require('./env').browserTrust(ctx, srv);
    await ctx.route('**/api/dashboard*', (r) => (fail ? r.abort() : r.continue()));
    const m = await ctx.newPage();
    m.setDefaultTimeout(5000);
    m.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
    await m.goto(origin + '/m.html', { waitUntil: 'load' });
    await m.click('#today');
    await m.waitForSelector('#day h3.late');

    // ---------- today first, then what is late ----------
    const heads = () => m.$$eval('#day h3', (hs) => hs.map((h) => h.textContent.trim()));
    assert.deepStrictEqual((await heads()).slice(0, 3), ["Aujourd'hui", 'En retard', 'Demain'], 'aujourd\'hui avant « En retard »');
    const rows = (sel) => m.$$eval(sel, (xs) => xs.map((x) => x.textContent.trim()));
    const between = (a, b) => m.evaluate(([a, b]) => {
      const hs = [...document.querySelectorAll('#day h3')];
      const from = hs.find((h) => h.textContent.trim() === a);
      const out = [];
      for (let el = from.nextElementSibling; el && !(el.tagName === 'H3' && (!b || el.textContent.trim() === b)); el = el.nextElementSibling) if (el.matches('.drow')) out.push(el.textContent.trim());
      return out;
    }, [a, b]);
    assert.match((await between("Aujourd'hui", 'En retard')).join('|'), /Acheter du pain/);
    assert.match((await between('En retard', 'Demain')).join('|'), /Rendre le livre/);

    // ---------- a tick taken back: « Cochée · Annuler » ----------
    await m.click('#day .drow:has-text("Rendre le livre") input');
    await m.waitForSelector('#toast.show.act button');
    assert.match(await m.textContent('#toast'), /Cochée\s*Annuler/);
    await m.waitForFunction(() => !document.querySelector('#day h3.late'), null, { timeout: 5000 });
    assert.match(fs.readFileSync(inbox, 'utf8'), /- \[x\] Rendre le livre/);
    await m.click('#toast button');
    await m.waitForSelector('#day h3.late');
    assert.match(fs.readFileSync(inbox, 'utf8'), /- \[ \] Rendre le livre 📅 \d{4}-\d\d-\d\d\n/, 'la ligne revient comme avant, sans date de fin');
    assert.ok(!(await m.$('#toast.show')), 'le message part avec son bouton');
    // unticking shows no « Annuler »
    await m.click('#day .drow:has-text("Acheter du pain") input');
    await m.waitForSelector('#toast.show.act');
    await m.click('#toast button');
    await m.waitForFunction(() => !document.querySelector('#toast.show'));

    // ---------- a failed reading keeps the day on the screen ----------
    fail = true;
    await m.evaluate(() => { dayLoaded = { ...dayLoaded, at: Date.now() - 3600e3 }; document.dispatchEvent(new Event('visibilitychange')); });
    await m.waitForSelector('#day .dstale');
    assert.match(await m.textContent('#day .dstale'), /Pas à jour/);
    assert.ok((await rows('#day .drow')).some((t) => /Acheter du pain/.test(t)), 'les tâches déjà lues restent');
    assert.strictEqual(await m.$$eval('#day .dstale', (x) => x.length), 1);
    await m.click('#day [data-retry]');
    await m.waitForTimeout(300);
    assert.strictEqual(await m.$$eval('#day .dstale', (x) => x.length), 1, 'un seul avis, même après un second échec');
    fail = false;
    await m.click('#day [data-retry]');
    await m.waitForFunction(() => !document.querySelector('#day .dstale'));
    assert.match((await heads())[0], /Aujourd'hui/);

    // ---------- read again when the page comes back, or on a new day; not when it was just read ----------
    // counted in the page, in the same tick: loadDay asks at once, a live update of the server cannot be mistaken for it
    const asks = (set, how) => m.evaluate(([set, how]) => {
      if (set) dayLoaded = { ...dayLoaded, ...set };
      let c = 0;
      const real = window.fetch;
      window.fetch = (...a) => { c++; return real(...a); };
      (how === 'pageshow' ? window : document).dispatchEvent(new Event(how));
      window.fetch = real;
      return c;
    }, [set, how]);
    assert.strictEqual(await asks({ at: Date.now() }, 'visibilitychange'), 0, 'lue à l\'instant : pas relue');
    assert.ok(await asks({ ymd: '2000-01-01', at: Date.now() }, 'pageshow') > 0, 'un autre jour : relue');
    await m.waitForFunction(() => dayLoaded.ymd !== '2000-01-01');
    assert.ok(await asks({ at: Date.now() - 120e3 }, 'visibilitychange') > 0, 'revenue après deux minutes : relue');
    await m.click('#notesBtn');
    assert.strictEqual(await asks({ ymd: '2000-01-01', at: 0 }, 'visibilitychange'), 0, 'une autre vue à l\'écran : rien de lu');
    await ctx.close();
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
  assert.deepStrictEqual(errors, []);
  console.log('phone day : OK (Chromium, iPhone 13)');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
