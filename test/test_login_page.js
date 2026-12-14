// La page de connexion d'un autre appareil (public/login.html + login.js) : identifiant et mot de passe, puis le second
// facteur (clé d'accès, code à 6 chiffres, code de récupération), et la proposition d'ajouter une clé d'accès.
// Vérifié sur le texte des fichiers (pas de navigateur dans les tests) et par les fonctions base64url du script.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const env = require('./env');
const [repo] = env.args;
const html = fs.readFileSync(path.join(repo, 'public', 'login.html'), 'utf8');
const js = fs.readFileSync(path.join(repo, 'public', 'login.js'), 'utf8');

assert.match(html, /id="user"[^>]*autocomplete="username"/, 'champ identifiant');
assert.match(html, /id="pw"[^>]*autocomplete="current-password"/, 'champ mot de passe');
assert.match(html, /id="second"[^>]*hidden/, 'étape 2 cachée au départ');
assert.match(html, /id="code"[^>]*autocomplete="one-time-code"/, 'code à 6 chiffres');
assert.match(html, /id="usekey"/, 'bouton clé d\'accès');
assert.match(html, /id="addkey"[^>]*hidden/, 'proposition d\'ajouter une clé');
assert.ok(!/<script>(?!<\/script>)/.test(html.replace(/<script src="[^"]+"><\/script>/g, '')), 'aucun script dans la page (CSP)');
for (const route of ['/api/auth/login', '/api/auth/second', '/api/remote/passkey/options', '/api/remote/passkey']) assert.ok(js.includes(`'${route}'`), route);
assert.ok(js.includes('navigator.credentials.get') && js.includes('navigator.credentials.create'));

// les conversions base64url <-> octets du script
const sandbox = { document: { getElementById: () => ({ addEventListener() {}, hidden: true }) }, navigator: {}, location: {}, fetch() {}, TextEncoder, Uint8Array, btoa: (s) => Buffer.from(s, 'binary').toString('base64'), atob: (s) => Buffer.from(s, 'base64').toString('binary') };
vm.createContext(sandbox);
vm.runInContext(js + '\nthis.__t = { toB64u, fromB64u };', sandbox);
const bytes = Uint8Array.from([0, 1, 250, 255, 62, 63]);
const enc = sandbox.__t.toB64u(bytes.buffer);
assert.strictEqual(enc, Buffer.from(bytes).toString('base64url'));
assert.deepStrictEqual(Array.from(new Uint8Array(sandbox.__t.fromB64u(enc))), Array.from(bytes));
console.log('login page: OK');
