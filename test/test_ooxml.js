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
const src = fs.readFileSync(path.join(__dirname, 'fixtures/docs/Contrat.docx'));
// no change = every entry byte-identical
const same = readZip(patchZip(src, new Map()));
assert.deepStrictEqual(same.names, readZip(src).names);
for (const n of readZip(src).names) assert.ok(same.readRaw(n).equals(readZip(src).readRaw(n)), n);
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
assert.strictEqual(escXml('a<b>&"c\'😀'), 'a&lt;b&gt;&amp;&quot;c&apos;😀');
console.log('ooxml tests OK');
