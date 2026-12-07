// Les notes sur le téléphone (public/m.html + public/m.js) : la note rapide (POST /api/capture, lib/capture.js) écrite
// sous « ## Notes rapides » de la note du jour, les notes récentes (/api/notes?recent=), le texte d'une note, d'un PDF
// ou d'un document sans jamais lire un fichier « en ligne uniquement » (/api/note?text=1), la porte du mode serveur,
// et, si Playwright est là, un essai dans Chromium en téléphone (recherche, lien, retour, case, note rapide).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { captureLines, MAX_CAPTURE } = require(repo + '/lib/capture');
const { startServer } = require(repo + '/server');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
const waitPdf = (v) => new Promise((r) => { const t = setInterval(() => { if (!v.pdfWorking) { clearInterval(t); r(); } }, 20); });
// a one-page PDF whose text pdf.js can read
function pdfWith(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
// every file of a folder (relative path -> content), the history and caches of Cortex left out
function files(dir, rel = '') {
  const out = {};
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.name === '_brain' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) Object.assign(out, files(dir, r)); else out[r] = fs.readFileSync(path.join(dir, r), 'utf8');
  }
  return out;
}

(async () => {
  // ---------- the text kept ----------
  for (const bad of ['', '   ', '\n\n \t', null, undefined, 42 && '']) assert.throws(() => captureLines(bad), (e) => e.status === 400 && /Écris ou dicte/.test(e.message));
  assert.deepStrictEqual(captureLines('  Appeler   Paul \r\n\r\n  demain  '), ['Appeler Paul', 'demain'], 'outer spaces, empty lines and CRLF dropped');
  assert.deepStrictEqual(captureLines('x'.repeat(MAX_CAPTURE)), ['x'.repeat(MAX_CAPTURE)], 'up to the limit');
  assert.throws(() => captureLines('x'.repeat(MAX_CAPTURE + 1)), (e) => e.status === 400 && /trop longue/.test(e.message));
  assert.strictEqual(captureLines(42).join(''), '42');

  // ---------- in the server ----------
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'mn-'));
  const mount = fs.mkdtempSync(path.join(scratch, 'mn-cours-'));
  w(path.join(vaultDir, '_templates', 'Journal.md'), '---\ntype: journal\n---\n# Journal du {{date}}\n\n## Humeur\n\n');
  w(path.join(vaultDir, 'Projets', 'Alpha.md'), '# Projet Alpha\n\nVoir [[Réunion]] et [[Inconnue]].\n\n- [ ] Écrire le plan\n- [x] Choisir le nom ✅ 2026-12-01\n\n```\n- [ ] pas une tâche\n```\n');
  w(path.join(vaultDir, 'Réunion.md'), '# Réunion\n\nCompte rendu du lundi.\n');
  w(path.join(vaultDir, 'PDF', 'Facture.pdf'), pdfWith('Facture du plombier 240 euros'));
  w(path.join(mount, 'Cours.md'), '# Cours\n\n- [ ] Réviser le chapitre 3\n');
  fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: mount }] }));
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const get = async (p, h = {}) => { const r = await fetch(base + p, { headers: h }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = async (p, body, h = {}) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await waitPdf(srv.vault);
  const today = ymd(new Date());
  const jid = 'Journal/' + today;
  const jfile = path.join(vaultDir, 'Journal', today + '.md');
  const line = (time, text) => `- ${time} ${text}`;
  const inMinute = (t0, t, t1) => [hm(t0), hm(t1)].includes(t);

  // the first quick note of the day: the note is created from the template, the section added at its end
  const before = files(vaultDir);
  let t0 = new Date();
  let r = await post('/api/capture', { text: 'Idée : appeler Paul pour le devis' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.ok(inMinute(t0, r.body.time, new Date()), 'the time of the PC: ' + r.body.time);
  assert.deepStrictEqual({ id: r.body.id, created: r.body.created }, { id: jid, created: true });
  const t1 = r.body.time;
  assert.strictEqual(fs.readFileSync(jfile, 'utf8'), `---\ntype: journal\n---\n# Journal du ${today}\n\n## Humeur\n\n## Notes rapides\n\n${line(t1, 'Idée : appeler Paul pour le devis')}\n`);
  const after = files(vaultDir);
  assert.deepStrictEqual(Object.keys(after).filter((k) => !(k in before)), [`Journal/${today}.md`], 'only the daily note is new');
  for (const k of Object.keys(before)) assert.strictEqual(after[k], before[k], k + ' untouched');
  assert.strictEqual(srv.vault.notes.get(jid).content, fs.readFileSync(jfile, 'utf8'), 'the brain knows it at once');

  // the second one goes right after the first
  r = await post('/api/capture', { text: 'Rappeler   la mairie' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.created, false);
  const t2 = r.body.time;
  assert.ok(fs.readFileSync(jfile, 'utf8').endsWith(`## Notes rapides\n\n${line(t1, 'Idée : appeler Paul pour le devis')}\n${line(t2, 'Rappeler la mairie')}\n`));
  // the version before is kept (vault.write), with what wrote it
  const hist = (await get('/api/history?id=' + encodeURIComponent(jid))).body.versions;
  assert.ok(hist.length >= 1 && hist[0].reason === 'capture', JSON.stringify(hist));

  // the heading already in the middle of the note (written on the PC): at the end of ITS section, the rest untouched
  const middle = `# ${today}\n\n## Notes rapides\n- 08:00 Café avec Léa\n\n## Bilan\n\nUne bonne journée.\n`;
  assert.strictEqual((await fetch(base + '/api/note', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ id: jid, content: middle }) })).status, 200);
  r = await post('/api/capture', { text: 'Ligne 1\n\n  ligne 2  ' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(fs.readFileSync(jfile, 'utf8'), `# ${today}\n\n## Notes rapides\n- 08:00 Café avec Léa\n${line(r.body.time, 'Ligne 1')}\n  ligne 2\n\n## Bilan\n\nUne bonne journée.\n`, 'several lines stay in one list item');
  // the heading in other letters (« ## notes RAPIDES »): the same section, not a second one
  fs.writeFileSync(jfile, `# ${today}\r\n\r\n## notes RAPIDES\r\n\r\nPas encore de liste.\r\n`);
  await new Promise((ok) => setTimeout(ok, 400)); // the watcher reads it (the route reads the disk anyway)
  r = await post('/api/capture', { text: 'Avec des fins de ligne Windows' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(fs.readFileSync(jfile, 'utf8'), `# ${today}\r\n\r\n## notes RAPIDES\r\n\r\nPas encore de liste.\r\n\r\n${line(r.body.time, 'Avec des fins de ligne Windows')}\r\n`, 'CRLF kept, the section found whatever its letters');

  // refused: nothing written
  const kept = fs.readFileSync(jfile, 'utf8');
  r = await post('/api/capture', { text: 'écrit par le modèle' }, { 'X-Cortex-Chat': 'c1' });
  assert.strictEqual(r.status, 403);
  assert.match(r.body.error, /assistant/);
  for (const body of [{ text: '' }, { text: '  \n ' }, {}, { text: null }]) {
    r = await post('/api/capture', body);
    assert.strictEqual(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, /Écris ou dicte/);
  }
  r = await post('/api/capture', { text: 'a'.repeat(MAX_CAPTURE + 1) });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /trop longue/);
  r = await post('/api/capture', { text: 'b'.repeat(200 * 1024) });
  assert.strictEqual(r.status, 413, 'a far too long body');
  r = await post('/api/capture', '{"text": "pas du JSON');
  assert.ok(r.status >= 400 && r.status < 600);
  assert.strictEqual((await fetch(base + '/api/capture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"sans en-tête"}' })).status, 403, 'anti-CSRF');
  assert.strictEqual(fs.readFileSync(jfile, 'utf8'), kept, 'nothing written by a refused note');

  // a daily note « en ligne uniquement » (OneDrive freed the space): never read, never written
  const realCloud = srv.vault.cloud;
  let asked = [];
  srv.vault.cloud = { isCloudOnly: async (f) => { asked.push(f); return f === jfile; } };
  const mtime = fs.statSync(jfile).mtimeMs;
  r = await post('/api/capture', { text: 'pendant que la note est en ligne' });
  assert.strictEqual(r.status, 409);
  assert.match(r.body.error, /en ligne uniquement/);
  assert.deepStrictEqual(asked, [jfile], 'asked by its attributes');
  assert.strictEqual(fs.statSync(jfile).mtimeMs, mtime);
  // a placeholder of the brain (a cloud note not read yet): refused without even asking
  asked = [];
  srv.vault.cloud = { isCloudOnly: async (f) => { asked.push(f); return false; } };
  srv.vault.notes.get(jid).textStatus = 'cloud';
  r = await post('/api/capture', { text: 'toujours en ligne' });
  assert.strictEqual(r.status, 409);
  assert.deepStrictEqual(asked, []);
  delete srv.vault.notes.get(jid).textStatus;
  r = await post('/api/capture', { text: 'de retour sur le PC' });
  assert.strictEqual(r.status, 200, 'on the PC again: written');
  assert.deepStrictEqual(asked, [jfile]);
  srv.vault.cloud = realCloud;

  // « Note du jour » (POST /api/daily) keeps an existing note as it is
  const daily = fs.readFileSync(jfile, 'utf8');
  assert.deepStrictEqual((await post('/api/daily', {})).body, { ok: true, id: jid });
  assert.strictEqual(fs.readFileSync(jfile, 'utf8'), daily);

  // ---------- what the phone reads ----------
  // the notes changed last: Markdown notes of the brain, newest first, never a template
  fs.utimesSync(path.join(vaultDir, 'Réunion.md'), new Date(Date.now() - 864e5), new Date(Date.now() - 864e5));
  srv.vault._load(path.join(vaultDir, 'Réunion.md'));
  let rec = (await get('/api/notes?recent=30')).body.notes;
  assert.strictEqual(rec[0].id, jid, 'the journal was just written');
  assert.ok(rec.some((n) => n.id === '@Cours/Cours'), 'a plugged folder is part of the brain');
  assert.ok(!rec.some((n) => n.isTemplate || n.kind !== 'md'), 'no template, no PDF');
  assert.ok(srv.vault.notes.has('Hubs/Index') && !rec.some((n) => /^(Hubs|Thèmes)\//.test(n.id)), 'no hub or theme rewritten by Cortex');
  for (let i = 1; i < rec.length; i++) assert.ok(rec[i - 1].mtime >= rec[i].mtime, 'newest first');
  assert.strictEqual((await get('/api/notes?recent=2')).body.notes.length, 2);
  assert.strictEqual((await get('/api/notes?recent=5000')).body.notes.length, rec.length, 'capped, never more than the notes');
  assert.ok(Array.isArray((await get('/api/notes')).body.notes), 'the explorer\'s list is still there');

  // a note: its text, and whether its boxes are the user's (lib/tasks.js)
  let n = (await get('/api/note?text=1&id=' + encodeURIComponent('Projets/Alpha'))).body;
  assert.strictEqual(n.tasks, true);
  assert.deepStrictEqual(n.outgoing.map((o) => [o.target, o.id]), [['Réunion', 'Réunion'], ['Inconnue', null]]);
  assert.strictEqual((await get('/api/note?id=' + encodeURIComponent('@Cours/Cours'))).body.tasks, false, 'a plugged folder: not ticked from Cortex');
  assert.strictEqual((await get('/api/note?id=_templates/Journal')).body.tasks, false);
  // the same route as « Aujourd'hui » ticks a box of the note
  const lines = n.content.split('\n');
  const at = lines.indexOf('- [ ] Écrire le plan');
  r = await post('/api/tasks/toggle', { note: n.id, line: at, raw: lines[at], done: true });
  assert.strictEqual(r.status, 200);
  assert.match(fs.readFileSync(path.join(vaultDir, 'Projets', 'Alpha.md'), 'utf8'), /^- \[x\] Écrire le plan ✅ \d{4}-\d\d-\d\d$/m);
  const cours = (await get('/api/note?id=' + encodeURIComponent('@Cours/Cours'))).body;
  r = await post('/api/tasks/toggle', { note: cours.id, line: 2, raw: '- [ ] Réviser le chapitre 3', done: true });
  assert.strictEqual(r.status, 404, 'never in a plugged folder');
  assert.strictEqual(fs.readFileSync(path.join(mount, 'Cours.md'), 'utf8'), '# Cours\n\n- [ ] Réviser le chapitre 3\n');

  // a PDF: its text for the phone (text=1), and the file itself is not touched (no version kept on the way)
  const pdfId = 'PDF/Facture.pdf';
  const histDir = path.join(vaultDir, '_brain', 'history');
  const versionsOf = () => { try { return fs.readdirSync(histDir, { recursive: true }).filter((f) => /\.pdf$/i.test(f)).length; } catch { return 0; } };
  n = (await get('/api/note?text=1&id=' + encodeURIComponent(pdfId))).body;
  assert.strictEqual(n.textStatus, 'ok');
  assert.match(n.content, /--- page 1 ---\nFacture du plombier 240 euros/);
  assert.strictEqual(n.tasks, false);
  assert.strictEqual(versionsOf(), 0, 'read for the phone: the file is not copied');
  assert.strictEqual((await get('/api/note?id=' + encodeURIComponent(pdfId))).body.content, '', 'the PC\'s viewer shows the file, not the text');
  // online only: no text, and nothing read
  const pdf = srv.vault.notes.get(pdfId);
  Object.assign(pdf, { textStatus: 'cloud', content: '', pages: [] });
  srv.vault.cloud = { isCloudOnly: async () => { throw new Error('the phone must not even ask'); } };
  n = (await get('/api/note?text=1&id=' + encodeURIComponent(pdfId))).body;
  assert.deepStrictEqual([n.textStatus, n.content], ['cloud', '']);
  // a note of a cloud folder not read yet says so too (else an empty note)
  const cloudMd = srv.vault.notes.get('@Cours/Cours');
  Object.assign(cloudMd, { textStatus: 'cloud', content: '' });
  n = (await get('/api/note?text=1&id=' + encodeURIComponent('@Cours/Cours'))).body;
  assert.deepStrictEqual([n.textStatus, n.content, n.tasks], ['cloud', '', false]);
  assert.strictEqual((await get('/api/note?id=Réunion')).body.textStatus, undefined, 'a note on the PC has no status');
  srv.vault.cloud = realCloud;
  // a long text is cut for the phone, and says so
  const big = srv.vault.notes.get('Réunion');
  const was = big.content;
  big.content = 'x'.repeat(300001);
  n = (await get('/api/note?text=1&id=Réunion')).body;
  assert.deepStrictEqual([n.content.length, n.truncated], [300000, true]);
  big.content = was;
  // the search of the view: excerpts with the ranges to highlight
  const found = (await get('/api/search?hits=1&limit=30&q=plombier')).body;
  assert.ok(Array.isArray(found));
  const s = (await get('/api/search?hits=1&limit=30&q=compte%20rendu')).body.find((x) => x.id === 'Réunion');
  assert.ok(s && s.hits[0].ranges.length && s.kind === 'md');
  srv.close(); srv.server.closeAllConnections?.();

  // ---------- behind the door of the mode serveur (lib/remote.js) ----------
  const rv = fs.mkdtempSync(path.join(scratch, 'mn-remote-'));
  w(path.join(rv, 'Idées.md'), '# Idées\n\n- [ ] Une case\n');
  const rs = await startServer({ vaultDir: rv, port: 0, log: () => {}, remote: true });
  const rbase = `http://127.0.0.1:${rs.port}`;
  const far = { 'X-Forwarded-For': '100.64.0.9', Host: 'cortex.tailnet.ts.net' };
  const rget = (p, h) => fetch(rbase + p, { headers: h, redirect: 'manual' });
  const rpost = (p, body, h) => fetch(rbase + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body), redirect: 'manual' });
  assert.strictEqual((await rpost('/api/remote/password', { password: 'mot de passe du téléphone' }, {})).status, 200);
  const rfile = path.join(rv, 'Journal', today + '.md');
  // without a session: nothing read, nothing written
  for (const p of ['/api/notes?recent=30', '/api/note?text=1&id=Id%C3%A9es', '/api/search?hits=1&q=case', '/m.html']) {
    const res = await rget(p, far);
    assert.ok(res.status === 401 || (p === '/m.html' && res.status === 302), p + ' ' + res.status);
  }
  assert.strictEqual((await rpost('/api/capture', { text: 'sans session' }, far)).status, 401);
  assert.strictEqual((await rpost('/api/tasks/toggle', { note: 'Idées', line: 2, raw: '- [ ] Une case', done: true }, far)).status, 401);
  assert.ok(!fs.existsSync(rfile), 'no daily note created from outside');
  // with a session
  const login = await rpost('/api/auth/login', { password: 'mot de passe du téléphone' }, far);
  assert.strictEqual(login.status, 200);
  const me = { ...far, Cookie: login.headers.get('set-cookie').split(';')[0] };
  assert.strictEqual((await rget('/m.html', me)).status, 200);
  assert.ok((await (await rget('/api/notes?recent=30', me)).json()).notes.some((x) => x.id === 'Idées'));
  assert.strictEqual((await (await rget('/api/note?text=1&id=Id%C3%A9es', me)).json()).tasks, true);
  let res = await rpost('/api/capture', { text: 'depuis le téléphone' }, me);
  assert.strictEqual(res.status, 200);
  const rt = (await res.json()).time;
  assert.strictEqual(fs.readFileSync(rfile, 'utf8'), `# ${today}\n\n## Notes rapides\n\n- ${rt} depuis le téléphone\n`, 'no template: a plain daily note');
  assert.strictEqual((await rpost('/api/capture', { text: 'le modèle, à distance' }, { ...me, 'X-Cortex-Chat': 'c9' })).status, 403);
  assert.strictEqual((await fetch(rbase + '/api/capture', { method: 'POST', headers: { ...me, 'Content-Type': 'application/json' }, body: '{"text":"csrf"}' })).status, 403, 'anti-CSRF at a distance too');
  assert.strictEqual((await rpost('/api/tasks/toggle', { note: 'Idées', line: 2, raw: '- [ ] Une case', done: true }, me)).status, 200);
  assert.match(fs.readFileSync(path.join(rv, 'Idées.md'), 'utf8'), /- \[x\] Une case/);
  assert.ok(!fs.readFileSync(rfile, 'utf8').includes('modèle'));
  rs.close(); rs.server.closeAllConnections?.();

  // ---------- the page: no route that would read or fetch a file, its words ----------
  const mjs = fs.readFileSync(path.join(repo, 'public', 'm.js'), 'utf8');
  const mhtml = fs.readFileSync(path.join(repo, 'public', 'm.html'), 'utf8');
  for (const route of ['/api/cloud-read', '/api/file', '/api/office', '/api/drive/read', '/api/mail/attachment']) assert.ok(!mjs.includes(route), `m.js ne doit pas appeler ${route}`);
  assert.match(mjs, /\/api\/note\?text=1&id=/, 'the text only');
  assert.match(mhtml, /id="notesBtn"[^>]*aria-label="[^"]+"[^>]*aria-pressed="false"/);
  assert.ok(!/\bvaults?\b|\bvolumes?\b/i.test(mhtml.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '')), 'one word per thing');

  await browser();
  console.log('mobile notes : OK');
  process.exit(0); // accounts.start() keeps a 20 s timer of its first sync
})().catch((e) => { console.error(e); process.exit(1); });

// ---------- in Chromium, as an iPhone (only where Playwright is installed: not a dependency of Cortex) ----------
async function browser() {
  let pw;
  try { pw = require('playwright'); } catch { console.log('(essai dans le navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('(essai dans le navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'mn-ui-'));
  const today = ymd(new Date());
  w(path.join(vaultDir, 'Projets', 'Alpha.md'), '# Projet Alpha\n\nVoir [[Réunion|la réunion]] et [[Inconnue]]. ![](https://pirate.example/x.png) <img src="/x.png" onerror="window.__xss=1">\n\n- [ ] Écrire le plan\n- [ ] Choisir le nom\n\n`[[pas un lien]]`\n');
  w(path.join(vaultDir, 'Réunion.md'), '# Réunion\n\nCompte rendu du lundi. Retour à [[Alpha]].\n');
  w(path.join(vaultDir, 'Piege.md'), '---\ntitle: Piège <b>gras</b>\n---\n# Piège\n\nTexte <script>window.__xss=2</script> plombier <img src=x onerror="window.__xss=3">\n');
  w(path.join(vaultDir, 'PDF', 'Facture.pdf'), pdfWith('Facture du plombier 240 euros'));
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  await waitPdf(srv.vault);
  const errors = [];
  const asked = [];
  const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (q) => asked.push(q.url()));
  try {
    await page.goto(`http://localhost:${srv.port}/m.html`);
    await page.click('#notesBtn');
    await page.waitForSelector('#nlist .nitem');
    assert.strictEqual(await page.getAttribute('#notesBtn', 'aria-pressed'), 'true');
    assert.strictEqual(await page.getAttribute('#q', 'placeholder'), 'Note rapide…');
    // search as you type: the excerpt highlighted, the rest escaped
    await page.fill('#nq', 'plombier');
    await page.waitForFunction(() => document.querySelectorAll('#nlist .nitem').length === 2);
    assert.ok(await page.$('#nlist mark'));
    assert.strictEqual(await page.$('#nlist b b, #nlist img, #nlist script'), null, 'a title or an excerpt never becomes HTML');
    assert.ok((await page.textContent('#nlist')).includes('Piège <b>gras</b>'), 'the title as text');
    // the PDF: its text
    await page.click('#nlist .nitem >> text=Facture.pdf');
    await page.waitForSelector('#nbody .ntext');
    assert.match(await page.textContent('#nbody'), /Page 1\s*Facture du plombier 240 euros/);
    await page.click('#nback');
    await page.waitForSelector('#nfind:not([hidden])');
    // a note, its link followed, then the phone's back gesture
    await page.fill('#nq', 'alpha');
    await page.waitForSelector('#nlist .nitem b >> text=Alpha');
    await page.click('#nlist .nitem b >> text=Alpha');
    await page.waitForSelector('#nbody .tick');
    assert.strictEqual(await page.textContent('#ntitle'), 'Alpha');
    assert.strictEqual(await page.textContent('#nwhere'), 'Projets · modifiée ' + await page.evaluate(() => dayTime(nstate.open.mtime)));
    assert.strictEqual(await page.$('#nbody img, #nbody script'), null, 'no image, no script');
    assert.ok((await page.textContent('#nbody')).includes('[[pas un lien]]'), 'code stays code');
    await page.click('#nbody a.wl >> text=la réunion');
    await page.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Réunion');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Alpha');
    assert.deepStrictEqual(await page.$$eval('#nbody a.wl', (l) => l.map((a) => [a.textContent, a.classList.contains('miss')])), [['la réunion', false], ['Inconnue', true]]);
    await page.click('#nbody a.wl >> text=Inconnue');
    await page.waitForSelector('#nbody .ninfo >> text=Note introuvable');
    await page.click('#nback');
    await page.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Alpha' && document.querySelector('#nbody .tick'));
    // tick a box: written in the note by the route of « Aujourd'hui »
    const box = await page.$('#nbody input[aria-label="Écrire le plan"]');
    assert.ok(box, 'the box is named by its task');
    const tick = await (await box.evaluateHandle((x) => x.closest('.tick'))).asElement().boundingBox();
    assert.ok(tick.width >= 40 && tick.height >= 40, 'a 40 px touch area: ' + JSON.stringify(tick));
    await page.tap('#nbody input[aria-label="Écrire le plan"]');
    await page.waitForFunction(() => document.querySelector('#nbody input[aria-label="Écrire le plan"]')?.checked && !document.querySelector('#nbody input[data-line]').disabled);
    assert.match(fs.readFileSync(path.join(vaultDir, 'Projets', 'Alpha.md'), 'utf8'), /^- \[x\] Écrire le plan ✅ \d{4}-\d\d-\d\d$/m);
    assert.match(fs.readFileSync(path.join(vaultDir, 'Projets', 'Alpha.md'), 'utf8'), /^- \[ \] Choisir le nom$/m, 'only that one');
    // back to the list (button), then the quick note
    await page.click('#nback');
    await page.waitForSelector('#nfind:not([hidden])');
    await page.fill('#q', 'Acheter du pain');
    await page.click('#send');
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('journal du jour'));
    assert.match(fs.readFileSync(path.join(vaultDir, 'Journal', today + '.md'), 'utf8'), /## Notes rapides\n\n- \d\d:\d\d Acheter du pain\n$/);
    assert.strictEqual(await page.inputValue('#q'), '');
    await page.click('#ntoday');
    await page.waitForFunction(() => document.querySelector('#nbody li')?.textContent.includes('Acheter du pain'));
    assert.strictEqual(await page.textContent('#ntitle'), today);
    assert.strictEqual(await page.textContent('#nbody h2'), 'Notes rapides');
    // the view is kept, like « Aujourd'hui »
    await page.reload();
    await page.waitForSelector('#notes:not([hidden])');
    // touch sizes of what this view adds
    for (const sel of ['#notesBtn', '#nback', '#ntoday', '#nlist .nitem']) {
      const el = await page.$(sel);
      if (!el || !(await el.isVisible())) continue;
      const b = await el.boundingBox();
      assert.ok(b.width >= 40 && b.height >= 40, `${sel} : ${JSON.stringify(b)}`);
    }
    assert.strictEqual(await page.evaluate(() => window.__xss), undefined, 'no script of a note ran');
    assert.ok(!asked.some((u) => !u.startsWith(`http://localhost:${srv.port}/`)), 'nothing from the internet: ' + asked.filter((u) => !u.includes('localhost')).join(' '));
    assert.ok(!asked.some((u) => /\/api\/(file|cloud-read)\b/.test(u)), 'no file read');
    assert.deepStrictEqual(errors, []);
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
}
