// Les relais des PC (lib/relay.js) : ce qu'un PC envoie par l'appli (copie du OneDrive de l'école, mails de son
// Outlook) et ce que la page règle dans « Mes PC ». Un PC entre avec son jeton de relais (server.js : il n'ouvre que
// tokenPath), la page avec sa session. Rien ici pour l'assistant ; 404 quand ce Cortex ne reçoit pas de relais.
'use strict';

// ce que seul l'utilisateur fait, avec sa session : jamais avec le jeton d'un PC
const SESSION_ONLY = new Set(['/api/relay/enroll', '/api/relay/revoke', '/api/relay/pcs', '/api/relay/stop', '/api/relay/forget', '/api/relay/onedrive/held', '/api/relay/mail/retry', '/api/relay/mail/drop']);
/** Un chemin qu'un jeton de relais ouvre (server.js). */
const tokenPath = (p) => p.startsWith('/api/relay/') && !SESSION_ONLY.has(p);

const PC = "Seul un PC de l'utilisateur relaie ses fichiers et ses mails.";
const USER = "Seul l'utilisateur gère les copies de ses PC.";
const SMALL = 256 * 1024;

async function relayRoutes(ctx) {
  const { req, res, p, q, m, NEXT, relay, send, readBody } = ctx;
  if (!p.startsWith('/api/relay/')) return NEXT;
  const off = () => send(res, 404, { error: 'Ce Cortex ne reçoit pas de copies de PC.' });
  // le jeton d'un PC ne parle que pour ce PC
  const mine = (id) => { if (req.cortexRelay && req.cortexRelay !== id) throw Object.assign(new Error("Ce jeton est celui d'un autre PC."), { status: 403 }); return id; };
  const run = async (limit, fn) => {
    if (!relay) return off();
    try {
      const b = limit ? await readBody(req, limit) : {};
      if (limit) mine(b && b.id);
      return send(res, 200, (await fn(b || {})) || { ok: true });
    } catch (e) { return send(res, e.status || 500, { error: e.message, received: e.received }); }
  };

  if (p === '/api/relay/enroll' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.enroll({ id: b.id, name: b.name }));
  }
  if (p === '/api/relay/revoke' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.revoke(b.id));
  }
  if (p === '/api/relay/pcs' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(0, () => ({ pcs: relay.pcs(), unsent: relay.unsent() }));
  }
  if (p === '/api/relay/stop' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.stop(b.id, b.stopped !== false));
  }
  if (p === '/api/relay/forget' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.forget(b.id));
  }
  if (p === '/api/relay/onedrive/held' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.heldAnswer(b));
  }
  if (p === '/api/relay/mail/retry' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.mailRetry(b.name));
  }
  if (p === '/api/relay/mail/drop' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur gère les copies de ses PC." });
    return run(SMALL, (b) => relay.mailDrop(b.name));
  }

  if (p === '/api/relay/pass' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(SMALL, (b) => relay.pass(b));
  }
  if (p === '/api/relay/onedrive/plan' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(64 * 1024 * 1024, (b) => relay.plan(b));
  }
  if (p === '/api/relay/onedrive/file' && m === 'PUT') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    if (!relay) return off();
    try {
      const a = { id: mine(q.get('id')), org: q.get('org'), rel: q.get('rel'), size: q.get('size'), mtime: q.get('mtime'), offset: q.get('offset') };
      return send(res, 200, await relay.chunk(a, req));
    } catch (e) {
      req.resume(); // ce qui reste du morceau est jeté, la connexion reste saine
      return send(res, e.status || 500, { error: e.message, received: e.received });
    }
  }
  if (p === '/api/relay/onedrive/done' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(SMALL, (b) => relay.oneDriveDone(b));
  }
  if (p === '/api/relay/mail' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(8 * 1024 * 1024, (b) => relay.mailBatch(b));
  }
  if (p === '/api/relay/outbox/take' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(SMALL, (b) => ({ mails: relay.outboxTake(b) }));
  }
  if (p === '/api/relay/outbox/done' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(SMALL, (b) => relay.outboxDone(b));
  }
  if (p === '/api/relay/outlook/done' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul un PC de l'utilisateur relaie ses fichiers et ses mails." });
    return run(SMALL, (b) => relay.outlookDone(b));
  }
  return NEXT;
}

module.exports = relayRoutes;
module.exports.tokenPath = tokenPath;
module.exports.PC = PC;
module.exports.USER = USER;
