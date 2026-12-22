// Integrated terminal: real shells (PowerShell on Windows) behind a pseudo-terminal, streamed to the page.
// Security: a shell is only created by POST (needs the X-Cortex header, so no cross-site request can do it),
// output is only readable with a random per-launch token that only the Cortex page can fetch,
// and the start folder must be the vault or one of its mounted sources.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

let pty = null;
let loadError = null;
try { pty = require('@lydell/node-pty'); } catch (e) { loadError = e.message; }

const TOKEN = crypto.randomBytes(24).toString('hex');
const MAX_BACKLOG = 200 * 1024; // replayed when the page reconnects
const sessions = new Map(); // id -> { proc, backlog, clients:Set<res>, cwd, exited }

function shell() {
  if (process.platform === 'win32') {
    const pwsh = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
    if (fs.existsSync(pwsh)) return { file: pwsh, args: ['-NoLogo'] };
    return { file: require('./win-tools').POWERSHELL, args: ['-NoLogo'] }; // by its full path, never one of the current folder
  }
  return { file: process.env.SHELL || '/bin/bash', args: ['-l'] };
}

function available() { return Boolean(pty); }

// What Claude Code (started by hand in this terminal) obeys in the folder it starts in and in its parents: hooks
// and MCP servers (.claude/settings.json, .mcp.json: programs it runs) and instructions (CLAUDE.md). A synced or
// shared folder of notes may hold some written by someone else: before a shell starts there, the page lists them
// and the user chooses (« Ouvrir quand même », or a neutral folder of Cortex's own).
const CLAUDE_FILES = ['.claude', '.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md'];
// those in cwd and its parents, up to top (the notes folder or the branched folder): their paths from top's parent
function claudeFiles(cwd, top) {
  const found = [];
  const stop = path.resolve(top);
  let dir = path.resolve(cwd);
  for (;;) {
    for (const name of CLAUDE_FILES) {
      // the exact name (Windows answers for « claude.md » too: Claude Code reads it there as well)
      if (fs.existsSync(path.join(dir, name))) found.push(path.relative(path.dirname(stop), path.join(dir, name)).split(path.sep).join('/'));
    }
    if (dir === stop || path.dirname(dir) === dir || !dir.startsWith(stop)) break;
    dir = path.dirname(dir);
  }
  return found;
}
// an empty folder of Cortex's own, in the local data (never synced): nothing there that someone else wrote
function neutralDir() {
  const dir = path.join(process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data'), 'terminal');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// what the shell inherits: the user's environment, without what Cortex itself was given to work (the API key the
// application hands to the server for the assistant, Electron's node switch), nor any secret of Cortex's own: what runs
// here (a hook of a folder) would reach Cortex's API with it. extra: Claude Code's own sign-in.
const NOT_FOR_SHELLS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ELECTRON_RUN_AS_NODE', 'CORTEX_CHAT_ID'];
function shellEnv(base = process.env, extra = {}) {
  const env = { ...base, ...extra, TERM_PROGRAM: 'Cortex', COLORTERM: 'truecolor' };
  for (const k of Object.keys(env)) {
    if (NOT_FOR_SHELLS.includes(k.toUpperCase()) || /^CORTEX_.*(SECRET|TOKEN|KEY|PASS)/i.test(k)) delete env[k]; // Windows: any case
  }
  return env;
}

function start({ cwd, cols = 100, rows = 30, env = {} }) {
  if (!pty) throw new Error('Terminal indisponible : ' + loadError);
  const id = crypto.randomBytes(8).toString('hex');
  const sh = shell();
  const fullEnv = shellEnv(process.env, env); // the API key given to the server for the AI engine stays out of user shells
  const proc = pty.spawn(sh.file, sh.args, {
    name: 'xterm-256color',
    cols: Math.max(20, Math.min(Number(cols) || 100, 500)),
    rows: Math.max(5, Math.min(Number(rows) || 30, 200)),
    cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
    env: fullEnv,
  });
  const s = { proc, backlog: '', clients: new Set(), cwd, exited: null, shell: path.basename(sh.file) };
  s.ended = new Promise((resolve) => { s.end = resolve; });
  proc.onData((data) => {
    s.backlog = (s.backlog + data).slice(-MAX_BACKLOG);
    const msg = `data: ${JSON.stringify({ t: 'o', d: data })}\n\n`;
    for (const res of s.clients) res.write(msg);
  });
  proc.onExit(({ exitCode }) => {
    s.exited = exitCode;
    const msg = `data: ${JSON.stringify({ t: 'x', code: exitCode })}\n\n`;
    for (const res of s.clients) { res.write(msg); res.end(); }
    s.clients.clear();
    setTimeout(() => sessions.delete(id), 60e3).unref();
    s.end();
  });
  sessions.set(id, s);
  return { id, shell: s.shell };
}

function attach(id, token, req, res) {
  if (token !== TOKEN) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"error":"bad token"}'); return; }
  const s = sessions.get(id);
  if (!s) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"no session"}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
  if (s.backlog) res.write(`data: ${JSON.stringify({ t: 'o', d: s.backlog })}\n\n`);
  if (s.exited !== null) { res.write(`data: ${JSON.stringify({ t: 'x', code: s.exited })}\n\n`); res.end(); return; }
  s.clients.add(res);
  req.on('close', () => s.clients.delete(res));
}

function input(id, data) {
  const s = sessions.get(id);
  if (!s || s.exited !== null) throw new Error('Session terminée');
  s.proc.write(String(data));
}
function resize(id, cols, rows) {
  const s = sessions.get(id);
  if (s && s.exited === null) s.proc.resize(Math.max(20, Math.min(Number(cols) || 80, 500)), Math.max(5, Math.min(Number(rows) || 24, 200)));
}
// Resolves when the shell is really over, about a second later. Under Windows node-pty reads each console in a thread
// of its own, and that thread cannot be stopped while its console is closing: a process that leaves right after a kill
// waits for it forever (process.exit() never returns). Whoever leaves after a kill awaits it first.
function kill(id) {
  const s = sessions.get(id);
  if (!s || s.exited !== null) return Promise.resolve();
  try { s.proc.kill(); } catch { /* gone */ }
  return s.ended;
}
function killAll() { return Promise.all([...sessions.keys()].map(kill)); }
// From a process 'exit' event, where nothing can be awaited any more: Windows closes the shells with the process, and
// killing them there would block it (see kill).
function killAtExit() { if (process.platform !== 'win32') killAll(); }

module.exports = { CLAUDE_FILES, claudeFiles, neutralDir, shellEnv, TOKEN, available, start, attach, input, resize, kill, killAll, killAtExit };
