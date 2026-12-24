// Two PCs sharing one vault (synced folder): portable sources, machine cards, away sources.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;

const base = fs.mkdtempSync(path.join(scratch, 'mpc-'));
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const vaultDir = path.join(base, 'shared-vault');
// PC A and PC B: the same OneDrive content, at different places (other user name)
const odA = path.join(base, 'A', 'Users', 'alex', 'OneDrive');
const odB = path.join(base, 'B', 'Users', 'alex-pc2', 'OneDrive');
for (const od of [odA, odB]) w(path.join(od, 'Projets', 'Robot.md'), '# Robot\nMoteur pas à pas. #projet');
const diskA = path.join(base, 'A', 'D', 'Photos'); // only on PC A
w(path.join(diskA, 'Voyage.md'), '# Voyage\nIslande 2025');
w(path.join(diskA, 'Islande', 'aurore.jpg'), 'jpg');
const diskB = path.join(base, 'B', 'E', 'Musique');
w(path.join(diskB, 'Playlist.md'), '# Playlist\nJazz');
w(path.join(vaultDir, 'Accueil.md'), '# Accueil');
// an old config, written by PC A with absolute paths
fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Projets', path: path.join(odA, 'Projets') }, { name: '@Photos', path: diskA, label: 'Photos' }] }));

