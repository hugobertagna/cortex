// Search by words (lib/search.js through the vault) and by meaning (lib/semantic.js, off until the user turns
// it on).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function searchRoutes(ctx) {
  const { res, p, q, m, NEXT, vault, semantic, send } = ctx;
  if (p === '/api/search') {
    return send(res, 200, vault.search(q.get('q'), {
      limit: Number(q.get('limit') || 40), folder: q.get('folder') || null, withHits: q.get('hits') === '1',
      type: ['mail', 'event', 'md', 'files'].includes(q.get('type')) ? q.get('type') : null, sort: q.get('sort') === 'date' ? 'date' : null, // the filters of « Rechercher »
    }));
  }
  if (p === '/api/semantic/status') return send(res, 200, semantic.status());
  if (p === '/api/semantic/enable' && m === 'POST') { semantic.enable(); return send(res, 200, semantic.status()); }
  if (p === '/api/semantic/disable' && m === 'POST') { semantic.disable(); return send(res, 200, semantic.status()); }
  if (p === '/api/semantic/search') {
    try { return send(res, 200, await semantic.search(q.get('q') || '', { limit: Math.min(Number(q.get('limit') || 20), 50), folder: q.get('folder') || null })); }
    catch (e) { return send(res, 409, { error: e.message, status: semantic.status() }); }
  }
  return NEXT;
};
