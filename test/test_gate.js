// La porte d'entrée de server.js : le secret local de chaque lancement (lib/local-auth.js) exigé de ce PC, la session
// des autres appareils (lib/remote.js) et son frein, la liste « PC seulement » (PC_ONLY), les demandes venues d'un
// autre site (Sec-Fetch-Site), les en-têtes des pages, les flux fermés avec leur session, les fichiers « en ligne
// uniquement » jamais servis, les dossiers qui ne se branchent pas. Requêtes sans le secret : env.rawFetch.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn } = require('child_process');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'gate-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const raw = env.rawFetch; // without the secret
const localAuth = require(repo + '/lib/local-auth');
const { Remote, clientKey } = require(repo + '/lib/remote');
const { PC_ONLY, pcOnly } = require(repo + '/server');

const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const vaultDir = path.join(base, 'vault');
w(path.join(vaultDir, 'Idées.md'), '# Idées\n\n- [ ] Écrire la porte\n');
w(path.join(vaultDir, 'img', 'a.png'), 'png');
// a one-page PDF, written by hand (offsets of the xref computed)
const pdfObjs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'];
let pdf = '%PDF-1.4\n';
const offs = pdfObjs.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
pdf += `xref\n0 ${pdfObjs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${pdfObjs.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
w(path.join(vaultDir, 'Cours.pdf'), pdf);
w(path.join(vaultDir, 'Photo.md'), '# Photo\n\n![](img/a.png)\n');
// a raw request (fetch cannot set Host nor Sec-Fetch-*)
const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (d) => (b += d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
  });
  r.on('error', ko); if (body) r.write(body); r.end();
});

(async () => {
  // ---------- lib/remote.js: the brake, reserved before scrypt ----------
  {
    const r = new Remote({ dir: path.join(base, 'rmod') });
    await r.setPassword('un mot de passe long');
    // 40 tries at once from one address: one is computed, the others refused at once (429)
    const got = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => r.login('faux ' + i, '100.64.0.1')));
    assert.strictEqual(got.filter((x) => x.status === 'fulfilled').length, 1, 'one try at a time per address');
    assert.ok(got.filter((x) => x.status === 'rejected').every((x) => x.reason.status === 429));
    // 5 failures in a row lock the address, even with the right password, even in parallel afterwards
    for (let i = 0; i < 4; i++) assert.strictEqual(await r.login('faux', '100.64.0.1'), null);
    await assert.rejects(r.login('un mot de passe long', '100.64.0.1'), /Trop d'essais ratés/);
    // the whole PC: a few tries computed at once, whatever the address
    const many = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => r.login('faux', '10.0.0.' + i)));
    assert.ok(many.filter((x) => x.status === 'fulfilled').length <= 4, 'at most 4 computed at once');
    // and so many per minute
    let t = 1e12;
    const r2 = new Remote({ dir: path.join(base, 'rmod2'), now: () => t });
    await r2.setPassword('un mot de passe long');
    // tries four at a time, as many as the brake computes at once: each one is a real scrypt
    const four = (from, who) => Promise.all([0, 1, 2, 3].map((k) => r2.login('faux', who + (from + k))));
    for (let i = 0; i < 60; i += 4) await four(i, 'a');
    await assert.rejects(r2.login('un mot de passe long', 'b'), /Trop d'essais en ce moment/);
    t += 61_000;
    assert.ok(await r2.login('un mot de passe long', 'b'), 'a minute later');
    // the table of addresses stays bounded
    for (let i = 0; i < 1100; i += 4) { t += 4004; await four(i, 'c'); }
    assert.ok(r2.fails.size <= 1000, 'bounded: ' + r2.fails.size);
    // the address: Tailscale's identity, else the LAST X-Forwarded-For (the first ones come from the client)
    const req = (headers) => ({ headers, socket: { remoteAddress: '127.0.0.1' } });
    assert.strictEqual(clientKey(req({ 'x-forwarded-for': '1.2.3.4, 100.64.0.9' })), '100.64.0.9');
    assert.strictEqual(clientKey(req({ 'x-forwarded-for': '9.9.9.9', 'tailscale-user-login': 'Moi@Exemple.fr' })), 'ts:moi@exemple.fr');
    assert.strictEqual(clientKey(req({ forwarded: 'for=1.1.1.1, for="[2001:db8::1]"' })), '2001:db8::1');
    assert.strictEqual(clientKey(req({})), '127.0.0.1');
    // what the server closes: the session signed out, all of them for a new password; an expired one is no longer alive
    const revoked = [];
    let now = 1e12;
    const r3 = new Remote({ dir: path.join(base, 'rmod3'), now: () => now });
    await r3.setPassword('un mot de passe long');
    r3.onRevoke = (id) => revoked.push(id);
    const tok = await r3.login('un mot de passe long', 'x');
    const sid = r3.session(tok);
    assert.ok(sid && r3.alive(sid));
    r3.logout(tok);
    assert.deepStrictEqual(revoked, [sid]);
    const tok2 = await r3.login('un mot de passe long', 'x');
    await r3.setPassword('un autre mot de passe');
    assert.deepStrictEqual(revoked, [sid, null], 'every session');
    assert.strictEqual(r3.session(tok2), null);
    const tok3 = await r3.login('un autre mot de passe', 'x');
    now += 31 * 864e5;
    assert.strictEqual(r3.alive(r3.session(tok3) || 'x'), false, 'expired');
  }

  // ---------- the list « PC seulement » ----------
  for (const [m, p, tree] of PC_ONLY) {
    assert.ok(pcOnly(p, m === '*' ? 'GET' : m), `${m} ${p}`);
    if (tree) assert.ok(pcOnly(p + '/x', m === '*' ? 'POST' : m), `${m} ${p}/…`);
  }
  for (const [m, p] of [['GET', '/api/mounts'], ['GET', '/api/notes'], ['POST', '/api/note'], ['GET', '/api/termx'], ['GET', '/api/placesx']]) assert.ok(!pcOnly(p, m), `${m} ${p} is not PC only`);
  const listed = PC_ONLY.map(([m, p]) => `${m} ${p}`);
  for (const x of ['* /api/term', '* /api/remote/password', '* /api/remote/enable', '* /api/accounts/share', '* /api/places', 'POST /api/mounts', 'DELETE /api/mounts', 'POST /api/hubs']) assert.ok(listed.includes(x), x);

  process.env.CORTEX_RELAY_ROOT = path.join(base, 'relais'); // ce serveur reçoit les copies des PC (lib/relay.js)
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const port = srv.port;
  const origin = `http://127.0.0.1:${port}`;
  const T = { 'X-Cortex-Token': srv.token };
  try {
    // ---------- the secret of this launch ----------
    const file = localAuth.tokenFile(port);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), srv.token, 'written for mcp.js');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'read by this user only');
    assert.ok(srv.token.length >= 40);
    const wrong = (srv.token[0] === 'x' ? 'y' : 'x') + srv.token.slice(1); // une lettre change, toujours
    for (const [method, p] of [['POST', '/api/term/start'], ['GET', '/api/notes'], ['GET', '/api/info'], ['GET', '/api/events'], ['GET', '/file/img/a.png'], ['GET', '/api/file?from=Photo&src=img%2Fa.png']]) {
      const r = await raw(origin + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
      assert.strictEqual(r.status, 401, `${method} ${p} without the secret`);
      const bad = await raw(origin + p, { method, headers: { 'X-Cortex': '1', 'X-Cortex-Token': wrong, Cookie: `${localAuth.cookieName(port)}=nope` }, body: method === 'POST' ? '{}' : undefined });
      assert.strictEqual(bad.status, 401, `${method} ${p} with a wrong secret`);
    }
    // a page without it: how to open Cortex (no data); the scripts of Cortex, public, are served
    const page = await raw(origin + '/');
    assert.strictEqual(page.status, 401);
    assert.match(await page.text(), /Ouvre Cortex par son application[\s\S]*npm run serve/);
    assert.strictEqual((await raw(origin + '/css/tokens.css')).status, 200);
    // with it: the header (mcp.js) or the cookie (the page)
    assert.strictEqual((await raw(origin + '/api/notes', { headers: T })).status, 200);
    assert.strictEqual((await raw(origin + '/api/notes', { headers: { Cookie: `a=b; ${localAuth.cookieName(port)}=${srv.token}` } })).status, 200);
    assert.strictEqual((await raw(origin + '/', { headers: T })).status, 200);
    const ev = await raw(origin + '/api/events', { headers: T });
    assert.strictEqual(ev.status, 200);
    await ev.body.cancel();
    // the terminal itself, with the secret, from this PC
    const term = await raw(origin + '/api/term/start', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{}' });
    assert.notStrictEqual(term.status, 401);
    if (term.status === 200) await raw(origin + '/api/term/kill', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: (await term.json()).id }) });

    // ---------- the address of `npm run serve`: once, sets the cookie, goes to the page ----------
    const k = new URL(srv.bootUrl()).searchParams.get('k');
    assert.match(srv.bootUrl(), new RegExp(`^http://localhost:${port}/\\?k=`));
    assert.strictEqual((await raw(origin + '/?k=wrong', { redirect: 'manual' })).status, 401);
    const boot = await raw(origin + '/?k=' + k, { redirect: 'manual' });
    assert.strictEqual(boot.status, 302);
    assert.strictEqual(boot.headers.get('location'), '/');
    const set = boot.headers.get('set-cookie');
    assert.strictEqual(set, `${localAuth.cookieName(port)}=${srv.token}; HttpOnly; SameSite=Strict; Path=/`);
    assert.strictEqual((await raw(origin + '/api/stats', { headers: { Cookie: set.split(';')[0] } })).status, 200, 'the cookie opens the API');
    assert.strictEqual((await raw(origin + '/?k=' + k, { redirect: 'manual' })).status, 401, 'used once');
    assert.notStrictEqual(new URL(srv.bootUrl()).searchParams.get('k'), k, 'the next one');

    // ---------- mcp.js: the secret read in its file ----------
    const mcp = async () => {
      const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', vaultDir], { env: { ...process.env, CORTEX_API_URL: origin, CORTEX_CHAT_ID: '' }, stdio: ['pipe', 'pipe', 'ignore'] });
      let buf = '';
      child.stdout.on('data', (d) => { buf += d; });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tasks', arguments: {} } }) + '\n');
      let out = null;
      for (let i = 0; i < 400 && !out; i++) { out = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.id === 1); if (!out) await new Promise((r) => setTimeout(r, 25)); }
      child.kill();
      return out.result;
    };
    const listed1 = await mcp();
    assert.ok(!listed1.isError && listed1.content[0].text.includes('Écrire la porte'), 'mcp.js reaches the app: ' + JSON.stringify(listed1));
    fs.renameSync(file, file + '.away');
    const listed2 = await mcp();
    assert.ok(listed2.isError, 'without the file, the app refuses mcp.js');
    fs.renameSync(file + '.away', file);

    // ---------- another site (or another port of this PC) ----------
    for (const site of ['cross-site', 'same-site']) {
      for (const p of ['/api/notes', '/file/img/a.png', '/api/file?from=Photo&src=img%2Fa.png', '/api/places/children?path=x']) {
        assert.strictEqual((await raw(origin + p, { headers: { ...T, 'Sec-Fetch-Site': site } })).status, 403, `${site} ${p}`);
      }
    }
    assert.strictEqual((await raw(origin + '/api/notes', { headers: { ...T, 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.strictEqual((await raw(origin + '/api/notes', { headers: { ...T, 'Sec-Fetch-Site': 'none' } })).status, 200);

    // ---------- the headers of the pages ----------
    for (const p of ['/', '/m.html', '/capture.html', '/print-docx.html', '/login.html']) {
      const r = await raw(origin + p, { headers: T });
      const csp = r.headers.get('content-security-policy');
      for (const d of ["script-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'", "frame-src 'self' blob: data: http://127.0.0.1:*"]) assert.ok(csp.includes(d), `${p}: ${d}`);
      assert.ok(!/unsafe-inline|unsafe-eval'/.test(csp.replace("'wasm-unsafe-eval'", '')), `${p}: no inline script`);
      assert.strictEqual(r.headers.get('x-frame-options'), 'SAMEORIGIN', p);
      assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer', p);
      const html = await r.text();
      // no script written in the page (but the import map, allowed by its hash), no handler in an attribute
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].filter((m) => !/type="importmap"/.test(m[1]));
      assert.deepStrictEqual(inline, [], `${p}: inline script`);
      assert.ok(!/\son[a-z]+=["']/i.test(html), `${p}: event handler attribute`);
    }
    // a private image or PDF: never kept by a cache
    assert.strictEqual((await raw(origin + '/api/file?from=Photo&src=img%2Fa.png', { headers: T })).headers.get('cache-control'), 'private, no-store');

    // ---------- the assistant: nothing of the list « PC seulement » ----------
    const chat = { ...T, 'X-Cortex': '1', 'X-Cortex-Chat': 'c1', 'Content-Type': 'application/json' };
    for (const [m, p] of PC_ONLY) {
      const method = m === '*' ? 'POST' : m;
      const r = await raw(origin + p + (p === '/api/term' ? '/start' : ''), { method, headers: chat, body: method === 'GET' ? undefined : '{}' });
      assert.strictEqual(r.status, 403, `assistant ${method} ${p}`);
      assert.match((await r.json()).error, /Réservé à l'utilisateur/);
    }

    // ---------- the folders that never plug in ----------
    const mount = async (dir) => (await raw(origin + '/api/mounts', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ path: dir }) }));
    for (const [dir, why] of [
      [process.env.CORTEX_DATA_DIR, /données (locales|de Cortex)/], [path.join(process.env.CORTEX_DATA_DIR, 'x'), /données (locales|de Cortex)/], [base, /données (locales|de Cortex)/],
      [repo, /programme Cortex/], [path.join(repo, 'lib'), /programme Cortex/],
      ['\\\\serveur\\partage', /réseau/], ['//serveur/partage', /réseau/], ['\\\\?\\C:\\', /réseau/],
      [path.parse(os.homedir()).root, /entier ne se branche pas/],
    ]) {
      const r = await mount(dir);
      assert.strictEqual(r.status, 400, dir);
      assert.match((await r.json()).error, why, dir);
    }
    const okDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-gate-mount-'));
    w(path.join(okDir, 'Ailleurs.md'), '# Ailleurs\n');
    assert.strictEqual((await mount(okDir)).status, 200, 'an ordinary folder still plugs in');
    // the sub-folders: only under the places of this PC and the folders plugged, never a network address
    const kids = (dir) => raw(origin + '/api/places/children?path=' + encodeURIComponent(dir), { headers: T });
    assert.strictEqual((await kids(okDir)).status, 200, 'a plugged folder');
    assert.strictEqual((await kids(os.homedir())).status, 200, 'the home folder (a place of this PC)');
    // under Windows a drive letter is a place of this PC (« Disques »): only browsed from the PC itself (PC_ONLY)
    for (const dir of ['\\\\attaquant\\x', '//attaquant/x', '/proc/self', path.parse(os.homedir()).root]) {
      if (dir === path.parse(os.homedir()).root && (process.platform === 'win32' || os.homedir() === '/')) continue;
      if (dir === '/proc/self' && process.platform === 'win32') continue;
      assert.strictEqual((await kids(dir)).status, 400, dir);
    }
    fs.rmSync(okDir, { recursive: true, force: true });

    // ---------- online only: never served (the same rule as /api/note-image) ----------
    const real = srv.vault.cloud;
    const asked = [];
    srv.vault.cloud = { isCloudOnly: async (f) => { asked.push(f); return /Cours\.pdf$|a\.png$/.test(f); } };
    try {
      assert.strictEqual((await raw(origin + '/api/file?id=Cours.pdf', { headers: T })).status, 409, '/api/file of a PDF');
      assert.strictEqual((await raw(origin + '/api/file?from=Photo&src=img%2Fa.png', { headers: T })).status, 409, '/api/file of an image');
      assert.strictEqual((await raw(origin + '/file/img/a.png', { headers: T })).status, 409, '/file/');
      const note = await (await raw(origin + '/api/note?id=Cours.pdf', { headers: T })).json();
      assert.strictEqual(note.kind, 'pdf');
      assert.strictEqual(note.fileUrl, undefined, 'no address to load');
      srv.vault.cloud = { isCloudOnly: async () => false };
      assert.match((await (await raw(origin + '/api/note?id=Cours.pdf', { headers: T })).json()).fileUrl, /^\/api\/file\?id=/);
      assert.strictEqual((await raw(origin + '/file/img/a.png', { headers: T })).status, 200);
    } finally { srv.vault.cloud = real; }

    // ---------- the photos: 50 Mpx at most ----------
    const sharp = require('sharp');
    const big = await sharp({ create: { width: 7200, height: 7200, channels: 3, background: '#fff' } }).png({ compressionLevel: 1 }).toBuffer();
    const photo = await raw(origin + '/api/capture/photo', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ data: big.toString('base64') }) });
    assert.strictEqual(photo.status, 413, 'a 52 Mpx picture is refused');
    assert.match((await photo.json()).error, /50 millions de pixels/);

    // ---------- another device: its session, nothing of the list « PC seulement » ----------
    assert.strictEqual((await raw(origin + '/api/remote/password', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'mot de passe du serveur' }) })).status, 200);
    const far = (ip) => ({ 'X-Forwarded-For': ip, Host: 'pc.tailnet.ts.net' });
    const login = async (ip) => {
      const r = await ask(port, '/api/auth/login', { method: 'POST', headers: { ...far(ip), 'X-Cortex': '1' }, body: JSON.stringify({ password: 'mot de passe du serveur' }) });
      assert.strictEqual(r.status, 200, r.body);
      return r.headers['set-cookie'][0].split(';')[0];
    };
    const phone = { ...far('100.64.0.7'), Cookie: await login('100.64.0.7') };
    assert.strictEqual((await ask(port, '/api/stats', { headers: phone })).status, 200, 'a session needs no local secret');
    assert.strictEqual((await ask(port, '/api/stats', { headers: { ...far('100.64.0.7'), ...T } })).status, 401, 'the local secret opens nothing from afar');
    for (const [m, p] of PC_ONLY) {
      const method = m === '*' ? 'GET' : m;
      const r = await ask(port, p + (p === '/api/term' ? '/stream' : ''), { method, headers: { ...phone, 'X-Cortex': '1' }, body: method === 'GET' ? undefined : '{}' });
      assert.strictEqual(r.status, 403, `remote ${method} ${p}`);
    }
    // ---------- le jeton de relais d'un PC : il n'ouvre que ses routes de copie ----------
    {
      const J = (r) => JSON.parse(r.body);
      const post = (p2, headers, body) => ask(port, p2, { method: 'POST', headers: { ...headers, 'X-Cortex': '1' }, body: JSON.stringify(body) });
      const pcFrom = far('100.64.0.21');
      assert.strictEqual((await post('/api/relay/enroll', pcFrom, { id: 'pcgate1', name: 'PC-MAISON' })).status, 401, 'enroll sans session');
      const enrolled = await post('/api/relay/enroll', phone, { id: 'pcgate1', name: 'PC-MAISON' });
      assert.strictEqual(enrolled.status, 200, enrolled.body);
      const pc = { ...pcFrom, Authorization: 'Bearer ' + J(enrolled).token };
      const pass = await post('/api/relay/pass', pc, { id: 'pcgate1', name: 'PC-MAISON', onedrive: ['ECOLE'], outlook: null });
      assert.strictEqual(pass.status, 200, pass.body); assert.strictEqual(J(pass).stop, false);
      assert.strictEqual((await post('/api/relay/pass', pc, { id: 'autrepc', name: 'x', onedrive: [], outlook: null })).status, 403, "le jeton ne parle que pour son PC");
      assert.strictEqual((await ask(port, '/api/relay/onedrive/file?id=autrepc&org=ECOLE&rel=a.txt&size=1&mtime=1&offset=0', { method: 'PUT', headers: { ...pc, 'X-Cortex': '1' } })).status, 403);
      // rien d'autre de Cortex : comme sans rien
      for (const [m2, p2] of [['GET', '/api/notes'], ['GET', '/api/stats'], ['GET', '/api/relay/pcs'], ['POST', '/api/relay/stop'], ['POST', '/api/relay/enroll'], ['POST', '/api/relay/forget'], ['POST', '/api/relay/onedrive/held'], ['POST', '/api/relay/mail/retry'], ['GET', '/api/health'], ['GET', '/file/img/a.png']]) {
        const r = await ask(port, p2, { method: m2, headers: { ...pc, 'X-Cortex': '1' }, body: m2 === 'GET' ? undefined : '{"id":"pcgate1"}' });
        assert.ok(r.status === 401 || r.status === 302, `le jeton n'ouvre pas ${m2} ${p2} (${r.status})`);
      }
      assert.strictEqual((await ask(port, '/', { headers: pc })).status, 302, 'ni la page');
      assert.strictEqual((await post('/api/relay/pass', { ...pcFrom }, { id: 'pcgate1' })).status, 401, 'sans jeton ni session');
      // arrêté depuis « Mes PC » (session) : le jeton ne vaut plus rien
      assert.strictEqual(J(await ask(port, '/api/relay/pcs', { headers: phone })).pcs[0].name, 'PC-MAISON');
      assert.strictEqual((await post('/api/relay/stop', phone, { id: 'pcgate1', stopped: true })).status, 200);
      assert.strictEqual((await post('/api/relay/pass', pc, { id: 'pcgate1' })).status, 401, 'jeton révoqué');
      // des jetons faux en rafale : freinés
      const thief = far('100.64.0.66'); let last = 0;
      for (let i = 0; i < 12; i++) last = (await post('/api/relay/pass', { ...thief, Authorization: 'Bearer ' + 'x'.repeat(43) }, { id: 'pcgate1' })).status;
      assert.strictEqual(last, 429);
      assert.strictEqual((await ask(port, '/api/stats', { headers: phone })).status, 200, 'la session du téléphone vit toujours');
    }
    // the Cortex password through the shared accounts: refused from afar, nothing changed
    assert.strictEqual((await ask(port, '/api/accounts/share', { method: 'POST', headers: { ...phone, 'X-Cortex': '1' }, body: JSON.stringify({ action: 'reset', passphrase: 'mot de passe pirate' }) })).status, 403);
    assert.strictEqual((await ask(port, '/api/stats', { headers: phone })).status, 200, 'the session lives on');
    // /api/info: no terminal, no path of this PC
    const info = JSON.parse((await ask(port, '/api/info', { headers: phone })).body);
    assert.strictEqual(info.termToken, undefined);
    assert.strictEqual(info.vault, path.basename(vaultDir));
    assert.ok(!JSON.stringify(info).includes(base));
    // the login page and its headers
    const lp = await ask(port, '/login.html', { headers: far('100.64.0.8') });
    assert.strictEqual(lp.status, 200);
    assert.ok(lp.headers['content-security-policy'].includes("frame-ancestors 'self'"));
    // the brake behind a proxy: the parallel tries of one device are refused at once
    const tries = await Promise.all(Array.from({ length: 30 }, (_, i) => ask(port, '/api/auth/login', { method: 'POST', headers: { ...far('100.64.0.30'), 'X-Cortex': '1' }, body: JSON.stringify({ password: 'faux ' + i }) })));
    assert.ok(tries.filter((r) => r.status === 401).length <= 1, 'one try computed: ' + tries.map((r) => r.status));
    assert.ok(tries.filter((r) => r.status === 429).length >= 29);
    // a forged first X-Forwarded-For changes nothing: the address is the last one
    for (let i = 0; i < 5; i++) await ask(port, '/api/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': `10.0.${i}.1, 100.64.0.40`, Host: 'pc.tailnet.ts.net', 'X-Cortex': '1' }, body: '{"password":"faux"}' });
    assert.strictEqual((await ask(port, '/api/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': '10.9.9.9, 100.64.0.40', Host: 'pc.tailnet.ts.net', 'X-Cortex': '1' }, body: JSON.stringify({ password: 'mot de passe du serveur' }) })).status, 429);

    // ---------- the streams of a session: closed with it ----------
    const stream = (cookie, ip) => new Promise((ok) => {
      const r = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { ...far(ip), Cookie: cookie } }, (res) => {
        const s = { status: res.statusCode, data: '', closed: false };
        res.setEncoding('utf8');
        res.on('data', (d) => { s.data += d; });
        res.on('close', () => { s.closed = true; });
        res.on('error', () => { s.closed = true; });
        ok(s);
      });
      r.on('error', () => {});
    });
    const until = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 30)); assert.ok(fn(), what); };
    const a = { ...far('100.64.0.50'), Cookie: await login('100.64.0.50') };
    const b = { ...far('100.64.0.51'), Cookie: await login('100.64.0.51') };
    const sa = await stream(a.Cookie, '100.64.0.50');
    const sb = await stream(b.Cookie, '100.64.0.51');
    assert.strictEqual(sa.status, 200);
    await until(() => sa.data.includes('hello') && sb.data.includes('hello'), 'the streams are open');
    // sign-out of A: its stream ends, B's goes on
    assert.strictEqual((await ask(port, '/api/remote/logout', { method: 'POST', headers: { ...a, 'X-Cortex': '1' }, body: '{}' })).status, 200);
    await until(() => sa.closed, 'the stream of the signed-out device is closed');
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!sb.closed, 'the other device keeps its stream');
    // a new Cortex password (from the PC): every stream ends
    assert.strictEqual((await raw(origin + '/api/remote/password', { method: 'POST', headers: { ...T, 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'mot de passe du serveur', reset: true }) })).status, 200);
    await until(() => sb.closed, 'closed by the new password');
  } finally {
    srv.close(); srv.server.closeAllConnections?.();
  }
  assert.ok(!fs.existsSync(localAuth.tokenFile(port)), 'the file goes with the server');
  console.log('gate: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
