// Word (.docx), Excel (.xlsx), PowerPoint (.pptx) -> PDF with the programs of this PC: the Office program of the format
// (COM, Windows) or LibreOffice (headless). No program at all: the caller falls back to Electron's printToPDF (see electron/main.js).
// Paths never go into a command line or a script: they travel as environment variables or argument arrays, without a shell.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

// Each Office program is driven through a script of its own. A new, invisible instance is expected (its PID is written to
// CORTEX_PIDFILE at once, so a timeout kills that process and nothing else). If the program hands back the user's own
// running instance instead (no new process, or files already open: PowerPoint is single-instance), only the file Cortex
// opened is closed: that instance is never quit, hidden or killed. The scripts hold no double quote (they go through a
// command line) and no path.
const APPS = {
  word: {
    progId: 'Word.Application', proc: 'WINWORD', v: '$word', label: 'Word', ext: '.docx',
    files: 'Documents',
    setup: ['    $word.Visible = $false', '    $word.DisplayAlerts = 0'],
    open: '$doc = $word.Documents.Open($src, $false, $true, $false)', // ConfirmConversions, ReadOnly, AddToRecentFiles
    export: '$doc.ExportAsFixedFormat($dest, 17)', // 17 = wdExportFormatPDF
    close: '$doc.Close([ref]0)',
    quit: '$word.Quit([ref]0)',
  },
  excel: {
    progId: 'Excel.Application', proc: 'EXCEL', v: '$excel', label: 'Excel', ext: '.xlsx',
    files: 'Workbooks',
    setup: ['    $excel.Visible = $false', '    $excel.DisplayAlerts = $false'],
    open: '$doc = $excel.Workbooks.Open($src, 0, $true)', // UpdateLinks: never, ReadOnly
    // Excel lays the pages out with the default printer: an unreachable one (a network printer away) blocks the export
    // behind a visible « Attente de la connexion de l'imprimante… ». Cortex's own instance prints to « Microsoft Print
    // to PDF » when that driver exists (Excel refuses the change while no workbook is open, hence after Open). This
    // changes Excel's printer only: the Windows default printer stays as it is. Any failure here is left to the export.
    ownBeforeExport: [
      '    try {',
      "      $pdfPrinter = 'Microsoft Print to PDF'",
      "      $port = (Get-ItemProperty -LiteralPath 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Devices' -ErrorAction Stop).$pdfPrinter",
      '      if ($port) {',
      "        $port = ([string]$port -split ',')[-1]",
      // ActivePrinter reads « <name> on <port> » with « on » in the language of Office (« sur » in French)
      "        $words = @('on')",
      "        if ([string]$excel.ActivePrinter -match ' (\\S+) \\S+:$') { $words = @($matches[1], 'on') }",
      "        foreach ($w in $words) { try { $excel.ActivePrinter = $pdfPrinter + ' ' + $w + ' ' + $port; break } catch { } }",
      '      }',
      '    } catch { }',
    ],
    export: '$doc.ExportAsFixedFormat(0, $dest)', // 0 = xlTypePDF
    close: '$doc.Close($false)',
    quit: '$excel.Quit()',
  },
  powerpoint: {
    progId: 'PowerPoint.Application', proc: 'POWERPNT', v: '$ppt', label: 'PowerPoint', ext: '.pptx',
    files: 'Presentations',
    setup: ['    $ppt.DisplayAlerts = 1'], // ppAlertsNone; PowerPoint refuses to be made invisible: it stays as it is
    open: '$doc = $ppt.Presentations.Open($src, -1, 0, 0)', // ReadOnly, Untitled: no, WithWindow: no
    export: '$doc.SaveAs($dest, 32)', // 32 = ppSaveAsPDF
    close: '$doc.Close()',
    quit: '$ppt.Quit()',
  },
};

