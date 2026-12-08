// Text recognition (lib/ocr.js): the language data downloaded from a fake server and checked (a wrong digest leaves
// nothing behind, cancel, remove), the pictures of a scanned PDF read back through pdf.js, the network closed in the
// recognition threads, the routes refused to the assistant, the pass one file at a time with its progress, never on a
// file online only without a click, the text kept by content outside the notes folder (a renamed file keeps it), and
// that text in the search and in what the assistant reads. The engine is a fake here: no language data needed.
// CORTEX_TEST_OCR=1 with CORTEX_OCR_DIR = a folder holding fra.traineddata and eng.traineddata also runs the real
// Tesseract on a generated picture and a generated scanned PDF.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { Worker } = require('worker_threads');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'ocr-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_OCR_DELAY_MS = '600000'; // the pass is started by the test (settings), never by the clock
const REAL_DIR = process.env.CORTEX_OCR_DIR; // the real languages, for the opt-in test only
delete process.env.CORTEX_OCR_DIR;
const ocr = require(repo + '/lib/ocr');
const { pdfPageImages, imageFile } = require(repo + '/lib/ocr-images');
const sharp = require('sharp');

const rejects = async (p, re) => { let err = null; try { await p; } catch (e) { err = e; } assert.ok(err, 'aurait dû échouer'); if (re) assert.match(err.message, re); return err; };
const wait = async (cond, what, ms = 8000) => { const t0 = Date.now(); while (!(await cond())) { if (Date.now() - t0 > ms) throw new Error('trop long : ' + what); await new Promise((r) => setTimeout(r, 40)); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---------- generated pictures and PDFs ----------
const svg = (lines, w = 1400, h = 500) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="white"/>${lines.map((t, i) => `<text x="50" y="${130 + i * 110}" font-family="DejaVu Sans, Arial, sans-serif" font-size="54" fill="black">${t}</text>`).join('')}</svg>`);
// a PDF written by hand: each page is either { text } (Helvetica, real text) or { jpeg, width, height } (a scan)
function makePdf(pages) {
  const objs = [];
  const add = (o) => { objs.push(o); return objs.length; };
  const catalog = add(null); const tree = add(null); const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  for (const p of pages) {
    let content; let res;
    if (p.text) {
      content = Buffer.from(`BT /F1 18 Tf 60 700 Td (${p.text}) Tj ET`);
      res = `<< /Font << /F1 ${font} 0 R >> >>`;
    } else {
      const img = add({ dict: `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, stream: p.jpeg });
      content = Buffer.from(`q 595 0 0 ${Math.round(595 * p.height / p.width)} 0 100 cm /Im0 Do Q`);
      res = `<< /XObject << /Im0 ${img} 0 R >> >>`;
    }
    const c = add({ dict: `<< /Length ${content.length} >>`, stream: content });
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 595 842] /Resources ${res} /Contents ${c} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let len = parts[0].length;
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(len);
    const b = typeof o === 'string' ? Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`) : Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${o.dict}\nstream\n`), o.stream, Buffer.from('\nendstream\nendobj\n')]);
    parts.push(b); len += b.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const scanPage = async (lines) => ({ jpeg: await sharp(svg(lines, 1240, 700)).jpeg({ quality: 90 }).toBuffer(), width: 1240, height: 700 });

// the files of the notes folder and of a plugged folder, outside the vault
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

