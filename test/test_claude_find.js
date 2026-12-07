// Claude Code shipped inside the Claude desktop app is found, even with no `claude` on the PATH
// (lib/ai-claude.js, bundledClaude). Fake folders only: nothing is run.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { bundledClaude } = require(repo + '/lib/ai-claude');

const base = path.join(scratch, 'claude-find');
fs.rmSync(base, { recursive: true, force: true });
const put = (...p) => { const f = path.join(base, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); return f; };
const exe = 'claude.exe';

// nothing installed: no folder, an empty folder, a version folder without the program
assert.strictEqual(bundledClaude([path.join(base, 'absent')], exe), null);
fs.mkdirSync(path.join(base, 'vide', 'claude-code', '2.0.0'), { recursive: true });
assert.strictEqual(bundledClaude([path.join(base, 'vide')], exe), null);

// Microsoft Store build: <base>/claude-code/<version>/<build>/claude.exe, the newest version wins
put('store', 'claude-code', '2.1.9', 'aaa', exe);
const newest = put('store', 'claude-code', '2.1.335', 'b4d8', exe);
put('store', 'claude-code', '2.1.40', 'ccc', exe);
assert.strictEqual(bundledClaude([path.join(base, 'store')], exe), newest, '2.1.335 est plus récent que 2.1.40 et 2.1.9');

// classic installer: <base>/claude-code/<version>/claude.exe
const classic = put('classic', 'claude-code', '2.2.0', exe);
assert.strictEqual(bundledClaude([path.join(base, 'classic')], exe), classic);

// a version being installed (no program yet) is skipped for the one before
fs.mkdirSync(path.join(base, 'classic', 'claude-code', '2.3.0'), { recursive: true });
assert.strictEqual(bundledClaude([path.join(base, 'classic')], exe), classic);

// several places: the first that has it
assert.strictEqual(bundledClaude([path.join(base, 'absent'), path.join(base, 'vide'), path.join(base, 'store'), path.join(base, 'classic')], exe), newest);
// another program name is not taken for Claude Code
assert.strictEqual(bundledClaude([path.join(base, 'store')], 'claude'), null);
// a folder named like the program is not a program
fs.mkdirSync(path.join(base, 'faux', 'claude-code', '1.0.0', exe), { recursive: true });
assert.strictEqual(bundledClaude([path.join(base, 'faux')], exe), null);

// findClaude: a relative folder of the PATH (« . », « bin ») is never searched (it would run a claude of the current
// folder); a folder given in full is. In a child process: findClaude keeps what it found.
{
  const { execFileSync } = require('child_process');
  const work = path.join(base, 'cwd');
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  put('cwd', name);
  put('cwd', 'bin', name);
  const real = put('real', name);
  const find = (PATH) => execFileSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(repo + '/lib/ai-claude')}).findClaude()))`],
    { cwd: work, encoding: 'utf8', env: { PATH, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, XDG_CONFIG_HOME: home, SystemRoot: process.env.SystemRoot || '' } });
  assert.strictEqual(find(['.', 'bin'].join(path.delimiter)), 'null', 'relative folders of the PATH: never searched');
  assert.strictEqual(find(['.', path.join(base, 'real')].join(path.delimiter)), real, 'a folder given in full: found');
}

console.log('claude find: OK');
