#!/usr/bin/env node
// Un lien d'invitation pour le Cortex de cette personne (lib/invite.js), lancé par scripts/vm/add-user.sh :
//   sudo -u cx-<nom> CORTEX_VAULT=/home/cx-<nom>/notes node /home/cortex/cortex/scripts/invite.js https://<serveur>
'use strict';
const os = require('os');
const path = require('path');
const { Invite } = require('../lib/invite');
const { dataDir } = require('../lib/items');
const base = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9.-]+$/i.test(base)) { console.error('Usage : node scripts/invite.js https://<adresse du serveur>'); process.exit(2); }
const vault = process.env.CORTEX_VAULT || path.join(os.homedir(), 'notes');
const token = new Invite({ dir: dataDir(vault) }).create();
console.log(`${base}/bienvenue.html#${token}`);
console.log('Lien valable 7 jours, une seule fois.');
