// Transférer un mail avec ses pièces jointes (lib/actions.js, lib/accounts.js forwardFiles, public/mail-forward.js) :
// listées et cochées dans la fenêtre, lues dans la boîte au clic sur « Envoyer » seulement, jamais un mail parti sans une
// pièce cochée, jamais deux fois ; une réponse ne joint rien. Un Gmail (faux IMAP hoodiecrow, faux SMTP), un Outlook (faux
// Graph), une boîte copiée par un PC ; puis les pages du PC et du téléphone dans Chromium (sautées sans Playwright).
// Jamais un vrai service. CORTEX_SHOTS : dossier des captures.
/* global document, state, goScreen, openNote, MAIL_WAIT */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const crypto = require('crypto');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-fwd-'));
const inbox = path.join(base, 'pc-in'); const outbox = path.join(base, 'pc-out');
Object.assign(process.env, { CORTEX_DATA_DIR: path.join(base, 'data'), CORTEX_PCMAIL_DIR: inbox, CORTEX_PCMAIL_OUTBOX: outbox });
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const F = require(repo + '/public/mail-forward');

const once = () => crypto.randomBytes(16).toString('hex');
const plain = (s) => 'plain:' + Buffer.from(s).toString('base64');
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };
const b64 = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const wrap = (buf) => buf.toString('base64').replace(/.{76}/g, '$&\r\n');
const eml = ({ from, to = 'moi@gmail.com', subject, date, id, text, files = [] }) => Buffer.from([
  `From: ${from}`, `To: ${to}`, `Subject: ${b64(subject)}`, `Date: ${date.toUTCString()}`, `Message-ID: ${id}`, 'MIME-Version: 1.0',
  ...(files.length ? ['Content-Type: multipart/mixed; boundary=XX', '', '--XX', 'Content-Type: text/plain; charset=utf-8', '', text,
    ...files.flatMap((f) => ['--XX', `Content-Type: ${f.type}; name="${f.name}"`, `Content-Disposition: attachment; filename="${f.name}"`, 'Content-Transfer-Encoding: base64', '', wrap(f.data)]), '--XX--', '']
    : ['Content-Type: text/plain; charset=utf-8', '', text, '']),
].join('\r\n'));
// les pièces d'un mail reçu par le faux SMTP : { nom: octets }
function filesIn(raw) {
  const out = {};
  const mark = /boundary="?([^"\r\n;]+)/.exec(raw)?.[1];
  for (const part of mark ? raw.split('--' + mark) : []) {
    const name = /filename="?([^"\r\n]+?)"?\r\n/.exec(part)?.[1];
    if (name) out[name] = Buffer.from(part.slice(part.indexOf('\r\n\r\n')).replace(/\s/g, ''), 'base64');
  }
  return out;
}
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(3000)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), crypto.randomBytes(500)]);
const EXE = Buffer.from('MZ faux programme');
const day = (n, h = 9) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d; };

// ---------- la liste, sans page ----------
{
  const att = [{ part: '2', name: 'plan.pdf', type: 'application/pdf', size: 3000 }, { part: '3', name: 'photo.png', type: 'image/png', size: 500 }];
  const all = F.parts(att);
  assert.deepStrictEqual(F.picked(all), [{ n: 0, name: 'plan.pdf' }, { n: 1, name: 'photo.png' }], 'cochées d\'office');
  all[0].on = false;
  assert.deepStrictEqual(F.picked(F.parts(att, all)), [{ n: 1, name: 'photo.png' }], 'le choix reste');
  assert.deepStrictEqual(F.parts([{ name: 'autre.pdf' }], all).map((x) => x.on), [true], 'un autre fichier à cette place : coché, et montré');
  assert.strictEqual(F.summary(all), '1 sur 2 part, 1 Ko');
  for (const n of ['a.exe', 'facture.pdf.JS', 'x.vbs', 'y.lnk ']) assert.ok(F.risky({ name: n }), n);
  assert.ok(F.risky({ name: 'sans-nom', type: 'application/x-msdownload' }));
  for (const n of ['a.pdf', 'exe.docx', 'json.txt', 'a.zip']) assert.ok(!F.risky({ name: n }), n);
}

