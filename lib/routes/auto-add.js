// « Ajouter tout seul les paiements sûrs » (lib/auto-add.js) : l'option, ce qui s'est ajouté cette semaine, l'annuler, et ce que la règle
// aurait fait du passé (lecture seule). Toutes refusées à l'assistant : seul l'utilisateur l'allume, l'éteint et annule ; permises à une
// session du mode serveur (le téléphone).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function autoAddRoutes(ctx) {
  const { req, res, p, m, NEXT, autoAdd, send, readBody } = ctx;
  if (p === '/api/auto-add' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ce que Cortex a ajouté tout seul." });
    return send(res, 200, await autoAdd.status());
  }
  if (p === '/api/auto-add' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit si Cortex ajoute tout seul." });
    const { on } = await readBody(req, 1024);
    if (typeof on !== 'boolean') return send(res, 400, { error: 'Réglage illisible.' });
    try { await autoAdd.set(on); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
    return send(res, 200, await autoAdd.status());
  }
  if (p === '/api/auto-add/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule un ajout." });
    const { key } = await readBody(req, 1024);
    try { const r = await autoAdd.undo(key); return send(res, 200, { ...r, ...await autoAdd.status() }); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  if (p === '/api/auto-add/replay' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ce que la règle aurait fait." });
    try { return send(res, 200, await autoAdd.replay()); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  return NEXT;
};
