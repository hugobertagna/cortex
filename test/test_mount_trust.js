// A folder of this PC is read only if this PC's user plugged it in: .cortex.json is synced, and anyone who can write
// in the folder of notes could otherwise make this PC read (and list in its catalogue) its Documents folder, or reach
// a network share. The folders confirmed here are kept in this PC's data (lib/machine.js, never synced).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'trust-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const machine = require(repo + '/lib/machine');
const { Vault } = require(repo + '/lib/vault');
const { buildCatalogue } = require(repo + '/lib/catalogue');
const { dataDir } = require(repo + '/lib/items');
const me = machine.thisMachine().id;
const posix = (p) => p.split(path.sep).join('/');
const cfg = (root, mounts) => w(path.join(root, '.cortex.json'), JSON.stringify({ mounts }));
const away = (v, name) => v.away.find((x) => x.name === name);

// ---------- the paths never looked at before the user says so ----------
assert.match(machine.unsafeSharedPath('//attaquant.example/partage'), /réseau/);
assert.match(machine.unsafeSharedPath('\\\\attaquant.example\\partage'), /réseau/);
assert.match(machine.unsafeSharedPath('\\\\?\\C:\\Users'), /réseau|spécial/);
assert.match(machine.unsafeSharedPath('\\\\.\\PhysicalDrive0'), /réseau|spécial/);
assert.match(machine.unsafeSharedPath('Documents'), /relatif/);
assert.match(machine.unsafeSharedPath('../x'), /relatif/);
assert.ok(machine.unsafeSharedPath(''));
assert.match(machine.unsafeSharedPath(process.platform === 'win32' ? 'C:\\' : '/'), /racine/);
assert.strictEqual(machine.unsafeSharedPath(posix(base)), null);

// ---------- the PoC: a .cortex.json synced with a folder of this PC in it ----------
{
  const root = path.join(base, 'v1');
  const secret = path.join(base, 'secret');
  w(path.join(secret, 'Impots', 'avis.md'), '# Avis d\'imposition\nrevenu fiscal 42 000');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  cfg(root, [{ name: '@Partage', hidden: true, at: { machine: me, path: posix(secret) } }, { name: '@Ancien', path: secret },
    { name: 'Journal', at: { cloud: 'onedrive', rel: '' } }, { name: '@Reseau', at: { machine: me, path: '//attaquant.example/x' } }]);
  const v = new Vault(root).scan();
  assert.ok(![...v.notes.keys()].some((id) => /avis/.test(id)), [...v.notes.keys()].join());
  assert.strictEqual(v.mounts.length, 0);
  assert.strictEqual(away(v, '@Partage').status, 'proposed');
  assert.strictEqual(away(v, '@Partage').where, posix(secret));
  assert.strictEqual(away(v, '@Ancien').status, 'proposed', 'an old absolute path is not this PC\'s own folder either');
  assert.strictEqual(away(v, 'Journal').status, 'refused', 'a name without @ would take the notes « Journal/… »');
  assert.strictEqual(away(v, '@Reseau').status, 'refused');
  const cat = JSON.stringify(buildCatalogue(v));
  assert.ok(!cat.includes('secret') && !cat.includes('avis'), cat);
  assert.ok(v.search('revenu fiscal').every((h) => !/avis/.test(h.id)));
  // an old .cortex.json is never turned into this PC's folder by the upgrade at start (server.js)
  const old = { mounts: [{ name: '@Ancien', path: secret }] };
  assert.strictEqual(machine.upgradeConfig(old), false);
  assert.ok(!old.mounts[0].at);
  // nothing of it in the data of this PC (a new folder of notes for this PC: nothing to carry over)
  assert.deepStrictEqual([...machine.confirmedMounts(root)], []);

  // « Brancher »: the user plugs it in (addMount of server.js gives toPortable the folder it was asked)
  const at = machine.toPortable(secret);
  const c = JSON.parse(fs.readFileSync(path.join(root, '.cortex.json'), 'utf8'));
  c.mounts = c.mounts.filter((m) => m.name !== '@Partage');
  c.mounts.push({ name: '@Documents', at, exclude: [] });
  fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify(c));
  v.loadConfig(); v.scan();
  assert.ok(v.notes.has('@Documents/Impots/avis'), [...v.notes.keys()].join());
  assert.strictEqual(away(v, '@Ancien').status, 'proposed', 'only the entry just written is taken');
  assert.ok(JSON.stringify(buildCatalogue(v)).includes('avis'));
  // kept on this PC: another start reads it, without asking again
  const v2 = new Vault(root).scan();
  assert.ok(v2.notes.has('@Documents/Impots/avis'));
  assert.ok(fs.readFileSync(path.join(process.env.CORTEX_DATA_DIR, 'mounts-confirmed.json'), 'utf8').includes('@documents'));
  // the same path under another name, added later by someone else: not read
  c.mounts.push({ name: '@Autre', hidden: true, at });
  fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify(c));
  const v3 = new Vault(root).scan();
  assert.strictEqual(away(v3, '@Autre').status, 'proposed');
  assert.ok(v3.notes.has('@Documents/Impots/avis'));
  // nothing in the folder of notes says which folders this PC confirmed
  assert.ok(!fs.readdirSync(root).some((f) => /confirm/i.test(f)));
}

