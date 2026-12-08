// Drawings (schémas, .excalidraw files, lib/drawing.js): read by the page's editor, written by it (with versions),
// a new one made by the user. Writing and making one are the user's: refused to the assistant (X-Cortex-Chat).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const fs = require('fs');
const drawing = require('../drawing');
const { winSafeName } = require('../names');

const CLOUD = "Ce schéma n'est pas encore lu (fichier en ligne) : « Lire ce fichier » le télécharge.";
const TOO_BIG = 'Schéma trop lourd : 10 Mo au plus, images comprises. Retire ou réduis une image.';

module.exports = async function drawingRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, send, readBody, cloudOnly } = ctx;
  if (!p.startsWith('/api/drawing')) return NEXT;
  const drawingNote = (id) => {
    const n = vault.notes.get(String(id || ''));
    return n && n.kind === 'doc' && n.docType === 'excalidraw' ? n : null;
  };

  // the scene of a drawing, and the mtime of the file it comes from (the page tells its own saves from changes
  // made elsewhere). Never an online-only file (that would download it).
  if (p === '/api/drawing' && m === 'GET') {
    const n = drawingNote(q.get('id'));
    if (!n) return send(res, 404, { error: 'Schéma introuvable' });
    if (await cloudOnly(n)) return send(res, 409, { error: CLOUD, cloud: true });
    let text, st;
    try {
      const full = vault.safePath(n.id);
      st = fs.statSync(full);
      if (st.size > 40 * 1024 * 1024) return send(res, 413, { error: 'Schéma trop lourd pour être ouvert ici' });
      text = fs.readFileSync(full, 'utf8');
    } catch { return send(res, 404, { error: 'Schéma introuvable' }); }
    let scene;
    if (!text.trim()) scene = drawing.EMPTY(); // a file just made by hand
    // cleaned as for a write: a picture that is an address rather than a data: URL (a file made elsewhere) never reaches the page
    else try { scene = drawing.clean(drawing.parse(text)); } catch (e) { return send(res, 422, { error: e.message }); }
    vault.trackFile(n.id); // the state before the first edit is kept in the versions
    return send(res, 200, { id: n.id, scene, mtime: st.mtimeMs });
  }

  // the editor's scene -> the file (cleaned, lib/drawing.js), over the state it was read from (baseMtime)
  if (p === '/api/drawing' && m === 'PUT') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne dessine pas dans les schémas : c'est l'utilisateur qui les modifie." });
    let body;
    try { body = await readBody(req, drawing.MAX_DRAWING_BYTES + 4 * 1024 * 1024); } catch (e) {
      if (e.tooBig) return send(res, 413, { error: TOO_BIG });
      throw e;
    }
    const { id, scene, baseMtime, typing } = body;
    const n = drawingNote(id);
    if (!n) return send(res, 404, { error: 'Schéma introuvable' });
    let text;
    try { text = drawing.serialize(scene); } catch (e) { return send(res, e.tooBig ? 413 : 400, { error: e.message }); }
    if (baseMtime != null) {
      let now = null;
      try { now = fs.statSync(vault.safePath(n.id)).mtimeMs; } catch { /* gone: writeDrawing says so */ }
      if (now != null && now !== Number(baseMtime)) return send(res, 409, { error: 'Le schéma a changé sur le disque', conflict: true, mtime: now });
    }
    try {
      const isOnline = await vault.cloudCheck().isCloudOnly(n.file);
      const note = vault.writeDrawing(n.id, text, { reason: 'edit', typing: typing !== false, cloudOnly: isOnline });
      return send(res, 200, { ok: true, mtime: note.mtime });
    } catch (e) {
      if (e.code === 'locked') return send(res, 423, { error: 'Le schéma est ouvert dans une autre application : ferme-la pour enregistrer', code: 'locked' });
      return send(res, 400, { error: e.message });
    }
  }

  // « Nouveau schéma »: an empty drawing in a folder of the notes, under a name valid on Windows (« (2) » if taken)
  if (p === '/api/drawing/new' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne crée pas de schéma : c'est l'utilisateur qui le fait." });
    const { folder = '', name } = await readBody(req, 64 * 1024);
    const base = winSafeName(String(name || '').replace(/\.excalidraw$/i, ''), { fallback: 'Schéma', max: 120 });
    const dir = String(folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (dir.split('/').some((s) => s === '..' || s === '.') || /^(_brain|\.trash)(\/|$)/i.test(dir)) return send(res, 400, { error: 'Dossier invalide' });
    if (dir.split('/').some((s) => s && winSafeName(s) !== s)) return send(res, 400, { error: 'Nom de dossier invalide sous Windows' });
    try {
      const note = vault.createDrawing((dir ? dir + '/' : '') + base + '.excalidraw', drawing.serialize(drawing.EMPTY()));
      return send(res, 200, { ok: true, id: note.id });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  return NEXT;
};
