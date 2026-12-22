// La voix « narrateur » du serveur (Supertonic 3, scripts/vm/tts_server.py) derrière lib/tts.js : elle parle d'abord,
// Piper prend le relais si elle manque, tarde ou se trompe, et le téléphone ensuite. Les nombres, heures et prix sont
// écrits en toutes lettres avant (lib/say-fr.js) : ces voix lisent mal « 14h30 ». Faux services, aucun son joué.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const { spoken, words } = require(repo + '/lib/say-fr.js');

// ---------- les nombres ----------
for (const [n, w] of [[0, 'zéro'], [16, 'seize'], [17, 'dix-sept'], [21, 'vingt et un'], [70, 'soixante-dix'], [71, 'soixante et onze'], [80, 'quatre-vingts'], [81, 'quatre-vingt-un'], [91, 'quatre-vingt-onze'], [99, 'quatre-vingt-dix-neuf'],
  [100, 'cent'], [200, 'deux cents'], [201, 'deux cent un'], [1000, 'mille'], [1999, 'mille neuf cent quatre-vingt-dix-neuf'], [2026, 'deux mille vingt-six'], [80000, 'quatre-vingt mille'], [200000, 'deux cent mille'], [1000000, 'un million'], [2000001, 'deux millions un']]) assert.strictEqual(words(n), w);
// ---------- ce qu'on écrit → ce qu'on dit ----------
for (const [t, s] of [
  ['Rendez-vous à 14h30.', 'Rendez-vous à quatorze heures trente.'],
  ['À 9h, puis 1h05 de train, fin à 21 h.', 'À neuf heures, puis une heure cinq de train, fin à vingt et une heures.'],
  ['De 8h-10h et à 18:45.', 'De huit heures à dix heures et à dix-huit heures quarante-cinq.'],
  ['Le billet coûte 12,50 €.', 'Le billet coûte douze euros cinquante.'],
  ['1 € ou 1 234 € ou 0,99€', 'un euro ou mille deux cent trente-quatre euros ou quatre-vingt-dix-neuf centimes'],
  ['Le 1er, au 2e étage, la 1re fois, la 5ème, la 9e', 'Le premier, au deuxième étage, la première fois, la cinquième, la neuvième'],
  ['le 12/01 et le 01/02/2027', 'le douze janvier et le premier février deux mille vingt-sept'],
  ['le 2026-12-23', 'le vingt-trois décembre deux mille vingt-six'],
  ['Tu as eu 15/20 et 8/10', 'Tu as eu quinze sur vingt et huit sur dix'],
  ['12,5 % et 3,05', 'douze virgule cinq pour cent et trois virgule zéro cinq'],
  ['M. Durand et Mme Roy', 'Monsieur Durand et Madame Roy'],
  ['1 fiche, 21 pages, 1 devoir', 'une fiche, vingt et une pages, un devoir'],
  ['Appelle le 06 12 34 05 78', 'Appelle le zéro six, douze, trente-quatre, zéro cinq, soixante-dix-huit'],
  ['3 km à 50 km/h, 20 °C, 5 min', 'trois kilomètres à cinquante kilomètres heure, vingt degrés, cinq minutes'],
  ['salle B12, 8-10 élèves, -5', 'salle B douze, huit à dix élèves, moins cinq'],
  ['Rien à changer, vraiment.', 'Rien à changer, vraiment.'],
]) assert.strictEqual(spoken(t), s, t);
assert.ok(!/\d/.test(spoken('Code 123456789012345, 007, v1.10.2, 192.168.1.1, 3²')), 'aucun chiffre ne reste');
const t0 = Date.now();
spoken('1 '.repeat(750)); spoken('9'.repeat(1500)); spoken('1/'.repeat(750)); spoken('1h'.repeat(750)); spoken(' '.repeat(1500));
assert.ok(Date.now() - t0 < 300, 'un texte piégé ne bloque pas');

