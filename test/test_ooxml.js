const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { readZip, patchZip, escXml } = require(repo + '/lib/ooxml');
const { extractDoc } = require(repo + '/lib/docs');

const tmpFile = (buf, name) => {
  const dir = fs.mkdtempSync(path.join(scratch, 'ox-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, buf);
  return file;
};
// raw (still compressed) bytes of every entry, read straight from the central directory
const rawParts = (buf) => {
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const out = new Map();
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < buf.readUInt16LE(eocd + 10); k++) {
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const csize = buf.readUInt32LE(p + 20), local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(buf.toString('utf8', p + 46, p + 46 + nlen), buf.subarray(start, start + csize));
    p += 46 + nlen + xlen + clen;
  }
  return out;
};
const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures/docs', n));
const src = fixture('Contrat.docx');
// no change = every entry byte-identical (compressed bytes too), on Word, Excel and PowerPoint files
for (const n of ['Contrat.docx', 'Budget.xlsx', 'Présentation.pptx']) {
  const orig = fixture(n);
  const again = patchZip(orig, new Map());
  const a = rawParts(orig), b = rawParts(again);
  assert.deepStrictEqual([...b.keys()], [...a.keys()], n);
  for (const [name, data] of a) {
    assert.ok(b.get(name).equals(data), n + ' ' + name);
    assert.ok(readZip(again).readRaw(name).equals(readZip(orig).readRaw(name)), n + ' ' + name);
  }
}
// one part changed, the others untouched, text re-read by extractDoc
const xml = readZip(src).read('word/document.xml').replace('Lyon', 'Lyon &amp; Villeurbanne');
const out = patchZip(src, new Map([['word/document.xml', xml]]));
assert.strictEqual(readZip(out).read('word/document.xml'), xml);
assert.ok(readZip(out).readRaw('[Content_Types].xml').equals(readZip(src).readRaw('[Content_Types].xml')));
// written to disk, extractDoc reads it
assert.match(extractDoc(tmpFile(out, 'x.docx')).text, /Lyon & Villeurbanne/);
// add a part, remove a part, binary content
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 1]);
const gone = readZip(src).names.find((n) => n !== 'word/document.xml' && n !== '[Content_Types].xml');
const out2 = readZip(patchZip(src, new Map([['word/media/new.png', png], [gone, null]])));
assert.ok(out2.readRaw('word/media/new.png').equals(png));
assert.ok(!out2.names.includes(gone));
assert.strictEqual(out2.read('nope'), null);
// a damaged central directory is refused, never rewritten partially
const broken = Buffer.from(src);
let eocd = broken.length - 22;
while (broken.readUInt32LE(eocd) !== 0x06054b50) eocd--;
const second = broken.readUInt32LE(eocd + 16) + 46 + broken.readUInt16LE(broken.readUInt32LE(eocd + 16) + 28)
  + broken.readUInt16LE(broken.readUInt32LE(eocd + 16) + 30) + broken.readUInt16LE(broken.readUInt32LE(eocd + 16) + 32);
broken.writeUInt32LE(0, second);
assert.throws(() => patchZip(broken, new Map()), /abîmée/);
assert.throws(() => readZip(broken), /abîmée/);
// a record whose name runs past the directory, or whose data points past it, is refused too
const records = (buf) => {
  let e = buf.length - 22;
  while (buf.readUInt32LE(e) !== 0x06054b50) e--;
  const out = [];
  let p = buf.readUInt32LE(e + 16);
  for (let k = 0; k < buf.readUInt16LE(e + 10); k++) {
    out.push(p);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
};
const last = records(src).pop();
const longName = Buffer.from(src);
longName.writeUInt16LE(5000, last + 28);
assert.throws(() => readZip(longName), /abîmée/);
assert.throws(() => patchZip(longName, new Map()), /abîmée/);
const bigData = Buffer.from(src);
bigData.writeUInt32LE(src.length, records(src)[0] + 20);
assert.throws(() => readZip(bigData), /abîmée/);
assert.throws(() => patchZip(bigData, new Map()), /abîmée/);
// the archive comment goes through patchZip
const note = Buffer.from('commentaire');
const withNote = Buffer.concat([src.subarray(0, src.length - 2), Buffer.from([note.length, 0]), note]);
assert.ok(readZip(withNote).names.length > 0);
const kept = patchZip(withNote, new Map([['word/document.xml', xml]]));
assert.ok(kept.subarray(kept.length - note.length).equals(note));
assert.strictEqual(readZip(kept).read('word/document.xml'), xml);
assert.strictEqual(escXml('a<b>&"c\'😀'), 'a&lt;b&gt;&amp;&quot;c&apos;😀');
console.log('ooxml tests OK');
