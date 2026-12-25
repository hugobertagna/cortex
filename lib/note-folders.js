// The notes of one folder, one level at a time (the phone's « Dossiers », public/m/note-folders.js):
// GET /api/notes?folder=, '' = the top. From what Cortex has in memory only: nothing is read on the disk, and a file
// that is online only is named, never fetched. The same folders are left out as in the PC's explorer.
'use strict';
const { DAILY_RE } = require('../public/journal-cal');

const LEFT_OUT = new Set(['_brain', '.trash', 'Hubs', 'Thèmes', '_templates', '_assets']);
const MAX = 300; // files of one answer
const byName = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' }).compare;

/** { folder, name, folders: [{ path, name, count }], notes, more } ; null: no such folder */
function level(vault, folder, summary) {
  const at = String(folder || '').replace(/^\/+|\/+$/g, '');
  const top = at.split('/')[0];
  const mounts = new Map(vault.mounts.map((x) => [x.name, x]));
  const shown = (first) => !LEFT_OUT.has(first) && !mounts.get(first)?.hidden;
  if (at && !shown(top)) return null;
  const labelOf = (path) => (path.startsWith('@') && !path.includes('/') ? mounts.get(path)?.label || path.slice(1).replace(/-/g, ' ') : path.split('/').pop());
  const start = at ? at + '/' : '';
  const folders = new Map();
  const notes = [];
  for (const n of vault.notes.values()) {
    if (!n.id.startsWith(start)) continue;
    const rest = n.id.slice(start.length);
    const cut = rest.indexOf('/');
    if (cut < 0) { notes.push(n); continue; }
    const path = start + rest.slice(0, cut);
    if (at || shown(path)) folders.set(path, (folders.get(path) || 0) + 1);
  }
  if (at && !folders.size && !notes.length) return null;
  // the journal: the last day first; everything else by its name
  const day = (n) => DAILY_RE.exec(n.id)?.[0] || '';
  notes.sort((a, b) => (day(a) && day(b) ? (a.id < b.id ? 1 : -1) : Number(Boolean(day(b))) - Number(Boolean(day(a))) || byName(a.title || a.id, b.title || b.id)));
  return {
    folder: at,
    name: at ? labelOf(at) : '',
    // the folder of notes first, then the plugged folders
    folders: [...folders].map(([path, count]) => ({ path, name: labelOf(path), count }))
      .sort((a, b) => Number(a.path.startsWith('@')) - Number(b.path.startsWith('@')) || byName(a.name, b.name)),
    notes: notes.slice(0, MAX).map(summary),
    more: Math.max(0, notes.length - MAX),
  };
}

module.exports = { level, MAX };