// ---------- l'ordre des voix ----------
const service = (reply) => new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => { if (req.url === '/health') { res.end('{}'); return; } s.asked.push(JSON.parse(b)); reply(res); });
  });
  s.asked = [];
  s.listen(0, '127.0.0.1', () => { s.url = `http://127.0.0.1:${s.address().port}`; resolve(s); });
});
const wav = (tag) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40), Buffer.from(tag)]);
const fresh = () => { const p = require.resolve(repo + '/lib/tts.js'); delete require.cache[p]; return require(p); };
(async () => {
  let mode = 'ok';
  const narrator = await service((res) => {
    if (mode === 'muet') return;
    res.writeHead(mode === 'panne' ? 500 : 200);
    res.end(mode === 'ok' ? wav('narrateur') : 'erreur');
  });
  const piper = await service((res) => res.end(wav('piper')));
  const who = (o) => o.audio.subarray(44).toString();
  try {
    process.env.CORTEX_TTS_URL = piper.url;
    process.env.CORTEX_NARRATOR_URL = narrator.url;
    let tts = fresh();
    assert.strictEqual(who(await tts.speak('Cours à 14h30.')), 'narrateur');
    assert.strictEqual(narrator.asked[0].text, 'Cours à quatorze heures trente.');
    assert.strictEqual(await tts.voiceName(), 'narrateur');
    mode = 'panne';
    assert.strictEqual(who(await tts.speak('Encore à 9h.')), 'piper', 'une erreur : Piper dit la phrase');
    assert.strictEqual(piper.asked[0].text, 'Encore à neuf heures.');
    const n = narrator.asked.length;
    assert.strictEqual(who(await tts.speak('Et là ?')), 'piper');
    assert.strictEqual(narrator.asked.length, n, 'pas réessayée à chaque phrase');
    assert.strictEqual(await tts.voiceName(), 'piper', 'l\'écran dit la voix qu\'on entend');
    mode = 'muet';
    process.env.CORTEX_NARRATOR_MS = '200';
    tts = fresh();
    assert.strictEqual(who(await tts.speak('Trop lente.')), 'piper', 'trop lente : Piper');
    // le téléphone coupe : ce n'est pas une panne
    tts = fresh();
    const c = new AbortController();
    const p = tts.speak('Coupée.', { signal: c.signal });
    setTimeout(() => c.abort(), 60);
    await assert.rejects(p, (e) => e.status === 499);
    mode = 'ok';
    assert.strictEqual(who(await tts.speak('Suite.')), 'narrateur');
    // pas installée : rien ne change ; jamais hors du serveur ; Piper absent, le narrateur suffit
    process.env.CORTEX_NARRATOR_URL = 'http://127.0.0.1:1';
    assert.strictEqual(who(await fresh().speak('Seul.')), 'piper');
    process.env.CORTEX_NARRATOR_URL = 'http://voix.example.com:5052';
    tts = fresh();
    assert.strictEqual(who(await tts.speak('Ici.')), 'piper', 'une adresse hors du serveur est ignorée');
    process.env.CORTEX_NARRATOR_URL = narrator.url;
    process.env.CORTEX_TTS_URL = 'http://127.0.0.1:1';
    tts = fresh();
    assert.strictEqual(await tts.anyVoice(), true);
    assert.strictEqual(who(await tts.speak('Sans Piper.')), 'narrateur');
    // la page le sait
    const srv = await require(repo + '/server').startServer({ vaultDir: fs.mkdtempSync(path.join(scratch, 'vn-')), port: 0, log: () => {} });
    assert.strictEqual((await (await fetch(`http://127.0.0.1:${srv.port}/api/voice`)).json()).voice, 'narrateur');
    assert.deepStrictEqual(await (await fetch(`http://127.0.0.1:${srv.port}/api/tts`)).json(), { available: true, voice: 'narrateur' });
    // une clé ElevenLabs en panne : la voix dite est celle qu'on entend, et la clé peut toujours être retirée
    process.env.CORTEX_ELEVENLABS_URL = 'http://127.0.0.1:1';
    require(repo + '/lib/tts.js').setKey('cle-inventee-pour-l-essai');
    const eleven = async () => { const r = await (await fetch(`http://127.0.0.1:${srv.port}/api/voice`)).json(); return [r.voice, r.key]; };
    assert.deepStrictEqual(await eleven(), ['elevenlabs', true]);
    assert.strictEqual(who(await require(repo + '/lib/tts.js').speak('Crédit épuisé.')), 'narrateur');
    assert.deepStrictEqual(await eleven(), ['narrateur', true]);
    srv.close();
  } finally { narrator.closeAllConnections(); narrator.close(); piper.close(); }

  // ---------- l'installation : épinglée, vérifiée, sur la boucle locale, jamais lancée par setup.sh ----------
  const sh = read('scripts/vm/narrator.sh');
  assert.match(sh, /pip install[^\n]*--require-hashes[^\n]*--only-binary=:all:/);
  assert.match(sh, /sha256sum -c/);
  assert.match(sh, /REV=[0-9a-f]{40}/);
  const req = read('scripts/vm/narrator-requirements.txt').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  assert.ok(req.length >= 3 && req.every((l) => /^[\w-]+==[\w.]+ --hash=sha256:[0-9a-f]{64}$/.test(l)), 'chaque paquet a sa version et son empreinte');
  const sums = read('scripts/vm/narrator-model.sha256').split(/\r?\n/).filter(Boolean);
  assert.ok(sums.length >= 7 && sums.every((l) => /^[0-9a-f]{64} {2}[\w./-]+$/.test(l)));
  const py = read('scripts/vm/tts_server.py');
  assert.ok(py.includes("ThreadingHTTPServer(('127.0.0.1', PORT)") && /auto_download=False/.test(py), 'local, sans rien télécharger');
  assert.ok(/def log_message[\s\S]*?pass/.test(py), 'ce que Cortex dit ne s\'écrit nulle part');
  assert.match(read('scripts/vm/cortex-narrator.service'), /tts_server\.py/);
  assert.ok(!read('scripts/vm/setup.sh').includes('narrator.sh'));
  // les fichiers à écouter existent
  const doc = read('docs/voix/README.md');
  const files = [...doc.matchAll(/\]\((?:\.\/)?([\w-]+\.mp3)\)/g)].map((m) => m[1]);
  assert.ok(files.length >= 6);
  for (const f of files) assert.ok(fs.statSync(path.join(repo, 'docs/voix', f)).size > 20000, f);
  console.log('voice narrator: OK');
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error(e); process.exit(1); });
