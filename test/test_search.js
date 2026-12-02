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
console.log('search tests OK');
