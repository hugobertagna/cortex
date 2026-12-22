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
    assert.throws(() => v.writeOffice('Contrat.odt', b2), /\.docx, \.xlsx, \.pptx/);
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
    const lockRename = (target, code) => function (from, to, ...r) { if (String(to) === target) throw Object.assign(new Error('busy'), { code }); return realRename.call(this, from, to, ...r); }; // Word locks the document only
    fs.renameSync = lockRename(file, 'EBUSY');
    try {
      assert.throws(() => v.writeOffice('Contrat.docx', variant(2), { reason: 'ai' }), (e) => e.code === 'locked');
    } finally { fs.renameSync = realRename; }
    assert.ok(fs.readFileSync(file).equals(orig), 'file unchanged');
    assert.strictEqual(v.history.list('Contrat.docx').length, 1, 'no new version');
    assert.deepStrictEqual(fs.readdirSync(root).filter((f) => f.endsWith('.tmp')), []);
    // locked on an untracked file: no version left behind either
    const w = await fresh('hb5b');
    fs.renameSync = lockRename(w.file, 'EPERM');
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
    fs.readFileSync = function (p, ...a) { if (String(p).startsWith(hist) && !/meta[^/\\]*\.json$/.test(String(p))) seen.push(String(p)); return realRead.call(this, p, ...a); };
    let l;
    try { l = v.history.list('Contrat.docx'); } finally { fs.readFileSync = realRead; }
    assert.strictEqual(l.length, 5);
    assert.deepStrictEqual(seen, [], 'hashes come from the meta file');
    assert.ok(l.every((x) => /^[0-9a-f]{40}$/.test(x.hash)));
  }
  // the file to replace cannot be read (online only while OneDrive is offline): refused, nothing written, nothing lost
  {
    const { v, root, file } = await fresh('hb11');
    const realRead = fs.readFileSync;
    const offline = () => { throw Object.assign(new Error('The cloud file provider is not running'), { code: 'EIO' }); };
    fs.readFileSync = function (p, ...a) { if (String(p) === file) offline(); return realRead.call(this, p, ...a); };
    try {
      assert.throws(() => v.writeOffice('Contrat.docx', variant(2), { reason: 'ai' }), /Impossible de récupérer l'ancien fichier.*rien n'a été remplacé/);
    } finally { fs.readFileSync = realRead; }
    assert.ok(fs.readFileSync(file).equals(orig), 'file unchanged');
    assert.strictEqual(v.history.list('Contrat.docx').length, 0, 'no version');
    assert.deepStrictEqual(fs.readdirSync(root).filter((f) => f.endsWith('.tmp')), []);
    // the export over an online-only PDF (allowCloud): same refusal
    const root2 = fs.mkdtempSync(path.join(scratch, 'hb11b-'));
    const pdfFile = path.join(root2, 'CV.pdf');
    fs.writeFileSync(pdfFile, Buffer.from('%PDF-1.4\nold'));
    const w = new Vault(root2);
    w.pdfCache = { get: () => ({ pages: ['x'] }), set() {} };
    w.scan();
    w.cloud = { isCloudOnly: async () => true };
    fs.readFileSync = function (p, ...a) { if (String(p) === pdfFile) offline(); return realRead.call(this, p, ...a); };
    try {
      await assert.rejects(w.replaceFile('CV.pdf', Buffer.from('%PDF-1.4\nnew'), { reason: 'export', allowCloud: true, create: true }), /Impossible de récupérer l'ancien fichier/);
    } finally { fs.readFileSync = realRead; }
    assert.strictEqual(fs.readFileSync(pdfFile, 'latin1'), '%PDF-1.4\nold', 'old PDF still there');
    assert.strictEqual(w.history.list('CV.pdf').length, 0);
    // a snapshot of an unreadable file says so (it is not « unchanged »)
    fs.readFileSync = function (p, ...a) { if (String(p) === file) offline(); return realRead.call(this, p, ...a); };
    try { assert.throws(() => v.history.snapshotFile('Contrat.docx', file, { reason: 'external' }), /cloud file provider/); } finally { fs.readFileSync = realRead; }
    assert.strictEqual(v.history.snapshotFile('Contrat.docx', path.join(root, 'Absent.docx'), { reason: 'external' }), false, 'no file: nothing to keep');
  }
  // typing: the version replaced in place is deleted only once the new one is written (disk full: it stays)
  {
    const { v, file } = await fresh('hb12');
    const sha = (b) => require('crypto').createHash('sha1').update(b).digest('hex');
    v.writeOffice('Contrat.docx', variant(3), { typing: true });
    const hist = v.history.dir;
    const realWrite = fs.writeFileSync;
    fs.writeFileSync = function (p, ...a) { if (String(p).startsWith(hist) && !/meta[^/\\]*\.json$/.test(String(p))) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); return realWrite.call(this, p, ...a); };
    try { assert.throws(() => v.writeOffice('Contrat.docx', variant(4), { typing: true }), /disk full/); } finally { fs.writeFileSync = realWrite; }
    assert.ok(v.history.list('Contrat.docx').some((x) => x.hash === sha(variant(3))), 'the typing version is still there');
    assert.ok(fs.readFileSync(file).length > 0);
  }
  // several PCs: keeping a state is idempotent
  {
    const sha = (b) => require('crypto').createHash('sha1').update(b).digest('hex');
    // two PCs keep the same state: same name, same bytes, whatever the mtime precision (OneDrive keeps whole seconds)
    const a = await fresh('hb13a');
    const b = await fresh('hb13b');
    fs.utimesSync(a.file, 1764590400.734, 1764590400.734);
    fs.utimesSync(b.file, 1764590400, 1764590400);
    a.v.trackFile('Contrat.docx'); b.v.trackFile('Contrat.docx');
    const folder = (x) => path.join(x.v.history.dir, x.v.history._key('Contrat.docx'));
    const names = (x) => fs.readdirSync(folder(x)).filter((f) => !/^meta.*\.json$/.test(f));
    assert.strictEqual(names(a).length, 1);
    assert.deepStrictEqual(names(a), names(b), 'same name on both PCs');
    assert.ok(fs.readFileSync(path.join(folder(a), names(a)[0])).equals(fs.readFileSync(path.join(folder(b), names(b)[0]))));
    // same content, mtime changed by a fraction of a second: one version
    fs.utimesSync(a.file, 1764590400.2, 1764590400.2);
    assert.strictEqual(a.v.history.snapshotFile('Contrat.docx', a.file, { reason: 'external' }), false);
    assert.strictEqual(a.v.history.list('Contrat.docx').length, 1);
    // a state equal to an older version (not the newest): no new version
    a.v.writeOffice('Contrat.docx', variant(2), { reason: 'ai' });
    assert.strictEqual(a.v.history.list('Contrat.docx').length, 2);
    fs.writeFileSync(a.file, orig);
    assert.strictEqual(a.v.history.snapshotFile('Contrat.docx', a.file, { reason: 'external' }), false, 'already kept');
    assert.strictEqual(a.v.history.list('Contrat.docx').length, 2);
    assert.ok(a.v.history.list('Contrat.docx').some((x) => x.hash === sha(orig)), 'the current state is in the history');
    // restoring an older version adds no copy of it, and the cap never drops the state just replaced
    const c = await fresh('hb13c');
    c.v.trackFile('Contrat.docx');
    for (let i = 0; i < 29; i++) c.v.writeOffice('Contrat.docx', variant(300 + i), { reason: 'ai' });
    assert.strictEqual(c.v.history.list('Contrat.docx').length, 30);
    const oldest = c.v.history.list('Contrat.docx').at(-1);
    assert.strictEqual(oldest.hash, sha(orig));
    c.v.writeOffice('Contrat.docx', fs.readFileSync(c.v.history.getFilePath('Contrat.docx', oldest.ts)), { reason: 'restore' });
    assert.strictEqual(c.v.history.list('Contrat.docx').length, 30, 'restored: no copy');
    c.v.writeOffice('Contrat.docx', variant(400), { typing: true });
    assert.ok(c.v.history.list('Contrat.docx').some((x) => x.hash === sha(orig)), 'the state before the edit is kept');
    // older version names are still read
    const d = await fresh('hb13d');
    const dir = path.join(d.v.history.dir, d.v.history._key('Contrat.docx'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '1764590400123.docx'), variant(500));
    fs.writeFileSync(path.join(dir, '1764590400123-1.docx'), orig);
    const l = d.v.history.list('Contrat.docx');
    assert.strictEqual(l.length, 2);
    assert.ok(l.every((x) => d.v.history.getFilePath('Contrat.docx', x.ts)));
    assert.strictEqual(d.v.history.snapshotFile('Contrat.docx', d.file, { reason: 'external' }), false, 'same bytes as an older-named version');
  }
  // Excel and PowerPoint: the same versions as Word
  {
    const root = fs.mkdtempSync(path.join(scratch, 'hb14-'));
    const ventes = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Ventes.xlsx'));
    const deck = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Deck.pptx'));
    const xFile = path.join(root, 'Ventes.xlsx'), pFile = path.join(root, 'Deck.pptx');
    fs.writeFileSync(xFile, ventes);
    fs.writeFileSync(pFile, deck);
    const v = new Vault(root).scan();
    await wait(v);
    await new Promise((resolve) => { const t = setInterval(() => { if (['Ventes.xlsx', 'Deck.pptx'].every((id) => v.notes.get(id)?.textStatus === 'ok')) { clearInterval(t); resolve(); } }, 20); });
    v.cloud = { isCloudOnly: async () => false };
    // a tracked .xlsx rewritten on the disk outside of Cortex gains an « external » version
    v.trackFile('Ventes.xlsx');
    assert.deepStrictEqual(v.history.list('Ventes.xlsx').map((x) => [x.reason, x.ext]), [['open', 'xlsx']]);
    const changed = Buffer.concat([ventes, Buffer.from('#x')]);
    fs.writeFileSync(xFile, changed);
    assert.strictEqual(await v.snapshotExternal('Ventes.xlsx'), true);
    let l = v.history.list('Ventes.xlsx');
    assert.deepStrictEqual(l.map((x) => x.reason), ['external', 'open']);
    assert.ok(fs.readFileSync(v.history.getFilePath('Ventes.xlsx', l[0].ts)).equals(changed));
    // written by Cortex: the state before is kept
    v.writeOffice('Ventes.xlsx', ventes, { reason: 'ai' });
    assert.ok(fs.readFileSync(xFile).equals(ventes));
    assert.strictEqual(v.history.list('Ventes.xlsx').length, 2, 'the original bytes are already a version');
    const d2 = Buffer.concat([deck, Buffer.from('#p')]);
    v.writeOffice('Deck.pptx', d2, { reason: 'ai' });
    l = v.history.list('Deck.pptx');
    assert.deepStrictEqual(l.map((x) => [x.reason, x.ext]), [['ai', 'pptx'], ['external', 'pptx']]);
    // a .pptx online only is never read
    const w = await fresh('hb14b');
    const cFile = path.join(w.root, 'Cloud.pptx');
    fs.writeFileSync(cFile, deck);
    w.v._loadFile(cFile);
    w.v.notes.get('Cloud.pptx').textStatus = 'cloud';
    w.v.cloud = { isCloudOnly: async () => true };
    const realRead = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function (p, ...a) { if (String(p) === cFile) reads++; return realRead.call(this, p, ...a); };
    try {
      w.v.trackFile('Cloud.pptx');
      assert.strictEqual(await w.v.snapshotExternal('Cloud.pptx'), false);
      assert.throws(() => w.v.writeOffice('Cloud.pptx', d2, { reason: 'ai' }), /en ligne/);
    } finally { fs.readFileSync = realRead; }
    assert.strictEqual(reads, 0, 'online-only file not read');
    assert.strictEqual(w.v.history.list('Cloud.pptx').length, 0);
  }
  console.log('history binary ok');
})().catch((e) => { console.error(e); process.exit(1); });
