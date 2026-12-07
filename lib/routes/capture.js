// « Note rapide » of the phone (lib/capture.js): a line in today's journal, the user's own words only; a photo taken on
// the phone (lib/capture-photo.js), filed with its line; the images of a note shown on the phone (never a file online only).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const path = require('path');
const captureLib = require('../capture');
const photoLib = require('../capture-photo');

// the photo travels as base64 in JSON (as /api/import and /api/asset): 4 bytes for 3, plus the caption
const PHOTO_BODY = Math.ceil(photoLib.MAX_PHOTO / 3) * 4 + 64 * 1024;
const NOTE_IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

module.exports = async function captureRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, send, readBody, dailyBody, serveVaultFile } = ctx;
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
  // a photo of the phone (mode serveur: a session of the Cortex password): { data: base64, caption }
  // -> Journal/Photos/AAAA-MM-JJ HH-MM-SS.jpg and its line in today's journal; encoded again, without EXIF
  if (p === '/api/capture/photo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant n'ajoute pas de photo au journal : seul l'utilisateur en prend une." });
    let b;
    try { b = await readBody(req, PHOTO_BODY); } catch (e) {
      if (e.tooBig) return send(res, 413, { error: `Photo trop lourde : ${photoLib.MAX_PHOTO / 1048576} Mo au plus.` });
      return send(res, 400, { error: "La photo n'est pas arrivée entière : réessaie." });
    }
    if (typeof b.data !== 'string' || !b.data) return send(res, 400, { error: 'Aucune photo reçue.' });
    const bytes = Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64');
    try {
      const r = await photoLib.capturePhoto(vault, bytes, { caption: typeof b.caption === 'string' ? b.caption : '', newNote: dailyBody });
      return send(res, 200, { ok: true, ...r });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  // an image of a note read on the phone (![[photo.jpg]], ![](img/x.png)), found like the PC finds it (vault.resolveFile)
  // but never a file « en ligne uniquement » (reading it would download it): 409, and the phone only names it
  if (p === '/api/note-image' && m === 'GET') {
    const full = vault.resolveFile(q.get('from'), q.get('src'));
    if (!full || !NOTE_IMAGE.has(path.extname(full).toLowerCase())) return send(res, 404, { error: 'Image introuvable' });
    if (await vault.cloudCheck().isCloudOnly(full)) return send(res, 409, { error: 'Image « en ligne uniquement » : ouvre-la sur le PC.' });
    return serveVaultFile(res, full);
  }
  return NEXT;
};