function appScript(kind) {
  const a = APPS[kind];
  if (!a) throw new Error('Programme Office inconnu : ' + kind);
  const v = a.v;
  return [
    "$ErrorActionPreference = 'Stop'",
    '$src = $env:CORTEX_SRC',
    '$dest = $env:CORTEX_DEST',
    '$pidFile = $env:CORTEX_PIDFILE',
    `$before = @(Get-Process ${a.proc} -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })`,
    `${v} = $null`,
    '$doc = $null',
    '$sec = $null',
    '$own = $false',
    'try {',
    `  ${v} = New-Object -ComObject ${a.progId}`,
    `  $mine = @(Get-Process ${a.proc} -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Where-Object { $before -notcontains $_ })`,
    `  $own = ($mine.Count -eq 1) -and (${v}.${a.files}.Count -eq 0)`,
    '  if ($own) {',
    '    Set-Content -LiteralPath $pidFile -Value $mine[0]',
    ...a.setup,
    '  }',
    // a file opened by a program runs its macros unless told otherwise: never in a conversion (3 = ForceDisable),
    // the instance's own setting coming back afterwards when it is the user's
    `  try { $sec = ${v}.AutomationSecurity; ${v}.AutomationSecurity = 3 } catch { }`,
    '  ' + a.open,
    ...(a.ownBeforeExport ? ['  if ($own) {', ...a.ownBeforeExport, '  }'] : []),
    '  ' + a.export,
    '} finally {',
    `  if ($doc -ne $null) { try { ${a.close} } catch { } }`,
    `  if ($sec -ne $null -and ${v} -ne $null) { try { ${v}.AutomationSecurity = $sec } catch { } }`,
    // the user may have opened a file in this hidden instance meanwhile (PowerPoint is single-instance; Excel or Word
    // can be handed a file opened from the Explorer): quit only when no file is left, never closing one of the user's
    `  if ($own -and ${v} -ne $null) { try { if (${v}.${a.files}.Count -eq 0) { ${a.quit} } } catch { } }`,
    '}',
    'exit 0', // the cleanup above may fail quietly; a failure of the export itself stopped the script before
  ].join('\n');
}
const wordScript = () => appScript('word');
const kindOf = (file) => Object.keys(APPS).find((k) => APPS[k].ext === path.extname(String(file)).toLowerCase()) || null;

// one conversion at a time (Office and LibreOffice do not like being driven in parallel)
let queue = Promise.resolve();
const enqueue = (job) => {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
};

// kill the program and what it started (an Office program stays alive after its PowerShell is killed)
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

// ---------- Word, Excel, PowerPoint ----------
const found = {};
function hasApp(kind) {
  if (process.platform !== 'win32' || !APPS[kind]) return Promise.resolve(false);
  if (!found[kind]) {
    found[kind] = new Promise((resolve) => {
      // the class the program registers when installed (Office 2010+, click-to-run included)
      execFile(require('./win-tools').REG, ['query', 'HKCR\\' + APPS[kind].progId + '\\CLSID'], { windowsHide: true, timeout: 10000 }, (err) => resolve(!err));
    });
  }
  return found[kind];
}
const hasWord = () => module.exports.hasApp('word');

// the PID the script recorded (only the instance Cortex created)
function recordedPid(file) {
  try { const n = Number(fs.readFileSync(file, 'utf8').trim()); return Number.isInteger(n) && n > 0 ? n : 0; } catch { return 0; }
}

function convertWith(kind, src, destPdf, timeoutMs) {
  const a = APPS[kind];
  return enqueue(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-' + kind + '-'));
    const pidFile = path.join(tmp, kind + '.pid');
    try {
      fs.rmSync(destPdf, { force: true }); // a PDF left by an earlier attempt must not pass for this one
      await run(require('./win-tools').POWERSHELL,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', appScript(kind)],
        { env: { ...process.env, CORTEX_SRC: src, CORTEX_DEST: destPdf, CORTEX_PIDFILE: pidFile } },
        timeoutMs, a.label, () => { const pid = recordedPid(pidFile); if (pid) killTree(pid); });
      if (!fs.existsSync(destPdf)) throw new Error(a.label + " n'a pas produit de PDF");
    } finally { rmQuiet(tmp); }
  });
}

// the program is chosen by the extension: .docx -> Word, .xlsx -> Excel, .pptx -> PowerPoint
function officeToPdf(src, destPdf, { timeoutMs = 180000 } = {}) {
  const kind = kindOf(src);
  if (!kind) return Promise.reject(new Error('Ce format ne se convertit pas en PDF par Office : ' + path.extname(String(src))));
  return convertWith(kind, src, destPdf, timeoutMs);
}
const wordToPdf = (srcDocx, destPdf, { timeoutMs = 180000 } = {}) => convertWith('word', srcDocx, destPdf, timeoutMs);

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

// the Office program of the format when it is installed, otherwise LibreOffice; says which one did the work
async function toPdf(src, destPdf) {
  const m = module.exports;
  const kind = kindOf(src);
  if (kind && await m.hasApp(kind)) { await m.officeToPdf(src, destPdf); return kind; }
  const soffice = m.findSoffice();
  if (soffice) { await m.libreToPdf(src, destPdf, { soffice }); return 'libreoffice'; }
  const need = kind ? APPS[kind].label + ' ou LibreOffice' : 'LibreOffice';
  throw Object.assign(new Error('Aucun programme pour convertir ce fichier en PDF sur ce PC (il faut ' + need + ')'), { code: 'noconverter' });
}

module.exports = { rmQuiet, recordedPid, hasApp, hasWord, appScript, wordScript, officeToPdf, wordToPdf, findSoffice, forgetSoffice, libreToPdf, toPdf };
