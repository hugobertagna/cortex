// Which folder the application opens as the notes folder.
// The default is Documents\Cortex. On a PC where Cortex's own code was cloned there (same name,
// Windows ignores the case), the application would take its source code for the user's notes and
// write its index pages in it: such a folder is never opened as a notes folder.
'use strict';
const fs = require('fs');
const path = require('path');

// true when dir holds Cortex's source code (a clone of the repository), not notes
function isCortexSource(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return pkg.name === 'cortex' && fs.existsSync(path.join(dir, 'server.js')) && fs.existsSync(path.join(dir, 'electron', 'main.js'));
  } catch { return false; }
}

// Documents\Cortex, or Documents\Cortex Vault when the first one is the code
function defaultVault(documents) {
  const dir = path.join(documents, 'Cortex');
  return isCortexSource(dir) ? path.join(documents, 'Cortex Vault') : dir;
}

// the folder to open at start: the one of the last session, unless it is the code
function startVault(configured, documents) {
  return configured && !isCortexSource(configured) ? configured : defaultVault(documents);
}

module.exports = { isCortexSource, defaultVault, startVault };
