// L'onglet « Dépenses » de l'écran Argent (lib/money.js) : le mois, la liste, une dépense modifiée ou supprimée dans Mes
// Dépenses au clic de l'utilisateur. Toutes refusées à l'assistant ; permises à une session du mode serveur (le téléphone).
// Ajouter : POST /api/spending/add (lib/routes/spending.js). Après une écriture : l'événement SSE `spending`.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { MAX_PHOTO } = require('../capture-photo');
const PHOTO_BODY = Math.ceil(MAX_PHOTO / 3) * 4 + 16 * 1024; // en base64 dans du JSON, comme /api/spending/photo

module.exports = async function moneyRoutes(ctx) {
  const { req, res, p, q, m, NEXT, money, tricountWrite, broadcast, send, readBody } = ctx;
  if (!p.startsWith('/api/money/')) return NEXT;
  const changed = () => broadcast({ type: 'spending' });
  const body = () => readBody(req, 16 * 1024);
  const query = () => Object.fromEntries(['month', 'q', 'category', 'event', 'only', 'sort'].map((k) => [k, q.get(k) || '']));
  try {
    if (p === '/api/money/month' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.month(q.get('month') || ''));
    }
    if (p === '/api/money/expenses' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, { ...await money.list({ ...query(), fresh: q.get('fresh') === '1' }), tricount: await tricountWrite.places() });
    }
    if (p === '/api/money/csv' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.csv(query()));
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
    if (p === '/api/money/photo' && m === 'POST') {
      // data : l'image en base64 ; null : la photo est retirée
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      let b;
      try { b = await readBody(req, PHOTO_BODY); } catch (e) { return send(res, e.tooBig ? 413 : 400, { error: e.tooBig ? `Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.` : 'La photo n\'est pas arrivée entière : réessaie.' }); }
      if (b.data !== null && (typeof b.data !== 'string' || !b.data)) return send(res, 400, { error: 'Aucune photo reçue.' });
      const r = await money.setPhoto(b.id, b.data && Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64'));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/category' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const r = await money.category(await body());
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/event' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const r = await money.event(await body());
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/plan' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, await money.plan(q.get('month') || ''));
    }
    if (p === '/api/money/plan' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      const r = await money.setPlan(await readBody(req, 32 * 1024));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/money/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et change ses dépenses." });
      return send(res, 200, money.seen());
    }
  } catch (e) {
    return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.current ? { current: e.current } : {}), ...(e.at ? { at: e.at } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.code === 'readonly' ? { readonly: true } : {}) });
  }
  return NEXT;
};
