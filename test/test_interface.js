// The page and its scripts agree: every element a script looks up exists, the rail names its buttons,
// and the interface keeps one word per thing (no « vault », « volume », « Split » in what the user reads).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;

const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const html = read('public/index.html');
const scripts = ['public/app.js', 'public/dashboard.js', 'public/office-edit.js', 'public/sheet-grid.js'].map((f) => [f, read(f)]);

// --- ids: unique in the page, and every $('#id') of a script is in the page or made by a script
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const seen = new Set();
for (const id of ids) {
  assert.ok(!seen.has(id), `id en double dans index.html : ${id}`);
  seen.add(id);
}
const allJs = scripts.map(([, js]) => js).join('\n');
const madeByScript = (id) => new RegExp(`id="${id}"|\\.id = '${id}'|id: '${id}'`).test(allJs);
for (const [file, js] of scripts) {
  for (const m of js.matchAll(/\$\('#([A-Za-z][\w-]*)'\)/g)) {
    assert.ok(seen.has(m[1]) || madeByScript(m[1]), `${file} cherche #${m[1]}, absent de index.html`);
  }
}

// --- the rail: every button says what it is, in words
const rail = html.slice(html.indexOf('<nav class="activity">'), html.indexOf('</nav>'));
const buttons = rail.split('<button').slice(1);
assert.ok(buttons.length >= 9, 'la barre a ses boutons');
for (const b of buttons) {
  assert.ok(/class="act-label">[^<]+</.test(b), 'un bouton de la barre sans libellé : ' + b.slice(0, 80));
  assert.ok(/title="[^"]+"/.test(b), 'un bouton de la barre sans info-bulle : ' + b.slice(0, 80));
}

// --- one word per thing in what the user reads (text, tooltips, placeholders, labels)
const visible = html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<script[\s\S]*?<\/script>/g, ' ')
  .replace(/<svg[\s\S]*?<\/svg>/g, ' ');
const words = [
  ...[...visible.matchAll(/\s(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => m[1]),
  ...visible.replace(/<[^>]+>/g, '\n').split('\n').map((s) => s.trim()).filter(Boolean),
];
const banned = /\bvaults?\b|\bvolumes?\b|\bSplit\b|\bgraphe\b|appli desktop/i;
for (const w of words) assert.ok(!banned.test(w), `terme à éviter dans l'interface : « ${w.slice(0, 100)} »`);

// the same labels built by the scripts and by the Electron menu
const old = ['Brancher des volumes', 'Mes volumes', 'Gérer le cerveau', 'Ouvrir le cerveau', 'comme vault', 'Sources branchées', 'Graphe global', 'Source débranchée'];
for (const f of ['public/app.js', 'public/dashboard.js', 'public/sheet-grid.js', 'electron/main.js']) {
  const js = read(f);
  for (const o of old) assert.ok(!js.includes(o), `${f} garde l'ancien libellé « ${o} »`);
}

// --- icon-only buttons of a note have a name for screen readers
for (const id of ['btnBrain', 'btnHistory', 'btnCopy', 'btnPrint', 'btnDelete', 'btnPanel']) {
  const tag = html.match(new RegExp(`<button id="${id}"[^>]*>`));
  assert.ok(tag && /aria-label="[^"]+"/.test(tag[0]), `#${id} sans aria-label`);
}

// the notes Cortex writes name the menu as the application shows it
assert.ok(!read('lib/hubs.js').includes('menu IA'), 'lib/hubs.js parle encore du menu « IA »');
assert.ok(read('electron/main.js').includes("label: 'Assistant',"), 'le menu Assistant existe');

console.log('interface : OK');
