// « Exporter en PDF »: lib/office-pdf.js (Word, LibreOffice), POST /api/office/export-pdf, and the previous PDF kept in the history.
// Word and LibreOffice are never started here (a fake soffice does the work); CORTEX_TEST_WORD=1 / CORTEX_TEST_SOFFICE=1 run the real ones.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { fileURLToPath } = require('url');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const officePdf = require(repo + '/lib/office-pdf');

const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
const pdf = (n) => Buffer.from('%PDF-1.4\n%' + n + '\n%' + '%EOF');

// the fake LibreOffice: a Node script (a .cmd cannot be started without a shell). It records what it received and writes a PDF in --outdir.
function fakeSoffice(dir) {
  const log = path.join(dir, 'soffice-calls.json');
  const file = path.join(dir, 'soffice.js');
  const code = [
    "const fs = require('fs'), path = require('path'), url = require('url');",
    'const args = process.argv.slice(2);',
    "const out = args[args.indexOf('--outdir') + 1];",
    'const src = args[args.length - 1];',
    "const env = args.find((a) => a.startsWith('-env:UserInstallation=')).slice(22);",
    'const log = ' + JSON.stringify(log) + ';',
    "const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];",
    'calls.push({ args, profileExists: fs.existsSync(url.fileURLToPath(env)), srcExists: fs.existsSync(src) });',
    'fs.writeFileSync(log, JSON.stringify(calls));',
    "fs.writeFileSync(path.join(out, path.basename(src).replace(/\\.[^.]*$/, '') + '.pdf'), '%PDF-1.4\\n%fake ' + calls.length + '\\n%' + '%EOF');",
  ].join('\n');
  fs.writeFileSync(file, code);
  return { file, calls: () => JSON.parse(fs.readFileSync(log, 'utf8')) };
}

