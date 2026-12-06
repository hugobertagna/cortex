// Ce que l'assistant sait dire d'un cloud qui n'est pas branché (Google Drive demandé alors que seul
// Gmail est connecté), avec les mots de l'écran, et sans proposer la recherche par le sens quand
// l'utilisateur l'a laissée désactivée. Les deux moteurs (clé API, compte Claude) ont les mêmes consignes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;

process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-not-a-real-key';
const api = require(path.join(repo, 'lib', 'ai'));
const claude = require(path.join(repo, 'lib', 'ai-claude'));

for (const [name, sys] of [['clé API', api.SYSTEM], ['compte Claude', claude.SYSTEM]]) {
  assert.ok(typeof sys === 'string' && sys.length > 500, name + ' : consignes présentes');
  assert.ok(!/sources? montées?/i.test(sys), name + ' : plus de « source montée »');
  assert.ok(!/\bun (autre )?vault\b/i.test(sys), name + ' : plus de « vault » pour désigner le dossier de notes');
  assert.match(sys, /dossiers branchés/, name + ' : parle de dossiers branchés');
  assert.match(sys, /Google Drive pour ordinateur/, name + ' : dit comment synchroniser un Drive');
  assert.match(sys, /« Brancher un dossier »/, name + ' : nomme le bouton de Cortex');
  assert.match(sys, /jamais les fichiers du Drive/, name + ' : un compte de mail ne donne pas le Drive');
  assert.match(sys, /dis « dossier de notes » \(jamais « vault »\) et « dossier branché » \(jamais « source » ni « volume »\)/, name + ' : vocabulaire de l\'écran');
}

// le bouton nommé par les consignes existe bien dans la page
const app = fs.readFileSync(path.join(repo, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
assert.ok(/Brancher un dossier/.test(app + html), 'la page a bien « Brancher un dossier »');
// la fenêtre des dossiers branchés explique un cloud absent
assert.match(app, /function volCloudHelp\(list\)/);
assert.match(app, /n'est pas dans la liste \?/);
assert.match(app, /pas les fichiers du Drive/);
assert.ok(!/Recherche de tes volumes/.test(app), '« volume » ne s\'affiche plus pendant la recherche');

// compte Claude : l'outil de recherche par le sens n'est proposé que si elle est activée
const arg = (args, flag) => args[args.indexOf(flag) + 1];
const tool = 'mcp__cortex__search_by_meaning';
const base = { root: __dirname, mounts: [] };
const on = claude.buildArgs({ vault: { ...base, semantic: { enabled: true } }, chatId: 'c' });
assert.ok(arg(on, '--allowedTools').split(',').includes(tool), 'activée : l\'outil est proposé');
assert.ok(!arg(on, '--disallowedTools').split(',').includes(tool));
assert.ok(!/recherche par le sens est désactivée/.test(arg(on, '--system-prompt')));
const none = claude.buildArgs({ vault: base, chatId: 'c' });
assert.ok(arg(none, '--allowedTools').split(',').includes(tool), 'état inconnu : rien ne change');
const off = claude.buildArgs({ vault: { ...base, semantic: { enabled: false } }, chatId: 'c' });
assert.ok(!arg(off, '--allowedTools').split(',').includes(tool), 'désactivée : l\'outil n\'est plus proposé');
assert.ok(arg(off, '--disallowedTools').split(',').includes(tool), 'désactivée : l\'outil est refusé');
assert.ok(arg(off, '--allowedTools').split(',').includes('mcp__cortex__search_notes'), 'la recherche par mots reste');
assert.match(arg(off, '--system-prompt'), /recherche par le sens est désactivée/, 'désactivée : les consignes le disent');

console.log('assistant words OK');
