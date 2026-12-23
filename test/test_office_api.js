// Word and PDF routes of the server: /api/office*, binary history, and the assistant's right to edit.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { extractDoc } = require(repo + '/lib/docs');
const { docxOutline } = require(repo + '/lib/docx-edit');
const { fakeSoffice } = require('./fakes/soffice');

const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
const ventes = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Ventes.xlsx'));
const deck = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Deck.pptx'));
const pdf = (n) => Buffer.from(['%PDF-1.4','1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj','2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj','3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj','trailer<</Root 1 0 R/Size 4>>','%' + n, '%%EOF'].join(String.fromCharCode(10))); // a tiny valid PDF; n makes the bytes differ
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };

(async () => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'office-api-'));
  fs.writeFileSync(path.join(vaultDir, 'Contrat.docx'), orig);
  fs.writeFileSync(path.join(vaultDir, 'Autre.docx'), orig);
  fs.writeFileSync(path.join(vaultDir, 'Ventes.xlsx'), ventes);
  fs.writeFileSync(path.join(vaultDir, 'Deck.pptx'), deck);
  fs.writeFileSync(path.join(vaultDir, 'Plan.pptx'), deck);
  fs.writeFileSync(path.join(vaultDir, 'a.pdf'), Buffer.from('%PDF-1.4\n1'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n\nv1\n');
  // the assistant has no engine here: /api/ai/chat answers « connecte-toi », never a real service or the real CLI
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  srv.vault.pdfCache = { get: () => ({ pages: ['x'] }), set() {} }; // no real PDF parsing here
  fs.writeFileSync(path.join(vaultDir, 'a.pdf'), pdf(1));
  srv.vault._loadFile(path.join(vaultDir, 'a.pdf'));
  const office = require(repo + '/lib/office');
  // conversions to PDF: never Office here (even when this PC has it), a fake LibreOffice
  const officePdf = require(repo + '/lib/office-pdf');
  const fake = fakeSoffice(fs.mkdtempSync(path.join(scratch, 'soffice-')));
  officePdf.hasApp = async () => false;
  officePdf.findSoffice = () => fake.file;
  const H ={ 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const api = (p, method = 'GET', body) => fetch(srv.url + p, { method, headers: method === 'GET' ? {} : H, body: body ? JSON.stringify(body) : undefined });
  const settled = (id) => until(() => { const n = srv.vault.notes.get(id); return n && n.textStatus !== 'pending'; }, id);
  try {
    await settled('Contrat.docx'); await settled('Autre.docx'); await settled('a.pdf'); await settled('Ventes.xlsx'); await settled('Deck.pptx'); await settled('Plan.pptx');

    // read the bytes: tracks the file
    let r = await api('/api/office?id=Contrat.docx');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-type'), /wordprocessingml\.document/);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(orig));
    let h = await (await api('/api/history?id=Contrat.docx')).json();
    assert.strictEqual(h.versions.length, 1);
    assert.strictEqual(h.versions[0].ext, 'docx');
    assert.strictEqual((await api('/api/office?id=Nope.docx')).status, 404);

    // write
    const b2 = Buffer.concat([orig, Buffer.from('#2')]);
    r = await api('/api/office', 'PUT', { id: 'Contrat.docx', data: b2.toString('base64'), typing: true });
    assert.strictEqual(r.status, 200);
    assert.ok((await r.json()).mtime > 0);
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.docx')).equals(b2));
    assert.strictEqual((await api('/api/office', 'PUT', { id: 'Contrat.md', data: 'AA==' })).status, 400);
    // the page tells its own saves from changes made elsewhere by the file's mtime
    const saved = srv.vault.notes.get('Contrat.docx').mtime;
    r = await api('/api/office?id=Contrat.docx');
    assert.strictEqual(Number(r.headers.get('x-mtime')), saved);
    await r.arrayBuffer();
    // « version actuelle »: the server gives the hash of the file as it is now
    h = await (await api('/api/history?id=Contrat.docx')).json();
    assert.strictEqual(h.currentHash, require('crypto').createHash('sha1').update(b2).digest('hex'));
    assert.strictEqual(h.versions[0].hash, h.currentHash);
    assert.strictEqual((await (await api('/api/history?id=Absent.md')).json()).currentHash, null);
    // text still being read: 409 « pending » (the page waits for the 'change' event), not « cloud »
    srv.vault.notes.get('Contrat.docx').textStatus = 'pending';
    r = await api('/api/office?id=Contrat.docx');
    assert.strictEqual(r.status, 409);
    let body = await r.json();
    assert.strictEqual(body.pending, true);
    assert.strictEqual(body.cloud, undefined);
    srv.vault.notes.get('Contrat.docx').textStatus = 'cloud';
    body = await (await api('/api/office?id=Contrat.docx')).json();
    assert.strictEqual(body.cloud, true);
    assert.strictEqual(body.pending, undefined);
    srv.vault.notes.get('Contrat.docx').textStatus = 'ok';
    // baseMtime: the file changed since the editor read it -> 409 conflict, nothing written, no version
    const nVersions = h.versions.length;
    const stale = Buffer.concat([orig, Buffer.from('#stale')]);
    r = await api('/api/office', 'PUT', { id: 'Contrat.docx', data: stale.toString('base64'), typing: true, baseMtime: saved - 5000 });
    assert.strictEqual(r.status, 409);
    body = await r.json();
    assert.strictEqual(body.conflict, true);
    assert.strictEqual(body.mtime, saved, 'the mtime on the disk, to write over it knowingly');
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.docx')).equals(b2), 'nothing written');
    assert.strictEqual((await (await api('/api/history?id=Contrat.docx')).json()).versions.length, nVersions, 'no version');
    // same baseMtime: written; fromDisk (the disk's version put back): labelled as a change made outside
    const b3 = Buffer.concat([orig, Buffer.from('#3')]);
    r = await api('/api/office', 'PUT', { id: 'Contrat.docx', data: b3.toString('base64'), typing: false, baseMtime: saved });
    assert.strictEqual(r.status, 200);
    const m3 = (await r.json()).mtime;
    const bd = Buffer.concat([orig, Buffer.from('#disk')]);
    r = await api('/api/office', 'PUT', { id: 'Contrat.docx', data: bd.toString('base64'), typing: false, baseMtime: m3, fromDisk: true });
    assert.strictEqual(r.status, 200);
    h = await (await api('/api/history?id=Contrat.docx')).json();
    assert.deepStrictEqual(h.versions.slice(0, 2).map((v) => v.reason), ['external', 'edit']);
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.docx')).equals(bd));

    // history bytes + restore
    h = await (await api('/api/history?id=Contrat.docx')).json();
    const first = h.versions[h.versions.length - 1];
    r = await api('/api/history/file?id=Contrat.docx&ts=' + first.ts);
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-type'), /wordprocessingml\.document/);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(orig));
    assert.strictEqual((await api('/api/history/file?id=Contrat.docx&ts=../x')).status, 404);
    const nBefore = h.versions.length;
    r = await api('/api/history/restore', 'POST', { id: 'Contrat.docx', ts: first.ts });
    assert.strictEqual(r.status, 200);
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.docx')).equals(orig));
    h = await (await api('/api/history?id=Contrat.docx')).json();
    assert.strictEqual(h.versions.length, nBefore, 'the restored state is already a version: no copy of it');
    assert.strictEqual(h.currentHash, first.hash, '« version actuelle » is the restored one');
    assert.ok(h.versions.some((v) => Buffer.from(fs.readFileSync(srv.vault.history.getFilePath('Contrat.docx', v.ts))).equals(bd)), 'the replaced state stays in the history');

    // the right to edit
    const outlineOf = async (chat) => api('/api/office/outline?id=Contrat.docx&chatId=' + chat);
    assert.strictEqual((await outlineOf('c1')).status, 403);
    const op = (id, chatId, ops) => api('/api/office/edit', 'POST', { chatId, id, ops });
    const para = docxOutline(orig).paragraphs.find((p) => p.text.includes('15 janvier 2027'));
    const ops = [{ op: 'replace_text', ref: para.ref, find: '15 janvier 2027', replace: '20 février 2027' }];
    assert.strictEqual((await op('Contrat.docx', 'c1', ops)).status, 403, 'no right yet');
    office.grant('c1', 'Contrat.docx');
    assert.strictEqual(office.allowed('c1', 'Contrat.docx'), true);
    assert.strictEqual(office.allowed('c1', 'Autre.docx'), false);
    assert.strictEqual(office.allowed('c2', 'Contrat.docx'), false);
    r = await outlineOf('c1');
    assert.strictEqual(r.status, 200);
    assert.ok((await r.json()).paragraphs.length > 3);
    assert.strictEqual((await op('Autre.docx', 'c1', ops)).status, 403, 'another document');
    r = await op('Contrat.docx', 'c1', ops);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await r.json(), { ok: true, id: 'Contrat.docx', changed: 1 });
    assert.ok(extractDoc(path.join(vaultDir, 'Contrat.docx')).text.includes('20 février 2027'));
    h = await (await api('/api/history?id=Contrat.docx')).json();
    assert.strictEqual(h.versions[0].reason, 'ai');
    r = await op('Contrat.docx', 'c1', [{ op: 'replace_text', ref: para.ref, find: 'absent du texte', replace: 'x' }]);
    assert.strictEqual(r.status, 400);
    assert.match((await r.json()).error, /opération 1/);
    // one document per chat
    office.grant('c1', 'Autre.docx');
    assert.strictEqual(office.allowed('c1', 'Contrat.docx'), false);
    assert.strictEqual(office.allowed('c1', 'Autre.docx'), true);

    // the right follows the document open in Cortex: each message sets it from its context, or takes it back
    const chat = async (chatId, note) => { const res = await api('/api/ai/chat', 'POST', { chatId, text: 'x', context: { note } }); await res.text(); return res.status; };
    assert.strictEqual(await chat('g1', 'Contrat.docx'), 200);
    assert.strictEqual(office.allowed('g1', 'Contrat.docx'), true, 'a message sent with the .docx open');
    assert.strictEqual(await chat('g1', 'Note'), 200);
    assert.strictEqual(office.allowed('g1', 'Contrat.docx'), false, 'next message with a note open: no right any more');
    assert.strictEqual((await op('Contrat.docx', 'g1', ops)).status, 403);
    await chat('g1', 'Contrat.docx');
    assert.strictEqual(await chat('g1', null), 200);
    assert.strictEqual(office.allowed('g1', 'Contrat.docx'), false, 'no document in the context');
    await chat('g1', 'a.pdf');
    assert.strictEqual(office.allowed('g1', 'a.pdf'), false, 'a PDF is never editable');
    // the editor closes during a running answer: the page takes the right back
    await chat('g1', 'Contrat.docx');
    await chat('g2', 'Contrat.docx');
    await chat('g3', 'Autre.docx');
    assert.strictEqual((await api('/api/office/release', 'POST', { chatId: 'g1', id: 'Autre.docx' })).status, 200);
    assert.strictEqual(office.allowed('g1', 'Contrat.docx'), true, 'another document: unchanged');
    assert.strictEqual(office.allowed('g3', 'Autre.docx'), false, 'the released one: taken back');
    await api('/api/office/release', 'POST', { chatId: 'g1', id: 'Contrat.docx' });
    assert.strictEqual(office.allowed('g1', 'Contrat.docx'), false);
    assert.strictEqual(office.allowed('g2', 'Contrat.docx'), false, 'no longer open in Cortex: no chat may edit it');
    assert.strictEqual((await op('Contrat.docx', 'g1', ops)).status, 403);
    // a new conversation (reset): the old chat's right goes
    await chat('g3', 'Autre.docx');
    assert.strictEqual(office.allowed('g3', 'Autre.docx'), true);
    await api('/api/ai/reset', 'POST', { chatId: 'g3' });
    assert.strictEqual(office.allowed('g3', 'Autre.docx'), false);

    // ---------- Excel and PowerPoint: the same right, routes and history as Word ----------
    // the faithful preview: a PDF made by the (fake) LibreOffice, kept in the cache of this PC; the file is now tracked
    assert.strictEqual(srv.vault.isTracked('Ventes.xlsx'), false);
    r = await api('/api/office/preview?id=Ventes.xlsx');
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.strictEqual(r.headers.get('content-type'), 'application/pdf');
    assert.strictEqual(r.headers.get('x-preview-method'), 'libreoffice');
    assert.ok(Buffer.from(await r.arrayBuffer()).slice(0, 5).toString('latin1') === '%PDF-');
    h = await (await api('/api/history?id=Ventes.xlsx')).json();
    assert.deepStrictEqual(h.versions.map((v) => v.reason), ['open'], 'a previewed file is tracked');
    const soffice = fake.calls().length;
    assert.strictEqual(soffice, 1);
    assert.notStrictEqual(fake.calls()[0].args.pop(), path.join(vaultDir, 'Ventes.xlsx'), 'LibreOffice gets a copy');
    r = await api('/api/office/preview?id=Ventes.xlsx');
    assert.strictEqual(r.status, 200);
    await r.arrayBuffer();
    assert.strictEqual(fake.calls().length, soffice, 'unchanged file: the cached preview');
    const previews = path.join(process.env.CORTEX_DATA_DIR, 'previews');
    assert.ok(fs.readdirSync(previews).some((f) => f.endsWith('.pdf')), 'the cache is under the data folder');
    assert.ok(!fs.readdirSync(vaultDir).some((f) => /previews|\.pdf$/i.test(f) && f !== 'a.pdf'), 'nothing in the vault');
    // not a workbook or a deck, unknown: 404
    assert.strictEqual((await api('/api/office/preview?id=Contrat.docx')).status, 404);
    assert.strictEqual((await api('/api/office/preview?id=Nope.xlsx')).status, 404);
    // an online-only deck: 409, nothing read (no conversion, no version)
    srv.vault.notes.get('Deck.pptx').textStatus = 'cloud';
    r = await api('/api/office/preview?id=Deck.pptx');
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).cloud, true);
    srv.vault.notes.get('Deck.pptx').textStatus = 'ok';
    const realCloud = srv.vault.cloud;
    srv.vault.cloud = { isCloudOnly: async (f) => path.basename(f) === 'Deck.pptx' }; // by the file's attributes
    r = await api('/api/office/preview?id=Deck.pptx');
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).cloud, true);
    srv.vault.cloud = realCloud;
    assert.strictEqual(fake.calls().length, soffice, 'no conversion');
    assert.strictEqual(srv.vault.isTracked('Deck.pptx'), false, 'no version: the file was not read');
    // previewed while its text is still being read (pending): local by its attributes, so its version is kept
    srv.vault.notes.get('Plan.pptx').textStatus = 'pending';
    srv.vault.cloud = { isCloudOnly: async (f) => path.basename(f) === 'Plan.pptx' };
    r = await api('/api/office/preview?id=Plan.pptx');
    assert.strictEqual(r.status, 409, 'pending and online only: refused');
    await r.json();
    assert.strictEqual(fake.calls().length, soffice, 'not converted');
    assert.strictEqual(srv.vault.isTracked('Plan.pptx'), false, 'pending and online only: never read');
    srv.vault.cloud = { isCloudOnly: async () => false };
    r = await api('/api/office/preview?id=Plan.pptx');
    assert.strictEqual(r.status, 200, await r.clone().text());
    await r.arrayBuffer();
    h = await (await api('/api/history?id=Plan.pptx')).json();
    assert.deepStrictEqual(h.versions.map((v) => v.reason), ['open'], 'previewed while pending: tracked');
    srv.vault.cloud = realCloud;
    srv.vault.notes.get('Plan.pptx').textStatus = 'ok';
    // no converter on this PC: 501 and the text view
    officePdf.findSoffice = () => null;
    r = await api('/api/office/preview?id=Deck.pptx');
    assert.strictEqual(r.status, 501);
    assert.deepStrictEqual(await r.json(), { error: 'Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC', fallback: 'text' });
    // export without converter: Excel / PowerPoint have no printing fallback
    r = await api('/api/office/export-pdf', 'POST', { id: 'Deck.pptx' });
    assert.strictEqual(r.status, 501);
    assert.deepStrictEqual(await r.json(), { error: 'Nécessite Microsoft Office ou LibreOffice sur ce PC' });
    r = await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' });
    assert.strictEqual(r.status, 501);
    assert.strictEqual((await r.json()).fallback, 'print', 'Word keeps its printing fallback');
    officePdf.findSoffice = () => fake.file;
    // export of a deck: Deck.pdf next to it
    r = await api('/api/office/export-pdf', 'POST', { id: 'Deck.pptx' });
    assert.strictEqual(r.status, 200, await r.clone().text());
    body = await r.json();
    assert.deepStrictEqual({ ok: body.ok, pdfId: body.pdfId, method: body.method }, { ok: true, pdfId: 'Deck.pdf', method: 'libreoffice' });
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Deck.pdf'), 'latin1').startsWith('%PDF-'));
    // the printing fallback (Electron) is for Word only
    assert.strictEqual((await api('/api/office/pdf', 'PUT', { id: 'Deck.pptx', data: pdf('print').toString('base64') })).status, 404);
    office.grant('c1', 'Ventes.xlsx');
    assert.strictEqual(office.allowed('c1', 'Ventes.xlsx'), true);
    assert.strictEqual(office.allowed('c1', 'Contrat.docx'), false, 'one file per chat');
    const xOutline = (qs) => api('/api/office/outline?id=Ventes.xlsx&chatId=c1' + qs);
    r = await xOutline('&sheet=' + encodeURIComponent('Résumé'));
    assert.strictEqual(r.status, 200);
    let o = await r.json();
    assert.deepStrictEqual(o.sheets.map((s) => s.name), ['Ventes 2026', 'Résumé'], 'every sheet is listed');
    assert.strictEqual(o.sheets[0].cells, undefined, 'cells only for the sheet asked');
    assert.ok(o.sheets[1].cells.some((c) => c.ref === 'B1' && c.formula), JSON.stringify(o.sheets[1]));
    o = await (await xOutline('&sheet=' + encodeURIComponent('Ventes 2026') + '&range=A1:B2')).json();
    assert.deepStrictEqual(o.sheets[0].cells.map((c) => c.ref), ['A1', 'B1', 'A2', 'B2'], 'range passed to the outline');
    r = await xOutline('&sheet=Absente');
    assert.strictEqual(r.status, 400);
    assert.match((await r.json()).error, /Absente/);
    assert.strictEqual((await api('/api/office/outline?id=Ventes.xlsx&chatId=c2')).status, 403);
    // edit: a new version « ai » after the one taken when it was opened
    r = await op('Ventes.xlsx', 'c1', [{ op: 'set_cells', sheet: 'Résumé', ref: 'A3', values: [['Vérifié par Claude']] }]);
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.deepStrictEqual(await r.json(), { ok: true, id: 'Ventes.xlsx', changed: 1 });
    assert.ok(extractDoc(path.join(vaultDir, 'Ventes.xlsx')).text.includes('Vérifié par Claude'));
    h = await (await api('/api/history?id=Ventes.xlsx')).json();
    assert.deepStrictEqual(h.versions.map((v) => v.reason), ['ai', 'open']);
    assert.ok(h.versions.every((v) => v.ext === 'xlsx'));
    r = await op('Ventes.xlsx', 'c1', [{ op: 'set_cells', sheet: 'Résumé', ref: 'A4', values: [['=SOMME(B1;B1)']] }]);
    assert.strictEqual(r.status, 400, 'a French formula is refused');
    assert.match((await r.json()).error, /opération 1/);
    // another file of the vault: no right
    const slideOps = [{ op: 'replace_text', ref: 'slide1:2:0', find: '2026', replace: '2027' }];
    assert.strictEqual((await op('Deck.pptx', 'c1', slideOps)).status, 403);
    // the old bytes, and the restore
    const firstX = h.versions[h.versions.length - 1];
    r = await api('/api/history/file?id=Ventes.xlsx&ts=' + firstX.ts);
    assert.match(r.headers.get('content-type'), /spreadsheetml\.sheet/);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(ventes));
    r = await api('/api/history/restore', 'POST', { id: 'Ventes.xlsx', ts: firstX.ts });
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.ok(fs.readFileSync(path.join(vaultDir, 'Ventes.xlsx')).equals(ventes), 'the original bytes are back');
    // the preview of a version of the history
    const nCalls = fake.calls().length;
    r = await api('/api/office/preview?id=Ventes.xlsx&ts=' + h.versions[0].ts);
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.strictEqual(r.headers.get('content-type'), 'application/pdf');
    await r.arrayBuffer();
    assert.strictEqual(fake.calls().length, nCalls + 1);
    assert.match(fake.calls()[nCalls].args.pop(), /\.xlsx$/, 'converted as a workbook');
    r = await api('/api/office/preview?id=Ventes.xlsx&ts=' + h.versions[0].ts);
    await r.arrayBuffer();
    assert.strictEqual(fake.calls().length, nCalls + 1, 'a version again: from the cache (its hash is the key)');
    assert.strictEqual((await api('/api/office/preview?id=Ventes.xlsx&ts=0-nope')).status, 404);
    assert.strictEqual((await api('/api/office/preview?id=Contrat.docx&ts=' + first.ts)).status, 404, 'Excel and PowerPoint only');
    // PowerPoint: right given by a message sent with the deck open
    assert.strictEqual(await chat('p1', 'Deck.pptx'), 200);
    assert.strictEqual(office.allowed('p1', 'Deck.pptx'), true);
    r = await api('/api/office/outline?id=Deck.pptx&chatId=p1');
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).slides[0].slide, 'slide1');
    assert.strictEqual(await chat('p2', 'Ventes.xlsx'), 200);
    assert.strictEqual(office.allowed('p2', 'Ventes.xlsx'), true, 'a message sent with the workbook open');
    // the deck is open in PowerPoint (locked): 423, and the message names PowerPoint
    const deckFile = path.join(vaultDir, 'Deck.pptx');
    const realRename = fs.renameSync;
    fs.renameSync = function (from, to, ...rest) { if (String(to) === deckFile) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return realRename.call(this, from, to, ...rest); };
    try { r = await op('Deck.pptx', 'p1', slideOps); } finally { fs.renameSync = realRename; }
    assert.strictEqual(r.status, 423);
    body = await r.json();
    assert.strictEqual(body.error, 'Le fichier est ouvert dans PowerPoint : ferme-le pour que Claude le modifie');
    assert.strictEqual(body.code, 'locked');
    assert.ok(fs.readFileSync(deckFile).equals(deck), 'deck unchanged');
    r = await op('Deck.pptx', 'p1', slideOps);
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.ok(extractDoc(deckFile).text.includes('Bilan 2027'));
    // a tracked workbook changed outside of Cortex: the watcher keeps it
    // (once the changes above have been told: their own pass would see this one, and hide a watcher that lost the file)
    await new Promise((ok) => setTimeout(ok, 600));
    const nX = srv.vault.history.list('Ventes.xlsx').length;
    fs.writeFileSync(path.join(vaultDir, 'Ventes.xlsx'), Buffer.concat([ventes, Buffer.from('#ext')]));
    await until(() => srv.vault.history.list('Ventes.xlsx').length === nX + 1, 'watcher: a version of Ventes.xlsx');
    assert.strictEqual(srv.vault.history.list('Ventes.xlsx')[0].reason, 'external');

    // a PDF opened in Cortex is tracked: regenerated elsewhere, it keeps its versions
    assert.strictEqual(srv.vault.isTracked('a.pdf'), false);
    assert.strictEqual((await api('/api/note?id=a.pdf')).status, 200);
    assert.strictEqual(srv.vault.isTracked('a.pdf'), true);
    fs.writeFileSync(path.join(vaultDir, 'a.pdf'), Buffer.from('%PDF-1.4\n2'));
    await until(() => srv.vault.history.list('a.pdf').length === 2, 'watcher: 2 versions of a.pdf');
    r = await api('/api/history/file?id=a.pdf&ts=' + srv.vault.history.list('a.pdf').pop().ts);
    assert.strictEqual(r.headers.get('content-type'), 'application/pdf', 'an old PDF shows in the viewer');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdf(1)));
    r = await api('/api/history/restore', 'POST', { id: 'a.pdf', ts: srv.vault.history.list('a.pdf').pop().ts });
    assert.strictEqual(r.status, 200);
    assert.ok(fs.readFileSync(path.join(vaultDir, 'a.pdf')).equals(pdf(1)));

    // a Markdown note's version is restored as text, as before (not through the Word / PDF path)
    r = await api('/api/note', 'PUT', { id: 'Note', content: '# Note\n\nv2\n' });
    assert.strictEqual(r.status, 200);
    h = await (await api('/api/history?id=Note')).json();
    assert.strictEqual(h.versions.length, 1);
    assert.strictEqual(h.versions[0].ext, 'md');
    r = await api('/api/history/restore', 'POST', { id: 'Note', ts: h.versions[0].ts });
    assert.strictEqual(r.status, 200, await r.clone().text());
    assert.strictEqual(fs.readFileSync(path.join(vaultDir, 'Note.md'), 'utf8'), '# Note\n\nv1\n');
    h = await (await api('/api/history?id=Note')).json();
    assert.strictEqual(h.versions[0].reason, 'restore', 'the replaced text stays in the history');
    assert.strictEqual((await api('/api/history/file?id=Note&ts=' + h.versions[0].ts)).status, 404, 'a note version is not a file version');
    console.log('office api OK');
  } finally { srv.close(); srv.server.closeAllConnections?.(); }
  process.exit(0); // close() leaves the server's background timers (mail cycle, catalogue) running
})().catch((e) => { console.error(e); process.exit(1); });
