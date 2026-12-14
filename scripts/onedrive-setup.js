#!/usr/bin/env node
// Réglage de la synchro OneDrive du serveur (lib/onedrive-sync.js), sur le serveur lui-même (par SSH).
// 1. Sur ton PC : rclone authorize "onedrive"   (connexion Microsoft dans le navigateur, puis un jeton {…} s'affiche)
// 2. Ici : node scripts/onedrive-setup.js [port] , colle le jeton, indique le dossier des notes dans OneDrive.
'use strict';
const readline = require('readline');
const localAuth = require('../lib/local-auth');

const base = `http://127.0.0.1:${Number(process.argv[2]) || 4747}`;
const call = localAuth.authFetch(globalThis.fetch, (u) => (u.startsWith(base + '/') ? localAuth.readToken(base) : null));
const ask = (q) => new Promise((resolve) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, (a) => { rl.close(); resolve(a.trim()); }); });

(async () => {
  const st = await (await call(base + '/api/remote')).json();
  if (st.locked) throw new Error('Cortex est verrouillé : lance d\'abord node scripts/remote-2fa.js (déverrouillage).');
  const raw = await ask('Jeton affiché par « rclone authorize onedrive » (la ligne {…}) : ');
  const token = (raw.match(/\{.*\}/) || [raw])[0];
  const access = JSON.parse(token).access_token;
  const drive = await (await fetch('https://graph.microsoft.com/v1.0/me/drive', { headers: { Authorization: 'Bearer ' + access } })).json();
  if (!drive.id) throw new Error('OneDrive ne répond pas avec ce jeton : ' + JSON.stringify(drive.error || drive).slice(0, 200));
  console.log(`OneDrive trouvé : ${drive.owner?.user?.displayName || ''} (${drive.driveType}).`);
  const remotePath = await ask('Dossier des notes dans OneDrive (ex. Documents/Cortex) : ');
  const r = await call(base + '/api/onedrive-sync', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ token, driveId: drive.id, driveType: drive.driveType, remotePath }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  console.log(`Réglé : « ${j.remotePath} » se synchronise avec /home/cortex/notes (premier passage complet en cours, puis toutes les 90 s).`);
})().catch((e) => { console.error(e.message); process.exit(1); });
