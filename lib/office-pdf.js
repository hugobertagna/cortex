// Word (.docx) -> PDF with the programs of this PC: Word (COM, Windows) or LibreOffice (headless).
// No program at all: the caller falls back to Electron's printToPDF (see electron/main.js).
// Paths never go into a command line or a script: they travel as environment variables or argument arrays, without a shell.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

// Word is driven through a script of its own. A new, invisible Word instance is expected (its PID is written to
// CORTEX_PIDFILE at once, so a timeout kills that process and nothing else). If Word hands back the user's own
// running instance instead (no new WINWORD process, or documents already open), only the document Cortex opened is
// closed: that instance is never quit, hidden or killed.
const WORD_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$src = $env:CORTEX_SRC',
  '$dest = $env:CORTEX_DEST',
  '$pidFile = $env:CORTEX_PIDFILE',
  '$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })',
  '$word = $null',
  '$doc = $null',
  '$own = $false',
  'try {',
  '  $word = New-Object -ComObject Word.Application',
  '  $mine = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Where-Object { $before -notcontains $_ })',
  '  $own = ($mine.Count -eq 1) -and ($word.Documents.Count -eq 0)',
  '  if ($own) {',
  '    Set-Content -LiteralPath $pidFile -Value $mine[0]',
  '    $word.Visible = $false',
  '    $word.DisplayAlerts = 0',
  '  }',
  '  $doc = $word.Documents.Open($src, $false, $true, $false)', // ConfirmConversions, ReadOnly, AddToRecentFiles
  '  $doc.ExportAsFixedFormat($dest, 17)', // 17 = wdExportFormatPDF
  '} finally {',
  '  if ($doc -ne $null) { try { $doc.Close([ref]0) } catch { } }',
  '  if ($own -and $word -ne $null) { try { $word.Quit([ref]0) } catch { } }',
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

// remove a temporary folder without ever throwing (a program may still hold a file: never hide the real error)
function rmQuiet(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* left to the system's temp cleanup */ }
}

function run(cmd, args, opts, timeoutMs, what, onTimeout) {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const child = execFile(cmd, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error(what + ' ne répond pas (délai dépassé)'));
      if (err) return reject(new Error(what + ' : ' + (String(stderr || stdout || '').trim().split(/\r?\n/)[0] || err.message)));
      resolve();
    });
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); if (onTimeout) { try { onTimeout(); } catch { /* best effort */ } } }, timeoutMs);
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

// the Word PID the script recorded (only the instance Cortex created)
function recordedPid(file) {
  try { const n = Number(fs.readFileSync(file, 'utf8').trim()); return Number.isInteger(n) && n > 0 ? n : 0; } catch { return 0; }
}

function wordToPdf(srcDocx, destPdf, { timeoutMs = 180000 } = {}) {
  return enqueue(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-word-'));
    const pidFile = path.join(tmp, 'word.pid');
    try {
      await run('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wordScript()],
        { env: { ...process.env, CORTEX_SRC: srcDocx, CORTEX_DEST: destPdf, CORTEX_PIDFILE: pidFile } },
        timeoutMs, 'Word', () => { const pid = recordedPid(pidFile); if (pid) killTree(pid); });
    } finally { rmQuiet(tmp); }
  });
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
    } finally { rmQuiet(tmp); }
  });
}

module.exports = { rmQuiet, recordedPid, hasWord, wordToPdf, wordScript, findSoffice, forgetSoffice, libreToPdf };
