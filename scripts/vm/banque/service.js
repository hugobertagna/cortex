#!/usr/bin/env node
// cortex-banque : le programme à part qui garde la clé de la banque et parle seul à Enable Banking. Installé par
// scripts/vm/banque.sh dans /opt/cortex-banque (à root), lancé par systemd sous son propre utilisateur
// (cortex-banque.service), sans aucun module extérieur. Cortex lui parle par la socket que systemd lui passe
// (cortex-banque.socket) : une connexion, une ligne JSON, une réponse. Rien de ce qui passe n'est journalisé.
'use strict';
const net = require('net');
const { Banque } = require('./banque');
const { unsafe } = require('./api');
const { Refus } = require('./erreur');

const MAX_ASK = 64 * 1024;
const ASK_MS = 10e3;

function listen(banque, where) {
  const server = net.createServer((c) => {
    let text = '';
    const timer = setTimeout(() => c.destroy(), ASK_MS); // le temps d'envoyer la demande, pas celui d'y répondre
    c.setEncoding('utf8');
    c.on('error', () => {});
    c.on('close', () => clearTimeout(timer));
    const onData = (d) => {
      text += d;
      if (text.length > MAX_ASK) return c.destroy();
      const end = text.indexOf('\n');
      if (end < 0) return;
      clearTimeout(timer);
      c.off('data', onData);
      answer(banque, text.slice(0, end)).then((a) => c.end(JSON.stringify(a) + '\n', () => setTimeout(() => c.destroy(), 500))); // un client qui garde la ligne ne prend pas la place d'un autre
    };
    c.on('data', onData);
  });
  server.maxConnections = 16;
  return new Promise((ok, no) => { server.once('error', no); server.listen(where, () => ok(server)); });
}
async function answer(banque, line) {
  try {
    let ask = null;
    try { ask = JSON.parse(line); } catch { /* refusé dessous */ }
    if (!ask || typeof ask !== 'object') throw new Refus('order', 'Ordre inconnu.');
    return { ok: true, result: await banque.order(ask) };
  } catch (e) {
    if (e instanceof Refus) return { ok: false, error: { code: e.code, message: e.message } };
    say('un ordre', e);
    return { ok: false, error: { code: 'failed', message: 'Problème inattendu dans le service de la banque.' } };
  }
}
// le journal : ce qui a échoué et un code, jamais un message (il pourrait citer une opération ou un secret)
const say = (what, e) => console.error(`${what} : échec (${typeof e?.code === 'string' && /^\w{2,40}$/.test(e.code) ? e.code : String(e?.name).slice(0, 40)})`);

function main() {
  const stop = (text) => { console.error(text); process.exit(78); }; // 78 : réglage à corriger, systemd ne relance pas
  const bad = unsafe(process.env, process.execArgv);
  if (bad.length) return stop(`cortex-banque refuse de démarrer : ${bad.join(', ')} affaiblirait la sécurité. Retire ce réglage.`);
  const { CORTEX_BANQUE_RETOUR: redirect, STATE_DIRECTORY: dir, LISTEN_FDS: fds } = process.env;
  if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/banque\/retour$/.test(redirect || '')) return stop('cortex-banque refuse de démarrer : adresse de retour absente ou mauvaise (relance banque.sh).');
  if (!dir || fds !== '1') return stop('cortex-banque ne se lance que par systemd (cortex-banque.socket).');
  process.umask(0o077);
  // une erreur imprévue : son genre seulement, puis arrêt (la clé part avec la mémoire)
  for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { say('le service', e); process.exit(1); });
  const banque = new Banque({ dir, redirect, onError: say });
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { banque.stop(); process.exit(0); });
  listen(banque, { fd: 3 }).then(() => { banque.start(); console.log(`cortex-banque prêt (${banque.status().state === 'locked' ? 'verrouillé' : 'rien de préparé'})`); });
}

module.exports = { listen };
if (require.main === module) main();
