// L'historique d'un fichier Word : la version écrite en dernier est toujours la plus récente, même quand
// deux versions tombent dans la même milliseconde (PC rapide) ou qu'une horloge de fichier est en avance.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');

const root = fs.mkdtempSync(path.join(scratch, 'ho-'));
const file = path.join(root, 'Contrat.docx');
const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
fs.writeFileSync(file, orig);
const v = new Vault(root).scan();
const h = v.history;

assert.strictEqual(h.snapshotFile('Contrat.docx', file, { reason: 'open' }), true);
// la première version a une date de fichier en avance (même instant, ou horloge décalée)
const first = h.list('Contrat.docx')[0];
const firstPath = h.getFilePath('Contrat.docx', first.ts);
const ahead = new Date(Date.now() + 5000);
fs.utimesSync(firstPath, ahead, ahead);

fs.writeFileSync(file, Buffer.concat([orig, Buffer.from('#2')]));
assert.strictEqual(h.snapshotFile('Contrat.docx', file, { reason: 'external' }), true);
const l = h.list('Contrat.docx');
assert.deepStrictEqual(l.map((x) => x.reason), ['external', 'open'], 'la dernière écrite passe devant');

console.log('history order: OK');
