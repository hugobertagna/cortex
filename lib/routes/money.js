// L'onglet « Dépenses » de l'écran Argent (lib/money.js) : le mois, la liste, une dépense modifiée ou supprimée dans Mes
// Dépenses au clic de l'utilisateur. Toutes refusées à l'assistant ; permises à une session du mode serveur (le téléphone).
// Ajouter : POST /api/spending/add (lib/routes/spending.js). Après une écriture : l'événement SSE `spending`.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function moneyRoutes(ctx) {
  const { req, res, p, q, m, NEXT, money, broadcast, send, readBody } = ctx;
  if (!p.startsWith('/api/money/')) return NEXT;
  const changed = () => broadcast({ type: 'spending' });
  const body = () => readBody(req, 16 * 1024);
  try {
    if (p === '/api/money/month' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.month(q.get('month') || ''));
    }
    if (p === '/api/money/expenses' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.list({ month: q.get('month') || '', q: q.get('q') || '', category: q.get('category') || '', fresh: q.get('fresh') === '1' }));
    }
    if (p === '/api/money/photo' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.photo(q.get('id')));
    }
    if (p === '/api/money/edit' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const b = await body();
      const r = await money.edit(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/remove' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const b = await body();
      const r = await money.remove(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/undo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const r = money.undo((await body()).id);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, money.seen());
    }
  } catch (e) {
    return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.current ? { current: e.current } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.code === 'readonly' ? { readonly: true } : {}) });
  }
  return NEXT;
};
