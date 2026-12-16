// The desktop window's locks (lib/app-origin.js, used by electron/main.js): which page is Cortex's, where a link goes,
// which permission a page gets, which path the page may show or open. Without Electron.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;
const O = require(path.join(repo, 'lib', 'app-origin'));

const APP = 'http://localhost:4747';

// ---------- the same origin exactly, never the start of the text ----------
assert.ok(O.isApp('http://localhost:4747/', APP));
assert.ok(O.isApp('http://localhost:4747/index.html?x=1#y', APP));
assert.ok(O.isApp('HTTP://LOCALHOST:4747/', APP), 'capitals: the same origin');
assert.ok(O.isApp('http://localhost:4747', APP + '/'), 'a trailing slash on either side');
assert.ok(!O.isApp('http://localhost:4747@evil.example/', APP), 'a user name is not the host');
assert.ok(!O.isApp('http://localhost:4747@127.0.0.1:4951/', APP));
assert.ok(!O.isApp('http://user:pw@localhost:4747/', APP), 'credentials are refused even on the right host');
assert.ok(!O.isApp('http://localhost:47470/', APP), 'another port that starts the same');
assert.ok(!O.isApp('http://127.0.0.1:4747.evil.example/', 'http://127.0.0.1:4747'));
assert.ok(!O.isApp('http://127.0.0.1:4747/', APP), 'another host name: not the same origin');
assert.ok(!O.isApp('https://localhost:4747/', APP), 'another scheme');
assert.ok(!O.isApp('file:///C:/Windows/System32/calc.exe', APP));
assert.ok(!O.isApp('javascript:alert(1)', APP));
assert.ok(!O.isApp('not a url', APP));
assert.ok(!O.isApp('http://localhost:4747/', null), 'no server yet: nothing is Cortex');
assert.ok(!O.isApp('data:text/html,<b>x</b>', APP));

// ---------- the quick capture page ----------
assert.ok(O.isPage('http://localhost:4747/capture.html', APP, '/capture.html'));
assert.ok(O.isPage('http://localhost:4747/capture.html?x#y', APP, '/capture.html'));
assert.ok(!O.isPage('http://localhost:4747/capture.html.evil/', APP, '/capture.html'));
assert.ok(!O.isPage('http://localhost:4747/index.html', APP, '/capture.html'));
assert.ok(!O.isPage('http://localhost:4747@evil.example/capture.html', APP, '/capture.html'));
assert.ok(!O.isPage('http://localhost:47470/capture.html', APP, '/capture.html'));

// ---------- navigation of the main window: Cortex stays, the web goes to the browser, the rest is refused ----------
assert.strictEqual(O.navigation('http://localhost:4747/#note', APP), 'app');
assert.strictEqual(O.navigation('http://localhost:4747@example.com/', APP), 'external', 'the link of RECETTE: in the browser, not in Cortex');
assert.strictEqual(O.navigation('http://localhost:47470/', APP), 'external');
assert.strictEqual(O.navigation('https://example.com/a', APP), 'external');
assert.strictEqual(O.navigation('file:///C:/x.exe', APP), 'deny');
assert.strictEqual(O.navigation('ms-msdt:/id', APP), 'deny');
assert.strictEqual(O.navigation('javascript:alert(1)', APP), 'deny');
assert.strictEqual(O.navigation('', APP), 'deny');

// ---------- permissions ----------
const perm = (permission, requestingUrl, extra = {}) => O.permissionAllowed({ permission, requestingUrl, topUrl: APP + '/', appUrl: APP, ...extra });
assert.ok(perm('notifications', APP + '/'));
assert.ok(perm('clipboard-sanitized-write', APP + '/'));
assert.ok(perm('clipboard-read', APP + '/'));
assert.ok(perm('media', APP + '/', { mediaTypes: ['audio'] }), 'the microphone of the dictation');
assert.ok(!perm('media', APP + '/', { mediaTypes: ['audio', 'video'] }), 'never the camera');
assert.ok(!perm('media', APP + '/', { mediaTypes: [] }));
assert.ok(!perm('geolocation', APP + '/'));
assert.ok(!perm('openExternal', APP + '/'));
assert.ok(!perm('hid', APP + '/') && !perm('usb', APP + '/') && !perm('serial', APP + '/'));
assert.ok(!perm('notifications', 'http://localhost:4747@evil.example/'));
assert.ok(!perm('media', 'http://evil.example/', { mediaTypes: ['audio'] }));
assert.ok(!perm('notifications', APP + '/', { topUrl: 'http://evil.example/' }), 'the window must show Cortex');
assert.ok(!O.permissionAllowed({ permission: 'notifications', requestingUrl: APP + '/', topUrl: APP + '/', appUrl: null }), 'no server: nothing');
// the Excel / PowerPoint editor (a frame of this PC): clipboard and full screen only
assert.ok(perm('clipboard-read', 'http://127.0.0.1:51234/'));
assert.ok(perm('fullscreen', 'http://127.0.0.1:51234/'));
assert.ok(!perm('notifications', 'http://127.0.0.1:51234/'));
assert.ok(!perm('media', 'http://127.0.0.1:51234/', { mediaTypes: ['audio'] }));
assert.ok(!perm('clipboard-read', 'https://evil.example/'));

