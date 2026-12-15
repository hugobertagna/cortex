#!/usr/bin/env node
// Restaurer une sauvegarde du serveur (lib/backup.js) sur une VM neuve, Cortex arrêté :
//   sudo systemctl stop cortex
//   sudo -u cortex node scripts/restore-backup.js "/home/cortex/notes/.cortex-serveur/sauvegardes/AAAA-MM-JJ.cortexbak"
//   sudo systemctl start cortex
// Le mot de passe Cortex est demandé (sans s'afficher) : il ouvre la clé des secrets (master-key.json, à côté du fichier).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { MasterKey } = require('../lib/master-key');
const { restore } = require('../lib/backup');
const { dataDir } = require('../lib/items');

function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) { console.error('Usage : node scripts/restore-backup.js <fichier .cortexbak> [dossier de données]'); process.exit(2); }
  const mkFile = path.join(path.dirname(file), 'master-key.json');
  if (!fs.existsSync(mkFile)) { console.error('master-key.json introuvable à côté de la sauvegarde.'); process.exit(2); }
  const target = process.argv[3] || dataDir(process.env.CORTEX_VAULT || path.join(os.homedir(), 'notes'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-restore-'));
  fs.copyFileSync(mkFile, path.join(tmp, 'master-key.json'));
  const mk = new MasterKey({ dir: tmp });
  try { await mk.unlock(await askHidden('Mot de passe Cortex : ')); } catch (e) { console.error(e.message); process.exit(1); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  const r = restore(mk.key, file, target);
  console.log(`${r.files} fichiers remis dans ${target} (sauvegarde du ${new Date(r.at).toLocaleString('fr-FR')}).`);
})();
