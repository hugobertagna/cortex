// « L'assistant peut lire mon argent » (lib/money-answer.js) : l'interrupteur, réglé par l'utilisateur seulement, et la
// lecture que font les outils de l'assistant (read_my_money de mcp.js). Les autres routes de l'argent (/api/money,
// /api/bank, /api/bank-cards, /api/groups, /api/tricount, /api/spending) lui restent toutes refusées.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function assistantMoneyRoutes(ctx) {
  const { req, res, p, m, NEXT, moneyAnswer, proposeSpend, interviews, send, readBody, broadcast } = ctx;
  const chat = String(req.headers['x-cortex-chat'] || '');
  if (p === '/api/assistant-money' && m === 'GET') return send(res, 200, { on: await moneyAnswer.look() });
  if (p === '/api/assistant-money' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit si l'assistant peut lire son argent." });
    const { on } = await readBody(req, 1024);
    if (typeof on !== 'boolean') return send(res, 400, { error: 'Réglage illisible.' });
    const r = moneyAnswer.set(on);
    broadcast({ type: 'assistant-money', ...r });
    return send(res, 200, r);
  }
  // une lecture, pour une réponse en cours d'écriture dans une conversation de Cortex, et rien d'autre
  if (p === '/api/assistant-money/read' && m === 'POST') {
    if (!chat || interviews.has(chat)) return send(res, 403, { error: "L'argent ne se lit que depuis une conversation ouverte dans Cortex, jamais pendant l'entretien." });
    try { return send(res, 200, await moneyAnswer.read(chat, await readBody(req, 4 * 1024))); } catch (e) { return send(res, e.status || 500, { error: e.message, ...(e.code ? { code: e.code } : {}) }); }
  }
  // un changement préparé, jamais fait : Cortex le vérifie, le redit et attend le oui de l'utilisateur (lib/spend-proposal.js)
  if (p === '/api/assistant-money/propose' && m === 'POST') {
    if (!chat || interviews.has(chat)) return send(res, 403, { error: "Une dépense ne se propose que depuis une conversation ouverte dans Cortex, jamais pendant l'entretien." });
    try { return send(res, 200, await proposeSpend(chat, await readBody(req, 4 * 1024))); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  return NEXT;
};
