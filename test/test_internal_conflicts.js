// Les fichiers que Cortex écrit pour lui dans le dossier de notes (_brain) ne font plus de copies de conflit : deux
// Cortex (un PC et le serveur) ont chacun leur copie du dossier, réunies par le vrai « rclone bisync » s'il est
// installé (sinon par une copie simple, sans la partie rclone). Et le rangement des anciennes copies.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'internal-'));
const { Vault } = require(repo + '/lib/vault');
const { History } = require(repo + '/lib/history');
const { Profile } = require(repo + '/lib/profile');
const { OneDriveSync } = require(repo + '/lib/onedrive-sync');
const { findConflicts } = require(repo + '/lib/conflicts');
const { PcList } = require(repo + '/lib/pc-list');
const { findCopies, tidyCopies } = require(repo + '/lib/internal-copies');

const PC = 'aaaaaaaaaaaa';
const SRV = 'bbbbbbbbbbbb';
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const all = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => String(f).split(path.sep).join('/')) : []);
const copies = (dir) => all(dir).filter((f) => /\.conflict\d+/.test(f));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
// un dossier de notes vu par la machine « id » (son historique porte son nom)
const open = (root, id) => { const v = new Vault(root).scan(); v.history = new History(v.root, { machineId: id }); return v; };
const reasons = (v, id) => v.history.list(id).map((x) => x.reason).sort();

async function withRclone() {
  const pcDir = path.join(base, 'pc');
  const srvDir = path.join(base, 'srv');
  w(path.join(pcDir, 'Maths.md'), '# Maths\nv1 [[Physique]]\n');
  w(path.join(pcDir, 'Physique.md'), '# Physique\n');
  w(path.join(pcDir, 'Vraie.md'), 'départ\n');
  process.env.CORTEX_TEST_REMOTE = pcDir;
  const sync = new OneDriveSync({
    rclone: [process.execPath, path.join(__dirname, 'fakes', 'rclone-local.js')], notesDir: srvDir, remotePath: 'x', stateDir: path.join(base, 'state'),
    getConfig: async () => ({ token: '{}', driveId: 'abc' }),
  });
  const pass = async () => assert.deepStrictEqual(await sync.runOnce(), { ok: true });
  // ce que les versions d'avant ont laissé des deux côtés : des index déjà synchronisés, l'ancienne liste
  for (const f of ['graph.json', 'INDEX.md']) w(path.join(pcDir, '_brain', f), 'ancien ' + f);
  w(path.join(pcDir, '_brain', 'profile-suggestions.json'), JSON.stringify([{ id: 'vieux', section: 'Objectifs', fact: 'Passer le permis', at: 1 }]));
  process.env.CORTEX_TEST_OLD_SYNC = '1'; // premier passage comme avant : les index sont échangés, bisync les connaît
  await pass();
  delete process.env.CORTEX_TEST_OLD_SYNC;
  assert.ok(fs.existsSync(path.join(srvDir, '_brain', 'INDEX.md')), 'échangé par l\'ancienne version');
  await pass();
  for (const d of [pcDir, srvDir]) for (const f of ['graph.json', 'INDEX.md']) assert.strictEqual(fs.readFileSync(path.join(d, '_brain', f), 'utf8'), 'ancien ' + f, 'sortir un index de la synchro ne l\'efface nulle part');
  assert.ok(fs.existsSync(path.join(srvDir, 'Maths.md')));
  const pc = open(pcDir, PC);
  const srv = open(srvDir, SRV);
  const pPc = new Profile(pc, { machineId: PC });
  const pSrv = new Profile(srv, { machineId: SRV });

  // entre deux passages, chacun travaille : l'utilisateur sur le PC, Cortex des deux côtés
  await wait(1100);
  pc.write('Maths', '# Maths\nv2 du PC [[Physique]]\n', { force: true });
  srv.history.snapshot('Maths', '# Maths\nv1 [[Physique]]\n', Date.now() - 5000, { force: true, reason: 'external' });
  w(path.join(pcDir, 'Seulement PC.md'), '# x\n'); pc.scan();
  pc.exportBrain(); srv.exportBrain();
  pPc.suggest({ section: 'Objectifs', fact: 'Fait trouvé par le PC', reason: 'x' });
  pSrv.suggest({ section: 'Objectifs', fact: 'Fait trouvé par le serveur', reason: 'x' });
  await pass();
  assert.deepStrictEqual(copies(pcDir), [], 'aucune copie de conflit côté OneDrive');
  assert.deepStrictEqual(copies(srvDir), [], 'aucune copie de conflit côté serveur');
  for (const d of [pcDir, srvDir]) for (const f of ['graph.json', 'INDEX.md']) assert.ok(fs.existsSync(path.join(d, '_brain', f)), 'chacun garde son index : ' + f);
  // rien de perdu
  for (const [v, id] of [[open(pcDir, PC), PC], [open(srvDir, SRV), SRV]]) {
    assert.deepStrictEqual(reasons(v, 'Maths'), ['edit', 'external'], 'historique complet');
    assert.deepStrictEqual(new Profile(v, { machineId: id }).suggestions.map((s) => s.fact).sort(), ['Fait trouvé par le PC', 'Fait trouvé par le serveur', 'Passer le permis']);
  }

  // un PC resté sur l'ancienne version écrit encore ses index : pas de copie non plus
  await wait(1100);
  for (const d of [pcDir, srvDir]) for (const f of ['graph.json', 'INDEX.md']) w(path.join(d, '_brain', f), d + f);
  await pass();
  assert.deepStrictEqual([...copies(pcDir), ...copies(srvDir)], []);
  assert.ok(fs.readFileSync(path.join(pcDir, '_brain', 'INDEX.md'), 'utf8').startsWith(pcDir), 'chacun le sien');

  // une vraie note changée des deux côtés garde sa comparaison
  w(path.join(pcDir, 'Vraie.md'), 'du PC\n'); await wait(1100); w(path.join(srvDir, 'Vraie.md'), 'du serveur\n');
  await pass();
  const c = findConflicts(new Vault(srvDir).scan(), []);
  assert.deepStrictEqual(c.map((x) => x.original), ['Vraie']);

  // le rangement, sur le serveur : la synchro continue et le OneDrive perd les copies aussi
  for (let i = 1; i <= 12; i++) w(path.join(srvDir, '_brain', `graph.conflict${i}.json`), '{}');
  for (let i = 0; i < 40; i++) w(path.join(srvDir, 'Cours', i + '.md'), 'x' + i);
  await pass();
  assert.strictEqual(copies(pcDir).filter((f) => /graph/.test(f)).length, 12);
  assert.deepStrictEqual(await tidyCopies(new Vault(srvDir).scan()), { moved: 12, left: 0, online: 0 });
  await pass();
  assert.deepStrictEqual(copies(pcDir), copies(srvDir).filter((f) => !f.startsWith('.trash/')));
  assert.ok(copies(pcDir).every((f) => /^Vraie\./.test(f)), 'seule la vraie note reste à comparer');
  console.log('vrai rclone : aucun fichier interne en double');
}