(async () => {
  // the PowerShell script: Word's export, and no path in it (they travel as environment variables)
  {
    const s = officePdf.wordScript();
    assert.ok(s.includes('ExportAsFixedFormat') && s.includes('Word.Application') && s.includes('$word.Quit'));
    assert.ok(/finally/.test(s), 'Word always quits');
    assert.ok(s.includes('$env:CORTEX_SRC') && s.includes('$env:CORTEX_DEST'));
    assert.ok(!/[A-Za-z]:\\|\.docx|\.pdf/.test(s), 'no path in the script');
  }

  // only the Word instance Cortex created is ever quit or killed: its PID is recorded, Quit is conditional
  {
    const s = officePdf.wordScript();
    assert.ok(s.includes('Get-Process WINWORD') && s.includes('$env:CORTEX_PIDFILE') && s.includes('Set-Content'), 'the new Word PID is recorded');
    assert.ok(/if \(\$own -and \$word -ne \$null\) \{ try \{ if \(\$word\.Documents\.Count -eq 0\) \{ \$word\.Quit/.test(s), 'Quit only when the instance is ours, and still empty');
    assert.ok(/\$word\.Documents\.Count -eq 0/.test(s), "a Word that already has documents is the user's");
    assert.strictEqual(s.split('Quit').length, 2, 'a single, conditional Quit');
    assert.strictEqual(officePdf.recordedPid(path.join(scratch, 'no-such.pid')), 0);
  }

  // Excel and PowerPoint: the same rules as Word (paths through the environment, PID recorded, Quit only for Cortex's own instance)
  {
    const noPath = /[A-Za-z]:\\|\.(docx|xlsx|pptx|pdf)\b/i;
    assert.strictEqual(officePdf.appScript('word'), officePdf.wordScript(), 'the Word script is the same');
    const x = officePdf.appScript('excel');
    assert.ok(x.includes('Excel.Application') && x.includes('ExportAsFixedFormat') && x.includes('$env:CORTEX_SRC') && x.includes('$env:CORTEX_DEST'));
    assert.ok(x.includes('Workbooks.Open($src, 0, $true)') && x.includes('ExportAsFixedFormat(0, $dest)') && x.includes('Close($false)'));
    assert.ok(x.includes('Get-Process EXCEL') && x.includes('$env:CORTEX_PIDFILE') && /\$excel\.Workbooks\.Count -eq 0/.test(x), "an Excel that already has workbooks is the user's");
    // an unreachable default printer blocks Excel's export: Cortex's own instance prints to « Microsoft Print to PDF »
    // (Excel refuses to change it while no workbook is open: it is done after Open, before the export, in an « if ($own) » of its own)
    assert.ok(x.includes('Microsoft Print to PDF') && x.includes('$excel.ActivePrinter = ') && x.includes('HKEY_CURRENT_USER\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Devices'));
    assert.ok(x.includes("-match ' (\\S+) \\S+:$'"), 'the word between name and port (« on », « sur ») is read from ActivePrinter');
    const set = x.indexOf('$excel.ActivePrinter = ');
    const guard = x.lastIndexOf('if ($own) {', set);
    assert.ok(guard > x.indexOf('Workbooks.Open') && set < x.indexOf('ExportAsFixedFormat'), 'only for its own instance, after Open, before the export');
    assert.ok(!/Default|SetDefaultPrinter|WshNetwork/i.test(x), 'the Windows default printer is never touched');
    const p = officePdf.appScript('powerpoint');
    assert.ok(p.includes('PowerPoint.Application') && p.includes('Presentations.Open($src, -1, 0, 0)') && p.includes('SaveAs($dest, 32)') && p.includes('Close()'));
    assert.ok(p.includes('Get-Process POWERPNT') && /\$ppt\.Presentations\.Count -eq 0/.test(p), "a PowerPoint that already has presentations is the user's");
    assert.ok(!p.includes('.Visible = $false') && !p.includes('Visible'), 'PowerPoint is never hidden');
    for (const kind of ['word', 'excel', 'powerpoint']) {
      const s = officePdf.appScript(kind);
      assert.ok(!noPath.test(s), kind + ': no path in the script');
      assert.ok(!s.includes('"'), kind + ': no double quote (the script goes through a command line)');
      assert.ok(s.includes('$env:CORTEX_SRC') && s.includes('$env:CORTEX_DEST') && s.includes('Set-Content -LiteralPath $pidFile'), kind);
      assert.strictEqual(s.split('Quit').length, 2, kind + ': a single Quit');
      // the user may open a file in Cortex's hidden instance meanwhile (PowerPoint is single-instance): Quit only once it is empty again
      const files = { word: 'Documents', excel: 'Workbooks', powerpoint: 'Presentations' }[kind];
      const quitLine = s.split('\n').find((l) => l.includes('Quit'));
      assert.ok(/^\s*if \(\$own -and (\$\w+) -ne \$null\) \{ try \{ if \(\1\.(\w+)\.Count -eq 0\) \{ \1\.Quit\(/.test(quitLine), kind + ': Quit only when the instance is ours: ' + quitLine);
      assert.ok(quitLine.includes('.' + files + '.Count -eq 0'), kind + ': the emptiness guard is on the Quit line');
      assert.ok(s.indexOf('$doc.Close') < s.indexOf('Quit'), kind + ': its own file is closed first');
      assert.ok(/finally/.test(s), kind + ': cleanup always runs');
    }
    assert.throws(() => officePdf.appScript('access'));
    await assert.rejects(() => officePdf.officeToPdf(path.join(scratch, 'x.odt'), path.join(scratch, 'x.pdf')), /format/);
  }

  // temporary-folder cleanup that fails (EBUSY: a program still holds a file) never replaces the real error
  {
    const d = fs.mkdtempSync(path.join(scratch, 'pdf0-'));
    const bad = path.join(d, 'bad.js');
    fs.writeFileSync(bad, "console.error('conversion impossible'); process.exit(3);");
    const realRm = fs.rmSync;
    fs.rmSync = () => { throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }); };
    try {
      officePdf.rmQuiet(d); // does not throw
      await assert.rejects(() => officePdf.libreToPdf(path.join(d, 'x.docx'), path.join(d, 'x.pdf'), { soffice: bad }), (e) => /conversion impossible/.test(e.message) && !/EBUSY/.test(e.message));
    } finally { fs.rmSync = realRm; }
  }

  // replaceFile on a PDF: the old one is kept
  {
    const root = fs.mkdtempSync(path.join(scratch, 'pdf1-'));
    fs.writeFileSync(path.join(root, 'a.pdf'), pdf(1));
    const v = new Vault(root);
    v.pdfCache = { get: () => ({ pages: ['x'] }), set() {} };
    v.scan();
    await v.replaceFile('a.pdf', pdf(2), { reason: 'export' });
    const l = v.history.list('a.pdf');
    assert.strictEqual(l.length, 2); assert.strictEqual(l[0].reason, 'export');
    assert.ok(fs.readFileSync(v.history.getFilePath('a.pdf', l[1].ts)).equals(pdf(1)), 'the old PDF is kept');
    // a second export right after: the note is still « pending » (its text is being read again), not online-only
    v.notes.get('a.pdf').textStatus = 'pending';
    await v.replaceFile('a.pdf', pdf(3), { reason: 'export', allowCloud: true });
    assert.ok(fs.readFileSync(path.join(root, 'a.pdf')).equals(pdf(3)));
    assert.strictEqual(v.history.list('a.pdf').filter((x) => x.reason === 'export').length, 2);
    v.notes.get('a.pdf').textStatus = 'pending';
    await v.replaceFile('a.pdf', pdf(5), { reason: 'export' }); // even without allowCloud: pending is not online-only
    // online only (by the file's attributes): refused, unless the user asked for it
    v.cloud = { isCloudOnly: async () => true };
    await assert.rejects(() => v.replaceFile('a.pdf', pdf(4), { reason: 'export' }), /en ligne/);
    assert.ok(fs.readFileSync(path.join(root, 'a.pdf')).equals(pdf(5)), 'nothing written');
    await v.replaceFile('a.pdf', pdf(4), { reason: 'export', allowCloud: true });
    assert.ok(fs.readFileSync(path.join(root, 'a.pdf')).equals(pdf(4)));
    assert.ok(v.history.list('a.pdf').some((x) => fs.readFileSync(v.history.getFilePath('a.pdf', x.ts)).equals(pdf(5))), 'the old one was read and kept');
    // a PDF that does not exist yet: created (create), refused without
    await assert.rejects(() => v.replaceFile('b.pdf', pdf(1), { reason: 'export' }), /inconnu/);
    await v.replaceFile('b.pdf', pdf(1), { reason: 'export', create: true });
    assert.ok(fs.readFileSync(path.join(root, 'b.pdf')).equals(pdf(1)));
  }

  // libreToPdf with a fake soffice: arguments as an array (no shell), result moved, temporary profile removed
  const dir = fs.mkdtempSync(path.join(scratch, 'pdf2-'));
  const fake = fakeSoffice(dir);
  {
    const name = process.platform === 'win32' ? 'CV & moi (1) $x.docx' : 'CV & "moi" $x.docx'; // Windows forbids " in a name
    const src = path.join(dir, name);
    fs.writeFileSync(src, orig);
    const dest = path.join(dir, 'dest.pdf');
    await officePdf.libreToPdf(src, dest, { soffice: fake.file });
    assert.ok(fs.readFileSync(dest).toString().startsWith('%PDF-'), 'the PDF reached its place');
    const c = fake.calls()[0];
    assert.strictEqual(c.args[c.args.length - 1], src, 'the name arrives intact');
    assert.ok(c.srcExists && c.profileExists);
    for (const a of ['--headless', '--norestore', '--convert-to', 'pdf', '--outdir']) assert.ok(c.args.includes(a), a);
    const profile = fileURLToPath(c.args.find((a) => a.startsWith('-env:UserInstallation=')).slice(22));
    assert.ok(!fs.existsSync(profile), 'the temporary profile is removed');
    assert.ok(!fs.existsSync(path.dirname(profile)), 'and its folder');
    await assert.rejects(() => officePdf.libreToPdf(src, dest, { soffice: null }), /LibreOffice/);
  }

  // toPdf: the Office program of the format, otherwise LibreOffice, otherwise « noconverter »
  {
    const real = { hasApp: officePdf.hasApp, findSoffice: officePdf.findSoffice, officeToPdf: officePdf.officeToPdf };
    const xlsx = path.join(dir, 'Résultats 2026.xlsx');
    fs.writeFileSync(xlsx, 'not really a workbook');
    try {
      const asked = [];
      officePdf.hasApp = async (kind) => { asked.push(kind); return false; };
      officePdf.findSoffice = () => fake.file;
      const n = fake.calls().length;
      assert.strictEqual(await officePdf.toPdf(xlsx, path.join(dir, 'res.pdf')), 'libreoffice');
      assert.deepStrictEqual(asked, ['excel']);
      assert.ok(fs.readFileSync(path.join(dir, 'res.pdf')).toString().startsWith('%PDF-'));
      assert.strictEqual(fake.calls()[n].args[fake.calls()[n].args.length - 1], xlsx);
      // the Office program wins, chosen by the extension
      const done = [];
      officePdf.hasApp = async () => true;
      officePdf.officeToPdf = async (src, dest) => { done.push(path.extname(src)); fs.writeFileSync(dest, pdf('office')); };
      assert.strictEqual(await officePdf.toPdf(xlsx, path.join(dir, 'res.pdf')), 'excel');
      assert.strictEqual(await officePdf.toPdf(path.join(dir, 'p.pptx'), path.join(dir, 'p.pdf')), 'powerpoint');
      assert.strictEqual(await officePdf.toPdf(path.join(dir, 'd.docx'), path.join(dir, 'd.pdf')), 'word');
      assert.deepStrictEqual(done, ['.xlsx', '.pptx', '.docx']);
      // nothing to convert with
      officePdf.hasApp = async () => false;
      officePdf.findSoffice = () => null;
      await assert.rejects(() => officePdf.toPdf(xlsx, path.join(dir, 'none.pdf')), (e) => e.code === 'noconverter' && /PDF/.test(e.message));
      assert.ok(!fs.existsSync(path.join(dir, 'none.pdf')));
    } finally { Object.assign(officePdf, real); } // a failing assertion must not leave fakes for the next cases
    // hasApp: never true off Windows, an unknown program is never installed; hasWord stays
    if (process.platform !== 'win32') assert.strictEqual(await officePdf.hasApp('excel'), false);
    assert.strictEqual(await officePdf.hasApp('access'), false);
    assert.strictEqual(typeof officePdf.hasWord, 'function');
  }

  // the route: which program is used, 501 when none, replace + history
  {
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'pdf3-'));
    fs.writeFileSync(path.join(vaultDir, 'Contrat.docx'), orig);
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
    srv.vault.pdfCache = { get: () => ({ pages: ['x'] }), set() {} };
    const H = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
    const api = (p, method = 'GET', body) => fetch(srv.url + p, { method, headers: method === 'GET' ? {} : H, body: body ? JSON.stringify(body) : undefined });
    const until = async (fn) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé'); };
    const real = { hasWord: officePdf.hasWord, findSoffice: officePdf.findSoffice, wordToPdf: officePdf.wordToPdf };
    try {
      await until(() => { const n = srv.vault.notes.get('Contrat.docx'); return n && n.textStatus !== 'pending'; });
      // neither
      officePdf.hasWord = async () => false; officePdf.findSoffice = () => null;
      let r = await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' });
      assert.strictEqual(r.status, 501);
      const b = await r.json();
      assert.strictEqual(b.fallback, 'print'); assert.ok(b.error);
      assert.ok(!fs.existsSync(path.join(vaultDir, 'Contrat.pdf')));
      // unknown / not a Word document
      assert.strictEqual((await api('/api/office/export-pdf', 'POST', { id: 'Nope.docx' })).status, 404);
      assert.strictEqual((await api('/api/office/export-pdf', 'POST', { id: 'a.md' })).status, 404);
      // no Word, a (fake) LibreOffice
      officePdf.findSoffice = () => fake.file;
      r = await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' });
      assert.strictEqual(r.status, 200);
      let body = await r.json();
      assert.deepStrictEqual({ ok: body.ok, pdfId: body.pdfId, method: body.method }, { ok: true, pdfId: 'Contrat.pdf', method: 'libreoffice' });
      const first = fs.readFileSync(path.join(vaultDir, 'Contrat.pdf'));
      assert.ok(first.toString().startsWith('%PDF-'));
      assert.ok(srv.vault.notes.get('Contrat.pdf'), 'the PDF is a note of the brain');
      // a second export right away (the new PDF's text may still be read): works, 2 versions « exporté »
      srv.vault.notes.get('Contrat.pdf').textStatus = 'pending';
      r = await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' });
      assert.strictEqual(r.status, 200, JSON.stringify(await r.clone().json()));
      assert.ok(!fs.readFileSync(path.join(vaultDir, 'Contrat.pdf')).equals(first));
      const h = await (await api('/api/history?id=Contrat.pdf')).json();
      assert.strictEqual(h.versions.filter((v) => v.reason === 'export').length, 2);
      assert.strictEqual(h.versions[0].reason, 'export');
      assert.ok(fs.readFileSync(srv.vault.history.getFilePath('Contrat.pdf', h.versions[1].ts)).equals(first), 'the first export is kept');
      // Word wins over LibreOffice
      let wordArgs = null;
      officePdf.hasWord = async () => true;
      officePdf.wordToPdf = async (src, dest) => { wordArgs = { src, dest }; fs.writeFileSync(dest, pdf('word')); };
      body = await (await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' })).json();
      assert.strictEqual(body.method, 'word');
      assert.ok(wordArgs.src.endsWith('Contrat.docx') && wordArgs.src !== path.join(vaultDir, 'Contrat.docx'), 'Word gets a copy, never the original');
      assert.ok(!fs.existsSync(path.dirname(wordArgs.dest)), 'the temporary folder is removed');
      assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.pdf')).equals(pdf('word')));
      // a failing conversion: error, the PDF stays
      officePdf.wordToPdf = async () => { throw new Error('Word : boom'); };
      r = await api('/api/office/export-pdf', 'POST', { id: 'Contrat.docx' });
      assert.strictEqual(r.status, 500); assert.match((await r.json()).error, /boom/);
      assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.pdf')).equals(pdf('word')));
      // the fallback (Electron's printToPDF) puts its bytes through the same path
      r = await api('/api/office/pdf', 'PUT', { id: 'Contrat.docx', data: pdf('print').toString('base64') });
      assert.strictEqual(r.status, 200); assert.strictEqual((await r.json()).pdfId, 'Contrat.pdf');
      assert.ok(fs.readFileSync(path.join(vaultDir, 'Contrat.pdf')).equals(pdf('print')));
      assert.strictEqual((await api('/api/office/pdf', 'PUT', { id: 'Contrat.docx', data: Buffer.from('pas un pdf').toString('base64') })).status, 400);
    } finally { Object.assign(officePdf, real); }
  }

  // the real programs, only when asked (Word is not started by the default run)
  if (process.env.CORTEX_TEST_WORD === '1') {
    assert.strictEqual(await officePdf.hasWord(), true, 'Word is installed');
    const pids = () => require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }'], { encoding: 'utf8' }).split(/\s+/).filter(Boolean);
    const wordBefore = pids();
    const d = fs.mkdtempSync(path.join(scratch, 'word-'));
    fs.writeFileSync(path.join(d, 'Contrat.docx'), orig);
    await officePdf.wordToPdf(path.join(d, 'Contrat.docx'), path.join(d, 'Contrat.pdf'));
    const out = fs.readFileSync(path.join(d, 'Contrat.pdf'));
    assert.ok(out.slice(0, 5).toString() === '%PDF-' && out.length > 1000, 'a real PDF from Word');
    await new Promise((r) => setTimeout(r, 3000)); // Word takes a moment to leave
    const wordAfter = pids();
    assert.deepStrictEqual(wordAfter.filter((x) => !wordBefore.includes(x)), [], 'no WINWORD left by the export');
    assert.deepStrictEqual(wordBefore.filter((x) => !wordAfter.includes(x)), [], "the user's Word is still there");
    console.log('(Word réel : PDF de ' + out.length + ' octets ; WINWORD avant ' + wordBefore.length + ', après ' + wordAfter.length + ')');
  }
  if (process.env.CORTEX_TEST_SOFFICE === '1') {
    officePdf.forgetSoffice();
    const so = officePdf.findSoffice();
    assert.ok(so, 'LibreOffice is installed');
    const d = fs.mkdtempSync(path.join(scratch, 'lo-'));
    fs.writeFileSync(path.join(d, 'Contrat.docx'), orig);
    await officePdf.libreToPdf(path.join(d, 'Contrat.docx'), path.join(d, 'Contrat.pdf'), { soffice: so });
    assert.ok(fs.readFileSync(path.join(d, 'Contrat.pdf')).slice(0, 5).toString() === '%PDF-');
  }
  console.log('office_pdf OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
