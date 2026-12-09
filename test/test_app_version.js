// Le numéro de version du titre de la fenêtre : celui de package.json, et le commit quand Cortex tourne depuis son code
// (lib/app-version.js, /api/info, setTitle de public/app/core.js).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { appVersion, appTitle, commitOf } = require(path.join(repo, 'lib', 'app-version'));

const H1 = 'ad1c445d2443a4c9e8b9006e7dc50fe26c8ddbbe';
const H2 = 'f8bdf7c0000000000000000000000000000000aa';
const dir = (name) => { const d = path.join(scratch, 'app-version', name); fs.mkdirSync(path.join(d, '.git'), { recursive: true }); return d; };
const w = (d, rel, text) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); };

// a branch with its own ref file
const loose = dir('loose');
w(loose, 'package.json', JSON.stringify({ name: 'cortex', version: '1.8.0' }));
w(loose, '.git/HEAD', 'ref: refs/heads/claude/jolly-newton\n');
w(loose, '.git/refs/heads/claude/jolly-newton', H1 + '\n');
assert.deepStrictEqual(appVersion(loose), { version: '1.8.0', commit: 'ad1c445' });
assert.strictEqual(appTitle(appVersion(loose)), 'Cortex 1.8.0 (ad1c445)');

// a branch packed by git gc
const packed = dir('packed');
w(packed, '.git/HEAD', 'ref: refs/heads/main\n');
w(packed, '.git/packed-refs', `# pack-refs with: peeled fully-peeled sorted\n${H2} refs/heads/main\n`);
assert.strictEqual(commitOf(packed), 'f8bdf7c');

// a detached HEAD: the commit itself
const detached = dir('detached');
w(detached, '.git/HEAD', H1 + '\n');
assert.strictEqual(commitOf(detached), 'ad1c445');

// the installed application (no .git), an odd HEAD, a ref that climbs out of .git: the number alone, never a guess
const installed = path.join(scratch, 'app-version', 'installed');
w(installed, 'package.json', JSON.stringify({ version: '1.9.0' }));
assert.deepStrictEqual(appVersion(installed), { version: '1.9.0', commit: null });
assert.strictEqual(appTitle(appVersion(installed)), 'Cortex 1.9.0');
const odd = dir('odd');
w(odd, '.git/HEAD', 'pas un commit\n');
assert.strictEqual(commitOf(odd), null);
const climb = dir('climb');
w(climb, '.git/HEAD', 'ref: refs/../../package.json\n');
assert.strictEqual(commitOf(climb), null);
assert.strictEqual(appTitle({}), 'Cortex');

// Cortex's own code: its package.json number
assert.strictEqual(appVersion(repo).version, require(path.join(repo, 'package.json')).version);

// the page: every title goes through setTitle (the version is never forgotten on one of them)
const page = require('./env').pageText('/app/');
assert.ok(/function setTitle\(/.test(page), 'setTitle in the page');
assert.ok(!/document\.title\s*=\s*['"`]/.test(page.replace(/function setTitle[^\n]*\n/, '')), 'no title written by hand');

console.log('app version: OK');
