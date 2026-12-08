// Les photos du téléphone (POST /api/capture/photo, lib/capture-photo.js) : rangées sous Journal/Photos/ du dossier de
// notes, réencodées sans EXIF (ni lieu ni appareil), une ligne « - HH:MM ![[…]] légende » sous « ## Notes rapides » du
// journal du jour (lib/capture.js, historique « capture »), un faux fichier ou un trop lourd refusés, l'assistant
// refusé (403), la porte du mode serveur ; l'image d'une note lue sur le téléphone (GET /api/note-image, jamais un
// fichier « en ligne uniquement ») ; et, si Playwright est là, la page du téléphone dans Chromium (photo prise, galerie,
// légende, vignette, plein écran).
const fs = require('fs');
const path = require('path');
/* global document, nbody, noteHtml -- dans page.evaluate, côté page */
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const sharp = require(repo + '/node_modules/sharp');
const { startServer } = require(repo + '/server');
const { capturePhoto, sniff, MAX_PHOTO } = require(repo + '/lib/capture-photo');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
// a JPEG as a phone takes it: the place where it was taken, the phone, the date, turned by its EXIF orientation
const phoneJpeg = (width = 320, height = 160, orientation = 1) => sharp({ create: { width, height, channels: 3, background: '#2050a0' } })
  .composite([{ input: { create: { width: Math.round(width / 4), height: Math.round(height / 4), channels: 3, background: '#ffffff' } }, left: 0, top: 0 }])
  .jpeg({ quality: 90 })
  .withExif({ IFD0: { Make: 'Pomme', Model: 'Telephone 15' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 51/1 2400/100', GPSLongitudeRef: 'E', GPSLongitude: '2/1 21/1 0/1' } })
  .withMetadata({ orientation })
  .toBuffer();
const png = () => sharp({ create: { width: 64, height: 48, channels: 4, background: { r: 0, g: 200, b: 0, alpha: 0.5 } } }).png().toBuffer();

(async () => {
  // ---------- the bytes, not the name ----------
  const jpg = await phoneJpeg();
  const meta0 = await sharp(jpg).metadata();
  assert.ok(meta0.exif && meta0.exif.includes(Buffer.from('Pomme')) && meta0.exif.length > 100, 'the test photo has its EXIF (GPS)');
  assert.strictEqual((await sharp(await phoneJpeg(20, 10, 6)).metadata()).orientation, 6);
  assert.strictEqual(sniff(jpg), 'jpeg');
  assert.strictEqual(sniff(await png()), 'png');
  assert.strictEqual(sniff(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).webp().toBuffer()), 'webp');
  assert.strictEqual(sniff(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(16)])), 'heif');
  assert.strictEqual(sniff(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)])), null, 'a Windows program');
  assert.strictEqual(sniff(Buffer.from('<!doctype html><script>alert(1)</script>')), null, 'a web page');
  assert.strictEqual(sniff(Buffer.from('GIF89a' + 'x'.repeat(20))), null, 'not a photo of the phone');

  // ---------- on this PC ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'pp-'));
  w(path.join(vaultDir, '_templates', 'Journal.md'), '# Journal du {{date}}\n\n## Humeur\n\n');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const send = async (body, h = {}) => {
    const r = await fetch(base + '/api/capture/photo', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const b64 = (buf) => buf.toString('base64');
  const today = ymd(new Date());
  const jid = 'Journal/' + today;
  const jfile = path.join(vaultDir, 'Journal', today + '.md');
  const photosDir = path.join(vaultDir, 'Journal', 'Photos');
  const list = () => (fs.existsSync(photosDir) ? fs.readdirSync(photosDir).sort() : []);
  try {
    // the assistant: refused before anything is read, nothing written
    let r = await send({ data: b64(jpg) }, { 'X-Cortex-Chat': 'c1' });
    assert.strictEqual(r.status, 403);
    assert.ok(!fs.existsSync(jfile) && !list().length, 'nothing written for the assistant');
    // no X-Cortex header (another site): refused
    assert.strictEqual((await fetch(base + '/api/capture/photo', { method: 'POST', body: JSON.stringify({ data: b64(jpg) }) })).status, 403);

    // a JPEG with GPS: filed without any metadata, its line in a new daily note (from the template), the caption kept
    r = await send({ data: 'data:image/jpeg;base64,' + b64(jpg), caption: '  Tableau de maths\n\n chapitre 4 ' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.id, jid);
    assert.strictEqual(r.body.created, true);
    assert.match(r.body.path, new RegExp(`^Journal/Photos/${today} \\d\\d-\\d\\d-\\d\\d\\.jpg$`), r.body.path);
    const stored = fs.readFileSync(path.join(vaultDir, ...r.body.path.split('/')));
    const meta = await sharp(stored).metadata();
    assert.strictEqual(meta.format, 'jpeg');
    assert.deepStrictEqual([meta.exif, meta.icc, meta.iptc, meta.xmp], [undefined, undefined, undefined, undefined], 'no EXIF (GPS), no other metadata');
    assert.ok(!stored.includes(Buffer.from('Pomme')) && !stored.includes(Buffer.from('GPS')), 'not even a trace of them');
    assert.deepStrictEqual([meta.width, meta.height], [320, 160]);
    assert.strictEqual(fs.readFileSync(jfile, 'utf8'), `# Journal du ${today}\n\n## Humeur\n\n## Notes rapides\n\n- ${r.body.time} ![[${r.body.path}]] Tableau de maths\n  chapitre 4\n`);
    assert.ok(!/[A-Za-z]:\\|\/tmp\/|\\/.test(fs.readFileSync(jfile, 'utf8')), 'no path of this PC in the note');

    // the version before is kept (history « capture »)
    r = await send({ data: b64(await png()) });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.path, /\.png$/, 'a PNG stays a PNG');
    assert.strictEqual(r.body.created, false);
    assert.strictEqual((await sharp(path.join(vaultDir, ...r.body.path.split('/'))).metadata()).format, 'png');
    assert.ok(fs.readFileSync(jfile, 'utf8').endsWith(`- ${r.body.time} ![[${r.body.path}]]\n`), 'no caption: the photo alone');
    const hist = await (await fetch(base + '/api/history?id=' + encodeURIComponent(jid))).json();
    assert.ok(hist.versions.length >= 1 && hist.versions[0].reason === 'capture', JSON.stringify(hist.versions));

    // turned upright by its EXIF orientation (a photo sent without the page's step)
    r = await send({ data: b64(await phoneJpeg(200, 100, 6)) });
    assert.strictEqual(r.status, 200);
    const up = await sharp(path.join(vaultDir, ...r.body.path.split('/'))).metadata();
    assert.deepStrictEqual([up.width, up.height, up.orientation], [100, 200, undefined], 'upright, no orientation left');

    // refused: not a photo (a program, a web page renamed .jpg), a PNG header before something else, nothing, too big
    const before = fs.readFileSync(jfile, 'utf8');
    const photosBefore = list();
    for (const [what, bytes] of [
      ['exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4000, 1)])],
      ['html', Buffer.from('<!doctype html><title>x</title><script>alert(1)</script>'.repeat(10))],
      ['fake png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 7)])],
      ['heic that cannot be read', Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(500, 3)])],
    ]) {
      r = await send({ data: b64(bytes), caption: 'piège' });
      assert.strictEqual(r.status, 415, what + ' ' + JSON.stringify(r.body));
      assert.match(r.body.error, what.startsWith('heic') ? /HEIC/ : /pas une photo/, what);
    }
    assert.strictEqual((await send({ data: '' })).status, 400);
    assert.strictEqual((await send({ caption: 'rien' })).status, 400);
    // too big: refused by the route (a body that fits, a photo that does not) and before (the body itself)
    r = await send({ data: b64(Buffer.concat([jpg, Buffer.alloc(MAX_PHOTO + 1 - jpg.length)])) });
    assert.deepStrictEqual([r.status, r.body.error], [413, 'Photo trop lourde : 15 Mo au plus.']);
    r = await send({ data: 'A'.repeat(MAX_PHOTO * 1.4) });
    assert.deepStrictEqual([r.status, r.body.error], [413, 'Photo trop lourde : 15 Mo au plus.']);
    assert.strictEqual(fs.readFileSync(jfile, 'utf8'), before, 'the journal untouched');
    assert.deepStrictEqual(list(), photosBefore, 'no file left');

    // two photos in the same second: two names, two lines, none replaced
    const t = new Date();
    const now = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 0, 0, 1); // today, a second no other photo had
    const a = await capturePhoto(srv.vault, await phoneJpeg(), { now, caption: 'premier' });
    const b = await capturePhoto(srv.vault, await phoneJpeg(), { now, caption: 'second' });
    const stamp = `${today} ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    assert.deepStrictEqual([a.path, b.path], [`Journal/Photos/${stamp}.jpg`, `Journal/Photos/${stamp} (2).jpg`]);
    assert.ok(fs.readFileSync(jfile, 'utf8').endsWith(`- ${a.time} ![[${a.path}]] premier\n- ${b.time} ![[${b.path}]] second\n`));

    // the image of a note, for the phone: found from the note, never a file online only, never something else
    const img = (from, src) => fetch(base + '/api/note-image?from=' + encodeURIComponent(from) + '&src=' + encodeURIComponent(src));
    let res = await img(jid, a.path);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'image/jpeg');
    assert.match(res.headers.get('content-security-policy'), /sandbox/);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(path.join(vaultDir, ...a.path.split('/')))));
    assert.strictEqual((await img(jid, path.basename(a.path))).status, 200, 'by its name alone, like ![[photo.jpg]]');
    w(path.join(vaultDir, 'Dessins', 'Plan.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    for (const [from, src] of [[jid, 'Dessins/Plan.svg'], [jid, '../../etc/passwd'], [jid, 'Journal/Photos/absente.jpg'], [jid, 'https://pirate.example/x.jpg']]) {
      assert.strictEqual((await img(from, src)).status, 404, src);
    }
    const cloud = srv.vault.cloud;
    srv.vault.cloud = { isCloudOnly: async () => true, wrote() {}, allow() {} }; // the folder of notes on OneDrive, the photo online only
    try { assert.strictEqual((await img(jid, a.path)).status, 409, 'online only: not read (it would be downloaded)'); } finally { srv.vault.cloud = cloud; }

    // every photo is under Journal/Photos/ (nothing in _brain, nothing elsewhere), and nothing is left half-written
    const all = [];
    const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r2 = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r2); else all.push(r2); } };
    walk(vaultDir);
    assert.deepStrictEqual(all.filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f) && !f.startsWith('Journal/Photos/')), []);
    assert.deepStrictEqual(all.filter((f) => /\.tmp$/.test(f)), []);
  } finally {
    srv.close(); srv.server.closeAllConnections?.();
  }

  // ---------- from the phone, in mode serveur (lib/remote.js) ----------
  const rv = fs.mkdtempSync(path.join(scratch, 'pp-remote-'));
  const rs = await startServer({ vaultDir: rv, port: 0, log: () => {}, remote: true });
  const rbase = `http://127.0.0.1:${rs.port}`;
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: 'cortex.tailnet.ts.net' };
  const rpost = (p, body, h) => fetch(rbase + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body), redirect: 'manual' });
  try {
    assert.strictEqual((await rpost('/api/remote/password', { password: 'mot de passe du téléphone' }, {})).status, 200);
    let res = await rpost('/api/capture/photo', { data: b64(jpg) }, far);
    assert.strictEqual(res.status, 401, 'no session: refused');
    assert.ok(!fs.existsSync(path.join(rv, 'Journal')), 'nothing written from outside without a session');
    const login = await rpost('/api/auth/login', { password: 'mot de passe du téléphone' }, far);
    const me = { ...far, Cookie: login.headers.get('set-cookie').split(';')[0] };
    res = await rpost('/api/capture/photo', { data: b64(jpg), caption: 'depuis le téléphone' }, me);
    assert.strictEqual(res.status, 200);
    const j = await res.json();
    assert.ok(fs.existsSync(path.join(rv, ...j.path.split('/'))));
    assert.strictEqual((await fetch(rbase + '/api/note-image?from=' + encodeURIComponent(j.id) + '&src=' + encodeURIComponent(j.path), { headers: me })).status, 200);
    assert.strictEqual((await fetch(rbase + '/api/note-image?from=' + encodeURIComponent(j.id) + '&src=' + encodeURIComponent(j.path), { headers: far, redirect: 'manual' })).status, 401);
    assert.strictEqual((await rpost('/api/capture/photo', { data: b64(jpg) }, { ...me, 'X-Cortex-Chat': 'c9' })).status, 403);
  } finally {
    rs.close(); rs.server.closeAllConnections?.();
  }

  // ---------- the page ----------
  const mjs = fs.readFileSync(path.join(repo, 'public', 'm.js'), 'utf8');
  const mhtml = fs.readFileSync(path.join(repo, 'public', 'm.html'), 'utf8');
  assert.strictEqual(Number(/const MAX_PHOTO = ([\d *]+);/.exec(mjs)?.[1].split('*').reduce((x, y) => x * Number(y), 1)), MAX_PHOTO, 'the page says the limit of lib/capture-photo.js');
  assert.match(mhtml, /<button type="button" class="icon" id="cam"[^>]*aria-label="Prendre une photo"[^>]*><svg/, 'a drawn icon, its name');
  assert.match(mhtml, /<input type="file" id="camIn" accept="image\/\*" capture="environment" hidden>/);
  assert.match(mhtml, /<input type="file" id="galIn" accept="image\/\*" multiple hidden>/, 'the gallery: no capture');
  assert.match(mjs, /setRequestHeader\('X-Cortex', '1'\)/, 'the upload sends the anti-CSRF header');

  await browser();
  console.log('phone photo : OK');
  process.exit(0); // accounts.start() keeps a timer
})().catch((e) => { console.error(e); process.exit(1); });

