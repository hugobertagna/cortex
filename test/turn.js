// One heavy suite at a time on this PC, all conversations and all working folders together: a suite that opens Chromium
// waits for its turn (test/run.js, and test/browser.js for a suite launched alone). The turn is a name the system lends
// to one program (a named pipe on Windows, a local port elsewhere), never a file: whatever way that program ends, killed
// or crashed, the system takes the name back at once and those who wait are told by it. Nothing to clean, ever.
'use strict';
const net = require('net');
const path = require('path');

const NAME = process.env.CORTEX_TEST_TURN_NAME || 'cortex-essais';
const DOOR = process.platform === 'win32' ? { path: '\\\\.\\pipe\\' + NAME } : { host: '127.0.0.1', port: 47000 + ([...NAME].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 900, 7)) };
// a browser someone left open must not stop everybody: after this the suite runs anyway, and says so
const PATIENCE_MS = Number(process.env.CORTEX_TEST_TURN_MS) || 15 * 60 * 1000;
const HELD = 'CORTEX_TEST_TURN'; // 'held': the program that launched this one already has the turn
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

let politeUntil = 0; // others waited: they go first

// the name, or null when someone has it
function claim(label) {
  return new Promise((resolve) => {
    const waiting = new Set();
    const server = net.createServer((s) => {
      s.unref(); // who waits must not keep alive a suite that has finished: each would wait for the other
      waiting.add(s);
      s.on('error', () => {}).on('close', () => waiting.delete(s));
      s.write(JSON.stringify({ label, pid: process.pid, since: Date.now() - t0 }) + '\n');
    });
    const t0 = Date.now();
    server.on('error', () => resolve(null));
    server.listen({ ...DOOR, exclusive: true }, () => {
      server.unref();
      resolve(() => new Promise((done) => {
        if (waiting.size) politeUntil = Date.now() + 700;
        server.close(() => done());
        for (const s of waiting) s.destroy();
      }));
    });
  });
}

// until the one who has it is gone. tell: called once with who it is
function watch(tell, ms) {
  return new Promise((resolve) => {
    const s = net.connect(DOOR);
    const timer = setTimeout(() => s.destroy(), ms);
    let said = '';
    s.setEncoding('utf8');
    s.on('data', (d) => { said += d; if (said.endsWith('\n')) { try { tell(JSON.parse(said)); } catch { /* another program */ } said = ''; } });
    s.on('error', () => {});
    s.on('close', () => { clearTimeout(timer); resolve(); });
  });
}

// waits for the turn, then → release(). say: where to write that it waits
async function take(label, { say = (line) => console.error(line) } = {}) {
  if (process.env.CI || process.env[HELD] === 'held') return async () => {};
  await pause(Math.max(0, politeUntil - Date.now()));
  const end = Date.now() + PATIENCE_MS;
  let told = 0;
  for (;;) {
    const release = await claim(label);
    if (release) return release;
    if (Date.now() >= end) { say(`(${label} : pas de tour après ${Math.round(PATIENCE_MS / 1000)} s, l'essai part quand même)`); return async () => {}; }
    await watch((who) => { if (who.pid !== told) { told = who.pid; say(`(${label} attend son tour : ${who.label}, programme ${who.pid}, depuis ${Math.round(who.since / 1000)} s)`); } }, end - Date.now());
    await pause(20 + Math.random() * 80);
  }
}

// for a suite launched alone: the turn until this program ends, and for the programs it starts
let mine = null;
function keep() {
  mine ||= take(`${path.basename(process.argv[1] || 'essai', '.js')} (${path.basename(path.resolve(__dirname, '..'))})`).then((release) => { process.env[HELD] = 'held'; return release; });
  return mine;
}

module.exports = { take, keep, HELD };
