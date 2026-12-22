// Paths: « Dossiers branchés » only browses the folders this PC knows (never a network share, which would get this
// PC's login, even when a page of another site asks: lib/places.js), and a link or a junction inside the folder of
// notes or a plugged folder never takes a read or a write outside (lib/vault.js, containedReal). Links: Linux only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'paths-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const places = require(repo + '/lib/places');

// ---------- browsing the folders of this PC ----------
for (const bad of ['\\\\attaquant.example\\partage', '//attaquant.example/partage', '\\\\?\\C:\\Users', '\\\\.\\PhysicalDrive0', '', 'relatif/dossier', 'a\0b']) {
  assert.throws(() => places.children(bad), /refusé/, JSON.stringify(bad));
}
const outside = path.join(base, 'ailleurs');
fs.mkdirSync(path.join(outside, 'Sous'), { recursive: true });
// under Windows every drive letter is a root (« Disques »): a temp folder is under C:\
if (process.platform !== 'win32' && !path.resolve(outside).startsWith(os.homedir() + path.sep)) assert.throws(() => places.children(outside), /refusé/, 'a folder this PC never showed');
// a folder plugged in (Vault.loadConfig tells lib/places.js), and the given roots
places.allowRoots([outside]);
assert.deepStrictEqual(places.children(outside).map((c) => c.name), ['Sous']);
assert.deepStrictEqual(places.children(path.join(outside, 'Sous'), { roots: [outside] }), []);
assert.throws(() => places.children(path.join(outside, '..'), { roots: [outside] }), /refusé/);

// ---------- Windows does not answer (PowerShell too slow, or refused): the disk of the personal folder stays there ----------
const lookup = (async () => {
  const silent = async () => [];
  const root = path.parse(os.homedir()).root;
  const has = (list, p) => list.some((x) => path.resolve(x.path).toLowerCase() === path.resolve(p).toLowerCase());
  let asked = 0;
  const count = (rows) => async () => { asked++; return rows; };
  const first = await places.detectPlaces({ fresh: true, ask: silent });
  if (process.platform !== 'win32') return assert.ok(has(first, os.homedir()), 'the personal folder');
  assert.ok(has(first, root), 'the disk of the personal folder, without PowerShell');
  assert.ok(Array.isArray(places.children(os.homedir())), 'its folders open');
  assert.throws(() => places.children('\\\\attaquant.example\\partage'), /refusé/);
  // the full answer, then a failure: what was known is kept, and asked again soon
  const extra = path.join(base, 'Cours');
  fs.mkdirSync(extra, { recursive: true });
  const t0 = Date.now();
  const at = (ms) => () => t0 + ms;
  const good = [{ kind: 'disk', path: root, name: 'Windows', type: 3 }, { kind: 'folder', path: extra, name: 'Cours' }];
  assert.ok(has(await places.detectPlaces({ fresh: true, ask: count(good), now: at(0) }), extra));
  assert.ok(has(await places.detectPlaces({ fresh: true, ask: count([]), now: at(0) }), extra), 'a failure never empties the list');
  asked = 0;
  await places.detectPlaces({ ask: count(good), now: at(5000) });
  assert.strictEqual(asked, 0, 'not asked at every click');
  await places.detectPlaces({ ask: count(good), now: at(11000) });
  assert.strictEqual(asked, 1, 'asked again soon after a failure');
  await places.detectPlaces({ ask: count(good), now: at(40000) });
  assert.strictEqual(asked, 1, 'a real answer is kept a minute');
  // a wait of 30 s counts from its end: the next click does not wait again
  let clock = t0 + 100000;
  await places.detectPlaces({ ask: async () => { clock += 30000; return []; }, now: () => clock });
  await places.detectPlaces({ ask: count(good), now: () => clock + 1000 });
  assert.strictEqual(asked, 1, 'dated after the wait');
})();

// ---------- links and junctions (Linux: symbolic links; the junctions of Windows are checked by hand) ----------
if (process.platform !== 'win32') {
  const root = path.join(base, 'vault');
  const plugged = path.join(base, 'Cours');
  const secret = path.join(base, 'secret');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  w(path.join(plugged, 'Maths.md'), '# Maths');
  w(path.join(secret, 'mots-de-passe.md'), '# Mots de passe\nhunter2');
  w(path.join(secret, 'photo.png'), 'png');
  fs.symlinkSync(secret, path.join(root, 'Raccourci')); // a folder link in the folder of notes
  fs.symlinkSync(path.join(secret, 'mots-de-passe.md'), path.join(root, 'Lien.md')); // a file link
  fs.symlinkSync(secret, path.join(plugged, 'Jonction')); // in a plugged folder
  fs.symlinkSync(path.join(base, 'nulle-part.md'), path.join(root, 'Pendant.md')); // a dangling link
  fs.mkdirSync(path.join(root, 'Interne'));
  fs.symlinkSync(path.join(root, 'Interne'), path.join(root, 'VersInterne')); // a link that stays inside: fine
  w(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: plugged }] })); require('./env').trustMounts(root);
  const { Vault } = require(repo + '/lib/vault');
  const v = new Vault(root).scan();
  assert.ok(v.notes.has('Accueil') && v.notes.has('@Cours/Maths'));
  assert.ok(!v.notes.has('Lien'), 'a link to a file outside is not read');
  assert.ok(![...v.notes.values()].some((n) => /hunter2/.test(n.content || '')));
  // reads and writes by id
  assert.throws(() => v.safePath('Raccourci/mots-de-passe'), /outside/);
  assert.throws(() => v.safePath('@Cours/Jonction/mots-de-passe'), /outside/);
  assert.throws(() => v.write('Raccourci/nouvelle', '# x'), /outside/);
  assert.ok(!fs.existsSync(path.join(secret, 'nouvelle.md')), 'nothing written outside');
  assert.throws(() => v.write('@Cours/Jonction/mots-de-passe', '# écrasé'), /outside/);
  assert.match(fs.readFileSync(path.join(secret, 'mots-de-passe.md'), 'utf8'), /hunter2/);
  assert.throws(() => v.write('Pendant', '# x'), /outside/);
  assert.ok(!fs.existsSync(path.join(base, 'nulle-part.md')), 'a dangling link never creates its target');
  assert.throws(() => v.write('Lien', '# écrasé'), /outside/);
  // the files a note shows, and the files served
  assert.strictEqual(v.allowedFile(path.join(root, 'Raccourci', 'photo.png')), false);
  assert.strictEqual(v.containedReal(path.join(root, 'Raccourci', 'photo.png')), false);
  assert.strictEqual(v.resolveFile('Accueil', 'Raccourci/photo.png'), null);
  // what stays inside works as before
  assert.strictEqual(v.write('Nouvelle', '# Nouvelle').id, 'Nouvelle');
  assert.strictEqual(v.write('Dossier/Profond/Note', '# Note').id, 'Dossier/Profond/Note');
  assert.strictEqual(v.write('@Cours/Physique', '# Physique').id, '@Cours/Physique');
  assert.ok(v.containedReal(path.join(root, 'VersInterne', 'x.md')));
  assert.ok(v.containedReal(path.join(plugged, 'Maths.md')));
  w(path.join(root, 'img.png'), 'png');
  assert.strictEqual(v.resolveFile('Accueil', 'img.png'), path.join(root, 'img.png'));
}
lookup.then(() => console.log('chemins : dossiers de ce PC et liens OK'), (e) => { console.error(e); process.exit(1); });
