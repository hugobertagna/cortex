// Versions of Word and PDF files: lib/history.js (snapshotFile) and Vault.trackFile / writeOffice / replaceFile.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');

const wait = (v) => new Promise((resolve) => { const t = setInterval(() => { if (!v.pdfWorking) { clearInterval(t); resolve(); } }, 20); });
const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
const variant = (n) => Buffer.concat([orig, Buffer.from('#' + n)]); // different bytes, same docx prefix

async function fresh(name) {
  const root = fs.mkdtempSync(path.join(scratch, name + '-'));
  fs.writeFileSync(path.join(root, 'Contrat.docx'), orig);
  const v = new Vault(root).scan();
  await wait(v);
  return { v, root, file: path.join(root, 'Contrat.docx') };
}

(async () => {
  // tracking
  {
    const { v, root } = await fresh('hb1');
    assert.strictEqual(v.isTracked('Contrat.docx'), false);
    v.trackFile('Contrat.docx');
    assert.strictEqual(v.isTracked('Contrat.docx'), true);
    const l = v.history.list('Contrat.docx');
    assert.strictEqual(l.length, 1); assert.strictEqual(l[0].reason, 'open', 'the copy taken when Cortex first opens it'); assert.strictEqual(l[0].ext, 'docx');
    assert.ok(/^[0-9a-f]{40}$/.test(l[0].hash));
    v.trackFile('Contrat.docx');
    assert.strictEqual(v.history.list('Contrat.docx').length, 1, 'unchanged: no second version');
    assert.ok(!fs.existsSync(path.join(root, '_brain', 'history', 'tracked.json')), 'no shared list of tracked files');
  }
  // write keeps the previous state
  {
    const { v, file } = await fresh('hb2');
    const b2 = variant(2);
    const note = v.writeOffice('Contrat.docx', b2, { reason: 'ai' });
    assert.strictEqual(note.id, 'Contrat.docx');
    assert.ok(fs.readFileSync(file).equals(b2));
    const l = v.history.list('Contrat.docx');
    assert.strictEqual(l.length, 2);
    assert.strictEqual(l[0].reason, 'ai');
    assert.ok(fs.readFileSync(v.history.getFilePath('Contrat.docx', l[0].ts)).equals(b2));
    assert.ok(fs.readFileSync(v.history.getFilePath('Contrat.docx', l[1].ts)).equals(orig), 'previous = original file');
    assert.strictEqual(v.history.getFilePath('Contrat.docx', '../x'), null);
    assert.strictEqual(v.history.get('Contrat.docx', l[0].ts), null, 'text get() only reads .md');
    assert.strictEqual(v.notes.get('Contrat.docx').textStatus, 'ok', 'text of the new file is read at once');
    // typing: replaced in place; an AI write always adds
    v.writeOffice('Contrat.docx', variant(3), { typing: true });
    assert.strictEqual(v.history.list('Contrat.docx').length, 3);
    v.writeOffice('Contrat.docx', variant(4), { typing: true });
    assert.strictEqual(v.history.list('Contrat.docx').length, 3, 'typing: one version more, replaced in place');
    v.writeOffice('Contrat.docx', variant(5), { reason: 'ai' });
    assert.strictEqual(v.history.list('Contrat.docx').length, 4);
    // refused
    assert.throws(() => v.writeOffice('Contrat.docx', Buffer.alloc(41 * 1024 * 1024)), /gros|taille|40/i);
    assert.throws(() => v.writeOffice('Nope.docx', b2), /./);
    assert.throws(() => v.writeOffice('Contrat.xlsx', b2), /docx/i);
  }
  // cap
  {
    const { v } = await fresh('hb3');
    for (let i = 0; i < 35; i++) v.writeOffice('Contrat.docx', variant(100 + i), { reason: 'ai' });
    assert.strictEqual(v.history.list('Contrat.docx').length, 30);
  }
  // online only: never read
  {
    const { v, file } = await fresh('hb4');
    v.cloud = { isCloudOnly: async () => true };
    v.notes.get('Contrat.docx').textStatus = 'cloud';
    const realRead = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function (p, ...a) { if (String(p) === file) reads++; return realRead.call(this, p, ...a); };
    try {
      v.trackFile('Contrat.docx');
      assert.throws(() => v.writeOffice('Contrat.docx', variant(2)), /./);
    } finally { fs.readFileSync = realRead; }
    assert.strictEqual(reads, 0, 'online-only file not read');
    assert.strictEqual(v.history.list('Contrat.docx').length, 0);
    assert.ok(fs.readFileSync(file).equals(orig));
    // pending is refused too
    v.notes.get('Contrat.docx').textStatus = 'pending';
    assert.throws(() => v.writeOffice('Contrat.docx', variant(2)), /./);
  }
  // locked by Word
  {
    const { v, root, file } = await fresh('hb5');
    v.trackFile('Contrat.docx');
    const realRename = fs.renameSync;
    fs.renameSync = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
    try {
      assert.throws(() => v.writeOffice('Contrat.docx', variant(2), { reason: 'ai' }), (e) => e.code === 'locked');
    } finally { fs.renameSync = realRename; }
    assert.ok(fs.readFileSync(file).equals(orig), 'file unchanged');
    assert.strictEqual(v.history.list('Contrat.docx').length, 1, 'no new version');
    assert.deepStrictEqual(fs.readdirSync(root).filter((f) => f.endsWith('.tmp')), []);
    // locked on an untracked file: no version left behind either
    const w = await fresh('hb5b');
    fs.renameSync = () => { throw Object.assign(new Error('busy'), { code: 'EPERM' }); };
    try { assert.throws(() => w.v.writeOffice('Contrat.docx', variant(2)), (e) => e.code === 'locked'); } finally { fs.renameSync = realRename; }
    assert.strictEqual(w.v.history.list('Contrat.docx').length, 0);
  }
  // changed outside of Cortex
  {
    const { v, file } = await fresh('hb6');
    v.trackFile('Contrat.docx');
    fs.writeFileSync(file, variant(7));
    assert.strictEqual(v.history.snapshotFile('Contrat.docx', file, { reason: 'external' }), true);
    const l = v.history.list('Contrat.docx');
    assert.strictEqual(l.length, 2); assert.strictEqual(l[0].reason, 'external');
    assert.ok(fs.readFileSync(v.history.getFilePath('Contrat.docx', l[1].ts)).equals(orig));
    assert.strictEqual(v.history.snapshotFile('Contrat.docx', file, { reason: 'external' }), false, 'same bytes: nothing new');
    // a state the watcher did not see yet is kept before Cortex replaces it, as a change made outside
    fs.writeFileSync(file, variant(8));
    v.writeOffice('Contrat.docx', variant(9), { reason: 'restore' });
    const l2 = v.history.list('Contrat.docx');
    assert.deepStrictEqual(l2.slice(0, 2).map((x) => x.reason), ['restore', 'external'], 'each version is labelled by what produced it');
    assert.ok(fs.readFileSync(v.history.getFilePath('Contrat.docx', l2[1].ts)).equals(variant(8)));
    assert.ok(fs.readFileSync(v.history.getFilePath('Contrat.docx', l2[0].ts)).equals(variant(9)));
  }
  // replaceFile (PDF)
  {
    const root = fs.mkdtempSync(path.join(scratch, 'hb7-'));
    const pdf1 = Buffer.from('%PDF-1.4\n1');
    const pdf2 = Buffer.from('%PDF-1.4\n2');
    fs.writeFileSync(path.join(root, 'a.pdf'), pdf1);
    const v = new Vault(root);
    v.pdfCache = { get: () => ({ pages: ['x'] }), set() {} }; // no real PDF parsing here
    v.scan();
    v.trackFile('a.pdf');
    assert.strictEqual(v.isTracked('a.pdf'), true);
    await v.replaceFile('a.pdf', pdf2, { reason: 'ocr' });
    assert.ok(fs.readFileSync(path.join(root, 'a.pdf')).equals(pdf2));
    const l = v.history.list('a.pdf');
    assert.strictEqual(l.length, 2); assert.strictEqual(l[0].reason, 'ocr'); assert.strictEqual(l[0].ext, 'pdf');
    assert.ok(fs.readFileSync(v.history.getFilePath('a.pdf', l[1].ts)).equals(pdf1));
  }
  // existing file too big to keep versions of: not replaced, no version
  {
    const { v, file } = await fresh('hb8');
    fs.truncateSync(file, 41 * 1024 * 1024); // sparse-ish, bigger than MAX_DOC_BYTES
    assert.throws(() => v.writeOffice('Contrat.docx', variant(2)), /trop gros/);
    assert.strictEqual(fs.statSync(file).size, 41 * 1024 * 1024, 'not replaced');
    assert.strictEqual(v.history.list('Contrat.docx').length, 0, 'no version');
    assert.strictEqual(v.history.snapshotFile('Contrat.docx', file, { reason: 'external' }), false);
    fs.unlinkSync(file);
  }
  // external change of a tracked file that became online only: not read, no version
  {
    const { v, file } = await fresh('hb9');
    v.trackFile('Contrat.docx');
    fs.writeFileSync(file, variant(9));
    v.cloud = { isCloudOnly: async () => true };
    const realRead = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function (p, ...a) { if (String(p) === file) reads++; return realRead.call(this, p, ...a); };
    try { assert.strictEqual(await v.snapshotExternal('Contrat.docx'), false); } finally { fs.readFileSync = realRead; }
    assert.strictEqual(reads, 0, 'online-only file not read');
    assert.strictEqual(v.history.list('Contrat.docx').length, 1);
    v.cloud = { isCloudOnly: async () => false };
    assert.strictEqual(await v.snapshotExternal('Contrat.docx'), true, 'on the PC: kept');
    assert.strictEqual(v.history.list('Contrat.docx')[0].reason, 'external');
  }
  // list() does not hash the version files again
  {
    const { v } = await fresh('hb10');
    for (let i = 0; i < 4; i++) v.writeOffice('Contrat.docx', variant(200 + i), { reason: 'ai' });
    const hist = v.history.dir;
    const realRead = fs.readFileSync;
    const seen = [];
    fs.readFileSync = function (p, ...a) { if (String(p).startsWith(hist) && !String(p).endsWith('meta.json')) seen.push(String(p)); return realRead.call(this, p, ...a); };
    let l;
    try { l = v.history.list('Contrat.docx'); } finally { fs.readFileSync = realRead; }
    assert.strictEqual(l.length, 5);
    assert.deepStrictEqual(seen, [], 'hashes come from meta.json');
    assert.ok(l.every((x) => /^[0-9a-f]{40}$/.test(x.hash)));
  }
  console.log('history binary ok');
})().catch((e) => { console.error(e); process.exit(1); });
