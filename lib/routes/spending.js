// Mes Dépenses (l'appli de budget de l'utilisateur) : sa clé (fenêtre Comptes) et les dépenses trouvées dans les
// mails (lib/spending.js), envoyées au clic de l'utilisateur sur une carte. Toutes refusées à l'assistant
// (X-Cortex-Chat → 403) : il ne lit ni n'envoie rien vers Mes Dépenses. Permises à une session du mode serveur
// (le téléphone, la page du serveur qui lit les mails).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function spendingRoutes(ctx) {
  const { req, res, p, q, m, NEXT, spending, mesDepenses, broadcast, send, readBody } = ctx;
  if (p !== '/api/spending' && !p.startsWith('/api/spending/')) return NEXT;
  const fail = (e) => send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.maybe ? { maybe: e.maybe } : {}) });
  const changed = () => broadcast({ type: 'spending' });
  const key = (b) => String(b.key || '').slice(0, 300);
  try {
    if (p === '/api/spending/account' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      return send(res, 200, mesDepenses.status());
    }
    if (p === '/api/spending/account' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      const b = await readBody(req, 8 * 1024);
      const st = await mesDepenses.connect({ url: b.url, key: b.key });
      spending.rescan();
      changed();
      return send(res, 200, st);
    }
    if (p === '/api/spending/account' && m === 'DELETE') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      const st = mesDepenses.disconnect();
      changed();
      return send(res, 200, st);
    }
    if (p === '/api/spending' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spending.list({ fresh: q.get('fresh') === '1', all: q.get('all') === '1' }));
    }
    if (p === '/api/spending/send' && m === 'POST') {
      // « Ajouter à Mes Dépenses » : le clic de l'utilisateur sur la carte, jamais un outil du modèle
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await spending.send(key(b), b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/ignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = spending.ignore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : [key(b)]);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/unignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const r = spending.undoIgnore(key(await readBody(req, 16 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await spending.same(key(b), b.remoteId);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/read' && m === 'POST') {
      // le montant de la facture PDF, lu dans la boîte mail : le clic de l'utilisateur
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const r = await spending.readAmount(key(await readBody(req, 16 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/rescan' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      spending.rescan();
      return send(res, 200, await spending.list({ fresh: true }));
    }
  } catch (e) { return fail(e); }
  return NEXT;
};