// ---------- faux Graph ----------
const graph = { calls: [], reads: [], broken: false };
const files = { A1: { id: 'A1', name: 'sujet.pdf', contentType: 'application/pdf', data: PDF }, A2: { id: 'A2', name: 'film.mp4', contentType: 'video/mp4', size: 5 * 1048576, data: Buffer.alloc(10) } };
const oMail = { id: 'G1', internetMessageId: '<d1@lycee.fr>', subject: 'Devoir de maths', receivedDateTime: day(2).toISOString(), hasAttachments: true, from: { emailAddress: { name: 'M. Durand', address: 'prof@lycee.fr' } }, toRecipients: [{ emailAddress: { address: 'moi@outlook.fr' } }], body: { contentType: 'text', content: 'Pour lundi.' } };
const ms = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/consumers/')) return json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    const p = u.pathname.replace('/v1.0', '');
    if (req.method !== 'GET') graph.calls.push([req.method, p, body ? JSON.parse(body) : null]);
    if (p.startsWith('/me/mailFolders/')) return json(200, { id: p.split('/').pop().toUpperCase() });
    if (p === '/me/messages' && req.method === 'GET') {
      if (/internetMessageId/.test(u.searchParams.get('$filter') || '')) return json(200, { value: [{ id: 'G1', parentFolderId: 'IN', receivedDateTime: oMail.receivedDateTime }] });
      return u.searchParams.get('$count') ? json(200, { '@odata.count': 1, value: [] }) : json(200, { value: u.searchParams.get('$filter') ? [] : [oMail] });
    }
    if (p === '/me/messages/G1/attachments') return json(200, { value: Object.values(files).map(({ data, ...f }) => ({ '@odata.type': '#microsoft.graph.fileAttachment', isInline: false, size: data.length, ...f })) });
    const one = /^\/me\/messages\/G1\/attachments\/(\w+)\/\$value$/.exec(p);
    if (one) {
      graph.reads.push(one[1]);
      if (graph.broken) return json(404, { error: { message: 'ErrorItemNotFound' } });
      res.writeHead(200); return res.end(files[one[1]].data);
    }
    if (p === '/me/calendars') return json(200, { value: [] });
    if (req.method === 'POST') return json(201, { id: 'R' + graph.calls.length });
    return json(200, {});
  });
});

