#!/usr/bin/env node
// Runs the test suites, one process each, in a fresh temp folder.
//   npm test                 every suite except the slow ones
//   npm test -- --all        also search by meaning (downloads a ~280 MB model the first time)
//   npm test -- mail share   only the suites whose name contains "mail" or "share"
//   npm test -- --part=2/4  one suite out of four, the second share (the four together are every suite: test.yml)
//   --list                   only the names of the suites that would run
//   --keep                   keep the temp folders (to look at what a test wrote)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SLOW = new Set(['semantic']);
const args = process.argv.slice(2);
const all = args.includes('--all');
const keep = args.includes('--keep');
const filters = args.filter((a) => !a.startsWith('--'));
const part = args.find((a) => a.startsWith('--part'));
const [, nth, of] = (/^--part=(\d+)\/(\d+)$/.exec(part || '--part=1/1') || []).map(Number);
if (!(nth >= 1 && nth <= of)) { console.error('--part=2/4 : la deuxième part sur quatre.'); process.exit(2); }

const suites = fs.readdirSync(__dirname)
  .filter((f) => /^test_\w+\.js$/.test(f))
  .map((f) => ({ file: f, name: f.slice(5, -3) }))
  .filter((s) => (filters.length ? filters.some((x) => s.name.includes(x)) : all || !SLOW.has(s.name)))
  .filter((s, i) => i % of === nth - 1); // in turn: the long suites of a same subject (phone_…) do not land together
if (!suites.length) { console.error('Aucun test ne correspond.'); process.exit(2); }

if (args.includes('--list')) { console.log(suites.map((s) => s.name).join('\n')); process.exit(0); }

// how a red suite stopped: on a loaded PC some stop with nothing written at all, and then this is all there is
function howItEnded(r, out, seconds) {
  const code = r.status === null ? 'aucun' : r.status > 255 ? `${r.status} (0x${r.status.toString(16).toUpperCase()})` : String(r.status);
  const cut = !r.error ? 'pas coupée par le délai' : r.error.code === 'ETIMEDOUT' ? 'coupée par le délai de 10 min' : `coupée : ${r.error.code || r.error.message}`;
  return `code de sortie ${code}, signal ${r.signal || 'aucun'}, après ${seconds} s, ${cut}${out.trim() ? '' : ', aucune sortie'}`;
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-tests-'));
const results = [];
for (const s of suites) {
  const tmp = path.join(base, s.name);
  fs.mkdirSync(tmp, { recursive: true });
  const env = { ...process.env, CORTEX_TEST_TMP: tmp, CORTEX_DATA_DIR: path.join(tmp, 'data') };
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, s.file)], { env, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const lines = out.trim().split('\n').filter((l) => l.trim());
  const last = lines.filter((l) => !/UV_HANDLE_CLOSING/.test(l)).pop() || '';
  // Windows sometimes aborts a test process at exit while a server socket is still closing; the
  // test has passed when its last line says so ("... OK")
  const ok = r.status === 0 || (/\bOK\b/.test(last) && /UV_HANDLE_CLOSING/.test(out) && !/Error/.test(out));
  const seconds = Math.round((Date.now() - t0) / 100) / 10;
  results.push({ ...s, ok, ms: Date.now() - t0 });
  console.log(`${ok ? '✓' : '✗'} ${s.name.padEnd(14)} ${String(seconds).padStart(5)} s  ${ok ? last.slice(0, 90) : howItEnded(r, out, seconds)}`);
  if (!ok) console.log(out.split('\n').map((l) => '    ' + l).join('\n'));
}
// a shell of a suite may still hold its folder for a moment under Windows (EBUSY): retried, then left in the temp folder
if (!keep) { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error(`(dossier d'essai laissé : ${e.code || e.message})`); } }
else console.log('Dossiers gardés : ' + base);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} suites OK${failed.length ? ' · échecs : ' + failed.map((r) => r.name).join(', ') : ''}${!all && !filters.length ? ' (recherche par le sens : npm test -- --all)' : ''}`);
process.exitCode = failed.length ? 1 : 0;
