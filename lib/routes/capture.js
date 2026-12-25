// « Note rapide » of the phone (lib/capture.js): a line in today's journal, the user's own words only; a photo taken on
// the phone (lib/capture-photo.js), filed with its line; the images of a note shown on the phone (never a file online only).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const path = require('path');
const captureLib = require('../capture');
const photoLib = require('../capture-photo');
const readLaterLib = require('../read-later');

const readingNow = new Set(); // the links being kept: a double click does not keep the page twice

// the photo travels as base64 in JSON (as /api/import and /api/asset): 4 bytes for 3, plus the caption
const PHOTO_BODY = Math.ceil(photoLib.MAX_PHOTO / 3) * 4 + 64 * 1024;
const NOTE_IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

module.exports = async function captureRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, send, readBody, dailyBody, serveVaultFile, once } = ctx;
  // « Note rapide » (the phone, typed or dictated): a line « - HH:MM texte » under « ## Notes rapides » of today's
  // note (this PC's clock), nothing else touched; the user's own words only, never the assistant
  // where it goes: today's note of this PC (« Journal du jour » of the phone), nothing created
  // once: this server knows the id of a line sent twice (lib/once.js), asked by the quick capture of a PC (lib/capture-app.js)
  if (p === '/api/capture' && m === 'GET') { const id = captureLib.todayId(); return send(res, 200, { id, exists: vault.exists(id), once: true }); }
  if (p === '/api/capture' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant n'écrit pas de note rapide : il propose une note sur une carte." });
    const b = await readBody(req, 64 * 1024);
    try {
      const r = await once.run(p, b.once, () => captureLib.capture(vault, b.text, { newNote: dailyBody }));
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
  if (p === '/api/read-later' && m === 'GET') return send(res, 200, { pages: readLaterLib.recent(vault, 100) }); // the pages kept: the phone's list
  // « Lire plus tard » : a web page kept as a note of « Lire plus tard/ » (lib/read-later.js), fetched now, at the user's
  // gesture (the quick capture window, the phone, the PC); never an address of this PC or of a private network
  if (p === '/api/read-later' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne garde pas de page web dans les notes : seul l'utilisateur en enregistre une." });
    const b = await readBody(req, 16 * 1024);
    const url = String(b.url ?? '').trim();
    const keep = async () => {
      if (readingNow.has(url)) throw Object.assign(new Error('Cette page est déjà en cours d\'enregistrement.'), { status: 409 });
      readingNow.add(url);
      try { return await readLaterLib.readLater(vault, url, { newNote: dailyBody }); } finally { readingNow.delete(url); }
    };
    try {
      const r = await once.run(p, b.once, keep);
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
