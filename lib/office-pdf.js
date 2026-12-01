// Word (.docx) -> PDF with the programs of this PC: Word (COM, Windows) or LibreOffice (headless).
// No program at all: the caller falls back to Electron's printToPDF (see electron/main.js).
// Paths never go into a command line or a script: they travel as environment variables or argument arrays, without a shell.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

// Word is driven through a script of its own: a new, invisible Word instance (the user's own Word, if running, is left alone)
// that opens the file read-only, exports it (17 = wdExportFormatPDF) and always quits.
const WORD_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$src = $env:CORTEX_SRC',
  '$dest = $env:CORTEX_DEST',
  '$word = $null',
  '$doc = $null',
  'try {',
  '  $word = New-Object -ComObject Word.Application',
  '  $word.Visible = $false',
  '  $word.DisplayAlerts = 0',
  '  $doc = $word.Documents.Open($src, $false, $true, $false)', // ConfirmConversions, ReadOnly, AddToRecentFiles
  '  $doc.ExportAsFixedFormat($dest, 17)',
  '} finally {',
  '  if ($doc -ne $null) { try { $doc.Close([ref]0) } catch { } }',
  '  if ($word -ne $null) { try { $word.Quit([ref]0) } catch { } }',
  '}',
  'exit 0', // the cleanup above may fail quietly; a failure of the export itself stopped the script before
].join('\n');
const wordScript = () => WORD_SCRIPT;

// one conversion at a time (Word and LibreOffice do not like being driven in parallel)
let queue = Promise.resolve();
const enqueue = (job) => {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
};

// kill the program and what it started (Word stays alive after its PowerShell is killed)
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

function run(cmd, args, opts, timeoutMs, what) {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const child = execFile(cmd, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error(what + ' ne répond pas (délai dépassé)'));
      if (err) return reject(new Error(what + ' : ' + (String(stderr || stdout || '').trim().split(/\r?\n/)[0] || err.message)));
      resolve();
    });
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
  });
}

// ---------- Word ----------
let wordFound = null;
function hasWord() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (!wordFound) {
    wordFound = new Promise((resolve) => {
      // the class Word registers when installed (Office 2010+, click-to-run included)
      execFile('reg', ['query', 'HKCR\\Word.Application\\CLSID'], { windowsHide: true, timeout: 10000 }, (err) => resolve(!err));
    });
  }
  return wordFound;
}

function wordToPdf(srcDocx, destPdf, { timeoutMs = 90000 } = {}) {
  return enqueue(() => run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wordScript()],
    { env: { ...process.env, CORTEX_SRC: srcDocx, CORTEX_DEST: destPdf } },
    timeoutMs, 'Word'));
}

// ---------- LibreOffice ----------
let sofficeFound;
function findSoffice() {
  if (sofficeFound !== undefined) return sofficeFound;
  const win = process.platform === 'win32';
  const candidates = [];
  if (win) {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) if (base) candidates.push(path.join(base, 'LibreOffice', 'program', 'soffice.exe'));
  }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) if (dir) candidates.push(path.join(dir, win ? 'soffice.exe' : 'soffice'));
  sofficeFound = candidates.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
  return sofficeFound;
}
const forgetSoffice = () => { sofficeFound = undefined; };

// a .js "soffice" (the fake of the tests) runs with Node: .cmd files cannot be started without a shell
const launcher = (soffice, args) => (/\.js$/i.test(soffice) ? [process.execPath, [soffice, ...args]] : [soffice, args]);

function libreToPdf(src, destPdf, { timeoutMs = 120000, soffice = module.exports.findSoffice() } = {}) {
  if (!soffice) return Promise.reject(new Error("LibreOffice n'est pas installé"));
  return enqueue(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-lo-'));
    const profile = path.join(tmp, 'profile');
    const out = path.join(tmp, 'out');
    fs.mkdirSync(profile); fs.mkdirSync(out);
    try {
      const [cmd, args] = launcher(soffice, ['--headless', '--norestore', '-env:UserInstallation=' + pathToFileURL(profile).href, '--convert-to', 'pdf', '--outdir', out, src]);
      await run(cmd, args, {}, timeoutMs, 'LibreOffice');
      const made = path.join(out, path.basename(src).replace(/\.[^.]*$/, '') + '.pdf');
      if (!fs.existsSync(made)) throw new Error("LibreOffice n'a pas produit de PDF");
      fs.copyFileSync(made, destPdf); // copy: the temp folder may be on another drive
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
}

module.exports = { hasWord, wordToPdf, wordScript, findSoffice, forgetSoffice, libreToPdf };
