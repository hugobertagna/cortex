// The assistant's right to edit a Word, Excel or PowerPoint file, and the edit itself.
// One file per chat, and only while it is open in Cortex: each message sets the right from its context (the
// .docx, .xlsx or .pptx open, or none), and the page takes it back when the file closes (release).
const fs = require('fs');
const { docxOutline, docxEdit } = require('./docx-edit');
const { xlsxOutline, xlsxGrid, xlsxEdit } = require('./xlsx-edit');
const { pptxOutline, pptxEdit } = require('./pptx-edit');
const { MAX_DOC_BYTES } = require('./docs');

// one engine per format, chosen from the extension
const ENGINES = {
  docx: { app: 'Word', outline: (buf) => docxOutline(buf), edit: docxEdit },
  xlsx: { app: 'Excel', outline: (buf, { sheet, range } = {}) => xlsxOutline(buf, { sheet, range }), edit: xlsxEdit },
  pptx: { app: 'PowerPoint', outline: (buf) => pptxOutline(buf), edit: pptxEdit },
};
const formatOf = (id) => { const m = /\.(docx|xlsx|pptx)$/i.exec(String(id)); return m ? m[1].toLowerCase() : null; };
const appOf = (id) => ENGINES[formatOf(id)]?.app || null;

const grants = new Map(); // chatId -> id of the file the chat may edit

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

function grant(chatId, id) { grants.set(String(chatId), String(id)); }
function revoke(chatId) { grants.delete(String(chatId)); }
// the file is no longer open in Cortex: no chat may edit it any more
function release(id) { for (const [chatId, g] of grants) if (g === String(id)) grants.delete(chatId); }
function allowed(chatId, id) { return grants.get(String(chatId)) === String(id) && !!formatOf(id); }

// the bytes of a .docx / .xlsx / .pptx that is on this PC (never one that is online only), for the outline and the edit
function readOffice(vault, id) {
  const n = vault.notes.get(String(id));
  if (!n || n.kind !== 'doc' || !formatOf(n.file)) throw fail(400, 'Seuls les fichiers Word, Excel ou PowerPoint (.docx, .xlsx, .pptx) se modifient');
  if (n.textStatus === 'cloud' || n.textStatus === 'pending') throw fail(409, "Ce fichier n'est pas encore lu (fichier en ligne) : ouvre-le d'abord", { cloud: true });
  const full = vault.safePath(n.id);
  if (fs.statSync(full).size > MAX_DOC_BYTES) throw fail(400, 'Fichier trop gros (max ' + Math.round(MAX_DOC_BYTES / 1048576) + ' Mo)');
  return { buf: fs.readFileSync(full), engine: ENGINES[formatOf(n.file)] };
}

// opts: { sheet, range } for a workbook (the cells of one sheet, at most 500 per call)
function outline(vault, id, opts = {}) {
  const { buf, engine } = readOffice(vault, id);
  try { return engine.outline(buf, opts); } catch (e) { throw fail(400, e.message); }
}

function edit(vault, chatId, id, ops) {
  if (!allowed(chatId, id)) throw fail(403, 'Claude ne peut modifier que le fichier ouvert dans cette conversation');
  if (!Array.isArray(ops) || !ops.length) throw fail(400, 'ops requis');
  const { buf, engine } = readOffice(vault, id);
  let out;
  try { out = engine.edit(buf, ops); } catch (e) { throw fail(400, e.message); }
  try { vault.writeOffice(id, out, { reason: 'ai' }); } catch (e) {
    if (e.code === 'locked') throw fail(423, `Le fichier est ouvert dans ${engine.app} : ferme-le pour que Claude le modifie`, { code: 'locked' });
    throw e;
  }
  return { ok: true, id: String(id), changed: ops.length };
}

// ---------- the workbook grid of the page (public/sheet-grid.js): the user's own typing, never the assistant's ----------
const GRID_EDITS = 5000; // cells written by one request (a paste)
function readBook(vault, id) {
  if (formatOf(id) !== 'xlsx') throw fail(400, 'Seuls les classeurs Excel (.xlsx) s\'ouvrent dans la grille');
  return readOffice(vault, id).buf;
}
// -> { sheets, sheet, used, merged, tables, cols, cells, truncated, recalc, mtime }
function grid(vault, id, sheet) {
  const buf = readBook(vault, id);
  let out;
  try { out = xlsxGrid(buf, { sheet }); } catch (e) { throw fail(400, e.message); }
  return { ...out, mtime: vault.notes.get(String(id)).mtime };
}
// edits: [{ ref: "B2", value, numFmt }], value as the engine takes it (number, boolean, text, "=FORMULA", { date }, null)
// applied to the file as it is on the disk now, so a change made elsewhere meanwhile is never undone
function gridEdit(vault, id, sheet, edits) {
  if (typeof sheet !== 'string' || !sheet) throw fail(400, 'sheet requis');
  if (!Array.isArray(edits) || !edits.length) throw fail(400, 'edits requis');
  if (edits.length > GRID_EDITS) throw fail(400, `Trop de cellules d'un coup (au plus ${GRID_EDITS})`);
  const ops = [];
  for (const e of edits) {
    const ref = String(e && e.ref || '');
    if (!/^[A-Za-z]{1,3}[0-9]{1,7}$/.test(ref)) throw fail(400, `cellule « ${ref} » invalide`);
    if ('value' in e) ops.push({ op: 'set_cells', sheet, ref, values: [[e.value === undefined ? null : e.value]] });
    if (e.numFmt != null) ops.push({ op: 'format', sheet, ref, numFmt: e.numFmt });
  }
  if (!ops.length) throw fail(400, 'edits requis');
  const buf = readBook(vault, id);
  let out;
  // the engine's reason, without its « opération N (set_cells) » and what it tells the assistant
  try { out = xlsxEdit(buf, ops); } catch (e) { throw fail(400, e.message.replace(/^opération \d+ \([\w?]+\) : /, '').replace(", pas par l'assistant", '')); }
  if (!out.equals(buf)) {
    try { vault.writeOffice(id, out, { reason: 'edit', typing: true }); } catch (e) {
      if (e.code === 'locked') throw fail(423, 'Le classeur est ouvert dans Excel : ferme-le pour enregistrer depuis Cortex', { code: 'locked' });
      throw fail(400, e.message);
    }
  }
  return grid(vault, id, sheet);
}

module.exports = { grant, revoke, release, allowed, outline, edit, appOf, grid, gridEdit };
