// Un seul essai lourd à la fois sur ce PC (test/turn.js) : deux programmes ne l'ont jamais ensemble, celui qui attend sait
// qui il attend, et un programme tué net le rend tout de suite. Sous un nom à part : jamais le vrai tour de ce PC.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;

const TURN = JSON.stringify(path.join(repo, 'test', 'turn.js'));
const base = { ...process.env, CORTEX_TEST_TURN_NAME: 'cortex-essai-' + process.pid };
delete base.CI; delete base.CORTEX_TEST_TURN;
const log = path.join(scratch, 'turn.log');
fs.writeFileSync(log, '');

// a program of its own; what it writes, and a promise of its end
function program(code, env = {}) {
  const child = spawn(process.execPath, ['-e', `const { take, keep } = require(${TURN}); const fs = require('fs'); const note = (t) => fs.appendFileSync(${JSON.stringify(log)}, t + '\\n'); (async () => { ${code} })();`], { env: { ...base, ...env } });
  const p = { child, out: '', err: '' };
  child.stdout.on('data', (d) => { p.out += d; });
  child.stderr.on('data', (d) => { p.err += d; });
  p.end = new Promise((r) => { child.on('close', r); });
  return p;
}
async function until(what, why) {
  for (const t0 = Date.now(); !what();) { assert.ok(Date.now() - t0 < 20000, why); await new Promise((r) => { setTimeout(r, 10); }); }
}
const HOLD = "await take('le premier'); console.log('pris'); setInterval(() => {}, 1000);";

(async () => {
  // four programs, three turns each: never two inside at once, and nobody is forgotten
  const four = ['a', 'b', 'c', 'd'].map((n) => program(`for (let i = 0; i < 3; i++) { const release = await take('${n}'); note('+${n}'); await new Promise((r) => setTimeout(r, 30)); note('-${n}'); await release(); }`));
  await Promise.all(four.map((p) => p.end));
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 24, four.map((p) => p.err).join(''));
  for (let i = 0; i < 24; i += 2) assert.deepStrictEqual([lines[i][0], lines[i + 1]], ['+', '-' + lines[i].slice(1)], `deux à la fois : ${lines.join(' ')}`);

  // killed on the spot, without a word: the next one has it at once
  const first = program(HOLD);
  await until(() => /pris/.test(first.out), 'le premier a son tour');
  const next = program("const release = await take('le second'); console.log('à moi'); await release();");
  await until(() => /le second attend son tour : le premier, programme \d+/.test(next.err), 'il dit qui il attend');
  assert.strictEqual(next.out, '', "il n'est pas passé devant");
  first.child.kill('SIGKILL');
  const t0 = Date.now();
  await next.end;
  assert.match(next.out, /à moi/);
  assert.ok(Date.now() - t0 < 5000, `rendu tout de suite (${Date.now() - t0} ms)`);

  // someone who never gives it back: the suite runs anyway, and says so
  const stuck = program(HOLD);
  await until(() => /pris/.test(stuck.out), 'tour pris');
  const anyway = program("await take('pressé'); console.log('parti');", { CORTEX_TEST_TURN_MS: '300' });
  await anyway.end;
  assert.match(anyway.out, /parti/);
  assert.match(anyway.err, /pressé : pas de tour après 0 s, l'essai part quand même/);
  // a suite launched by a program that has the turn never waits for its own parent, nor on GitHub
  for (const env of [{ CORTEX_TEST_TURN: 'held' }, { CI: 'true' }]) {
    const p = program("await keep(); console.log('sans attendre');", env);
    await p.end;
    assert.strictEqual(p.out.trim() + p.err, 'sans attendre');
  }
  stuck.child.kill('SIGKILL');
  await stuck.end;
  // kept until the program ends, given to the programs it starts, and it does not keep it alive
  const alone = program('await keep(); await keep(); console.log(process.env.CORTEX_TEST_TURN);');
  assert.strictEqual(await alone.end, 0);
  assert.strictEqual(alone.out.trim(), 'held');
  // even with someone waiting behind: the one that has finished ends by itself, else each would wait for the other
  const done = program("await keep(); console.log('pris'); await new Promise((r) => setTimeout(r, 1500));");
  await until(() => /pris/.test(done.out), 'tour pris');
  const behind = program("await take('derrière'); console.log('enfin');");
  await until(() => /derrière attend son tour/.test(behind.err), 'il attend');
  try { await until(() => /enfin/.test(behind.out), 'le premier a fini mais garde son tour'); } finally { if (!behind.out) for (const p of [behind, done]) p.child.kill('SIGKILL'); }
  assert.strictEqual(await done.end, 0);
  await behind.end;
  assert.match(fs.readFileSync(path.join(repo, 'test', 'browser.js'), 'utf8'), /await require\('\.\/turn'\)\.keep\(\);/, 'Chromium passe par le tour');
  console.log('tour des essais lourds : OK');
})().catch((e) => { console.error(e); process.exit(1); });