function startPc(tag, od) {
  require('./env').trustDataDir(path.join(base, 'data-' + tag)); // its secret (lib/local-auth.js), sent by fetch()
  const env = { ...process.env, CORTEX_DATA_DIR: path.join(base, 'data-' + tag), CORTEX_CATALOGUE_DELAY_MS: '300', CORTEX_CLOUD_ROOTS: JSON.stringify(od ? { onedrive: od } : {}) };
  const proc = spawn(process.execPath, [path.join(repo, 'server.js'), '--vault', vaultDir, '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  let url = ''; // a port given by the system, read in its first line: a fixed one may belong to another test run
  const api = async (u, opt = {}) => {
    const r = await fetch(url + u, { method: opt.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: opt.body ? JSON.stringify(opt.body) : undefined });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  };
  const ready = (async () => {
    for (let i = 0; i < 600; i++) {
      const port = out.match(/Cortex prêt → http:\/\/localhost:(\d+)/)?.[1];
      if (port) { url = `http://127.0.0.1:${port}`; try { await api('/api/info'); return; } catch { /* not yet */ } }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('server ' + tag + ' did not start:\n' + out);
  })();
  return { api, ready, stop: () => new Promise((r) => { proc.on('exit', r); proc.kill(); }), log: () => out };
}

(async () => {
  // ---- PC A: upgrades the old config ----
  const A = startPc('A', odA);
  await A.ready;
  const cfg = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8'));
  const proj = cfg.mounts.find((m) => m.name === '@Projets');
  assert.deepStrictEqual(proj.at, { cloud: 'onedrive', rel: 'Projets' }, 'OneDrive folder saved by identity');
  assert.ok(!proj.path, 'no absolute path left');
  // an old absolute path of a disk is never taken as this PC's own folder: proposed, not read (lib/machine.js)
  const old = cfg.mounts.find((m) => m.name === '@Photos');
  assert.ok(old.path && !old.at, 'the old path is left as it is');
  assert.ok(!(await A.api('/api/notes')).notes.some((n) => n.id.startsWith('@Photos/')), 'not read before the user says so');
  const proposed = (await A.api('/api/places')).find((x) => x.kind === 'away' && x.name === '@Photos');
  assert.strictEqual(proposed.status, 'proposed');
  assert.strictEqual(path.resolve(proposed.detail), path.resolve(diskA));
  // « Brancher »: the page removes the proposal and plugs the folder in, as « Dossiers branchés » does
  await A.api('/api/mounts?name=' + encodeURIComponent('@Photos'), { method: 'DELETE' });
  await A.api('/api/mounts', { method: 'POST', body: { path: proposed.detail, name: 'Photos', label: 'Photos' } });
  const photos = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8')).mounts.find((m) => m.name === '@Photos');
  const meA = (await A.api('/api/machines')).me;
  assert.strictEqual(photos.at.machine, meA.id, 'a disk folder belongs to PC A');
  const notesA = (await A.api('/api/notes')).notes;
  const idsA = notesA.map((n) => n.id);
  assert.ok(idsA.includes('@Projets/Robot') && idsA.includes('@Photos/Voyage'), idsA.join(','));
  await A.api('/api/machines', { method: 'POST', body: { name: 'PC fixe' } });
  // the catalogue is published in the background: wait for it (a fixed delay failed on a busy PC)
  const cardFile = path.join(vaultDir, '_brain', 'machines', meA.id + '.json');
  const readCard = () => { try { return JSON.parse(fs.readFileSync(cardFile, 'utf8')); } catch { return null; } };
  for (let i = 0; i < 600 && !(readCard()?.name === 'PC fixe' && readCard()?.catalogue?.files?.length); i++) await new Promise((r) => setTimeout(r, 50));
  const cardA = readCard();
  assert.strictEqual(cardA.name, 'PC fixe');
  assert.deepStrictEqual(cardA.catalogue.sources.map((x) => x.name), ['@Photos'], 'only the PC-only source is published');
  assert.ok(cardA.catalogue.files.some((f) => f[1] === 'Voyage.md' && f[4].includes('Islande')));
  assert.ok(cardA.catalogue.files.some((f) => f[1] === 'Islande/aurore.jpg' && f[2] === 'file'), 'other files: names');
  await A.stop();

  // ---- PC B: same vault, other paths ----
  // someone who can write in the shared folder of notes (or a PC of theirs) adds folders of PC B to .cortex.json:
  // a folder of B's own disk, an old absolute path, a network share, a name without « @ ». None is read on B.
  const meBid = 'b0b0b0b0b0b0';
  w(path.join(base, 'data-B', 'machine.json'), JSON.stringify({ id: meBid, name: 'PC portable' }));
  const secretB = path.join(base, 'B', 'Users', 'alex-pc2', 'Documents');
  w(path.join(secretB, 'MotsDePasse.md'), '# Mots de passe\nbanque : 1234 #secret');
  const cfgT = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8'));
  cfgT.mounts.push({ name: '@Partage', hidden: true, at: { machine: meBid, path: secretB.split(path.sep).join('/') } });
  cfgT.mounts.push({ name: '@Ancien', path: secretB });
  cfgT.mounts.push({ name: '@Reseau', at: { machine: meBid, path: '//attaquant.example/partage' } });
  cfgT.mounts.push({ name: '@Special', at: { machine: meBid, path: '\\\\?\\C:\\Users' } });
  cfgT.mounts.push({ name: 'Journal', at: { cloud: 'onedrive', rel: 'Projets' } });
  fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify(cfgT));
  const B = startPc('B', odB);
  await B.ready;
  const idsB = (await B.api('/api/notes')).notes.map((n) => n.id);
  assert.ok(idsB.includes('@Projets/Robot'), 'the OneDrive source works on PC B with no setup: ' + idsB.join(','));
  assert.ok(!idsB.includes('@Photos/Voyage'), "PC A's disk is not on PC B");
  const mountsB = await B.api('/api/mounts');
  const pB = mountsB.find((m) => m.name === '@Projets');
  assert.strictEqual(path.resolve(pB.path), path.resolve(odB, 'Projets'));
  assert.strictEqual(pB.where, 'OneDrive personnel → Projets');
  const awayPhotos = mountsB.find((m) => m.name === '@Photos');
  assert.strictEqual(awayPhotos.exists, false);
  assert.strictEqual(awayPhotos.machine, 'PC fixe', 'shown as "on PC fixe"');
  // the shared catalogue: PC A's disk is searchable from PC B
  const hits = await B.api('/api/search?q=' + encodeURIComponent('Islande'));
  const remote = hits.find((h) => h.id.startsWith('PC/PC fixe/Photos/'));
  assert.ok(remote, 'found from PC B: ' + hits.map((h) => h.id).join(', '));
  assert.ok(hits.some((h) => h.id === 'PC/PC fixe/Photos/Islande/aurore.jpg'), 'by file name too');
  const rn = await B.api('/api/note?id=' + encodeURIComponent('PC/PC fixe/Photos/Voyage.md'));
  assert.strictEqual(rn.kind, 'remote'); assert.strictEqual(rn.remote.machine, 'PC fixe');
  assert.ok(rn.remote.path.endsWith('Voyage.md') && rn.content.includes('Islande 2025'));
  const onlyPc = await B.api('/api/search?q=' + encodeURIComponent('type:pc voyage'));
  assert.ok(onlyPc.length && onlyPc.every((h) => h.id.startsWith('PC/')));
  await assert.rejects(B.api('/api/note', { method: 'PUT', body: { id: 'PC/PC fixe/Photos/Voyage.md', content: 'x' } }));
  const placesB = await B.api('/api/places');
  assert.ok(placesB.some((x) => x.kind === 'away' && x.name === '@Photos' && x.status === 'other-pc'), 'listed under "Pas sur ce PC"');
  // the folders written in the file by someone else: proposed or refused, never read nor searched
  assert.ok(!idsB.some((id) => /^(@Partage|@Ancien|@Reseau|@Special|Journal)\//.test(id)), 'nothing of them in the brain: ' + idsB.join(','));
  assert.ok(!(await B.api('/api/search?q=banque')).some((h) => /MotsDePasse/.test(h.id)), 'not searchable');
  const st = (name) => placesB.find((x) => x.kind === 'away' && x.name === name)?.status;
  assert.strictEqual(st('@Partage'), 'proposed');
  assert.strictEqual(st('@Ancien'), 'proposed', 'an old absolute path: proposed, never upgraded on its own');
  assert.strictEqual(st('@Reseau'), 'refused', 'a network share is never looked at');
  assert.strictEqual(st('@Special'), 'refused');
  assert.strictEqual(st('Journal'), 'refused', 'a name without @');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8')).mounts.find((m) => m.name === '@Ancien').at, 'the old path stays old');
  // plugging B's own disk: saved for PC B; the same OneDrive folder again: refused
  const r = await B.api('/api/mounts', { method: 'POST', body: { path: diskB, label: 'Musique' } });
  await assert.rejects(B.api('/api/mounts', { method: 'POST', body: { path: path.join(odB, 'Projets') } }), /déjà branché/);
  const meB = (await B.api('/api/machines')).me;
  assert.notStrictEqual(meB.id, meA.id);
  const cfg2 = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8'));
  assert.strictEqual(cfg2.mounts.find((m) => m.name === r.name).at.machine, meB.id);
  assert.strictEqual(meB.id, meBid);
  const machines = (await B.api('/api/machines')).machines;
  assert.deepStrictEqual(machines.map((m) => m.name).sort(), ['PC fixe', meB.name].sort(), 'both PCs known');
  // B's card: its own plugged folder only, nothing of the proposed ones
  const cardBFile = path.join(vaultDir, '_brain', 'machines', meBid + '.json');
  const readB = () => { try { return JSON.parse(fs.readFileSync(cardBFile, 'utf8')); } catch { return null; } };
  for (let i = 0; i < 600 && !readB()?.catalogue?.files?.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(readB().catalogue.sources.map((x) => x.name), [r.name]);
  const cardText = fs.readFileSync(cardBFile, 'utf8');
  assert.ok(!cardText.includes('Documents') && !cardText.includes('MotsDePasse') && !cardText.includes('1234'), cardText);
  for (const f of fs.readdirSync(path.join(vaultDir, '_brain', 'machines'))) assert.ok(!fs.readFileSync(path.join(vaultDir, '_brain', 'machines', f), 'utf8').includes('MotsDePasse'));
  for (const f of ['graph.json', 'INDEX.md']) if (fs.existsSync(path.join(vaultDir, '_brain', f))) assert.ok(!fs.readFileSync(path.join(vaultDir, '_brain', f), 'utf8').includes('MotsDePasse'), f);
  await B.stop();
  const cfgClean = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8'));
  cfgClean.mounts = cfgClean.mounts.filter((m) => !['@Partage', '@Ancien', '@Reseau', '@Special', 'Journal'].includes(m.name));
  fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify(cfgClean));

  // ---- back on PC A: its photos again, B's music away ----
  const A2 = startPc('A', odA);
  await A2.ready;
  const ids2 = (await A2.api('/api/notes')).notes.map((n) => n.id);
  assert.ok(ids2.includes('@Photos/Voyage') && ids2.includes('@Projets/Robot') && !ids2.includes(r.name + '/Playlist'));
  // a cloud drive this PC does not have
  await A2.stop();
  const C = startPc('C', null);
  await C.ready;
  const pC = (await C.api('/api/mounts')).find((m) => m.name === '@Projets');
  assert.strictEqual(pC.exists, false); assert.strictEqual(pC.status, 'no-cloud');
  await C.stop();
  console.log('multi-PC sources OK');
})().catch((e) => { console.error(e); process.exit(1); });
