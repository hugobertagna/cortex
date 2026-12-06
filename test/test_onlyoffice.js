// The Excel / PowerPoint editor (ONLYOFFICE, lib/onlyoffice.js): downloaded from a pinned archive and checked
// against a digest (here a small archive from a fake local server, never GitHub), served on its own origin with a
// policy that forbids the network, and the routes of server.js that give and take back the bytes of a file.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const oo = require(repo + '/lib/onlyoffice');
const { startServer } = require(repo + '/server.js');
const { readZip } = require(repo + '/lib/ooxml');

// a small zip writer (deflate, no zip64)
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makeZip(entries) {
  const parts = []; const central = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data || '');
    const body = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc32(data), 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const rejects = async (p, re) => { let err = null; try { await p; } catch (e) { err = e; } assert.ok(err, 'aurait dû échouer'); if (re) assert.match(err.message, re); return err; };
const leftovers = (dir) => fs.readdirSync(dir).filter((n) => /\.part$/.test(n));

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'oo-'));

  // ---------- what is kept of the package ----------
  assert.strictEqual(oo.keep('web-apps/apps/spreadsheeteditor/main/app.js'), true);
  assert.strictEqual(oo.keep('web-apps/apps/presentationeditor/main/index.html'), true);
  assert.strictEqual(oo.keep('sdkjs/cell/sdk-all.js'), true);
  assert.strictEqual(oo.keep('fonts/001'), true);
  assert.strictEqual(oo.keep('web-apps/apps/documenteditor/main/app.js'), false, "l'éditeur Word d'ONLYOFFICE n'est pas gardé");
  assert.strictEqual(oo.keep('web-apps/apps/spreadsheeteditor/mobile/index.html'), false);
  assert.strictEqual(oo.keep('web-apps/apps/presentationeditor/embed/index.html'), false);
  assert.strictEqual(oo.keep('sdkjs/word/sdk-all.js'), false);
  assert.strictEqual(oo.keep('sdkjs/pdf/src/x.js'), false);
  assert.strictEqual(oo.keep('web-apps/apps/spreadsheeteditor/main/resources/help/fr/index.html'), true);
  assert.strictEqual(oo.keep('web-apps/apps/spreadsheeteditor/main/resources/help/de/index.html'), false, "l'aide : français et anglais seulement");
  assert.strictEqual(oo.keep('sdkjs/cell/sdk-all.js.map'), false);
  assert.match(oo.SOURCE.commit, /^[0-9a-f]{40}$/, 'la source est un commit précis');
  assert.match(oo.SOURCE.digest, /^sha256-[0-9a-f]{64}$/, "l'empreinte attendue est inscrite dans le code");
  assert.ok(oo.SOURCE.url.startsWith('https://codeload.github.com/') && oo.SOURCE.url.endsWith(oo.SOURCE.commit));

  // ---------- where a frame may be sent ----------
  for (const ok of ['http://127.0.0.1:4747/host.html', 'http://localhost:5000/', 'about:blank', 'blob:http://127.0.0.1:1/x', 'data:text/html,x', 'chrome-extension://abc/index.html']) assert.strictEqual(oo.localFrameUrl(ok), true, ok);
  for (const no of ['https://example.com/?d=secret', 'http://example.com/', 'http://127.0.0.1.example.com/', 'https://127.0.0.1/', 'ws://example.com/', 'ftp://example.com/x', 'pas une adresse', '']) assert.strictEqual(oo.localFrameUrl(no), false, no);

  // ---------- the policy of the editor's origin ----------
  const csp = oo.policy(['http://127.0.0.1:4747', 'http://localhost:4747']);
  const rule = (name) => (csp.split('; ').find((d) => d.startsWith(name + ' ')) || '').slice(name.length + 1);
  assert.strictEqual(rule('connect-src'), "'self' blob: data:", 'aucune connexion ailleurs que chez lui');
  assert.strictEqual(rule('form-action'), "'none'");
  assert.strictEqual(rule('object-src'), "'none'");
  assert.strictEqual(rule('webrtc'), "'block'");
  assert.strictEqual(rule('frame-ancestors'), "'self' http://127.0.0.1:4747 http://localhost:4747");
  assert.ok(!/https?:\/\/(?!127\.0\.0\.1|localhost)/.test(csp) && !csp.includes('*'), 'aucune adresse extérieure, aucun joker');
  for (const d of ['default-src', 'script-src', 'img-src', 'font-src', 'frame-src', 'worker-src', 'style-src', 'media-src']) assert.ok(rule(d).startsWith("'self'"), d);

  // ---------- the archive: downloaded, filtered, checked, installed ----------
  const PRE = 'repo-0123abcd/public/packages/onlyoffice/9.4.0-develop/';
  const kept = {
    'web-apps/apps/api/documents/api.js': 'window.DocsAPI = {};',
    'web-apps/apps/spreadsheeteditor/main/index.html': '<!doctype html><title>cell</title>',
    'sdkjs/cell/sdk-all-min.js': 'var sdk = 1;'.repeat(2000),
    'fonts/001': 'police',
  };
  const archive = makeZip([
    { name: 'repo-0123abcd/' },
    { name: 'repo-0123abcd/README.md', data: 'hors du paquet' },
    ...Object.entries(kept).map(([name, data]) => ({ name: PRE + name, data })),
    { name: PRE + 'sdkjs/word/sdk-all-min.js', data: 'non gardé' },
    { name: PRE + 'web-apps/apps/documenteditor/main/app.js', data: 'non gardé' },
    { name: PRE + 'sdkjs/cell/sdk-all-min.js.map', data: 'non gardé' },
  ]);
  // the digest expected: computed from the same files laid out by hand
  const ref = path.join(dir, 'ref');
  for (const [name, data] of Object.entries(kept)) { fs.mkdirSync(path.dirname(path.join(ref, name)), { recursive: true }); fs.writeFileSync(path.join(ref, name), data); }
  const good = await oo.treeDigest(ref);
  assert.strictEqual(good.files, 4);
  assert.match(good.digest, /^sha256-[0-9a-f]{64}$/);
  fs.writeFileSync(path.join(ref, 'fonts', '001'), 'Police');
  assert.notStrictEqual((await oo.treeDigest(ref)).digest, good.digest, "un octet changé change l'empreinte");

  let stall = null; // a response left open (the cancel test)
  let hits = 0;
  const fake = http.createServer((req, res) => {
    hits++;
    if (req.url === '/zip') { res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': archive.length }); return res.end(archive); }
    if (req.url === '/moved') { res.writeHead(302, { Location: '/zip' }); return res.end(); }
    if (req.url === '/away') { res.writeHead(302, { Location: 'http://example.invalid/zip' }); return res.end(); }
    if (req.url === '/short') { res.writeHead(200, { 'Content-Length': archive.length }); res.write(archive.subarray(0, 100)); return res.destroy(); }
    if (req.url === '/slow') { res.writeHead(200, { 'Content-Length': archive.length }); res.write(archive.subarray(0, 50)); stall = res; return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  const src = (url, digest = good.digest) => ({ url: base + url, digest, prefix: 'public/packages/onlyoffice/9.4.0-develop' });

  // a wrong digest: nothing is installed, nothing is left behind
  const bad = path.join(dir, 'bad', 'editor');
  const err = await rejects(oo.install({ dir: bad, source: src('/zip', 'sha256-' + '0'.repeat(64)) }), /ne sont pas ceux attendus/);
  assert.strictEqual(err.digest, good.digest, "l'erreur dit ce qui a été reçu");
  assert.ok(!fs.existsSync(bad), 'rien installé');
  assert.deepStrictEqual(leftovers(path.dirname(bad)), [], 'ni archive ni dossier partiel');
  assert.match(oo.status().error, /ne sont pas ceux attendus/);

  // the right one (through a redirect), with its progress
  const inst = path.join(dir, 'ok', 'editor');
  const steps = [];
  const done = await oo.install({ dir: inst, source: src('/moved'), onProgress: (p) => steps.push(p.step) });
  assert.deepStrictEqual(done, good);
  assert.deepStrictEqual([...new Set(steps)], ['download', 'extract', 'verify']);
  for (const [name, data] of Object.entries(kept)) assert.strictEqual(fs.readFileSync(path.join(inst, name), 'utf8'), data);
  assert.ok(!fs.existsSync(path.join(inst, 'sdkjs', 'word')) && !fs.existsSync(path.join(inst, 'web-apps', 'apps', 'documenteditor')), 'ce qui ne sert pas est laissé dans l\'archive');
  assert.ok(!fs.existsSync(path.join(inst, 'sdkjs', 'cell', 'sdk-all-min.js.map')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(inst, 'cortex-installed.json'), 'utf8')).digest, good.digest);
  assert.deepStrictEqual(leftovers(path.dirname(inst)), []);
  assert.strictEqual(oo.status().error, null);
  assert.strictEqual(oo.status().installing, false);

  // a download cut short, a redirect out of this PC in clear text, an address that is not https
  await rejects(oo.install({ dir: path.join(dir, 'cut', 'editor'), source: src('/short') }));
  assert.ok(!fs.existsSync(path.join(dir, 'cut', 'editor')));
  await rejects(oo.install({ dir: path.join(dir, 'away', 'editor'), source: src('/away') }), /refusée/);
  await rejects(oo.download('http://example.invalid/x.zip', path.join(dir, 'x.zip')), /refusée/);
  await rejects(oo.download('ftp://127.0.0.1/x.zip', path.join(dir, 'x.zip')), /refusée/);
  assert.ok(!fs.existsSync(path.join(dir, 'x.zip')));

  // cancelled while downloading: stops, and leaves nothing
  const slow = path.join(dir, 'slow', 'editor');
  const job = oo.install({ dir: slow, source: src('/slow') });
  assert.strictEqual(oo.install({ dir: slow, source: src('/slow') }), job, 'une seule installation à la fois');
  while (!stall) await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(oo.status().installing, true);
  assert.strictEqual(oo.cancel(), true);
  await rejects(job, /Annulé/);
  stall.destroy();
  assert.ok(!fs.existsSync(slow));
  assert.deepStrictEqual(leftovers(path.dirname(slow)), []);
  assert.strictEqual(oo.status().error, null, 'une annulation n\'est pas une erreur');
  assert.strictEqual(oo.cancel(), false);
  fake.close(); fake.closeAllConnections?.();

  // ---------- nothing installed: the server says so, and serves nothing of the package ----------
  delete process.env.CORTEX_ONLYOFFICE_DIR;
  assert.strictEqual(oo.isInstalled(), false);
  assert.ok(oo.installDir().startsWith(process.env.CORTEX_DATA_DIR), "l'éditeur vit dans les données locales, jamais dans le vault");

  // ---------- the editor's own origin ----------
  fs.writeFileSync(path.join(dir, 'ok', 'secret.txt'), 'hors du dossier');
  const built = path.join(dir, 'built');
  fs.mkdirSync(built);
  fs.writeFileSync(path.join(built, 'oo-host.js'), 'console.log("hôte")');
  fs.writeFileSync(path.join(built, 'oo-x2t-worker.js'), 'console.log("worker")');
  const ed0 = await oo.startEditorServer({ allowedParents: ['http://localhost:1'], built });
  const ask = (ed, p, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: ed.port, path: p, method, headers }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c).toString('utf8') })); });
    r.on('error', reject); r.end();
  });
  const PKG = '/packages/onlyoffice/9.4.0-develop/';
  assert.strictEqual((await ask(ed0, PKG + 'web-apps/apps/api/documents/api.js')).status, 404, 'pas installé : rien du paquet');
  assert.strictEqual((await ask(ed0, '/host.html')).status, 200);
  await ed0.close();

  process.env.CORTEX_ONLYOFFICE_DIR = inst;
  assert.strictEqual(oo.isInstalled(), true);
  await rejects(oo.remove(), /fourni de l'extérieur/); // a folder given from outside is never deleted by Cortex
  assert.ok(fs.existsSync(inst));
  const ed = await oo.startEditorServer({ allowedParents: ['http://127.0.0.1:4747', 'http://localhost:4747'], built });
  assert.match(ed.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const host = await ask(ed, '/host.html?parent=http%3A%2F%2Flocalhost%3A4747');
  assert.strictEqual(host.status, 200);
  assert.match(host.headers['content-type'], /text\/html/);
  assert.ok(host.body.includes('data-onlyoffice-container-id="oo"') && host.body.includes('src="/oo-host.js"'));
  assert.strictEqual(host.headers['content-security-policy'], oo.policy(['http://127.0.0.1:4747', 'http://localhost:4747']));
  assert.strictEqual(host.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(host.headers['referrer-policy'], 'no-referrer');
  assert.strictEqual(host.headers['cross-origin-resource-policy'], 'same-origin');
  assert.ok(!host.headers['access-control-allow-origin'], 'aucune autre origine ne lit ses fichiers');
  assert.strictEqual((await ask(ed, '/oo-host.js')).body, 'console.log("hôte")');
  assert.strictEqual((await ask(ed, '/oo-x2t-worker.js')).status, 200);
  const api = await ask(ed, PKG + 'web-apps/apps/api/documents/api.js');
  assert.strictEqual(api.status, 200);
  assert.strictEqual(api.body, kept['web-apps/apps/api/documents/api.js']);
  assert.match(api.headers['content-type'], /javascript/);
  assert.ok(api.headers['content-security-policy'], 'la politique accompagne chaque fichier');
  assert.ok(api.headers.etag && !/max-age/.test(api.headers['cache-control']), 'jamais gardé sans redemander : la politique voyage avec le fichier');
  const again = await ask(ed, PKG + 'web-apps/apps/api/documents/api.js', { headers: { 'If-None-Match': api.headers.etag } });
  assert.strictEqual(again.status, 304);
  assert.ok(again.headers['content-security-policy']);
  assert.strictEqual((await ask(ed, PKG + 'web-apps/apps/api/documents/api.js', { method: 'HEAD' })).body, '');
  // only this address, only reading, only its own folder
  assert.strictEqual((await ask(ed, '/host.html', { headers: { Host: 'evil.example:' + ed.port } })).status, 403, 'un nom pointé sur 127.0.0.1 est refusé');
  assert.strictEqual((await ask(ed, '/host.html', { headers: { Host: 'localhost:' + ed.port } })).status, 403);
  assert.strictEqual((await ask(ed, '/host.html', { method: 'POST' })).status, 405);
  for (const p of [PKG + '../secret.txt', PKG + '..%2Fsecret.txt', PKG + '%2e%2e/secret.txt', PKG + '..%5Csecret.txt', PKG + 'cortex-installed.json', '/secret.txt', '/', '/oo-host.js.map', '/packages/onlyoffice/1.0/web-apps/apps/api/documents/api.js']) {
    const r = await ask(ed, p);
    assert.strictEqual(r.status, 404, p);
    assert.ok(!r.body.includes('hors du dossier') && !r.body.includes('digest'), p);
  }
  assert.strictEqual((await ask(ed, '/%E0%A4%A')).status, 400);
  assert.strictEqual((await ask(ed, PKG + 'sdkjs/word/sdk-all-min.js')).status, 404);
  assert.ok(ed.misses.includes(PKG + 'sdkjs/word/sdk-all-min.js'), 'ce qui manque est noté');
  await ed.close();

  // ---------- the routes of Cortex ----------
  const vault = path.join(dir, 'vault');
  fs.mkdirSync(path.join(vault, 'Docs'), { recursive: true });
  const fx = (n) => fs.readFileSync(path.join(repo, 'test', 'fixtures', 'docs', n));
  fs.writeFileSync(path.join(vault, 'Docs', 'Ventes.xlsx'), fx('Ventes.xlsx'));
  fs.writeFileSync(path.join(vault, 'Docs', 'Deck.pptx'), fx('Deck.pptx'));
  fs.writeFileSync(path.join(vault, 'Docs', 'Contrat.docx'), fx('Contrat.docx'));
  fs.writeFileSync(path.join(vault, 'Docs', 'Stock.ods'), fx('Stock.ods'));
  const srv = await startServer({ vaultDir: vault, port: 0, log: () => {} });
  const J = { 'Content-Type': 'application/json', 'X-Cortex': '1' };
  const get = (p) => fetch(srv.url + p);
  const put = (body) => fetch(srv.url + '/api/office', { method: 'PUT', headers: J, body: JSON.stringify(body) });
  const post = (p) => fetch(srv.url + p, { method: 'POST', headers: J, body: '{}' });
  const read = async (id) => { // its text is read in the background: the file is given once it is
    for (let i = 0; i < 100; i++) { const r = await get('/api/office?id=' + encodeURIComponent(id)); if (r.status !== 409) return r; await r.arrayBuffer(); await new Promise((x) => setTimeout(x, 100)); }
    throw new Error('toujours en lecture : ' + id);
  };

  // the editor: installed, on its own origin, framed by this Cortex only
  const info = await (await get('/api/onlyoffice')).json();
  assert.strictEqual(info.available, true);
  assert.strictEqual(info.installed, true);
  assert.match(info.editorUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notStrictEqual(new URL(info.editorUrl).port, String(srv.port), "une autre origine que celle de Cortex");
  assert.deepStrictEqual([info.source.name, info.source.license], ['onlyoffice-web-comp', 'AGPL-3.0']);
  assert.ok(info.source.page.includes(oo.SOURCE.commit));
  assert.strictEqual((await (await get('/api/onlyoffice')).json()).editorUrl, info.editorUrl, 'un seul serveur, démarré à la première demande');
  const hostPage = await fetch(info.editorUrl + '/host.html');
  assert.strictEqual(hostPage.status, 200);
  assert.ok(hostPage.headers.get('content-security-policy').includes(`frame-ancestors 'self' http://127.0.0.1:${srv.port} http://localhost:${srv.port}`));
  assert.strictEqual((await fetch(info.editorUrl + '/api/notes')).status, 404, "l'origine de l'éditeur ne sert rien de Cortex");
  // installing again does nothing; removing is refused for a folder given from outside; mutations need the header
  assert.strictEqual((await (await post('/api/onlyoffice/install')).json()).installed, true);
  assert.strictEqual((await post('/api/onlyoffice/remove')).status, 400);
  assert.strictEqual((await post('/api/onlyoffice/cancel')).status, 200);
  assert.strictEqual((await fetch(srv.url + '/api/onlyoffice/install', { method: 'POST' })).status, 403);
  // the pages of Cortex only frame this PC
  assert.strictEqual((await get('/')).headers.get('content-security-policy'), "frame-src 'self' blob: data: http://127.0.0.1:*");

  // the bytes of an Excel and of a PowerPoint file
  const x = await read('Docs/Ventes.xlsx');
  assert.strictEqual(x.status, 200);
  assert.strictEqual(x.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const xMtime = Number(x.headers.get('x-mtime'));
  assert.ok(xMtime > 0);
  assert.ok(Buffer.from(await x.arrayBuffer()).equals(fx('Ventes.xlsx')));
  const p = await read('Docs/Deck.pptx');
  assert.strictEqual(p.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.ok(Buffer.from(await p.arrayBuffer()).equals(fx('Deck.pptx')));
  assert.strictEqual((await read('Docs/Contrat.docx')).headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.strictEqual((await get('/api/office?id=' + encodeURIComponent('Docs/Stock.ods'))).status, 404, 'seuls Word, Excel et PowerPoint');
  assert.strictEqual((await get('/api/office?id=' + encodeURIComponent('../Ventes.xlsx'))).status, 404);

  // what the editor gives back is checked before it replaces the file
  const b64 = (buf) => Buffer.from(buf).toString('base64');
  const onDisk = () => fs.readFileSync(path.join(vault, 'Docs', 'Ventes.xlsx'));
  for (const [what, data] of [['pas un zip', Buffer.from('bonjour')], ['un PowerPoint', fx('Deck.pptx')], ['un Word', fx('Contrat.docx')], ['un zip vide', Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)])]]) {
    const r = await put({ id: 'Docs/Ventes.xlsx', data: b64(data), baseMtime: xMtime });
    assert.strictEqual(r.status, 400, what);
    assert.match((await r.json()).error, /n'est pas un Excel valide/);
  }
  assert.strictEqual((await put({ id: 'Docs/Deck.pptx', data: b64(fx('Ventes.xlsx')) })).status, 400);
  assert.strictEqual((await put({ id: 'Docs/Stock.ods', data: b64(fx('Stock.ods')) })).status, 400);
  assert.ok(onDisk().equals(fx('Ventes.xlsx')), 'rien écrit');

  // saved over the file it was read from, the version before kept in the history
  const saved = await put({ id: 'Docs/Ventes.xlsx', data: b64(fx('Budget.xlsx')), baseMtime: xMtime });
  assert.strictEqual(saved.status, 200);
  const { mtime } = await saved.json();
  assert.ok(mtime && mtime !== xMtime);
  assert.ok(onDisk().equals(fx('Budget.xlsx')));
  assert.ok(readZip(onDisk()).names.includes('xl/workbook.xml'));
  const hist = await (await get('/api/history?id=' + encodeURIComponent('Docs/Ventes.xlsx'))).json();
  assert.ok(hist.versions.length >= 2, 'la version d\'avant reste dans l\'historique');
  assert.ok(hist.versions.some((v) => v.size === fx('Ventes.xlsx').length) && hist.versions.some((v) => v.size === fx('Budget.xlsx').length));
  // changed on the disk since the editor read it: nothing is written, the page asks
  const stale = await put({ id: 'Docs/Ventes.xlsx', data: b64(fx('Ventes.xlsx')), baseMtime: xMtime });
  assert.strictEqual(stale.status, 409);
  const conflict = await stale.json();
  assert.strictEqual(conflict.conflict, true);
  assert.ok(onDisk().equals(fx('Budget.xlsx')));
  // « enregistrer ma version »: over the disk's version, which stays in the history
  assert.strictEqual((await put({ id: 'Docs/Ventes.xlsx', data: b64(fx('Ventes.xlsx')), baseMtime: conflict.mtime })).status, 200);
  assert.ok(onDisk().equals(fx('Ventes.xlsx')));
  // a PowerPoint file too
  const pMtime = Number(p.headers.get('x-mtime'));
  assert.strictEqual((await put({ id: 'Docs/Deck.pptx', data: b64(fx('Présentation.pptx')), baseMtime: pMtime })).status, 200);
  assert.ok(fs.readFileSync(path.join(vault, 'Docs', 'Deck.pptx')).equals(fx('Présentation.pptx')));

  srv.close(); srv.server.closeAllConnections?.();
  console.log('onlyoffice : OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
