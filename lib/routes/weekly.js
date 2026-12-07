// The weekly review (lib/weekly.js): read by the home page, the phone and the assistant (GET /api/weekly), and put
// on a « Note » card for the user (POST /api/weekly/card): the card is a proposal like the assistant's, saved only
// by the user's click through /api/actions/note. Nothing here writes in the notes.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const weeklyLib = require('../weekly');
const actionsLib = require('../actions');

module.exports = async function weeklyRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, broadcast, accounts, actions, send, readBody, cloudOnly } = ctx;
  // ?week=AAAA-MM-JJ: any day of the week; none: this week, or the one that just ended on Monday morning
  if (p === '/api/weekly' && m === 'GET') {
    try {
      return send(res, 200, { ...weeklyLib.forVault(vault, { week: q.get('week') || '', accounts: accounts.list() }), reviewTime: weeklyLib.isReviewTime() });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  // the draft on a card (lib/actions.js, type note), in the folder Journal/Bilans: the page shows it, the user edits
  // and saves it (/api/actions/note). chat: the conversation of the phone, whose cards it shows; else « weekly »
  if (p === '/api/weekly/card' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant lit le bilan (weekly_review) et propose sa note sur une carte : c'est l'utilisateur qui l'enregistre." });
    const b = await readBody(req, 4 * 1024);
    try {
      const r = weeklyLib.forVault(vault, { week: typeof b.week === 'string' ? b.week : '', accounts: accounts.list() });
      const chat = typeof b.chat === 'string' && /^[\w-]{1,80}$/.test(b.chat) ? b.chat : 'weekly';
      const a = await actionsLib.resolveAction(actionsLib.cleanAction({ type: 'note', title: r.title, body: r.markdown, folder: weeklyLib.FOLDER }), { vault, accounts: accounts.list(), cloudOnly });
      const saved = actions.propose(chat, a);
      broadcast({ type: 'actions', chatId: chat, actions: actions.list(chat) });
      return send(res, 200, { ok: true, action: saved, review: r });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return NEXT;
};
