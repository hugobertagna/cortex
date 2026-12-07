// The trash: a deleted file goes to the « .trash » of the folder that holds it, with where it was beside it;
// « Remettre à sa place » (its folder made again, a name taken since kept), deleted for good, a plugged folder's file
// never carried into the folder of notes, the routes (the assistant deletes nothing). Local folders only.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'trash-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const root = path.join(base, 'vault');
const plugged = path.join(base, 'Cours');
const cloud = path.join(plugged, 'OneDrive'); // a OneDrive inside the plugged folder, not plugged itself
process.env.CORTEX_CLOUD_ROOTS = JSON.stringify({ onedrive: cloud });
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
w(path.join(root, 'Cours', 'Maths', 'Fonctions.md'), '# Fonctions\n');
w(path.join(root, 'Idées.md'), '# Idées\n');
w(path.join(root, 'Docs', 'Liste.txt'), 'lait\n');
w(path.join(plugged, 'Physique', 'Ondes.md'), '# Ondes\n');
w(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: plugged }] })); require('./env').trustMounts(root);
w(path.join(root, '.trash', '1700000000000_Ancienne.md'), '# Ancienne\n'); // deleted by an older Cortex: no « .trash.json »
const { Vault } = require(repo + '/lib/vault');
const v = new Vault(root).scan();
assert.ok(v.notes.has('Cours/Maths/Fonctions') && v.notes.has('@Cours/Physique/Ondes'), [...v.notes.keys()].join());
assert.ok(![...v.notes.keys()].some((id) => id.includes('Ancienne')), 'the trash is not in the brain');

// deleted: in the trash, with where it was (no path of this PC: several PCs share the folder)
const r = v.remove('Cours/Maths/Fonctions');
assert.ok(!fs.existsSync(path.join(root, 'Cours', 'Maths', 'Fonctions.md')));
assert.ok(!v.notes.has('Cours/Maths/Fonctions'));
assert.match(r.key, /^\d{13}_Fonctions\.md$/);
const metaText = fs.readFileSync(path.join(root, '.trash', r.key + '.trash.json'), 'utf8');
assert.strictEqual(JSON.parse(metaText).rel, 'Cours/Maths/Fonctions.md');
assert.ok(!metaText.includes(path.basename(base)), 'no path of this PC');
// a plugged folder's file stays in that folder (another disk, a file online only: never carried)
const r2 = v.remove('@Cours/Physique/Ondes');
assert.ok(r2.key.startsWith('@Cours/'), r2.key);
assert.ok(fs.existsSync(path.join(plugged, '.trash', r2.key.slice('@Cours/'.length))));
assert.ok(!fs.readdirSync(path.join(root, '.trash')).some((f) => f.includes('Ondes')), 'never in the folder of notes');
assert.throws(() => v.remove('Cours/Maths/Fonctions'), /introuvable/);

// the list: the last deleted first; the older one goes back to the top of its folder
let list = v.trashList();
assert.deepStrictEqual(new Set(list.slice(0, 2).map((x) => x.id)), new Set(['Cours/Maths/Fonctions', '@Cours/Physique/Ondes']));
assert.deepStrictEqual(list[2], { key: '1700000000000_Ancienne.md', id: 'Ancienne', name: 'Ancienne', folder: '', ext: '.md', size: 11, deleted: 1700000000000, placeKnown: false });
assert.ok(list.every((x) => !('file' in x)), 'no path of this PC for the page');
assert.strictEqual(list.find((x) => x.id === 'Cours/Maths/Fonctions').folder, 'Cours/Maths');

