#!/usr/bin/env node
// Runs the test suites, one process each, in a fresh temp folder.
//   npm test                 every suite except the slow ones
//   npm test -- --all        also search by meaning (downloads a ~280 MB model the first time)
//   npm test -- mail share   only the suites whose name contains "mail" or "share"
//   npm test -- --part=2/4  the second share out of four: the four weigh the same (test/durations.json) and together
//                            they are every suite, once each (test.yml)
//   npm test -- --jobs=3    three suites at the same time (test.yml ; one by default: others work on this PC)
//   --list                   only the names of the suites that would run
//   --keep                   keep the temp folders (to look at what a test wrote)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SLOW = new Set(['semantic']);
const LIMIT_MS = 10 * 60 * 1000; // of one suite
const args = process.argv.slice(2);
const all = args.includes('--all');
const keep = args.includes('--keep');
const filters = args.filter((a) => !a.startsWith('--'));
const part = args.find((a) => a.startsWith('--part'));
const [, nth, of] = (/^--part=(\d+)\/(\d+)$/.exec(part || '--part=1/1') || []).map(Number);
if (!(nth >= 1 && nth <= of)) { console.error('--part=2/4 : la deuxième part sur quatre.'); process.exit(2); }
const [, jobs] = (/^--jobs=(\d+)$/.exec(args.find((a) => a.startsWith('--jobs')) || '--jobs=1') || []).map(Number);
if (!(jobs >= 1)) { console.error('--jobs=3 : trois suites à la fois.'); process.exit(2); }

// how long each suite takes on this system, in seconds, measured on GitHub (scripts/suite-times.js). Only the suites that
// weigh are written there: a new one counts for one second until the next measure, and is never forgotten.
let times = {};
try { times = JSON.parse(fs.readFileSync(path.join(__dirname, 'durations.json'), 'utf8')); } catch { /* absent: they all weigh the same */ }
const weigh = (s) => (times[process.platform] || times.linux || {})[s.name] || 1;

// the longest first, each to the share that has the least so far
function shareOf(list) {
  const loads = Array.from({ length: of }, () => 0);
  return [...list].sort((a, b) => weigh(b) - weigh(a)).filter((s) => {
    const i = loads.indexOf(Math.min(...loads));
    loads[i] += weigh(s);
    return i === nth - 1;
  });
}

const suites = shareOf(fs.readdirSync(__dirname)
  .filter((f) => /^test_\w+\.js$/.test(f))
  .map((f) => ({ file: f, name: f.slice(5, -3) }))
  .filter((s) => (filters.length ? filters.some((x) => s.name.includes(x)) : all || !SLOW.has(s.name))));
if (!suites.length) { console.error('Aucun test ne correspond.'); process.exit(2); }

if (args.includes('--list')) { console.log(suites.map((s) => s.name).join('\n')); process.exit(0); }

// how a red suite stopped: on a loaded PC some stop with nothing written at all, and then this is all there is
function howItEnded(r, seconds) {
  const code = r.status === null ? 'aucun' : r.status > 255 ? `${r.status} (0x${r.status.toString(16).toUpperCase()})` : String(r.status);
  const cut = r.late ? 'coupée par le délai de 10 min' : r.error ? `coupée : ${r.error.code || r.error.message}` : 'pas coupée par le délai';
  return `code de sortie ${code}, signal ${r.signal || 'aucun'}, après ${seconds} s, ${cut}${r.out.trim() ? '' : ', aucune sortie'}`;
}

// one suite in its own process → { status, signal, late, error, out }
function launch(file, env) {
  return new Promise((resolve) => {
    const r = { status: null, signal: null, late: false, error: null };
    const said = { stdout: '', stderr: '' };
    const child = spawn(process.execPath, [file], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const k of Object.keys(said)) { child[k].setEncoding('utf8'); child[k].on('data', (d) => { said[k] += d; }); }
    const end = () => resolve({ ...r, out: said.stdout + said.stderr });
    const timer = setTimeout(() => {
      r.late = true;
      child.kill();
      setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); end(); }, 2000); // a program it started may still hold its output
    }, LIMIT_MS);
    child.on('error', (e) => { clearTimeout(timer); r.error = e; end(); });
    child.on('close', (status, signal) => { clearTimeout(timer); r.status = status; r.signal = signal; end(); });
  });
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-tests-'));
const results = [];
async function run(s) {
  const tmp = path.join(base, s.name);
  fs.mkdirSync(tmp, { recursive: true });
  const t0 = Date.now();
  const r = await launch(path.join(__dirname, s.file), { ...process.env, CORTEX_TEST_TMP: tmp, CORTEX_DATA_DIR: path.join(tmp, 'data') });
  const lines = r.out.trim().split('\n').filter((l) => l.trim());
  const last = lines.filter((l) => !/UV_HANDLE_CLOSING/.test(l)).pop() || '';
  // Windows sometimes aborts a test process at exit while a server socket is still closing; the
  // test has passed when its last line says so ("... OK")
  const ok = r.status === 0 || (/\bOK\b/.test(last) && /UV_HANDLE_CLOSING/.test(r.out) && !/Error/.test(r.out));
  const seconds = Math.round((Date.now() - t0) / 100) / 10;
  results.push({ ...s, ok });
  console.log(`${ok ? '✓' : '✗'} ${s.name.padEnd(14)} ${String(seconds).padStart(5)} s  ${ok ? last.slice(0, 90) : howItEnded(r, seconds)}`);
  if (!ok) console.log(r.out.split('\n').map((l) => '    ' + l).join('\n'));
}

(async () => {
  const waiting = [...suites];
  const one = async () => { while (waiting.length) await run(waiting.shift()); };
  await Promise.all(Array.from({ length: jobs }, one));
  // a shell of a suite may still hold its folder for a moment under Windows (EBUSY): retried, then left in the temp folder
  if (!keep) { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error(`(dossier d'essai laissé : ${e.code || e.message})`); } }
  else console.log('Dossiers gardés : ' + base);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${suites.length} suites OK${failed.length ? ' · échecs : ' + failed.map((r) => r.name).join(', ') : ''}${!all && !filters.length ? ' (recherche par le sens : npm test -- --all)' : ''}`);
  process.exitCode = failed.length || results.length !== suites.length ? 1 : 0;
})();
