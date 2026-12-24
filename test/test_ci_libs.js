// scripts/ci-chromium-libs.sh (test.yml, Linux) : un miroir trop lent est coupé, un autre essayé, et rien n'est jamais
// sauté. Faux npx, sudo et apt-get : rien ne s'installe, aucun réseau.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;

const yml = fs.readFileSync(path.join(repo, '.github', 'workflows', 'test.yml'), 'utf8');
assert.strictEqual(yml.match(/bash scripts\/ci-chromium-libs\.sh/g).length, 2, 'avec ou sans Chromium en cache');
assert.ok(!/install-deps|--with-deps/.test(yml), "aucune installation sans limite n'est écrite à côté");
if (process.platform !== 'linux') { console.log('ci libs: OK (le script lui-même : sur Linux)'); return; }

// scene: how each call of apt-get goes, in order: 'ok', 'slow' (never ends by itself), 'fail'
let n = 0;
function play(scene, missing = ['fonts-unifont', 'libpango-1.0-0']) {
  const dir = path.join(scratch, 'libs-' + (n += 1));
  fs.mkdirSync(dir);
  const at = (f) => path.join(dir, f);
  fs.writeFileSync(at('mirrors'), 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\n');
  const bin = (name, text) => fs.writeFileSync(at(name), '#!/usr/bin/env bash\n' + text, { mode: 0o755 });
  const list = missing.length ? `echo "Missing system dependencies (${missing.length}):"; printf '  %s\\n' ${missing.join(' ')}; exit 1` : 'echo "All system dependencies are installed."';
  bin('npx', `echo "npx $*" >> '${at('log')}'\ncase "$*" in *--dry-run*) ${list};; esac\n`);
  bin('sudo', 'exec "$@"\n');
  bin('apt-get', `echo "apt-get $*" >> '${at('log')}'\n[ "$1" = update ] && exit 0\nread -r how < '${at('scene')}'; sed -i 1d '${at('scene')}'\ncase "$how" in slow) exec sleep 60;; fail) exit 100;; esac\n`);
  fs.writeFileSync(at('scene'), scene.join('\n') + '\n');
  const t0 = Date.now();
  const r = spawnSync('bash', [path.join(repo, 'scripts', 'ci-chromium-libs.sh')], { encoding: 'utf8', timeout: 40000,
    env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, CORTEX_APT_FIRST: '1', CORTEX_APT_SECOND: '1', CORTEX_APT_MIRRORS: at('mirrors') } });
  const log = fs.readFileSync(at('log'), 'utf8').trim().split('\n').filter((l) => !/--dry-run|apt-get update/.test(l));
  return { status: r.status, log, ms: Date.now() - t0, mirrors: fs.readFileSync(at('mirrors'), 'utf8') };
}
const GET = 'apt-get install -y --no-install-recommends --download-only fonts-unifont libpango-1.0-0';
const PUT = 'apt-get install -y --no-install-recommends --no-download fonts-unifont libpango-1.0-0';
const LAST = 'npx playwright install-deps chromium';

let r = play(['ok', 'ok']);
assert.deepStrictEqual([r.status, r.log], [0, [GET, PUT]], 'miroir normal : un téléchargement, une installation');
assert.match(r.mirrors, /azure/);
r = play(['slow', 'ok', 'ok']);
assert.deepStrictEqual([r.status, r.log], [0, [GET, GET, PUT]], 'miroir trop lent : coupé, puis un autre');
assert.ok(r.ms < 20000, `coupé à temps (${r.ms} ms)`);
assert.doesNotMatch(r.mirrors, /azure/, 'le miroir lent ne sert plus');
assert.match(r.mirrors, /archive\.ubuntu\.com/);
r = play(['fail', 'slow']);
assert.deepStrictEqual([r.status, r.log], [0, [GET, GET, LAST]], 'les deux ont échoué : la commande de Playwright, sans limite');
r = play(['ok', 'fail']);
assert.deepStrictEqual([r.status, r.log], [0, [GET, PUT, LAST]], 'une installation refusée non plus ne se tait pas');
r = play([], []);
assert.deepStrictEqual([r.status, r.log], [0, []], 'tout est déjà là');
console.log('ci libs: OK');
