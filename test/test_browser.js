// Les essais de page sont muets : Chromium ne s'ouvre que par test/browser.js, et là, aucune page n'atteint la vraie voix
// du PC (la synthèse de Windows passe à travers --mute-audio). Vérifié par le compte des appels, jamais à l'oreille : la
// vraie fonction est remplacée par un compteur AVANT tout, sous test/browser.js.
/* global window, speechSynthesis, SpeechSynthesisUtterance -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;

// ---------- le garde-fou : aucun fichier n'ouvre un navigateur sans passer par test/browser.js ----------
const DIRECT = /(?:require|import)\s*\(?\s*['"`](?:playwright|@playwright\/|puppeteer|chrome-launcher|selenium)|from\s+['"`](?:playwright|puppeteer)|_?electron\.launch\(|chrome-headless-shell|(?:chrome|msedge)\.exe/;
const DOORS = ['test/browser.js', 'test/test_browser.js'];
function files(dir) {
  return fs.readdirSync(path.join(repo, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return ['node_modules', '.deps', 'fixtures'].includes(e.name) ? [] : files(rel);
    return /\.(?:js|cjs|mjs|jsx)$/.test(e.name) ? [rel] : [];
  });
}
const direct = (list) => list.filter(([rel, text]) => !DOORS.includes(rel) && DIRECT.test(text)).map(([rel]) => rel);
const all = [...files('test'), ...files('scripts')].map((rel) => [rel, fs.readFileSync(path.join(repo, rel), 'utf8')]);
assert.ok(all.filter(([, t]) => /require\('\.{1,2}\/browser'\)/.test(t)).length > 40, 'les essais de page passent par test/browser.js');
assert.deepStrictEqual(direct(all), [], 'ouvre un navigateur sans test/browser.js : le PC pourrait parler');
// waitForFunction(async …) n'attend rien : une promesse vaut « vrai », Playwright s'arrête au premier regard. Le même essai sans
// `async`, ou une boucle autour de page.evaluate
assert.deepStrictEqual(all.filter(([rel, t]) => !DOORS.includes(rel) && /waitForFunction\(\s*async\b/.test(t)).map(([rel]) => rel), [], 'une attente qui n\'attend pas');
// et il voit bien ce qu'il doit voir
for (const bad of ["pw = require('playwright');", "const { chromium } = await import('playwright-core')", 'import { chromium } from "playwright";', "require('puppeteer')", "spawn('C:/x/chrome.exe')"]) assert.deepStrictEqual(direct([['test/test_x.js', bad]]), ['test/test_x.js'], bad);

(async () => {
  const must = process.env.CORTEX_TEST_BROWSER === '1';
  let real;
  try { real = require('playwright'); } catch (e) { if (must) throw e; console.log('browser: OK (navigateur sauté : Playwright absent)'); return; }
  // sous test/browser.js : la vraie fonction devient un compteur, elle n'est jamais appelée, même si le reste a un défaut
  let reached = 0;
  let args = [];
  const { chromium } = real;
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (o) => {
    args = o.args;
    const b = await launch(o);
    const make = b.newContext.bind(b);
    b.newContext = async (...a) => {
      const ctx = await make(...a);
      await ctx.exposeBinding('__reached', () => { reached++; });
      await ctx.addInitScript(() => { window.SpeechSynthesis.prototype.speak = function speak() { window.__reached(); }; });
      return ctx;
    };
    return b;
  };
  let chrome;
  try { chrome = await require('./browser').chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] }); } catch (e) { if (must) throw e; console.log('browser: OK (navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const srv = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(req.url === '/in' ? '<p>dedans' : '<iframe src="/in"></iframe><script>window.early = []; const u = new SpeechSynthesisUtterance("dès le chargement"); u.onend = () => early.push("end"); speechSynthesis.speak(u);</script>'); });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const at = `http://127.0.0.1:${srv.address().port}/`;
  try {
    // le son des médias est coupé aussi, et les réglages d'un essai restent
    assert.ok(args.includes('--mute-audio') && args.includes('--autoplay-policy=user-gesture-required'));

    const say = (f) => f.evaluate(() => new Promise((done) => {
      const log = [];
      const [a, b] = ['un', 'deux'].map((t) => { const u = new SpeechSynthesisUtterance(t); for (const k of ['start', 'end', 'error']) u.addEventListener(k, (e) => { log.push(`${t} ${e.type}`); if (t === 'deux' && k === 'end') setTimeout(() => done([log, speechSynthesis.speaking, speechSynthesis.pending]), 0); }); return u; });
      speechSynthesis.speak(a); speechSynthesis.speak(b);
      log.push(`${speechSynthesis.speaking} ${speechSynthesis.pending}`);
    }));
    const SAID = [['true true', 'un start', 'un end', 'deux start', 'deux end'], false, false];
    const ctx = await chrome.newContext({ ...require('./browser').devices['iPhone 13'] });
    const page = await ctx.newPage();
    assert.deepStrictEqual(await say(page), SAID, 'une page vide');
    await page.goto(at);
    await page.waitForFunction(() => window.early.length === 1);
    assert.deepStrictEqual(await say(page), SAID, 'une page');
    assert.deepStrictEqual(await say(page.frames()[1]), SAID, 'un cadre');
    await page.reload();
    assert.deepStrictEqual(await say(page), SAID, 'rechargée');
    const [pop] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(() => { window.open('/in'); })]);
    await pop.waitForLoadState();
    assert.deepStrictEqual(await say(pop), SAID, 'une fenêtre ouverte par la page');
    const alone = await chrome.newPage();
    await alone.goto(at);
    assert.deepStrictEqual(await say(alone), SAID, 'browser.newPage');
    const n = chrome.contexts().length;
    await alone.close();
    assert.strictEqual(chrome.contexts().length, n - 1, 'son contexte se ferme avec elle');

    // coupée : elle le dit, et la file est vide
    assert.deepStrictEqual(await page.evaluate(() => new Promise((done) => {
      const u = new SpeechSynthesisUtterance('coupée');
      u.onend = () => done('fini');
      u.onerror = (e) => done([e.error, speechSynthesis.speaking, speechSynthesis.pending]);
      speechSynthesis.speak(u);
      speechSynthesis.cancel();
    })), ['canceled', false, false]);

    // un essai qui a sa propre fausse voix la garde, posée sur la page ou sur le contexte
    for (const on of ['page', 'contexte']) {
      const c = await chrome.newContext();
      const p = on === 'page' ? await c.newPage() : null;
      await (p || c).addInitScript(() => { window.mine = []; Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak: (u) => window.mine.push(u.text) } }); });
      const q = p || await c.newPage();
      await q.goto(at);
      assert.deepStrictEqual(await q.evaluate(() => window.mine), ['dès le chargement'], on);
      await c.close();
    }
    assert.strictEqual(reached, 0, 'la vraie voix du PC n\'est jamais appelée');
    // le compteur compte : sans la fausse voix, il aurait vu l'appel
    const bare = await (await chrome.newContext()).newPage();
    await bare.goto(at + 'in');
    await bare.evaluate(() => window.__reached());
    assert.strictEqual(reached, 1);
  } finally { await chrome.close(); srv.close(); }
  console.log('browser: OK (vraie voix appelée 0 fois)');
})().catch((e) => { console.error(e); process.exit(1); });
