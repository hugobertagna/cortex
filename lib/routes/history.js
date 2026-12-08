// The versions of a note or a file (lib/history.js): the list, one version, and a version put back (the
// current state is kept first).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const office = require('../office');

// content type of an old version of an Office file (/api/history/file)
const OFFICE_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

module.exports = async function historyRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, send, readBody } = ctx;
  // ---------- version history ----------
  if (p === '/api/history' && m === 'GET') {
    const id = vault.read(q.get('id'))?.id || q.get('id');
    const versions = vault.history.list(id);
    // Word / PDF: hash of the file as it is now, to mark « version actuelle » (never read when online only)
    let currentHash = null;
    if (versions.some((v) => v.ext !== 'md')) {
      const n = vault._versionable(id);
      if (n) { try { currentHash = crypto.createHash('sha1').update(fs.readFileSync(n.file)).digest('hex'); } catch { /* unreadable */ } }
    }
    return send(res, 200, { id, versions, currentHash });
  }
  if (p === '/api/history/version' && m === 'GET') {
    const content = vault.history.get(q.get('id'), q.get('ts'));
    return content == null ? send(res, 404, { error: 'Version introuvable' }) : send(res, 200, { content });
  }
  if (p === '/api/history/file' && m === 'GET') {
    const f = vault.history.getFilePath(String(q.get('id') || ''), q.get('ts'));
    if (!f) return send(res, 404, { error: 'Version introuvable' });
    const type = /\.pdf$/i.test(f) ? 'application/pdf' : OFFICE_TYPES[(/\.(docx|xlsx|pptx)$/i.exec(f) || [])[1]?.toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); // a PDF shows in the history's viewer
    return res.end(fs.readFileSync(f));
  }
  if (p === '/api/history/restore' && m === 'POST') {
    const { id, ts } = await readBody(req);
    const bin = vault.history.getFilePath(id, ts);
    if (bin) { // Word / Excel / PowerPoint / PDF: the current state is kept first (writeOffice / replaceFile snapshot it), then the version comes back
      try {
        const buf = fs.readFileSync(bin);
        const n = /\.(docx|xlsx|pptx)$/i.test(String(id)) ? vault.writeOffice(id, buf, { reason: 'restore' })
          : /\.excalidraw$/i.test(String(id)) ? vault.writeDrawing(id, buf, { reason: 'restore', cloudOnly: await vault.cloudCheck().isCloudOnly(vault.safePath(id)) })
            : await vault.replaceFile(id, buf, { reason: 'restore' });
        return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
      } catch (e) {
        if (e.code === 'locked') return send(res, 423, { error: `Le fichier est ouvert dans ${office.appOf(id) || 'une autre application'} : ferme-le pour restaurer`, code: 'locked' });
        return send(res, 400, { error: e.message });
      }
    }
    const content = vault.history.get(id, ts);
    if (content == null) return send(res, 404, { error: 'Version introuvable' });
    const n = vault.write(id, content, { force: true, reason: 'restore' }); // the replaced version stays in the history
    return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
  }
  return NEXT;
};
