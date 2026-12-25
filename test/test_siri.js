// « Dis Siri, Cortex » : le raccourci iPhone ouvre /m.html?dicter=1 ; la page du téléphone démarre alors la dictée
// une seule fois (le paramètre est retiré de l'adresse : un rechargement ne la relance pas), dans une conversation
// neuve, et dit de toucher le micro si le navigateur refuse de l'ouvrir sans geste.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo] = require('./env').args;
const js = require('./env').phoneText();
const block = js.slice(js.indexOf('// « Dis Siri, Cortex »'));
assert.ok(js.includes('// « Dis Siri, Cortex »'), 'le bloc existe');
assert.match(block, /new URLSearchParams\(location\.search\)\.get\('dicter'\) === '1'/);
assert.match(block, /history\.replaceState\([^)]*location\.pathname/);
assert.match(block, /startMic\(\)/);
assert.match(block, /Touche le micro pour parler/);
const manual = fs.readFileSync(path.join(repo, 'docs', 'MANUEL.md'), 'utf8');
assert.ok(manual.includes('/m.html?dicter=1'), 'le raccourci est documenté');
console.log('siri: OK');
