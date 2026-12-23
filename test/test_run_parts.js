// npm test -- --part=2/4 : les parts ensemble sont toutes les suites, une fois chacune, et test.yml les lance toutes sur
// Windows et sur Linux. Sans cela, une suite oubliée ne se verrait pas : tout serait vert.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const [repo] = require('./env').args;

const run = (...a) => spawnSync(process.execPath, [path.join(repo, 'test', 'run.js'), '--list', ...a], { encoding: 'utf8' });
const list = (...a) => { const r = run(...a); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim().split('\n'); };

const every = list();
const files = fs.readdirSync(path.join(repo, 'test')).filter((f) => /^test_\w+\.js$/.test(f)).map((f) => f.slice(5, -3)).filter((n) => n !== 'semantic');
assert.deepStrictEqual([...every].sort(), files.sort(), 'toutes les suites, sauf la recherche par le sens');

const yml = fs.readFileSync(path.join(repo, '.github', 'workflows', 'test.yml'), 'utf8');
assert.ok(/run: npm test -- --part=\$\{\{ matrix\.part \}\}/.test(yml), 'test.yml donne sa part à chaque machine');
for (const os of ['windows-latest', 'ubuntu-latest']) {
  const parts = [...yml.matchAll(new RegExp(`- \\{ os: ${os}, part: (\\d+/\\d+) \\}`, 'g'))].map((x) => x[1]);
  assert.ok(parts.length, os);
  assert.deepStrictEqual(parts.flatMap((p) => list('--part=' + p)).sort(), [...every].sort(), `${os} : ${parts.join(', ')}`);
}
for (const bad of ['--part', '--part=0/4', '--part=5/4', '--part=2']) assert.strictEqual(run(bad).status, 2, bad);
console.log('parts des essais : OK');
