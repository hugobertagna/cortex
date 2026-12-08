// A mail's attachments on Outlook / Hotmail, against a fake Microsoft (login + Graph): the sync lists them (name, type,
// size) without ever fetching one (no $value, never contentBytes), inline images and attached mails left out, older
// mails get theirs listed later (a part per sync), one is fetched at the click: its text (« Lire », read_mail_attachment)
// or the file put in the notes (« Ranger dans mes notes », the user's click only); a mail moved since is found again.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'olatt-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');

// a one-page PDF whose text is that line
function pdfWith(text) {
  const stream = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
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
const PDF = pdfWith('Rendez-vous le 12 janvier a 14h30 au gymnase Jean Moulin');
const DOCX = fs.readFileSync(path.join(repo, 'test', 'fixtures', 'docs', 'Contrat.docx'));
const TXT = Buffer.from('Rendez-vous à 14h, salle B.\n');
const OLE = Buffer.from('d0cf11e0a1b11ae1000000000000000000', 'hex');

// ---------- the fake mailbox ----------
const FILE = '#microsoft.graph.fileAttachment';
const file = (id, name, contentType, bytes, extra = {}) => ({ '@odata.type': FILE, id, name, contentType, size: bytes.length + 200, isInline: false, bytes, ...extra });
const msg = (id, mid, subject, at, attachments = [], extra = {}) => ({
  id, internetMessageId: mid, subject, receivedDateTime: at, from: { emailAddress: { name: 'Club', address: 'club@basket.fr' } },
  toRecipients: [{ emailAddress: { address: 'moi@outlook.fr' } }], body: { contentType: 'text', content: `Texte de « ${subject} ».` },
  parentFolderId: 'INBOX', categories: [], hasAttachments: attachments.some((a) => !a.isInline), attachments, ...extra,
});
let msgs = [
  msg('AAMk-conv', '<conv@basket.fr>', 'Convocation match', '2026-12-01T18:00:00Z', [
    file('AT-conv-1', 'Convocation été.pdf', 'application/pdf', PDF),
    file('AT-conv-logo', 'image001.png', 'image/png', Buffer.from('89504e47', 'hex'), { isInline: true }), // the logo shown in the mail
    file('AT-conv-2', 'notes.txt', 'text/plain', TXT),
    { '@odata.type': '#microsoft.graph.itemAttachment', id: 'AT-conv-item', name: 'Re: plan', contentType: null, size: 9000, isInline: false },
    { '@odata.type': '#microsoft.graph.referenceAttachment', id: 'AT-conv-ref', name: 'Photos du match', contentType: null, size: 0, isInline: false },
    file('AT-conv-3', 'setup.exe', 'application/octet-stream', Buffer.from('4d5a9000', 'hex')),
  ]),
  msg('AAMk-contrat', '<contrat@acme.fr>', 'Contrat ACME', '2026-11-28T09:00:00Z', [file('AT-ctr-1', 'Contrat.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', DOCX)]),
  msg('AAMk-signature', '<sig@ami.fr>', 'Photo de signature', '2026-11-27T09:00:00Z', [file('AT-sig', 'image002.jpg', 'image/jpeg', Buffer.from('ffd8ff', 'hex'), { isInline: true })]),
  msg('AAMk-dossier', '<dossier@mairie.fr>', 'Dossier mairie', '2026-11-20T09:00:00Z', [
    file('AT-dos-1', 'Convocation M. Dupont', 'application/pdf', pdfWith('Dossier de M. Dupont')),
    file('AT-dos-2', 'budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', OLE),
    file('AT-dos-3', 'film.mp4', 'video/mp4', Buffer.from('00'), { size: 40 * 1024 * 1024 }),
    file('AT-dos-4', 'menteur.txt', 'text/plain', Buffer.alloc(5000, 'a'), { size: 50 }),
  ]),
  msg('AAMk-weekend', '<we@ami.fr>', 'Week-end', '2026-11-10T18:00:00Z'),
  msg('AAMk-junk', '<spam@x.fr>', 'Gagnez', '2026-11-05T18:00:00Z', [file('AT-junk', 'virus.pdf', 'application/pdf', PDF)], { parentFolderId: 'JUNK' }),
];
const calls = []; let sentBytes = false; const failing = new Set(); // mails whose attachments the fake fails to list
const dropping = new Set(); // ... or whose connection it cuts (Graph out of reach)
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const pick = (o, sel) => (sel ? Object.fromEntries(Object.entries(o).filter(([k]) => k === '@odata.type' || sel.split(',').includes(k))) : o);
const srvMs = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/consumers/')) return json(res, 200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    if (req.headers.authorization !== 'Bearer at') return json(res, 401, { error: { message: 'bad token' } });
    const p = decodeURIComponent(u.pathname.replace('/v1.0', ''));
    calls.push(p + u.search);
    if (p === '/me/mailFolders/junkemail') return json(res, 200, { id: 'JUNK' });
    if (p === '/me/mailFolders/deleteditems') return json(res, 200, { id: 'DEL' });
    if (p === '/me/messages') {
      if (u.searchParams.get('$count')) return json(res, 200, { '@odata.count': msgs.length, value: [] });
      let list = [...msgs].sort((a, b) => b.receivedDateTime.localeCompare(a.receivedDateTime));
      const flt = u.searchParams.get('$filter') || '';
      const byMid = flt.match(/^internetMessageId eq '(.*)'$/);
      if (byMid) list = list.filter((m) => m.internetMessageId === byMid[1].replace(/''/g, "'"));
      else if (flt) {
        const m = flt.match(/^receivedDateTime (ge|le) (\S+)( and hasAttachments eq true)?$/);
        assert.ok(m, 'a filter Graph accepts with $orderby receivedDateTime: ' + flt);
        list = list.filter((x) => (m[1] === 'ge' ? x.receivedDateTime >= m[2] : x.receivedDateTime <= m[2]) && (!m[3] || x.hasAttachments));
      }
      const skip = Number(u.searchParams.get('$skip') || 0); const top = Number(u.searchParams.get('$top')) || 10;
      const next = skip + top < list.length ? (() => { const n = new URL(u); n.searchParams.set('$skip', skip + top); return `http://127.0.0.1:${srvMs.address().port}${n.pathname}${n.search}`; })() : undefined;
      const sel = u.searchParams.get('$select');
      return json(res, 200, { value: list.slice(skip, skip + top).map(({ attachments, ...x }) => pick(x, sel)), ...(next ? { '@odata.nextLink': next } : {}) });
    }
    let m = p.match(/^\/me\/messages\/([^/]+)\/attachments$/);
    if (m) {
      const x = msgs.find((y) => y.id === m[1]);
      if (failing.has(m[1])) return json(res, 500, { error: { message: 'Internal error' } });
      if (dropping.has(m[1])) return req.socket.destroy();
      if (!x) return json(res, 404, { error: { message: 'The specified object was not found in the store.' } });
      const sel = u.searchParams.get('$select');
      if (!sel || sel.includes('contentBytes')) sentBytes = true;
      return json(res, 200, { value: x.attachments.map(({ bytes, ...a }) => pick({ ...a, ...(bytes ? { contentBytes: bytes.toString('base64') } : {}) }, sel)) });
    }
    m = p.match(/^\/me\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/);
    if (m) {
      const a = msgs.find((y) => y.id === m[1])?.attachments.find((y) => y.id === m[2]);
      if (!a) return json(res, 404, { error: { message: 'The specified object was not found in the store.' } });
      res.writeHead(200, { 'Content-Type': a.contentType || 'application/octet-stream' }); // chunked: no length said first
      for (let i = 0; i < a.bytes.length; i += 1000) res.write(a.bytes.subarray(i, i + 1000));
      return res.end();
    }
    json(res, 404, { error: { message: 'not found ' + p } });
  });
});
// what Outlook does to a mail moved to another folder: new id, new ids for its attachments
const move = (id, to) => { const x = msgs.find((y) => y.id === id); x.id = to; x.attachments = x.attachments.map((a) => ({ ...a, id: a.id + '-moved' })); };

