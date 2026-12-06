// The application never takes its own source code for the notes folder (lib/app-vault.js).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { isCortexSource, defaultVault, startVault } = require(repo + '/lib/app-vault');

const base = path.join(scratch, 'app-vault');
fs.rmSync(base, { recursive: true, force: true });
const mk = (...p) => { const d = path.join(base, ...p); fs.mkdirSync(d, { recursive: true }); return d; };

// the repository itself is recognised, a notes folder is not
assert.strictEqual(isCortexSource(repo), true, 'le dépôt est reconnu comme le code de Cortex');
const notes = mk('pc1', 'Documents', 'Cortex');
fs.writeFileSync(path.join(notes, 'Accueil.md'), '# Accueil\n');
assert.strictEqual(isCortexSource(notes), false);
assert.strictEqual(isCortexSource(path.join(base, 'absent')), false);

// a notes folder that merely holds a package.json (a project of the user) stays a notes folder
const project = mk('pc1', 'Documents', 'Projet');
fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'mon-site' }));
assert.strictEqual(isCortexSource(project), false);
fs.writeFileSync(path.join(project, 'package.json'), '{ pas du json');
assert.strictEqual(isCortexSource(project), false);
// the name alone is not enough: the code files must be there
fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'cortex' }));
assert.strictEqual(isCortexSource(project), false);

// PC 1: Documents\Cortex is a notes folder
const docs1 = path.join(base, 'pc1', 'Documents');
assert.strictEqual(defaultVault(docs1), path.join(docs1, 'Cortex'));
assert.strictEqual(startVault(undefined, docs1), path.join(docs1, 'Cortex'));

// PC 2: the code was cloned in Documents\Cortex
const docs2 = mk('pc2', 'Documents');
const clone = mk('pc2', 'Documents', 'Cortex');
fs.writeFileSync(path.join(clone, 'package.json'), JSON.stringify({ name: 'cortex', version: '1.0.0' }));
fs.writeFileSync(path.join(clone, 'server.js'), '');
fs.mkdirSync(path.join(clone, 'electron'));
fs.writeFileSync(path.join(clone, 'electron', 'main.js'), '');
assert.strictEqual(isCortexSource(clone), true);
assert.strictEqual(defaultVault(docs2), path.join(docs2, 'Cortex Vault'), 'le dossier par défaut évite le code');
assert.strictEqual(startVault(undefined, docs2), path.join(docs2, 'Cortex Vault'));
// a configuration left by an earlier version that had opened the code: ignored
assert.strictEqual(startVault(clone, docs2), path.join(docs2, 'Cortex Vault'));
// the user's own choice is kept
const mine = mk('pc2', 'Mes notes');
assert.strictEqual(startVault(mine, docs2), mine);
assert.strictEqual(startVault(path.join(base, 'pas encore créé'), docs2), path.join(base, 'pas encore créé'));

console.log('app vault: OK');
