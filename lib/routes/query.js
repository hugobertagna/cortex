// The automatic lists of a note (```dataview and ```tasks blocks, lib/query.js): computed here on the notes and the
// tasks of the folder of notes, drawn by the page (public/query-view.js). Read only: the assistant may ask too, the
// phone and a device of the server mode as well (nothing is read from the disk but a file's creation date).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const queryLib = require('../query');

module.exports = async function queryRoutes(ctx) {
  const { req, res, p, m, NEXT, vault, send, readBody } = ctx;
  if (p !== '/api/query') return NEXT;
  if (m !== 'POST') return send(res, 405, { error: 'POST attendu' });
  const b = await readBody(req, 16 * 1024);
  if (typeof b.lang !== 'string' || typeof b.source !== 'string') return send(res, 400, { error: 'Liste attendue : { lang, source }.' });
  const from = typeof b.from === 'string' && vault.notes.has(b.from) ? b.from : null;
  return send(res, 200, queryLib.forVault(vault, { lang: b.lang, source: b.source, from }));
};
