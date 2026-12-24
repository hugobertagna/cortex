// changelog/ (une nouveauté = un fichier) : bien écrit, réuni dans CHANGELOG.md sans rien perdre, et rien d'oublié dans
// une release : sur GitHub, une branche release/ ou hotfix/ n'a plus de fichier en attente.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { gather, waiting, problem } = require(path.join(repo, 'scripts', 'changelog.js'));

assert.deepStrictEqual(waiting(repo).map(problem).filter(Boolean), []);
if (/^(?:release|hotfix)\//.test(process.env.GITHUB_REF_NAME || '')) assert.deepStrictEqual(waiting(repo).map((f) => f.name), [], 'avant la release : node scripts/changelog.js');

const root = path.join(scratch, 'depot');
const at = (f) => path.join(root, 'changelog', f);
fs.mkdirSync(path.join(root, 'changelog'), { recursive: true });
const start = '# Changelog\n\n## [Non publié]\n\n- **Déjà là.** Oui.\n\n## [1.0.0] - 2026-01-01\n\n- Vieux.\n';
const read = () => fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
fs.writeFileSync(path.join(root, 'CHANGELOG.md'), start);
fs.writeFileSync(at('README.md'), '# mode d\'emploi');
assert.strictEqual(gather(root), 0);
assert.strictEqual(read(), start);

fs.writeFileSync(at('zebre.md'), '\uFEFF- **Zèbre.** Raies.\r\n- **Deux.**\r\n  La suite.\r\n');
fs.writeFileSync(at('abeille.md'), '- **Abeille.** Miel.');
assert.strictEqual(gather(root), 2);
assert.strictEqual(read(), start.replace('- **Déjà', '- **Abeille.** Miel.\n- **Zèbre.** Raies.\n- **Deux.**\n  La suite.\n- **Déjà'));
assert.deepStrictEqual(fs.readdirSync(path.join(root, 'changelog')), ['README.md']);

// juste après une release, la section est vide
fs.writeFileSync(path.join(root, 'CHANGELOG.md'), '# Changelog\n\n## [Non publié]\n\n## [1.0.0] - 2026-01-01\n');
fs.writeFileSync(at('un.md'), '- Un.\n');
gather(root);
assert.strictEqual(read(), '# Changelog\n\n## [Non publié]\n\n- Un.\n\n## [1.0.0] - 2026-01-01\n');

// mal écrit : refusé, et rien n'a bougé
for (const bad of ['', 'Une phrase.', '## [1.1.0]\n- x', '- bien\nmal']) {
  fs.writeFileSync(at('un.md'), bad);
  const before = read();
  assert.throws(() => gather(root), /changelog\/un\.md/, bad);
  assert.strictEqual(read(), before);
  assert.ok(fs.existsSync(at('un.md')));
}
console.log('changelog : OK');
