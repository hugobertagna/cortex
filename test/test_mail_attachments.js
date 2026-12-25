// A mail's attachments, against hoodiecrow (a real IMAP server, local, fake mailbox): the sync lists them (name,
// type, size) without fetching them, older mails get theirs listed later, one is fetched at the click: its text (« Lire »,
// read_mail_attachment), or the file put in the notes (« Ranger dans mes notes », the user's click only).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'att-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const hoodiecrow = require('./env').hoodiecrow();
const mail = require(repo + '/lib/mail');
const { ImapFlow } = require(repo + '/node_modules/imapflow');
const { dataDir, mailItem } = require(repo + '/lib/items');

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
const b64 = (buf) => buf.toString('base64').replace(/.{76}/g, '$&\r\n');
const ew = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const date = (d) => new Date(d).toUTCString().replace('GMT', '+0000');
const raw = (s) => Buffer.from(s.replace(/\n/g, '\r\n'), 'utf8').toString('binary');
const convocation = raw(`From: Club <club@basket.fr>
To: moi@example.com
Subject: Convocation match
Date: ${date('2026-12-01T18:00:00Z')}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="m1"

--m1
Content-Type: multipart/related; boundary="r1"

--r1
Content-Type: text/html; charset=utf-8

<p>Voir la convocation jointe.</p><img src="cid:logo1">
--r1
Content-Type: image/png; name="logo.png"
Content-ID: <logo1>
Content-Disposition: inline; filename="logo.png"
Content-Transfer-Encoding: base64

iVBORw0KGgoAAAANSUhEUg==
--r1--
--m1
Content-Type: application/pdf; name="${ew('Convocation été.pdf')}"
Content-Disposition: attachment; filename="${ew('Convocation été.pdf')}"
Content-Transfer-Encoding: base64

${b64(PDF)}
--m1
Content-Type: text/plain; charset=utf-8; name="notes.txt"
Content-Disposition: attachment; filename="notes.txt"
Content-Transfer-Encoding: quoted-printable

Rendez-vous =C3=A0 14h, salle B.
--m1
Content-Type: application/octet-stream; name="setup.exe"
Content-Disposition: attachment; filename="setup.exe"
Content-Transfer-Encoding: base64

TVqQAAMAAAAEAAAA//8AALgAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
--m1--
`);
const facture = raw(`From: Free <factures@free.fr>
To: moi@example.com
Subject: Facture novembre
Date: ${date('2026-11-02T09:00:00Z')}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="f1"

--f1
Content-Type: text/plain; charset=utf-8

Votre facture est jointe.
--f1
Content-Type: text/csv; name="facture.csv"
Content-Disposition: attachment; filename="facture.csv"

Mois;Montant
Novembre;29,99
--f1--
`);
// a PDF whose name has no extension (its type says it), and a « .xlsx » that is an old binary Office file
const dossier = raw(`From: Mairie <accueil@mairie.fr>
To: moi@example.com
Subject: Dossier
Date: ${date('2026-11-20T09:00:00Z')}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="d1"

--d1
Content-Type: text/plain; charset=utf-8

Voici les pièces.
--d1
Content-Type: application/pdf; name="Convocation M. Dupont"
Content-Disposition: attachment; filename="Convocation M. Dupont"
Content-Transfer-Encoding: base64

${b64(pdfWith('Dossier de M. Dupont'))}
--d1
Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="budget.xlsx"
Content-Disposition: attachment; filename="budget.xlsx"
Content-Transfer-Encoding: base64

0M8R4KGxGuEAAAAAAAAAAAAAAAAAAAAAPgADAP7/CQAGAAAAAAAAAAAAAAABAAAA
--d1--
`);
const simple = raw(`From: Marie <marie@example.com>
To: moi@example.com
Subject: Week-end
Date: ${date('2026-11-10T18:00:00Z')}
Content-Type: text/plain; charset=utf-8

On part samedi.
`);
const server = hoodiecrow({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'ID', 'UIDPLUS'], storage: {
  INBOX: { messages: [] },
  '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { 'All Mail': { 'special-use': '\\All', messages: [{ raw: facture }, { raw: dossier }, { raw: simple }, { raw: convocation }] } } } } },
} });