// deux PC qui voient les mêmes notes écrivent les mêmes index, à l'octet près
function sameIndex() {
  const [a, b] = ['un', 'deux'].map((d) => path.join(base, 'meme', d, 'Notes'));
  const notes = { 'B.md': '# B\n[[Perdue]] #x', 'a.md': '# a\n[[B]] [[perdue]] #y', 'É/c.md': '# c\n[[a]] [[B]]' };
  const t = Date.parse('2026-12-22T10:00:00Z') / 1000;
  for (const [dir, names, ms] of [[a, Object.keys(notes), 0.123], [b, Object.keys(notes).reverse(), 0]]) {
    const v = new Vault(dir);
    fs.mkdirSync(dir, { recursive: true });
    v.scan();
    for (const n of names) { w(path.join(dir, n), notes[n]); fs.utimesSync(path.join(dir, n), t + ms, t + ms); v._loadFile(path.join(dir, n)); } // relevées dans un autre ordre
    v.exportBrain();
  }
  for (const f of ['graph.json', 'INDEX.md']) assert.strictEqual(fs.readFileSync(path.join(a, '_brain', f), 'utf8'), fs.readFileSync(path.join(b, '_brain', f), 'utf8'), f);
}

function lists() {
  const dir = path.join(base, 'liste');
  const legacy = path.join(base, 'liste.json');
  w(legacy, JSON.stringify([{ id: 'l', at: 1 }]));
  const a = new PcList({ dir, machineId: 'a', legacy });
  const b = new PcList({ dir, machineId: 'b', legacy });
  const ids = (l) => l.read().map((x) => x.id);
  a.write([...a.read(), { id: 'x', at: 2 }]);
  b.write([...b.read(), { id: 'y', at: 3 }]);
  assert.deepStrictEqual(ids(a), ['l', 'x', 'y']);
  // b répond à une carte de a et à une de l'ancien fichier pendant que a en ajoute une : rien ne revient, rien ne se perd
  const la = a.read(); const lb = b.read();
  b.write(lb.filter((x) => x.id === 'y'));
  a.write([...la, { id: 'z', at: 4 }]);
  assert.deepStrictEqual(ids(a), ['y', 'z']); assert.deepStrictEqual(ids(b), ['y', 'z']);
  assert.deepStrictEqual(ids(new PcList({ dir, machineId: 'a', legacy })), ['y', 'z'], 'après un redémarrage');
  // remise dans la liste par l'autre PC (annulation), puis changée
  a.write([...a.read(), { id: 'x', at: 2, kept: true }]);
  assert.deepStrictEqual(b.read().find((x) => x.id === 'x'), { id: 'x', at: 2, kept: true });
  assert.strictEqual(fs.readFileSync(legacy, 'utf8'), '[{"id":"l","at":1}]', "l'ancien fichier n'est plus écrit");
}

