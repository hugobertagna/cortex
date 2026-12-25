// Search by words (lib/search.js through the vault) and by meaning (lib/semantic.js, off until the user turns
// it on).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { askFor } = require('../ask-search');

module.exports = async function searchRoutes(ctx) {
  const { res, p, q, m, NEXT, vault, semantic, send } = ctx;
  if (p === '/api/search') {
    return send(res, 200, vault.search(q.get('q'), {
      limit: Number(q.get('limit') || 40), folder: q.get('folder') || null, withHits: q.get('hits') === '1',
      type: ['mail', 'event', 'md', 'files'].includes(q.get('type')) ? q.get('type') : null, sort: q.get('sort') === 'date' ? 'date' : null, // the filters of « Rechercher »
    }));
  }
  // the assistant's one search (search_notes of mcp.js): words, meaning, names by their sound, times said, Google Drive
  if (p === '/api/search/ask' && m === 'GET') {
    const times = {}; // ms: words read, meaning, Google, ranking, in all; never what was asked
    const found = await askFor(vault, { query: q.get('q'), words: q.get('words'), folder: q.get('folder'), limit: q.get('limit'), times });
    res.setHeader('Server-Timing', Object.entries(times).map(([k, v]) => `${k};dur=${v}`).join(', '));
    return send(res, 200, found);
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
