// La voix et la réponse de l'assistant passent avant le travail de fond (lib/give-way.js) : l'index de la recherche par
// le sens s'arrête après son petit lot, reprend seul là où il en était, et ne se refait pas après un redémarrage.
// Faux modèle, fausse voix, fausse API : aucun téléchargement, aucun son.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { GiveWay } = require(repo + '/lib/give-way');
const { Semantic } = require(repo + '/lib/semantic');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, what, ms = 20e3) => { for (const t = Date.now(); !ok();) { if (Date.now() - t > ms) throw new Error('trop long : ' + what); await sleep(5); } };
const text = (s) => `${s}, avec assez de texte pour vouloir dire quelque chose.`;

// un faux modèle : ms par texte, chaque lot noté
function fakeModel(ms = 0) {
  const m = { ms, batches: [], texts: [], fail: false };
  m.load = async () => async (texts) => {
    const at = Date.now();
    if (m.ms) await sleep(m.ms * texts.length);
    m.batches.push({ at, end: Date.now(), n: texts.length, query: texts[0].startsWith('query:') });
    m.texts.push(...texts.filter((t) => !t.startsWith('query:')));
    return { dims: [texts.length, 2], data: new Float32Array(texts.flatMap((t) => (/tarte|dessert/i.test(t) ? [1, 0] : [0, 1]))) };
  };
  return m;
}
function fakeVault(root, n) {
  const notes = new Map();
  for (let i = 0; i < n; i++) notes.set('n' + i, { id: 'n' + i, title: 'n' + i, content: text(i ? 'Note ' + i : 'Une tarte aux pommes'), tags: [] });
  return { root, notes, searchable: () => notes.values(), getAny: (id) => notes.get(id) };
}
const newRoot = () => fs.mkdtempSync(path.join(scratch, 'voix-'));
const opts = (m, giveWay) => ({ cacheDir: path.join(scratch, 'models'), load: m.load, giveWay });

async function theGate() {
  const g = new GiveWay({ restMs: 60, turnMs: 400, maxMs: 1000, tickMs: 5 });
  const waited = async () => { const t = Date.now(); await g.turn(); return Date.now() - t; };
  assert.ok(await waited() < 40, 'au calme : aucune attente');
  const a = g.hold();
  const b = g.hold();
  a(); a(); // relâché deux fois : ne compte qu'une fois
  assert.strictEqual(g.busy, true, 'l\'autre demande tient encore');
  setTimeout(b, 80);
  const w = await waited();
  assert.ok(w >= 120 && w < 380, 'reprend un peu après la dernière demande : ' + w);
  assert.strictEqual(g.busy, false);
  // usage continu : un tour quand même
  const c = g.hold();
  const turn = await waited();
  assert.ok(turn >= 350 && turn < 900, 'un tour pendant un usage continu : ' + turn);
  // une demande jamais relâchée (un oubli, une panne) ne bloque pas pour toujours
  await until(() => !g.busy, 'demande oubliée', 3000);
  c();
  // plus rien à faire : l'attente s'arrête
  const d = g.hold();
  let on = true;
  setTimeout(() => { on = false; }, 50);
  const t = Date.now();
  await g.turn(() => on);
  assert.ok(Date.now() - t < 300);
  d();
}

async function theIndex() {
  const m = fakeModel(5);
  const g = new GiveWay({ restMs: 150, turnMs: 60e3, tickMs: 5 });
  const v = fakeVault(newRoot(), 60);
  const sem = new Semantic(v, opts(m, g));
  await sem.enable();
  await until(() => sem.index.size >= 10, 'début de l\'index');
  const release = g.hold();
  await sleep(80); // le lot en cours finit
  const n = m.batches.length;
  const size = sem.index.size;
  assert.ok(size < 60, 'il reste des notes');
  await sleep(250);
  assert.strictEqual(m.batches.length, n, 'rien ne se calcule pendant que Cortex parle');
  let st = sem.status();
  assert.deepStrictEqual([st.state, st.paused, st.indexed, st.indexed + st.pending], ['indexing', true, size, 60], 'l\'état dit la pause, et le compte est juste');
  // la recherche marche pendant la pause
  const t = Date.now();
  assert.strictEqual((await sem.search('un dessert', { limit: 1 }))[0].id, 'n0');
  assert.ok(Date.now() - t < 200, 'la question n\'attend pas la fin de la pause');
  release();
  await until(() => sem.state === 'ready', 'reprise');
  assert.strictEqual(sem.index.size, 60);
  assert.strictEqual(m.texts.length, 60, 'rien de perdu, rien de recommencé');
  st = sem.status();
  assert.deepStrictEqual([st.state, st.paused, st.pending], ['ready', false, 0]);

  // désactivée pendant la pause : elle s'arrête sans attendre
  v.notes.get('n1').content = text('Changée');
  const again = g.hold();
  sem.notesChanged(['n1']);
  await sleep(30);
  sem.disable();
  await until(() => !sem.pumping, 'arrêt pendant la pause', 2000);
  assert.deepStrictEqual([sem.state, sem.status().paused, m.texts.length], ['off', false, 60]);
  again();
}

