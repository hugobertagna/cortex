// OneDrive / Google Drive / Dropbox "online-only" files (Windows cloud placeholders).
// Opening such a file makes Windows download it: Cortex must not do that behind the user's back
// for a whole synced drive. Reading the file attributes does NOT download anything, so the
// attributes are checked first, in one PowerShell call per batch of files.
//
// Google Drive for desktop (streaming) is different: its files sit on a virtual disk named
// "Google Drive" and none carries a placeholder attribute, yet reading one downloads it. On such a
// disk every file counts as online only, except the ones the user asked Cortex to read (or that
// Cortex wrote itself), as long as they have not changed since (allow, kept on this PC).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFile } = require('./replace-file');
const { execFile } = require('child_process');
const { onStreamDisk } = require('./places');

// FILE_ATTRIBUTE_OFFLINE 0x1000 | RECALL_ON_OPEN 0x40000 | RECALL_ON_DATA_ACCESS 0x400000
const CLOUD_MASK = 0x441000;

// The paths go through a UTF-8 file and come back as line numbers, so accents survive the
// console code page. Each disk met is named once ("V <root><tab><label>"): the label tells a
// Google Drive disk. Neither the attributes nor the label of a disk download anything.
const SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$i = 0',
  '$seen = @{}',
  'foreach ($p in [IO.File]::ReadAllLines($env:CORTEX_CLOUD_LIST, [Text.Encoding]::UTF8)) {',
  '  try {',
  '    $r = [IO.Path]::GetPathRoot($p)',
  '    if ($r -and -not $seen.ContainsKey($r)) {',
  '      $seen[$r] = $true',
  '      $l = ""',
  '      try { $l = [IO.DriveInfo]::new($r).VolumeLabel } catch {}',
  '      [Console]::Out.WriteLine("V " + $r + [char]9 + $l)',
  '    }',
  '  } catch {}',
  '  try { if (([int][IO.File]::GetAttributes($p) -band ' + CLOUD_MASK + ') -ne 0) { [Console]::Out.WriteLine($i) } } catch { [Console]::Out.WriteLine("X " + $i) }',
  '  $i++',
  '}',
].join('\n');

const isStreamLabel = (label) => /google ?drive/i.test(String(label || ''));
const rootOf = (file) => path.win32.parse(String(file).replace(/\//g, '\\')).root.toLowerCase();
const stamp = (st) => `${Math.round(st.mtimeMs)}:${st.size}`;

/** what one call printed -> { flagged: files with a placeholder attribute, streamed: files on a Google Drive disk,
 *  unreadable: attributes refused (path too long for PowerShell 5.1, file gone…) } */
function readCheck(files, stdout) {
  const flagged = new Set();
  const unreadable = new Set();
  const roots = new Set();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (line.startsWith('V ')) {
      const [root, label] = line.slice(2).split('\t');
      if (isStreamLabel(label)) roots.add(rootOf(root));
      continue;
    }
    if (line.startsWith('X ')) { const f = files[Number(line.slice(2))]; if (f) unreadable.add(f); continue; }
    const i = Number(line);
    if (line.trim() && files[i]) flagged.add(files[i]);
  }
  const streamed = new Set(roots.size ? files.filter((f) => roots.has(rootOf(f))) : []);
  return { flagged, streamed, unreadable };
}

// strict (the relays of lib/relay-client.js): an error is an error, never « assume local », since the caller would then
// open the files
function checkBatch(files, { strict = false } = {}) {
  return new Promise((resolve, reject) => {
    const list = path.join(os.tmpdir(), `cortex-cloud-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    fs.writeFileSync(list, files.join('\n'), 'utf8');
    execFile(require('./win-tools').POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, CORTEX_CLOUD_LIST: list } },
      (err, stdout) => {
        try { fs.unlinkSync(list); } catch { /* gone */ }
        if (err && strict) return reject(err);
        resolve(readCheck(files, err ? '' : stdout)); // on error: assume local (same behaviour as before this check existed)
      });
  });
}

// Groups the checks asked within a few ms into one PowerShell call.
// store: a JSON file of this PC (never in the notes folder) that keeps what the user asked to read.
// check: the batch call, streams: « is this file on a Google Drive disk? » (both replaced by the tests).
class CloudCheck {
  constructor({ store = null, check = null, streams = null } = {}) {
    this.streams = streams || (process.platform === 'win32' ? onStreamDisk : () => false);
    this.wait = new Map();
    this.timer = null;
    this.check = check || (process.platform === 'win32' ? checkBatch : null);
    this.store = store;
    this.asked = new Map(); // file -> stamp of the state the user asked to read
    if (store) { try { this.asked = new Map(Object.entries(JSON.parse(fs.readFileSync(store, 'utf8')))); } catch { /* none yet */ } }
  }

  /** the user asked to read this file, or Cortex has just written it: readable until it changes */
  allow(file) {
    let st;
    try { st = fs.statSync(file); } catch { return; }
    if (this.asked.get(file) === stamp(st)) return;
    this.asked.set(file, stamp(st));
    this._save();
  }

  /** Cortex has just written this file itself: on a Google Drive disk it must not turn online-only for that */
  wrote(file) { if (this.streams(file)) this.allow(file); }

  /** the file was renamed by Cortex: what was asked for it follows */
  moved(from, to) {
    if (!this.asked.delete(from)) return;
    this.asked.delete(to);
    this.allow(to);
    this._save();
  }

  _asked(file) {
    const s = this.asked.get(file);
    if (!s) return false;
    try { return s === stamp(fs.statSync(file)); } catch { return false; }
  }

  _save() {
    if (!this.store) return;
    try {
      fs.mkdirSync(path.dirname(this.store), { recursive: true });
      const tmp = `${this.store}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.asked)));
      replaceFile(tmp, this.store);
    } catch { /* not writable: asked again at the next start */ }
  }

  /** -> Promise<boolean> : true when the file is online-only (not on this PC) */
  isCloudOnly(file) {
    return this._state(file).then((s) => s.flagged || (s.streamed && !this._asked(file)));
  }

  /**
   * -> Promise<boolean> : true when the file carries a placeholder attribute (OneDrive « Libérer de l'espace »…).
   * For a file the vault has already read itself: on a Google Drive disk, reading it again downloads nothing new.
   */
  isPlaceholder(file) {
    return this._state(file).then((s) => s.flagged);
  }

  _state(file) {
    if (!this.check) return Promise.resolve({ flagged: false, streamed: false });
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
      let found;
      try { found = await this.check(part); } catch { found = readCheck(part, ''); }
      // a Google Drive disk is told by its label (the call) or by its root (streams): if the call fails, its files are still not read
      for (const f of part) batch.get(f).resolve({ flagged: found.flagged.has(f), streamed: found.streamed.has(f) || Boolean(this.streams(f)) });
    }
  }
}

module.exports = { CloudCheck, CLOUD_MASK, readCheck, isStreamLabel, checkBatch };