// « Remettre à sa place »: its folder made again
fs.rmSync(path.join(root, 'Cours'), { recursive: true });
let back = v.restore(r.key);
assert.deepStrictEqual(back, { id: 'Cours/Maths/Fonctions', renamed: false });
assert.strictEqual(fs.readFileSync(path.join(root, 'Cours', 'Maths', 'Fonctions.md'), 'utf8'), '# Fonctions\n');
assert.ok(v.notes.has('Cours/Maths/Fonctions'), 'back in the brain');
assert.ok(!fs.existsSync(path.join(root, '.trash', r.key)) && !fs.existsSync(path.join(root, '.trash', r.key + '.trash.json')));
assert.throws(() => v.restore(r.key), /Plus dans la corbeille/);
assert.throws(() => v.restore('../Idées.md'), /Plus dans la corbeille/);
// a note of the same name made since is kept: the one coming back is renamed
const r3 = v.remove('Idées');
w(path.join(root, 'Idées.md'), '# Nouvelles idées\n');
back = v.restore(r3.key);
assert.deepStrictEqual(back, { id: 'Idées (restaurée)', renamed: true });
assert.strictEqual(fs.readFileSync(path.join(root, 'Idées.md'), 'utf8'), '# Nouvelles idées\n');
assert.strictEqual(fs.readFileSync(path.join(root, 'Idées (restaurée).md'), 'utf8'), '# Idées\n');
// the plugged folder's file goes back there; the older one to the top
assert.strictEqual(v.restore(r2.key).id, '@Cours/Physique/Ondes');
assert.ok(fs.existsSync(path.join(plugged, 'Physique', 'Ondes.md')));
assert.strictEqual(v.restore('1700000000000_Ancienne.md').id, 'Ancienne');
assert.ok(fs.existsSync(path.join(root, 'Ancienne.md')));
// another file keeps its extension
const r4 = v.remove('Docs/Liste.txt');
assert.match(r4.key, /_Liste\.txt$/);
assert.strictEqual(v.restore(r4.key).id, 'Docs/Liste.txt');
assert.strictEqual(fs.readFileSync(path.join(root, 'Docs', 'Liste.txt'), 'utf8'), 'lait\n');

// for good: one, then all
const r5 = v.remove('Docs/Liste.txt');
assert.deepStrictEqual(v.deleteForever(r5.key), { deleted: 1 });
assert.ok(!fs.readdirSync(path.join(root, '.trash')).some((f) => f.includes('Liste')), 'its « .trash.json » too');
assert.throws(() => v.deleteForever(r5.key), /Plus dans la corbeille/);
v.remove('Idées (restaurée)'); v.remove('@Cours/Physique/Ondes');
assert.deepStrictEqual(v.deleteForever('*'), { deleted: 2 });
assert.deepStrictEqual(v.trashList(), []);
assert.strictEqual(fs.readFileSync(path.join(root, 'Idées.md'), 'utf8'), '# Nouvelles idées\n', 'nothing else touched');

// a OneDrive inside a plugged folder: its file stays in that OneDrive (taken out, a file « online only » is downloaded)
w(path.join(cloud, 'Cours', 'Cours1.md'), '# Cours 1\n');
const rc = v.remove('@Cours/OneDrive/Cours/Cours1');
assert.match(rc.key, /^@Cours\/OneDrive\/\d{13}_Cours1\.md$/);
assert.ok(fs.existsSync(path.join(cloud, '.trash', rc.key.split('/').pop())), 'in the trash of that OneDrive');
assert.ok(!fs.existsSync(path.join(plugged, '.trash')) || !fs.readdirSync(path.join(plugged, '.trash')).some((f) => f.includes('Cours1')));
assert.deepStrictEqual(v.trashList().map((x) => [x.key, x.id, x.placeKnown]), [[rc.key, '@Cours/OneDrive/Cours/Cours1', true]]);
assert.strictEqual(v.restore(rc.key).id, '@Cours/OneDrive/Cours/Cours1');
assert.ok(fs.existsSync(path.join(cloud, 'Cours', 'Cours1.md')));

// a plugged folder plugged again under another name (« @Cours » taken meanwhile): its file goes back into it,
// never into the folder of notes nor into the new « @Cours »
const other = path.join(base, 'Autre');
w(path.join(other, 'x.md'), '# x\n');
w(path.join(plugged, 'Physique', 'Ondes.md'), '# Ondes\n');
const rp = v.remove('@Cours/Physique/Ondes');
w(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: other }, { name: '@Cours-2', path: plugged }] })); require('./env').trustMounts(root);
v.loadConfig();
const moved = v.trashList().find((x) => x.key.endsWith(rp.key.split('/').pop()));
assert.deepStrictEqual([moved.key, moved.id, moved.placeKnown], ['@Cours-2/' + rp.key.split('/').pop(), '@Cours-2/Physique/Ondes', true]);
assert.deepStrictEqual(v.restore(moved.key), { id: '@Cours-2/Physique/Ondes', renamed: false });
assert.ok(fs.existsSync(path.join(plugged, 'Physique', 'Ondes.md')));
assert.ok(!fs.existsSync(path.join(other, 'Physique')) && !fs.existsSync(path.join(root, '@Cours')), 'nowhere else');
w(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: plugged }] })); require('./env').trustMounts(root);
v.loadConfig();

