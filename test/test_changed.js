// npm test -- --changed (test/changed.js) : les suites qu'un changement touche, plutôt trop que pas assez, et celles
// laissées à GitHub toujours dites. Un petit dépôt inventé pour les règles, puis de vrais fichiers de Cortex.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;
const { touched, changedFiles, opensPage, readsText, read } = require('./changed');

// ---------- les règles ----------
const own = path.join(scratch, 'petit');
const put = (rel, text) => { const f = path.join(own, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put('lib/soupe.js', "module.exports = require('./sel');");
put('lib/sel.js', '');
put('lib/seul.js', '');
put('lib/partout.js', '');
put('public/app/ecran.js', '');
put('test/env.js', '');
put('test/browser.js', '');
put('test/fakes/four.js', "require('../browser');");
put('test/test_soupe.js', "require('../lib/soupe');");
put('test/test_plat.js', "path.join(repo, 'lib', 'soupe');");
put('test/test_soupente.js', "require('../lib/soupente');");
put('test/test_ecran.js', "require('./fakes/four'); // public/app/ecran.js");
put('test/test_dossier.js', "fs.readdirSync(path.join(repo, 'lib')).length;");
put('test/test_page_lue.js', "require('./env').pageText();");
put('test/test_dit.js', '');
put('test/test_partout.js', "require('../lib/partout');");
put('test/test_mot.js', "const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8'); assert.match(read('lib/partout.js'), /mot/);");
for (let i = 0; i < 40; i++) put(`test/test_n${i}.js`, "require('../lib/partout');");
put('CLAUDE.md', '- `lib/seul.js` : rien ne le nomme. Testé par `test_dit`.\n- autre ligne, `test_n1`.\n');
const pick = (files, seconds) => { const t = touched(files, own, undefined, seconds); return { ...t, names: [...t.run.keys()] }; };
const has = (files, ...names) => { const got = pick(files).names.sort(); assert.deepStrictEqual(got, names.sort(), files.join(' ')); };

has(['lib/soupe.js'], 'soupe', 'plat', 'dossier');                 // nommé par require ou par path.join ; « soupente » non
has(['lib/sel.js'], 'soupe', 'plat', 'dossier');                   // aucune suite ne le nomme : celles de ce qui le charge
has(['lib/seul.js'], 'dit', 'dossier');                            // la ligne de CLAUDE.md
has(['lib/neuf.js'], 'dossier');                                   // un fichier retiré ou neuf : les suites qui lisent le dossier
has(['public/app/ecran.js'], 'ecran', 'page_lue');
has(['test/fakes/four.js'], 'ecran');                              // une aide des essais
has(['test/test_dit.js'], 'dit');
has(['docs/x.md']);
const common = pick(['lib/partout.js']);
assert.deepStrictEqual(common.common, ['lib/partout.js']);
assert.deepStrictEqual(common.names.sort(), ['dossier', 'mot', 'partout'], 'un fichier de tout le monde : les plus proches, et celles qui en lisent les mots');
assert.ok(common.left.includes('n1') && common.left.length + common.names.length === 49, 'toutes les autres sont dites');
// les courtes d'abord, puis la plus proche du changement
const order = pick(['test/test_ecran.js', 'lib/soupe.js'], (n) => ({ ecran: 60, soupe: 50 }[n] || 1)).names;
assert.deepStrictEqual(order.slice(-2), ['ecran', 'soupe']);
const world = read(own);
assert.deepStrictEqual(['ecran', 'soupe'].map((n) => opensPage(n, world)), [true, false], 'Chromium, même par une aide');

// ---------- les fichiers changés : enregistrés, pas encore, et nouveaux ; rien de ce que develop a fait depuis ----------
const git = (...a) => execFileSync('git', ['-c', 'user.name=essai', '-c', 'user.email=essai@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: own, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q', '-b', 'develop'); git('add', '-A'); git('commit', '-qm', 'départ');
git('switch', '-qc', 'sujet');
put('lib/sel.js', '// a'); git('commit', '-qam', 'a');
put('lib/soupe.js', '// b'); put('lib/été.js', '');
git('switch', '-q', '--detach', 'develop'); put('lib/seul.js', '// develop avance'); git('commit', '-qm', 'autre', 'lib/seul.js'); git('branch', '-qf', 'develop', 'HEAD'); git('switch', '-q', 'sujet');
assert.deepStrictEqual(changedFiles(own, 'develop'), ['lib/sel.js', 'lib/soupe.js', 'lib/été.js']);

// ---------- le vrai Cortex ----------
const real = read(repo);
const sure = (file, ...names) => { const { run } = touched([file], repo, real); for (const n of names) assert.ok(run.has(n), `${file} → ${n}`); };
sure('lib/groups.js', 'groups', 'groups_page');
sure('public/groups-view.js', 'groups_page', 'interface');
sure('lib/nouveau.js', 'replace_file');
sure('lib/routes/nouveau.js', 'routes');
assert.ok(opensPage('money_page', real), 'par test/fakes/money-page.js');
const every = Object.keys(real.text).filter((f) => /^test\/test_/.test(f)).length;
for (const f of ['server.js', 'lib/vault.js', 'test/env.js']) assert.ok(touched([f], repo, real).run.size < every / 3, `${f} ne lance pas presque tout`);

for (const [suite, file, want] of [["fs.readFileSync(path.join(repo, 'lib', 'ai.js'))", 'lib/ai.js', true], ["const t = read('lib/ai.js'); fs.readFileSync(f)", 'lib/ai.js', true], ["read('lib/routes/ai.js'); fs.readFileSync(f)", 'lib/ai.js', false],
  ["require('../lib/ai.js'); fs.readFileSync(f)", 'lib/ai.js', false], ["spawn(node, [path.join(repo, 'server.js')]); fs.readFileSync(f)", 'server.js', false], ["// read('lib/ai.js')\nfs.readFileSync(f)", 'lib/ai.js', false]]) assert.strictEqual(readsText(suite, file), want, suite);
// les rouges du 24 décembre, vus seulement sur GitHub : des mots du code comparés, dans des fichiers de tout le monde
sure('mcp.js', 'note_card');
const readers = (file) => Object.keys(real.text).map((f) => /^test\/test_(\w+)\.js$/.exec(f)?.[1]).filter((n) => n && !opensPage(n, real) && readsText(real.text[`test/test_${n}.js`], file));
assert.ok(readers('lib/ai.js').length, 'lib/ai.js est lu comme du texte par des suites');
for (const f of ['mcp.js', 'lib/ai.js', 'lib/ai-claude.js', 'lib/direct-run.js', 'lib/routes/actions.js', 'lib/routes/ai.js']) sure(f, ...readers(f));

// ---------- la commande ----------
const run = (...a) => spawnSync(process.execPath, [path.join(repo, 'test', 'run.js'), '--list', ...a], { encoding: 'utf8' });
let r = run('--changed=HEAD', '--minutes=0');
assert.strictEqual(r.status, 2);
r = run('--changed=aucune-branche-de-ce-nom');
assert.strictEqual(r.status, 2);
assert.match(r.stderr, /Impossible de comparer avec aucune-branche-de-ce-nom/);
r = run('--changed=HEAD');
assert.strictEqual(r.status, 0, r.stderr);
assert.match(r.stderr, /GitHub passe les \d+ suites à chaque envoi/);
console.log('suites touchées par un changement : OK');
