// La banque (lib/bank.js, lib/bank-door.js ; le service : scripts/vm/banque/) : l'état et les gestes de l'utilisateur dans
// « Comptes ». Toutes refusées à l'assistant (X-Cortex-Chat → 403), les lectures aussi ; permises à une session du mode
// serveur. Aucune ne rend une opération, un IBAN ni la clé. Le retour de la banque (/banque/retour) est à la porte
// d'entrée de server.js.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { sessionCookie, clientKey } = require('../remote');

module.exports = async function bankRoutes(ctx) {
  const { req, res, p, m, NEXT, bank, bankDoor, remoteAuth, autoTick, broadcast, send, readBody } = ctx;
  if (p !== '/api/bank' && !p.startsWith('/api/bank/')) return NEXT;
  try {
    if (p === '/api/bank' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      return send(res, 200, await bankDoor.status());
    }
    if (p === '/api/bank/prepare' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      return send(res, 200, await bankDoor.prepare((await readBody(req, 4096)).password, clientKey(req)));
    }
    if (p === '/api/bank/unlock' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      const b = await readBody(req, 4096);
      return send(res, 200, await bankDoor.unlock(b.password, b.old || undefined, clientKey(req)));
    }
    if (p === '/api/bank/link' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      const { application, password } = await readBody(req, 4096);
      return send(res, 200, await bankDoor.link(req.cortexRemote ? remoteAuth.session(sessionCookie(req)) : null, application ? String(application) : undefined, password || undefined, clientKey(req)));
    }
    if (p === '/api/bank/read' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      return send(res, 200, await bank.refresh().finally(() => { broadcast({ type: 'bank' }); autoTick(); }));
    }
    if (p === '/api/bank/remove' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle sa banque." });
      const b = await readBody(req, 4096);
      return send(res, 200, await bankDoor.remove({ all: b.all === true, force: b.force === true }));
    }
  } catch (e) { return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(typeof e.code === 'string' ? { code: e.code } : {}) }); }
  return NEXT;
};
