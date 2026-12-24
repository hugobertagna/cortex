// L'oreille de Cortex (lib/stt.js : Whisper sur le serveur, boucle locale seulement), l'écoute par le micro du mode
// vocal (public/voice-mode.js, essayée dans test_voice_mode), et les boutons qui arrêtent un envoi direct.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');

// l'envoi direct d'un mail : ses phrases sont dans test_send_asked, son délai, son annulation et ce qui compte comme ses
// mots dans test_send_cancel (par les vraies routes). Ici, les deux boutons qui l'arrêtent
for (const [f, button] of [['public/m/chat.js', 'data-act="cancel-auto"'], ['public/pending-view.js', 'data-pv="hold"']]) assert.ok(read(f).includes(button) && read(f).includes("'/api/actions/cancel-send'"), f);

// ---------- l'écoute du mode vocal : micro ouvert, fin de phrase au silence, envoi à /api/stt ----------
const mjs = require('./env').phoneText();
const vjs = read('public/voice-mode.js');
assert.ok(vjs.includes("ask('/api/stt')") && mjs.includes("post('/api/stt', { audio }, { signal })"), 'Whisper quand le serveur l\'a');
assert.ok(/echoCancellation: true/.test(vjs) && /new MediaRecorder\(mic\.stream/.test(vjs));
assert.ok(/wants\(\) === 'apple' && touch\) listenRec\(gen, touch\);\s*else if \(micOk\(\)\) listenMic\(gen, [^\n]*\);\s*else if \(Rec && wants\(\) === 'apple'\) \{/.test(vjs), 'Apple seulement après un toucher, l\'oreille de Cortex sinon ; « Cortex » choisi, jamais Apple');
// l'installation : faster-whisper sur 127.0.0.1:5051, la voix d'homme par défaut
const py = read('scripts/vm/stt_server.py');
assert.ok(py.includes("ThreadingHTTPServer(('127.0.0.1', PORT)") && /language='fr'/.test(py) && /vad_filter=True/.test(py));
assert.ok(/def log_message[\s\S]*?pass/.test(py), 'ce qu\'on dit ne s\'écrit nulle part');
assert.match(read('scripts/vm/cortex-ears.service'), /stt_server\.py/);
const setup = read('scripts/vm/setup.sh');
assert.match(setup, /CORTEX_VOICE:-fr_FR-tom-medium/);
assert.match(setup, /pip install -q --upgrade faster-whisper/);
assert.match(setup, /is-active[^\n]*cortex-ears/);
// Parakeet (scripts/vm/ears.sh) : tout est épinglé, vérifié avant de toucher à Whisper, et se retire
const better = read('scripts/vm/ears.sh');
assert.match(better, /--require-hashes --only-binary=:all:/);
assert.match(better, /\/resolve\/\$REV\/\$f/);
assert.match(better, /REV=[0-9a-f]{40}\b/);
assert.ok(better.indexOf('sha256sum -c --quiet "$SRC/ears-model.sha256"\n  cd ..') > 0 && better.indexOf('mv model.new model') < better.indexOf('install -m 644'), 'le modèle est vérifié avant de changer d\'oreille');
assert.match(better, /stop\(\) \{ back;/);
assert.match(better, /votre pays/, 'une vraie phrase d\'essai');
for (const l of read('scripts/vm/ears-model.sha256').trim().split('\n')) assert.match(l, /^[0-9a-f]{64} [ *][\w./-]+$/);
const reqs = read('scripts/vm/ears-requirements.txt').split('\n').filter((l) => l.trim() && !/^\s*#/.test(l)).join('\n').replace(/\\\n/g, ' ').split('\n');
for (const l of reqs) assert.match(l, /^[\w-]+==[\d.]+ .*--hash=sha256:[0-9a-f]{64}/, l);
const drop = read('scripts/vm/cortex-ears-parakeet.conf');
assert.ok(/IPAddressDeny=any\nIPAddressAllow=localhost/.test(drop) && /ProtectSystem=strict/.test(drop) && /CORTEX_STT_MODEL=parakeet/.test(drop));

// ---------- la trace des écoutes (lib/voice-trace.js) : des nombres et des noms connus, jamais un mot ; 7 jours ----------
{
  const T = require(path.join(repo, 'lib', 'voice-trace.js'));
  const dir = fs.mkdtempSync(path.join(scratch, 'trace-'));
  const file = path.join(dir, 'voice-trace.jsonl');
  const rows = () => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const now = Date.parse('2026-12-24T18:00:00Z');
  const DAY = 24 * 3600 * 1000;
  assert.strictEqual(T.add(dir, { ear: 'cortex', touch: false, got: 'mots', ms: 2400.4, max: 0.123456, events: [['garde', 0], ['parle', 640.2], ['mon code est 1234', 3], 'x'], ios: '26.6', app: true, muted: true, ready: 'live', ctx: 'un secret', bytes: 5120.4, rec: 0.2, text: 'un secret', at: 'hier' }, now), true);
  assert.deepStrictEqual(rows(), [{ at: '2026-12-24T18:00:00.000Z', ear: 'cortex', touch: false, got: 'mots', ms: 2400, max: 0.1235, muted: true, ready: 'live', ctx: '', bytes: 5120, rec: 0.2, events: [['garde', 0], ['parle', 640]], ios: '26.6', app: true }], 'ni le texte, ni un nom inconnu');
  for (const bad of [null, {}, { ear: 'apple', got: 'un secret' }, { ear: 'un secret', got: 'mots' }]) assert.strictEqual(T.add(dir, bad, now), false);
  T.add(dir, { ear: 'apple', got: 'attente', ios: 'un secret', max: NaN, ms: -4 }, now + DAY);
  assert.deepStrictEqual([rows().length, rows()[1].ios, rows()[1].max, rows()[1].ms], [2, '', 0, 0]);
  T.prune(dir, now + 7 * DAY);
  assert.deepStrictEqual(rows().map((r) => r.ear), ['apple'], 'plus de 7 jours : effacée');
  T.prune(dir, now + 8 * DAY);
  assert.strictEqual(fs.existsSync(file), false, 'effacée même si l\'on ne parle plus');
  for (let i = 0; i < T.MAX + 5; i++) T.add(dir, { ear: 'apple', got: 'mots', ms: i }, now);
  assert.deepStrictEqual([rows().length, rows().at(-1).ms], [T.MAX, T.MAX + 4], 'courte');
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
}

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
      got.push([req.method, req.url, Buffer.concat(parts), req.headers['x-cortex-words']]);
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
    assert.strictEqual(sent[3], undefined);
    await stt.transcribe(Buffer.from('OggS-noms'), { words: ['SVT', 'Mme Perrin'] });
    assert.match(Buffer.from(got.at(-1)[3], 'base64').toString(), /SVT.*Mme Perrin/, 'les noms connus aident la dictée');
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