// older items: only Cortex's own « <time>_ » is taken off (not a Zettelkasten id, not an ISBN); a « .trash.json »
// left alone is no item, and goes with « Vider »; a place outside its folder is not followed
w(path.join(root, '.trash', '202401011230_Idée.md'), '# Idée\n');
w(path.join(root, '.trash', '9782070360024_Livre.txt'), 'livre\n');
w(path.join(root, '.trash', '1700000000001_Gone.md.trash.json'), JSON.stringify({ rel: 'Gone.md', deleted: 1700000000001 }));
w(path.join(root, '.trash', '1700000000002_Loin.md'), '# Loin\n');
w(path.join(root, '.trash', '1700000000002_Loin.md.trash.json'), JSON.stringify({ rel: '../../Loin.md', deleted: 1700000000002 }));
w(path.join(root, '.trash', 'desktop.ini'), '[.ShellClassInfo]\n');
list = v.trashList();
assert.deepStrictEqual(list.map((x) => x.id).sort(), ['202401011230_Idée', '9782070360024_Livre.txt', 'Loin']);
assert.strictEqual(list.find((x) => x.id === 'Loin').placeKnown, false);
assert.strictEqual(v.restore('202401011230_Idée.md').id, '202401011230_Idée');
assert.ok(fs.existsSync(path.join(root, '202401011230_Idée.md')));
assert.strictEqual(v.restore('1700000000002_Loin.md').id, 'Loin');
assert.ok(fs.existsSync(path.join(root, 'Loin.md')) && !fs.existsSync(path.join(base, 'Loin.md')));
assert.deepStrictEqual(v.deleteForever('*'), { deleted: 1 });
assert.deepStrictEqual(fs.readdirSync(path.join(root, '.trash')), ['desktop.ini'], 'the lone « .trash.json » gone too');
fs.unlinkSync(path.join(root, '202401011230_Idée.md')); fs.unlinkSync(path.join(root, 'Loin.md'));

// the routes: what the page does; the assistant deletes nothing
(async () => {
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  try {
    const call = async (p, method = 'GET', body, headers = {}) => {
      const res = await fetch(srv.url + p, { method, headers: method === 'GET' ? {} : { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, ...(await res.json()) };
    };
    const chat = { 'X-Cortex-Chat': 'c1' };
    assert.strictEqual((await call('/api/note?id=Ancienne', 'DELETE', null, chat)).status, 403);
    assert.ok(fs.existsSync(path.join(root, 'Ancienne.md')));
    const d = await call('/api/note?id=Ancienne', 'DELETE');
    assert.deepStrictEqual([d.status, d.id], [200, 'Ancienne']);
    assert.ok(!fs.existsSync(path.join(root, 'Ancienne.md')));
    let t = await call('/api/trash');
    assert.deepStrictEqual(t.items.map((x) => [x.key, x.id]), [[d.key, 'Ancienne']]);
    const again = await call('/api/note?id=Ancienne', 'DELETE');
    assert.strictEqual(again.status, 400); assert.match(again.error, /déjà été supprimée/);
    // « Annuler » of the message: put back
    t = await call('/api/trash/restore', 'POST', { key: d.key });
    assert.deepStrictEqual([t.status, t.id, t.renamed], [200, 'Ancienne', false]);
    assert.ok(fs.existsSync(path.join(root, 'Ancienne.md')));
    assert.strictEqual((await call('/api/trash/restore', 'POST', { key: d.key })).status, 400);
    // for good: the user only
    const d2 = await call('/api/note?id=Ancienne', 'DELETE');
    assert.strictEqual((await call('/api/trash/delete', 'POST', { all: true }, chat)).status, 403);
    assert.strictEqual((await call('/api/trash')).items.length, 1);
    t = await call('/api/trash/delete', 'POST', { key: d2.key });
    assert.deepStrictEqual([t.status, t.deleted], [200, 1]);
    assert.deepStrictEqual((await call('/api/trash')).items, []);
    console.log('trash: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0);
})();
