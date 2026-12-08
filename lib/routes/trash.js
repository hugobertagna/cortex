// The trash (lib/vault.js trashList, restore, deleteForever): what was deleted, put back, or deleted for good
// by the user only (X-Cortex-Chat -> 403).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function trashRoutes(ctx) {
  const { req, res, p, m, NEXT, vault, send, readBody } = ctx;
  // the trash: what was deleted, put back in its place, or deleted for good (the user's click only)
  if (p === '/api/trash' && m === 'GET') return send(res, 200, { items: vault.trashList() });
  if (p === '/api/trash/restore' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur remet un fichier de la corbeille." });
    const { key } = await readBody(req, 16 * 1024);
    try { return send(res, 200, { ok: true, ...vault.restore(String(key || '')) }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/trash/delete' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur supprime définitivement." });
    const { key, all } = await readBody(req, 16 * 1024);
    try { return send(res, 200, { ok: true, ...vault.deleteForever(all === true ? '*' : String(key || '')) }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  return NEXT;
};
