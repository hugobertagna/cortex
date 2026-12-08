// Files built to exhaust the server: a Word document of 1 MB that inflates to gigabytes (zip bomb, lib/ooxml.js), a PDF
// whose stream inflates to gigabytes (PDF bomb, read in the thread of lib/pdf-worker.js). Both are refused within
// limits, the server keeps answering meanwhile, and the refusal is kept on this PC until the file changes (a restart
// does not read them again).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'bombs-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const { readZip, patchZip, isLimitError } = require(repo + '/lib/ooxml');
const docs = require(repo + '/lib/docs');
const pdf = require(repo + '/lib/pdf');
pdf.LIMITS.MEMORY_MB = 256; // the test's bomb is smaller than a real one: so is the limit

// ---------- zip: a few parts, built by hand (sizes as declared, or lying) ----------
function zipOf(parts) { // [{ name, data (Buffer), declared }]
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const out = []; const central = []; let pos = 0;
  for (const p of parts) {
    const nb = Buffer.from(p.name); const packed = zlib.deflateRawSync(p.data, { level: 9 });
    const common = [u16(20), u16(0), u16(8), u16(0), u16(0), u32(0), u32(packed.length), u32(p.declared ?? p.data.length), u16(nb.length), u16(0)];
    const loc = Buffer.concat([u32(0x04034b50), ...common, nb, packed]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(pos), nb]));
    out.push(loc); pos += loc.length;
  }
  const cd = Buffer.concat(central);
  return Buffer.concat([...out, cd, Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(parts.length), u16(parts.length), u32(cd.length), u32(pos), u16(0)])]);
}
const MB = 1024 * 1024;
const ct = Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
const huge = Buffer.alloc(100 * MB, 0x41); // 100 MB of « A »: about 100 KB once deflated
const bombDocx = zipOf([{ name: '[Content_Types].xml', data: ct }, { name: 'word/document.xml', data: huge }]);
const liarDocx = zipOf([{ name: '[Content_Types].xml', data: ct }, { name: 'word/document.xml', data: huge, declared: 2000 }]);
assert.ok(bombDocx.length < 2 * MB);

// one part over 64 MB: refused at once by its declared size, then by what it really gives when it lies
let t = Date.now();
assert.throws(() => readZip(bombDocx).read('word/document.xml'), (e) => isLimitError(e) && /trop volumineux/.test(e.message));
assert.throws(() => readZip(liarDocx).read('word/document.xml'), (e) => isLimitError(e) && /trop volumineux/.test(e.message));
assert.ok(Date.now() - t < 2000, 'refused fast: ' + (Date.now() - t) + ' ms');
// the parts read from one archive, all together
const many = zipOf([1, 2, 3].map((i) => ({ name: `p${i}.xml`, data: Buffer.alloc(600, 0x41) })));
const z = readZip(many, { partMax: 1000, totalMax: 1500 });
assert.strictEqual(z.read('p1.xml').length, 600);
assert.strictEqual(z.read('p2.xml').length, 600);
assert.throws(() => z.read('p3.xml'), isLimitError);
// a normal document still reads, and patchZip keeps working
const contrat = fs.readFileSync(path.join(repo, 'test', 'fixtures', 'docs', 'Contrat.docx'));
assert.ok(docs.extractDoc(path.join(repo, 'test', 'fixtures', 'docs', 'Contrat.docx')).text.length > 50);
assert.ok(readZip(patchZip(contrat, new Map([['x.xml', '<x/>']]))).read('x.xml') === '<x/>');

