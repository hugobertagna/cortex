// The folder of notes of someone who starts: what is put in an empty one (depart/), and which folder Cortex opens when it
// is run from its code without saying which.
'use strict';
const fs = require('fs');
const path = require('path');

// depart/ : la note de bienvenue, deux modèles, les consignes pour l'IA. Read with readFileSync: works from inside app.asar
function copyDir(src, dst, only) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === '_brain' || (only && !only.includes(e.name))) continue;
    const to = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(path.join(src, e.name), to);
    else if (!fs.existsSync(to)) fs.writeFileSync(to, fs.readFileSync(path.join(src, e.name)));
  }
}

/** Fills dir only when it is empty (its hidden files do not count): a folder with anything in it is never touched.
    full: with the welcome note, otherwise the templates and the instructions only. → true when something was written. */
function prepareFolder(dir, { root, full }) {
  fs.mkdirSync(dir, { recursive: true });
  const seed = path.join(root, 'depart');
  if (fs.readdirSync(dir).some((n) => !n.startsWith('.')) || !fs.existsSync(seed)) return false;
  copyDir(seed, dir, full ? null : ['_templates', 'CLAUDE.md']);
  return true;
}

/** `npm run serve` or mcp.js without --vault nor CORTEX_VAULT: notes/ of the code. It used to be vault/: whoever already
    used it (Cortex wrote its _brain there) keeps it. vault/ stays in the repository for them: taken away, the next
    `git pull` would delete notes of theirs. */
function codeFolder(root) {
  const before = path.join(root, 'vault');
  return fs.existsSync(path.join(before, '_brain')) ? before : path.join(root, 'notes');
}

module.exports = { prepareFolder, codeFolder };