async function tidy() {
  const root = path.join(base, 'menage');
  const v = open(root, PC);
  v.write('N', 'v1'); v.write('N', 'v2'); v.write('N', 'v3', { force: true, reason: 'ai' });
  const key = v.history._key('N');
  const [ts] = v.history.list('N').filter((x) => x.reason === 'edit').map((x) => x.ts);
  const h = `_brain/history/${key}/`;
  w(path.join(root, h, 'meta.conflict1.json'), JSON.stringify({ id: 'N', reasons: { [ts]: 'external' } }));
  const keep = ['_brain/accounts.shared.conflict1.json', '_brain/semantic/config-SALON.json', 'Note.conflict1.md', 'Note-SALON.md', '_brain/graph.json', '_brain/INDEX.md', h + ts + '.md'];
  const go = ['_brain/graph.conflict12.json', '_brain/graph-SALON-3.json', '_brain/graph-SALON.json', '_brain/INDEX-DESKTOP-ABC1234.md', '_brain/profile-suggestions.conflict1.json', '_brain/profile-journal/abc123.conflict1.json', h + 'meta-SALON.json'];
  for (const f of [...keep, ...go]) if (!fs.existsSync(path.join(root, f))) w(path.join(root, f), '{}');
  for (let i = 0; i < 40; i++) w(path.join(root, 'c', i + '.md'), 'x');
  assert.deepStrictEqual(findCopies(root, ['SALON']).map((c) => '_brain/' + c.rel).sort(), [...go, h + 'meta.conflict1.json'].sort());
  // en ligne uniquement : la méta de l'historique, qu'il faudrait télécharger, est laissée
  const real = v.cloudCheck();
  v.cloudCheck = () => ({ isCloudOnly: async () => true });
  assert.deepStrictEqual(await tidyCopies(v, ['SALON']), { moved: 6, left: 2, online: 2 });
  v.cloudCheck = () => real;
  assert.deepStrictEqual(await tidyCopies(v, ['SALON']), { moved: 2, left: 0, online: 0 });
  for (const f of keep) assert.ok(fs.existsSync(path.join(root, f)), 'gardé : ' + f);
  const put = all(path.join(root, '.trash'));
  for (const f of go) assert.ok(put.some((x) => x.endsWith('/' + f.slice('_brain/'.length))), 'dans la corbeille : ' + f);
  assert.strictEqual(new History(root, { machineId: PC }).list('N').find((x) => x.ts === ts).reason, 'external', 'la raison que seule la copie savait');
  // jamais plus du quart du dossier d'un coup : rclone s'arrêterait
  const small = path.join(base, 'petit');
  for (let i = 1; i <= 8; i++) w(path.join(small, '_brain', `graph.conflict${i}.json`), '{}');
  assert.deepStrictEqual(await tidyCopies(new Vault(small).scan()), { moved: 2, left: 6, online: 0 });
}

(async () => {
  sameIndex();
  lists();
  await tidy();
  if (spawnSync('rclone', ['version'], { stdio: 'ignore', windowsHide: true }).status === 0) await withRclone();
  else console.log('partie rclone sautée : rclone absent');
  console.log('test_internal_conflicts OK');
})().catch((e) => { console.error(e); process.exit(1); });
