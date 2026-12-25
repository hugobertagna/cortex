// Les propriétés d'une note (--- … ---), une seule lecture pour le serveur et la page (public/props.js) : une clé accentuée
// (« échéance », composée ou décomposée) est comprise partout, une liste ne se colle jamais à la clé d'avant, et un texte
// piégé se lit en temps linéaire.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'props-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { Vault, parseFrontmatter } = require(repo + '/lib/vault');
const query = require(repo + '/lib/query');
const tasks = require(repo + '/lib/tasks');

const note = (...lines) => ['---', ...lines, '---', '# Note', ''].join('\n');
const read = (...lines) => parseFrontmatter(note(...lines)).data;
// ce que la page montre en haut d'une note : splitFrontmatter de public/app/markdown.js, tel quel
const src = fs.readFileSync(path.join(repo, 'public/app/markdown.js'), 'utf8');
const split = new Function('CortexProps', /function splitFrontmatter[\s\S]*?\n}\r?\n/.exec(src)[0] + 'return splitFrontmatter;')(fs.existsSync(path.join(repo, 'public/props.js')) ? require(repo + '/public/props.js') : null);
const shown = (...lines) => split(note(...lines)).fm;

const NFC = 'échéance'.normalize('NFC');
const NFD = NFC.normalize('NFD');
assert.notStrictEqual(NFC, NFD);

// ---------- les clés accentuées ----------
for (const k of [NFC, NFD]) {
  assert.deepStrictEqual(read(`${k}: 2027-01-05`), { [NFC]: '2027-01-05' });
  assert.deepStrictEqual(shown(`${k}: 2027-01-05`), [[NFC, '2027-01-05']]);
}
assert.deepStrictEqual(read('type: cours', 'matières:', '- maths', '  - "svt"'), { type: 'cours', 'matières': ['maths', 'svt'] });
assert.deepStrictEqual(shown('type: cours', 'matières:', '- maths', '- svt'), [['type', 'cours'], ['matières', 'maths, svt']]);

// ---------- une ligne qui n'est pas une clé : sa liste n'est à personne ----------
for (const odd of ['"clé": ', 'clé (vieille):', 'du texte', '  a/b:']) {
  assert.deepStrictEqual(read('type: cours', odd, '- maths', '- svt : 2', 'fin: 1'), { type: 'cours', fin: '1' }, odd);
  assert.deepStrictEqual(shown('type: cours', odd, '- maths', '- svt : 2', 'fin: 1'), [['type', 'cours'], ['fin', '1']], odd);
}
// ni une ligne vide, ni un commentaire, ni la suite d'un élément ne coupent une liste
assert.deepStrictEqual(read('tags:', '', '# les miennes', '  - un long', '    élément', '  -', '  - deux'), { tags: ['un long', 'deux'] });

// ---------- comme avant ----------
assert.deepStrictEqual(read('title: "Mon titre"', 'tags: [a, "b", ]', 'x-y.z 2: http://ex.fr:80/a', 'vide:', 'un: a', '- b'),
  { title: 'Mon titre', tags: ['a', 'b'], 'x-y.z 2': 'http://ex.fr:80/a', vide: '', un: ['a', 'b'] });
assert.deepStrictEqual(parseFrontmatter('---\r\na: 1\r\n---\r\ncorps'), { data: { a: '1' }, body: 'corps' });
assert.deepStrictEqual(parseFrontmatter('sans rien'), { data: {}, body: 'sans rien' });
assert.deepStrictEqual(split('sans rien'), { fm: null, body: 'sans rien' });

// ---------- dans le cerveau : une liste automatique et un projet ----------
const root = path.join(base, 'vault');
fs.mkdirSync(path.join(root, 'Projets'), { recursive: true });
fs.writeFileSync(path.join(root, 'Projets/Exposé.md'), note(`${NFD}: 2027-01-05`, 'état: en cours') + '- [ ] Plan\n');
const v = new Vault(root);
v.scan?.();
const n = [...v.notes.values()].find((x) => x.name.normalize('NFC') === 'Exposé');
assert.strictEqual(n.frontmatter[NFC], '2027-01-05');
for (const k of [NFC, NFD]) {
  for (const key of [NFC, NFD]) {
    const pages = [{ ...n, frontmatter: { [key]: '2027-01-05' } }];
    const r = query.run({ lang: 'dataview', source: `LIST WHERE ${k} = date(2027-01-05)`, pages, tasks: [], now: new Date(2026, 11, 8) });
    assert.ok(r.ok, r.message);
    assert.ok(JSON.stringify(r).includes(n.id), 'trouvée, quelle que soit la façon d\'écrire l\'accent');
  }
}
const p = tasks.listProjects(v)[0];
assert.deepStrictEqual([p.due, p.status], ['2027-01-05', 'en cours']);

// ---------- temps linéaire ----------
const N = 100000;
for (const [label, line] of Object.entries({ 'clé sans fin': 'é'.repeat(N), 'accents seuls': '\u0301'.repeat(N), 'espaces': ' '.repeat(N), 'clé puis espaces': 'a:' + ' '.repeat(N) + '\u2028x', 'élément puis espaces': '-' + ' '.repeat(N) + '\u2028x', 'deux-points': ':'.repeat(N) })) {
  const t = process.hrtime.bigint();
  read(line); shown(line);
  const took = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(took < 200, `${label} : ${took.toFixed(0)} ms`);
}
console.log('propriétés d\'une note : OK');