(async () => {
  const smtp = await require('./fakes/smtp').fakeSmtp();
  const messages = [
    { raw: eml({ from: 'moi@gmail.com', to: 'ami@amis.fr', subject: 'Salut', date: day(9), id: '<s1@gmail.com>', text: 'Bonjour' }), 'X-GM-LABELS': ['\\Sent'] },
    { raw: eml({ from: 'Cabinet <secretariat@cabinet.fr>', subject: 'Votre dossier', date: day(0, 0), id: '<abc@cabinet.fr>', text: 'Voici les pièces.', files: [
      { name: 'plan.pdf', type: 'application/pdf', data: PDF }, { name: 'photo.png', type: 'image/png', data: PNG }, { name: 'outil.exe', type: 'application/octet-stream', data: EXE }] }), 'X-GM-LABELS': ['\\Inbox'] },
    { raw: eml({ from: 'Club <chef@club.fr>', subject: 'Match', date: day(1), id: '<m1@club.fr>', text: 'Samedi.' }), 'X-GM-LABELS': ['\\Inbox'] },
  ];
  const imap = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: {
    Brouillons: { 'special-use': '\\Drafts', messages: [] }, Corbeille: { 'special-use': '\\Trash', messages: [] }, 'Tous les messages': { 'special-use': '\\All', messages } } } } } } });
  await new Promise((r) => imap.listen(0, '127.0.0.1', r));
  await new Promise((r) => ms.listen(0, '127.0.0.1', r));
  process.env.CORTEX_MS_LOGIN = `http://127.0.0.1:${ms.address().port}/consumers`;
  process.env.CORTEX_MS_GRAPH = `http://127.0.0.1:${ms.address().port}/v1.0`;
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir);
  fs.writeFileSync(path.join(vaultDir, 'Liste.txt'), 'pain, lait');
  const dir = require(repo + '/lib/items').dataDir(vaultDir);
  fs.mkdirSync(path.join(dir, 'mail'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([
    { id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: plain('testpass'), host: '127.0.0.1', port: imap.address().port, secure: false, smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: false },
    { id: 'o1', type: 'outlook', label: 'Outlook', user: 'moi@outlook.fr', write: true, clientId: 'c', secret: plain('{"refresh":"rt"}') }]));
  fs.mkdirSync(path.join(inbox, 'moi@ecole.fr'), { recursive: true });
  fs.writeFileSync(path.join(inbox, 'moi@ecole.fr', '1.jsonl'), JSON.stringify({ key: 'k1', date: day(3).toISOString(), subject: 'Note de partiel', from: { name: 'Scolarité', address: 'scolarite@ecole.fr' }, to: [{ address: 'moi@ecole.fr' }], labels: ['Boîte de réception'], messageId: '<k1@ecole.fr>', text: 'Ta note' }) + '\n');
  const claude = require(repo + '/lib/ai-claude');
  claude.status = async () => ({ loggedIn: false });

  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const { deps } = srv.accounts;
  deps.secrets = { ...deps.secrets, protect: async (s) => plain(String(s)) };
  const reads = []; // chaque pièce Gmail lue
  let fail = null; // (nom) => l'erreur à rendre, ou des octets
  const real = deps.mail.fetchAttachment;
  deps.mail = { ...deps.mail, fetchAttachment: async (o) => { reads.push(o.att.name); const f = fail?.(o.att.name); if (f instanceof Error) throw f; return f || real(o); } };
  const post = async (body, headers = {}) => {
    const r = await fetch(srv.url + '/api/mail/reply', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const tree = (d) => fs.readdirSync(d, { recursive: true }).map(String).sort();
  let chrome = null;
  try {
    for (const id of ['g1', 'o1']) await srv.accounts.sync(id);
    await srv.accounts.syncPc();
    assert.deepStrictEqual(srv.accounts.list().map((a) => a.error), [null, null, null]);
    const idOf = (subject) => [...srv.vault.items.values()].find((x) => x.kind === 'mail' && x.mail.subject === subject).id;
    const doc = idOf('Votre dossier'); const devoir = idOf('Devoir de maths'); const note = idOf('Note de partiel');
    const P = [{ n: 0, name: 'plan.pdf' }, { n: 1, name: 'photo.png' }, { n: 2, name: 'outil.exe' }];
    const fwd = (o) => ({ id: doc, forward: true, to: 'ami@amis.fr', body: 'Pour toi', once: once(), mailFiles: P.slice(0, 2), ...o });
    const before = tree(vaultDir);

    // ---------- vérifier : la liste entière, rien de lu ----------
    {
      const c = await post(fwd({ check: true }));
      assert.deepStrictEqual([c.status, c.to, c.subject, c.unknown], [200, 'ami@amis.fr', 'Tr: Votre dossier', []]);
      assert.deepStrictEqual(c.mailFiles.map((f) => [f.n, f.name, f.type]), [[0, 'plan.pdf', 'application/pdf'], [1, 'photo.png', 'image/png'], [2, 'outil.exe', 'application/octet-stream']]);
      assert.ok(c.mailFiles.every((f) => f.size > 0 && !('part' in f)));
      assert.match(c.mailNote, /image dans le texte/);
      assert.ok(!/pas encore cherché/.test(c.mailNote));
      assert.deepStrictEqual([reads, smtp.mails.length], [[], 0], 'ni lu, ni envoyé');
    }
    // ---------- l'envoi : les pièces cochées, au bit près ----------
    {
      const o = fwd();
      const r = await post(o);
      assert.deepStrictEqual([r.status, r.sent, smtp.mails.length], [200, true, 1]);
      assert.deepStrictEqual(reads, ['plan.pdf', 'photo.png']);
      const got = filesIn(smtp.mails[0].raw);
      assert.deepStrictEqual(Object.keys(got), ['plan.pdf', 'photo.png'], 'celle qui est décochée ne part pas');
      assert.ok(got['plan.pdf'].equals(PDF) && got['photo.png'].equals(PNG));
      assert.match(smtp.mails[0].raw, /Content-Type: application\/pdf/);
      assert.strictEqual((await post(o)).again, true);
      assert.deepStrictEqual([smtp.mails.length, reads.length], [1, 2], 'même demande : ni reparti, ni relu');
      const l = fs.readFileSync(path.join(dir, 'actions.log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
      assert.deepStrictEqual([l.what, l.files], ['mail transféré', ['plan.pdf', 'photo.png']]);
    }
    // sans aucune pièce, avec un fichier du cerveau
    assert.strictEqual((await post(fwd({ mailFiles: [], files: ['Liste.txt'] }))).status, 200);
    assert.deepStrictEqual(Object.keys(filesIn(smtp.mails[1].raw)), ['Liste.txt']);
    // ---------- une réponse ne joint rien du mail ----------
    assert.strictEqual((await post({ id: doc, once: once(), body: 'Merci' })).status, 200);
    assert.deepStrictEqual([filesIn(smtp.mails[2].raw), reads.length], [{}, 2]);
    // ---------- ce qui est refusé, sans rien lire ----------
    assert.strictEqual((await post({ id: doc, once: once(), body: 'x', mailFiles: P })).status, 400, 'des pièces sans transfert');
    assert.strictEqual((await post(fwd({ mailFiles: undefined }))).status, 400, 'une page qui ne dit pas quelles pièces');
    assert.match((await post(fwd({ to: '' }))).error, /destinataire/, 'jamais renvoyé à l\'expéditeur');
    assert.strictEqual((await post(fwd(), { 'X-Cortex-Chat': 'c1' })).status, 403, 'pas l\'assistant');
    for (const bad of [[{ n: 0, name: 'autre.pdf' }], [{ n: 9, name: 'plan.pdf' }], [null], 'plan.pdf']) assert.strictEqual((await post(fwd({ mailFiles: bad }))).status, 400, JSON.stringify(bad));
    assert.deepStrictEqual((await post(fwd({ to: 'nouveau@x.fr' }))).unknown, ['nouveau@x.fr']);
    assert.strictEqual((await post(fwd({ to: 'secretariat@cabinet.fr' }))).status, 409, 'des pièces, même vers l\'expéditeur : l\'adresse se confirme');
    assert.deepStrictEqual([smtp.mails.length, reads.length], [3, 2]);
    reads.length = 0;
    // ---------- une pièce pas lue : rien ne part, la raison, et le même numéro resert ----------
    {
      const o = fwd();
      fail = (n) => (n === 'photo.png' ? new Error('Connexion impossible au serveur de mails : getaddrinfo ENOTFOUND imap') : null);
      const r = await post(o);
      assert.deepStrictEqual([r.status, r.piece, r.unsure], [400, 1, undefined]);
      assert.match(r.error, /^« photo\.png » n'a pas été lue : .+[^.]\. Réessaie, ou décoche cette pièce\.$/);
      assert.ok(!/ENOTFOUND/.test(r.error), r.error);
      assert.strictEqual(smtp.mails.length, 3, 'pas un mail sans sa pièce');
      fail = (n) => (n === 'plan.pdf' ? Buffer.alloc(0) : null);
      assert.deepStrictEqual([(await post(o)).piece, smtp.mails.length], [0, 3], 'un fichier vide n\'est pas la pièce');
      // plus gros que ce que la boîte annonçait
      fail = (n) => (n === 'photo.png' ? Buffer.alloc(20 * 1048576) : null);
      const big = await post(o);
      assert.match(big.error, /dépasser 20 Mo/); assert.strictEqual(big.piece, 1);
      fail = null;
      assert.strictEqual((await post(o)).status, 200, 'réessayé, le même once');
      assert.strictEqual(smtp.mails.length, 4);
      // la connexion lâche après l'envoi : jamais reparti seul
      smtp.mode = 'lost';
      const d = fwd();
      assert.strictEqual((await post(d)).unsure, true);
      smtp.mode = 'ok';
      assert.strictEqual((await post(d)).unsure, true);
      assert.strictEqual(smtp.mails.length, 5);
    }
    // ---------- annoncé trop lourd : dit à la vérification, avec la liste ----------
    {
      const { att } = srv.vault.items.get(doc).mail;
      const was = att[0].size;
      att[0].size = 21 * 1048576;
      const c = await post(fwd({ check: true }));
      assert.match(c.error, /trop lourdes : 21,0 Mo.*20 Mo.*Décoches-en/);
      assert.strictEqual(c.mailFiles.length, 3, 'la liste reste');
      assert.strictEqual((await post(fwd({ check: true, mailFiles: P.slice(1) }))).status, 200);
      att[0].size = was;
      // les pièces d'un vieux mail, pas encore relevées
      const it = srv.vault.items.get(doc);
      it.mail.attUnlisted = true;
      const real1 = srv.accounts.mailState;
      srv.accounts.mailState = () => ({});
      assert.match((await post(fwd({ check: true }))).mailNote, /pas encore cherché/);
      srv.accounts.mailState = real1; delete it.mail.attUnlisted;
    }
    // ---------- un brouillon les garde aussi ----------
    {
      const r = await post(fwd({ draft: true }));
      assert.deepStrictEqual([r.status, r.box, smtp.mails.length], [200, '[Gmail]/Brouillons', 5]);
    }
    // ---------- Outlook, par Graph ----------
    {
      const o = { id: devoir, forward: true, to: 'ami@amis.fr', body: 'Pour toi', once: once(), mailFiles: [{ n: 0, name: 'sujet.pdf' }] };
      const c = await post({ ...o, check: true, mailFiles: [{ n: 0, name: 'sujet.pdf' }, { n: 1, name: 'film.mp4' }] });
      assert.match(c.error, /« film\.mp4 » fait 5,0 Mo.*3 Mo/); assert.deepStrictEqual([c.piece, c.mailFiles.length], [1, 2]);
      assert.match((await post({ ...o, check: true })).mailNote, /OneDrive/);
      assert.deepStrictEqual(graph.reads, []);
      graph.calls = []; graph.broken = true;
      const no = await post(o);
      assert.deepStrictEqual([no.status, no.piece, graph.calls], [400, 0, []], 'rien d\'écrit chez Microsoft');
      graph.broken = false;
      assert.strictEqual((await post(o)).status, 200);
      const put = graph.calls.filter(([, p]) => p.endsWith('/attachments'));
      assert.deepStrictEqual(put.map(([, , b]) => b.name), ['sujet.pdf']);
      assert.ok(Buffer.from(put[0][2].contentBytes, 'base64').equals(PDF));
      assert.match(graph.calls.at(-1)[1], /\/send$/);
      assert.strictEqual(graph.calls.filter(([, p]) => p.endsWith('/send')).length, 1);
      graph.calls = [];
      await post({ id: devoir, once: once(), body: 'Merci' });
      assert.ok(!graph.calls.some(([, p]) => p.endsWith('/attachments')), 'une réponse Outlook ne joint rien');
    }
    // ---------- l'Outlook d'un PC : dit, rien en file ----------
    assert.match((await post({ id: note, forward: true, to: 'ami@amis.fr', body: 'x', once: once(), mailFiles: [] })).error, /ne sait que répondre/);
    assert.ok(!fs.existsSync(outbox) || !fs.readdirSync(outbox).length);
    // ---------- rien dans le dossier de notes, rien sur le disque ----------
    assert.deepStrictEqual(tree(vaultDir).filter((f) => !before.includes(f) && !/^(_brain|\.cortex)/.test(f)), []);
    const marks = [PDF.subarray(20, 60), PNG.subarray(20, 60)];
    for (const f of tree(path.join(base, 'data'))) { const file = path.join(base, 'data', f); if (fs.statSync(file).isFile()) { const b = fs.readFileSync(file); assert.ok(!marks.some((m) => b.includes(m)), 'une pièce sur le disque : ' + f); } }
    console.log('transfert, routes : OK');

    // ---------- les pages ----------
    const skip = (why) => { if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); console.log('transfert, pages : sauté, ' + why); };
    let pw;
    try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
    try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
    const errors = [];
    const shots = process.env.CORTEX_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const watch = (page) => {
      page.setDefaultTimeout(8000);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (q) => { if (!q.url().startsWith(`http://localhost:${srv.port}`) && !q.url().startsWith(srv.url) && !/^(data|blob):/.test(q.url())) errors.push('requête : ' + q.url()); });
    };
    const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

    const reset = () => { smtp.mails.length = 0; reads.length = 0; fail = null; };

    for (const theme of ['light', 'dark']) {
      reset();
      const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((t) => { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); }, theme);
      const page = await ctx.newPage();
      watch(page);
      const open = async () => {
        await page.goto(srv.url + '/', { waitUntil: 'load' });
        await page.waitForFunction(() => typeof goScreen === 'function' && state.notes.length >= 1);
        await page.evaluate(() => { Object.assign(MAIL_WAIT, { tick: 60, archive: 700, busy: 150, lost: 100 }); return goScreen('mails'); });
      };
      const read = async (id) => { await page.evaluate((i) => openNote(i), id); await until(() => page.evaluate((i) => state.current?.id === i && document.querySelector('#docBody .mv'), id), 'le mail ouvert'); };
      const forward = async (id) => { await read(id); await page.click('#mailActs [data-ma="more"]'); await page.click('#frameMenu [role="menuitem"]:has-text("Transférer")'); };
      const ticks = () => page.$$eval('#mrParts [data-part]', (l) => l.map((x) => x.checked));
      await open();
      await until(() => page.evaluate(() => document.querySelectorAll('#mlList .ml').length >= 3), 'la liste');
      await forward(doc);
      // avant même l'adresse : les pièces, leur taille, toutes cochées
      assert.deepStrictEqual(await ticks(), [true, true, true]);
      assert.match(await page.textContent('#mrParts'), /les 3 partent.*plan\.pdf.*3 Ko.*photo\.png.*outil\.exe.*programme/s);
      assert.strictEqual(await page.locator('#mrParts .fw-risk').count(), 1, 'prévenu, pas bloqué');
      await page.fill('#mrTo', 'ami@amis.fr');
      await page.fill('#mrText', 'Regarde le plan.');
      await until(() => page.isEnabled('#mrSend'), 'Envoyer');
      await shot(page, `pc-${theme}-1-pieces`);
      await page.focus('#mrParts [data-part="2"]');
      await page.keyboard.press('Space');
      assert.deepStrictEqual(await ticks(), [true, true, false]);
      assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.part), '2', 'le clavier reste sur la case');
      assert.match(await page.textContent('#mrParts'), /2 sur 3 partent/);
      // rechargée : le choix est gardé
      await open(); await read(doc);
      assert.deepStrictEqual(await ticks(), [true, true, false]);
      await until(() => page.isEnabled('#mrSend'), 'Envoyer');
      assert.deepStrictEqual([reads, smtp.mails.length], [[], 0], 'ouvrir, cocher, recharger ne lit rien');
      // annuler pendant le compte à rebours : rien de lu
      await page.evaluate(() => { MAIL_WAIT.tick = 1000; });
      await page.click('#mrSend');
      await page.waitForTimeout(500);
      await page.click('#mrCancel');
      await page.evaluate(() => { MAIL_WAIT.tick = 60; });
      assert.deepStrictEqual([reads, smtp.mails.length], [[], 0]);
      // une pièce pas lue : dite, marquée, le mail n'est pas parti
      fail = (n) => (n === 'photo.png' ? new Error("Ce mail n'est plus dans ta boîte (supprimé depuis la synchronisation).") : null);
      await page.click('#mrSend');
      await until(async () => /photo\.png.*pas été lue/.test(await page.textContent('#mrSay')), 'la raison');
      assert.strictEqual(await page.textContent('#mrSend'), 'Réessayer');
      assert.match(await page.textContent('#mrParts .fw-row.bad'), /photo\.png/);
      assert.strictEqual(smtp.mails.length, 0);
      await shot(page, `pc-${theme}-2-pas-lue`);
      // retirée, puis envoyé
      await page.uncheck('#mrParts [data-part="1"]');
      await until(() => page.isEnabled('#mrSend'), 'Envoyer');
      assert.strictEqual(await page.isVisible('#mrBad'), false);
      await page.click('#mrSend');
      await until(async () => /Mail transféré à ami@amis\.fr/.test(await page.textContent('#mailReply')), 'transféré');
      assert.deepStrictEqual(smtp.mails.map((m) => Object.keys(filesIn(m.raw))), [['plan.pdf']]);
      // l'Outlook d'un PC : la raison à la place de la fenêtre
      await forward(note);
      assert.match(await page.textContent('#mrOnly'), /ne sait que répondre/);
      assert.strictEqual(await page.locator('#mrText').count(), 0);
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'mrOnly');
      await shot(page, `pc-${theme}-3-outlook-du-pc`);
      // Outlook : trop lourd pour lui, la case à décocher
      await forward(devoir);
      await page.fill('#mrTo', 'ami@amis.fr');
      await until(async () => /film\.mp4.*3 Mo/.test(await page.textContent('#mrSay')), 'trop lourd');
      assert.strictEqual(await page.isDisabled('#mrSend'), true);
      await page.uncheck('#mrParts [data-part="1"]');
      await page.fill('#mrText', 'Le sujet');
      await until(() => page.isEnabled('#mrSend'), 'Envoyer');
      // une réponse ordinaire : aucune liste
      await read(doc);
      await page.click('[data-ma="reply"]');
      await until(() => page.isVisible('#mrText'), 'la réponse');
      assert.strictEqual(await page.isVisible('#mrParts'), false);
      await ctx.close();
    }
    console.log('transfert, PC : OK');

    for (const scheme of ['light', 'dark']) {
      reset();
      const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, colorScheme: scheme, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      const m = await ctx.newPage();
      watch(m);
      await m.clock.install();
      const asked = [];
      m.on('request', (q) => { if (q.url().endsWith('/api/mail/reply') && !q.postDataJSON().check) asked.push(q.postDataJSON()); });
      const forward = async (subject) => {
        await m.locator('#mlist .ml', { hasText: subject }).click();
        await m.waitForSelector('#mailIn .mv-body');
        await m.click('#mMore'); await m.click('#mFwd');
        await m.waitForSelector('#replyBox:not([hidden])');
      };
      const says = (sel, re) => m.waitForFunction(([s, r]) => new RegExp(r, 's').test(document.querySelector(s)?.textContent || ''), [sel, re.source]);
      await m.goto(`http://localhost:${srv.port}/m.html`, { waitUntil: 'load' });
      await m.click('#mailsTab'); await m.waitForSelector('#mlist .ml');
      await forward('Votre dossier');
      await says('#rParts', /les 3 partent.*plan\.pdf.*photo\.png.*outil\.exe.*programme/);
      await m.fill('#rTo', 'ami@amis.fr');
      await m.fill('#rBody', 'Regarde le plan.');
      await m.clock.runFor(1000);
      await m.waitForSelector('#rSend:not([disabled])');
      await shot(m, `tel-${scheme}-1-pieces`);
      const box = await m.locator('#rParts .fw-row').first().boundingBox();
      assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, 'une cible pour le pouce, dans l\'écran');
      await m.uncheck('#rParts [data-part="2"]');
      await says('#rParts', /2 sur 3 partent/);
      await m.waitForSelector('#rSend:not([disabled])');
      // fermée, reprise : le choix est gardé
      await m.reload({ waitUntil: 'load' });
      await m.waitForSelector('#mlist .kept'); await m.click('#mlist .kept');
      await m.waitForSelector('#rSend:not([disabled])');
      assert.deepStrictEqual(await m.$$eval('#rParts [data-part]', (l) => l.map((x) => x.checked)), [true, true, false]);
      assert.deepStrictEqual([reads, asked.length], [[], 0]);
      fail = (n) => (n === 'photo.png' ? new Error("Cette pièce jointe n'est plus dans le mail.") : null);
      await m.click('#rSend');
      await m.clock.runFor(6000);
      await says('#rSay', /Pas envoyé.*photo\.png.*décoche/);
      assert.match(await m.textContent('#rParts .fw-row.bad'), /photo\.png/);
      assert.strictEqual(smtp.mails.length, 0);
      await shot(m, `tel-${scheme}-2-pas-lue`);
      await m.uncheck('#rParts [data-part="1"]');
      await m.waitForSelector('#rSend:not([disabled])');
      await m.click('#rSend');
      await m.clock.runFor(6000);
      await gone(m, '#replyBox');
      assert.deepStrictEqual(smtp.mails.map((x) => Object.keys(filesIn(x.raw))), [['plan.pdf']]);
      await m.reload({ waitUntil: 'load' }); await m.waitForSelector('#mlist .ml');
      await forward('Note de partiel');
      await says('#rSay', /ne sait que répondre/);
      assert.deepStrictEqual([await m.isVisible('#rSend'), await m.isVisible('#rBody')], [false, false]);
      await shot(m, `tel-${scheme}-3-outlook-du-pc`);
      await ctx.close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('transfert, téléphone : OK');
  } finally {
    if (chrome) await chrome.close().catch(() => {});
    srv.close(); srv.server.closeAllConnections?.();
    imap.close(); smtp.close(); ms.close(); ms.closeAllConnections?.();
  }
})().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e); process.exit(1); });
async function gone(m, sel) { await m.waitForSelector(sel, { state: 'hidden' }); }
