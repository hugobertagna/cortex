// Accounts follow the user between PCs: passphrase, add / remove / token rotation, wrong passphrase.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'share-'));
const root = path.join(base, 'vault');
fs.mkdirSync(root, { recursive: true });
const { Accounts } = require(repo + '/lib/accounts');
const ENC = require(repo + '/lib/secrets').encrypted; // Windows: DPAPI; elsewhere the Accounts window warns

// each PC: its own data folder and its own "Windows encryption" (a fake bound to the PC)
function pc(tag) {
  process.env.CORTEX_DATA_DIR = path.join(base, 'data-' + tag);
  const secrets = {
    protect: async (p) => `${tag}:` + Buffer.from(String(p)).toString('base64'),
    unprotect: async (e) => { assert.ok(e.startsWith(tag + ':'), `PC ${tag} cannot read a secret of another PC`); return Buffer.from(e.slice(tag.length + 1), 'base64').toString(); },
  };
  const synced = [];
  const calendar = { syncIcs: async () => [], syncCalDav: async () => ({ events: [] }), windowRange: () => ({}) };
  const microsoft = { refresh: async (cid, rt) => ({ access_token: 'at', refresh_token: rt + '+' }), outlookEvents: async () => [], syncOutlookMail: async () => {} };
  const vault = { root, items: new Map() };
  const a = new Accounts(vault, { deps: { secrets, calendar, microsoft } });
  const realSync = a.sync.bind(a);
  a.sync = async (id) => { synced.push(id); return realSync(id); };
  return { a, synced };
}

