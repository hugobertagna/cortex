// Word, Excel and PowerPoint files: their bytes for the editors, the ONLYOFFICE editor (installed on the user's
// click, never in mode serveur), the grid of a workbook, what the assistant may read and edit (lib/office.js: the
// file open in its conversation only), the faithful preview, and « Exporter en PDF ».
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const office = require('../office');
const officePdf = require('../office-pdf');
const officePreview = require('../office-preview');
const onlyoffice = require('../onlyoffice');

const OFFICE_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const OFFICE_APP = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };
const officeExt = (id) => (/\.(docx|xlsx|pptx)$/i.exec(String(id)) || [])[1]?.toLowerCase() || null;

module.exports = async function officeRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, previews, broadcast, send, readBody, ooStatus, cloudOnly } = ctx;
  // ---------- Word, Excel and PowerPoint files ----------
  // the Excel / PowerPoint editor: its state, and its download when the user asks for it (never on its own)
  if (p === '/api/onlyoffice' && m === 'GET') return send(res, 200, await ooStatus(req.cortexRemote));
  if (p === '/api/onlyoffice/install' && m === 'POST') {
    if (req.cortexRemote) return send(res, 400, { error: (await ooStatus(true)).reason });
    if (!onlyoffice.isInstalled() && !onlyoffice.status().installing) {
      let last = 0;
      const tell = async (extra = {}) => broadcast({ type: 'onlyoffice', ...(await ooStatus()), ...extra });
      onlyoffice.install({ onProgress: (pr) => { const now = Date.now(); if (now - last > 300) { last = now; broadcast({ type: 'onlyoffice', installing: true, installed: false, step: pr.step, percent: pr.percent }); } } })
        .then(() => tell(), (e) => tell(e.message === 'Annulé' ? { cancelled: true } : { error: e.message }));
    }
    return send(res, 200, await ooStatus());
  }
  if (p.startsWith('/api/onlyoffice/') && req.cortexRemote) return send(res, 400, { error: (await ooStatus(true)).reason });
  if (p === '/api/onlyoffice/cancel' && m === 'POST') { onlyoffice.cancel(); return send(res, 200, { ok: true }); }
  if (p === '/api/onlyoffice/remove' && m === 'POST') {
    try { await onlyoffice.remove(); } catch (e) { return send(res, 400, { error: e.message }); }
    return send(res, 200, await ooStatus());
  }
  const officeFail = (e) => send(res, e.status || (e.code === 'locked' ? 423 : 500), { error: e.message, ...(e.cloud ? { cloud: true } : {}), ...(e.code === 'locked' ? { code: 'locked' } : {}) });
  if (p === '/api/office' && m === 'GET') {
    const id = String(q.get('id') || '');
    const n = vault.notes.get(id);
    const ext = n && n.kind === 'doc' ? officeExt(n.file) : null;
    if (!ext) return send(res, 404, { error: 'Document introuvable' });
    if (n.textStatus === 'pending') return send(res, 409, { error: 'Lecture du document en cours : réessaie dans quelques secondes', pending: true }); // the page waits for its 'change' event
    if (n.textStatus === 'cloud' || (ext !== 'docx' && await cloudOnly(n))) return send(res, 409, { error: "Ce document n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
    vault.trackFile(id);
    let buf, st;
    try { const full = vault.safePath(id); buf = fs.readFileSync(full); st = fs.statSync(full); } catch { return send(res, 404, { error: 'Document introuvable' }); }
    // X-Mtime: the page tells its own saves (same mtime as the PUT answer) from changes made elsewhere
    res.writeHead(200, { 'Content-Type': OFFICE_MIME[ext], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Mtime': String(st.mtimeMs) });
    return res.end(buf);
  }
  if (p === '/api/office' && m === 'PUT') {
    // baseMtime: the mtime of the file the editor's bytes come from; changed since -> 409 conflict, nothing written
    // fromDisk: the page puts back the disk's version it had set aside (« Prendre celle du disque »)
    const { id, data, typing, baseMtime, fromDisk } = await readBody(req, 60 * 1024 * 1024); // base64 of up to 40 MB
    const ext = officeExt(id);
    if (!id || typeof data !== 'string' || !ext) return send(res, 400, { error: 'id (.docx, .xlsx, .pptx) and data required' });
    const buf = Buffer.from(data, 'base64');
    // what the Excel / PowerPoint editor gives back is checked before it replaces the file: a zip with its main part
    if (ext !== 'docx') {
      const main = { xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[ext];
      let ok = false;
      try { ok = require('../ooxml').readZip(buf).names.includes(main); } catch { /* not a zip */ }
      if (!ok) return send(res, 400, { error: "Le fichier rendu par l'éditeur n'est pas un " + OFFICE_APP[ext] + ' valide : rien n\'a été écrit' });
    }
    if (baseMtime != null) {
      let now = null;
      try { now = fs.statSync(vault.safePath(String(id))).mtimeMs; } catch { /* gone: writeOffice says so */ }
      if (now != null && now !== Number(baseMtime)) return send(res, 409, { error: 'Le document a changé sur le disque', conflict: true, mtime: now });
    }
    try {
      const n = vault.writeOffice(String(id), buf, { reason: fromDisk ? 'external' : 'edit', typing: !!typing && !fromDisk });
      return send(res, 200, { ok: true, mtime: n.mtime });
    } catch (e) {
      if (e.code === 'locked') return send(res, 423, { error: 'Le document est ouvert dans ' + OFFICE_APP[ext] + ' : ferme-le pour enregistrer depuis Cortex', code: 'locked' });
      return send(res, 400, { error: e.message });
    }
  }
  if (p === '/api/office/outline' && m === 'GET') {
    const id = String(q.get('id') || '');
    if (!office.allowed(String(q.get('chatId') || ''), id)) return send(res, 403, { error: 'Claude ne peut lire que le fichier ouvert dans cette conversation' });
    // a workbook: the cells of one sheet (sheet), within a range (range)
    const opts = { sheet: q.get('sheet') || undefined, range: q.get('range') || undefined };
    try { return send(res, 200, office.outline(vault, id, opts)); } catch (e) { return officeFail(e); }
  }
  // the grid of a workbook (public/sheet-grid.js): one sheet's cells, and the cells the user types in it
  if (p === '/api/office/grid' && (m === 'GET' || m === 'POST')) {
    const body = m === 'POST' ? await readBody(req, 8 * 1024 * 1024) : null;
    const id = String((body ? body.id : q.get('id')) || '');
    const sheet = body ? body.sheet : q.get('sheet') || undefined;
    const n = vault.notes.get(id);
    if (!n || n.kind !== 'doc' || officeExt(n.file) !== 'xlsx') return send(res, 404, { error: 'Classeur introuvable' });
    if (n.textStatus === 'pending') return send(res, 409, { error: 'Lecture du classeur en cours : réessaie dans quelques secondes', pending: true });
    if (n.textStatus === 'cloud' || await cloudOnly(n)) return send(res, 409, { error: "Ce classeur n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
    try {
      if (!body) { vault.trackFile(id); return send(res, 200, office.grid(vault, id, sheet)); }
      return send(res, 200, office.gridEdit(vault, id, sheet, body.edits));
    } catch (e) { return officeFail(e); }
  }
  if (p === '/api/office/release' && m === 'POST') { // the page closed the file: Claude may no longer edit it
    const { id } = await readBody(req);
    office.release(String(id || ''));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/office/edit' && m === 'POST') {
    const { chatId, id, ops } = await readBody(req);
    try { return send(res, 200, office.edit(vault, String(chatId || ''), String(id || ''), ops)); } catch (e) { return officeFail(e); }
  }
  // the faithful preview of a workbook or a deck (the current file, or a version of its history with ts): PDF bytes
  if (p === '/api/office/preview' && m === 'GET') {
    const id = String(q.get('id') || '');
    const ts = q.get('ts');
    const n = vault.notes.get(id);
    if (!n || n.kind !== 'doc' || !/\.(xlsx|pptx)$/i.test(n.file)) return send(res, 404, { error: 'Document introuvable' });
    try {
      let got;
      if (ts) {
        const file = vault.history.getFilePath(id, ts);
        const v = file && /\.(xlsx|pptx)$/i.test(file) ? vault.history.list(id).find((x) => x.ts === String(ts)) : null;
        if (!v || !v.hash) return send(res, 404, { error: 'Version introuvable' });
        if (await cloudOnly({ file })) return send(res, 409, { error: "Cette version n'est pas encore sur ce PC (fichier en ligne)", cloud: true }); // the history may be synced too
        got = await previews.get(file, v.hash);
      } else {
        if (await cloudOnly(n)) return send(res, 409, { error: "Ce fichier n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", cloud: true });
        vault.trackFile(id, { local: true }); // a previewed file keeps its versions, even while its text is being read: local by its attributes (just above)
        got = await officePreview.previewFile(previews, n.file);
      }
      const buf = fs.readFileSync(got.pdf);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Preview-Method': got.method });
      return res.end(buf);
    } catch (e) {
      if (e.code === 'noconverter') return send(res, 501, { error: 'Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC', fallback: 'text' });
      if (e.code === 'ENOENT') return send(res, 404, { error: 'Document introuvable' });
      return send(res, 500, { error: e.message });
    }
  }
  // « Exporter en PDF »: CV.docx -> CV.pdf next to it (same folder, same source); also Ventes.xlsx, Deck.pptx.
  // The user's click allows replacing an online-only PDF.
  const pdfIdOf = (id) => String(id).replace(/\.(docx|xlsx|pptx)$/i, '.pdf');
  const exportable = async (id, exts = /\.docx$/i) => {
    const n = vault.notes.get(id);
    if (!exts.test(id) || !n || n.kind !== 'doc') throw Object.assign(new Error('Document introuvable'), { status: 404 });
    if (await cloudOnly(n)) throw Object.assign(new Error("Ce document n'est pas encore lu (fichier en ligne) : ouvre-le d'abord"), { status: 409, cloud: true });
    return n;
  };
  const putPdf = (pdfId, buf) => vault.replaceFile(pdfId, buf, { reason: 'export', allowCloud: true, create: true });
  if (p === '/api/office/export-pdf' && m === 'POST') {
    const { id } = await readBody(req);
    let dir;
    try {
      const n = await exportable(String(id || ''), /\.(docx|xlsx|pptx)$/i);
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pdf-'));
      const src = path.join(dir, path.basename(n.file));
      const dest = path.join(dir, 'export.pdf'); // a folder of Cortex: the converter deletes its destination first
      fs.copyFileSync(n.file, src); // a stable copy: the editor, Claude or Office may write the original meanwhile
      let method;
      try { method = await officePdf.toPdf(src, dest); } catch (e) {
        if (e.code !== 'noconverter') throw e;
        // Word: Electron prints the editor instead; Excel and PowerPoint have no such fallback
        if (/\.docx$/i.test(n.file)) return send(res, 501, { error: 'Ni Word ni LibreOffice ne sont installés : le PDF sera créé depuis l’aperçu de Cortex', fallback: 'print' });
        return send(res, 501, { error: 'Nécessite Microsoft Office ou LibreOffice sur ce PC' });
      }
      const buf = fs.readFileSync(dest);
      if (buf.slice(0, 5).toString('latin1') !== '%PDF-') throw new Error("Le PDF produit n'est pas valide");
      const pdfId = pdfIdOf(n.id);
      await putPdf(pdfId, buf);
      return send(res, 200, { ok: true, pdfId, method });
    } catch (e) {
      return officeFail(e.code === 'locked' ? Object.assign(e, { message: 'Le PDF est ouvert dans une autre application : ferme-le pour le remplacer' }) : e.status ? e : Object.assign(e, { status: 500 }));
    } finally { if (dir) officePdf.rmQuiet(dir); }
  }
  if (p === '/api/office/pdf' && m === 'PUT') { // the PDF made by Electron's printToPDF (no Word, no LibreOffice)
    const { id, data } = await readBody(req, 60 * 1024 * 1024);
    try {
      const n = await exportable(String(id || ''));
      const buf = Buffer.from(String(data || ''), 'base64');
      if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return send(res, 400, { error: "Le PDF produit n'est pas valide" });
      const pdfId = pdfIdOf(n.id);
      await putPdf(pdfId, buf);
      return send(res, 200, { ok: true, pdfId });
    } catch (e) { return officeFail(e.code === 'locked' ? Object.assign(e, { message: 'Le PDF est ouvert dans une autre application : ferme-le pour le remplacer' }) : e.status ? e : Object.assign(e, { status: 400 })); }
  }
  return NEXT;
};
