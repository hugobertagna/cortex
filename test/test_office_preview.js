// The faithful preview of Excel and PowerPoint files: lib/office-preview.js, a cache of PDFs kept per PC, out of the vault.
// The conversion is a fake here (it writes a small PDF and counts its calls): never Office or LibreOffice.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const [repo, scratch] = require('./env').args;
const { PreviewCache, fileKey, previewFile } = require(repo + '/lib/office-preview');

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pdfs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')) : []);

(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'vault-'));
  const file = path.join(vaultDir, 'Ventes 2026.xlsx');
  fs.writeFileSync(file, 'v1');
  let calls = 0;
  const seen = [];
  const convert = async (src, dest) => {
    calls++;
    seen.push({ src, bytes: fs.readFileSync(src, 'utf8') });
    await sleep(30);
    fs.writeFileSync(dest, '%PDF-1.4\n%' + calls + '\n%%EOF');
    return 'libreoffice';
  };

  // the cache lives under CORTEX_DATA_DIR/previews, never under the vault
  const cache = new PreviewCache({ convert });
  assert.strictEqual(cache.dir, path.join(process.env.CORTEX_DATA_DIR, 'previews'));
  assert.ok(!path.resolve(cache.dir).startsWith(path.resolve(vaultDir)));

  // two requests for the same key share one conversion
  const k1 = fileKey(file);
  const st = fs.statSync(file);
  assert.strictEqual(k1, sha1(path.resolve(file) + '|' + st.mtimeMs + '|' + st.size), 'key = sha1(path|mtimeMs|size)');
  const [a, b] = await Promise.all([cache.get(file, k1), cache.get(file, k1)]);
  assert.strictEqual(calls, 1, 'one conversion for two requests');
  assert.strictEqual(a.pdf, b.pdf);
  assert.strictEqual(a.method, 'libreoffice');
  assert.strictEqual(path.dirname(a.pdf), cache.dir, 'the PDF is in the cache folder');
  assert.ok(fs.readFileSync(a.pdf, 'latin1').startsWith('%PDF-'));
  // the converter gets a copy in a temporary folder, removed afterwards; the vault holds nothing new
  assert.notStrictEqual(path.resolve(seen[0].src), path.resolve(file), 'never the original');
  assert.strictEqual(path.basename(seen[0].src), path.basename(file), 'same name (the format follows the extension)');
  assert.strictEqual(seen[0].bytes, 'v1');
  assert.ok(!fs.existsSync(path.dirname(seen[0].src)), 'the temporary folder is removed');
  assert.deepStrictEqual(fs.readdirSync(vaultDir), ['Ventes 2026.xlsx'], 'nothing written in the vault');

  // the same key again: from the cache, with its method; also after a restart (a new cache on the same folder)
  assert.deepStrictEqual(await cache.get(file, k1), a);
  assert.deepStrictEqual(await new PreviewCache({ convert }).get(file, k1), a);
  assert.strictEqual(calls, 1);

  // the file changed: a new key, a new conversion
  fs.writeFileSync(file, 'v2, longer');
  const k2 = fileKey(file);
  assert.notStrictEqual(k2, k1);
  const c2 = await cache.get(file, k2);
  assert.strictEqual(calls, 2);
  assert.notStrictEqual(c2.pdf, a.pdf);
  assert.strictEqual(seen[1].bytes, 'v2, longer');

  // a version of the history: its hash is the key
  const versionHash = sha1('v1');
  await cache.get(file, versionHash);
  assert.strictEqual(calls, 3);
  await cache.get(file, versionHash);
  assert.strictEqual(calls, 3);

  // beyond the caps, the oldest files go
  {
    const dir = path.join(scratch, 'previews-2');
    const small = new PreviewCache({ dir, convert, maxFiles: 2 });
    for (let i = 0; i < 3; i++) { await small.get(file, sha1('k' + i)); await sleep(20); }
    const left = pdfs(dir);
    assert.strictEqual(left.length, 2, left.join(', '));
    assert.ok(!left.some((f) => f.startsWith(sha1('k0'))), 'the oldest went');
    assert.ok(left.some((f) => f.startsWith(sha1('k2'))), 'the newest stays');
    // a preview served again is no longer the oldest
    await small.get(file, sha1('k1'));
    await sleep(20);
    await small.get(file, sha1('k3'));
    const now = pdfs(dir);
    assert.ok(now.some((f) => f.startsWith(sha1('k1'))) && now.some((f) => f.startsWith(sha1('k3'))), now.join(', '));
    // maxBytes: only the newest stays, even when it alone is over the cap
    const tiny = new PreviewCache({ dir: path.join(scratch, 'previews-3'), convert, maxBytes: 1 });
    await tiny.get(file, sha1('t1'));
    await sleep(20);
    const t2 = await tiny.get(file, sha1('t2'));
    assert.deepStrictEqual(pdfs(tiny.dir), [path.basename(t2.pdf)]);
  }

  // a failed conversion: the error, nothing cached, the next request tries again; « noconverter » passes through
  {
    let fail = true;
    const flaky = new PreviewCache({ dir: path.join(scratch, 'previews-4'), convert: async (src, dest) => {
      if (fail) throw Object.assign(new Error('Aucun programme'), { code: 'noconverter' });
      fs.writeFileSync(dest, '%PDF-1.4\n%%EOF'); return 'excel';
    } });
    await assert.rejects(() => flaky.get(file, sha1('f')), (e) => e.code === 'noconverter');
    assert.deepStrictEqual(pdfs(flaky.dir), []);
    fail = false;
    assert.strictEqual((await flaky.get(file, sha1('f'))).method, 'excel');
    // not a PDF: refused, not cached
    const bad = new PreviewCache({ dir: path.join(scratch, 'previews-5'), convert: async (src, dest) => { fs.writeFileSync(dest, 'pas un pdf'); return 'excel'; } });
    await assert.rejects(() => bad.get(file, sha1('b')), /PDF/);
    assert.deepStrictEqual(pdfs(bad.dir), []);
    // a key that is not a hash never makes a path
    await assert.rejects(() => cache.get(file, '../../x'), /clé/i);
  }

  // the file changes while it is converted (Claude, Excel): one more try, and the preview served is the last state
  {
    const dir = path.join(scratch, 'previews-6');
    let n = 0;
    const changing = new PreviewCache({ dir, convert: async (src, dest) => {
      n++;
      if (n === 1) fs.writeFileSync(file, 'v3, written during the conversion');
      fs.writeFileSync(dest, '%PDF-1.4\n%' + fs.readFileSync(src, 'utf8') + '\n%%EOF');
      return 'excel';
    } });
    const got = await previewFile(changing, file);
    assert.strictEqual(n, 2, 'one more conversion');
    assert.ok(path.basename(got.pdf).startsWith(fileKey(file)), 'the key of the file as it is now');
    assert.match(fs.readFileSync(got.pdf, 'utf8'), /v3, written during/);
    // unchanged: no conversion at all
    await previewFile(changing, file);
    assert.strictEqual(n, 2);
    // it keeps changing: a single retry, then the preview obtained
    let m = 0;
    const busy = new PreviewCache({ dir: path.join(scratch, 'previews-7'), convert: async (src, dest) => {
      m++;
      fs.writeFileSync(file, 'changed again ' + 'x'.repeat(m));
      fs.writeFileSync(dest, '%PDF-1.4\n%%EOF');
      return 'excel';
    } });
    const last = await previewFile(busy, file);
    assert.strictEqual(m, 2, 'never more than one retry');
    assert.ok(fs.existsSync(last.pdf));
  }

  console.log('office preview OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
