// « Envoyer » sur une carte de mail laisse 5 secondes pour annuler. Si la carte disparaît pendant ce temps (nouvelle
// conversation, autre conversation ouverte, carte redessinée sans elle, panneau fermé), le mail ne part pas : jamais
// un envoi dont l'utilisateur ne voit plus la carte. Dans Chromium, sur la vraie page (envoi remplacé par un relevé).
/* global document, window, onActionsEvent, setPanel, setRightTab -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { args: [repo, scratch], browserTrust } = require('./env');

const view = fs.readFileSync(path.join(repo, 'public', 'pending-view.js'), 'utf8');
assert.match(view, /if \(!el\.isConnected \|\| !el\.getClientRects\(\)\.length \|\| !keys\.has\(key\)\) return end\(false\);/, 'le compte à rebours vérifie que la carte est encore là');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('send countdown: OK (navigateur sauté : ' + why + ')');
};
(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const vaultDir = path.join(scratch, 'countdown-vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Accueil.md'), '# Accueil\n');
  const { startServer } = require(path.join(repo, 'server'));
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  try {
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
    await browserTrust(ctx, srv); // the secret of this launch (lib/local-auth.js), as the app's window has it
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
    let engine = 'account'; // le même essai partout, que Claude Code soit installé sur ce PC ou non
    await ctx.route('**/api/ai/status', (r) => r.fulfill({ json: { engine, account: { installed: true, loggedIn: Boolean(engine) }, api: {} } }));
    const p = await ctx.newPage();
    await p.clock.install(); // the 5 seconds of each countdown are played by the clock of the page, not waited for
    await p.goto(`http://127.0.0.1:${srv.port}/`, { waitUntil: 'load' });
    await p.waitForFunction(() => typeof renderActions === 'function' && document.querySelector('#aiActions'));
    // l'envoi est relevé, jamais fait ; le panneau de l'assistant est ouvert
    await p.evaluate(() => {
      window.__sent = [];
      const real = window.api;
      window.api = async (url, opts) => { if (String(url).startsWith('/api/actions/send')) { window.__sent.push(opts.body); return { to: opts.body.to }; } return real(url, opts); };
      setPanel(true);
      setRightTab('ai');
    });
    const card = (id) => ({ id, type: 'mail', to: 'ami@exemple.fr', cc: '', subject: 'Bonjour', body: 'Texte', from: 'moi@gmail.com', canSend: true, unknown: [], files: [] });
    // eslint-disable-next-line no-undef -- aiActions : un « let » de public/app/actions.js, côté page
    const show = (list) => p.evaluate((l) => { onActionsEvent({ chatId: aiState.chatId, actions: l }); }, list);
    const sent = () => p.evaluate(() => window.__sent.map((b) => b.id));

    // la carte reste : le mail part après 5 secondes (le relevé fonctionne)
    await show([card('a1')]);
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(6200);
    assert.deepStrictEqual(await sent(), ['a1']);

    // un double clic : compté une fois, pas annulé par son second clic
    await show([card('a1b')]);
    await p.dblclick('#aiActions [data-main]');
    assert.ok(await p.isVisible('#aiActions [data-pv-stop]'), 'le compte continue');
    await p.clock.runFor(6200);
    assert.deepStrictEqual(await sent(), ['a1', 'a1b']);
    await p.evaluate(() => window.__sent.pop());

    // une nouvelle conversation pendant le compte à rebours : rien ne part
    await show([card('a2')]);
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(1500);
    await show([]); // ce que font « Nouvelle conversation » et l'ouverture d'une autre conversation
    await p.clock.runFor(5500);
    assert.deepStrictEqual(await sent(), ['a1'], 'la carte disparue n\'envoie rien');

    // la carte redessinée sans elle, une autre à sa place : rien ne part non plus
    await show([card('a3')]);
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(1200);
    await show([card('a4')]);
    await p.clock.runFor(5500);
    assert.deepStrictEqual(await sent(), ['a1']);

    // le panneau fermé : la carte n'est plus à l'écran, rien ne part
    await show([card('a5')]);
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(1200);
    await p.evaluate(() => setPanel(false));
    await p.clock.runFor(5500);
    assert.deepStrictEqual(await sent(), ['a1'], 'panneau fermé : rien ne part');
    // une autre conversation à l'écran (ses cartes, une pile neuve), puis « Annuler » : rien ne part
    await p.evaluate(() => { setPanel(true); setRightTab('ai'); });
    await show([card('a6')]);
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(1200);
    // eslint-disable-next-line no-undef -- côté page
    await p.evaluate((c) => { aiState.chatId = 'autre'; onActionsEvent({ chatId: 'autre', actions: [c] }); }, card('a7'));
    await p.clock.runFor(5500);
    assert.deepStrictEqual(await sent(), ['a1'], 'autre conversation : rien ne part');
    await p.click('#aiActions [data-main]');
    await p.click('#aiActions [data-pv-stop]');
    await p.clock.runFor(5500);
    assert.deepStrictEqual(await sent(), ['a1'], '« Annuler » : rien ne part');
    assert.ok(await p.isEnabled('#aiActions [data-main]'), 'la carte attend toujours');

    // plus rien de branché : la carte qui attend reste à l'écran au-dessus du branchement, s'annule, et part au clic
    engine = null;
    await p.evaluate(() => setRightTab('ai'));
    await p.waitForSelector('#aiSetup:not(.hidden)');
    await p.waitForSelector('#aiLogin', { state: 'visible' });
    await p.click('#aiActions [data-main]');
    await p.click('#aiActions [data-pv-stop]');
    await p.click('#aiActions [data-main]');
    await p.clock.runFor(6200);
    assert.deepStrictEqual(await sent(), ['a1', 'a7']);
    // un envoi demandé dans la conversation : visible et annulable là, et devant la liste des conversations
    await show([{ ...card('a8'), autoAt: (await p.evaluate(() => Date.now())) + 60e3 }]);
    assert.ok(await p.isVisible('#aiActions [data-pv="hold"]'), 'sans moteur : « Annuler l\'envoi »');
    engine = 'account';
    await p.evaluate(() => setRightTab('ai'));
    await p.click('#aiConvs');
    assert.ok(await p.isVisible('#aiActions [data-pv="hold"]'), 'devant les conversations : « Annuler l\'envoi »');
    await p.click('#aiChatsClose');
    await p.click('#aiSettings');
    assert.ok(await p.isVisible('#aiActions [data-pv="hold"]') && await p.isVisible('#aiSetup'), 'devant les réglages aussi');
    await ctx.close();
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
  console.log('send countdown: OK');
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });
