// The assistant's right to edit a Word document, and the edit itself.
// One document per chat: the chat opened on a .docx may edit that one, nothing else.
const fs = require('fs');
const { docxOutline, docxEdit } = require('./docx-edit');
const { MAX_DOC_BYTES } = require('./docs');

const grants = new Map(); // chatId -> id of the document the chat may edit

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

function grant(chatId, id) { grants.set(String(chatId), String(id)); }
function allowed(chatId, id) { return grants.get(String(chatId)) === String(id) && /\.docx$/i.test(String(id)); }

// the bytes of a .docx that is on this PC (never one that is online only), for the outline and the edit
function readDocx(vault, id) {
  const n = vault.notes.get(String(id));
  if (!n || n.kind !== 'doc' || !/\.docx$/i.test(n.file)) throw fail(400, 'Seuls les documents Word (.docx) se modifient');
  if (n.textStatus === 'cloud' || n.textStatus === 'pending') throw fail(409, "Ce document n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", { cloud: true });
  const full = vault.safePath(n.id);
  if (fs.statSync(full).size > MAX_DOC_BYTES) throw fail(400, 'Document trop gros (max ' + Math.round(MAX_DOC_BYTES / 1048576) + ' Mo)');
  return fs.readFileSync(full);
}

function outline(vault, id) { return docxOutline(readDocx(vault, id)); }

function edit(vault, chatId, id, ops) {
  if (!allowed(chatId, id)) throw fail(403, 'Claude ne peut modifier que le document ouvert dans cette conversation');
  if (!Array.isArray(ops) || !ops.length) throw fail(400, 'ops requis');
  const buf = readDocx(vault, id);
  let out;
  try { out = docxEdit(buf, ops); } catch (e) { throw fail(400, e.message); }
  try { vault.writeOffice(id, out, { reason: 'ai' }); } catch (e) {
    if (e.code === 'locked') throw fail(423, 'Le fichier est ouvert dans Word : ferme-le pour que Claude le modifie', { code: 'locked' });
    throw e;
  }
  return { ok: true, id: String(id), changed: ops.length };
}

module.exports = { grant, allowed, outline, edit };
