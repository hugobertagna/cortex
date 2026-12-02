// Shared by the test files: where the repo is, a temp folder, and the fake IMAP server.
// A test runs alone with `node test/test_search.js`, or all together with `npm test`.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

// Node 18 has no global Web Crypto (imapflow needs it); the app itself runs on Electron's Node 22
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;

const repo = path.resolve(__dirname, '..');
const scratch = process.env.CORTEX_TEST_TMP || fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-test-'));
fs.mkdirSync(scratch, { recursive: true });
// never touch the real ~/.cortex of the machine running the tests
if (!process.env.CORTEX_DATA_DIR) process.env.CORTEX_DATA_DIR = path.join(scratch, 'data');

// the search-by-meaning model (~280 MB, downloaded once): shared with the app's own cache
const modelsDir = process.env.CORTEX_MODELS_DIR || path.join(os.homedir(), '.cortex', 'models');

// fake Gmail: hoodiecrow-imap, installed on first use in test/.deps (kept out of package.json: it
// is old and only needed here)
function hoodiecrow() {
  const deps = path.join(__dirname, '.deps');
  const mod = path.join(deps, 'node_modules', 'hoodiecrow-imap');
  if (!fs.existsSync(mod)) {
    console.error('(installation du faux serveur IMAP pour les tests : test/.deps)');
    fs.mkdirSync(deps, { recursive: true });
    execSync('npm install --no-save --no-audit --no-fund --prefix . hoodiecrow-imap@3.3.1', { cwd: deps, stdio: 'ignore' });
  }
  return require(mod);
}

module.exports = { args: [repo, scratch], repo, scratch, modelsDir, hoodiecrow };
