// Le mode vocal du téléphone (public/m/voice.js, public/voice.js) : la réponse lue phrase par phrase pendant qu'elle arrive,
// la consigne « à voix haute » donnée aux deux moteurs de l'assistant (context.voice), l'écran plein et ses boutons ;
// et l'ergonomie de la page : barre d'onglets en bas, menu ⋯, bouton Retour du téléphone, retour du navigateur du
// serveur (« C'est fait ») qui fait reprendre la conversation.
/* global document */ // dans les page.evaluate de l'essai en navigateur
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo] = require('./env').args;
const V = require(repo + '/public/voice.js');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');

// ---------- le découpage de la réponse à lire ----------
assert.strictEqual(V.speechCut('Bonjour', false), 0, 'une phrase pas finie attend');
assert.strictEqual(V.speechCut('Bonjour. Tu as', false), 'Bonjour.'.length, 'jusqu\'à la phrase finie');
assert.strictEqual(V.speechCut('Un. Deux ! Trois', false), 'Un. Deux !'.length, 'jusqu\'à la dernière phrase finie');
assert.strictEqual(V.speechCut('Il fait 3.5 degrés', false), 0, 'un nombre à virgule ne coupe pas');
assert.strictEqual(V.speechCut('Ligne\nsuite', false), 'Ligne\n'.length, 'un retour à la ligne coupe');
assert.strictEqual(V.speechCut('Voici :\n```js\nconst a = 1;\n', false), 0, 'jamais au milieu d\'un bloc de code');
assert.strictEqual(V.speechCut('```js\nx\n```\nFini. Et', false), '```js\nx\n```\nFini.'.length, 'après le bloc fermé');
assert.strictEqual(V.speechCut('la fin sans point', true), 'la fin sans point'.length, 'à la fin, tout');
assert.strictEqual(V.speechCut('', true), 0);
// ce qui est dit d'un morceau : du texte simple
assert.strictEqual(V.speakable('**Demain** tu as [maths](x).'), 'Demain tu as maths.');