// ---------- paths given by the page: the notes folder and the branched folders only ----------
const W = path.win32;
const rootsW = ['C:\\Users\\moi\\Documents\\Cortex', 'D:\\Cours', '\\\\nas\\partage\\Notes'];
assert.ok(O.revealable('C:\\Users\\moi\\Documents\\Cortex', rootsW, W));
assert.ok(O.revealable('C:\\Users\\moi\\Documents\\Cortex\\Projets\\a.md', rootsW, W));
assert.ok(O.revealable('c:\\users\\MOI\\documents\\cortex\\x.pdf', rootsW, W), 'Windows: no difference of case');
assert.ok(O.revealable('D:/Cours/Maths/cours.pdf', rootsW, W));
assert.ok(!O.revealable('C:\\Windows\\System32\\calc.exe', rootsW, W));
assert.ok(!O.revealable('C:\\Users\\moi\\Documents\\Cortex\\..\\..\\AppData\\x.exe', rootsW, W), 'never out by ..');
assert.ok(!O.revealable('C:\\Users\\moi\\Documents\\CortexEvil\\a.md', rootsW, W), 'a sibling that starts the same');
assert.ok(!O.revealable('Projets\\a.md', rootsW, W), 'a relative path');
assert.ok(!O.revealable('\\\\?\\C:\\Users\\moi\\Documents\\Cortex\\a.md', rootsW, W), '\\\\?\\ never');
assert.ok(!O.revealable('\\\\.\\pipe\\x', rootsW, W));
assert.ok(!O.revealable('\\\\evil\\share\\a.md', rootsW, W), 'a network path outside the branched ones');
assert.ok(O.revealable('\\\\nas\\partage\\Notes\\a.md', rootsW, W), 'inside a network folder the user branched');
assert.ok(!O.revealable('', rootsW, W) && !O.revealable('C:\\Users\\moi\\Documents\\Cortex\\a\0.md', rootsW, W));
assert.ok(O.openable('D:\\Cours\\Maths\\cours.docx', rootsW, W));
assert.ok(!O.openable('D:\\Cours\\Maths\\setup.exe', rootsW, W), 'never a program');
assert.ok(!O.openable('D:\\Cours\\Maths\\x.docx.lnk', rootsW, W));
assert.ok(!O.openable('\\\\evil\\share\\a.docx', rootsW, W), 'UNC refused');
assert.ok(!O.openable('\\\\?\\D:\\Cours\\a.docx', rootsW, W), '\\\\?\\ refused');
assert.ok(!O.openable('C:\\Users\\moi\\Downloads\\a.pdf', rootsW, W), 'outside the brain');
const P = path.posix;
assert.ok(O.revealable('/home/moi/Cortex/a.md', ['/home/moi/Cortex'], P));
assert.ok(!O.revealable('/home/moi/cortex/a.md', ['/home/moi/Cortex'], P), 'Linux: the case counts');
assert.ok(!O.revealable('/home/moi/Cortex/../x', ['/home/moi/Cortex'], P));

