// File names given from outside (a mail's attachment, a pasted picture, a file put back from the trash, an archive):
// never a device name of Windows (CON.pdf), never a dot or a space at the end, never an invisible mark that turns the
// name around (U+202E). lib/names.js, used by lib/mail.js, lib/vault.js and lib/zip-extract.js.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'names-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { winSafeName, winNameProblem } = require(repo + '/lib/names');

// ---------- the rule ----------
const RLO = '\u202e';
for (const [given, safe] of [
  ['CON.pdf', '_CON.pdf'], ['con', '_con'], ['Nul.tar.gz', '_Nul.tar.gz'], ['COM1.docx', '_COM1.docx'], ['lpt9', '_lpt9'], ['AUX', '_AUX'],
  ['facture' + RLO + 'fdp.exe', 'facturefdp.exe'], ['a\u2066b\u2069c.pdf', 'abc.pdf'], ['ligne\r\n2.txt', 'ligne 2.txt'], ['tab\there.md', 'tab here.md'],
  ['rapport. . ', 'rapport'], ['notes.md.', 'notes.md'], ['a:b?c*.pdf', 'a_b_c_.pdf'], ['', 'fichier'], ['...', 'fichier'], [' CON .pdf', '_CON .pdf'],
  ['Console.pdf', 'Console.pdf'], ['COM10.pdf', 'COM10.pdf'], ['Compte rendu.docx', 'Compte rendu.docx'], ['été 2026.pdf', 'été 2026.pdf'],
]) {
  assert.strictEqual(winSafeName(given), safe, JSON.stringify(given));
  assert.strictEqual(winNameProblem(winSafeName(given)), null, 'safe once made safe: ' + JSON.stringify(given));
}
assert.ok(winNameProblem('CON.pdf') && winNameProblem('x' + RLO + 'y') && winNameProblem('a.') && winNameProblem('a\u0007'));
assert.strictEqual(winNameProblem('Bulletin.pdf'), null);
assert.strictEqual(winSafeName('x'.repeat(300) + '.pdf').length, 200);
assert.ok(winSafeName('x'.repeat(300) + '.pdf').endsWith('.pdf'));

// ---------- a mail's attachment ----------
const { fileName } = require(repo + '/lib/mail');
assert.strictEqual(fileName('CON.pdf', 'application/pdf'), '_CON.pdf');
assert.strictEqual(fileName('=?UTF-8?B?' + Buffer.from('devis' + RLO + 'fdp.exe').toString('base64') + '?=', 'application/pdf'), 'devisfdp.exe');
assert.strictEqual(fileName('Convocation.pdf', 'application/pdf'), 'Convocation.pdf');
assert.strictEqual(fileName('', 'application/pdf'), 'pièce jointe.pdf');

// ---------- the folder of notes: a pasted picture, a file put back from the trash ----------
const root = path.join(base, 'vault');
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(path.join(root, 'aux.md'), '# aux\n');
fs.writeFileSync(path.join(root, 'Bon.md'), '# Bon\n');
const { Vault } = require(repo + '/lib/vault');
const v = new Vault(root).scan();
assert.strictEqual(v.saveAsset('CON.png', Buffer.from('png')), '_assets/_CON.png');
assert.strictEqual(v.saveAsset('photo' + RLO + 'gnp.png', Buffer.from('png')), '_assets/photo_gnp.png');
// « aux.md » (made on another system) goes back under a name Windows takes
const r = v.remove('aux');
const back = v.restore(r.key);
assert.strictEqual(back.id, '_aux');
assert.ok(fs.existsSync(path.join(root, '_aux.md')));
// a .trash.json that says « CON.md » or a name turned around: put back at the top, under a safe name
const r2 = v.remove('Bon');
const meta = path.join(root, '.trash', r2.key + '.trash.json');
fs.writeFileSync(meta, JSON.stringify({ rel: 'Dossier/x' + RLO + 'dm.exe', deleted: Date.now() }));
assert.strictEqual(v.restore(r2.key).id, 'Bon');
const r3 = v.remove('Bon');
fs.writeFileSync(path.join(root, '.trash', r3.key + '.trash.json'), JSON.stringify({ rel: 'CON/Bon.md', deleted: Date.now() }));
assert.strictEqual(v.restore(r3.key).id, 'Bon', 'not in a folder named CON');

// ---------- an archive (the ONLYOFFICE editor): a device name is refused ----------
const { safeTarget } = require(repo + '/lib/zip-extract');
assert.strictEqual(safeTarget(base, 'web/CON.js'), null);
assert.strictEqual(safeTarget(base, 'web/a' + RLO + 'b.js'), null);
assert.ok(safeTarget(base, 'web/app.js'));

console.log('noms de fichiers sûrs OK');
