// The old conflict copies of Cortex's own files in <notes>/_brain (the index, the metas of the history, the lists of the
// profile, the cards of the PCs): made by OneDrive (« graph-NOMDUPC-12.json ») and by the server's sync
// (« graph.conflict3.json ») while a PC and the server wrote the same file. Nothing makes new ones since (one file per
// PC, the index out of the sync), but the old ones stay until the user puts them away (« Santé » → « Ranger »).
// Never a note of the user: those are compared by lib/conflicts.js. Never deleted: moved to
// <notes>/.trash/Copies internes de Cortex <date>/, a folder that « Vider la corbeille » leaves alone.
'use strict';
const fs = require('fs');
const path = require('path');
const { copyMark } = require('./conflicts');

// what each kind of copy is worth is known only for these; any other file of _brain (shared accounts…) is left alone
const META = /^history\/[0-9a-f]{20}\/meta\.json$/;
const KNOWN = [/^(graph|profile-suggestions|profile-journal)\.json$/, /^INDEX\.md$/, /^(profile-journal|machines)\/[0-9a-f]+\.json$/, META];

const files = (dir, skip = () => false) => {
  const out = [];
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!skip(r)) walk(r); } else if (e.isFile()) out.push(r);
    }
  };
  walk('');
  return out;
};

// [{ rel, original }], paths inside _brain. Names only: no file is read
function findCopies(root, hostnames = []) {
  const out = [];
  for (const rel of files(path.join(root, '_brain'))) {
    const ext = path.posix.extname(rel);
    const stem = rel.slice(0, rel.length - ext.length);
    const mark = copyMark(stem, hostnames);
    if (!mark) continue;
    const original = stem.slice(0, mark.index) + ext;
    if (KNOWN.some((re) => re.test(original))) out.push({ rel, original });
  }
  return out;
}

// -> { moved, left, online } (online: those of `left` that are not on this PC). The history's metas are first put together in this PC's own (the reasons of the versions are
// kept); one that is online only is left: it would have to be downloaded to be read. At most a quarter of the files of
// the folder at a time: rclone bisync stops, for good, when half of them disappear at once (--max-delete)
async function tidyCopies(vault, hostnames = [], { now = new Date() } = {}) {
  const found = findCopies(vault.root, hostnames);
  const brain = path.join(vault.root, '_brain');
  const max = Math.max(1, Math.floor(files(vault.root, (r) => r === '.trash').length / 4));
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const trash = path.join(vault.root, '.trash', `Copies internes de Cortex ${day}`);
  const merged = new Map(); // key of the history -> its copies may go
  let moved = 0;
  let online = 0;
  for (const c of found) {
    if (moved >= max) break;
    const from = path.join(brain, c.rel);
    if (META.test(c.original)) {
      const key = c.rel.split('/')[1];
      if (!merged.has(key)) {
        const mine = found.filter((x) => META.test(x.original) && x.rel.split('/')[1] === key).map((x) => path.join(brain, x.rel));
        const away = (await Promise.all(mine.map((f) => vault.cloudCheck().isCloudOnly(f)))).includes(true);
        if (away) online += mine.length;
        let ok = !away;
        if (ok) try { vault.history.absorb(key); } catch { ok = false; } // a copy unreadable, or the folder not writable
        merged.set(key, ok);
      }
      if (!merged.get(key)) continue;
    }
    let to = path.join(trash, ...c.rel.split('/'));
    for (let i = 2; fs.existsSync(to); i++) to = path.join(trash, ...c.rel.split('/')) + ` (${i})`;
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); moved++; } catch { /* held by OneDrive or an antivirus: next time */ }
  }
  return { moved, left: found.length - moved, online };
}

module.exports = { findCopies, tidyCopies };