// ---------- a PDF bomb: one stream of 600 MB of spaces (about 600 KB in the file) ----------
function pdfBomb(mb) {
  const d = zlib.deflateSync(Buffer.alloc(mb * MB, 0x20), { level: 9 });
  let out = Buffer.from('%PDF-1.4\n'); const off = [];
  const add = (b) => { off.push(out.length); out = Buffer.concat([out, b]); };
  add(Buffer.from('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n'));
  add(Buffer.from('2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'));
  add(Buffer.from('3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>endobj\n'));
  add(Buffer.concat([Buffer.from(`4 0 obj<</Length ${d.length}/Filter/FlateDecode>>stream\n`), d, Buffer.from('\nendstream endobj\n')]));
  const x = out.length;
  return Buffer.concat([out, Buffer.from('xref\n0 5\n0000000000 65535 f \n' + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size 5/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`)]);
}
function pdfWith(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

(async () => {
  // a normal PDF: the same text as read on the server's thread
  const okPdf = path.join(base, 'ok.pdf');
  w(okPdf, pdfWith('Facture du plombier 240 euros'));
  const inThread = await pdf.extractPages(okPdf);
  assert.deepStrictEqual(inThread, await pdf.extractPagesHere(okPdf));
  assert.match(inThread.pages[0], /Facture du plombier 240 euros/);

  // the server's thread keeps answering while the bomb is read, and the bomb is refused
  const bombPdf = path.join(base, 'bomb.pdf');
  w(bombPdf, pdfBomb(600));
  let worst = 0; let last = Date.now();
  const beat = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last); last = now; }, 20);
  t = Date.now();
  await assert.rejects(pdf.extractPages(bombPdf), (e) => e.code === 'CORTEX_LIMIT' && /mémoire/.test(e.message));
  clearInterval(beat);
  assert.ok(Date.now() - t < 30000, 'refused in ' + (Date.now() - t) + ' ms');
  assert.ok(worst < 1000, 'the server answered all along: longest pause ' + worst + ' ms');
  // too long: ended too
  pdf.LIMITS.TIME_MS = 1;
  await assert.rejects(pdf.extractPages(okPdf), (e) => e.code === 'CORTEX_LIMIT' && /trop long/.test(e.message));
  pdf.LIMITS.TIME_MS = 120000;
  assert.match((await pdf.extractPages(okPdf)).pages[0], /plombier/, 'the next file is read by a new thread');

  // a mail's attachment or a Google Drive file (in memory)
  await assert.rejects(docs.bufferText(bombDocx, '.docx'), isLimitError);
  await assert.rejects(docs.bufferText(fs.readFileSync(bombPdf), '.pdf', { tmpDir: path.join(base, 'tmp') }), (e) => /trop lourd/.test(e.message));

  // ---------- in the folder of notes: an error kept until the file changes ----------
  const root = path.join(base, 'vault');
  w(path.join(root, 'Accueil.md'), '# Accueil');
  w(path.join(root, 'Piège.docx'), bombDocx);
  w(path.join(root, 'Menteur.docx'), liarDocx);
  w(path.join(root, 'Piège.pdf'), fs.readFileSync(bombPdf));
  w(path.join(root, 'Facture.pdf'), pdfWith('Facture du plombier 240 euros'));
  const { Vault } = require(repo + '/lib/vault');
  const waitQueue = async (v) => { for (let i = 0; i < 600 && (v.pdfWorking || [...v.notes.values()].some((n) => n.textStatus === 'pending')); i++) await new Promise((r) => setTimeout(r, 50)); };
  const v = new Vault(root).scan();
  await waitQueue(v);
  for (const id of ['Piège.docx', 'Menteur.docx', 'Piège.pdf']) {
    const n = v.notes.get(id);
    assert.strictEqual(n.textStatus, 'error', id);
    assert.match(n.textError, /trop/, id + ': ' + n.textError);
  }
  assert.strictEqual(v.notes.get('Facture.pdf').textStatus, 'ok');
  // another start: nothing read again (from the cache of this PC, at once)
  const v2 = new Vault(root).scan();
  for (const id of ['Piège.docx', 'Menteur.docx', 'Piège.pdf']) assert.strictEqual(v2.notes.get(id).textStatus, 'error', 'cached: ' + id);
  assert.ok(!v2.pdfQueue?.length && !v2.pdfWorking, 'nothing queued');
  // the file changes: read again (a real document this time)
  fs.copyFileSync(path.join(repo, 'test', 'fixtures', 'docs', 'Contrat.docx'), path.join(root, 'Piège.docx'));
  const v3 = new Vault(root).scan();
  await waitQueue(v3);
  assert.strictEqual(v3.notes.get('Piège.docx').textStatus, 'ok');

  // ---------- the server: starts with them, keeps answering ----------
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir: root, port: 0, log: () => {} });
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/note?id=${encodeURIComponent('Menteur.docx')}`, { headers: { 'X-Cortex': '1' } });
  const n = await r.json();
  assert.strictEqual(n.textStatus, 'error');
  console.log('bombes zip et PDF refusées OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
