// Several PCs, one brain. The vault (notes, profile, history, the list of sources) is shared, for
// instance through OneDrive; each PC has its own identity, caches and real paths.
//
// A source ("volume") is saved in <vault>/.cortex.json by WHAT it is, not by its path:
//   { at: { cloud: "onedrive", rel: "Projets" } }            OneDrive personnel → Projets, on every PC
//   { at: { cloud: "onedrive:INSTITUTION X", rel: "" } }    a work / school OneDrive
//   { at: { machine: "<id>", path: "D:/Photos" } }          a folder of one PC only
// Each PC resolves it to its own path (its OneDrive may live elsewhere, under another user name).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const localBase = () => process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
const machineFile = () => path.join(localBase(), 'machine.json');
const toPosix = (p) => String(p).split(path.sep).join('/');
const lc = (p) => path.resolve(p).toLowerCase();
const within = (a, b) => { const x = lc(a); const y = lc(b); return x === y || x.startsWith(y.endsWith(path.sep) ? y : y + path.sep); };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// ---------- this PC ----------
let me = null;
function thisMachine() {
  if (me && me.file === machineFile()) return me.data;
  let data = null;
  try { data = JSON.parse(fs.readFileSync(machineFile(), 'utf8')); } catch { /* first run */ }
  if (!data || !data.id) {
    data = { id: crypto.randomBytes(6).toString('hex'), name: os.hostname(), created: new Date().toISOString() };
    try { fs.mkdirSync(localBase(), { recursive: true }); fs.writeFileSync(machineFile(), JSON.stringify(data, null, 1)); } catch { /* read-only: keep in memory */ }
  }
  data.hostname = os.hostname();
  me = { file: machineFile(), data };
  return data;
}
function renameMachine(name) {
  const clean = String(name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new Error('Nom vide');
  const data = { ...thisMachine(), name: clean };
  delete data.hostname;
  fs.mkdirSync(localBase(), { recursive: true });
  fs.writeFileSync(machineFile(), JSON.stringify(data, null, 1));
  me = null;
  return thisMachine();
}

// ---------- the cloud drives of this PC, by identity ----------
// "onedrive" = personal OneDrive; "onedrive:<organisation>" = work / school OneDrive (the folder
// "OneDrive - <organisation>" has the same name on every PC); "gdrive", "dropbox", "icloud".
let roots = null;
function cloudRoots({ fresh = false } = {}) {
  if (roots && !fresh && Date.now() - roots.at < 60000) return roots.map;
  const map = {};
  if (process.env.CORTEX_CLOUD_ROOTS) { // tests: simulate the drives of another PC
    try { Object.assign(map, JSON.parse(process.env.CORTEX_CLOUD_ROOTS)); } catch { /* ignore */ }
    roots = { at: Date.now(), map };
    return map;
  }
  const home = os.homedir();
  const put = (key, p) => { if (p && !map[key] && isDir(p)) map[key] = path.resolve(p); };
  const oneDriveKey = (p) => {
    const b = path.basename(p);
    if (process.env.OneDriveConsumer && lc(p) === lc(process.env.OneDriveConsumer)) return 'onedrive';
    const m = /^OneDrive(?: - (.+))?$/i.exec(b);
    if (!m || !m[1] || /^(personal|personnel)$/i.test(m[1])) return 'onedrive';
    return 'onedrive:' + m[1].trim();
  };
  for (const v of ['OneDriveConsumer', 'OneDriveCommercial', 'OneDrive']) if (process.env[v]) put(oneDriveKey(process.env[v]), process.env[v]);
  try {
    for (const e of fs.readdirSync(home, { withFileTypes: true })) if (/^OneDrive( - .+)?$/i.test(e.name)) put(oneDriveKey(path.join(home, e.name)), path.join(home, e.name));
  } catch { /* no home */ }
  if (process.platform === 'win32') { // Google Drive for desktop: a virtual disk with "Mon Drive"
    for (const l of 'GHIJKLMNOPQRSTUVWXYZDEF') {
      const hit = ['Mon Drive', 'My Drive'].map((s) => `${l}:\\${s}`).find(isDir);
      if (hit) { put('gdrive', hit); break; }
    }
  }
  put('gdrive', path.join(home, 'Google Drive'));
  put('dropbox', path.join(home, 'Dropbox'));
  put('icloud', path.join(home, 'iCloudDrive'));
  roots = { at: Date.now(), map };
  return map;
}
function cloudLabel(key) {
  if (key === 'onedrive') return 'OneDrive personnel';
  if (key.startsWith('onedrive:')) return 'OneDrive – ' + key.slice(9);
  return { gdrive: 'Google Drive', dropbox: 'Dropbox', icloud: 'iCloud Drive' }[key] || key;
}

// where a folder of this PC is, in shared terms: in a cloud drive (any PC) or on this PC only
function toPortable(full) {
  const abs = path.resolve(full);
  const hit = Object.entries(cloudRoots())
    .filter(([, r]) => within(abs, r))
    .sort((a, b) => b[1].length - a[1].length)[0]; // the deepest root wins
  if (hit) return { cloud: hit[0], rel: toPosix(path.relative(hit[1], abs)) };
  return { machine: thisMachine().id, path: toPosix(abs) };
}

// a saved source on THIS PC: { path } when it is here, else why not (another PC, drive missing)
function resolveMount(m) {
  const at = m.at;
  if (!at) { // old config: an absolute path
    const p = m.path ? path.resolve(m.path) : null;
    return p && isDir(p) ? { status: 'ok', path: p } : { status: 'missing', path: null, where: m.path || '' };
  }
  if (at.cloud) {
    const root = cloudRoots()[at.cloud];
    if (!root) return { status: 'no-cloud', path: null, where: cloudLabel(at.cloud) + (at.rel ? ' → ' + at.rel : '') };
    const p = path.resolve(root, at.rel || '.');
    if (!within(p, root)) return { status: 'missing', path: null, where: at.rel };
    return isDir(p) ? { status: 'ok', path: p } : { status: 'missing', path: null, where: cloudLabel(at.cloud) + ' → ' + at.rel };
  }
  if (at.machine && at.machine !== thisMachine().id) return { status: 'other-pc', path: null, machine: at.machine, where: at.path };
  const p = path.resolve(at.path || '');
  return isDir(p) ? { status: 'ok', path: p } : { status: 'missing', path: null, where: at.path };
}

// human description of where a source lives: "OneDrive personnel → Projets", "D:/Photos"
function describeAt(m) {
  if (m.at?.cloud) return cloudLabel(m.at.cloud) + (m.at.rel ? ' → ' + m.at.rel.split('/').join(' › ') : '');
  return m.at?.path || m.path || '';
}

// old configs (absolute paths) become portable, for the sources that exist on this PC; an old path
// that is not here is left alone (it may be another PC's, which converts it when it runs)
function upgradeConfig(cfg) {
  let changed = false;
  for (const m of cfg.mounts || []) {
    if (m.at || !m.path || !isDir(m.path)) continue;
    m.at = toPortable(m.path);
    delete m.path;
    changed = true;
  }
  return changed;
}

// ---------- the PCs that share this vault: <vault>/_brain/machines/<id>.json ----------
const machinesDir = (vaultRoot) => path.join(vaultRoot, '_brain', 'machines');
function readMachines(vaultRoot) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(machinesDir(vaultRoot)).filter((f) => /^[0-9a-f]+\.json$/.test(f)); } catch { return out; }
  for (const f of files) {
    try { const j = JSON.parse(fs.readFileSync(path.join(machinesDir(vaultRoot), f), 'utf8')); if (j.id) out[j.id] = j; } catch { /* being synced */ }
  }
  return out;
}
// writes this PC's card (name, last seen, and its catalogue when given); only rewrites when it changed
function publishMachine(vaultRoot, extra = {}) {
  const m = thisMachine();
  const file = path.join(machinesDir(vaultRoot), m.id + '.json');
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first time */ }
  const card = { ...(old || {}), id: m.id, name: m.name, hostname: m.hostname, ...extra };
  const same = old && JSON.stringify({ ...old, lastSeen: 0 }) === JSON.stringify({ ...card, lastSeen: 0 });
  // "last seen" only every 6 hours: OneDrive should not sync this file all day long
  if (same && Date.now() - Date.parse(old.lastSeen || 0) < 6 * 3600e3) return card;
  card.lastSeen = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(card));
  fs.renameSync(file + '.tmp', file);
  return card;
}

module.exports = { thisMachine, renameMachine, cloudRoots, cloudLabel, toPortable, resolveMount, describeAt, upgradeConfig, readMachines, publishMachine, localBase, within };
