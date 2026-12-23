// The folders of notes are watched (lib/watch-tree.js): a file replaced in one go (written beside, then renamed: Word,
// Excel, a sync, Cortex itself) stays watched, on Linux too, where the recursive fs.watch of Node loses it.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { watchTree } = require(repo + '/lib/watch-tree');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (const byFolder of [true, false]) { // false: as this PC does it
    const dir = fs.mkdtempSync(path.join(scratch, 'watch-'));
    fs.mkdirSync(path.join(dir, 'Cours', 'Maths'), { recursive: true });
    const put = (rel, text) => fs.writeFileSync(path.join(dir, rel), text);
    const swap = (rel, text) => { put(rel + '.tmp', text); fs.renameSync(path.join(dir, rel + '.tmp'), path.join(dir, rel)); };
    put('Ventes.xlsx', '1'); put('Cours/Maths/Suites.md', '1');
    let seen = new Set();
    const w = watchTree(dir, (_type, file) => seen.add(file.split(path.sep).join('/')), byFolder ? { byFolder } : {});
    const sees = async (rel, what) => {
      for (let i = 0; i < 200 && !seen.has(rel); i++) await sleep(20);
      assert.ok(seen.has(rel), `${what} (${byFolder ? 'par dossier' : process.platform}) : ${rel}, vu : ${[...seen]}`);
      await sleep(150); seen = new Set();
    };
    await sleep(200); seen = new Set();
    for (const rel of ['Ventes.xlsx', 'Cours/Maths/Suites.md']) {
      put(rel, 'sur place'); await sees(rel, 'écrit');
      swap(rel, 'remplacé'); await sees(rel, 'remplacé');
      put(rel, 'après'); await sees(rel, 'écrit après un remplacement');
      swap(rel, 'encore'); await sees(rel, 'remplacé deux fois');
    }
    // a folder made, or moved in with its notes, then written to
    fs.mkdirSync(path.join(dir, 'Neuf', 'Sous'), { recursive: true }); put('Neuf/Sous/a.md', '1'); await sees('Neuf/Sous/a.md', 'dossier neuf');
    put('Neuf/Sous/a.md', '2'); await sees('Neuf/Sous/a.md', 'dans un dossier neuf');
    if (byFolder && process.platform !== 'win32') { // Windows keeps a watched folder from being renamed
      fs.renameSync(path.join(dir, 'Neuf'), path.join(dir, 'Renommé')); await sees('Renommé/Sous/a.md', 'dossier renommé');
      put('Renommé/Sous/a.md', '3'); await sees('Renommé/Sous/a.md', 'dans un dossier renommé');
      assert.ok(![...seen].some((f) => f.startsWith('Neuf')), 'plus l\'ancien nom');
    }
    fs.unlinkSync(path.join(dir, 'Ventes.xlsx')); await sees('Ventes.xlsx', 'supprimé');
    w.close();
    put('Cours/Maths/Suites.md', 'fermé'); await sleep(200);
    assert.strictEqual(seen.size, 0, 'plus rien une fois fermé');
  }
  console.log('OK surveillance des dossiers (fichier remplacé, dossier neuf ou renommé)');
})().catch((e) => { console.error(e); process.exit(1); });
