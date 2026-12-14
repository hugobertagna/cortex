#!/usr/bin/env node
// Réglage de la connexion à distance, sur le serveur lui-même (par SSH) : mot de passe Cortex (ou déverrouillage
// après un redémarrage), identifiant, code à 6 chiffres et codes de récupération. Parle au Cortex qui tourne sur ce
// serveur avec son secret local (~/.cortex/data/local-auth/<port>.token), comme mcp.js.
//   node scripts/remote-2fa.js [port]        (4747 par défaut)
'use strict';
const readline = require('readline');
const localAuth = require('../lib/local-auth');

const base = `http://127.0.0.1:${Number(process.argv[2]) || 4747}`;
const call = localAuth.authFetch(globalThis.fetch, (u) => (u.startsWith(base + '/') ? localAuth.readToken(base) : null));
async function api(p, body) {
  const r = await call(base + p, body === undefined ? {} : { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}
function ask(q, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

(async () => {
  let st = await api('/api/remote');
  if (!st.hasPassword) {
    for (;;) {
      const a = await ask('Nouveau mot de passe Cortex (12 caractères au moins) : ', { hidden: true });
      if (a !== await ask('Encore une fois : ', { hidden: true })) { console.log('Les deux ne sont pas pareils.'); continue; }
      try { await api('/api/remote/password', { password: a }); break; } catch (e) { console.log(e.message); }
    }
  } else if (st.locked) {
    for (;;) {
      try { await api('/api/remote/unlock', { password: await ask('Mot de passe Cortex (pour déverrouiller) : ', { hidden: true }) }); break; } catch (e) { console.log(e.message); }
    }
  }
  st = await api('/api/remote');
  const user = await ask(`Identifiant${st.user ? ` [${st.user}]` : ''} : `) || st.user;
  await api('/api/remote/user', { user });
  if (st.second.totp && (await ask('Un code à 6 chiffres est déjà réglé. Le remplacer ? (o/N) ')).toLowerCase() !== 'o') return console.log('Rien de changé.');
  const { secret, uri } = await api('/api/remote/totp', {});
  console.log(`\nDans ton appli d'authentification (Bitwarden, Apple Mots de passe…), ajoute un code avec cette clé :\n\n   ${secret.replace(/(.{4})/g, '$1 ').trim()}\n\n(ou ce lien : ${uri})\n`);
  for (;;) {
    try {
      const { recovery } = await api('/api/remote/totp', { code: await ask('Code à 6 chiffres affiché par l\'appli : ') });
      console.log('\nC\'est réglé. Codes de récupération (un seul usage chacun, si tu perds ton téléphone) : garde-les dans Bitwarden.\n');
      for (const c of recovery) console.log('   ' + c);
      console.log('\nSur le téléphone, connecte-toi par l\'adresse Tailscale : après le code, Cortex propose d\'ajouter une clé d\'accès (Face ID).');
      break;
    } catch (e) { console.log(e.message); }
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
