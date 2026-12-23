// « Trier tout seul ce qui est sûr » (lib/auto-sort.js) : l'option, ce qu'elle a rangé, l'annuler. Toutes refusées à
// l'assistant ; permises à une session du mode serveur (le téléphone).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function autoSortRoutes(ctx) {
  const { req, res, p, m, NEXT, autoSort, send, readBody } = ctx;
  if (p === '/api/auto-sort' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ce que Cortex a trié." });
    return send(res, 200, autoSort.status());
  }
  if (p === '/api/auto-sort' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit si Cortex trie tout seul." });
    const { on } = await readBody(req, 1024);
    if (typeof on !== 'boolean') return send(res, 400, { error: 'Réglage illisible.' });
    autoSort.set(on);
    return send(res, 200, autoSort.status());
  }
  if (p === '/api/auto-sort/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule un tri." });
    const r = autoSort.undo(await readBody(req, 4 * 1024));
    return send(res, 200, { ...r, ...autoSort.status() });
  }
  if (p === '/api/auto-sort/close' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ferme un bilan." });
    autoSort.close();
    return send(res, 200, autoSort.status());
  }
  return NEXT;
};
