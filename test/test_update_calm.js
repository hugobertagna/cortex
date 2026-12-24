// La mise à jour automatique du serveur ne coupe personne : lib/calm.js (ce que Cortex répond à GET /calme), et
// scripts/vm/update.sh lancé par bash dans une fausse VM (test/fakes/vm.js), avec une fausse horloge. Le vrai systemd et
// la vraie VM se vérifient à la main.
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
process.env.CORTEX_DATA_DIR = path.join(scratch, 'data');
const { state, CODE } = require(repo + '/lib/calm');
const { GiveWay } = require(repo + '/lib/give-way');
const health = require(repo + '/lib/health');
const { machine, bash } = require('./fakes/vm');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

function rules() {
  const of = (o = {}) => ({ giveWay: { talking: false, quietFor: Infinity }, eventBusy: new Set(), actions: { byId: new Map() }, spendBatch: { running: false }, bankBox: { linking: null }, money: { leaving: new Map() }, ...o });
  const card = (a) => of({ actions: { byId: new Map([['a', a]]) } });
  assert.strictEqual(state(of()), 'calm');
  assert.strictEqual(state(card({ autoAt: null })), 'calm', 'une carte qui attend son clic ne retient rien');
  for (const x of [of({ giveWay: { talking: true, quietFor: 0 } }), of({ eventBusy: new Set(['x']) }), card({ autoAt: 5 }), card({ busy: true }), of({ spendBatch: { running: true } }), of({ bankBox: { linking: { end: false } } }), of({ money: { leaving: new Map([['e', {}]]) } })]) assert.strictEqual(state(x), 'busy');
  assert.strictEqual(state(of({ bankBox: { linking: { end: true } } })), 'calm');
  assert.strictEqual(state(of({ giveWay: { talking: false, quietFor: 179e3 } })), 'recent');
  assert.strictEqual(state(of({ giveWay: { talking: false, quietFor: 181e3 } })), 'calm');
  const g = new GiveWay(); assert.strictEqual(g.quietFor, Infinity); const end = g.hold(); assert.strictEqual(g.talking, true); end(); assert.ok(!g.talking && g.quietFor < 1000 && g.busy);
}

// le vrai serveur : une vraie réponse en cours, un modèle joué
async function route() {
  const ask = (port, headers = {}, method = 'GET') => new Promise((ok, ko) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/calme', method, headers }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok({ status: res.statusCode, body: b })); });
    r.on('error', ko); r.end();
  });
  const vaultDir = path.join(scratch, 'notes'); fs.mkdirSync(vaultDir, { recursive: true });
  const ai = require(repo + '/lib/ai'); let finish; const asked = new Promise((r) => { ai.ask = async ({ emit }) => { r(); await new Promise((f) => { finish = f; }); emit({ type: 'text', delta: 'Voilà.' }); emit({ type: 'done' }); }; });
  process.env.ANTHROPIC_API_KEY = 'sk-ant-inventee'; require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false }); // jamais le vrai Claude de ce PC
  const { startServer } = require(repo + '/server');
  const pc = await startServer({ vaultDir, port: 0, log: () => {} });
  assert.strictEqual((await ask(pc.port)).status, 404, 'sur un PC, cette adresse n\'existe pas');
  await pc.close();
  const srv = await startServer({ vaultDir, port: 0, log: () => {}, server: true, remote: true });
  try {
    assert.deepStrictEqual(await ask(srv.port), { status: CODE.calm, body: '' }, 'un code, pas un mot ; sans le secret local');
    // ni par Tailscale, ni par l'aiguillage, ni par une page, ni par un autre nom
    for (const h of [{ 'X-Forwarded-For': '100.64.1.9', Host: 'vm.exemple.ts.net' }, { 'X-Cortex-Hub': '1' }, { 'Sec-Fetch-Site': 'cross-site' }, { Host: 'exemple.fr' }]) assert.ok(![200, 423, 425].includes((await ask(srv.port, h)).status), JSON.stringify(h));
    assert.notStrictEqual((await ask(srv.port, {}, 'POST')).status, 200);
    const said = fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: 'ccalme001', text: 'Bonjour', said: true }) }).then((r) => r.text());
    await Promise.race([asked, wait(8000)]); if (!finish) assert.fail('le modèle n\'a pas été appelé : ' + await said);
    assert.strictEqual((await ask(srv.port)).status, CODE.busy, 'pendant la réponse');
    finish(); assert.match(await said, /Voilà/); await wait(50);
    assert.strictEqual((await ask(srv.port)).status, CODE.recent, 'juste après');
  } finally { await srv.close(); }
}

