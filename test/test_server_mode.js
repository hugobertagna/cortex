// Le mode serveur (CORTEX_SERVER=1, Cortex sur la VM Linux) : ce qui n'a de sens que sur un PC Windows (terminal,
// disques et dossiers de ce PC, éditeur ONLYOFFICE, mise à jour de Claude Code) répond 404 à tout le monde, même avec
// le secret local ; le reste de Cortex marche comme d'habitude.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'server-mode-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { SERVER_OFF, serverOff } = require(repo + '/server');

const vaultDir = path.join(base, 'vault');
fs.mkdirSync(vaultDir, { recursive: true });
fs.writeFileSync(path.join(vaultDir, 'Idées.md'), '# Idées\n');

(async () => {
  // la liste elle-même
  assert.ok(serverOff('/api/term/start', 'POST'), 'terminal');
  assert.ok(serverOff('/api/places', 'GET') && serverOff('/api/places/scan', 'POST'), 'disques');
  assert.ok(serverOff('/api/mounts', 'POST') && serverOff('/api/mounts', 'DELETE'), 'brancher un dossier');
  assert.ok(!serverOff('/api/mounts', 'GET'), 'la liste des dossiers branchés reste lisible');
  assert.ok(serverOff('/api/onlyoffice/install', 'POST'), 'ONLYOFFICE');
  assert.ok(serverOff('/api/ai/update', 'POST'), 'mise à jour de Claude Code');
  assert.ok(!serverOff('/api/notes', 'GET'), 'les notes restent');
  assert.ok(Array.isArray(SERVER_OFF) && SERVER_OFF.length >= 6);

  const one = async (server) => {
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, server });
    const origin = `http://127.0.0.1:${srv.port}`;
    const post = (p) => fetch(origin + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: '{}' });
    try {
      return {
        term: (await post('/api/term/start')).status,
        places: (await fetch(origin + '/api/places')).status,
        notes: (await fetch(origin + '/api/notes')).status,
        body: server ? await (await post('/api/term/start')).json() : null,
      };
    } finally { srv.close(); srv.server.closeAllConnections?.(); }
  };
  const on = await one(true);
  assert.strictEqual(on.term, 404, 'terminal coupé en mode serveur');
  assert.strictEqual(on.places, 404, 'disques coupés en mode serveur');
  assert.strictEqual(on.notes, 200, 'les notes marchent en mode serveur');
  assert.strictEqual(on.body.error, 'Indisponible sur le serveur');
  const off = await one(false);
  assert.notStrictEqual(off.places, 404, 'sur un PC, les disques répondent');
  console.log('server mode: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