(async () => {
  // ---------- what is pinned ----------
  assert.match(ocr.SOURCE.commit, /^[0-9a-f]{40}$/, 'un commit précis');
  for (const [lang, f] of Object.entries(ocr.SOURCE.files)) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/, lang);
    assert.ok(f.bytes > 500000, lang);
  }
  assert.deepStrictEqual(Object.keys(ocr.SOURCE.files), ['fra', 'eng']);
  assert.ok(ocr.baseUrl().startsWith('https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/' + ocr.SOURCE.commit));
  assert.deepStrictEqual(ocr.blankPages(['Un vrai texte de page, assez long pour compter.', '', '  12  ', 'ok']), [2, 3, 4], 'une page sans lettres (ou presque) attend la reconnaissance');

  // ---------- the network is closed in the recognition threads ----------
  const probe = await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { parentPort } = require('worker_threads');
      const allowed = ${JSON.stringify(path.join(repo, 'lib', 'ocr-tess-worker.js'))};
      require(${JSON.stringify(repo + '/lib/ocr-guard')}).noNetwork({ workers: [allowed] });
      const cb = (f) => new Promise((resolve, reject) => { try { f((e) => (e ? reject(e) : resolve())); } catch (e) { reject(e); } });
      const dns = require('dns');
      const tries = { fetch: () => fetch('https://example.com/'), http: () => require('http').get('http://example.com/'), https: () => require('https').request('https://example.com/'),
        net: () => require('net').connect(80, 'example.com'), socket: () => new (require('net').Socket)().connect(80, '127.0.0.1'),
        tls: () => require('tls').connect(443, 'example.com'), http2: () => require('http2').connect('https://example.com'),
        udp: () => require('dgram').createSocket('udp4'), dnsLookup: () => cb((done) => dns.lookup('example.com', done)), dnsResolve: () => cb((done) => dns.resolve4('example.com', done)),
        dnsResolveAny: () => cb((done) => dns.resolveAny('example.com', done)), dnsReverse: () => cb((done) => dns.reverse('1.1.1.1', done)),
        dnsResolver: () => cb((done) => new dns.Resolver().resolve4('example.com', done)), dnsPromises: () => dns.promises.lookup('example.com'),
        dnsPromisesResolve: () => dns.promises.resolveTxt('example.com'), dnsPromisesResolver: () => new dns.promises.Resolver().resolve4('example.com'),
        spawn: () => require('child_process').spawn('curl', ['https://example.com/']), execSync: () => require('child_process').execSync('curl https://example.com/'),
        fork: () => require('child_process').fork(__filename), workerEval: () => new (require('worker_threads').Worker)('fetch("https://example.com/")', { eval: true }),
        workerOther: () => { const { Worker } = require('worker_threads'); return new Worker(${JSON.stringify(path.join(repo, 'lib', 'ocr-worker.js'))}); } };
      (async () => { const out = {}; for (const [k, f] of Object.entries(tries)) { try { await f(); out[k] = 'parti'; } catch (e) { out[k] = e.message; } }
        // the thread of Tesseract (it closes the network itself) is still allowed
        try { const w = new (require('worker_threads').Worker)(allowed); out.tessThread = 'ok'; await w.terminate(); } catch (e) { out.tessThread = e.message; }
        parentPort.postMessage(out); })();
    `, { eval: true });
    w.once('message', (m) => { w.terminate(); resolve(m); });
    w.once('error', reject);
  });
  assert.strictEqual(probe.tessThread, 'ok', 'the Tesseract thread may start');
  delete probe.tessThread;
  assert.strictEqual(Object.keys(probe).length, 21);
  for (const [k, v] of Object.entries(probe)) assert.match(v, /Pas de réseau/, 'réseau fermé : ' + k);
  assert.match(fs.readFileSync(path.join(repo, 'lib', 'ocr-worker.js'), 'utf8'), /noNetwork\(\{ workers: \[path\.join\(__dirname, 'ocr-tess-worker\.js'\)\] \}\)/, 'the recognition thread may only start Tesseract\'s');
  const tessThread = fs.readFileSync(path.join(repo, 'lib', 'ocr-tess-worker.js'), 'utf8');
  assert.ok(tessThread.indexOf('noNetwork()') < tessThread.indexOf('require(script)'), 'le thread de Tesseract ferme le réseau avant de charger tesseract.js');
  const workerSrc = fs.readFileSync(path.join(repo, 'lib', 'ocr-worker.js'), 'utf8');
  assert.match(workerSrc, /langPath, /, 'les langues viennent du dossier installé');
  assert.match(workerSrc, /cacheMethod: 'none'/, 'rien écrit à côté du programme');

  // ---------- the pictures of a scanned PDF, through pdf.js ----------
  const scanned = makePdf([{ text: 'Sommaire du dossier de rentree scolaire, page ecrite avec du vrai texte' }, await scanPage(['Compte rendu du conseil']), await scanPage(['Deuxieme page du scan'])]);
  const pdfFile = path.join(base, 'mixte.pdf');
  fs.writeFileSync(pdfFile, scanned);
  const { pages: own } = await require(repo + '/lib/pdf').extractPages(pdfFile);
  assert.deepStrictEqual(ocr.blankPages(own), [2, 3], 'la page écrite a son texte, les deux scans non');
  const got = [];
  for await (const p of pdfPageImages(pdfFile, [2, 3])) got.push(p);
  assert.deepStrictEqual(got.map((p) => p.page), [2, 3]);
  for (const p of got) {
    assert.strictEqual(p.pngs.length, 1, 'une image par page scannée');
    const meta = await sharp(p.pngs[0]).metadata();
    assert.strictEqual(meta.format, 'png');
    assert.strictEqual(meta.channels, 1, 'en gris');
    assert.strictEqual(meta.width, 2480, 'une petite image est agrandie deux fois');
  }
  // a phone photo turned by its EXIF: made upright; an icon: nothing to read
  const photo = path.join(base, 'photo.jpg');
  await sharp(svg(['Photo du tableau'], 1600, 900)).withMetadata({ orientation: 6 }).jpeg().toFile(photo);
  const upright = await sharp(await imageFile(photo)).metadata();
  assert.deepStrictEqual([upright.width, upright.height], [900, 1600], 'tournée selon son EXIF');
  const icon = path.join(base, 'icone.png');
  await sharp(svg(['x'], 64, 64)).png().toFile(icon);
  assert.strictEqual(await imageFile(icon), null, 'une icône : rien à lire');

  // ---------- the download: a fake server, never GitHub ----------
  const fakeFiles = { fra: crypto.randomBytes(ocr.SOURCE.files.fra.bytes), eng: crypto.randomBytes(ocr.SOURCE.files.eng.bytes) };
  const files = { fra: { bytes: fakeFiles.fra.length, sha256: sha(fakeFiles.fra) }, eng: { bytes: fakeFiles.eng.length, sha256: sha(fakeFiles.eng) } };
  let stall = null;
  const asked = [];
  const fake = http.createServer((req, res) => {
    asked.push(req.url);
    const m = /^\/(good|slow)\/(fra|eng)\.traineddata$/.exec(req.url);
    if (!m) { res.writeHead(404); return res.end(); }
    const buf = fakeFiles[m[2]];
    res.writeHead(200, { 'Content-Length': buf.length });
    if (m[1] === 'slow') { res.write(buf.subarray(0, 1000)); stall = res; return; }
    res.end(buf);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fake.address().port}`;
  const home = path.join(process.env.CORTEX_DATA_DIR, 'ocr');
  const leftovers = () => (fs.existsSync(home) ? fs.readdirSync(home).filter((n) => /tessdata|\.part$/.test(n)) : []);

  // a wrong digest: refused, nothing left behind
  const bad = await rejects(ocr.install({ base: url + '/good', files: { ...files, eng: { ...files.eng, sha256: '0'.repeat(64) } } }), /ne sont pas ceux attendus/);
  assert.strictEqual(bad.digest, files.eng.sha256, "l'erreur dit ce qui a été reçu");
  assert.deepStrictEqual(leftovers(), [], 'rien installé, aucun reste');
  assert.strictEqual(ocr.isInstalled(), false);
  // the real digests against files that are not the real ones (the route, CORTEX_OCR_BASE): refused too
  await rejects(ocr.install({ base: url + '/good' }), /ne sont pas ceux attendus/);
  assert.deepStrictEqual(leftovers(), []);
  // an address that is neither https nor this PC: refused before anything is asked
  await rejects(ocr.install({ base: 'http://example.com/x', files }), /Adresse de téléchargement refusée/);
  // cancel while it downloads
  const slow = ocr.install({ base: url + '/slow', files });
  await wait(() => stall, 'le téléchargement commence');
  assert.strictEqual(ocr.cancel(), true);
  await rejects(slow, /Annulé/);
  stall.destroy();
  assert.deepStrictEqual(leftovers(), [], "annulé : rien n'est resté");
  // the right files: installed where the app looks for them
  await ocr.install({ base: url + '/good', files });
  assert.strictEqual(ocr.isInstalled(), true);
  assert.deepStrictEqual(fs.readdirSync(ocr.installDir()).sort(), ['cortex-installed.json', 'eng.traineddata', 'fra.traineddata']);
  assert.ok(ocr.installDir().startsWith(home + path.sep), 'dans les données locales, jamais dans le dossier de notes');
  assert.ok(asked.every((u) => u.endsWith('.traineddata')));

  // ---------- a notes folder, a plugged folder, and the fake engine ----------
  const root = path.join(base, 'vault');
  const plugged = path.join(base, 'Branché');
  for (const d of [root, path.join(root, 'Cours'), path.join(root, 'Photos'), plugged]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, 'Bienvenue.md'), '# Bienvenue\n');
  fs.writeFileSync(path.join(root, 'Cours', 'scan.pdf'), scanned);
  await sharp(svg(['Révisions : théorème de Pythagore'])).jpeg().toFile(path.join(root, 'Photos', 'tableau.jpg'));
  await sharp(svg([''])).png().toFile(path.join(root, 'Photos', 'chat.png'));
  await sharp(svg(['Plan du stage'])).png().toFile(path.join(plugged, 'en-ligne.png'));
  await sharp(svg(['Facture'])).webp().toFile(path.join(plugged, 'facture.webp'));
  fs.writeFileSync(path.join(root, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Branché', path: plugged }] })); require('./env').trustMounts(root);

  const TEXT = {
    'tableau.jpg': 'Révisions : théorème de Pythagore, exercice 4',
    'chat.png': '',
    'en-ligne.png': 'Plan du stage chez Dupont',
    'facture.webp': 'Facture numéro 2026-117 électricité',
    'scan.pdf': { 2: 'Compte rendu du conseil de classe du deuxième trimestre', 3: 'Moyenne générale et appréciations' },
  };
  const calls = [];
  let busy = 0; let most = 0; let hold = null;
  ocr.setEngine({
    async recognize(job, { onProgress }) {
      busy++; most = Math.max(most, busy);
      calls.push(path.basename(job.file));
      try {
        if (hold) await hold.promise;
        const t = TEXT[path.basename(job.file)];
        if (job.kind === 'pdf') {
          const pages = {};
          for (const [i, n] of job.pages.entries()) { await new Promise((r) => setTimeout(r, 30)); pages[n] = t[n] || ''; onProgress?.({ done: i + 1, total: job.pages.length }); }
          return { pages };
        }
        return { text: t ?? '' };
      } finally { busy--; }
    },
    stop() {},
  });

  const { startServer } = require(repo + '/server.js');
  const srv = await startServer({ vaultDir: root, port: 0, log: () => {} });
  const vault = srv.vault;
  // the plugged picture is « en ligne uniquement » (OneDrive): only the attributes are asked, as on Windows
  const online = path.join(plugged, 'en-ligne.png');
  vault.cloud = { isCloudOnly: async (f) => f === online, allow() {}, wrote() {}, moved() {} };
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  // the live events of the page
  const events = [];
  const ctl = new AbortController();
  (async () => {
    try {
      const r = await fetch(srv.url + '/api/events', { signal: ctl.signal });
      const reader = r.body.getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString('utf8');
        for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 2); if (line.startsWith('data: ')) { const e = JSON.parse(line.slice(6)); if (e.type === 'ocr') events.push(e); } }
      }
    } catch { /* closed */ }
  })();
  const status = async () => (await call('GET', '/api/ocr')).body;
  const idle = () => wait(async () => { const s = await status(); return !s.working && !s.current; }, 'la reconnaissance a fini', 15000);

  try {
    await wait(() => vault.notes.get('Cours/scan.pdf')?.textStatus === 'ok', 'le texte du PDF est lu');
    const scan = vault.notes.get('Cours/scan.pdf');
    assert.deepStrictEqual(ocr.blankPages(scan.pages), [2, 3]);
    assert.ok(!vault.notes.has('Photos/tableau.jpg'), "une image n'est pas une note avant d'avoir son texte");
    assert.ok(vault.ocrImages.has(path.join(root, 'Photos', 'tableau.jpg')) && vault.ocrImages.has(online), 'les images attendent la reconnaissance');
    assert.deepStrictEqual(calls, [], 'rien au démarrage');

    // ---------- the routes: the assistant changes nothing ----------
    for (const [p, body] of [['/api/ocr/install', {}], ['/api/ocr/cancel', {}], ['/api/ocr/remove', {}], ['/api/ocr/settings', { auto: false }], ['/api/ocr/recognize', { id: 'Cours/scan.pdf' }]]) {
      const r = await call('POST', p, body, { 'X-Cortex-Chat': 'c1' });
      assert.strictEqual(r.status, 403, p);
    }
    assert.strictEqual(ocr.settings().auto, true, "le réglage n'a pas bougé");
    assert.strictEqual(ocr.isInstalled(), true, "rien n'a été retiré");
    const st0 = await status();
    assert.strictEqual(st0.installed, true);
    assert.strictEqual(st0.source.name, 'tessdata_fast');
    assert.strictEqual((await call('POST', '/api/ocr/recognize', {})).status, 400);
    assert.strictEqual((await call('POST', '/api/ocr/recognize', { id: 'Bienvenue' })).status, 404, "une note n'a rien à reconnaître");
    assert.strictEqual((await call('POST', '/api/ocr/recognize', { id: '../dehors.png' })).status, 404);

    // ---------- the pass: one file at a time, never the file online only ----------
    hold = {}; hold.promise = new Promise((r) => { hold.release = r; });
    assert.strictEqual((await call('POST', '/api/ocr/settings', { auto: true })).status, 200);
    await wait(() => calls.length === 1, 'un premier fichier est lu');
    // the user's click on another file: it comes next, before what the pass has left
    const first = calls[0];
    const next = first === 'facture.webp' ? 'Photos/tableau.jpg' : '@Branché/facture.webp';
    assert.strictEqual((await call('POST', '/api/ocr/recognize', { id: next })).body.queued, true);
    hold.release(); hold = null;
    await wait(() => calls.length >= 2, 'le fichier demandé');
    assert.strictEqual(calls[1], path.basename(next), 'le fichier demandé passe en premier');
    await idle();
    assert.strictEqual(most, 1, 'un seul fichier à la fois');
    assert.deepStrictEqual([...calls].sort(), ['chat.png', 'facture.webp', 'scan.pdf', 'tableau.jpg'], 'le fichier en ligne uniquement n\'est pas lu');
    assert.ok(!ocr.store.known(online, fs.statSync(online)), "le fichier en ligne n'a même pas été lu pour son empreinte");
    const after = await status();
    assert.strictEqual(after.skippedCloud, 1);
    assert.strictEqual(after.waiting, 0);
    // the progress, page by page, in the live events
    assert.ok(events.some((e) => e.current?.kind === 'pdf' && e.current.total === 2), 'la page voit la progression du PDF');
    assert.ok(events.some((e) => e.working) && !events[events.length - 1].working, 'puis la fin');

    // ---------- the text in the brain ----------
    const pic = vault.notes.get('Photos/tableau.jpg');
    assert.ok(pic && pic.kind === 'doc' && pic.docType === 'jpg' && pic.ocr.image, "l'image est devenue un fichier du cerveau");
    assert.ok(!vault.notes.has('Photos/chat.png'), 'une image sans texte reste dehors');
    assert.ok(vault.notes.has('@Branché/facture.webp'), "l'image d'un dossier branché aussi");
    assert.deepStrictEqual(vault.notes.get('Cours/scan.pdf').ocr.pages, [2, 3]);
    const find = (q) => vault.search(q).map((r) => r.id);
    assert.ok(find('Pythagore').includes('Photos/tableau.jpg'), "la recherche trouve le texte de l'image");
    assert.ok(find('conseil de classe').includes('Cours/scan.pdf'), 'et celui des pages scannées');
    assert.match(vault.search('Pythagore')[0].recognized, /peut contenir des erreurs/, "l'assistant sait que c'est du texte reconnu");
    // what the assistant reads (both engines and the MCP server use these views)
    const pv = vault.pdfView(vault.notes.get('Cours/scan.pdf'), {});
    assert.match(pv.content, /--- page 1 ---\nSommaire/);
    assert.match(pv.content, /--- page 2 \(texte reconnu, peut contenir des erreurs\) ---\nCompte rendu du conseil/);
    assert.deepStrictEqual(pv.recognized, [2, 3]);
    assert.match(pv.note, /Pages 2, 3 : texte reconnu sur ce PC/);
    const dv = vault.docView(pic, {});
    assert.strictEqual(dv.content, TEXT['tableau.jpg']);
    assert.match(dv.note, /texte reconnu sur ce PC.*peut contenir des erreurs/);
    // the page: the view of the PDF and of the picture
    const notePdf = (await call('GET', '/api/note?id=' + encodeURIComponent('Cours/scan.pdf'))).body;
    assert.deepStrictEqual(notePdf.ocr.pages, [2, 3]);
    const notePic = (await call('GET', '/api/note?id=' + encodeURIComponent('Photos/tableau.jpg'))).body;
    assert.strictEqual(notePic.typeLabel, 'Image');
    assert.strictEqual(notePic.content, TEXT['tableau.jpg']);
    const img = await fetch(srv.url + notePic.fileUrl);
    assert.strictEqual(img.headers.get('content-type'), 'image/jpeg');
    // a picture is not edited as a note
    assert.throws(() => vault.write('Photos/tableau.jpg', 'x'), /image ne se modifie pas/);

    // ---------- the text stays on this PC, outside the notes folder ----------
    const inVault = walk(root).filter((f) => !f.includes(path.sep + '.trash' + path.sep));
    for (const f of inVault) {
      const t = fs.readFileSync(f).toString('latin1');
      assert.ok(!/Pythagore|conseil de classe|Facture num/.test(t), 'aucun texte reconnu dans le dossier de notes : ' + path.relative(root, f));
    }
    assert.ok(!inVault.some((f) => /ocr/i.test(path.relative(root, f))), 'aucun fichier de reconnaissance dans le dossier de notes');
    srv.close();
    ocr.store.flush();
    const textDir = path.join(home, 'text');
    const stored = fs.readdirSync(textDir);
    assert.ok(stored.length >= 4 && stored.every((n) => /^[0-9a-f]{64}\.json$/.test(n)), "rangé par l'empreinte du contenu");
    assert.ok(stored.includes(sha(fs.readFileSync(path.join(root, 'Photos', 'tableau.jpg'))) + '.json'));
    const brain = walk(path.join(root, '_brain')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    assert.ok(!/tableau\.jpg|facture\.webp/.test(brain), "l'index du cerveau écrit dans le dossier de notes reste le même d'un PC à l'autre");

    // ---------- another process (the MCP server) finds the text without recognizing anything ----------
    const { Vault } = require(repo + '/lib/vault');
    const other = new Vault(root).scan();
    await wait(() => other.notes.get('Cours/scan.pdf')?.textStatus === 'ok', 'le PDF dans une autre vue');
    assert.deepStrictEqual(other.notes.get('Cours/scan.pdf').ocr?.pages, [2, 3]);
    assert.ok(other.notes.get('Photos/tableau.jpg')?.ocr?.image);
    assert.ok(other.search('Pythagore').length, 'trouvé sans relancer la reconnaissance');

    // ---------- renamed or moved: the same content keeps its text ----------
    process.env.CORTEX_OCR_DELAY_MS = '200'; // the pass starts by itself, after startup (30 s in the app)
    const srv2 = await startServer({ vaultDir: root, port: 0, log: () => {} });
    srv2.vault.cloud = vault.cloud;
    const call2 = async (method, p, body) => (await fetch(srv2.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
    try {
      assert.ok(srv2.vault.notes.get('Photos/tableau.jpg')?.ocr?.image, 'au redémarrage : connu sans relire le fichier');
      const before = calls.length;
      fs.mkdirSync(path.join(root, 'Archives'));
      fs.renameSync(path.join(root, 'Photos', 'tableau.jpg'), path.join(root, 'Archives', 'tableau renommé.jpg'));
      await wait(() => srv2.vault.notes.get('Archives/tableau renommé.jpg')?.ocr?.image, 'retrouvé sous son nouveau nom');
      assert.ok(!srv2.vault.notes.has('Photos/tableau.jpg'));
      assert.strictEqual(calls.length, before, 'rien reconnu une deuxième fois');
      assert.ok(srv2.vault.search('Pythagore').some((r) => r.id === 'Archives/tableau renommé.jpg'));

      // ---------- turned off: nothing new is read; a click still is ----------
      await call2('POST', '/api/ocr/settings', { auto: false });
      assert.strictEqual(ocr.settings().auto, false);
      await sharp(svg(['Nouvelle photo'])).png().toFile(path.join(root, 'Photos', 'nouvelle.png'));
      await wait(() => srv2.vault.ocrImages.has(path.join(root, 'Photos', 'nouvelle.png')), 'la nouvelle image est vue');
      await new Promise((r) => setTimeout(r, 1200));
      assert.strictEqual(calls.length, before, 'pas de reconnaissance automatique');
      // the file online only, asked by the user: read (Windows downloads it, the user asked for that file)
      TEXT['nouvelle.png'] = 'Nouvelle photo du tableau';
      assert.strictEqual((await call2('POST', '/api/ocr/recognize', { id: '@Branché/en-ligne.png' })).queued, true);
      await wait(() => srv2.vault.notes.has('@Branché/en-ligne.png'), 'le fichier demandé est lu');
      assert.strictEqual(calls[calls.length - 1], 'en-ligne.png');
      assert.ok(!srv2.vault.notes.has('Photos/nouvelle.png'), 'le reste attend que la reconnaissance soit rallumée');

      // ---------- removed: the languages go, the text already recognized stays ----------
      const rm = await call2('POST', '/api/ocr/remove', {});
      assert.strictEqual(rm.installed, false);
      assert.deepStrictEqual(leftovers(), []);
      assert.ok(fs.readdirSync(textDir).length >= 5, 'le texte reconnu reste');
      const refused = await fetch(srv2.url + '/api/ocr/recognize', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'Photos/nouvelle.png' }) });
      assert.strictEqual(refused.status, 409, 'plus installée : rien à reconnaître');
    } finally {
      srv2.close(); srv2.server.closeAllConnections?.();
    }
  } finally {
    ctl.abort();
    srv.close(); srv.server.closeAllConnections?.();
    fake.close(); fake.closeAllConnections?.();
  }

  // ---------- the real Tesseract (opt-in: CORTEX_TEST_OCR=1, CORTEX_OCR_DIR = the languages) ----------
  if (process.env.CORTEX_TEST_OCR === '1' && REAL_DIR) {
    process.env.CORTEX_OCR_DIR = REAL_DIR;
    ocr.setEngine(null);
    assert.strictEqual(ocr.isInstalled(), true, 'fra.traineddata et eng.traineddata dans CORTEX_OCR_DIR');
    // the main thread too: nothing goes out while it reads (the threads have their own lock, lib/ocr-guard.js)
    const out = [];
    const net = require('net');
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (!/^(localhost|127\.0\.0\.1)$/.test(String(o?.host || ''))) out.push(o); return connect.apply(this, a); };
    const t0 = Date.now();
    const image = path.join(base, 'tableau-reel.png');
    await sharp(svg(['Réunion de l\'équipe : jeudi à 14 h', 'Préparer le contrôle de géographie'])).png().toFile(image);
    const r1 = await ocr.getEngine().recognize({ kind: 'image', file: image });
    const t1 = Date.now();
    assert.match(r1.text, /Réunion de l.équipe/);
    assert.match(r1.text, /contrôle de géographie/);
    const real = path.join(base, 'scan-reel.pdf');
    const pages = [];
    for (const t of ['Compte rendu du conseil de classe', 'Moyenne générale du trimestre', 'Appréciations des professeurs']) pages.push(await scanPage([t]));
    fs.writeFileSync(real, makePdf(pages));
    const progress = [];
    const r2 = await ocr.getEngine().recognize({ kind: 'pdf', file: real, pages: [1, 2, 3] }, { onProgress: (p) => progress.push(p.done) });
    const t2 = Date.now();
    assert.match(r2.pages[1], /Compte rendu du conseil de classe/);
    assert.match(r2.pages[2], /Moyenne générale du trimestre/);
    assert.match(r2.pages[3], /Appréciations des professeurs/);
    assert.deepStrictEqual(progress, [0, 1, 2, 3]);
    net.Socket.prototype.connect = connect;
    assert.deepStrictEqual(out, [], 'aucune connexion hors de ce PC pendant la reconnaissance');
    ocr.getEngine().stop();
    console.log(`  reconnaissance réelle : image ${t1 - t0} ms (démarrage compris), PDF de 3 pages ${t2 - t1} ms`);
  } else if (process.env.CORTEX_TEST_OCR === '1') {
    throw new Error('CORTEX_TEST_OCR=1 demande CORTEX_OCR_DIR (le dossier de fra.traineddata et eng.traineddata)');
  }
  console.log('ocr OK' + (process.env.CORTEX_TEST_OCR === '1' ? ' (avec la vraie reconnaissance)' : ''));
})().catch((e) => { console.error(e); process.exit(1); });