// ---------- la consigne « à voix haute » : les deux moteurs, depuis le contexte envoyé par la page ----------
for (const f of ['lib/ai.js', 'lib/ai-claude.js']) {
  const mod = require(path.join(repo, f));
  assert.match(mod.VOICE_HINT, /voix haute/, f);
  assert.match(mod.VOICE_HINT, /sans tableau/, f);
  assert.ok(read(f).includes('if (context?.voice) ctx.push(VOICE_HINT);'), f + ' : la consigne ajoutée au contexte');
}
const mjs = require('./env').phoneText();
assert.ok(mjs.includes('...(voice ? { voice: true } : {})'), 'la page demande une réponse à voix haute en mode vocal');
assert.ok(/if \(!voice\) say\(window\.CortexAnswer\.spoken\(answer\)\)/.test(mjs), 'le mode vocal lit lui-même, pas deux fois');
const vjs = read('public/voice-mode.js');
assert.ok(vjs.includes('speechCut(rest, final)'), 'lu pendant que la réponse arrive');
assert.ok(vjs.includes("navigator.wakeLock.request('screen')"), "l'écran reste allumé");
assert.ok(/LIMITS\.STALL_MS/.test(vjs), 'une synthèse bloquée ne fige pas la conversation');
// la logique ne connaît pas la mise en page : une refonte de l'écran ne la touche pas
assert.ok(!/querySelector|getElementById|innerHTML|\$\(/.test(vjs), 'public/voice-mode.js sans élément de la page');
// une carte préparée se valide au doigt ou d'un « ok » : le mode vocal le dit
assert.ok(mjs.includes('attend ton accord'), 'une carte à valider est signalée');

// ---------- la page ----------
const html = read('public/m.html');
for (const id of ['talk', 'more', 'moreBox', 'addBox', 'speak', 'tabs', 'plus', 'mailsTab', 'chatTab', 'today', 'notesBtn', 'chats', 'voice', 'vorb', 'vstate', 'vclose', 'vhands', 'vtype', 'vcards']) {
  assert.match(html, new RegExp(`id="${id}"`), id);
}
// les onglets sont en bas, après la case de saisie ; le mode vocal couvre tout
assert.ok(html.indexOf('id="tabs"') > html.indexOf('id="f"'), 'les onglets sous la case');
assert.match(require('./env').cssText('m.html'), /body\.kbd #tabs \{ display: none; \}/, 'les onglets cachés quand le clavier est ouvert');
assert.match(require('./env').cssText('m.html'), /prefers-reduced-motion/, 'les animations du mode vocal respectent le réglage du téléphone');
// le bouton Retour du téléphone ferme ce qui est ouvert
for (const name of ['view', 'convs', 'review', 'photo', 'voice']) assert.ok(mjs.includes(`openLayer('${name}'`), 'couche ' + name);
for (const name of ['add', 'more', 'month', 'seen', 'health', 'voiceset', 'spend']) assert.ok(mjs.includes(`openPanel('${name}'`), 'panneau ' + name);
assert.ok(mjs.includes('quietPop'), 'un retour fait par la page n\'est pas traité deux fois');

// ---------- la carte « Connexion » : le navigateur du serveur dans le même onglet, puis la conversation reprend ----------
assert.ok(mjs.includes('/bureau?a=${encodeURIComponent(a.id)}&amp;c=${encodeURIComponent(state.chatId)}'), 'le lien porte la carte et la conversation');
assert.ok(!/href="\/bureau[^"]*" target="_blank"/.test(mjs), 'plus d\'onglet à part');
assert.ok(mjs.includes("startParams.get('web')") && mjs.includes('deskBack('), 'au retour, la carte est validée et l\'assistant reprend');
assert.ok(/async function deskBack[\s\S]*?'\/api\/actions\/web'[\s\S]*?r\.resume/.test(mjs), 'même chemin que « C\'est fait »');

// ---------- la voix du serveur (lib/tts.js) : Piper sur la boucle locale, jamais ailleurs ----------
const http = require('http');
const fresh = (url) => {
  const p = require.resolve(path.join(repo, 'lib', 'tts.js'));
  delete require.cache[p];
  if (url === undefined) delete process.env.CORTEX_TTS_URL; else process.env.CORTEX_TTS_URL = url;
  return require(p);
};
assert.strictEqual(fresh('http://voix.example.com:5050').usable, false, 'une adresse hors du serveur est ignorée');
assert.strictEqual(fresh('https://127.0.0.1:5050').usable, false, 'http local seulement');
assert.strictEqual(fresh(undefined).usable, true, 'par défaut : 127.0.0.1:5050');
(async () => {
  const asked = [];
  let wav = true;
  const piper = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      asked.push([req.method, req.url, b]);
      if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"status":"healthy"}'); return; }
      res.writeHead(200, { 'Content-Type': wav ? 'audio/wav' : 'text/html' });
      res.end(wav ? Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40)]) : '<html>erreur</html>');
    });
  });
  await new Promise((r) => piper.listen(0, '127.0.0.1', r));
  try {
    const tts = fresh(`http://127.0.0.1:${piper.address().port}`);
    assert.strictEqual(await tts.available(), true);
    const out = await tts.synthesize('Bonjour.', { speed: 1.25 });
    assert.strictEqual(out.subarray(0, 4).toString(), 'RIFF');
    const syn = asked.find((a) => a[1] === '/synthesize');
    assert.deepStrictEqual(JSON.parse(syn[2]), { text: 'Bonjour.', length_scale: 0.8 }, 'la vitesse devient length_scale');
    await assert.rejects(tts.synthesize('x'.repeat(tts.MAX_TEXT + 1)), (e) => e.status === 413);
    await assert.rejects(tts.synthesize('  '), (e) => e.status === 400);
    wav = false;
    await assert.rejects(tts.synthesize('Bonjour.'), (e) => e.status === 502, 'une page d\'erreur n\'est jamais renvoyée comme du son');
    // rien n'écoute : pas de voix, la page garde celle du téléphone
    const none = fresh('http://127.0.0.1:1');
    assert.strictEqual(await none.available(), false);
    await assert.rejects(none.synthesize('Bonjour.'), (e) => e.status === 503);
    // la voix « narrateur » (ElevenLabs) : seulement avec la clé de l'utilisateur, jamais vers une autre adresse,
    // et Piper prend le relais si elle échoue
    let mp3 = true;
    const elv = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => (b += d));
      req.on('end', () => {
        asked.push(['eleven', req.url, b, req.headers['xi-api-key']]);
        if (!mp3) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"detail":"quota"}'); return; }
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        res.end(Buffer.from('ID3-son'));
      });
    });
    await new Promise((r) => elv.listen(0, '127.0.0.1', r));
    try {
      const t2 = fresh(`http://127.0.0.1:${piper.address().port}`);
      wav = true;
      assert.strictEqual(t2.elevenOn(), false, 'sans clé : Piper');
      assert.strictEqual((await t2.speak('Bonjour.')).type, 'audio/wav');
      process.env.CORTEX_ELEVENLABS_URL = 'https://ailleurs.example.com';
      process.env.CORTEX_ELEVENLABS_KEY = 'cle-essai';
      assert.strictEqual(t2.elevenOn(), false, 'jamais vers une autre adresse');
      process.env.CORTEX_ELEVENLABS_URL = `http://127.0.0.1:${elv.address().port}`;
      assert.strictEqual(t2.elevenOn(), true);
      const out = await t2.speak('Salut, moi c\'est Cortex.');
      assert.strictEqual(out.type, 'audio/mpeg');
      const call = asked.filter((a) => a[0] === 'eleven').pop();
      assert.match(call[1], /^\/v1\/text-to-speech\/nPczCjzI2devNBz1zQrb\?/, 'Brian par défaut');
      assert.strictEqual(call[3], 'cle-essai');
      assert.strictEqual(JSON.parse(call[2]).model_id, 'eleven_multilingual_v2', 'le modèle qui parle français');
      mp3 = false;
      assert.strictEqual((await t2.speak('Encore.')).type, 'audio/wav', 'crédit épuisé : Piper prend le relais');
      mp3 = true;
      assert.strictEqual((await t2.speak('Et là ?')).type, 'audio/wav', 'sans réessayer à chaque phrase');
      t2.resetEleven();
      assert.strictEqual((await t2.speak('Et là ?')).type, 'audio/mpeg');
      // la clé réglée depuis le téléphone : essayée avant d'être gardée, une clé refusée ne change rien
      delete process.env.CORTEX_ELEVENLABS_KEY;
      assert.strictEqual(t2.elevenOn(), false);
      assert.ok((await t2.tryKey('cle-du-telephone')).length > 0, 'une phrase dite');
      assert.strictEqual(t2.elevenOn(), false, 'essayée, pas encore gardée');
      t2.setKey('cle-du-telephone');
      assert.strictEqual(t2.elevenOn(), true);
      assert.strictEqual(asked.filter((a) => a[0] === 'eleven').pop()[3], 'cle-du-telephone');
      mp3 = false;
      await assert.rejects(t2.tryKey('mauvaise'), (e) => e.status === 400 && /refuse cette clé/.test(e.message));
      mp3 = true;
      t2.setKey('');
      assert.strictEqual(t2.elevenOn(), false, 'retour à Piper');
      const r2 = read('lib/routes/ai.js');
      assert.ok(/secrets\.protect\(key\)/.test(r2) && /await tts\.tryKey\(key\);/.test(r2), 'gardée chiffrée, après essai');
      assert.ok(mjs.includes("post('/api/voice', { key })"));
    } finally { elv.close(); delete process.env.CORTEX_ELEVENLABS_URL; delete process.env.CORTEX_ELEVENLABS_KEY; }
  } finally { piper.close(); delete process.env.CORTEX_TTS_URL; }
  // la route : pour la page seulement, jamais pour l'assistant ; la page s'en sert et garde la voix du téléphone en secours
  const routes = read('lib/routes/ai.js');
  assert.match(routes, /p === '\/api\/tts' && m === 'POST'\) \{\r?\n\s*if \(req\.headers\['x-cortex-chat'\]\) return send\(res, 403/);
  assert.match(routes, /'Content-Type': out\.type/);
  assert.ok(vjs.includes("fetch('/api/tts'") && vjs.includes('phoneSay(job.text)'), 'la voix du téléphone en secours');
  // les morceaux à dire : courts, sans rien perdre
  const long = 'Phrase un. '.repeat(60).trim();
  const parts = V.chunks(long);
  assert.ok(parts.length > 1 && parts.every((x) => x.length <= 560), 'des morceaux courts');
  assert.strictEqual(parts.join(' '), long, 'rien de perdu');
  assert.deepStrictEqual(V.chunks('Bonjour. Ça va ?'), ['Bonjour. Ça va ?']);
  // l'installation sur la VM : Piper sur 127.0.0.1 seulement
  const unit = read('scripts/vm/cortex-voice.service');
  assert.match(unit, /--host 127\.0\.0\.1 --port 5050/);
  assert.match(read('scripts/vm/setup.sh'), /piper_tts\.download_voices --download-dir/);
  const shown = await browser();
  console.log('phone voice: OK' + (shown ? '' : ' (navigateur sauté : Playwright absent)'));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// ---------- dans Chromium, en téléphone : onglets, Retour du téléphone, menu, mode vocal (si Playwright est là) ----------
async function browser() {
  let pw;
  try { pw = require('./browser'); } catch { return false; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch { return false; }
  const scratch = require('./env').scratch;
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'pv-'));
  fs.mkdirSync(path.join(vaultDir, 'Projets'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Projets', 'Alpha.md'), '# Alpha\n\nVoir [[Réunion]].\n');
  fs.writeFileSync(path.join(vaultDir, 'Réunion.md'), '# Réunion\n\nCompte rendu.\n');
  require(repo + '/lib/ai-claude').status = async () => ({ installed: true, loggedIn: true }); // un compte Claude : sans lui, l'assistant le dit d'abord (test_welcome)
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const errors = [];
  try {
    const ctx = await chrome.newContext({ ...pw.devices['Pixel 7'] });
    await require('./env').browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    await m.goto(`http://localhost:${srv.port}/m.html`, { waitUntil: 'load' });
    const view = () => m.evaluate(() => ['log', 'day', 'notes', 'convs'].filter((id) => !document.getElementById(id).hidden).join());
    const until = async (f, what) => { for (let i = 0; i < 80; i++) { if (await f()) return; await m.waitForTimeout(100); } throw new Error('attendu : ' + what); };
    // les onglets : un seul allumé, celui de la vue
    const lit = () => m.$$eval('#tabs .tab[aria-current]', (l) => l.map((b) => b.id).join());
    assert.strictEqual(await lit(), 'today');
    // une note lue, son lien suivi, Retour : la note d'avant, dans la vue Notes
    await m.click('#notesBtn');
    await until(async () => (await view()) === 'notes' && (await lit()) === 'notesBtn', 'Notes');
    await m.click('#find');
    await m.fill('#nq', 'alpha');
    await m.click('#nfound .nitem b >> text=Alpha');
    await m.waitForSelector('#nbody a.wl');
    await m.click('#nbody a.wl');
    await until(() => m.evaluate(() => document.querySelector('#ntitle').textContent === 'Réunion'), 'la note liée');
    await m.goBack();
    await until(() => m.evaluate(() => document.querySelector('#ntitle').textContent === 'Alpha' && !document.getElementById('notes').hidden), 'Retour : la note d\'avant');
    // les conversations ouvertes puis fermées, dans l'assistant : Retour ramène ensuite à Aujourd'hui
    await m.click('#nback');
    await m.click('#nsback'); // la recherche, comme on l'avait laissée
    await m.click('#chatTab');
    await until(async () => (await view()) === 'log', 'Assistant');
    await m.click('#chats');
    await until(async () => (await view()) === 'convs' && (await lit()) === 'chatTab', 'Conversations');
    await m.goBack();
    await until(async () => (await view()) === 'log', 'Retour : l\'assistant');
    await m.goBack();
    await until(async () => (await view()) === 'day', 'Retour depuis l\'assistant : Aujourd\'hui (pas une vieille note)');
    assert.strictEqual(new URL(m.url()).pathname, '/m.html', 'toujours dans Cortex');
    // la page ⋯ : Retour la ferme
    await m.click('#more');
    await m.waitForSelector('#moreBox:not([hidden])');
    await m.goBack();
    await m.waitForSelector('#moreBox', { state: 'hidden' });
    // le mode vocal : plein écran, Retour le ferme (le micro peut être refusé dans l'essai : la bulle attend un toucher)
    await m.click('#chatTab');
    await m.click('#talk');
    const opened = await m.evaluate(() => !document.getElementById('voice').hidden);
    if (opened) {
      await until(() => m.evaluate(() => ['listen', 'idle'].includes(document.getElementById('voice').dataset.phase)), 'le mode vocal écoute ou attend');
      await m.goBack();
      await m.waitForSelector('#voice', { state: 'hidden' });
    }
    // le clavier ouvert : les onglets se cachent
    await m.focus('#q');
    assert.ok(await m.evaluate(() => document.body.classList.contains('kbd')), 'onglets cachés pendant la saisie');
    assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
  } finally { await chrome.close(); srv.close?.(); }
  return true;
}
