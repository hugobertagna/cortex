// npm test -- --part=2/4 : les parts ensemble sont toutes les suites, une fois chacune, et test.yml les lance toutes sur
// Windows et sur Linux. Sans cela, une suite oubliée ne se verrait pas : tout serait vert.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;

const run = (...a) => spawnSync(process.execPath, [path.join(repo, 'test', 'run.js'), '--list', ...a], { encoding: 'utf8' });
const list = (...a) => { const r = run(...a); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim().split('\n'); };

const every = list();
const files = fs.readdirSync(path.join(repo, 'test')).filter((f) => /^test_\w+\.js$/.test(f)).map((f) => f.slice(5, -3)).filter((n) => n !== 'semantic');
assert.deepStrictEqual([...every].sort(), files.sort(), 'toutes les suites, sauf la recherche par le sens');

const yml = fs.readFileSync(path.join(repo, '.github', 'workflows', 'test.yml'), 'utf8');
assert.ok(/run: npm test -- --part=\$\{\{ matrix\.part \}\} --jobs=\d+ --pages=\d+\n/.test(yml.replace(/\r/g, '')), 'test.yml donne sa part à chaque machine');
for (const os of ['windows-latest', 'ubuntu-latest']) {
  const parts = [...yml.matchAll(new RegExp(`- \\{ os: ${os}, part: (\\d+/\\d+) \\}`, 'g'))].map((x) => x[1]);
  assert.ok(parts.length, os);
  assert.deepStrictEqual(parts.flatMap((p) => list('--part=' + p)).sort(), [...every].sort(), `${os} : ${parts.join(', ')}`);
}
// the parts weigh the same, by the durations measured on GitHub: everybody waits for the slowest one
const times = JSON.parse(fs.readFileSync(path.join(repo, 'test', 'durations.json'), 'utf8'));
const own = times[process.platform] || times.linux;
const weights = every.map((n) => own[n] || 1);
const loads = [1, 2, 3, 4, 5].map((n) => list(`--part=${n}/5`).reduce((sum, name) => sum + (own[name] || 1), 0));
const fair = Math.max(Math.max(...weights), weights.reduce((a, b) => a + b, 0) / 5); // no share can be under the longest suite
assert.ok(Math.max(...loads) <= fair + 5, `parts mal pesées : ${loads.join(', ')}`);
for (const system of ['linux', 'win32']) assert.deepStrictEqual(Object.keys(times[system]).filter((n) => !files.includes(n)), [], `${system} : durations.json pèse une suite qui n'existe plus`);
for (const bad of ['--part', '--part=0/4', '--part=5/4', '--part=2', '--jobs', '--jobs=0', '--pages', '--pages=0']) assert.strictEqual(run(bad).status, 2, bad);
// a red suite says how it stopped, even one that wrote nothing (a copy of the runner, beside two suites of its own)
const fake = path.join(fs.mkdtempSync(path.join(scratch, 'run-')), 'test'); // as in the repository: test/changed.js reads what is in `test/`
fs.mkdirSync(fake);
for (const f of ['run.js', 'changed.js', 'turn.js']) fs.copyFileSync(path.join(repo, 'test', f), path.join(fake, f));
fs.writeFileSync(path.join(fake, 'test_muette.js'), 'process.exit(3);\n');
fs.writeFileSync(path.join(fake, 'test_bavarde.js'), "console.log('presque'); process.exit(1);\n");
const red = spawnSync(process.execPath, [path.join(fake, 'run.js')], { encoding: 'utf8' });
assert.strictEqual(red.status, 1, red.stderr);
assert.match(red.stdout, /✗ muette .*code de sortie 3, signal aucun, après [\d.]+ s, pas coupée par le délai, aucune sortie/);
assert.match(red.stdout, /✗ bavarde .*code de sortie 1, signal aucun, après [\d.]+ s, pas coupée par le délai\r?\n {4}presque/);
// two at the same time, really: each of these waits for the other. The red one is still red, none is lost.
for (const [me, other] of [['a', 'b'], ['b', 'a']]) fs.writeFileSync(path.join(fake, `test_duo_${me}.js`), `const fs = require('fs'); const at = (n) => require('path').join(__dirname, 'vu-' + n);
fs.writeFileSync(at('${me}'), ''); const t = setInterval(() => { if (fs.existsSync(at('${other}'))) { clearInterval(t); console.log('OK'); } }, 20);\n`);
const duo = spawnSync(process.execPath, [path.join(fake, 'run.js'), '--jobs=2', 'duo', 'muette'], { encoding: 'utf8', timeout: 60000 });
assert.strictEqual(duo.status, 1, duo.stderr);
assert.strictEqual((duo.stdout.match(/✓ duo_[ab] /g) || []).length, 2, duo.stdout);
assert.match(duo.stdout, /2\/3 suites OK · échecs : muette/);
// --pages=2: never three page suites together, the third place goes to another one, and every suite still runs
fs.writeFileSync(path.join(fake, 'browser.js'), '');
for (const n of [1, 2, 3, 4]) {
  fs.writeFileSync(path.join(fake, `test_ecran_${n}.js`), `// require('./${'browser'}')
const fs = require('fs'); const path = require('path'); const mine = path.join(__dirname, 'ouvert-${n}');
fs.writeFileSync(mine, ''); let most = 0; const look = () => { most = Math.max(most, fs.readdirSync(__dirname).filter((f) => f.startsWith('ouvert-')).length); };
const t = setInterval(look, 20); setTimeout(() => { clearInterval(t); fs.rmSync(mine); console.log('ensemble ' + most); }, 700);\n`);
  fs.writeFileSync(path.join(fake, `test_ecran_sans_${n}.js`), "console.log('OK');\n");
}
const together = (...a) => {
  const r = spawnSync(process.execPath, [path.join(fake, 'run.js'), '--jobs=3', ...a, 'ecran'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, CI: '1' } });
  assert.match(r.stdout, /8\/8 suites OK/, r.stdout + r.stderr);
  return Math.max(...[...r.stdout.matchAll(/ensemble (\d)/g)].map((x) => Number(x[1])));
};
assert.strictEqual(together(), 3, 'sans limite, trois écrans à la fois');
assert.strictEqual(together('--pages=2'), 2);
// the measures, read back from the logs of GitHub: the middle one, the short suites left out
const { durations } = require(path.join(repo, 'scripts', 'suite-times.js'));
const log = (s) => `2026-12-24T08:35:00Z ✓ live            ${s} s  OK\n2026-12-24T08:35:01Z ✓ tabs             0.1 s  OK\n✗ page  9 s`;
assert.deepStrictEqual(durations([['linux', 70], ['linux', 72.4], ['linux', 300], ['win32', 4]].map(([system, s]) => ({ system, log: log(s) }))), { linux: { live: 72 }, win32: { live: 4 } });
// the fake IMAP server, asked by three suites at the same moment: whole for each of them, and nothing left beside
const deps = path.join(scratch, 'deps');
const asks = `const { installOnce } = require(${JSON.stringify(path.join(repo, 'test', 'env.js'))}); const fs = require('fs'); const path = require('path');
installOnce(${JSON.stringify(deps)}, (dir) => { const m = path.join(dir, 'node_modules'); fs.mkdirSync(m); fs.writeFileSync(path.join(m, 'a'), ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); fs.writeFileSync(path.join(m, 'b'), ''); });
if (fs.readdirSync(path.join(${JSON.stringify(deps)}, 'node_modules')).join() !== 'a,b') process.exit(1);`;
for (const n of [1, 2, 3]) fs.writeFileSync(path.join(fake, `test_trio_${n}.js`), asks);
const trio = spawnSync(process.execPath, [path.join(fake, 'run.js'), '--jobs=3', 'trio'], { encoding: 'utf8', timeout: 60000 });
assert.strictEqual(trio.status, 0, trio.stdout + trio.stderr);
assert.deepStrictEqual(fs.readdirSync(deps), ['node_modules']);
console.log('parts des essais : OK');
