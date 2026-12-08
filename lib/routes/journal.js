// The calendar of the daily notes (lib/journal.js): read by the page (panel « Journal »), the phone (« Mois ») and
// the assistant. Nothing here writes: a daily note is created by POST /api/daily (lib/routes/notes.js).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const journalLib = require('../journal');

module.exports = async function journalRoutes(ctx) {
  const { res, p, q, m, NEXT, vault, accounts, send, today } = ctx;
  // ?month=AAAA-MM (none: this month) -> { month, days: { 'AAAA-MM-JJ': { note, words, devoirs, controles, ferie?, vacances? } } }
  if (p === '/api/journal/month' && m === 'GET') {
    try {
      return send(res, 200, journalLib.month(vault, q.get('month') || today().slice(0, 7), { accounts: accounts.list() }));
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return NEXT;
};
