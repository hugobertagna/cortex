// Watches a folder and all it holds: onChange(type, path relative to the folder), close().
// Windows and macOS do it themselves. On Linux the recursive fs.watch of Node follows each file by its inode: a file
// replaced in one go (written beside then renamed: Word, Excel, rclone, Cortex's own writes) is never seen again. Here
// each FOLDER is watched instead: it tells the changes of its files by their name, whatever file bears it.
'use strict';
const fs = require('fs');
const path = require('path');

function watchTree(root, onChange, { byFolder = process.platform === 'linux' } = {}) {
  if (!byFolder) return fs.watch(root, { recursive: true }, onChange);
  const folders = new Map(); // relative path -> its watcher
  let closed = false;
  const drop = (rel) => {
    for (const [r, w] of folders) if (r === rel || r.startsWith(rel + path.sep)) { folders.delete(r); w.close(); }
  };
  // told: the files already there are told too (a folder that has just come, with its notes)
  const add = (rel, told) => {
    if (closed || folders.has(rel)) return;
    const w = fs.watch(path.join(root, rel), (type, name) => {
      if (closed || !name || folders.get(rel) !== w) return;
      const at = path.join(rel, String(name));
      if (type === 'rename') { // come, gone or replaced
        let st = null;
        try { st = fs.lstatSync(path.join(root, at)); } catch { /* gone */ }
        if (folders.has(at)) drop(at); // gone, or another folder under the same name
        if (st?.isDirectory()) { enter(at); return; }
      }
      onChange(type, at);
    });
    w.on('error', () => { if (rel && folders.get(rel) === w) drop(rel); }); // the folder has gone
    folders.set(rel, w);
    let list = [];
    try { list = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { /* gone meanwhile */ }
    for (const e of list) {
      const at = path.join(rel, e.name);
      if (e.isDirectory()) enter(at, told); else if (told) onChange('rename', at);
    }
  };
  // a folder that cannot be watched (gone, not ours, no watch left on this system) does not stop the others
  const enter = (rel, told = true) => { try { add(rel, told); } catch { /* not watched */ } };
  add('', false);
  return { close() { closed = true; for (const w of folders.values()) w.close(); folders.clear(); } };
}

module.exports = { watchTree };
