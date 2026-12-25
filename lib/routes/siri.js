// « Dis Siri, Cortex » (lib/siri.js): the question of an iPhone's shortcut, which enters with its own key (the door:
// server.js), and the keys, made and taken back by the user in Réglages. Nothing here is for the assistant.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const aiRoutes = require('./ai');
const { leavingOf } = require('./actions');
const { APPS, shutSpend } = require('../siri');

const ASK = '/api/siri/ask'; // the only path a key opens, and a path only a key opens

async function siriRoutes(ctx) {
  const { req, res, p, m, NEXT, siri, send, readBody, broadcast } = ctx;
  if (p !== '/api/siri' && !p.startsWith('/api/siri/')) return NEXT;
  if (p === '/api/siri/ask' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne pose pas de question à la place de l'utilisateur." });
    if (!req.cortexSiri) return send(res, 401, { error: "Seul le raccourci d'un iPhone parle ici, avec sa clé." });
    let r;
    try {
      const body = await readBody(req, 16 * 1024);
      // the very route of the page, answered here: no session, no header of this request goes with it
      // an expense said aloud writes in the user's money: only by an iPhone that may (read when the question starts)
      const spend = () => (ctx.spendSay && !siri.money(req.cortexSiri) ? { spendSay: shutSpend(ctx.spendSay) } : {});
      const engine = (b, sink) => aiRoutes({ ...ctx, ...spend(), req: { headers: {} }, res: sink, url: new URL('http://cortex.local/api/ai/chat'), p: '/api/ai/chat', q: new URLSearchParams(), m: 'POST', readBody: async () => b });
      r = await siri.ask(req.cortexSiri, body, engine);
    } catch (e) {
      if (!e.tooBig && !(e instanceof SyntaxError)) console.error('siri :', e.message);
      r = { say: e.tooBig ? "C'est trop long pour moi. Dis-le en plus court." : "Je n'ai pas compris ce que le raccourci m'envoie.", chat: '', more: e.tooBig ? 'encore' : 'fin' };
    }
    const { run, ...said } = r;
    if (run) res.once('finish', () => { run.given = true; for (const x of run.leaves || []) leavingOf(ctx).said(ctx.actions.get(x)); });
    return send(res, 200, said); // always 200: a shortcut stops with its own error on anything else
  }
  if (p === ASK) return send(res, 405, { error: 'POST seulement.', say: 'Le raccourci est mal réglé : la méthode doit être POST.', more: 'fin' });
  const change = async (work) => {
    try {
      const r = work(await readBody(req, 4096)) || {};
      broadcast({ type: 'siri' });
      return send(res, 200, { ...r, devices: siri.list() });
    } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  };
  if (p === '/api/siri' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle Siri." });
    return send(res, 200, { devices: siri.list(), apps: APPS });
  }
  if (p === '/api/siri/create' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle Siri." });
    return change((b) => siri.create(b.name)); // the key, this once
  }
  if (p === '/api/siri/set' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle Siri." });
    return change((b) => siri.set(b.id, b));
  }
  if (p === '/api/siri/remove' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle Siri." });
    return change((b) => siri.remove(b.id));
  }
  return NEXT;
}

module.exports = siriRoutes;
module.exports.ASK = ASK;