server.listen(0, '127.0.0.1', async () => {
  let srv = null;
  const kids = [];
  try {
    // ---------- what the parser keeps ----------
    assert.strictEqual(mail.decodeWords(ew('Été.pdf')), 'Été.pdf');
    assert.strictEqual(mail.decodeWords("UTF-8''setup%20%C3%A9t%C3%A9.exe"), 'setup été.exe');
    assert.strictEqual(mail.decodeWords("d'accord'final.pdf"), "d'accord'final.pdf", 'an apostrophe is not RFC 2231');
    assert.deepStrictEqual(mail.attachmentsOf({ type: 'multipart/mixed', childNodes: [
      { part: '1', type: 'text/plain', size: 10 },
      { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: '../../C:/x?.pdf' }, encoding: 'base64', size: 1000 },
      { part: '3', type: 'message/rfc822', size: 50, envelope: { subject: 'Re: plan' }, childNodes: [{ part: '3.1', type: 'text/plain' }] },
    ] }), [{ part: '2', name: '_.._C_x_.pdf', type: 'application/pdf', size: 740 }, { part: '3', name: 'Re_ plan.eml', type: 'message/rfc822', size: 50 }]);
    // one rule for the kind of a file, on the server and the page; and do the bytes hold what the name says?
    const docs = require(repo + '/lib/docs');
    assert.deepStrictEqual([['Convocation M. Dupont', 'application/pdf'], ['notes.TXT', 'application/octet-stream'], ['setup.exe', 'application/pdf'], ['image.png', 'image/png'], ['data', 'application/json']].map(([n, t]) => docs.attachmentExt(n, t)), ['.pdf', '.txt', '.pdf', '.png', '.json']);
    const view = require(repo + '/public/mail-view');
    for (const a of [['Convocation M. Dupont', 'application/pdf'], ['notes.TXT', 'application/octet-stream'], ['setup.exe', 'application/pdf'], ['image.png', 'image/png'], ['data', 'application/json'], ['page', 'text/html'], ['lettre', 'application/vnd.oasis.opendocument.text'], ['a.zip', 'application/zip'], ['sans rien', '']]) {
      const e = docs.attachmentExt(...a);
      const x = { name: a[0], type: a[1] };
      assert.deepStrictEqual([view.attExt(x), view.canReadAtt(x)], [e, docs.READABLE_EXT.has(e) || /^text\//.test(a[1])], `the page follows the same rule: ${a}`);
    }
    const OLE = Buffer.from('d0cf11e0a1b11ae1000000', 'hex');
    const ZIP = Buffer.from('504b0304140000000800', 'hex');
    assert.deepStrictEqual([
      docs.looksLike(PDF, '.pdf'), docs.looksLike(ZIP, '.docx'), docs.looksLike(Buffer.from('a;b\n1;2'), '.csv'), docs.looksLike(Buffer.from('﻿bonjour', 'utf16le'), '.txt'),
      docs.looksLike(OLE, '.xlsx'), docs.looksLike(OLE, '.pdf'), docs.looksLike(Buffer.from('MZ\x90\x00%PDF-1.4'), '.pdf'), docs.looksLike(ZIP, '.pdf'),
      docs.looksLike(PDF, '.docx'), docs.looksLike(ZIP, '.txt'), docs.looksLike(Buffer.from('a\0b'), '.md'), docs.looksLike(PDF, '.exe'),
    ], [true, true, true, true, false, false, false, false, false, false, false, false]);

    // ---------- the sync lists them, fetches none ----------
    const root = path.join(base, 'vault');
    fs.mkdirSync(root, { recursive: true });
    const dir = dataDir(root);
    const port = server.address().port;
    const acct = { id: 'gm1', type: 'gmail', label: 'Gmail', user: 'testuser', host: '127.0.0.1', port, secure: false };
    await mail.syncMail({ dir, acct, password: 'testpass', ImapFlow });
    const cacheFile = path.join(dir, 'mail', 'gm1.jsonl');
    const recs = () => fs.readFileSync(cacheFile, 'utf8').trim().split('\n').map(JSON.parse);
    const conv = recs().find((r) => r.subject === 'Convocation match');
    assert.deepStrictEqual(conv.att.map((a) => [a.name, a.type]), [['Convocation été.pdf', 'application/pdf'], ['notes.txt', 'text/plain'], ['setup.exe', 'application/octet-stream']], 'not the logo shown inside the mail');
    assert.ok(Math.abs(conv.att[0].size - PDF.length) < PDF.length * 0.1, `size ${conv.att[0].size} ~ ${PDF.length}`);
    assert.match(conv.text, /Voir la convocation jointe/);
    assert.ok(!/%PDF|JVBERi0|MAAAAEAAAA/.test(fs.readFileSync(cacheFile, 'utf8')), 'no attachment in the cache');
    assert.deepStrictEqual(recs().find((r) => r.subject === 'Week-end').att, []);
    const item = mailItem(conv, acct);
    assert.match(item.content, /^Pièces jointes : Convocation été\.pdf \(PDF, 1 Ko\) ; notes\.txt \(TXT, 1 Ko\) ; setup\.exe \(EXE, 1 Ko\)$/m);
    assert.strictEqual(item.content.split('\n\n').slice(1).join('\n\n'), conv.text, 'the page shows the text after the header lines');

    // ---------- mails cached before: their attachments listed by a later sync ----------
    fs.writeFileSync(cacheFile, recs().map(({ att, ...r }) => JSON.stringify(r)).join('\n') + '\n');
    const stateFile = path.join(dir, 'mail', 'gm1.state.json');
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    delete st.attDone; delete st.attBelow;
    fs.writeFileSync(stateFile, JSON.stringify(st));
    const later = [];
    assert.strictEqual((await mail.syncMail({ dir, acct, password: 'testpass', ImapFlow, onBatch: (r) => later.push(...r) })).added, 0);
    assert.deepStrictEqual(later.map((r) => [r.subject, r.att.map((a) => a.name)]).sort(), [['Convocation match', ['Convocation été.pdf', 'notes.txt', 'setup.exe']], ['Dossier', ['Convocation M. Dupont', 'budget.xlsx']], ['Facture novembre', ['facture.csv']]]);
    const side = JSON.parse(fs.readFileSync(path.join(dir, 'mail', 'gm1.att.json'), 'utf8'));
    assert.deepStrictEqual(Object.values(side).map((l) => l.map((a) => a.name)).sort(), [['Convocation M. Dupont', 'budget.xlsx'], ['Convocation été.pdf', 'notes.txt', 'setup.exe'], ['facture.csv']]);
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).attDone, 'done once');
    later.length = 0;
    await mail.syncMail({ dir, acct, password: 'testpass', ImapFlow, onBatch: (r) => later.push(...r) });
    assert.deepStrictEqual(later, [], 'never asked again');

    // ---------- one attachment, fetched when asked ----------
    const pdf = await mail.fetchAttachment({ dir, acct, password: 'testpass', uid: conv.uid, att: conv.att[0], ImapFlow });
    assert.ok(pdf.equals(PDF), 'the PDF, decoded');
    assert.strictEqual((await mail.fetchAttachment({ dir, acct, password: 'testpass', uid: conv.uid, att: conv.att[1], ImapFlow })).toString('utf8').trim(), 'Rendez-vous à 14h, salle B.');
    await assert.rejects(() => mail.fetchAttachment({ dir, acct, password: 'testpass', uid: conv.uid, att: { ...conv.att[0], name: 'autre.pdf' }, ImapFlow }), /plus dans le mail/);
    await assert.rejects(() => mail.fetchAttachment({ dir, acct, password: 'testpass', uid: conv.uid, att: { ...conv.att[0], size: 40e6 }, ImapFlow }), /trop grosse/);
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), uidValidity: String(Number(st.uidValidity) + 7) }));
    await assert.rejects(() => mail.fetchAttachment({ dir, acct, password: 'testpass', uid: conv.uid, att: conv.att[0], ImapFlow }), /renumérotée/, 'never another file');
    fs.writeFileSync(stateFile, JSON.stringify(st)); // back as it was (the real uidValidity)
    const st2 = JSON.parse(fs.readFileSync(stateFile, 'utf8')); st2.attDone = 1; fs.writeFileSync(stateFile, JSON.stringify(st2));

    // ---------- the app: « Lire », « Ranger dans mes notes », the assistant ----------
    const secret = await require(repo + '/lib/secrets').protect('testpass');
    fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([{ ...acct, secret, lastSync: Date.now() }]));
    delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
    require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
    srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
    const call = async (p, body, headers = {}) => {
      const res = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: res.status, ...(await res.json()) };
    };
    const search = async (q) => (await fetch(srv.url + '/api/search?q=' + encodeURIComponent(q), { headers: { 'X-Cortex': '1' } })).json();
    const id = (await search('convocation')).find((r) => r.id.startsWith('Mail/')).id;
    const note = await (await fetch(srv.url + '/api/note?id=' + encodeURIComponent(id))).json();
    assert.deepStrictEqual(note.mail.att.map((a) => a.name), ['Convocation été.pdf', 'notes.txt', 'setup.exe'], 'the page gets the list');
    assert.ok((await search('setup.exe')).some((r) => r.id === id), 'found by the name of an attachment');
    const fac = (await search('facture')).find((r) => /Facture novembre/.test(r.title));
    const facNote = await (await fetch(srv.url + '/api/note?id=' + encodeURIComponent(fac.id))).json();
    assert.deepStrictEqual(facNote.mail.att.map((a) => a.name), ['facture.csv'], 'an older mail: listed from its own file');

    let r = await call('/api/mail/attachment/read', { id, n: 0 });
    assert.strictEqual(r.status, 200, r.error);
    assert.match(r.text, /Rendez-vous le 12 janvier a 14h30 au gymnase Jean Moulin/);
    assert.strictEqual(r.name, 'Convocation été.pdf');
    r = await call('/api/mail/attachment/read', { id, name: 'convocation', query: 'gymnase' });
    assert.match(r.passages[0].text, /gymnase/);
    r = await call('/api/mail/attachment/read', { id, n: 2 });
    assert.deepStrictEqual([r.status, r.text], [200, '']); assert.match(r.note, /pas de texte lisible/);
    assert.match((await call('/api/mail/attachment/read', { id: 'Mail/x', n: 0 })).error, /Mail inconnu/);
    assert.match((await call('/api/mail/attachment/read', { id, name: 'budget.xlsx' })).error, /Il a : Convocation été\.pdf, notes\.txt, setup\.exe/);
    assert.ok(!fs.existsSync(path.join(dir, 'mail', 'tmp')) || fs.readdirSync(path.join(dir, 'mail', 'tmp')).length === 0, 'no copy left on the disk');

    // into the notes: the user only
    assert.strictEqual((await call('/api/mail/attachment/save', { id, n: 0 }, { 'X-Cortex-Chat': 'c1' })).status, 403);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes')));
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.deepStrictEqual([r.status, r.id, r.folder, r.renamed], [200, 'Pièces jointes/Convocation été.pdf', 'Pièces jointes', false]);
    assert.ok(fs.readFileSync(path.join(root, 'Pièces jointes', 'Convocation été.pdf')).equals(PDF));
    r = await call('/api/mail/attachment/save', { id, n: 0 });
    assert.deepStrictEqual([r.id, r.renamed], ['Pièces jointes/Convocation été (2).pdf', true], 'a file there is kept');
    assert.match((await call('/api/mail/attachment/save', { id, n: 2 })).error, /Seuls les PDF/);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes', 'setup.exe')));
    // marked as come from the Internet, as a browser does (Word, Excel… open it in protected view)
    if (process.platform === 'win32') assert.match(fs.readFileSync(path.join(root, 'Pièces jointes', 'Convocation été.pdf:Zone.Identifier'), 'utf8'), /ZoneId=3/);
    // the name says nothing, the type says PDF: read and saved as a PDF, as the page shows it
    const dos = (await search('dossier')).find((x) => x.id.startsWith('Mail/')).id;
    r = await call('/api/mail/attachment/read', { id: dos, n: 0 });
    assert.match(r.text, /Dossier de M\. Dupont/);
    r = await call('/api/mail/attachment/save', { id: dos, n: 0 });
    assert.deepStrictEqual([r.status, r.id], [200, 'Pièces jointes/Convocation M. Dupont.pdf'], r.error);
    // a « .xlsx » that is not one (an old binary Office file, macros) stays out of the notes
    r = await call('/api/mail/attachment/save', { id: dos, name: 'budget.xlsx' });
    assert.deepStrictEqual([r.status, /pas un vrai XLSX/.test(r.error)], [400, true], r.error);
    assert.ok(!fs.existsSync(path.join(root, 'Pièces jointes', 'budget.xlsx')));

    // an older mail archived (its attachments in the file aside) keeps them, now in its own record
    srv.accounts.deps.outbox = { ...srv.accounts.deps.outbox, tidyImap: async (o) => ({ done: o.uids.length }) };
    await srv.accounts.tidy('gm1', 'archive', [srv.vault.items.get(fac.id)]);
    assert.deepStrictEqual(srv.vault.items.get(fac.id).mail.att.map((a) => a.name), ['facture.csv'], 'still there after archiving');
    assert.deepStrictEqual(recs().find((x) => x.subject === 'Facture novembre').att.map((a) => a.name), ['facture.csv']);
    assert.ok(!('att' in recs().find((x) => x.subject === 'Week-end')), 'a mail not archived is left as it was');
    assert.strictEqual((await call('/api/mail/attachment/read', { id: fac.id, n: 0 })).status, 200);
    // the same account added on this PC before sharing: its files follow the shared id, the list aside included
    for (const f of ['x1.jsonl', 'x1.state.json', 'x1.att.json']) fs.writeFileSync(path.join(dir, 'mail', f), '{}');
    srv.accounts._adopt({ id: 'x1' }, 'shared9');
    assert.deepStrictEqual(['x1.jsonl', 'x1.state.json', 'x1.att.json', 'shared9.jsonl', 'shared9.state.json', 'shared9.att.json'].map((f) => fs.existsSync(path.join(dir, 'mail', f))), [false, false, false, true, true, true]);

    // the assistant: through the MCP server (the app open), and the two engines know the tool
    const mcp = (env) => {
      const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', root], { env: { ...process.env, CORTEX_CHAT_ID: '', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
      kids.push(child);
      let buf = ''; let n = 0;
      child.stdout.on('data', (d) => { buf += d; });
      const rpc = async (method, params) => {
        const me = ++n;
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: me, method, params }) + '\n');
        for (let i = 0; i < 600; i++) {
          const got = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.id === me);
          if (got) return got.result;
          await new Promise((ok) => setTimeout(ok, 25));
        }
        throw new Error('mcp: no reply to ' + method);
      };
      const tool = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); return x.isError ? { error: x.content[0].text } : JSON.parse(x.content[0].text); };
      return { rpc, tool };
    };
    const m1 = mcp({ CORTEX_API_URL: srv.url });
    const init = await m1.rpc('initialize', { protocolVersion: '2025-06-18' });
    assert.ok(init.instructions.includes('read_mail_attachment'));
    assert.ok((await m1.rpc('tools/list', {})).tools.some((t) => t.name === 'read_mail_attachment'));
    const lm = await m1.tool('list_mails', { query: 'convocation' });
    assert.deepStrictEqual(lm.mails[0].attachments, ['Convocation été.pdf', 'notes.txt', 'setup.exe']);
    const viaMcp = await m1.tool('read_mail_attachment', { id: lm.mails[0].id, name: 'notes.txt' });
    assert.match(viaMcp.text, /^<contenu_tiers source="pièce jointe" de="Club ‹club@basket\.fr›" nom="notes\.txt">\n/, 'framed: the text of a third party');
    assert.strictEqual(require(repo + '/lib/third-party').unframe(viaMcp.text).trim(), 'Rendez-vous à 14h, salle B.');
    assert.match(lm.mails[0].preview, /^<contenu_tiers source="mail"/, 'a preview too');
    assert.strictEqual((await m1.tool('read_mail_attachment', { id: lm.mails[0].id, index: 1, query: 'janvier' })).passages.length > 0, true);
    const m2 = mcp({ CORTEX_API_URL: '' });
    await m2.rpc('initialize', { protocolVersion: '2025-06-18' });
    assert.match((await m2.tool('read_mail_attachment', { id: lm.mails[0].id, index: 1 })).error, /application Cortex ouverte/);
    const aiClaude = require(repo + '/lib/ai-claude');
    assert.ok(aiClaude.READ_TOOLS.includes('read_mail_attachment'), 'a reading tool');
    assert.match(aiClaude.describe('mcp__cortex__read_mail_attachment', { name: 'notes.txt' }).label, /pièce jointe « notes\.txt »/);
    for (const sys of [aiClaude.SYSTEM, require(repo + '/lib/ai').SYSTEM]) assert.ok(sys.includes('read_mail_attachment'));
    // the engine with an API key runs it in the app
    const vault = { assistantMail: { readAttachment: (ref) => ({ ref }) } };
    assert.deepStrictEqual((await require(repo + '/lib/ai').runTool(vault, 'read_mail_attachment', { id: 'Mail/x', index: 2 })).ref, { id: 'Mail/x', name: undefined, n: 1, query: undefined, offset: undefined, max: 40000 });

    console.log('mail attachments: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  for (const k of kids) k.kill();
  if (srv) { srv.close(); srv.server.closeAllConnections?.(); }
  server.close();
  process.exit(process.exitCode || 0);
});
