// What the assistant never reads, even inside a branched folder (a whole disk, the home folder): Cortex's own
// local data (mails, caches, tokens), its Claude sign-in, Claude Code's own folder, and the usual secrets of the
// PC (SSH and cloud keys, application data). lib/ai-claude.js turns them into --disallowedTools rules, which win
// over the Read rules of the branched folders; mountRefusal keeps them from being branched at all.
// Pure: reads the environment and the home folder, writes nothing.
'use strict';
const os = require('os');
const path = require('path');

const win = process.platform === 'win32';
const norm = (p) => (win ? path.resolve(p).toLowerCase() : path.resolve(p));
// a inside b, or b itself
function within(a, b) {
  const x = norm(a);
  const y = norm(b);
  return x === y || x.startsWith(y.endsWith(path.sep) ? y : y + path.sep);
}

// the folders that hold secrets: never branched, never read by the assistant
function secretDirs() {
  const home = os.homedir();
  const h = (...p) => path.join(home, ...p);
  return [...new Set([
    h('.cortex'),
    process.env.CORTEX_DATA_DIR, // the local data when moved elsewhere
    process.env.CORTEX_CLAUDE_DIR, // Cortex's Claude sign-in when moved elsewhere
    process.env.CLAUDE_CONFIG_DIR,
    h('.claude'), h('.ssh'), h('.aws'), h('.gnupg'), h('.azure'), h('.kube'), h('.docker'),
  ].filter(Boolean).map((p) => path.resolve(p)))];
}
// wider folders of application data: no secret is expected to be branched there, but a cloud may live inside
// (macOS keeps iCloud Drive and Google Drive in ~/Library): the assistant reads none of it beyond a branched folder
function appDataDirs() {
  const home = os.homedir();
  return [path.join(home, '.config'), path.join(home, 'AppData'), path.join(home, 'Library')];
}
// files of the home folder that hold a password or a token
function secretFiles() {
  const home = os.homedir();
  return ['.claude.json', '.netrc', '.git-credentials', '.npmrc', '.pgpass'].map((f) => path.join(home, f));
}

// why this folder cannot be branched (French, for the page), or null
function mountRefusal(dir) {
  const full = path.resolve(String(dir || ''));
  const hit = secretDirs().find((s) => within(full, s));
  if (hit) return `Ce dossier contient les données de Cortex ou des secrets de ce PC (${hit}) : il ne se branche pas.`;
  return null;
}

module.exports = { within, secretDirs, appDataDirs, secretFiles, mountRefusal };
