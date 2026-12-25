// The page itself: its live updates (SSE: every change of the vault, the accounts, the assistant's cards...
// is broadcast by server.js to the pages that listen here) and what the page asks first (/api/info).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const path = require('path');
const term = require('../term');
const { appVersion, appTitle } = require('../app-version');

const TITLE = appTitle(appVersion(path.join(__dirname, '..', '..'))); // read once: the code does not change while it runs

module.exports = async function appRoutes(ctx) {
  const { req, res, p, NEXT, VAULT_DIR, PORT, clients, spoke, send, selfUpdate } = ctx;
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    // ago : le dernier événement, il y a tant de ms ; une page qui s'ouvrait déjà a pu le manquer (public/live.js)
    res.write(`data: ${JSON.stringify({ type: 'hello', ago: spoke.at === null ? null : Math.round(performance.now() - spoke.at) })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  // from another device: no terminal (never opened from afar), nor the paths of this PC (the folder's name only)
  if (p === '/api/info') {
    if (req.cortexRemote) return send(res, 200, { vault: path.basename(VAULT_DIR), port: PORT, terminal: false, remote: true, title: TITLE, relay: Boolean(ctx.relay) || undefined });
    return send(res, 200, { vault: VAULT_DIR, port: PORT, termToken: term.TOKEN, terminal: term.available(), title: TITLE, relay: Boolean(ctx.relay) || undefined, selfUpdate: Boolean(selfUpdate && selfUpdate.available) }); // relay : this Cortex receives the copies of PCs (« Mes PC ») ; selfUpdate : le code est un dépôt git (menu « Mise à jour… »)
  }
  return NEXT;
};
