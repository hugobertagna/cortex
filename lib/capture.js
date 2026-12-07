// « Note rapide » (the phone, typed or dictated): one line « - HH:MM texte » at the end of the section
// « ## Notes rapides » of today's note Journal/AAAA-MM-JJ, the section added at the end when missing, the note
// created like « Note du jour » (POST /api/daily). Nothing else is touched. Written by vault.write (history kept).
'use strict';
const fs = require('fs');
const { insertLine } = require('./tasks');

const HEADING = 'Notes rapides';
const MAX_CAPTURE = 2000; // characters: a thought, not a document
const CLOUD = "Ta note du jour est « en ligne uniquement » sur le PC : Cortex ne la télécharge pas pour toi. Ouvre-la d'abord dans Cortex sur le PC (« Lire ce fichier »), puis réessaie.";
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// the text as it will be written: its lines without their outer spaces, no empty line
function captureLines(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter(Boolean);
  if (!lines.length) throw fail('Écris ou dicte quelque chose à noter.');
  if (lines.join('\n').length > MAX_CAPTURE) throw fail(`Note rapide trop longue : ${MAX_CAPTURE} caractères au plus. Écris le reste dans une note.`);
  return lines;
}

/**
 * Add a quick note to today's journal (the server's clock). newNote(date) -> the content of a new daily note.
 * -> { id, time, created }. A daily note that is online only (OneDrive, Google Drive…) is never read: 409.
 */
// today's note on this PC's clock (the phone may be in another time zone, or on the other side of midnight)
const todayId = (now = new Date()) => 'Journal/' + ymd(now);

async function capture(vault, text, { now = new Date(), newNote } = {}) {
  const lines = captureLines(text);
  const journal = await openJournal(vault, now);
  return addToJournal(vault, journal, lines, { now, newNote });
}

/**
 * Today's note as it is on the disk, before a line is added: { id, content } (content null: not written yet).
 * Online only: never read, 409. A photo (lib/capture-photo.js) asks it before filing anything, so that no photo is
 * left without its line.
 */
async function openJournal(vault, now = new Date()) {
  const id = todayId(now);
  const cur = vault.notes.get(id);
  if (cur && cur.textStatus) throw fail(CLOUD, 409); // a placeholder of a cloud note, or one still being checked
  const full = vault.safePath(id);
  let content = null;
  if (fs.existsSync(full)) {
    if (await vault.cloudCheck().isCloudOnly(full)) throw fail(CLOUD, 409); // its attributes only: nothing downloaded
    content = fs.readFileSync(full, 'utf8'); // the disk, not the memory: a change made a moment ago on the PC stays
  }
  return { id, content };
}

/**
 * lines -> « - HH:MM first line », the next ones indented under it, at the end of « ## Notes rapides » of the note read
 * by openJournal (the caller does not wait for anything in between). Written by vault.write: the version before is
 * kept in the history (reason « capture »). -> { id, time, created }
 */
function addToJournal(vault, journal, lines, { now = new Date(), newNote = (date) => `# ${date}\n\n` } = {}) {
  const created = journal.content === null;
  const content = created ? newNote(ymd(now)) : journal.content;
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const time = hhmm(now);
  // a text of several lines stays in its list item: the next lines are indented under it
  const line = `- ${time} ${lines[0]}` + lines.slice(1).map((l) => `${nl}  ${l}`).join('');
  const r = insertLine(content, line, HEADING);
  vault.write(journal.id, r.content, { reason: 'capture' });
  return { id: journal.id, time, created };
}

module.exports = { capture, captureLines, openJournal, addToJournal, todayId, ymd, HEADING, MAX_CAPTURE };
