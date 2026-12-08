// Sources that are whole volumes: a OneDrive that contains the vault, online-only notes, limits, disk roots.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_MAX_MOUNT_NOTES = '50';
const { Vault } = require(repo + '/lib/vault');

const base = fs.mkdtempSync(path.join(scratch, 'vol-'));
const od = path.join(base, 'OneDrive - Ecole'); // a OneDrive-like folder (cloud sync client)
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const vaultDir = path.join(od, 'Documents', 'Cortex'); // the vault lives inside the OneDrive, like on this PC
w(path.join(vaultDir, 'Ma note.md'), '# Ma note\n[[Cours réseau]]');
w(path.join(od, 'Cours', 'Cours réseau.md'), '# Cours réseau\nVLAN et routage. #cours');
w(path.join(od, 'Cours', 'cloud-Examen.md'), '# Examen\nSujet secret'); // will be "online only"
w(path.join(od, 'AppData', 'x.md'), 'jamais'); // system folder name: skipped
w(path.join(od, 'Desktop', '.cache', 'y.md'), 'jamais');
fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@OneDrive', path: od }] })); require('./env').trustMounts(vaultDir);

const wait = (v) => new Promise((r) => { const t = setInterval(() => { if (!v.pdfWorking) { clearInterval(t); r(); } }, 20); });
(async () => {
  const v = new Vault(vaultDir);
  v.cloud = { isCloudOnly: async (f) => path.basename(f).startsWith('cloud-') };
  v.scan();
  // the vault inside the source: its notes keep their own ids, never duplicated as @OneDrive/Documents/Cortex/...
  assert.ok(v.notes.has('Ma note'));
  assert.ok(![...v.notes.keys()].some((id) => id.includes('Documents/Cortex')), [...v.notes.keys()].join(', '));
  // notes of a cloud source wait for the online check
  assert.strictEqual(v.notes.get('@OneDrive/Cours/Cours réseau').textStatus, 'pending');
  await wait(v);
  const local = v.notes.get('@OneDrive/Cours/Cours réseau');
  assert.ok(!local.textStatus, 'on the PC: read normally'); assert.ok(local.tags.includes('cours'));
  assert.strictEqual(v.resolve('Cours réseau'), '@OneDrive/Cours/Cours réseau', 'links work once read');
  const cl = v.notes.get('@OneDrive/Cours/cloud-Examen');
  assert.strictEqual(cl.textStatus, 'cloud'); assert.strictEqual(cl.content, '', 'online only: not read');
  assert.deepStrictEqual(v.search('secret'), []);
  assert.throws(() => v.write('@OneDrive/Cours/cloud-Examen', 'oups'), /pas encore lue/);
  assert.strictEqual(fs.readFileSync(path.join(od, 'Cours', 'cloud-Examen.md'), 'utf8'), '# Examen\nSujet secret', 'file untouched');
  assert.match(v.docView(cl).note, /en ligne uniquement/);
  v.readCloudFile('@OneDrive/Cours/cloud-Examen');
  await wait(v);
  assert.strictEqual(v.search('secret')[0].id, '@OneDrive/Cours/cloud-Examen', 'read when asked');
  // system folders skipped
  assert.ok(!v.notes.has('@OneDrive/AppData/x'));
  // disk roots: Windows, Program Files... never walked
  if (process.platform === 'win32') { // Windows paths
    v.mounts = [{ name: '@C', path: 'C:\\', exclude: [], pdf: true, docs: true }];
    assert.ok(v.isIgnored('C:\\Windows\\System32\\a.md'));
    assert.ok(v.isIgnored('C:\\Program Files (x86)\\x\\a.md'));
    assert.ok(v.isIgnored('C:\\Users\\moi\\AppData\\Local\\a.md'));
    assert.ok(!v.isIgnored('C:\\Users\\moi\\Documents\\a.md'));
    assert.ok(!v.isIgnored('C:\\Users\\moi\\Windows\\a.md'), '"Windows" is only skipped at the disk root');
  }
  // limits: a source stops at the note cap and says so
  const big = path.join(base, 'Gros');
  for (let i = 0; i < 80; i++) w(path.join(big, `d${i % 7}`, `n${i}.md`), '# n' + i);
  fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Gros', path: big }] })); require('./env').trustMounts(vaultDir);
  const v2 = new Vault(vaultDir).scan();
  assert.strictEqual(v2.mountStats['@Gros'].truncated, true);
  assert.strictEqual([...v2.notes.keys()].filter((k) => k.startsWith('@Gros/')).length, 50);
  console.log('volumes OK');
})().catch((e) => { console.error(e); process.exit(1); });