// ---------- electron/main.js uses these checks, never the start of the text ----------
const main = fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8');
assert.ok(!/startsWith\(\s*srv\.url/.test(main), 'no startsWith(srv.url) left in electron/main.js');
assert.ok(/setPermissionRequestHandler/.test(main) && /setPermissionCheckHandler/.test(main), 'permissions handled');
assert.ok(!/shell\.openPath\(\s*String\(dir\)/.test(main), 'reveal never opens what the page gives');
assert.ok(/showItemInFolder/.test(main));
assert.ok(/\.\.\.\(devToolsOn\(\) \? \[\{ role: 'toggleDevTools'/.test(main), 'the developer tools only from the code');
for (const m of main.matchAll(/ipcMain\.handle\('([^']+)', (?:async )?\(e[^)]*\) => ([^\n]*)/g)) {
  const body = m[2] + main.slice(m.index + m[0].length, m.index + m[0].length + 200);
  assert.ok(/from(App|Capture|Relay)\(e\)/.test(body), `${m[1]} checks who asks`);
}

// ---------- Electron's fuses (package.json build): the debugger flags off; ELECTRON_RUN_AS_NODE kept, the
// assistant's MCP server (mcp.js) runs through it (lib/ai-claude.js) ----------
const fuses = require(path.join(repo, 'package.json')).build.electronFuses;
assert.strictEqual(fuses.runAsNode, true, 'RunAsNode stays on: mcp.js needs it');
assert.strictEqual(fuses.enableNodeCliInspectArguments, false);
assert.ok(/ELECTRON_RUN_AS_NODE/.test(fs.readFileSync(path.join(repo, 'lib', 'ai-claude.js'), 'utf8')), 'if mcp.js no longer needs it, turn RunAsNode off');

// ---------- Windows programs by their full path in System32 (lib/win-tools.js), never by a name looked up ----------
const WT = require(path.join(repo, 'lib', 'win-tools'));
assert.strictEqual(WT.powershell({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
assert.strictEqual(WT.system32('reg.exe', { windir: 'D:\\WIN' }), 'D:\\WIN\\System32\\reg.exe');
assert.strictEqual(WT.powershell({}), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
for (const f of ['secrets.js', 'cloud.js', 'office-pdf.js', 'term.js']) {
  const src = fs.readFileSync(path.join(repo, 'lib', f), 'utf8');
  assert.ok(!/(execFile|run|spawn)\(\s*'(powershell(\.exe)?|reg(\.exe)?)'/.test(src) && !/file: 'powershell\.exe'/.test(src), `${f} : PowerShell et reg par leur chemin complet`);
}

// ---------- the integrated terminal never inherits what Cortex was given to work (lib/term.js) ----------
const { shellEnv } = require(path.join(repo, 'lib', 'term'));
const env = shellEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'sk-ant-x', anthropic_auth_token: 't', ELECTRON_RUN_AS_NODE: '1', CORTEX_CHAT_ID: 'c', HOME: '/h' }, { CLAUDE_CONFIG_DIR: '/c', ANTHROPIC_API_KEY: 'again' });
assert.deepStrictEqual(Object.keys(env).sort(), ['CLAUDE_CONFIG_DIR', 'COLORTERM', 'HOME', 'PATH', 'TERM_PROGRAM']);

// ---------- the assistant's MCP config: in this PC's local data, this user only, never in the shared temp folder ----------
{
  const [, scratch] = require('./env').args;
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'mcpcfg-'));
  const { dataDir } = require(path.join(repo, 'lib', 'items'));
  const f = require(path.join(repo, 'lib', 'ai-claude')).mcpConfig(vaultDir, 'chat-1');
  assert.strictEqual(path.dirname(f), path.join(dataDir(vaultDir), 'mcp'));
  assert.ok(!path.basename(f).includes('chat-1'));
  assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.cortex.env.CORTEX_CHAT_ID, 'chat-1');
  assert.strictEqual(require(path.join(repo, 'lib', 'ai-claude')).mcpConfig(vaultDir, 'chat-1'), f, 'one file per chat, rewritten');
  assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), [path.basename(f)], 'no temporary file left');
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.dirname(f)).mode & 0o777, 0o700);
  }
}

console.log('electron security OK');

// the server's page opened in the window (main.js brainUrl): without the bridge of preload.js, and back to this PC's
// own page when the server does not answer
{
  const fs = require('fs');
  const path = require('path');
  const pre = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  assert.ok(pre.includes("const local = /^(localhost|127\\.0\\.0\\.1)$/.test("), 'the bridge only for a page of this PC');
  assert.ok(!/contextBridge\.exposeInMainWorld\('cortexApp'/.test(pre), 'never exposed without the check');
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(main, /x\.protocol === 'https:' \? x\.origin : null/, 'the server only in https');
  assert.match(main, /did-fail-load[\s\S]{0,200}isBrain\(url\)[\s\S]{0,120}win\.loadURL\(srv\.url\)/, 'server out of reach: this PC\'s page');
  assert.match(main, /if \(brainUrl\(vaultDir\)\) env\.CORTEX_SENSOR = '1'/);
  console.log('electron brain page OK');
}
