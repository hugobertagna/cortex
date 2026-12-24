#!/usr/bin/env node
// Writes test/durations.json again, from what the suites really took on GitHub: npm test shares them between the
// machines by these numbers (test/run.js). To run when a share of test.yml ends well after the others.
//   node scripts/suite-times.js          the last 6 green runs of the tests (needs gh, signed in)
//   node scripts/suite-times.js 123 456  these runs
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SHOWN = 3; // seconds: under this a suite weighs nothing worth a line
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// the lines of test/run.js in the log of one machine: '✓ phone_tour     106.9 s  …'
function timesOf(log) {
  return [...log.matchAll(/✓ (\w+)\s+(\d+(?:\.\d+)?) s/g)].map((m) => [m[1], Number(m[2])]);
}
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// [{ system: 'linux' | 'win32', log }] → what durations.json holds
function durations(logs) {
  const seen = { linux: {}, win32: {} };
  for (const { system, log } of logs) for (const [name, s] of timesOf(log)) (seen[system][name] ||= []).push(s);
  return Object.fromEntries(Object.entries(seen).map(([system, suites]) => [system, Object.fromEntries(
    Object.keys(suites).sort().map((n) => [n, Math.round(middle(suites[n]))]).filter(([, s]) => s >= SHOWN))]));
}

function main(ids) {
  const runs = ids.length ? ids : JSON.parse(gh('run', 'list', '--workflow', 'test.yml', '--status', 'success', '--limit', '6', '--json', 'databaseId')).map((r) => r.databaseId);
  const logs = runs.flatMap((id) => JSON.parse(gh('run', 'view', String(id), '--json', 'jobs')).jobs
    .filter((j) => j.conclusion === 'success' && /^test \((ubuntu|windows)/.test(j.name))
    .map((j) => ({ system: j.name.includes('windows') ? 'win32' : 'linux', log: gh('run', 'view', '--job', String(j.databaseId), '--log') })));
  const d = durations(logs);
  if (!Object.keys(d.linux).length || !Object.keys(d.win32).length) throw new Error('aucune durée lue : durations.json reste tel quel');
  fs.writeFileSync(path.join(__dirname, '..', 'test', 'durations.json'), JSON.stringify(d, null, 1) + '\n');
  console.log(`${runs.length} passages lus : ${Object.keys(d.linux).length} suites qui pèsent sur Linux, ${Object.keys(d.win32).length} sur Windows.`);
}

module.exports = { durations };
if (require.main === module) main(process.argv.slice(2));