// ---------- in Chromium, as a phone (only where Playwright is installed) ----------
async function browser() {
  let pw;
  try { pw = require('playwright'); } catch { console.log('(essai dans le navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('(essai dans le navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'pp-ui-'));
  w(path.join(vaultDir, 'Idées.md'), '# Idées\n');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const today = ymd(new Date());
  const jfile = path.join(vaultDir, 'Journal', today + '.md');
  const errors = [];
  const ctx = await chrome.newContext({ ...pw.devices['Pixel 7'] });
  await require('./env').browserTrust(ctx, srv); // the secret of the test server (lib/local-auth.js)
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const toastHas = (t) => page.waitForFunction((x) => document.querySelector('#toast').textContent.includes(x), t);
  try {
    await page.goto(`http://localhost:${srv.port}/m.html`);
    assert.ok(await page.$('#cam[hidden]'), 'no camera in the assistant view');
    await page.click('#notesBtn');
    await page.waitForSelector('#cam:not([hidden])');
    for (const sel of ['#cam', '#gal']) { const b = await page.locator(sel).boundingBox(); assert.ok(b.width >= 40 && b.height >= 40, sel + JSON.stringify(b)); }
    await page.click('#ntoday');
    await page.waitForSelector('#nbody .ninfo >> text=Pas encore de journal');
    // a big photo from the camera, turned by its EXIF: made smaller and upright in the page, its caption the text of the box
    await page.fill('#q', 'Tableau du cours');
    const big = await phoneJpeg(3000, 1500, 6);
    await page.setInputFiles('#camIn', { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: big });
    await toastHas('Photo ajoutée au journal du jour');
    assert.strictEqual(await page.inputValue('#q'), '', 'the caption used');
    let text = fs.readFileSync(jfile, 'utf8');
    const m = /- \d\d:\d\d !\[\[(Journal\/Photos\/[^\]]+\.jpg)\]\] Tableau du cours\n$/.exec(text);
    assert.ok(m, text);
    const meta = await sharp(path.join(vaultDir, ...m[1].split('/'))).metadata();
    assert.deepStrictEqual([meta.width, meta.height, meta.exif], [1280, 2560, undefined], 'longest side 2560, upright, no EXIF');
    // the journal on screen shows it, a tap opens it at full screen
    await page.waitForFunction(() => { const i = document.querySelector('#nbody .nphoto img'); return i && i.complete && i.naturalWidth > 0; });
    await page.waitForSelector('#pup', { state: 'hidden' });
    await page.click('#nbody .nphoto');
    await page.waitForSelector('#nphoto:not([hidden])');
    assert.ok(await page.evaluate(() => document.querySelector('#nphotoImg').naturalWidth > 0));
    await page.click('#nphotoClose');
    await page.waitForSelector('#nphoto', { state: 'hidden' });
    // two from the gallery, one after the other
    await page.setInputFiles('#galIn', [
      { name: 'a.png', mimeType: 'image/png', buffer: await png() },
      { name: 'b.jpg', mimeType: 'image/jpeg', buffer: await phoneJpeg() },
    ]);
    await toastHas('Photo 2 sur 2 ajoutée');
    text = fs.readFileSync(jfile, 'utf8');
    assert.strictEqual((text.match(/!\[\[Journal\/Photos\//g) || []).length, 3, text);
    await page.waitForFunction(() => document.querySelectorAll('#nbody .nphoto img').length === 3);
    // not a photo: said in French, nothing written
    await page.setInputFiles('#galIn', { name: 'facture.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<html>pas une image</html>') });
    await toastHas("n'est pas une photo");
    assert.strictEqual(fs.readFileSync(jfile, 'utf8'), text);
    // an image the PC does not give: named, not broken
    await page.evaluate(() => { nbody.innerHTML = noteHtml({ id: 'Idées', kind: 'md', content: '![[absente.jpg]]', tasks: true }); });
    await page.waitForSelector('#nbody .nimg >> text=absente.jpg');
    for (let i = errors.length - 1; i >= 0; i--) if (/404|415/.test(errors[i])) errors.splice(i, 1); // the refusals asked for on purpose
    assert.deepStrictEqual(errors, []);
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
}