// quatre tours d'attente au lieu de soixante : chacun lance une dizaine de programmes, lents sous Windows
const short = (t) => { assert.match(t, /tries=60\n/); return t.replace('tries=60\n', 'tries=4\n'); };
function script() {
  if (!fs.existsSync(bash)) { console.log('update_calm : update.sh sauté (bash absent)'); return; }
  const m = machine({ edit: (f, t) => (f === 'update.sh' ? short(t) : t) }); const T0 = 1790000000;
  const app = () => m.read('/home/cortex/cortex/server.js'); const since = () => Number(m.read('/state/clock')) - T0;
  let v = 1; const news = () => { m.put('server.js', `// ${++v}\n`); m.push('v' + v); };
  const says = (port, ...codes) => m.set('calme-' + port, codes.length ? codes.join('\n') + '\n' : null);
  const restarted = (r) => /systemctl restart cortex/.test(r.log);
  const old = (n) => { m.set('clock', String(T0)); says(4750); says(4751); fs.rmSync(m.at('/var/lib/cortex/update-wait'), { force: true }); if (n) { fs.mkdirSync(m.at('/var/lib/cortex'), { recursive: true }); fs.writeFileSync(m.at('/var/lib/cortex/update-wait'), String(T0 - n)); } };
  const held = (r, why) => { assert.ok(!restarted(r), why); assert.notStrictEqual(app(), `// ${v}\n`, why + ' : aucun fichier touché'); assert.strictEqual(m.state().result, 'talking', why); };
  const done = (r, why) => { assert.ok(restarted(r), why + r.out); assert.strictEqual(app(), `// ${v}\n`, why); assert.strictEqual(m.state().result, 'ok'); assert.ok(!m.has('/var/lib/cortex/update-wait'), 'l\'attente est oubliée'); };

  // rien de neuf : personne n'est interrogé
  old(); assert.doesNotMatch(m.update().log, /calme/);
  // au calme, ou une version d'avant qui ne sait pas répondre : tout de suite
  news(); says(4750, 200); done(m.update(), 'au calme'); assert.strictEqual(since(), 3);
  news(); old(); done(m.update(), 'version d\'avant');
  // une réponse, puis trois minutes de silence : dans le même passage
  news(); old(); says(4750, 423, 425, 200); done(m.update(), 'après la réponse'); assert.ok(since() >= 20);
  // il parle toujours : ce passage s'arrête, le suivant reprend avec la version la plus récente, l'attente continue
  news(); old(); says(4750, 423); held(m.update(), 'il parle'); assert.strictEqual(m.read('/var/lib/cortex/update-wait').trim(), String(T0));
  news(); held(m.update(), 'il parle encore'); assert.strictEqual(m.read('/var/lib/cortex/update-wait').trim(), String(T0), 'une version de plus ne remet pas l\'attente à zéro');
  says(4750, 200); done(m.update(), 'il a fini');
  // une autre personne du serveur : elle redémarre en même temps, elle compte autant
  m.set('units', 'cortex@lea.service loaded active running x\ncortex-hub.service loaded active running x\n');
  fs.mkdirSync(m.at('/etc/cortex/users'), { recursive: true }); fs.writeFileSync(m.at('/etc/cortex/users/lea.env'), 'CORTEX_PORT=4751\nCORTEX_VAULT=/x\n');
  news(); old(); says(4750, 200); says(4751, 423); held(m.update(), 'l\'autre personne parle');
  says(4751, 200); const both = m.update(); done(both, 'tous au calme'); assert.match(both.log, /restart cortex cortex@lea\.service cortex-hub\.service/);
  // 45 minutes : le silence n'est plus demandé, la fin de la réponse si
  news(); old(2680); says(4750, 425); says(4751, 200); done(m.update(), 'après 45 minutes'); assert.ok(since() >= 20 && since() < 30, String(since()));
  news(); old(2700); says(4750, 423, 423, 425); done(m.update(), 'au premier instant sans réponse'); assert.ok(since() >= 20 && since() < 30);
  news(); old(2700); says(4750, 423); held(m.update(), 'une réponse en cours, même après 45 minutes');
  // un Cortex détourné, toujours occupé : deux heures au plus ; une attente illisible ou dans le futur repart de zéro
  old(7200); says(4750, 423); done(m.update(), 'jamais bloqué pour toujours');
  for (const bad of ['$(touch pirate)', String(T0 + 9e6)]) { news(); old(); says(4750, 423); fs.writeFileSync(m.at('/var/lib/cortex/update-wait'), bad); held(m.update(), bad); assert.strictEqual(m.read('/var/lib/cortex/update-wait').trim(), String(T0)); }
  says(4750, 200); done(m.update(), 'à la fin');
  // une question posée pendant l'installation des modules : sa réponse finit avant le redémarrage
  m.put('package-lock.json', '{"a":1}\n'); news(); old(); says(4750, 200, 423, 423, 200); const late = m.update(); done(late, 'pendant npm'); assert.ok(late.log.indexOf('npm ci') < late.log.lastIndexOf('calme 4750') && late.log.lastIndexOf('calme 4750') < late.log.indexOf('systemctl restart'));
}

rules();
script();
const line = (update) => health.evaluate({ owner: true, update }, 1e12).find((i) => i.id === 'update');
const l = line({ at: 1e12, result: 'talking', from: 'aaaaaaa', to: 'bbbbbbb' });
assert.strictEqual(l.level, 'ok', 'pas une alarme'); assert.match(l.text, /version bbbbbbb prête : elle s'installe dès que plus personne ne parle/);
route().then(() => { console.log('update_calm OK'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
