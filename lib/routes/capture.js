// « Note rapide » of the phone (lib/capture.js): a line in today's journal, the user's own words only.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const captureLib = require('../capture');

module.exports = async function captureRoutes(ctx) {
  const { req, res, p, m, NEXT, vault, send, readBody, dailyBody } = ctx;
  // « Note rapide » (the phone, typed or dictated): a line « - HH:MM texte » under « ## Notes rapides » of today's
  // note (this PC's clock), nothing else touched; the user's own words only, never the assistant
  // where it goes: today's note of this PC (« Journal du jour » of the phone), nothing created
  if (p === '/api/capture' && m === 'GET') { const id = captureLib.todayId(); return send(res, 200, { id, exists: vault.exists(id) }); }
  if (p === '/api/capture' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant n'écrit pas de note rapide : il propose une note sur une carte." });
    const b = await readBody(req, 64 * 1024);
    try {
      const r = await captureLib.capture(vault, b.text, { newNote: dailyBody });
      return send(res, 200, { ok: true, ...r });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return NEXT;
};
