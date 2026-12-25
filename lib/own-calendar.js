// L'agenda « Cortex » : les rendez-vous de quelqu'un qui n'a branché aucun agenda où écrire. Gardé avec les données de
// Cortex (agenda.json, hors du dossier de notes, pris par la sauvegarde du serveur : lib/backup.js), lu et modifié comme
// les autres (lib/accounts.js eventWrite, eventPeek, eventRestore ; lib/items.js loadItems). Il ne reçoit plus rien dès
// qu'un vrai agenda est branché (writableCalendars de lib/actions.js) ; ce qu'il a déjà reste visible et modifiable.
// Limites : un fichier par Cortex (deux PC sans serveur ont chacun le leur), rien n'en part vers un téléphone, une seule
// fois par rendez-vous (pas de répétition), pas d'invité.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { replaceFile } = require('./replace-file');

const ID = 'cortex'; // jamais celui d'un compte : les leurs sont tirés au hasard, en hexadécimal
/** Tel que le voient ceux qui cherchent où écrire : un compte de plus, que « Mails et agendas » ne liste pas. */
const ACCOUNT = { id: ID, type: 'local', label: 'Cortex', typeLabel: 'Gardé dans Cortex', write: true };
const fileOf = (dir) => path.join(dir, 'agenda.json');
const FIELDS = ['title', 'start', 'end', 'allDay', 'place', 'notes'];

const missing = () => Object.assign(new Error('Ce rendez-vous n\'est plus dans l\'agenda Cortex.'), { status: 404 });
const changed = () => Object.assign(new Error('Ce rendez-vous a changé depuis : Cortex n\'y touche pas.'), { status: 409, code: 'changed' });
const printOf = (e) => crypto.createHash('sha256').update(JSON.stringify(FIELDS.map((k) => e[k] ?? null))).digest('hex');

// un fichier illisible n'est jamais pris pour un agenda vide : il serait remplacé à la prochaine écriture
function read(dir) {
  let raw;
  try { raw = fs.readFileSync(fileOf(dir), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  let events;
  try { events = JSON.parse(raw).events; } catch { /* dit dessous */ }
  if (!Array.isArray(events)) throw new Error('L\'agenda Cortex (agenda.json) est illisible : rien n\'y est écrit.');
  return events;
}
function save(dir, events) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fileOf(dir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, events }, null, 1), { mode: 0o600 });
  replaceFile(tmp, fileOf(dir));
}
const clean = (e) => ({ title: String(e.title || ''), start: new Date(e.start).toISOString(), end: e.end ? new Date(e.end).toISOString() : null, allDay: Boolean(e.allDay), place: String(e.place || ''), notes: String(e.notes || '') });

/** kind: create ({ ev }) | update ({ uid, changes, expect }) | delete ({ uid }) -> { uid }. */
function write(dir, kind, { ev, uid, changes, expect = null } = {}) {
  const events = read(dir);
  if (kind === 'create') {
    const e = { uid: crypto.randomBytes(12).toString('hex') + '@cortex', ...clean(ev) };
    save(dir, [...events, e]);
    return { uid: e.uid };
  }
  const i = events.findIndex((e) => e.uid === uid);
  if (i < 0) throw missing();
  if (kind === 'delete') { save(dir, events.filter((_, n) => n !== i)); return { uid }; }
  if (expect && printOf(events[i]) !== expect) throw changed();
  const set = Object.fromEntries(FIELDS.filter((k) => changes[k] !== undefined).map((k) => [k, changes[k]]));
  const next = clean({ ...events[i], ...set });
  if (next.end && new Date(next.end) < new Date(next.start)) throw new Error('La fin doit être après le début.');
  events[i] = { uid, ...next };
  save(dir, events);
  return { uid };
}
/** Un rendez-vous tel qu'il est : la même forme que calDavPeek (lib/calendar.js). */
function peek(dir, uid) {
  const e = read(dir).find((x) => x.uid === uid);
  if (!e) throw missing();
  return { title: e.title, start: e.start, end: e.end, allDay: e.allDay, place: e.place, guests: false, recurring: false, print: printOf(e), raw: JSON.stringify(e) };
}
/** « Annuler » : tel qu'il était (before : raw de peek), ou enlevé (before null), seulement s'il est encore comme print le dit. */
function restore(dir, uid, { print, before }) {
  const events = read(dir);
  const i = events.findIndex((e) => e.uid === uid);
  if (i < 0) throw missing();
  if (printOf(events[i]) !== print) throw changed();
  if (before) events[i] = { uid, ...clean(JSON.parse(before)) }; else events.splice(i, 1);
  save(dir, events);
}
/** Ses rendez-vous comme eventItem (lib/items.js) les prend. Illisible : aucun, dit au journal du serveur. */
function events(dir) {
  try { return read(dir).map((e) => ({ uid: e.uid, start: e.start, end: e.end, allDay: e.allDay, summary: e.title, location: e.place, description: e.notes, calendar: ACCOUNT.label })); } catch (e) { console.error('agenda Cortex :', e.message); return []; }
}

module.exports = { ID, ACCOUNT, fileOf, write, peek, restore, events };