(async () => {
  const A = pc('A');
  await A.a.add({ type: 'ics', label: 'Agenda perso', url: 'https://example.com/private.ics' });
  assert.deepStrictEqual(await A.a.shareStatus(), { enabled: false, unlocked: false, encrypted: ENC });
  await assert.rejects(A.a.shareEnable('court'), /trop court/);
  await assert.rejects(A.a.shareEnable('onze carac.'), /12 caractères minimum/, 'a new passphrase: 12 characters at least');
  assert.deepStrictEqual(await A.a.shareEnable('ma phrase secrète'), { enabled: true, unlocked: true, encrypted: ENC });
  // the local data that holds secrets: this user only (Windows: the rights of the profile)
  if (process.platform !== 'win32') {
    const mode = (f) => fs.statSync(f).mode & 0o777;
    assert.strictEqual(mode(A.a.dir), 0o700, 'folder of the local data: 0700');
    assert.strictEqual(mode(path.join(A.a.dir, 'accounts.json')), 0o600, 'accounts.json: 0600');
    assert.strictEqual(mode(path.join(A.a.dir, 'share-key')), 0o600, 'share-key: 0600');
    // a folder made before (0755) is tightened when Cortex starts
    fs.chmodSync(A.a.dir, 0o755);
    new Accounts({ root, items: new Map() }); // eslint-disable-line no-new
    assert.strictEqual(mode(A.a.dir), 0o700);
  }
  const raw = fs.readFileSync(path.join(root, '_brain', 'accounts.shared.json'), 'utf8');
  assert.ok(!raw.includes('private.ics') && !raw.includes('Agenda perso'), 'nothing readable in the vault');

  // PC B: sees that accounts exist, wrong passphrase refused, right one brings them
  const B = pc('B');
  assert.deepStrictEqual(await B.a.shareStatus(), { enabled: true, unlocked: false, encrypted: ENC });
  await assert.rejects(B.a.shareUnlock('mauvaise phrase'), /incorrecte/);
  await assert.rejects(B.a.shareEnable('autre phrase !'), /déjà partagés/);
  await B.a.shareUnlock('ma phrase secrète');
  const listB = B.a.list();
  assert.deepStrictEqual(listB.map((x) => x.label), ['Agenda perso']);
  assert.ok(B.synced.includes(listB[0].id), 'synced right away on PC B');
  const storedB = JSON.parse(fs.readFileSync(path.join(base, 'data-B', fs.readdirSync(path.join(base, 'data-B'))[0], 'accounts.json'), 'utf8'));
  assert.ok(storedB[0].secret.startsWith('B:'), "re-encrypted for PC B");
  assert.strictEqual(await B.a.deps.secrets.unprotect(storedB[0].secret), 'https://example.com/private.ics');

  // an account added on B reaches A
  await B.a.add({ type: 'ics', label: 'Agenda école', url: 'https://example.com/ecole.ics' });
  process.env.CORTEX_DATA_DIR = path.join(base, 'data-A');
  await A.a.pullIfChanged();
  assert.deepStrictEqual(A.a.list().map((x) => x.label).sort(), ['Agenda perso', 'Agenda école']);
  // removed on A: removed on B
  const ecole = A.a.list().find((x) => x.label === 'Agenda école');
  A.a.remove(ecole.id);
  // the removal is pushed in the background (encryption takes a moment): wait for it to arrive
  for (let i = 0; i < 100; i++) { await B.a.pull(); if (B.a.list().length === 1) break; await new Promise((r) => setTimeout(r, 50)); }
  assert.deepStrictEqual(B.a.list().map((x) => x.label), ['Agenda perso']);
  // removed stays removed: A pushing again does not bring it back
  await A.a.push();
  await B.a.pull();
  assert.strictEqual(B.a.list().length, 1);

  // Outlook: the refresh token rotated on one PC reaches the other
  const ol = { id: 'ol1', type: 'outlook', label: 'Outlook', user: 'x@outlook.fr', clientId: 'cid', secret: await A.a.deps.secrets.protect(JSON.stringify({ refresh: 'r0' })), updatedAt: 5 };
  A.a._save([...A.a._all(), ol]);
  await A.a.push();
  await B.a.pull();
  await B.a.sync('ol1'); // rotates r0 -> r0+
  // the new token is pushed in the background: wait for it to arrive
  const tokenOnA = async () => JSON.parse(await A.a.deps.secrets.unprotect(A.a._all().find((x) => x.id === 'ol1').secret)).refresh;
  for (let i = 0; i < 100; i++) { await A.a.pull(); if (await tokenOnA() !== 'r0') break; await new Promise((r) => setTimeout(r, 50)); }
  assert.strictEqual(await tokenOnA(), 'r0+', 'newest token on A');

  // PC C had added the same calendar on its own before sharing: one account after unlocking, cache kept
  const C = pc('C');
  await C.a.add({ type: 'ics', label: 'Mon agenda', url: 'https://example.com/private.ics' });
  const cOld = C.a.list()[0].id;
  const cDir = C.a.dir;
  fs.mkdirSync(path.join(cDir, 'calendar'), { recursive: true });
  fs.writeFileSync(path.join(cDir, 'calendar', cOld + '.json'), '{"events":[]}');
  C.a.vault.reloadItems = () => {};
  await C.a.shareUnlock('ma phrase secrète');
  const cl = C.a.list();
  assert.strictEqual(cl.filter((x) => x.type === 'ics').length, 1, 'no duplicate: ' + cl.map((x) => x.label).join(', '));
  const perso = A.a.list().find((x) => x.label === 'Agenda perso');
  assert.strictEqual(cl.find((x) => x.type === 'ics').id, perso.id, 'takes the shared id');
  assert.ok(fs.existsSync(path.join(cDir, 'calendar', perso.id + '.json')), 'its downloaded calendar is kept');
  process.env.CORTEX_DATA_DIR = path.join(base, 'data-A');
  await A.a.pull();
  assert.strictEqual(A.a.list().filter((x) => x.type === 'ics').length, 1, 'and nothing new on A');
  // forgotten passphrase: start again from a PC (the others need the new one)
  await A.a.shareEnable('nouvelle phrase longue', { reset: true });
  B.a.key = undefined;
  assert.deepStrictEqual(await B.a.shareStatus(), { enabled: true, unlocked: false, encrypted: ENC }, 'B asks for the new phrase');
  // forget on this PC
  A.a.shareForget();
  assert.deepStrictEqual(await A.a.shareStatus(), { enabled: true, unlocked: false, encrypted: ENC });
  assert.strictEqual(A.a.list().length, 2, 'local accounts stay');

  // ---------- scrypt: today's cost for a new file, an old file still opens and is rewritten on unlock ----------
  const share = require(repo + '/lib/share');
  const crypto = require('crypto');
  assert.strictEqual(share.read(root).kdf.N, 1 << 17, 'new file: N = 2^17');
  const oldRoot = path.join(base, 'old-vault');
  fs.mkdirSync(path.join(oldRoot, '_brain'), { recursive: true });
  const kdf = { N: 1 << 15, r: 8, p: 1, salt: crypto.randomBytes(16).toString('base64') };
  const oldKey = crypto.scryptSync('ancienne phrase', Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * 1024 * 1024 });
  const seal = (obj) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', oldKey, iv); const d = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: d.toString('base64') }; };
  fs.writeFileSync(share.file(oldRoot), JSON.stringify({ v: 1, kdf, check: seal({ ok: 'cortex' }), data: seal({ accounts: [{ id: 'x', type: 'ics', secret: 'https://e.example/a.ics' }], removed: [] }), updated: '2026-01-01' }));
  assert.ok(share.unlock(oldRoot, 'ancienne phrase').equals(oldKey), 'an old file (N = 2^15, 15 characters) still opens');
  assert.strictEqual(share.read(oldRoot).kdf.N, 1 << 15, 'without upgrade: unchanged (the passphrase check of the remote password)');
  const newKey = share.unlock(oldRoot, 'ancienne phrase', { upgrade: true });
  assert.strictEqual(share.read(oldRoot).kdf.N, 1 << 17, 'rewritten with today\'s scrypt');
  assert.ok(!newKey.equals(oldKey) && share.check(oldRoot, newKey) && !share.check(oldRoot, oldKey), 'a new key: the other PCs ask once more');
  assert.deepStrictEqual(share.load(oldRoot, newKey).accounts.map((x) => x.id), ['x'], 'the accounts are kept');
  assert.ok(share.unlock(oldRoot, 'ancienne phrase', { upgrade: true }).equals(newKey), 'upgraded once');
  console.log('shared accounts OK');
})().catch((e) => { console.error(e); process.exit(1); });