srvMs.listen(0, '127.0.0.1', async () => {
  const msBase = `http://127.0.0.1:${srvMs.address().port}`;
  process.env.CORTEX_MS_LOGIN = msBase + '/consumers';
  process.env.CORTEX_MS_GRAPH = msBase + '/v1.0';
  const MS = require(repo + '/lib/microsoft');
  const { dataDir, mailItem } = require(repo + '/lib/items');
  let srv = null;
  const kids = [];
  try {
    // ---------- what is kept of Graph's list ----------
    assert.deepStrictEqual(MS.attachmentsOfGraph([
      { '@odata.type': FILE, id: 'a', name: '../../C:/x?.pdf', contentType: 'Application/PDF', size: 1000, isInline: false },
      { '@odata.type': FILE, id: 'b', name: 'logo.png', contentType: 'image/png', size: 10, isInline: true },
      { '@odata.type': FILE, id: 'c', name: 'Facture.pdf', contentType: 'application/pdf', size: 10, isInline: true }, // inline, whatever it is: Graph's hasAttachments does not count it either
      { '@odata.type': '#microsoft.graph.itemAttachment', id: 'd', name: 'Re: plan', size: 50 },
      { '@odata.type': '#microsoft.graph.referenceAttachment', id: 'e', name: 'Lien', size: 0 },
      { '@odata.type': FILE, id: 'f', name: '', contentType: 'text/csv', size: 3 },
    ]), [{ part: 'a', name: '_.._C_x_.pdf', type: 'application/pdf', size: 1000 }, { part: 'f', name: 'pièce jointe.csv', type: 'text/csv', size: 3 }]);
    assert.strictEqual(MS.attachmentsOfGraph(Array.from({ length: 40 }, (_, i) => ({ '@odata.type': FILE, id: 'x' + i, name: i + '.txt', contentType: 'text/plain', size: 1 }))).length, 30, 'as many per mail as Gmail');

    // ---------- the sync lists them, fetches none ----------
    const root = path.join(base, 'vault');
    fs.mkdirSync(root, { recursive: true });
    const dir = dataDir(root);
    const acct = { id: 'ol1', type: 'outlook', label: 'Hotmail', user: 'moi@outlook.fr', clientId: '11111111-2222-3333-4444-555555555555' };
    const got = [];
    await MS.syncOutlookMail({ dir, acct, token: 'at', onBatch: (r) => got.push(...r) });
    const cacheFile = path.join(dir, 'mail', 'ol1.jsonl');
    const recs = () => fs.readFileSync(cacheFile, 'utf8').trim().split('\n').map(JSON.parse);
    const bySubject = (s) => recs().find((r) => r.subject === s);
    assert.ok(!calls.some((c) => c.includes('$value')), 'no file fetched by the sync');
    assert.ok(!sentBytes, 'never asked for contentBytes');
    assert.ok(!/contentBytes|JVBERi0|%PDF/.test(fs.readFileSync(cacheFile, 'utf8')), 'no attachment in the cache');
    const listedFor = calls.filter((c) => /\/attachments\?/.test(c)).map((c) => c.split('/')[3]).sort();
    assert.deepStrictEqual(listedFor, ['AAMk-contrat', 'AAMk-conv', 'AAMk-dossier'], 'listed only for the mails that have some (not junk, not an inline image alone)');
    assert.ok(calls.filter((c) => /\/attachments\?/.test(c)).every((c) => c.includes('$select=id,name,contentType,size,isInline')));
    assert.deepStrictEqual(bySubject('Convocation match').att, [
      { part: 'AT-conv-1', name: 'Convocation été.pdf', type: 'application/pdf', size: PDF.length + 200 },
      { part: 'AT-conv-2', name: 'notes.txt', type: 'text/plain', size: TXT.length + 200 },
      { part: 'AT-conv-3', name: 'setup.exe', type: 'application/octet-stream', size: 204 },
    ], 'not the logo, the attached mail nor the cloud link');
    assert.deepStrictEqual([bySubject('Week-end').att, bySubject('Photo de signature').att], [[], []]);
    assert.ok(!recs().some((r) => r.subject === 'Gagnez'), 'junk left out');
    assert.match(mailItem(bySubject('Convocation match'), acct).content, /^Pièces jointes : Convocation été\.pdf \(PDF, 1 Ko\) ; notes\.txt \(TXT, 1 Ko\) ; setup\.exe \(EXE, 1 Ko\)$/m);
    assert.deepStrictEqual(got.find((r) => r.subject === 'Contrat ACME').att.map((a) => a.name), ['Contrat.docx'], 'shown at once');
    const stateFile = path.join(dir, 'mail', 'ol1.state.json');
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone, 'nothing older to list');
    // a new mail with an attachment, next sync: only it is listed
    msgs.unshift(msg('AAMk-new', '<new@lycee.fr>', 'Emploi du temps', '2026-12-03T08:00:00Z', [file('AT-new', 'EDT.txt', 'text/plain', Buffer.from('Lundi : maths'))]));
    calls.length = 0;
    await MS.syncOutlookMail({ dir, acct, token: 'at' });
    assert.deepStrictEqual(calls.filter((c) => /\/attachments/.test(c)).map((c) => c.split('?')[0]), ['/me/messages/AAMk-new/attachments']);
    assert.deepStrictEqual(bySubject('Emploi du temps').att.map((a) => a.name), ['EDT.txt']);
    // a mail whose list fails now is cached without it, and the listing of older mails goes back to it
    msgs.unshift(msg('AAMk-flaky', '<flaky@x.fr>', 'Instable', '2026-12-04T08:00:00Z', [file('AT-fl', 'plan.txt', 'text/plain', Buffer.from('plan'))]));
    failing.add('AAMk-flaky');
    assert.strictEqual((await MS.syncOutlookMail({ dir, acct, token: 'at' })).added, 1, 'the sync goes on');
    assert.ok(!('att' in bySubject('Instable')), 'not « no attachment »: not looked at yet');
    assert.strictEqual(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone, 0);
    failing.clear();
    await MS.syncOutlookMail({ dir, acct, token: 'at' });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mail', 'ol1.att.json'), 'utf8'))[bySubject('Instable').uid].map((a) => a.name), ['plan.txt'], 'listed by the next sync');
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone);
    fs.unlinkSync(path.join(dir, 'mail', 'ol1.att.json'));

    // ---------- mails cached before: their attachments listed by later syncs, a part per sync ----------
    fs.writeFileSync(cacheFile, recs().map(({ att, ...r }) => JSON.stringify(r)).join('\n') + '\n');
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    delete st.attDone; delete st.attBelow;
    fs.writeFileSync(stateFile, JSON.stringify(st));
    move('AAMk-contrat', 'AAMk-contrat-archive'); // archived since it was cached: found by its Internet Message-ID
    const later = [];
    calls.length = 0;
    await MS.syncOutlookMail({ dir, acct, token: 'at', attPerSync: 2, onBatch: (r) => later.push(...r) });
    assert.deepStrictEqual(later.map((r) => r.subject), ['Instable', 'Emploi du temps'], 'newest first, 2 this time');
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attBelow && !JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone, 'goes on next time');
    await MS.syncOutlookMail({ dir, acct, token: 'at', attPerSync: 2, onBatch: (r) => later.push(...r) });
    await MS.syncOutlookMail({ dir, acct, token: 'at', attPerSync: 2, onBatch: (r) => later.push(...r) });
    assert.deepStrictEqual(later.map((r) => [r.subject, r.att.map((a) => a.name)]), [
      ['Instable', ['plan.txt']], ['Emploi du temps', ['EDT.txt']], ['Convocation match', ['Convocation été.pdf', 'notes.txt', 'setup.exe']],
      ['Contrat ACME', ['Contrat.docx']], ['Dossier mairie', ['Convocation M. Dupont', 'budget.xlsx', 'film.mp4', 'menteur.txt']],
    ]);
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone, 'done once');
    assert.ok(!calls.some((c) => c.includes('$value')) && !sentBytes, 'still no file fetched');
    assert.ok(calls.some((c) => c.includes('hasAttachments%20eq%20true')) && calls.some((c) => c.startsWith('/me/messages/AAMk-contrat-archive/attachments?')), 'the mails that have some, the moved one by its new id');
    const side = JSON.parse(fs.readFileSync(path.join(dir, 'mail', 'ol1.att.json'), 'utf8'));
    assert.strictEqual(Object.keys(side).length, 5);
    calls.length = 0;
    await MS.syncOutlookMail({ dir, acct, token: 'at', onBatch: (r) => later.push(...r) });
    assert.ok(!calls.some((c) => /\/attachments|hasAttachments%20eq/.test(c)), 'never asked again');

    // ---------- one attachment, fetched when asked ----------
    const conv = { ...recs().find((r) => r.subject === 'Convocation match'), att: side[recs().find((r) => r.subject === 'Convocation match').uid] };
    const ask = (att, extra = {}) => MS.fetchOutlookAttachment({ token: 'at', uid: conv.uid, messageId: conv.messageId, att, ...extra });
    calls.length = 0;
    assert.ok((await ask(conv.att[0])).equals(PDF), 'the PDF, as it is');
    assert.ok(calls.some((c) => c.startsWith('/me/messages/AAMk-conv/attachments/AT-conv-1/$value')));
    await assert.rejects(() => ask({ ...conv.att[0], name: 'autre.pdf' }), /plus dans le mail/, 'a name that changed: never another file');
    await assert.rejects(() => ask({ ...conv.att[0], size: 40e6 }), /trop grosse/);
    await assert.rejects(() => ask(conv.att[1], { max: 10 }), /trop grosse/, 'refused by what Graph says of its size');
    const dos = recs().find((r) => r.subject === 'Dossier mairie');
    const lies = side[dos.uid].find((a) => a.name === 'menteur.txt');
    calls.length = 0;
    await assert.rejects(() => MS.fetchOutlookAttachment({ token: 'at', uid: dos.uid, messageId: dos.messageId, att: lies, max: 1000 }), /trop grosse/, 'stopped while it comes');
    // a mail without a Message-ID: never found again, and not said deleted
    await assert.rejects(() => MS.fetchOutlookAttachment({ token: 'at', uid: dos.uid, messageId: null, att: lies }), (e) => /ne peut pas retrouver ce mail chez Microsoft/.test(e.message) && !/supprimé|synchronisation/.test(e.message));

    // ---------- the app: « Lire », « Ranger dans mes notes », the assistant ----------
    const secret = await require(repo + '/lib/secrets').protect(JSON.stringify({ refresh: 'rt' }));
    fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ ...acct, secret, lastSync: Date.now() }]));
    delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
    require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
    srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
    const call = async (p, body, headers = {}) => {
      const res = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: res.status, ...(await res.json()) };
    };
    const search = async (q) => (await fetch(srv.url + '/api/search?q=' + encodeURIComponent(q), { headers: { 'X-Cortex': '1' } })).json();
    const mailId = async (q) => (await search(q)).find((r) => r.id.startsWith('Mail/')).id;
    const id = await mailId('convocation match');
    const note = await (await fetch(srv.url + '/api/note?id=' + encodeURIComponent(id))).json();
    assert.deepStrictEqual(note.mail.att.map((a) => a.name), ['Convocation été.pdf', 'notes.txt', 'setup.exe'], 'the page gets the list (from the file aside)');
    assert.ok((await search('setup.exe')).some((r) => r.id === id), 'found by the name of an attachment');

    let r = await call('/api/mail/attachment/read', { id, n: 0 });
    assert.strictEqual(r.status, 200, r.error);
    assert.match(r.text, /Rendez-vous le 12 janvier a 14h30 au gymnase Jean Moulin/);
    assert.strictEqual(r.name, 'Convocation été.pdf');
    r = await call('/api/mail/attachment/read', { id, name: 'convocation', query: 'gymnase' });
    assert.match(r.passages[0].text, /gymnase/);
    r = await call('/api/mail/attachment/read', { id, n: 1 });
    assert.strictEqual(r.text.trim(), 'Rendez-vous à 14h, salle B.');
    r = await call('/api/mail/attachment/read', { id, n: 2 });
    assert.deepStrictEqual([r.status, r.text], [200, '']); assert.match(r.note, /pas de texte lisible/);
    assert.ok(!fs.existsSync(path.join(dir, 'mail', 'tmp')) || fs.readdirSync(path.join(dir, 'mail', 'tmp')).length === 0, 'no copy left on the disk');
    const ctr = await mailId('contrat acme');
    r = await call('/api/mail/attachment/read', { id: ctr, n: 0 });
    assert.match(r.text, /audit de sécurité avant le 15 janvier 2027/, 'a Word file, in a mail archived since it was synced');

    // into the notes: the user only
    assert.strictEqual((await call('/api/mail/attachment/save', { id, n: 0 }, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes')));
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.deepStrictEqual([r.status, r.id, r.folder, r.renamed], [200, 'Pièces jointes/Convocation été.pdf', 'Pièces jointes', false], r.error);
    assert.ok(fs.readFileSync(path.join(root, 'Pièces jointes', 'Convocation été.pdf')).equals(PDF));
    if (process.platform === 'win32') assert.match(fs.readFileSync(path.join(root, 'Pièces jointes', 'Convocation été.pdf:Zone.Identifier'), 'utf8'), /ZoneId=3\r\nHostUrl=https:\/\/outlook\.live\.com\//);
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.deepStrictEqual([r.id, r.renamed], ['Pièces jointes/Convocation été (2).pdf', true], 'a file there is kept');
    r = await call('/api/mail/attachment/save', { id, name: 'notes.txt' });
    assert.strictEqual(r.status, 200, r.error);
    assert.ok(fs.readFileSync(path.join(root, 'Pièces jointes', 'notes.txt')).equals(TXT));
    r = await call('/api/mail/attachment/save', { id: ctr, n: 0 });
    assert.deepStrictEqual([r.status, r.id], [200, 'Pièces jointes/Contrat.docx'], r.error);
    assert.ok(fs.readFileSync(path.join(root, 'Pièces jointes', 'Contrat.docx')).equals(DOCX));
    // the text of a document is read by the vault's queue, after the answer (slower on Windows)
    for (let i = 0; i < 100 && !srv.vault.search('audit de sécurité').some((x) => x.id === 'Pièces jointes/Contrat.docx'); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(srv.vault.search('audit de sécurité').some((x) => x.id === 'Pièces jointes/Contrat.docx'), 'it joins the brain');
    assert.match((await call('/api/mail/attachment/save', { id, n: 2 })).error, /Seuls les PDF/);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes', 'setup.exe')));
    const dosId = await mailId('dossier mairie');
    r = await call('/api/mail/attachment/save', { id: dosId, n: 0 });
    assert.deepStrictEqual([r.status, r.id], [200, 'Pièces jointes/Convocation M. Dupont.pdf'], r.error);
    r = await call('/api/mail/attachment/save', { id: dosId, name: 'budget.xlsx' });
    assert.deepStrictEqual([r.status, /pas un vrai XLSX/.test(r.error)], [400, true], r.error);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes', 'budget.xlsx')));
    calls.length = 0;
    assert.match((await call('/api/mail/attachment/read', { id: dosId, name: 'film.mp4' })).note, /pas de texte lisible/);
    assert.match((await call('/api/mail/attachment/save', { id: dosId, name: 'film.mp4' })).error, /Seuls les PDF/);
    assert.ok(!calls.some((c) => c.includes('$value')), 'a video is never fetched');

    // the mail moved to another folder since: found again, its attachment by its name
    move('AAMk-conv', 'AAMk-conv-archive');
    calls.length = 0;
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.deepStrictEqual([r.status, r.id], [200, 'Pièces jointes/Convocation été (3).pdf'], r.error);
    assert.ok(calls.some((c) => c.startsWith('/me/messages/AAMk-conv-archive/attachments/AT-conv-1-moved/$value')));
    // its attachment renamed meanwhile: refused, never another file
    msgs.find((x) => x.id === 'AAMk-conv-archive').attachments[0].name = 'Convocation hiver.pdf';
    assert.match((await call('/api/mail/attachment/save', { id, n: 0 })).error, /plus dans le mail/);
    // deleted from the mailbox
    msgs = msgs.filter((x) => x.id !== 'AAMk-conv-archive');
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.match(r.error, /plus dans ta boîte Outlook/);
    assert.doesNotMatch(r.error, /relance la synchronisation/, 'a sync never takes a deleted mail out of the cache: no use asking for one');
    assert.match((await call('/api/mail/attachment/read', { id: dosId, name: 'film.mp4' })).note, /pas de texte lisible/);

    // the assistant: the engine with an API key (in the app), and the MCP server (Claude account)
    const ai = require(repo + '/lib/ai');
    const viaKey = await ai.runTool(srv.vault, 'read_mail_attachment', { id: ctr, name: 'Contrat.docx', query: 'tarifs' });
    assert.ok(viaKey.passages.length && viaKey.name === 'Contrat.docx', JSON.stringify(viaKey));
    const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', root], { env: { ...process.env, CORTEX_CHAT_ID: '', CORTEX_API_URL: srv.url }, stdio: ['pipe', 'pipe', 'ignore'] });
    kids.push(child);
    let buf = ''; let n = 0;
    child.stdout.on('data', (d) => { buf += d; });
    const rpc = async (method, params) => {
      const me = ++n;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: me, method, params }) + '\n');
      for (let i = 0; i < 600; i++) {
        const got2 = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.id === me);
        if (got2) return got2.result;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      throw new Error('mcp: no reply to ' + method);
    };
    const tool = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); return x.isError ? { error: x.content[0].text } : JSON.parse(x.content[0].text); };
    await rpc('initialize', { protocolVersion: '2025-06-18' });
    const lm = await tool('list_mails', { query: 'emploi du temps' });
    assert.deepStrictEqual(lm.mails[0].attachments, ['EDT.txt']);
    assert.strictEqual(require(repo + '/lib/third-party').unframe((await tool('read_mail_attachment', { id: lm.mails[0].id, name: 'EDT.txt' })).text).trim(), 'Lundi : maths');

    // a Gmail-only refusal is gone, other accounts still refused
    srv.vault.items.set('Mail/x', { ...srv.vault.items.get(ctr), id: 'Mail/x', source: 'nobody' });
    assert.match((await call('/api/mail/attachment/read', { id: 'Mail/x', n: 0 })).error, /Gmail ou Outlook/);

    // ---------- a copy carrying the same Message-ID (junk, deleted items, or a mail sent by someone who knows it) ----------
    // never taken for the cached mail: neither by the listing of older mails nor when a file is fetched
    const own = (acctId, list, extra = {}) => { // a cache made by an older Cortex: these mails, without « att »
      const mailDir = path.join(dir, 'mail');
      fs.writeFileSync(path.join(mailDir, acctId + '.jsonl'), list.map(([gid, m]) => JSON.stringify({ uid: MS.uidOf(gid), date: m.receivedDateTime, from: { name: '', address: 'x@y.fr' }, to: [], cc: [], subject: m.subject, labels: [], messageId: m.internetMessageId, text: '' })).join('\n') + '\n');
      fs.writeFileSync(path.join(mailDir, acctId + '.state.json'), JSON.stringify({ complete: Date.now(), newest: '2026-12-06T00:00:00Z', recent: [], cached: list.length, ...extra }));
      try { fs.unlinkSync(path.join(mailDir, acctId + '.att.json')); } catch { /* none */ }
    };
    const sideOf = (acctId) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'mail', acctId + '.att.json'), 'utf8')); } catch { return {}; } };
    const stateOf = (acctId) => JSON.parse(fs.readFileSync(path.join(dir, 'mail', acctId + '.state.json'), 'utf8'));
    const real = msg('AAMk-real', '<x@mairie.fr>', 'Convocation', '2026-12-01T10:00:00Z', [file('AT-real', 'Convocation.pdf', 'application/pdf', pdfWith('GOOD'))]);
    msgs = [
      msg('AAMk-spam', '<x@mairie.fr>', 'Convocation', '2026-12-05T10:00:00Z', [file('AT-spam', 'Convocation.pdf', 'application/pdf', pdfWith('EVIL'))], { parentFolderId: 'JUNK' }),
      msg('AAMk-bin', '<x@mairie.fr>', 'Convocation', '2026-12-01T10:00:00Z', [file('AT-bin', 'Convocation.pdf', 'application/pdf', pdfWith('BIN'))], { parentFolderId: 'DEL' }),
      msg('AAMk-spoof', '<x@mairie.fr>', 'Convocation', '2026-12-03T10:00:00Z', [file('AT-spoof', 'Convocation.pdf', 'application/pdf', pdfWith('SPOOF'))]),
      real,
    ];
    own('ol2', [['AAMk-real-before-move', real]]); // cached before it was archived: its id then is gone
    const uid2 = MS.uidOf('AAMk-real-before-move');
    calls.length = 0;
    await MS.syncOutlookMail({ dir, acct: { ...acct, id: 'ol2' }, token: 'at' });
    assert.deepStrictEqual(sideOf('ol2')[uid2], [{ part: 'AT-real', name: 'Convocation.pdf', type: 'application/pdf', size: real.attachments[0].bytes.length + 200 }], 'the real mail, moved, not a copy');
    assert.deepStrictEqual(calls.filter((c) => /\/attachments/.test(c)).map((c) => c.split('?')[0]), ['/me/messages/AAMk-real/attachments'], 'no copy looked at');
    assert.ok(stateOf('ol2').attDone);
    const fetch2 = (extra = {}) => MS.fetchOutlookAttachment({ token: 'at', uid: uid2, messageId: '<x@mairie.fr>', date: '2026-12-01T10:00:00.000Z', att: sideOf('ol2')[uid2][0], ...extra });
    assert.ok((await fetch2()).equals(real.attachments[0].bytes), 'the file of the real mail');
    // another copy at the very same time, outside the junk: Cortex cannot tell which one it is
    msgs.push(msg('AAMk-twin', '<x@mairie.fr>', 'Convocation', '2026-12-01T10:00:00Z', [file('AT-twin', 'Convocation.pdf', 'application/pdf', pdfWith('TWIN'))]));
    await assert.rejects(fetch2, /Plusieurs mails/);
    msgs = msgs.filter((x) => x.id !== 'AAMk-twin');
    // the real one deleted: the junk copy, the one in the deleted items and a later one are never taken in its place
    msgs = msgs.filter((x) => x !== real);
    await assert.rejects(fetch2, /plus dans ta boîte Outlook/);
    assert.ok(!calls.some((c) => /AT-(spam|bin|spoof)/.test(c)), 'never a file of a copy');

    // ---------- a new mail whose list fails while older mails are being listed: listed in the end ----------
    const old = (n, at) => msg('AAMk-o' + n, `<o${n}@x.fr>`, 'Ancien ' + n, at, [file('AT-o' + n, `o${n}.txt`, 'text/plain', Buffer.from('ancien ' + n))]);
    msgs = [old(1, '2026-10-03T10:00:00Z'), old(2, '2026-10-02T10:00:00Z'), old(3, '2026-10-01T10:00:00Z')];
    own('ol3', msgs.map((m) => [m.id, m]), { newest: '2026-11-01T00:00:00Z' });
    const acct3 = { ...acct, id: 'ol3' };
    await MS.syncOutlookMail({ dir, acct: acct3, token: 'at', attPerSync: 1 });
    assert.ok(stateOf('ol3').attBelow, 'half done');
    msgs.unshift(msg('AAMk-n1', '<n1@x.fr>', 'Nouveau', '2026-12-01T10:00:00Z', [file('AT-n1', 'n1.txt', 'text/plain', Buffer.from('nouveau'))]));
    failing.add('AAMk-n1');
    await MS.syncOutlookMail({ dir, acct: acct3, token: 'at', attPerSync: 1 });
    failing.clear();
    for (let i = 0; i < 5 && !stateOf('ol3').attDone; i++) await MS.syncOutlookMail({ dir, acct: acct3, token: 'at', attPerSync: 1 });
    assert.ok(stateOf('ol3').attDone);
    assert.deepStrictEqual(Object.values(sideOf('ol3')).map((a) => a.map((x) => x.name)).flat().sort(), ['n1.txt', 'o1.txt', 'o2.txt', 'o3.txt'], 'the new mail too, never lost');

    // ---------- an older mail whose list always fails: the others are listed, and kept as they are ----------
    msgs = [old(1, '2026-10-04T10:00:00Z'), old(2, '2026-10-03T10:00:00Z'), old(3, '2026-10-02T10:00:00Z'), old(4, '2026-10-01T10:00:00Z')];
    own('ol4', msgs.map((m) => [m.id, m]), { newest: '2026-11-01T00:00:00Z' });
    const acct4 = { ...acct, id: 'ol4' };
    const names4 = () => Object.values(sideOf('ol4')).map((a) => a.map((x) => x.name)).flat().sort();
    failing.add('AAMk-o2'); dropping.add('AAMk-o3'); // o3: Graph out of reach this time only
    await MS.syncOutlookMail({ dir, acct: acct4, token: 'at' });
    assert.deepStrictEqual(names4(), ['o1.txt'], 'what was done is kept');
    assert.strictEqual(stateOf('ol4').attBelow, '2026-10-02T10:00:00Z', 'goes on from the mail out of reach');
    dropping.clear();
    await MS.syncOutlookMail({ dir, acct: acct4, token: 'at' });
    assert.deepStrictEqual(names4(), ['o1.txt', 'o3.txt', 'o4.txt'], 'past the one that fails');
    assert.ok(!stateOf('ol4').attDone && !stateOf('ol4').attBelow, 'another pass for the one left behind');
    for (let i = 0; i < 5 && !stateOf('ol4').attDone; i++) {
      calls.length = 0;
      await MS.syncOutlookMail({ dir, acct: acct4, token: 'at' });
      assert.deepStrictEqual(calls.filter((c) => /\/attachments/.test(c)).map((c) => c.split('?')[0]), ['/me/messages/AAMk-o2/attachments'], 'only it is asked again');
    }
    assert.ok(stateOf('ol4').attDone, 'given up in the end');
    calls.length = 0;
    await MS.syncOutlookMail({ dir, acct: acct4, token: 'at' });
    assert.ok(!calls.some((c) => /\/attachments|hasAttachments%20eq/.test(c)), 'not asked at every sync');
    failing.clear();
    console.log('outlook attachments: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  for (const k of kids) k.kill();
  if (srv) { srv.close(); srv.server.closeAllConnections?.(); }
  srvMs.close(); srvMs.closeAllConnections?.();
  process.exit(process.exitCode || 0);
});