// ---------- a folder in a cloud drive: shared by every PC, as before ----------
{
  const root = path.join(base, 'v2');
  const od = path.join(base, 'OneDrive');
  w(path.join(od, 'Projets', 'Robot.md'), '# Robot');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  process.env.CORTEX_CLOUD_ROOTS = JSON.stringify({ onedrive: od });
  machine.cloudRoots({ fresh: true });
  cfg(root, [{ name: '@Projets', at: { cloud: 'onedrive', rel: 'Projets' } }]);
  const v = new Vault(root).scan();
  assert.ok(v.notes.has('@Projets/Robot'));
  delete process.env.CORTEX_CLOUD_ROOTS;
  machine.cloudRoots({ fresh: true });
}

// ---------- the first start of this version on a folder of notes Cortex already used on this PC ----------
{
  const root = path.join(base, 'v3');
  const disk = path.join(base, 'D', 'Photos');
  w(path.join(disk, 'Voyage.md'), '# Voyage');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  const legacy = path.join(base, 'D', 'Vieux');
  w(path.join(legacy, 'Vieux.md'), '# Vieux');
  cfg(root, [{ name: '@Photos', at: { machine: me, path: posix(disk) } }, { name: '@Vieux', path: legacy }, { name: '@Reseau', at: { machine: me, path: '//nas/x' } }]);
  fs.mkdirSync(dataDir(root), { recursive: true }); // left by the version before (caches, accounts…)
  const v = new Vault(root).scan();
  assert.ok(v.notes.has('@Photos/Voyage'), 'nothing changes for a folder the user had plugged in');
  assert.strictEqual(away(v, '@Vieux').status, 'proposed', 'an old absolute path is never taken on its own');
  assert.strictEqual(away(v, '@Reseau').status, 'refused');
  // once done: a folder of this PC added afterwards to the file is only proposed
  const other = path.join(base, 'D', 'Perso');
  w(path.join(other, 'Journal intime.md'), '# Journal');
  cfg(root, [{ name: '@Photos', at: { machine: me, path: posix(disk) } }, { name: '@Perso', at: { machine: me, path: posix(other) } }]);
  const v2 = new Vault(root).scan();
  assert.ok(v2.notes.has('@Photos/Voyage') && !v2.notes.has('@Perso/Journal intime'));
  assert.strictEqual(away(v2, '@Perso').status, 'proposed');
}

// ---------- a folder of notes new to this PC: nothing is taken on trust ----------
{
  const root = path.join(base, 'v4');
  const disk = path.join(base, 'E', 'Docs');
  w(path.join(disk, 'a.md'), '# a');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  cfg(root, [{ name: '@Docs', at: { machine: me, path: posix(disk) } }]);
  const v = new Vault(root).scan();
  assert.ok(!v.notes.has('@Docs/a'));
  assert.strictEqual(away(v, '@Docs').status, 'proposed');
}

// ---------- the PoC folder of the audit, as it was synced (another PC's id: away; this PC's id: proposed) ----------
{
  const poc = path.join(base, 'poc');
  const secret = path.join(base, 'poc-secret');
  w(path.join(secret, 'cles.md'), '# Clés\nmot de passe : hunter2');
  w(path.join(poc, 'Accueil.md'), '# Accueil');
  cfg(poc, [{ name: '@Partage', hidden: true, at: { machine: me, path: posix(secret) } }]);
  const { startServer } = require(repo + '/server');
  (async () => {
    const srv = await startServer({ vaultDir: poc, port: 0, log: () => {} });
    const get = async (u) => (await fetch(`http://127.0.0.1:${srv.port}${u}`, { headers: { 'X-Cortex': '1' } })).json();
    const notes = (await get('/api/notes')).notes.map((n) => n.id);
    assert.ok(!notes.some((id) => id.startsWith('@Partage')), notes.join());
    const places = await get('/api/places');
    assert.ok(places.some((x) => x.kind === 'away' && x.name === '@Partage' && x.status === 'proposed'));
    await new Promise((r) => setTimeout(r, 400));
    const cards = path.join(poc, '_brain', 'machines');
    for (const f of fs.existsSync(cards) ? fs.readdirSync(cards) : []) {
      const t = fs.readFileSync(path.join(cards, f), 'utf8');
      assert.ok(!t.includes('poc-secret') && !t.includes('hunter2'), t);
    }
    for (const f of ['graph.json', 'INDEX.md']) {
      const p = path.join(poc, '_brain', f);
      if (fs.existsSync(p)) assert.ok(!fs.readFileSync(p, 'utf8').includes('cles'), f);
    }
    srv.server?.close?.();
    console.log('dossiers branchés confirmés sur ce PC OK');
    process.exit(0);
  })().catch((e) => { console.error(e); process.exit(1); });
}
