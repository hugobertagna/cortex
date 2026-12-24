// « Récurrentes » (lib/subscriptions-box.js) et le point argent du bilan de la semaine (lib/money-week.js). Toutes refusées à
// l'assistant (X-Cortex-Chat → 403) : aucun montant de la banque ne lui est donné. Le point argent n'est donc pas dans
// GET /api/weekly, qu'il lit, ni dans la carte « Note » du bilan. Permises à une session du mode serveur, comme /api/money.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { spanOf, linesOf } = require('../money-week');
const { mondayOf } = require('../weekly');
const { pending } = require('../pending');
const { ymd } = require('../../public/spend-parse.js');

module.exports = async function subscriptionsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, subscriptions, money, spending, tricountCards, bankBox, actions, mailActions, profile, broadcast, send, readBody } = ctx;
  if (p !== '/api/money-week' && p !== '/api/subscriptions' && !p.startsWith('/api/subscriptions/')) return NEXT;
  try {
    if (p === '/api/subscriptions' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ses abonnements." });
      return send(res, 200, await subscriptions.list());
    }
    if (p === '/api/subscriptions/say' && m === 'POST') {
      // « Ce n'est pas un abonnement », « Je l'ai résilié », ou revenir en arrière
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur répond sur ses abonnements." });
      const b = await readBody(req, 4 * 1024);
      const r = await subscriptions.say(String(b.key || '').slice(0, 60), b.say ?? null);
      broadcast({ type: 'subscriptions' });
      return send(res, 200, r);
    }
    if (p === '/api/subscriptions/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur répond sur ses abonnements." });
      const r = await subscriptions.see((await readBody(req, 16 * 1024)).ids);
      broadcast({ type: 'subscriptions' });
      return send(res, 200, r);
    }
    if (p === '/api/money-week' && m === 'GET') {
      // ce qui ne répond pas n'a pas sa ligne : jamais « 0 € » à la place
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur voit le point argent de sa semaine." });
      const today = ymd(new Date());
      const asked = q.get('week') || today;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asked) || Number.isNaN(Date.parse(asked))) return send(res, 400, { error: 'Semaine invalide.' });
      const span = spanOf(mondayOf(asked), today);
      if (span.from > today) return send(res, 200, { lines: [] });
      const quiet = (x) => x.catch(() => null);
      const [spent, month, coming, waiting] = await Promise.all([
        quiet(money.between(span.from, span.to)), quiet(money.month(span.month)),
        span.near ? quiet(subscriptions.coming(span.next, span.nextEnd)) : null, span.near ? quiet(pending({ actions, mailActions, profile, spending, tricountCards, bankBox })) : null,
      ]);
      const counts = waiting && [waiting.spending, waiting.tricount, waiting.bank];
      return send(res, 200, { lines: linesOf({ span, spent, month, coming, cards: counts && { count: counts.reduce((n, x) => n + (x || 0), 0), more: counts.includes(null) } }) });
    }
  } catch (e) { return send(res, e.status || 500, { error: e.message, ...(e.code ? { code: e.code } : {}) }); }
  return NEXT;
};
