// « Mise à jour » d'un Cortex lancé depuis le code (lib/self-update.js, fenêtre #selfUpdModal de la page) :
//   GET  /api/self-update        -> l'état sans réseau { available, version, branch, commit, behind, commits, blocked }
//   POST /api/self-update/check  -> le même après un `git fetch` (« Chercher »)
//   POST /api/self-update/pull   -> `git pull --ff-only`, puis ce qui a changé et ce qu'il reste à faire
// Lancer git touche au PC lui-même : ces routes sont dans PC_ONLY de server.js (jamais d'un autre appareil, jamais
// l'assistant : refusées avant d'arriver ici) et dans SERVER_OFF (le serveur est mis à jour par scripts/vm/update.sh).
// Aucun paramètre de la requête n'arrive dans une commande.
'use strict';

module.exports = async function selfUpdateRoutes(ctx) {
  const { req, res, p, m, NEXT, send, readBody, selfUpdate, broadcast } = ctx;
  if (p !== '/api/self-update' && !p.startsWith('/api/self-update/')) return NEXT;
  // ceinture et bretelles : la porte d'entrée (PC_ONLY) a déjà refusé un autre appareil
  if (req.cortexRemote || !selfUpdate) return send(res, 404, { error: 'Indisponible ici' });
  const fail = (e) => send(res, e.status || 500, { error: e.message, code: e.code || undefined });
  if (p === '/api/self-update' && m === 'GET') {
    try { return send(res, 200, await selfUpdate.status()); } catch (e) { return fail(e); }
  }
  if (p === '/api/self-update/check' && m === 'POST') {
    await readBody(req, 1024);
    try { return send(res, 200, await selfUpdate.status({ fetch: true })); } catch (e) { return fail(e); }
  }
  if (p === '/api/self-update/pull' && m === 'POST') {
    await readBody(req, 1024);
    try {
      const out = await selfUpdate.pull();
      if (out.updated) broadcast({ type: 'self-update', to: out.to });
      return send(res, 200, out);
    } catch (e) { return fail(e); }
  }
  return send(res, 404, { error: 'Unknown endpoint' });
};
