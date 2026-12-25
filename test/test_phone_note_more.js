// Sous une note du téléphone (public/m/note-more.js) : « Cité par » et « Copier le texte ». Vrai serveur, notes inventées,
// Chromium en iPhone 13 (sauté sans Playwright, échec avec CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : dossier des captures.
/* global document, window -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };

(async () => {
  let chrome;
  let pw;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
    console.log('phone note more: sauté (pas de navigateur)');
    process.exit(0);
  }
  const dir = fs.mkdtempSync(path.join(scratch, 'phonemore-'));
  w(path.join(dir, 'Volcans.md'), '---\ntags: [svt]\n---\n# Volcans\n\nLa **lave** refroidit.\n');
  w(path.join(dir, 'Seule.md'), '# Seule\n\nPersonne ne la cite.\n');
  w(path.join(dir, 'Cours', 'Géologie.md'), '# Géologie\n\n- [ ] Relire [[Volcans|les volcans]] <img src=x onerror=alert(1)>\n');
  for (let i = 1; i <= 24; i++) w(path.join(dir, 'Lot', `Renvoi ${i}.md`), `# Renvoi ${i}\n\nVoir [[Volcans]].\n`);
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: dir, port: 0, log: () => {} });
  const errors = [];
  const wrong = [];
  for (const [colorScheme, width, height] of [['light', 390, 844], ['dark', 390, 844], ['light', 320, 568], ['dark', 260, 563]]) { // 260 : « aA » de Safari à 150 %
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.addInitScript(() => { Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { if (window.refuse) throw new Error('non'); window.copied = t; } } }); });
    await m.goto(srv.url + '/m.html');
    await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem');
    const open = async (id) => { await m.evaluate((x) => window.openNoteView(x), id); await m.waitForSelector('#nmore [data-copynote]'); };
    await open('Volcans');
    assert.match(await m.innerText('#nmore'), /Cité par 25 notes/);
    assert.strictEqual(await m.locator('#nmore .nitem').count(), 20);
    await m.click('#nmore [data-allcited]');
    assert.strictEqual(await m.locator('#nmore .nitem').count(), 25);
    const row = m.locator('#nmore .nitem', { hasText: 'Géologie' });
    assert.match(await row.innerText(), /Cours[\s\S]*Relire les volcans <img/, 'la phrase, en texte');
    await row.scrollIntoViewIfNeeded();
    if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `cite-par-${colorScheme}-${width}.png`) });
    for (const x of await m.evaluate(() => [...document.querySelectorAll('#nmore button')].filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent).concat([document.documentElement, ...document.querySelectorAll('#nread, #nread *')].some((x) => x.scrollWidth > x.clientWidth) ? ['dépasse'] : []))) wrong.push(`${colorScheme} ${width} : ${x}`);
    await m.click('#nmore [data-copynote]');
    await m.waitForFunction(() => window.copied);
    assert.strictEqual(await m.evaluate(() => window.copied), '# Volcans\n\nLa **lave** refroidit.', 'sans les propriétés');
    await m.evaluate(() => { window.refuse = true; });
    await m.click('#nmore [data-copynote]');
    await m.waitForFunction(() => /refuse la copie/.test(document.querySelector('#toast').textContent));
    // la note qui cite, puis Retour
    await m.locator('#nmore .nitem', { hasText: 'Géologie' }).click();
    await m.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Géologie');
    await m.goBack();
    await m.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Volcans' && document.querySelector('#nmore .nitem'));
    // personne ne la cite : rien à lire ; une note introuvable : rien du tout
    await open('Seule');
    assert.ok(!/Cité par/.test(await m.innerText('#nmore')));
    await m.evaluate(() => window.openNoteView('Nulle part'));
    await m.waitForFunction(() => /introuvable/.test(document.querySelector('#nbody').innerText));
    assert.strictEqual(await m.innerHTML('#nmore'), '');
    await ctx.close();
  }
  await chrome.close();
  assert.deepStrictEqual([wrong, errors], [[], []]);
  console.log('phone note more: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
