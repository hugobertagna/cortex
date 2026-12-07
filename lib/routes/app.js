// The page itself: its live updates (SSE: every change of the vault, the accounts, the assistant's cards...
// is broadcast by server.js to the pages that listen here) and what the page asks first (/api/info).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const term = require('../term');

module.exports = async function appRoutes(ctx) {
  const { req, res, p, NEXT, VAULT_DIR, PORT, clients, send } = ctx;
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('data: {"type":"hello"}\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/info') return send(res, 200, { vault: VAULT_DIR, port: PORT, termToken: term.TOKEN, terminal: term.available() });
  return NEXT;
};
