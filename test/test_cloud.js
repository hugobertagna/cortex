// Online-only files: the placeholder attributes (OneDrive) and the Google Drive disk, where no attribute
// tells an online file apart: everything there is online only until the user asked to read it.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { CloudCheck, readCheck, isStreamLabel } = require(repo + '/lib/cloud');
const { onStreamDisk, isCloudPath } = require(repo + '/lib/places');
const { Vault } = require(repo + '/lib/vault');

const base = fs.mkdtempSync(path.join(scratch, 'cloud-'));
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
const later = (p, s) => { const t = new Date(Date.now() + s * 1000); fs.utimesSync(p, t, t); };
const wait = (v) => new Promise((r) => { const t = setInterval(() => { if (!v.pdfWorking) { clearInterval(t); r(); } }, 20); });

(async () => {
  // ---------- what one PowerShell call printed ----------
  assert.ok(isStreamLabel('Google Drive') && isStreamLabel('google drive (moi)') && isStreamLabel('GoogleDrive'));
  assert.ok(!isStreamLabel('') && !isStreamLabel('SSD EXT') && !isStreamLabel(undefined));
  const files = ['C:\\Users\\moi\\OneDrive\\a.pdf', 'G:\\Mon Drive\\b.pdf', 'g:/Drive partagés/c.docx', 'C:\\Users\\moi\\d.md', 'D:\\e.pdf'];
  const out = ['V C:\\\t', 'V G:\\\tGoogle Drive', '0', 'V D:\\\tSSD EXT', ''].join('\r\n');
  const got = readCheck(files, out);
  assert.deepStrictEqual([...got.flagged], [files[0]], 'the placeholder attribute of a OneDrive file');
  assert.deepStrictEqual([...got.streamed], [files[1], files[2]], 'every file of the Google Drive disk, whatever the case or the slashes');
  assert.deepStrictEqual(readCheck(files, ''), { flagged: new Set(), streamed: new Set(), unreadable: new Set() }, 'nothing printed (error): local');
  assert.strictEqual(readCheck(files, 'V G:\\\tDonnées').streamed.size, 0, 'another disk on G:');

  // ---------- the disk of Google Drive, seen from its root ----------
  const marks = (list) => ({ has: (p) => list.includes(p), now: 1 });
  assert.strictEqual(onStreamDisk('Q:\\Drive partagés\\Asso\\x.md', marks(['Q:\\Mon Drive'])), true);
  assert.strictEqual(onStreamDisk('R:/Other computers/x.md', marks(['R:\\My Drive'])), true);
  assert.strictEqual(onStreamDisk('S:\\Autre\\x.md', marks(['S:\\.shortcut-targets-by-id'])), true);
  assert.strictEqual(onStreamDisk('T:\\Documents\\x.md', marks([])), false);
  assert.strictEqual(onStreamDisk('\\\\serveur\\partage\\x.md', marks(['\\\\serveur\\partage\\Mon Drive'])), false, 'not a disk letter');
  assert.strictEqual(onStreamDisk('/home/moi/x.md', marks([])), false);
  assert.strictEqual(onStreamDisk('T:\\x.md', { has: () => true, now: 2 }), false, 'remembered for a minute');
  assert.strictEqual(onStreamDisk('T:\\x.md', { has: () => true, now: 70000 }), true, 'then looked up again: Google Drive has started');
  assert.ok(isCloudPath(path.join(base, 'Drive partagés', 'x.md')) && isCloudPath(path.join(base, 'Mon Drive', 'x.md')));
  assert.ok(!isCloudPath(path.join(base, 'Cours', 'x.md')));

  // ---------- CloudCheck on a simulated Google Drive ----------
  const drive = path.join(base, 'Mon Drive');
  const onDrive = (f) => f.startsWith(drive + path.sep);
  let calls = 0;
  const check = async (list) => { calls++; return { flagged: new Set(list.filter((f) => path.basename(f).startsWith('od-'))), streamed: new Set(list.filter(onDrive)) }; };
  const store = path.join(base, 'data', 'cloud-read.json');
  const make = () => new CloudCheck({ store, check, streams: onDrive });
  const a = w(path.join(drive, 'a.pdf'), 'A');
  const b = w(path.join(drive, 'b.pdf'), 'B');
  const od = w(path.join(base, 'OneDrive', 'od-c.pdf'), 'C');
  const local = w(path.join(base, 'Local', 'd.pdf'), 'D');
  let c = make();
  assert.deepStrictEqual(await Promise.all([a, b, od, local].map((f) => c.isCloudOnly(f))), [true, true, true, false]);
  assert.strictEqual(calls, 1, 'one call for the batch');
  c.allow(a); // the user clicked « Lire ce fichier »
  assert.deepStrictEqual(await Promise.all([a, b].map((f) => c.isCloudOnly(f))), [false, true], 'only the file asked for');
  c.allow(od);
  assert.strictEqual(await c.isCloudOnly(od), true, 'a placeholder attribute always wins: the file is really not on the PC');
  c = make(); // Cortex restarted
  assert.strictEqual(await c.isCloudOnly(a), false, 'kept on this PC');
  assert.ok(!fs.readFileSync(store, 'utf8').includes('b.pdf'));
  fs.writeFileSync(a, 'A changé'); later(a, 5); // a new version arrived from Google Drive
  assert.strictEqual(await c.isCloudOnly(a), true, 'changed since: asked again');
  c.wrote(a); // Cortex wrote it itself
  assert.strictEqual(await c.isCloudOnly(a), false);
  c.wrote(local);
  assert.ok(!c.asked.has(local), 'nothing kept outside a Google Drive disk');
  const a2 = path.join(drive, 'Rangé', 'a.pdf');
  fs.mkdirSync(path.dirname(a2)); fs.renameSync(a, a2); c.moved(a, a2);
  assert.strictEqual(await c.isCloudOnly(a2), false, 'renamed by Cortex: still readable');
  assert.ok(!c.asked.has(a));
  c.moved(b, path.join(drive, 'nulle-part.pdf'));
  assert.deepStrictEqual([...c.asked.keys()].sort(), [a2, od].sort(), 'a file never asked for stays unknown');
  const broken = new CloudCheck({ check: async () => { throw new Error('panne'); }, streams: onDrive });
  assert.strictEqual(await broken.isCloudOnly(local), false, 'the check failed: as before, local');
  assert.strictEqual(await broken.isCloudOnly(b), true, 'but a file of a Google Drive disk is never read by mistake');
  const blind = new CloudCheck({ store: path.join(base, 'data', 'x', 'y.json'), check, streams: onDrive });
  blind.allow(path.join(drive, 'absent.pdf'));
  assert.strictEqual(blind.asked.size, 0, 'a file that is gone');

  // ---------- a notes folder with a Google Drive plugged in ----------
  const vaultDir = path.join(base, 'Cortex');
  w(path.join(vaultDir, 'Ma note.md'), '# Ma note');
  w(path.join(drive, 'Cours', 'Réseau.md'), '# Réseau\nVLAN confidentiel');
  w(path.join(drive, 'Cours', 'Liste.txt'), 'pommes poires');
  fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Drive', path: drive }] })); require('./env').trustMounts(vaultDir);
  const vstore = path.join(base, 'data', 'vault-cloud.json');
  const open = async () => { const v = new Vault(vaultDir); v.cloud = new CloudCheck({ store: vstore, check, streams: onDrive }); v.scan(); await wait(v); return v; };
  let v = await open();
  const md = '@Drive/Cours/Réseau';
  const txt = '@Drive/Cours/Liste.txt';
  assert.strictEqual(v.notes.get(md).textStatus, 'cloud'); assert.strictEqual(v.notes.get(md).content, '');
  assert.strictEqual(v.notes.get(txt).textStatus, 'cloud');
  assert.deepStrictEqual(v.search('confidentiel'), [], 'nothing of the drive was read');
  assert.deepStrictEqual(v.search('pommes'), []);
  assert.match(v.docView(v.notes.get(txt)).note, /Google Drive/);
  assert.ok(v.notes.has(md) && v.notes.has(txt), 'still found by their names');
  v.readCloudFile(txt); await wait(v);
  assert.strictEqual(v.notes.get(txt).textStatus, 'ok');
  assert.strictEqual(await v.cloudCheck().isCloudOnly(v.notes.get(txt).file), false, 'the file opens, is attached, keeps versions');
  assert.strictEqual(v.notes.get(md).textStatus, 'cloud', 'the others still wait');
  v.readCloudFile(md); await wait(v);
  assert.strictEqual(v.search('confidentiel')[0].id, md);
  v.write(md, '# Réseau\nVLAN corrigé'); // saved from Cortex
  const moved = v.rename(md, '@Drive/Cours/Réseaux').id;
  v = await open(); // the next start
  assert.ok(!v.notes.get(moved).textStatus, 'the note asked for, written and renamed in Cortex is read at once');
  assert.strictEqual(v.search('corrigé')[0].id, moved);
  assert.strictEqual(v.notes.get(txt).textStatus, 'ok');
  const file = v.notes.get(txt).file;
  fs.writeFileSync(file, 'pommes poires cerises'); later(file, 5); // changed from another device
  v = await open();
  assert.strictEqual(v.notes.get(txt).textStatus, 'cloud', 'a new version is never downloaded without a click');
  assert.deepStrictEqual(v.search('cerises'), []);
  console.log('cloud OK');
})().catch((e) => { console.error(e); process.exit(1); });
