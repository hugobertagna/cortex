// The page and its scripts agree: every element a script looks up exists, the rail names its buttons,
// and the interface keeps one word per thing (no « vault », « volume », « Split » in what the user reads).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { args: [repo], pageScripts, pageText } = require('./env');

const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const html = read('public/index.html');
const scripts = pageScripts().map((s) => [s.file, s.text]); // every script of the page (public/app/, dashboard.js, office-edit.js, sheet-grid.js…)
for (const f of ['public/app/core.js', 'public/app/boot.js', 'public/dashboard.js', 'public/office-edit.js', 'public/sheet-grid.js']) assert.ok(scripts.some(([s]) => s === f), `${f} est un script de la page`);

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

// --- the phone's page (public/m.html + public/m/*.js): unique ids, and every $('#id') / getElementById of its scripts is in the page
const mhtml = read('public/m.html');
const mjs = require('./env').phoneText();
const mids = [...mhtml.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
assert.strictEqual(new Set(mids).size, mids.length, 'id en double dans m.html');
const mlooked = [...mjs.matchAll(/\$\('#([A-Za-z][\w-]*)'\)|getElementById\(\s*'([^']+)'\s*\)/g)].map((m) => m[1] || m[2]);
assert.ok(mlooked.length > 20, 'les recherches d\'éléments de public/m/ sont trouvées');
for (const id of mlooked) assert.ok(mids.includes(id), `public/m/ cherche #${id}, absent de m.html`);
// its icon buttons say what they are
for (const b of mhtml.match(/<button[^>]*class="icon"[^>]*>/g) || []) assert.ok(/aria-label="[^"]+"/.test(b), 'bouton sans aria-label dans m.html : ' + b);

// --- no prompt(): the application (Electron) does not show it, the button would seem dead; askText() asks instead
for (const f of [...fs.readdirSync(path.join(repo, 'public')).filter((n) => n.endsWith('.js')), ...['app', 'm'].flatMap((d) => fs.readdirSync(path.join(repo, 'public', d)).filter((n) => n.endsWith('.js')).map((n) => d + '/' + n))]) {
  const js = read('public/' + f).replace(/\/\/[^\n]*/g, '');
  assert.ok(!/(?<![\w$.])prompt\s*\(|window\.prompt\s*\(/.test(js), `public/${f} appelle prompt(), que l'application n'affiche pas : utilise askText()`);
}
assert.ok(html.includes('id="askModal"') && /function askText\(/.test(pageText('/app/')), 'la fenêtre askText existe');

// --- the rail: every button says what it is, in words
const rail = html.slice(html.indexOf('<nav class="activity"'), html.indexOf('</nav>'));
const buttons = rail.split('<button').slice(1);
// Ajouter, les cinq écrans, Réglages : les mots et l'ordre de docs/refonte/DESIGN.md, les mêmes que sur le téléphone
assert.deepStrictEqual(buttons.map((b) => (b.match(/class="act-label">([^<]+)</) || [])[1]), ['Ajouter', "Aujourd'hui", 'Mails', 'Notes', 'Dépenses', 'Assistant', 'Réglages'], 'la barre a ses boutons');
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
const banned = /\bvaults?\b|\bvolumes?\b|\bSplit\b|\bgraphe\b|appli desktop|Fantômes|Isolées|Constellation|Demander au cerveau|\bHubs?\b|Aller à une note|fenêtre Comptes/i;
for (const w of words) assert.ok(!banned.test(w), `terme à éviter dans l'interface : « ${w.slice(0, 100)} »`);

// the same labels built by the scripts and by the Electron menu
const old = ['Brancher des volumes', 'Mes volumes', 'Gérer le cerveau', 'Ouvrir le cerveau', 'comme vault', 'Sources branchées', 'Graphe global', 'Source débranchée'];
for (const f of [...pageScripts('/app/').map((s) => s.file), 'public/dashboard.js', 'public/sheet-grid.js', 'electron/main.js']) {
  const js = read(f);
  for (const o of old) assert.ok(!js.includes(o), `${f} garde l'ancien libellé « ${o} »`);
}

// --- the icon-only buttons of Notes and of the map have a name for screen readers
for (const id of ['btnNew', 'btnTreeMore', 'btnPanel', 'btnNoteMore', 'btnFmtMore', 'calPrev', 'calNext', 'gFit', 'gClose']) {
  const tag = html.match(new RegExp(`<button [^>]*id="${id}"[^>]*>`));
  assert.ok(tag && /aria-label="[^"]+"/.test(tag[0]), `#${id} sans aria-label`);
}

// the notes Cortex writes name the menu as the application shows it
assert.ok(!read('lib/hubs.js').includes('menu IA'), 'lib/hubs.js parle encore du menu « IA »');
assert.ok(read('electron/main.js').includes("label: 'Assistant',"), 'le menu Assistant existe');

// the application only opens in the browser the addresses of its own list: every link of a guide of the
// page, Google's sign-in page and a Drive file are in it (else the button does nothing in the application)
const allowed = [...read('electron/main.js').split('const EXTERNAL_OK = [')[1].split('];')[0].matchAll(/'(https:[^']+)'/g)].map((m) => m[1]);
assert.ok(allowed.length > 10, 'liste EXTERNAL_OK introuvable dans electron/main.js');
const opens = (u) => allowed.some((p) => u.startsWith(p));
for (const [f, js] of scripts) for (const m of js.matchAll(/data-ext="(https:[^"$]+)"/g)) assert.ok(opens(m[1]), `${f} : le lien ${m[1]} ne s'ouvrirait pas dans l'application (EXTERNAL_OK)`);
for (const u of ['https://accounts.google.com/o/oauth2/v2/auth?client_id=x', 'https://drive.google.com/file/d/x/view', 'https://docs.google.com/document/d/x/edit', 'https://www.microsoft.com/link']) assert.ok(opens(u), u);
assert.ok(read('lib/google.js').includes("'https://accounts.google.com/o/oauth2/v2/auth'"), 'la page de connexion Google a changé : mets EXTERNAL_OK à jour');
assert.ok(!opens('https://accounts.google.com/signin') && !opens('https://evil.example/'), 'la liste reste fermée');

// --- icons: every icon named in a script is drawn (a missing one shows nothing, without an error). The PC adds its own to
// those of public/icons.js; a shared script and the phone only have those.
const { PATHS } = require(path.join(repo, 'public/icons.js'));
const core = read('public/app/core.js');
const own = new Set([...core.slice(core.indexOf('ICON_PATHS = '), core.indexOf('const icon = ')).matchAll(/^\s+'?([\w-]+)'?: '/gm)].map((m) => m[1]));
const phone = pageScripts('/', 'm.html').map((s) => [s.file, s.text]);
const onPhone = new Set(phone.map(([f]) => f));
let named = 0;
for (const [f, js] of [...scripts, ...phone]) for (const [, name] of js.matchAll(/(?<![\w$])(?:icon|DI)\('([\w-]+)'\)/g)) {
  named++;
  assert.ok(Object.hasOwn(PATHS, name) || (!onPhone.has(f) && own.has(name)), `${f} : l'icône « ${name} » n'existe pas`);
}
assert.ok(named > 80, 'icônes introuvables dans les scripts');
for (const name of ['mail', 'note', 'cal', 'clip', 'globe', 'folder', 'coin', 'star']) assert.ok(Object.hasOwn(PATHS, name), `public/icons.js : « ${name} », donnée par une liste, n'existe pas`);

// au chargement, rien ne part « dans un instant » hors de boot.js : sur une connexion lente, le script qu'il appelle n'est pas encore là
for (const [f, text] of [...scripts, ...phone]) if (!/boot\.js$/.test(f)) assert.ok(!/^setTimeout\(/m.test(text), `${f} : un setTimeout au chargement va dans boot.js`);

console.log('interface : OK');
