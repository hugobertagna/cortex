// Tricount, en lecture seule (lib/tricount.js) : les liens collés dans Comptes, et leurs dépenses en cartes pour Mes
// Dépenses (lib/tricount-cards.js). Toutes refusées à l'assistant (X-Cortex-Chat → 403) ; permises à une session du
// mode serveur, comme /api/spending. Le lien n'est jamais renvoyé.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function tricountRoutes(ctx) {
  const { req, res, p, q, m, NEXT, tricount, tricountCards, broadcast, send, readBody } = ctx;
  if (p !== '/api/tricount' && !p.startsWith('/api/tricount/')) return NEXT;
  const changed = () => broadcast({ type: 'tricount' });
  try {
    if (p === '/api/tricount' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ses tricounts." });
      // l'accueil ouvert : chaque tricount relu une fois par jour au plus, sans faire attendre la page
      tricount.refreshDue().then((n) => { if (n) changed(); }, () => {});
      return send(res, 200, await tricountCards.list({ fresh: q.get('fresh') === '1', all: q.get('all') === '1' }));
    }
    if (p === '/api/tricount/add' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const r = await tricount.add((await readBody(req, 16 * 1024)).link, { click: true });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/me' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const b = await readBody(req, 4 * 1024);
      const r = tricount.choose(String(b.id || ''), String(b.member || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/refresh' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait relire un tricount." });
      const r = await tricount.refresh(String((await readBody(req, 4 * 1024)).id || ''), { click: true }).finally(changed);
      return send(res, 200, r);
    }
    if (p === '/api/tricount/remove' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const b = await readBody(req, 4 * 1024);
      const r = b.all === true ? tricount.forget() : tricount.remove(String(b.id || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/send' && m === 'POST') {
      // « Ajouter à Mes Dépenses » : le clic de l'utilisateur sur la carte, jamais un outil du modèle
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await tricountCards.send(String(b.key || ''), b);
      changed();
      broadcast({ type: 'spending' }); // une carte de mail lui ressemble peut-être
      return send(res, 200, r);
    }
    if (p === '/api/tricount/ignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = tricountCards.ignore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/unignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = tricountCards.undoIgnore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 4 * 1024);
      const r = await tricountCards.same(String(b.key || ''), b.remoteId);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 4 * 1024);
      const r = tricountCards.seen(String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
  } catch (e) { return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(typeof e.code === 'string' ? { code: e.code } : {}), ...(e.maybe ? { maybe: e.maybe } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.done ? { done: true } : {}) }); }
  return NEXT;
};
