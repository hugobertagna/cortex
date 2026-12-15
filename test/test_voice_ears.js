// L'oreille de Cortex (lib/stt.js : Whisper sur le serveur, boucle locale seulement), l'écoute par le micro du mode
// vocal (public/m.js), et l'envoi direct d'un mail quand l'utilisateur le demande lui-même (lib/actions.js).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const A = require(repo + '/lib/actions.js');

// ---------- « envoie-le » : seuls ses mots comptent, une négation l'emporte ----------
for (const t of ["Tu peux envoyer le mail au pire c'est un test", 'Envoie un mail à Paul pour lui dire bonjour', 'envoie-le', 'Vas-y envoie', "Tu peux l'envoyer à Lionel ?", 'Expédie-le'])
  assert.strictEqual(A.sendAsked(t), true, t);
for (const t of ['Prépare un mail pour Lionel', "Ne l'envoie pas encore", "Prépare-le sans l'envoyer", "Mets-le en brouillon, ne l'envoie pas", "Ne pas l'envoyer", "N'envoie rien", 'Pas encore envoyer', '', null])
  assert.strictEqual(A.sendAsked(t), false, String(t));
const mail = { type: 'mail', canSend: true, blocked: null, unknown: [] };
assert.strictEqual(A.autoSendable(mail, 'envoie-le'), true);
assert.strictEqual(A.autoSendable(mail, 'prépare-le'), false, 'pas demandé : la carte attend');
assert.strictEqual(A.autoSendable({ ...mail, unknown: ['x@y.fr'] }, 'envoie-le'), false, 'jamais vers une adresse inconnue');
assert.strictEqual(A.autoSendable({ ...mail, canSend: false }, 'envoie-le'), false, 'une boîte qui ne peut pas envoyer');
assert.strictEqual(A.autoSendable({ ...mail, blocked: 'non' }, 'envoie-le'), false);
assert.strictEqual(A.autoSendable({ ...mail, type: 'event_delete' }, 'envoie-le'), false, 'seulement un mail');
assert.ok(A.AUTO_SEND_MS >= 5000, 'le temps d\'annuler');
// la question en cours, par conversation, oubliée au bout de 10 minutes
const store = new A.Actions();
store.noteAsked('c1', 'envoie-le');
assert.strictEqual(store.askedText('c1'), 'envoie-le');
assert.strictEqual(store.askedText('c2'), '');
assert.strictEqual(store.askedText('c1', Date.now() + 11 * 60e3), '');
// la route : la carte part seule après le délai, « Annuler l'envoi » l'arrête, un clic de l'utilisateur prend la main
const routes = read('lib/routes/actions.js');
assert.ok(/autoSendable\(a, actions\.askedText\(chat\)\)/.test(routes), 'décidé par la question de l\'utilisateur');
assert.ok(/'\/api\/actions\/cancel-send'/.test(routes) && /a\.autoAt = null/.test(routes));
assert.ok(/if \(!a \|\| !a\.autoAt \|\| a\.busy\) return;/.test(routes), 'une carte annulée ou partie ne repart pas');
assert.ok(/actions\?\.noteAsked\(id, text\)/.test(read('lib/routes/ai.js')), 'la question notée à chaque message');
for (const f of ['public/m.js', 'public/app/actions.js']) assert.ok(read(f).includes('data-act="cancel-auto"') && read(f).includes("'/api/actions/cancel-send'"), f);

// ---------- l'écoute du mode vocal : micro ouvert, fin de phrase au silence, envoi à /api/stt ----------
const mjs = read('public/m.js');
assert.ok(mjs.includes("fetch('/api/stt')") && mjs.includes("post('/api/stt', { audio })"), 'Whisper quand le serveur l\'a');
assert.ok(/echoCancellation: true/.test(mjs) && /new MediaRecorder\(mic\.stream/.test(mjs));
assert.ok(/cap\.speech && now - last > 1200\) capStop\(true\)/.test(mjs), 'la fin de la parole : un silence');
assert.ok(/if \(micOk\(\)\) \{ if \(!vo\.cap\) vListenMic\(gen\); return; \}/.test(mjs), 'sinon la reconnaissance du téléphone');
assert.ok(/capStop\(false\);\s*micClose\(\);/.test(mjs), 'le micro fermé avec le mode vocal');
// l'installation : faster-whisper sur 127.0.0.1:5051, la voix d'homme par défaut
const py = read('scripts/vm/stt_server.py');
assert.ok(py.includes("ThreadingHTTPServer(('127.0.0.1', PORT)") && /language='fr'/.test(py) && /vad_filter=True/.test(py));
assert.ok(/def log_message[\s\S]*?pass/.test(py), 'ce qu\'on dit ne s\'écrit nulle part');
assert.match(read('scripts/vm/cortex-ears.service'), /stt_server\.py/);
const setup = read('scripts/vm/setup.sh');
assert.match(setup, /CORTEX_VOICE:-fr_FR-tom-medium/);
assert.match(setup, /pip install -q --upgrade faster-whisper/);
assert.match(setup, /is-active[^\n]*cortex-ears/);

// ---------- lib/stt.js contre un faux Whisper ----------
const fresh = (url) => {
  const p = require.resolve(path.join(repo, 'lib', 'stt.js'));
  delete require.cache[p];
  if (url === undefined) delete process.env.CORTEX_STT_URL; else process.env.CORTEX_STT_URL = url;
  return require(p);
};
assert.strictEqual(fresh('http://oreille.example.com:5051').usable, false, 'une adresse hors du serveur est ignorée');
assert.strictEqual(fresh(undefined).usable, true, 'par défaut : 127.0.0.1:5051');
(async () => {
  const got = [];
  let reply = { text: '  Bonjour Cortex  ' };
  const ears = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => {
      got.push([req.method, req.url, Buffer.concat(parts)]);
      if (req.url === '/health') { res.writeHead(200); res.end('{"ok":true}'); return; }
      res.writeHead(reply ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply || { error: 'son illisible' }));
    });
  });
  await new Promise((r) => ears.listen(0, '127.0.0.1', r));
  try {
    const stt = fresh(`http://127.0.0.1:${ears.address().port}`);
    assert.strictEqual(await stt.available(), true);
    assert.strictEqual(await stt.transcribe(Buffer.from('OggS-son')), 'Bonjour Cortex');
    const sent = got.find((g) => g[1] === '/transcribe');
    assert.strictEqual(sent[2].toString(), 'OggS-son', 'le son passe tel quel');
    await assert.rejects(stt.transcribe(Buffer.alloc(0)), (e) => e.status === 400);
    await assert.rejects(stt.transcribe(Buffer.alloc(stt.MAX_AUDIO + 1)), (e) => e.status === 413);
    reply = null;
    await assert.rejects(stt.transcribe(Buffer.from('x')), (e) => e.status === 400, 'un son illisible');
    const none = fresh('http://127.0.0.1:1');
    assert.strictEqual(await none.available(), false);
    await assert.rejects(none.transcribe(Buffer.from('x')), (e) => e.status === 503);
  } finally { ears.close(); delete process.env.CORTEX_STT_URL; }
  console.log('voice ears: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
