// Une question coupée par l'arrêt de Cortex (lib/chats-open.js) : un vrai serveur tué en pleine réponse, relancé, la rend dans
// sa conversation, « interrompue ». Fausse API d'Anthropic, jamais de vrai compte. L'écran : test_phone_chat.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { fork, spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;
const { Chats } = require(repo + '/lib/chats');
const { CUT } = require(repo + '/lib/chats-open');

// le serveur à tuer : ce même fichier, relancé
if (process.env.CORTEX_CUT_VAULT) {
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false }); // jamais le vrai compte : la clé d'essai répond
  require(repo + '/server').startServer({ vaultDir: process.env.CORTEX_CUT_VAULT, port: 0, log: () => {} })
    .then((s) => process.send({ url: s.url, token: s.token }));
} else main().catch((e) => { console.error(e); process.exit(1); });

async function main() {
  const base = fs.mkdtempSync(path.join(scratch, 'chats-open-'));
  const until = async (what, test) => { for (let i = 0; i < 200; i++) { const v = test(); if (v) return v; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error('jamais : ' + what); };

  // ---------- la garde seule ----------
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const dir = path.join(base, 'seule');
  const file = (id) => path.join(dir, 'chats-open', id + '.json');
  const cut = (id, v) => { fs.mkdirSync(path.join(dir, 'chats-open'), { recursive: true }); fs.writeFileSync(file(id), JSON.stringify({ at: Date.now(), pid: dead, money: false, ...v })); };
  const c = new Chats(dir);
  const live = c.open.begin('cencours1', { q: 'En cours', said: true });
  live.wrote(); // la clé n'est pas encore lue : rien en clair d'ici là
  assert.ok(!fs.existsSync(file('cencours1')));
  const text = await until('la question gardée', () => fs.existsSync(file('cencours1')) && fs.readFileSync(file('cencours1'), 'utf8'));
  if (c.seal.key) assert.ok(!text.includes('En cours'), 'chiffrée partout où Cortex chiffre');
  c.open.recover();
  assert.strictEqual(c.get('cencours1'), null, 'une réponse en cours n\'est pas coupée');
  live.end();
  assert.ok(!fs.existsSync(file('cencours1')));

  // un autre Cortex du même PC qui répond encore : on n'y touche pas
  cut('cautre0001', { pid: process.ppid, turn: { q: 'Chez l\'autre' } });
  cut('ccoupe0001', { turn: { q: 'Et demain ?', said: true } });
  cut('cecrit0001', { turn: { q: 'Ajoute une tâche', said: true, wrote: true } });
  await c.ready();
  assert.strictEqual(c.get('cautre0001'), null);
  assert.deepStrictEqual([c.get('ccoupe0001').turns, c.get('cecrit0001').turns].map(([t]) => [t.q, t.a, t.error, t.said, t.wrote]), [['Et demain ?', '', CUT, true, undefined], ['Ajoute une tâche', '', CUT, true, true]]);
  await c.ready();
  assert.strictEqual(c.get('ccoupe0001').turns.length, 1, 'une seule fois');
  // reposée, puis coupée encore : une seule question à l'écran
  cut('ccoupe0001', { retry: true, turn: { q: 'Et demain ?', said: true } });
  await c.ready();
  assert.strictEqual(c.get('ccoupe0001').turns.length, 1);
  // supprimée pendant sa réponse : elle ne revient pas
  const gone = c.open.begin('cefface01', { q: 'Partie' });
  c.remove('cefface01'); gone.wrote();
  await new Promise((r) => { setTimeout(r, 300); });
  assert.ok(!fs.existsSync(file('cefface01')));

  // ---------- un vrai serveur, tué en pleine réponse ----------
  let asked = 0;
  const api = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      asked++;
      res.writeHead(200, { 'content-type': 'text/event-stream' }); // et plus rien : la réponse dure
      res.write('event: ping\ndata: {"type":"ping"}\n\n');
    });
  });
  await new Promise((r) => { api.listen(0, '127.0.0.1', r); });
  const vault = path.join(base, 'notes');
  fs.mkdirSync(vault);
  const data = path.join(base, 'data');
  const env = { ...process.env, CORTEX_CUT_VAULT: vault, CORTEX_DATA_DIR: data, ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}`, ANTHROPIC_API_KEY: 'test-not-a-real-key' };
  delete env.ANTHROPIC_AUTH_TOKEN;
  const start = async () => { const p = fork(__filename, [repo, scratch], { env }); const s = await new Promise((ok, no) => { p.once('message', ok); p.once('exit', () => no(new Error('serveur arrêté'))); }); return { p, call: (u, o = {}) => fetch(s.url + u, { ...o, headers: { 'X-Cortex': '1', 'X-Cortex-Token': s.token, 'Content-Type': 'application/json' } }) }; };
  const stop = (p) => new Promise((ok) => { p.once('exit', ok); p.kill('SIGKILL'); });

  let s = await start();
  s.call('/api/ai/chat', { method: 'POST', body: JSON.stringify({ chatId: 'cserveur01', text: 'Quel temps fera-t-il ?', said: true, context: {} }) }).then((r) => r.text()).catch(() => { /* coupé */ });
  await until('la question au modèle', () => asked);
  const kept = await until('la question sur le disque', () => fs.readdirSync(data, { recursive: true }).find((f) => /chats-open.cserveur01\.json$/.test(f)));
  assert.strictEqual((await s.call('/api/ai/chat?id=cserveur01')).status, 409, 'encore en cours');
  await stop(s.p);
  assert.ok(fs.existsSync(path.join(data, kept)));

  s = await start();
  try {
    const r = await (await s.call('/api/ai/chat?id=cserveur01')).json();
    assert.deepStrictEqual(r.turns?.map((t) => [t.q, t.error, t.said]), [['Quel temps fera-t-il ?', CUT, true]], JSON.stringify(r));
    assert.ok(!fs.existsSync(path.join(data, kept)));
    assert.strictEqual(asked, 1, 'rien ne repart tout seul');
  } finally { await stop(s.p); api.close(); api.closeAllConnections?.(); }
  console.log('chats_open OK');
}
