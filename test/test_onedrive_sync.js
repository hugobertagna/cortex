// La synchro des notes du serveur avec OneDrive (lib/onedrive-sync.js, rclone bisync) : rien tant que Cortex est
// verrouillé, un premier passage --resync, jamais deux à la fois, le jeton dans un fichier temporaire 0600 effacé
// après (jamais dans les arguments ni l'environnement), le jeton renouvelé par rclone gardé ; les copies de conflit
// de rclone (« Note.conflict1.md ») vues par la comparaison de Cortex (Review Focus 4).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'onedrive-'));
const { OneDriveSync } = require(repo + '/lib/onedrive-sync');
const conflicts = require(repo + '/lib/conflicts');

const log = path.join(base, 'runs.json');
process.env.FAKE_RCLONE_LOG = log;
const runs = () => (fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : []);
const fake = [process.execPath, path.join(__dirname, 'fakes', 'rclone.js')];

(async () => {
  let locked = true;
  let saved = null;
  const cfg = { token: '{"access_token":"a","refresh_token":"secret-refresh"}', driveId: 'abc123', driveType: 'personal' };
  const sync = new OneDriveSync({
    rclone: fake, notesDir: path.join(base, 'notes'), remotePath: 'Documents/Cortex', stateDir: path.join(base, 'state'),
    getConfig: async () => { if (locked) throw Object.assign(new Error('verrouillé'), { code: 'LOCKED' }); return cfg; },
    saveToken: async (t) => { saved = t; },
  });
  // verrouillé : rien ne se lance
  assert.deepStrictEqual(await sync.runOnce(), { skipped: 'locked' });
  assert.strictEqual(runs().length, 0);

  locked = false;
  const r1 = await sync.runOnce();
  assert.deepStrictEqual(r1, { ok: true });
  const [first] = runs();
  assert.strictEqual(first.args[0], 'bisync');
  assert.strictEqual(first.args[1], 'onedrive:Documents/Cortex');
  assert.strictEqual(first.args[2], path.join(base, 'notes'));
  assert.ok(first.args.includes('--resync'), 'premier passage : --resync');
  for (const a of ['--conflict-resolve', 'newer', '--conflict-loser', 'num', '--suffix-keep-extension', '--resilient', '--recover']) assert.ok(first.args.includes(a), a);
  assert.ok(!first.args.join(' ').includes('secret-refresh'), 'jeton absent des arguments');
  assert.ok(!first.envToken, 'jeton absent de l\'environnement');
  assert.match(first.config, /^\[onedrive\]\ntype = onedrive\ntoken = \{.*secret-refresh.*\}\ndrive_id = abc123\ndrive_type = personal\n/);
  if (process.platform !== 'win32') assert.strictEqual(first.mode, '600');
  const cfgFile = first.args[first.args.indexOf('--config') + 1];
  assert.ok(!fs.existsSync(cfgFile), 'fichier de config effacé après');
  assert.strictEqual(saved, null, 'jeton inchangé : rien à garder');

  // suivants : sans --resync ; un jeton renouvelé par rclone est gardé
  process.env.FAKE_RCLONE_REFRESH = '1';
  assert.deepStrictEqual(await sync.runOnce(), { ok: true });
  delete process.env.FAKE_RCLONE_REFRESH;
  assert.ok(!runs()[1].args.includes('--resync'));
  assert.strictEqual(saved, '{"access_token":"neuf","refresh_token":"secret-refresh-2"}');

  // jamais deux à la fois
  process.env.FAKE_RCLONE_SLOW = '400';
  const [a, b] = await Promise.all([sync.runOnce(), sync.runOnce()]);
  delete process.env.FAKE_RCLONE_SLOW;
  assert.deepStrictEqual(a, { ok: true });
  assert.deepStrictEqual(b, { skipped: 'busy' });

  // un échec : rendu, sans lever ; le fichier de config est quand même effacé
  process.env.FAKE_RCLONE_FAIL = '1';
  const bad = await sync.runOnce();
  delete process.env.FAKE_RCLONE_FAIL;
  assert.strictEqual(bad.ok, false);
  assert.match(bad.error, /boom/);
  const last = runs().at(-1);
  assert.ok(!fs.existsSync(last.args[last.args.indexOf('--config') + 1]));
  assert.strictEqual(sync.status().error, bad.error);

  // les copies de conflit de rclone : « Note.conflict1 » à côté de « Note »
  const vault = { notes: new Map([
    ['Cours/Maths', { id: 'Cours/Maths', kind: 'md', content: 'A', mtime: 2 }],
    ['Cours/Maths.conflict1', { id: 'Cours/Maths.conflict1', kind: 'md', content: 'B', mtime: 1 }],
  ]) };
  const found = conflicts.findConflicts(vault, []);
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0].original, 'Cours/Maths');
  assert.strictEqual(found[0].machine, 'synchro OneDrive');
  assert.ok(os.tmpdir());
  console.log('onedrive sync: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
