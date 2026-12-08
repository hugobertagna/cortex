// Text recognition (lib/ocr.js): its state, the download of the language data (on the user's click, never in mode
// serveur), its removal, the pass in the background turned on or off, and « Reconnaître le texte » on one file.
// What changes something is the user's only: the assistant gets 403 (X-Cortex-Chat). Live state: SSE { type: 'ocr' }.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const ocr = require('../ocr');

const FROM_AFAR = "La reconnaissance du texte s'installe et se règle sur le PC où Cortex tourne, pas à distance.";

module.exports = async function ocrRoutes(ctx) {
  const { req, res, p, m, NEXT, send, readBody, broadcast, ocrQueue } = ctx;
  if (p !== '/api/ocr' && !p.startsWith('/api/ocr/')) return NEXT;
  const status = () => ({ ...ocrQueue.status(), remote: Boolean(req.cortexRemote) });
  if (p === '/api/ocr' && m === 'GET') return send(res, 200, status());
  if (p === '/api/ocr/install' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur installe la reconnaissance du texte." });
    if (req.cortexRemote) return send(res, 400, { error: FROM_AFAR });
    if (!ocr.isInstalled()) {
      let last = 0;
      ocr.install({ onProgress: () => { const now = Date.now(); if (now - last > 300) { last = now; broadcast({ type: 'ocr', ...ocrQueue.status() }); } } })
        .then(() => { broadcast({ type: 'ocr', ...ocrQueue.status(), justInstalled: true }); ocrQueue.kick(); },
          (e) => broadcast({ type: 'ocr', ...ocrQueue.status(), ...(e.message === 'Annulé' ? { cancelled: true } : { error: e.message }) }));
    }
    return send(res, 200, status());
  }
  if (p === '/api/ocr/cancel' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur arrête l'installation." });
    if (req.cortexRemote) return send(res, 400, { error: FROM_AFAR });
    ocr.cancel();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/ocr/remove' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur retire la reconnaissance du texte." });
    if (req.cortexRemote) return send(res, 400, { error: FROM_AFAR });
    ocrQueue.stop();
    ocr.getEngine().stop?.();
    try { await ocr.remove(); } catch (e) { return send(res, 400, { error: e.message }); }
    broadcast({ type: 'ocr', ...ocrQueue.status() });
    return send(res, 200, status());
  }
  if (p === '/api/ocr/settings' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle la reconnaissance du texte." });
    if (req.cortexRemote) return send(res, 400, { error: FROM_AFAR });
    const body = await readBody(req, 4096);
    ocr.saveSettings({ auto: typeof body.auto === 'boolean' ? body.auto : undefined });
    ocrQueue.kick(); // on: the pass starts; off: it stops after the file being read
    return send(res, 200, status());
  }
  // « Reconnaître le texte » on one file: first in line, even with the pass turned off; a file online only is read
  // (downloaded) because the user asked for that very file
  if (p === '/api/ocr/recognize' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne lance pas la reconnaissance : l'utilisateur la demande sur le fichier." });
    const { id } = await readBody(req, 4096);
    if (!id) return send(res, 400, { error: 'id requis' });
    try { return send(res, 200, { ...ocrQueue.recognize(String(id)), ...status() }); } catch (e) { return send(res, e.status || 500, { error: e.message }); }
  }
  return send(res, 404, { error: 'Unknown endpoint' });
};
