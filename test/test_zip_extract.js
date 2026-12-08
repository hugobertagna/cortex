// lib/zip-extract.js: a zip read from the disk, entry by entry, a folder of it extracted elsewhere; names that
// would leave the destination, links and encrypted entries are refused before anything is written.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { listZip, extractZip, safeTarget } = require(repo + '/lib/zip-extract');

// a small zip writer for the test: entries [{ name, data, store, unixMode, flags, declared }] (declared: the size it says)
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makeZip(entries, comment = '') {
  const parts = []; const central = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data || '');
    const body = e.store ? data : zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.flags || 0, 6); local.writeUInt16LE(e.store ? 0 : 8, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(e.declared ?? data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(e.unixMode ? 0x0314 : 20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(e.flags || 0, 8); cen.writeUInt16LE(e.store ? 0 : 8, 10);
    cen.writeUInt32LE(crc32(data), 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(e.declared ?? data.length, 24); cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(((e.unixMode || 0) << 16) >>> 0, 38); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(Buffer.byteLength(comment), 20);
  return Buffer.concat([...parts, cd, end, Buffer.from(comment)]);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'zip-'));
  const big = 'ligne de texte répétée\n'.repeat(20000);
  const zip = path.join(dir, 'a.zip');
  fs.writeFileSync(zip, makeZip([
    { name: 'repo-abc/' },
    { name: 'repo-abc/README.md', data: 'hors du dossier voulu' },
    { name: 'repo-abc/pkg/api.js', data: 'console.log(1)' },
    { name: 'repo-abc/pkg/sub/big.txt', data: big },
    { name: 'repo-abc/pkg/sub/raw.bin', data: Buffer.from([0, 1, 2, 255]), store: true },
    { name: 'repo-abc/pkg/empty.txt', data: '' },
    { name: 'repo-abc/pkg/skip.map', data: 'x' },
  ], 'un commentaire de fin'));
  const fh = await fs.promises.open(zip, 'r');
  const list = await listZip(fh);
  await fh.close();
  assert.deepStrictEqual(list.map((e) => [e.name, e.dir, e.size]).slice(0, 3), [['repo-abc/', true, 0], ['repo-abc/README.md', false, 21], ['repo-abc/pkg/api.js', false, 14]]);

  const dest = path.join(dir, 'out');
  const seen = [];
  const r = await extractZip(zip, dest, { prefix: 'repo-abc/pkg', filter: (rel) => !rel.endsWith('.map'), onProgress: (p) => seen.push(p) });
  assert.deepStrictEqual(r, { files: 4, bytes: 14 + Buffer.byteLength(big) + 4 });
  assert.strictEqual(fs.readFileSync(path.join(dest, 'api.js'), 'utf8'), 'console.log(1)');
  assert.strictEqual(fs.readFileSync(path.join(dest, 'sub', 'big.txt'), 'utf8'), big);
  assert.deepStrictEqual([...fs.readFileSync(path.join(dest, 'sub', 'raw.bin'))], [0, 1, 2, 255]);
  assert.strictEqual(fs.statSync(path.join(dest, 'empty.txt')).size, 0);
  assert.ok(!fs.existsSync(path.join(dest, 'skip.map')) && !fs.existsSync(path.join(dest, 'README.md')), 'only the wanted folder, filtered');
  assert.deepStrictEqual(seen.at(-1), { files: 4, bytes: r.bytes, totalFiles: 4, totalBytes: r.bytes });

  // names that would leave the destination
  for (const bad of ['../evil.txt', 'a/../../evil.txt', '/abs.txt', 'C:/x.txt', 'a\\..\\..\\evil.txt', 'nul\0.txt', 'a/b:stream', 'trailing./x']) assert.strictEqual(safeTarget(dest, bad), null, bad);
  assert.strictEqual(safeTarget(dest, 'a/./b.txt'), path.join(dest, 'a', 'b.txt'));
  const refuse = async (entries, re, opts = {}) => {
    const z = path.join(dir, 'bad.zip');
    fs.writeFileSync(z, makeZip(entries));
    const out = path.join(dir, 'bad-out-' + Math.random().toString(36).slice(2));
    await assert.rejects(extractZip(z, out, opts), re);
    assert.ok(!fs.existsSync(out), 'nothing written');
  };
  await refuse([{ name: 'ok.txt', data: 'a' }, { name: '../evil.txt', data: 'b' }], /Chemin refusé/);
  await refuse([{ name: 'link', data: '/etc/passwd', unixMode: 0o120777 }], /Lien symbolique/);
  await refuse([{ name: 'secret.txt', data: 'x', flags: 1 }], /chiffrée/);
  fs.writeFileSync(path.join(dir, 'not.zip'), 'pas un zip du tout');
  await assert.rejects(extractZip(path.join(dir, 'not.zip'), path.join(dir, 'n')), /pas une archive zip/);
  // cut in the middle of the central directory
  fs.writeFileSync(path.join(dir, 'cut.zip'), fs.readFileSync(zip).subarray(0, 200));
  await assert.rejects(extractZip(path.join(dir, 'cut.zip'), path.join(dir, 'c')), /zip|tronquée|abîmée/);
  // a zip bomb: an entry that inflates past the size it declares is stopped there, a total over the limit refused
  await assert.rejects(extractZip((() => { const z = path.join(dir, 'liar.zip'); fs.writeFileSync(z, makeZip([{ name: 'x.txt', data: Buffer.alloc(8 * 1024 * 1024), declared: 1000 }])); return z; })(), path.join(dir, 'liar-out')), /plus gros que ce que l'archive annonce/);
  assert.ok(!fs.existsSync(path.join(dir, 'liar-out', 'x.txt')) || fs.statSync(path.join(dir, 'liar-out', 'x.txt')).size <= 1024 * 1024, 'stopped early');
  await refuse([{ name: 'a.txt', data: 'abc' }, { name: 'b.txt', data: 'defg' }], /trop volumineuse/, { maxBytes: 5 });
  // a device name of Windows
  await refuse([{ name: 'web/CON.js', data: 'x' }], /Chemin refusé/);
  // stopped by the caller
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(extractZip(zip, path.join(dir, 'stop'), { signal: ctl.signal }), /Annulé/);
  console.log('zip extract: OK');
})().catch((e) => { console.error(e); process.exit(1); });
