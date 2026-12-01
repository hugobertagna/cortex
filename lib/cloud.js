// OneDrive / Google Drive / Dropbox "online-only" files (Windows cloud placeholders).
// Opening such a file makes Windows download it: Cortex must not do that behind the user's back
// for a whole synced drive. Reading the file attributes does NOT download anything, so the
// attributes are checked first, in one PowerShell call per batch of files.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

// FILE_ATTRIBUTE_OFFLINE 0x1000 | RECALL_ON_OPEN 0x40000 | RECALL_ON_DATA_ACCESS 0x400000
const CLOUD_MASK = 0x441000;

// The paths go through a UTF-8 file and come back as line numbers, so accents survive the
// console code page.
const SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$i = 0',
  'foreach ($p in [IO.File]::ReadAllLines($env:CORTEX_CLOUD_LIST, [Text.Encoding]::UTF8)) {',
  '  try { if (([int][IO.File]::GetAttributes($p) -band ' + CLOUD_MASK + ') -ne 0) { [Console]::Out.WriteLine($i) } } catch {}',
  '  $i++',
  '}',
].join('\n');

function checkBatch(files) {
  return new Promise((resolve) => {
    const list = path.join(os.tmpdir(), `cortex-cloud-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    fs.writeFileSync(list, files.join('\n'), 'utf8');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, CORTEX_CLOUD_LIST: list } },
      (err, stdout) => {
        try { fs.unlinkSync(list); } catch { /* gone */ }
        const cloud = new Set();
        if (!err) for (const line of String(stdout).split(/\r?\n/)) { const i = Number(line); if (line.trim() && files[i]) cloud.add(files[i]); }
        resolve(cloud); // on error: assume local (same behaviour as before this check existed)
      });
  });
}

// Groups the checks asked within a few ms into one PowerShell call.
class CloudCheck {
  constructor() { this.wait = new Map(); this.timer = null; }

  /** -> Promise<boolean> : true when the file is online-only (not on this PC) */
  isCloudOnly(file) {
    if (process.platform !== 'win32') return Promise.resolve(false);
    if (!this.wait.has(file)) {
      let resolve;
      const p = new Promise((r) => { resolve = r; });
      this.wait.set(file, { p, resolve });
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this._flush(), 30);
    return this.wait.get(file).p;
  }

  async _flush() {
    const batch = this.wait;
    this.wait = new Map();
    const files = [...batch.keys()];
    for (let i = 0; i < files.length; i += 5000) {
      const part = files.slice(i, i + 5000);
      const cloud = await checkBatch(part);
      for (const f of part) batch.get(f).resolve(cloud.has(f));
    }
  }
}

module.exports = { CloudCheck, CLOUD_MASK };
