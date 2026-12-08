// « Réviser ce document » (public/review.js, public/app/review.js, the phone's note view): where a document stands
// before the assistant is asked to summarize it and prepare flashcards. Read from what the vault already knows,
// nothing is read nor downloaded here: a file « en ligne uniquement » waits for « Lire ce fichier », a scanned PDF
// or a picture without text waits for « Reconnaître le texte » (lib/ocr.js), on the user's click.
//   state: ready | cloud (online only) | reading (its text is being read) | scan (no text yet: recognition first)
//          | ocr (being recognized, or waiting in line after a click) | empty (no text at all) | error | unsupported
// The deck of the cards: a subject found in the document's folders (« Cours/Maths/… »), else in its name, among the
// usual ones and the user's own (lib/tasks.js subjects); a name of the user's subjects or of task-parse.js, never a
// piece of text of the document itself (its name may come from anyone: an attachment).
'use strict';
const path = require('path');
const P = require('../public/task-parse.js');
const S = require('../public/school.js');
const tasksLib = require('./tasks');
const { isImage } = require('./ocr');

// documents worth revising: text, Word, PowerPoint, LibreOffice; not a spreadsheet
const DOC_TYPES = new Set(['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'txt', 'md']);
const LONG_CHARS = 40000; // beyond this, the assistant reads it in parts
const LONG_PAGES = 12;
const FEW_WORDS = 80; // a note with photos and fewer words of its own than this: its photos are what is revised
const MAX_PHOTOS = 10;

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const SCHOOL = /(?<![\p{L}\d])(cours|chapitres?|lecons?|le[çc]ons?|revisions?|polys?|polycopies?|fiches?|td|tp|devoirs?|classe|lycee|college|fac|bac|brevet)(?![\p{L}\d])/u;

// the subject of a document: its folders first (the deepest), then its own name
function subjectOf(vault, note) {
  const known = tasksLib.subjects(vault);
  const parts = String(note.id).split('/');
  const name = parts.pop().replace(/\.[a-z0-9]{1,5}$/i, '');
  const school = SCHOOL.test(P.plain(parts.join(' ') + ' ' + name)) ? ' cours' : ''; // « Histoire » alone is a school subject only near school words
  for (const seg of [...parts.reverse().map((s) => s.replace(/^@/, '')), name]) {
    const hit = P.findSubject(seg + school, known);
    if (hit) return hit.subject;
  }
  return null;
}
// a deck already named in the note (#flashcards/maths), else the subject's
function deckOf(vault, note, subject) {
  const own = (note.tags || []).find((t) => /^flashcards\/[a-z0-9-]+$/.test(t));
  if (own) return own.slice('flashcards/'.length).slice(0, 30);
  return subject ? S.deckTag(subject) : '';
}

const ownWords = (text) => String(text || '').replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, ' ')
  .split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/**
 * Where a document stands for « Réviser ce document ».
 * ocrQueue: the server's OcrQueue (lib/ocr.js), for the file being recognized or waiting in line; may be null.
 * -> { id, kind: 'pdf'|'doc'|'image'|'md', state, subject, deck, long, pages?, photos: [ids], waiting: [ids], ocr }
 * photos: the pictures of a Markdown note whose text is recognized; waiting: those still without text (not online only)
 */
async function documentState(vault, id, ocrQueue = null) {
  id = String(id || '');
  if (!id) throw fail('id requis');
  const st = ocrQueue ? ocrQueue.status() : { installed: false };
  const ocr = { installed: Boolean(st.installed), auto: Boolean(st.auto) };
  const current = st.current?.id || null;
  const inLine = (file) => Boolean(ocrQueue && (ocrQueue.asked || []).some((a) => a.file === file));
  const n = vault.notes.get(id);
  if (!n) {
    // a picture of the brain whose text is not recognized yet: not a note, it waits in vault.ocrImages
    let file = null;
    try { file = vault.safePath(id, ''); } catch { /* not a path of the folder of notes */ }
    if (file && isImage(file) && vault.ocrImages?.has(file)) {
      const state = current === id || inLine(file) ? 'ocr' : 'scan';
      return { id, kind: 'image', state, subject: null, deck: '', long: false, photos: [], waiting: [id], ocr };
    }
    throw fail('Document introuvable', 404);
  }
  if (n.isTemplate || !['md', 'pdf', 'doc'].includes(n.kind || 'md')) {
    return { id, kind: n.kind || 'md', state: 'unsupported', subject: null, deck: '', long: false, photos: [], waiting: [], ocr };
  }
  const image = Boolean(n.ocr?.image);
  const kind = n.kind === 'pdf' ? 'pdf' : image ? 'image' : n.kind === 'doc' ? 'doc' : 'md';
  const subject = subjectOf(vault, n);
  const out = { id: n.id, kind, state: 'ready', subject, deck: deckOf(vault, n, subject), long: false, photos: [], waiting: [], ocr };
  if (kind === 'doc' && !DOC_TYPES.has(String(n.docType || '').toLowerCase())) return { ...out, state: 'unsupported' };
  if (n.textStatus === 'cloud') return { ...out, state: 'cloud' };
  if (n.textStatus === 'pending') return { ...out, state: 'reading' };
  if (n.textStatus === 'error') return { ...out, state: 'error' };
  if (current === n.id || (n.file && inLine(n.file))) return { ...out, state: 'ocr' };
  if (kind === 'pdf') {
    out.pages = n.numPages || (n.pages || []).length || 0;
    out.long = out.pages > LONG_PAGES || String(n.content || '').length > LONG_CHARS;
    if (n.textStatus === 'empty') return { ...out, state: n.ocr ? 'empty' : 'scan' }; // scanned: recognized first (none found: nothing to revise)
    return out;
  }
  if (kind === 'image' || kind === 'doc') {
    out.long = String(n.content || '').length > LONG_CHARS;
    return n.textStatus === 'empty' || !String(n.content || '').trim() ? { ...out, state: 'empty' } : out;
  }
  // a Markdown note: its text, and the pictures it shows (a photo of a handout in the journal)
  out.long = String(n.content || '').length > LONG_CHARS;
  // a photo « en ligne uniquement » is never recognized from the note's button (it would be downloaded): left out
  for (const { file } of vault.attachments(n.id)) {
    if (!file || !isImage(file)) continue;
    const pid = vault.toId(file);
    if (vault.notes.get(pid)?.ocr?.image) { if (out.photos.length < MAX_PHOTOS && !out.photos.includes(pid)) out.photos.push(pid); continue; }
    if (!vault.ocrImages?.has(file) || out.waiting.length >= MAX_PHOTOS || out.waiting.includes(pid)) continue;
    let online = true;
    try { online = await vault.cloudCheck().isCloudOnly(file); } catch { /* unknown: left out */ }
    if (!online) out.waiting.push(pid);
  }
  const words = ownWords(n.content);
  if (out.waiting.length && words < FEW_WORDS) {
    const reading = out.waiting.some((w) => w === current || inLine(path.resolve(vault.safePath(w, ''))));
    return { ...out, state: reading ? 'ocr' : 'scan' };
  }
  if (!words && !out.photos.length) return { ...out, state: 'empty' };
  return out;
}

module.exports = { documentState, subjectOf, DOC_TYPES, LONG_CHARS, LONG_PAGES, FEW_WORDS };