// un lot reste court, même quand le modèle est lent (un petit serveur) ; un long document s'arrête au milieu
async function smallBatches() {
  const m = fakeModel(150);
  const g = new GiveWay({ restMs: 30, turnMs: 60e3, tickMs: 5 });
  const v = fakeVault(newRoot(), 0);
  const para = (i) => `Paragraphe ${i} ` + 'du long document de cours, '.repeat(30);
  v.notes.set('Long', { id: 'Long', title: 'Long', content: Array.from({ length: 16 }, (_, i) => para(i)).join('\n\n'), tags: [] });
  const sem = new Semantic(v, opts(m, g));
  await sem.enable();
  await until(() => m.batches.length >= 2, 'deux lots');
  const release = g.hold();
  await sleep(900);
  const n = m.texts.length;
  assert.ok(n < 16, 'arrêté au milieu du document');
  await sleep(300);
  assert.strictEqual(m.texts.length, n);
  release();
  await until(() => sem.state === 'ready', 'fin du document');
  assert.strictEqual(m.texts.length, 16, 'le document reprend au passage suivant');
  assert.ok(m.batches.every((b) => b.end - b.at < 1000), 'chaque lot dure moins d\'une seconde : ' + m.batches.map((b) => b.end - b.at));
  // un modèle rapide garde de grands lots
  const fast = fakeModel(1);
  const v2 = fakeVault(newRoot(), 0);
  v2.notes.set('Long', v.notes.get('Long'));
  const sem2 = new Semantic(v2, opts(fast, new GiveWay()));
  await sem2.enable();
  await until(() => sem2.state === 'ready', 'modèle rapide');
  assert.ok(fast.batches.some((b) => b.n === 8), 'lots : ' + fast.batches.map((b) => b.n));
}

