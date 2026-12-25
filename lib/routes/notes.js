// The notes and files of the folder of notes: the list, one note read, written, created or deleted (to the
// trash: lib/vault.js remove; the assistant never deletes, X-Cortex-Chat -> 403), the files next to the notes,
// a PDF or image dropped in, folders, renaming, the map (graph), tags, templates, and « Note du jour ».
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { winSafeName } = require('../names');
const fs = require('fs');
const path = require('path');
const { GEN_TAG } = require('../hubs');
const { TYPE_LABEL } = require('../docs');
const ocrLib = require('../ocr');
const tasksLib = require('../tasks');
const { writable } = require('../phone-note');
const { level } = require('../note-folders');
const machine = require('../machine');
const JournalCal = require('../../public/journal-cal');

const FILE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.pdf']);

module.exports = async function notesRoutes(ctx) {
  const { req, res, p, q, m, NEXT, VAULT_DIR, vault, send, readBody, serveVaultFile, allowedFile, resolveFile, today, fillTemplate, dailyBody, noteSummary, ASSET_EXT, cloudOnly, fileCloudOnly, CLOUD_FILE } = ctx;
  if (p === '/api/notes' && m === 'GET' && q.get('recent')) { // the phone's « Notes » before a search: the notes changed last
    const max = Math.min(Math.max(Number(q.get('recent')) || 30, 1), 100);
    // Markdown notes the user writes: no template, no hub or theme rewritten by Cortex (lib/hubs.js)
    const recent = [...vault.notes.values()].filter((n) => (n.kind || 'md') === 'md' && !n.isTemplate && n.frontmatter?.generated !== GEN_TAG)
      .sort((a, b) => b.mtime - a.mtime).slice(0, max);
    return send(res, 200, { notes: recent.map(noteSummary) });
  }
  if (p === '/api/notes' && m === 'GET' && q.has('folder')) { // the phone's « Dossiers »: one folder, one level
    const r = level(vault, q.get('folder'), noteSummary);
    return r ? send(res, 200, r) : send(res, 404, { error: "Ce dossier n'est plus là, ou il est vide." });
  }
  if (p === '/api/notes' && m === 'GET') {
    const list = [...vault.notes.values()].map(noteSummary).sort((a, b) => a.id.localeCompare(b.id));
    const folders = new Set();
    const walk = (dir, rel) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === '_brain' || e.name === 'node_modules') continue;
        const r = rel ? rel + '/' + e.name : e.name;
        folders.add(r);
        walk(path.join(dir, e.name), r);
      }
    };
    walk(VAULT_DIR, '');
    // folders of mounted sources: derived from their notes (no deep walk of big trees)
    for (const n of list) {
      const parts = n.folder ? n.folder.split('/') : [];
      for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'));
    }
    // explorer roots: disks first, then cloud drives, then folders; a source inside another one
    // (OneDrive inside C:\) also shows as a shortcut at its place in the bigger one
    const spaces = vault.mounts.map((x) => {
      const parent = vault.mounts.filter((o) => o !== x && o.path.length < x.path.length && machine.within(x.path, o.path)).sort((a, b) => b.path.length - a.path.length)[0];
      return {
        name: x.name, label: x.label, hidden: x.hidden,
        kind: /^[A-Za-z]:[\\/]?$/.test(x.path) ? 'disk' : x.at?.cloud ? 'cloud' : 'folder',
        inside: parent ? { name: parent.name, rel: path.relative(parent.path, x.path).split(path.sep).join('/') } : null,
      };
    });
    return send(res, 200, { notes: list, folders: [...folders].sort(), spaces });
  }
  if (p === '/api/note' && m === 'GET') {
    const n = vault.read(q.get('id'));
    if (!n) return send(res, 404, { error: 'Note not found' });
    // text=1 (the phone): only the text Cortex has already read, a PDF's too; never the file itself (online only or not)
    const textOnly = q.get('text') === '1';
    if (n.kind === 'pdf' && !textOnly) vault.trackFile(n.id); // opened in Cortex: its versions survive a regeneration outside (nothing for online-only files)
    // a file online only has no address to load: the page shows « Lire ce fichier », never downloads it by itself
    const fileUrl = !textOnly && (n.kind === 'pdf' || n.ocr?.image) && !(await cloudOnly(n)) ? { fileUrl: '/api/file?id=' + encodeURIComponent(n.id) } : {};
    const extra = n.kind === 'pdf' ? { numPages: n.numPages, textStatus: n.textStatus, textError: n.textError || null, size: n.size, ...fileUrl, filePath: n.file }
      : n.kind === 'mail' ? { mail: n.mail } : n.kind === 'event' ? { event: n.event } : n.kind === 'remote' ? { remote: n.remote } : n.kind === 'drive' ? { drive: n.drive }
      : n.kind === 'doc' ? { docType: n.docType, typeLabel: n.ocr?.image ? 'Image' : TYPE_LABEL['.' + n.docType], textStatus: n.textStatus, textError: n.textError || null, size: n.size, filePath: n.file, ...fileUrl }
        : n.textStatus ? { textStatus: n.textStatus } : {}; // a note of a cloud folder, online only or being checked
    if (n.ocr) extra.ocr = n.ocr; // text recognized on this PC (lib/ocr.js): { image } or { pages, limited }
    else if (n.kind === 'pdf' && n.textStatus !== 'pending' && n.textStatus !== 'cloud') extra.blankPages = ocrLib.blankPages(n.pages).length; // pages a recognition could read
    let content = n.kind === 'pdf' && !textOnly ? '' : n.content;
    const cut = textOnly && typeof content === 'string' && content.length > 300000;
    if (cut) content = content.slice(0, 300000);
    // tasks: its checkboxes are the user's to tick (lib/tasks.js: a note of the folder of notes, not of a plugged folder)
    return send(res, 200, { ...noteSummary(n), ...extra, frontmatter: n.frontmatter, content, ...(cut ? { truncated: true } : {}), tasks: tasksLib.isOwnNote(n), ...(textOnly && writable(n) ? { writable: true } : {}), outgoing: vault.outgoing(n.id), backlinks: vault.backlinks(n.id) });
  }
  // a file of the vault: by note id (PDF) or relative to a note (images/PDFs referenced in Markdown)
  if (p === '/api/file') {
    let full = null;
    if (q.get('id')) { const n = vault.read(q.get('id')); full = n?.file && allowedFile(n.file) ? n.file : null; }
    else full = resolveFile(q.get('from'), q.get('src'));
    if (!full) return send(res, 404, { error: 'File not found' });
    if (q.get('as') === 'id') return send(res, 200, { id: vault.toId(full), indexed: vault.notes.has(vault.toId(full)) });
    if (await fileCloudOnly(full)) return send(res, 409, { error: CLOUD_FILE }); // the same rule as /api/note-image
    return serveVaultFile(res, full);
  }
  // drop a PDF (or image) into the current folder
  if (p === '/api/import' && m === 'POST') {
    const { folder, name, data } = await readBody(req, 90 * 1024 * 1024);
    const clean = winSafeName(name); // « CON.pdf », U+202E, refused characters: a name every PC takes (lib/names.js)
    if (!FILE_EXT.has(path.extname(clean).toLowerCase())) return send(res, 400, { error: 'Type de fichier non pris en charge' });
    let dir = VAULT_DIR;
    if (folder && folder !== '~') {
      const head = String(folder).split('/')[0];
      const mnt = vault.mounts.find((x) => x.name === head);
      const b = mnt ? mnt.path : VAULT_DIR;
      const d = path.resolve(b, mnt ? String(folder).slice(head.length + 1) : String(folder));
      if (d === b || d.startsWith(b + path.sep)) dir = d;
    } else if (/\.pdf$/i.test(clean)) dir = path.join(VAULT_DIR, 'PDF');
    if (!vault.containedReal(dir)) return send(res, 400, { error: 'Dossier hors du dossier de notes' }); // through a link or a junction
    fs.mkdirSync(dir, { recursive: true });
    let target = path.join(dir, clean);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, clean.replace(/(\.\w+)$/, ` (${i})$1`));
    fs.writeFileSync(target, Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64'));
    const note = /\.pdf$/i.test(target) ? vault._loadPdf(target) : null;
    return send(res, 200, { ok: true, id: note ? note.id : vault.toId(target), path: target });
  }
  if (p === '/api/note' && m === 'PUT') {
    // baseMtime: what the page started from (409 with the text of the disk if it changed since); aside: see vault.write
    const { id, content, baseMtime, aside } = await readBody(req);
    if (!id || typeof content !== 'string') return send(res, 400, { error: 'id and content required' });
    let n;
    try { n = vault.write(id, content, { baseMtime: baseMtime == null ? null : Number(baseMtime), aside: typeof aside === 'string' ? aside : null }); } catch (e) {
      if (e.conflict) return send(res, 409, { error: e.message, conflict: true, content: e.content, mtime: e.mtime });
      throw e;
    }
    return send(res, 200, { ok: true, id: n.id, mtime: n.mtime });
  }
  if (p === '/api/note' && m === 'POST') {
    const { id, template, content } = await readBody(req);
    if (!id) return send(res, 400, { error: 'id required' });
    if (vault.exists(id)) return send(res, 409, { error: 'Une note avec ce nom existe déjà' });
    const title = id.split('/').pop();
    let body = content ?? `# ${title}\n\n`;
    if (template) {
      const t = vault.read(template);
      if (t) body = fillTemplate(t.content, title);
    }
    const n = vault.write(id, body);
    return send(res, 200, { ok: true, id: n.id });
  }
  if (p === '/api/note' && m === 'DELETE') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne supprime pas de note." });
    try { return send(res, 200, { ok: true, ...vault.remove(q.get('id')) }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/folder' && m === 'POST') {
    const { path: folder } = await readBody(req);
    const full = path.resolve(VAULT_DIR, String(folder || ''));
    if (!full.startsWith(VAULT_DIR + path.sep)) return send(res, 400, { error: 'Invalid folder' });
    fs.mkdirSync(full, { recursive: true });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/rename' && m === 'POST') {
    const { from, to } = await readBody(req);
    const r = vault.rename(from, to);
    return send(res, 200, { ok: true, ...r });
  }
  if (p === '/api/graph') {
    return send(res, 200, vault.graph({ includeTags: q.get('tags') === '1', includeGhosts: q.get('ghosts') !== '0' }));
  }
  if (p === '/api/neighbors') return send(res, 200, vault.neighbors(q.get('id'), Number(q.get('depth') || 1)));
  // read an online-only PDF / document anyway (Windows downloads it from OneDrive, Google Drive...)
  if (p === '/api/cloud-read' && m === 'POST') {
    const { id } = await readBody(req);
    try { vault.readCloudFile(String(id || '')); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/tags') return send(res, 200, vault.tags());
  if (p === '/api/stats') return send(res, 200, vault.stats());
  if (p === '/api/templates') {
    return send(res, 200, [...vault.notes.values()].filter((n) => n.isTemplate).map((n) => ({ id: n.id, name: n.name })));
  }
  if (p === '/api/asset' && m === 'POST') {
    const { name, data } = await readBody(req);
    const ext = path.extname(name || '').toLowerCase();
    if (!ASSET_EXT.has(ext)) return send(res, 400, { error: 'Unsupported file type' });
    const rel = vault.saveAsset(name, Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64'));
    return send(res, 200, { ok: true, path: rel });
  }
  if (p === '/api/daily' && m === 'POST') {
    // « Journal du jour », or a day of the calendar (panel Journal): the user's click; the assistant proposes a « Note » card
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne crée pas de note du jour : il propose une note sur une carte." });
    // optional { date: "YYYY-MM-DD" } from the calendar (a day that exists, years 1900 to 2199); default = today (local time)
    const body = await readBody(req, 4 * 1024).catch(() => ({}));
    let date = today();
    if (body.date !== undefined) {
      const d = String(body.date);
      if (!JournalCal.isDay(d)) return send(res, 400, { error: 'Date invalide : un jour qui existe, au format AAAA-MM-JJ.' });
      date = d;
    }
    const id = 'Journal/' + date;
    if (!vault.exists(id)) vault.write(id, dailyBody(date));
    return send(res, 200, { ok: true, id });
  }
  return NEXT;
};
