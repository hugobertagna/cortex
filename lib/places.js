// "Mes volumes": the places of this PC that can be plugged into the brain as sources:
// OneDrive accounts (personal, work/school), Google Drive, Dropbox, iCloud Drive, the disks and the
// usual user folders. Detected in one PowerShell call (registry + environment + disks), cached.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = `
$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$out = @()
foreach ($a in (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts\\*')) {
  if ($a.UserFolder) { $out += [pscustomobject]@{ kind = 'onedrive'; path = $a.UserFolder; name = $a.DisplayName; account = $a.PSChildName; email = $a.UserEmail } }
}
foreach ($d in (Get-CimInstance Win32_LogicalDisk)) {
  $out += [pscustomobject]@{ kind = 'disk'; path = ($d.DeviceID + '\\'); name = $d.VolumeName; type = $d.DriveType; size = $d.Size; free = $d.FreeSpace }
}
$dl = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders').'{374DE290-123F-4565-9164-39C4925E467B}'
$out += [pscustomobject]@{ kind = 'folder'; path = [Environment]::GetFolderPath('MyDocuments'); name = 'Documents' }
$out += [pscustomobject]@{ kind = 'folder'; path = [Environment]::GetFolderPath('Desktop'); name = 'Bureau' }
if ($dl) { $out += [pscustomobject]@{ kind = 'folder'; path = [Environment]::ExpandEnvironmentVariables($dl); name = 'Téléchargements' } }
$out | ConvertTo-Json -Compress
`;

function runPs() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    execFile(require('./win-tools').POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 30000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve([]);
        try { const j = JSON.parse(String(stdout).trim() || '[]'); resolve(Array.isArray(j) ? j : [j]); } catch { resolve([]); }
      });
  });
}

const exists = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const norm = (p) => path.resolve(p).toLowerCase();

let cache = null; // { at, list, failed }
let lastGood = null; // the last list Windows really gave
const KEEP_MS = 60000;
const KEEP_FAILED_MS = 10000;
// ask, now: for the tests. A slow PC can leave PowerShell without an answer (runPs gives up after 30 s): the places
// already known then stay, or at least the disk of the personal folder, and Windows is asked again soon after.
async function detectPlaces({ fresh = false, ask = runPs, now = Date.now } = {}) {
  if (cache && !fresh && now() - cache.at < (cache.failed ? KEEP_FAILED_MS : KEEP_MS)) return cache.list;
  const raw = await ask();
  const home = os.homedir();
  const failed = process.platform === 'win32' && !raw.some((x) => x.kind === 'disk'); // Windows always has a disk
  const keep = (list) => { cache = { at: now(), list, failed }; if (!failed) lastGood = list; return list; }; // dated after the wait
  if (failed && lastGood) return keep(lastGood.filter((x) => exists(x.path)));
  if (failed) raw.push({ kind: 'disk', path: path.parse(home).root });
  const list = [];
  const add = (p) => { if (p.path && exists(p.path) && !list.some((x) => norm(x.path) === norm(p.path))) list.push(p); };
  // cloud drives first: that is where most personal files live
  for (const o of raw.filter((x) => x.kind === 'onedrive')) {
    const business = /^Business/i.test(o.account || '');
    add({ kind: 'onedrive', path: o.path, label: business ? `OneDrive – ${o.name || 'travail ou école'}` : 'OneDrive personnel', detail: o.email || (business ? 'Compte professionnel ou scolaire' : 'Compte Microsoft personnel'), cloud: true });
  }
  // without the registry (other setups): environment variables
  for (const [v, label] of [['OneDriveConsumer', 'OneDrive personnel'], ['OneDriveCommercial', 'OneDrive – travail ou école']]) if (process.env[v]) add({ kind: 'onedrive', path: process.env[v], label, detail: '', cloud: true });
  const disks = raw.filter((x) => x.kind === 'disk');
  for (const d of disks) { // Google Drive for desktop mounts a virtual disk named "Google Drive"
    if (/google drive/i.test(d.name || '')) {
      const my = ['Mon Drive', 'My Drive'].map((s) => path.join(d.path, s)).find(exists) || d.path;
      add({ kind: 'gdrive', path: my, label: 'Google Drive', detail: d.path.replace(/\\$/, ''), cloud: true });
    }
  }
  for (const [p, kind, label] of [[path.join(home, 'Google Drive'), 'gdrive', 'Google Drive'], [path.join(home, 'Dropbox'), 'dropbox', 'Dropbox'], [path.join(home, 'iCloudDrive'), 'icloud', 'iCloud Drive']]) add({ kind, path: p, label, detail: '', cloud: true });
  for (const f of raw.filter((x) => x.kind === 'folder')) add({ kind: 'folder', path: f.path, label: f.name, detail: '' });
  for (const d of disks) {
    if (/google drive/i.test(d.name || '')) continue;
    const kind = d.type === 2 ? 'removable' : d.type === 4 ? 'network' : 'disk';
    const gb = (n) => (n ? Math.round(Number(n) / 1e9) : null);
    add({ kind, path: d.path, label: `${d.name || (kind === 'removable' ? 'Clé USB' : kind === 'network' ? 'Lecteur réseau' : 'Disque local')} (${d.path.replace(/\\$/, '')})`, detail: d.size ? `${gb(d.free)} Go libres sur ${gb(d.size)} Go` : '', big: true });
  }
  if (process.platform !== 'win32') add({ kind: 'folder', path: home, label: 'Dossier personnel', detail: '' });
  return keep(list);
}

// sub-folders of a folder, for picking a precise folder (hidden and system folders left out)
const SKIP = /^(\$|\.|desktop\.ini$|System Volume Information$|Recovery$|PerfLogs$|Config\.Msi$|MSOCache$|ProgramData$|Windows$|Program Files( \(x86\))?$|AppData$|node_modules$|OneDriveTemp$|RECYCLER$)/i;
// Only below a place this PC knows (the places detected above, the personal folder, the cloud drives, the folders
// plugged in: allowRoots), never a network share (\\server\x, //server/x: Windows would send this PC's login to that
// server, even for a page of another site that asks) nor a « \\?\ » / « \\.\ » path.
const allowed = new Set(); // folders plugged into a folder of notes, on this PC (Vault.loadConfig)
function allowRoots(paths) { for (const p of paths || []) if (p) allowed.add(path.resolve(String(p))); }
function knownRoots() {
  const roots = [os.homedir(), ...allowed, ...(cache?.list || []).map((x) => x.path)];
  // the disks of this PC before the first detection (the page asks for the places first): its drive letters
  if (!cache && process.platform === 'win32') for (const l of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') roots.push(l + ':\\');
  try { roots.push(...Object.values(require('./machine').cloudRoots())); } catch { /* none */ }
  return roots.filter(Boolean).map((r) => path.resolve(String(r)));
}
const insideOf = (full, root) => {
  const f = full.toLowerCase(); const r = root.toLowerCase();
  return f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
function children(dir, { roots = null } = {}) {
  const raw = String(dir || '');
  if (!raw || /^[\\/]{2}/.test(raw) || raw.includes('\0')) throw new Error('Dossier refusé : seuls les dossiers de ce PC se parcourent ici');
  const full = path.resolve(raw);
  if (/^[\\/]{2}/.test(full) || !path.isAbsolute(raw)) throw new Error('Dossier refusé : seuls les dossiers de ce PC se parcourent ici');
  if (!(roots || knownRoots()).some((r) => insideOf(full, r))) throw new Error('Dossier refusé : il n\'est dans aucun disque ni dossier connu de Cortex');
  let entries;
  try { entries = fs.readdirSync(full, { withFileTypes: true }); } catch (e) { throw new Error('Dossier illisible : ' + (e.code || e.message)); }
  return entries
    .filter((e) => e.isDirectory() && !SKIP.test(e.name))
    .map((e) => ({ name: e.name, path: path.join(full, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
    .slice(0, 500);
}

// paths of the cloud sync clients: their files may be "online only" (not on the PC yet)
const CLOUD_SEG = /(^|[\\/])(OneDrive( - [^\\/]+)?|Google Drive|GoogleDrive|My Drive|Mon Drive|Drive partagés|Disques partagés|Shared drives|Dropbox|iCloudDrive|iCloud Drive)([\\/]|$)/i;

// Google Drive for desktop (streaming): a virtual disk whose root holds « Mon Drive » / « My Drive », next to the
// shared drives and the shortcuts. Everything on that disk is a cloud file, whatever its folder is called.
// Looked up on the disk (names only), remembered for a minute: the disk appears when Google Drive starts.
const STREAM_MARKS = ['Mon Drive', 'My Drive', '.shortcut-targets-by-id'];
const streamRoots = new Map();
function onStreamDisk(p, { has = exists, now = Date.now() } = {}) {
  const root = path.win32.parse(String(p).replace(/\//g, '\\')).root;
  if (!/^[A-Za-z]:\\$/.test(root)) return false;
  const key = root.toLowerCase();
  const known = streamRoots.get(key);
  if (known && now - known.at < 60000) return known.yes;
  const yes = STREAM_MARKS.some((s) => has(root + s));
  streamRoots.set(key, { yes, at: now });
  return yes;
}

function isCloudPath(p) {
  const n = norm(p);
  for (const v of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) if (process.env[v] && (n === norm(process.env[v]) || n.startsWith(norm(process.env[v]) + path.sep))) return true;
  return CLOUD_SEG.test(p) || (process.platform === 'win32' && onStreamDisk(p));
}

module.exports = { detectPlaces, children, allowRoots, isCloudPath, onStreamDisk };
