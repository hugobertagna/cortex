const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Vault } = require(require('./env').args[0] + '/lib/vault');
const { parseQuery } = require(require('./env').args[0] + '/lib/search');

const root = fs.mkdtempSync(path.join(require('./env').args[1], 'sv-'));
const w = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), txt); };
w('Projets/Serveur maison.md', '---\ntags: [homelab, linux]\n---\n# Serveur maison\nJ\'ai installé un Raspberry Pi avec Docker et Nextcloud. Le reverse proxy est Caddy.\nSauvegardes chiffrées.');
w('Projets/Appli mobile.md', '# Appli mobile\nApprendre Flutter. Hébergement de l\'API sur le serveur maison. #idee');
w('Cours/Réseau/TP 3.md', '# TP 3\nConfiguration réseau Docker bridge. #cours/reseau');
w('Journal/2026-11-30.md', 'Réunion : élevé le niveau de sécurité.');
const v = new Vault(root).scan();
const ids = (q, o) => v.search(q, o).map((r) => r.id);

assert.deepStrictEqual(parseQuery('"reverse proxy" -flutter #homelab dossier:projets type:pdf apres:2026-01-01').phrases, ['reverse proxy']);
// accents and case
assert.deepStrictEqual(ids('eleve'), ['Journal/2026-11-30']);
assert.deepStrictEqual(ids('RESEAU').sort(), ['Cours/Réseau/TP 3']);
assert.ok(ids('chiffrees').includes('Projets/Serveur maison'));
// typos
assert.ok(ids('dokcer').includes('Projets/Serveur maison'), 'dokcer -> docker');
assert.ok(ids('nextclod').includes('Projets/Serveur maison'), 'nextclod -> nextcloud');
assert.deepStrictEqual(ids('zzzzzz'), []);
// phrase and exclusion
assert.deepStrictEqual(ids('"reverse proxy"'), ['Projets/Serveur maison']);
assert.deepStrictEqual(ids('"proxy reverse"'), []);
assert.deepStrictEqual(ids('docker -bridge'), ['Projets/Serveur maison']);
// tags (with hierarchy) and exclusion of tags
assert.deepStrictEqual(ids('#cours'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('docker -#cours'), ['Projets/Serveur maison']);
assert.deepStrictEqual(ids('tag:homelab'), ['Projets/Serveur maison']);
// folders, title, type, dates
assert.deepStrictEqual(ids('docker dossier:cours'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('dossier:reseau'), ['Cours/Réseau/TP 3']);
assert.deepStrictEqual(ids('titre:appli'), ['Projets/Appli mobile']);
assert.deepStrictEqual(ids('docker type:pdf'), []);
assert.strictEqual(ids('docker avant:2000-01-01').length, 0);
assert.strictEqual(ids('docker apres:2000-01-01').length, 2);
// ranking: title hit first
assert.strictEqual(ids('serveur')[0], 'Projets/Serveur maison');
// old option still works (AI tool, MCP)
assert.deepStrictEqual(ids('docker', { folder: 'Cours/' }), ['Cours/Réseau/TP 3']);
// snippets: original text with accents, highlight ranges point at the right words
const r = v.search('chiffrees caddy', { withHits: true })[0];
for (const h of r.hits) for (const [a, b] of h.ranges) assert.ok(/^(chiffrées|caddy)$/i.test(h.text.slice(a, b)), h.text.slice(a, b));
assert.ok(r.snippets.join(' ').includes('Caddy') && r.snippets.join(' ').includes('chiffrées'));
// URL-like tokens are text, not operators
assert.doesNotThrow(() => v.search('https://example.com'));
// regression: text that arrives later on the same note (PDF / document extraction) is searchable
const late = v.notes.get('Projets/Appli mobile');
assert.deepStrictEqual(ids('kangourou'), []); // caches the note's index
late.content += ' kangourou'; v._ver++;
assert.deepStrictEqual(ids('kangourou'), ['Projets/Appli mobile']);

// ---------- the assistant's search: one word too many no longer gives nothing ----------
const { looseSearch } = require(require('./env').args[0] + '/lib/search');
const loose = (q, o) => looseSearch(v, q, o).map((r) => (r.partial ? `${r.id} ~${r.missing.join(',')}` : r.id));
// the exact search finds nothing: the notes with the most words, marked partial, with what they lack
assert.deepStrictEqual(ids('docker nextcloud résumé'), []);
assert.deepStrictEqual(loose('docker nextcloud résumé'), ['Projets/Serveur maison ~resume', 'Cours/Réseau/TP 3 ~nextcloud,resume']);
// the words that say nothing (le, de, mon…) are neither counted nor reported as missing
assert.deepStrictEqual(loose('le résumé de mon docker nextcloud'), ['Projets/Serveur maison ~resume', 'Cours/Réseau/TP 3 ~resume,nextcloud']);
// enough exact results: nothing added. A single word: nothing to relax
w('A.md', 'docker un'); w('B.md', 'docker deux'); w('C.md', 'docker trois kiwi');
v.scan();
assert.ok(loose('docker').every((x) => !x.includes('~')) && loose('docker').length >= 3);
assert.deepStrictEqual(loose('zzzzzz'), []);
assert.deepStrictEqual(loose('zzzzzz yyyyyy'), [], 'no word found anywhere: still nothing');
// exact results first, never twice; the filters of the query still hold for the partial ones
const three = loose('docker kiwi caddy');
assert.deepStrictEqual(three.slice(0, 2).sort(), ['C ~caddy', 'Projets/Serveur maison ~kiwi'], 'the notes with the most words first');
assert.deepStrictEqual(three.slice(2).sort(), ['A ~kiwi,caddy', 'B ~kiwi,caddy', 'Cours/Réseau/TP 3 ~kiwi,caddy']);
const two = loose('docker kiwi');
assert.strictEqual(two[0], 'C', 'the exact result first');
assert.deepStrictEqual(two.slice(1).sort(), ['A ~kiwi', 'B ~kiwi', 'Cours/Réseau/TP 3 ~kiwi', 'Projets/Serveur maison ~kiwi']);
assert.deepStrictEqual(loose('docker kiwi caddy -bridge dossier:projets'), ['Projets/Serveur maison ~kiwi']);
assert.deepStrictEqual(loose('docker kiwi caddy', { folder: 'Cours' }), ['Cours/Réseau/TP 3 ~kiwi,caddy']);
assert.deepStrictEqual(loose('#homelab flutter caddy'), ['Projets/Serveur maison ~flutter']);
// the plain search is unchanged: every word, no `missing`
assert.ok(!('missing' in v.search('docker')[0]));
// both engines use it and tell the model what a partial result is
const read = (f) => fs.readFileSync(path.join(require('./env').args[0], f), 'utf8');
for (const f of ['lib/ai.js', 'mcp.js']) { assert.match(read(f), /looseSearch\(vault/); assert.match(read(f), /partial: true/); }
console.log('search tests OK');
