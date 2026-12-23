// Cortex sur téléphone : la page mobile de l'assistant, la voix (dictée, lecture), le raccourci d'écran d'accueil.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'vdata-'));
const { parseEvents, speakable, pickVoice } = require(repo + '/public/voice.js');

// le flux de l'assistant arrive en morceaux : un événement coupé attend la suite
let r = parseEvents('data: {"type":"text","delta":"Bon"}\n\ndata: {"type":"te');
assert.deepStrictEqual(r.events, [{ type: 'text', delta: 'Bon' }]);
r = parseEvents(r.rest + 'xt","delta":"jour"}\n\n: ping\n\n');
assert.deepStrictEqual(r.events, [{ type: 'text', delta: 'jour' }]);
assert.strictEqual(r.rest, '');
assert.deepStrictEqual(parseEvents('data: pas du json\n\n').events, [], 'une ligne illisible est ignorée');

// ce qui est lu à voix haute : du texte, pas du Markdown
assert.strictEqual(speakable('**Oui**, tu es *éligible* à la [prime](https://x.fr/p).'), 'Oui, tu es éligible à la prime.');
assert.strictEqual(speakable('# Titre\n- un\n- deux'), 'Titre. un. deux.');
assert.strictEqual(speakable('Avant\n```js\ncode();\n```\nAprès'), 'Avant. (code) Après.');
assert.strictEqual(speakable('Voir https://www.service-public.fr/particuliers'), 'Voir (lien).');
assert.strictEqual(speakable('| a | b |\n|---|---|\n| 1 | 2 |'), '(tableau)');
assert.strictEqual(speakable('`npm test` passe'), 'npm test passe.');
assert.ok(speakable('mot '.repeat(2000)).length <= 1500, 'une réponse très longue est coupée');

// une voix française si possible
const voices = [{ lang: 'en-US', name: 'Samantha' }, { lang: 'fr-CA', name: 'Amélie' }, { lang: 'fr-FR', name: 'Thomas' }];
assert.strictEqual(pickVoice(voices).name, 'Thomas');
assert.strictEqual(pickVoice([{ lang: 'fr-CA', name: 'Amélie' }]).name, 'Amélie');
assert.strictEqual(pickVoice([{ lang: 'en-US', name: 'S' }]), null);

(async () => {
  // le serveur sert la page mobile, son script, l'icône PNG (l'iPhone ne prend pas le SVG)
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'vv-'));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const m = await fetch(base + '/m.html');
  assert.strictEqual(m.status, 200);
  const html = await m.text();
  for (const s of ['/voice.js', '/m/core.js', '/m/boot.js', '/safe-html.js', '/vendor/marked.js', '/vendor/purify.js', 'apple-touch-icon', 'apple-mobile-web-app-capable', 'viewport']) assert.ok(html.includes(s), s);
  assert.strictEqual((await fetch(base + '/m/core.js')).status, 200);
  const png = Buffer.from(await (await fetch(base + '/icon-180.png')).arrayBuffer());
  assert.strictEqual(png.slice(1, 4).toString(), 'PNG');
  assert.strictEqual(png.readUInt32BE(16), 180, 'icône 180 px');
  // un téléphone qui ouvre Cortex est envoyé vers la page mobile (sauf s'il a choisi la version complète)
  assert.match(await (await fetch(base + '/')).text(), /<script src="\/phone-redirect\.js"><\/script>/);
  assert.match(await (await fetch(base + '/phone-redirect.js')).text(), /location\.replace\('\/m\.html'\)/);
  srv.close();
  console.log('voice: OK');
})().catch((e) => { console.error(e); process.exit(1); });