// après une mise à jour : ce qui n'est pas encore là (OneDrive pas monté, document pas encore lu) garde son index
async function afterRestart() {
  const root = newRoot();
  const v = fakeVault(root, 6);
  Object.assign(v.notes.get('n1'), { kind: 'pdf', textStatus: 'ok' });
  const first = fakeModel();
  const s1 = new Semantic(v, opts(first, new GiveWay()));
  await s1.enable();
  await until(() => s1.state === 'ready', 'premier index');
  assert.strictEqual(first.texts.length, 6);

  const v2 = fakeVault(root, 6);
  const pdf = v2.notes.get('n1');
  const full = pdf.content;
  Object.assign(pdf, { kind: 'pdf', textStatus: 'pending', content: '' });
  const onedrive = v2.notes.get('n2'); const gone = v2.notes.get('n3');
  v2.notes.delete('n2'); v2.notes.delete('n3');
  const second = fakeModel();
  const s2 = new Semantic(v2, opts(second, new GiveWay()));
  s2.sync(); // relu avant que le modèle soit là : rien
  assert.strictEqual(s2.queue.size, 0);
  await s2.start();
  await until(() => s2.state === 'ready', 'redémarrage');
  assert.strictEqual(s2.status().indexed, 3, 'ce qui manque ne compte pas');
  assert.ok(!(await s2.search('note')).some((r) => ['n1', 'n2', 'n3'].includes(r.id)));
  // une autre note change : l'index est réécrit, ce qui manque y reste
  v2.notes.get('n4').content = text('Nouveau texte');
  s2.notesChanged(['n4']);
  await until(() => s2.state === 'ready' && second.texts.length === 1, 'une seule note relue');
  pdf.content = full; pdf.textStatus = 'ok';
  s2.notesChanged(['n1']);
  v2.notes.set('n2', onedrive);
  s2.sync(); // OneDrive est là
  await until(() => s2.state === 'ready', 'retour');
  assert.deepStrictEqual([s2.status().indexed, second.texts.length], [5, 1], 'rien de recalculé pour un texte inchangé');

  // encore un redémarrage : n3 revient, avec un autre texte → recalculé ; gardé 30 jours au plus
  const v3 = fakeVault(root, 6);
  v3.notes.get('n4').content = text('Nouveau texte');
  v3.notes.get('n3').content = gone.content + ' Et une suite.';
  const third = fakeModel();
  const s3 = new Semantic(v3, opts(third, new GiveWay()));
  await s3.start();
  await until(() => s3.state === 'ready', 'troisième');
  assert.deepStrictEqual([s3.status().indexed, third.texts.length], [6, 1], 'seul le texte changé est recalculé');
  v3.notes.delete('n5');
  s3.notesChanged(['n5']);
  await until(() => s3.state === 'ready' && !s3.pumping, 'écrit');
  const file = path.join(s3.indexDir, 'index.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(raw.notes.n5.away > 0);
  raw.notes.n5.away = Date.now() - 31 * 864e5;
  fs.writeFileSync(file, JSON.stringify(raw));
  const s4 = new Semantic(v3, opts(fakeModel(), new GiveWay()));
  s4._loadIndex();
  assert.deepStrictEqual([s4.index.has('n5'), s4.away.has('n5')], [false, false], 'oubliée après 30 jours');
}

async function theServer() {
  // la fausse voix : lente, ou en panne ; la fausse API : une réponse qui dure
  let voice = 'ok';
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(44)]);
  let asked = 0;
  const tts = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/health') { res.end('{}'); return; }
      asked++;
      setTimeout(() => { res.writeHead(voice === 'panne' ? 500 : 200); res.end(voice === 'panne' ? 'erreur' : wav); }, voice === 'longue' ? 5000 : 300);
    });
  });
  let finish = null;
  const api = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const say = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      say('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      say('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      say('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Voilà.' } });
      finish = () => { say('content_block_stop', { index: 0 }); say('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }); say('message_stop', {}); res.end(); };
    });
  });
  for (const s of [tts, api]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  process.env.CORTEX_NARRATOR_URL = `http://127.0.0.1:${tts.address().port}`;
  process.env.CORTEX_TTS_URL = 'http://127.0.0.1:1';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${api.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: newRoot(), port: 0, log: () => {} });
  const g = srv.vault.semantic.giveWay;
  g.restMs = 50;
  const post = (p, body, signal) => fetch(srv.url + p, { method: 'POST', signal, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const free = (what) => until(() => !g.busy, what, 2000);
  try {
    assert.strictEqual(g.busy, false);
    let p = post('/api/tts', { text: 'Bonjour.' });
    await until(() => asked === 1, 'la phrase demandée');
    assert.strictEqual(g.busy, true, 'une phrase se fabrique : l\'index attend');
    assert.strictEqual((await p).status, 200);
    await free('phrase dite');
    // le téléphone coupe au milieu
    voice = 'longue';
    const cut = new AbortController();
    p = post('/api/tts', { text: 'Une longue phrase.' }, cut.signal);
    p.catch(() => {});
    await until(() => asked === 2, 'la longue phrase');
    assert.strictEqual(g.busy, true);
    cut.abort();
    await free('téléphone parti');
    // la voix en panne
    voice = 'panne';
    assert.ok((await post('/api/tts', { text: 'Encore.' })).status >= 500);
    await free('voix en panne');
    // une réponse de l'assistant
    p = post('/api/ai/chat', { chatId: 'cvoix0001', text: 'Bonjour', context: {} });
    await until(() => finish, 'réponse commencée');
    assert.strictEqual(g.busy, true, 'une réponse s\'écrit : l\'index attend');
    finish(); finish = null;
    await (await p).text();
    await free('réponse finie');
    // la page fermée pendant la réponse
    const left = new AbortController();
    p = post('/api/ai/chat', { chatId: 'cvoix0002', text: 'Bonjour', context: {} }, left.signal);
    p.catch(() => {});
    await until(() => finish, 'seconde réponse');
    left.abort();
    await free('page fermée');
    // refusée à l'assistant : ne retient rien
    assert.strictEqual((await fetch(srv.url + '/api/tts', { method: 'POST', headers: { 'X-Cortex': '1', 'X-Cortex-Chat': 'c1', 'Content-Type': 'application/json' }, body: '{"text":"x"}' })).status, 403);
    assert.strictEqual(g.busy, false);
  } finally { for (const s of [tts, api]) { s.closeAllConnections(); s.close(); } await srv.close(); }
}

(async () => {
  const alive = setInterval(() => {}, 1000); // les attentes de Cortex ne tiennent pas le processus en vie
  await theGate();
  await theIndex();
  await smallBatches();
  await afterRestart();
  await theServer();
  clearInterval(alive);
  process.stdout.write('voice first OK\n', () => process.exit(0));
})().catch((e) => { console.error(e); process.exit(1); });
