// Listes automatiques (lib/query.js) : les blocs ```dataview et ```tasks d'une note (un sous-ensemble des
// extensions Obsidian Dataview et Tasks), calculés sur les notes et les tâches du dossier de notes autour d'un
// « aujourd'hui » fixé ; les erreurs dites en français (ligne, mot), jamais d'exception ni de code exécuté
// (dataviewjs refusé, ni eval ni Function), 500 résultats au plus ; jamais _brain, Moi, _templates, les hubs, ni un
// dossier branché que FROM ne nomme pas. Puis la route (lecture, permise à l'assistant), et la page dans Chromium :
// une note avec les deux blocs, une tâche cochée depuis le bloc dans sa note d'origine, thèmes clair et sombre,
// le téléphone.
/* global document, state, setMode, getComputedStyle -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const Q = require(repo + '/lib/query');
const View = require(repo + '/public/query-view');
const { Vault } = require(repo + '/lib/vault');

const NOW = new Date(2026, 11, 8, 10, 30); // mardi 8 décembre 2026
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const page = (id, extra = {}) => ({ id, name: id.split('/').pop(), title: id.split('/').pop(), folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '', mtime: at(2026, 12, 1), tags: [], frontmatter: {}, ...extra });
const PAGES = [
  page('Cours/Maths', { tags: ['maths', 'cours'], mtime: at(2026, 12, 7), frontmatter: { statut: 'en cours', note: '12', rendu: '2026-12-11', Coef: '3' } }),
  page('Cours/Français', { tags: ['francais', 'cours'], mtime: at(2026, 11, 20), frontmatter: { statut: 'fini', note: '15' } }),
  page('Cours/Archives/Vieux', { tags: ['maths/algebre'], mtime: at(2025, 1, 1) }),
  page('Journal/2026-12-08', { mtime: at(2026, 12, 8, 9) }),
  page('Journal/2026-12-01'),
  page('Idées', { tags: ['idee'], frontmatter: { date: '2026-12-08' } }),
  page('@Ext/Cours/a', { tags: ['maths'], mounted: true }),
];
const task = (note, line, raw) => ({ ...require(repo + '/public/task-parse').parseLine(raw), note, noteTitle: note.split('/').pop(), line, raw, heading: null });
const TASKS = [
  task('Cours/Maths', 5, '- [ ] DM de maths #maths 📅 2026-12-10'),
  task('Cours/Maths', 6, '- [x] Exercices #maths 📅 2026-12-04 ✅ 2026-12-05'),
  task('Cours/Maths', 7, '- [ ] Réviser le chapitre 3 ⏫ 📅 2026-12-08 #maths/algebre'),
  task('Cours/Français', 3, '- [ ] Lire Candide #francais 📅 2026-12-14'),
  task('Cours/Français', 4, '- [ ] Exposé sans date #francais'),
  task('Idées', 2, '- [ ] Ranger le bureau 📅 2026-12-01'),
];
const run = (lang, source, extra = {}) => Q.run({ lang, source, pages: PAGES, tasks: TASKS, now: NOW, ...extra });
const ids = (r) => { assert.ok(r.ok, r.message); return (r.items || r.groups.flatMap((g) => g.items)).map((x) => x.id || `${x.note}:${x.line}`); };
const err = (r) => { assert.strictEqual(r.ok, false, JSON.stringify(r).slice(0, 300)); return r.message; };

// ---------- dates et durées ----------
{
  const d = (s) => { const x = Q.dateWord(s, NOW); return x && `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`; };
  assert.deepStrictEqual(['today', 'tomorrow', 'yesterday', '2026-12-31', 'in 7 days', 'next week', '3 days ago', 'friday', 'next friday', 'tuesday', 'next tuesday', 'vendredi', 'demain', 'sow', 'eow', 'eom'].map(d),
    ['2026-12-8', '2026-12-9', '2026-12-7', '2026-12-31', '2026-12-15', '2026-12-15', '2026-12-5', '2026-12-11', '2026-12-11', '2026-12-8', '2026-12-15', '2026-12-11', '2026-12-9', '2026-12-7', '2026-12-13', '2026-12-31']);
  assert.strictEqual(Q.dateWord('2026-02-30', NOW), null, 'pas de 30 février');
  assert.strictEqual(Q.dateWord('le jour de Noël', NOW), null);
  assert.deepStrictEqual(['7 days', '1 week', '2 weeks 3 days', '1 mois', '3h', '1 an'].map((s) => { const u = Q.parseDur(s); return [u.months, u.days, u.ms]; }),
    [[0, 7, 0], [0, 7, 0], [0, 17, 0], [1, 0, 0], [0, 0, 3 * 3600000], [12, 0, 0]]);
  assert.strictEqual(Q.parseDur('7 parsecs'), null);
  assert.strictEqual(Q.parseDur(''), null);
}

// ---------- Dataview : LIST, FROM ----------
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM #maths')), ['Cours/Archives/Vieux', 'Cours/Maths'], 'une étiquette prend ses sous-étiquettes (#maths/algebre)');
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours"')), ['Cours/Archives/Vieux', 'Cours/Français', 'Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "cours/" ')), ['Cours/Archives/Vieux', 'Cours/Français', 'Cours/Maths'], 'majuscules et / final sans importance');
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours" and -"Cours/Archives"')), ['Cours/Français', 'Cours/Maths'], 'exclusion');
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM #maths or #idee')), ['Cours/Archives/Vieux', 'Cours/Maths', 'Idées']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM #cours AND -#francais')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM (#maths or #francais) and !"Cours/Archives"')), ['Cours/Français', 'Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'list from "Journal"')), ['Journal/2026-12-01', 'Journal/2026-12-08'], 'mots-clés en minuscules');
assert.strictEqual(run('dataview', 'LIST').count, 6, 'sans FROM : toutes les notes, sauf le dossier branché');
// un dossier branché seulement nommé dans FROM
assert.ok(!ids(run('dataview', 'LIST FROM #maths')).includes('@Ext/Cours/a'), 'une étiquette ne suffit pas');
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "@Ext"')), ['@Ext/Cours/a']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "@Ext/Cours" and #maths')), ['@Ext/Cours/a']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM -"@Ext"')).length, 6, 'nommé sous un « - » : pas lu');
// LIST avec une valeur, WITHOUT ID
let r = run('dataview', 'LIST statut FROM "Cours" WHERE statut');
assert.deepStrictEqual(r.items.map((x) => [x.id, x.value]), [['Cours/Français', 'fini'], ['Cours/Maths', 'en cours']]);
r = run('dataview', 'LIST WITHOUT ID file.name FROM #francais');
assert.deepStrictEqual([r.withoutId, r.items[0].value], [true, 'Français']);

// ---------- WHERE, champs, dates ----------
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours" WHERE file.mtime >= date(today) - dur(7 days)')), ['Cours/Maths'], 'modifiées cette semaine');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.mday = date(today)')), ['Journal/2026-12-08']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.day = date(today)')), ['Idées', 'Journal/2026-12-08'], 'note du jour : nom, sinon date: du front matter');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.day AND file.day < date(today)')), ['Journal/2026-12-01']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE note > 12')), ['Cours/Français'], 'un nombre du front matter se compare en nombre');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE note >= 12 and note <= 12')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE coef = 3')), ['Cours/Maths'], 'nom de champ sans tenir compte des majuscules');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE statut = "en cours"')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE statut != "en cours" AND statut')), ['Cours/Français']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE !statut AND file.folder = "Journal"')), ['Journal/2026-12-01', 'Journal/2026-12-08']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE rendu < date(today) + dur(1 week)')), ['Cours/Maths'], 'une date du front matter');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE rendu = date(2026-12-11)')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE rendu < date(today)')), [], 'une valeur absente ne passe pas un < (contrairement à Dataview)');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE contains(file.tags, "#maths")')), ['Cours/Archives/Vieux', 'Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE contains(file.tags, "cours")')), ['Cours/Français', 'Cours/Maths'], 'avec ou sans #');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE contains(file.name, "08")')), ['Journal/2026-12-08']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE icontains(file.path, "COURS/M")')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.path = "Idées.md"')), ['Idées']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE length(file.tags) >= 2')), ['Cours/Français', 'Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE (note = 12 OR note = 15) && !contains(file.tags, "francais")')), ['Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.name = this.file.name', { self: PAGES[5] })), ['Idées'], 'this.file');
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours" WHERE file.folder = this.file.folder', { self: PAGES[0] })), ['Cours/Français', 'Cours/Maths']);
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.ctime < date(2026-01-01)', { ctimeOf: (p) => (p.id === 'Idées' ? at(2025, 6, 1) : at(2026, 6, 1)) })), ['Idées'], 'file.ctime');
assert.deepStrictEqual(ids(run('dataview', 'LIST WHERE file.mtime > date(now) - dur(2 h)')), ['Journal/2026-12-08']);

// ---------- SORT, LIMIT, GROUP BY, TABLE ----------
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours" SORT file.mtime DESC')), ['Cours/Maths', 'Cours/Français', 'Cours/Archives/Vieux']);
assert.deepStrictEqual(ids(run('dataview', 'LIST FROM "Cours" SORT note DESC, file.name ASC')), ['Cours/Français', 'Cours/Maths', 'Cours/Archives/Vieux'], 'une valeur absente à la fin');
assert.deepStrictEqual(ids(run('dataview', 'LIST SORT file.name LIMIT 2')), ['Journal/2026-12-01', 'Journal/2026-12-08']);
r = run('dataview', 'LIST FROM "Cours" or "Journal" GROUP BY file.folder');
assert.deepStrictEqual(r.groups.map((g) => [g.key, g.items.map((x) => x.id)]), [['Cours', ['Cours/Français', 'Cours/Maths']], ['Cours/Archives', ['Cours/Archives/Vieux']], ['Journal', ['Journal/2026-12-01', 'Journal/2026-12-08']]]);
assert.strictEqual(r.count, 5);
r = run('dataview', 'LIST FROM "Cours" or "Journal" GROUP BY file.folder SORT key DESC LIMIT 1');
assert.deepStrictEqual(r.groups.map((g) => g.key), ['Journal']);
r = run('dataview', 'TABLE statut AS "État", note, file.mtime AS "Modifiée", file.tags FROM "Cours" WHERE statut SORT note ASC');
assert.deepStrictEqual(r.columns, ['État', 'note', 'Modifiée', 'file.tags']);
assert.deepStrictEqual(r.items.map((x) => [x.id, ...x.cells.slice(0, 2)]), [['Cours/Maths', 'en cours', 12], ['Cours/Français', 'fini', 15]]);
assert.deepStrictEqual(r.items[0].cells[2], { date: '2026-12-07T12:00', text: '7 déc. 2026 12:00' });
assert.deepStrictEqual(r.items[0].cells[3], ['#maths', '#cours']);
r = run('dataview', 'TABLE WITHOUT ID file.link AS "Note", rendu FROM #maths');
assert.deepStrictEqual([r.withoutId, r.items.map((x) => x.cells)], [true, [[{ link: 'Cours/Archives/Vieux', text: 'Vieux' }, null], [{ link: 'Cours/Maths', text: 'Maths' }, { date: '2026-12-11', text: '11 déc. 2026' }]]]);
assert.deepStrictEqual(run('dataview', 'TABLE date(today) - dur(1 mois) AS "Il y a un mois"').items[0].cells[0].date, '2026-11-08');

// ---------- TASK ----------
assert.deepStrictEqual(ids(run('dataview', 'TASK FROM #maths WHERE !completed')), ['Cours/Maths:5', 'Cours/Maths:7'], 'les tâches #maths pas faites');
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE contains(tags, "#maths") AND !completed')), ['Cours/Maths:5', 'Cours/Maths:7'], 'l\'étiquette de la tâche');
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE !completed AND due AND due <= date(2026-12-11) SORT due ASC')), ['Idées:2', 'Cours/Maths:7', 'Cours/Maths:5'], 'à rendre avant vendredi');
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE completed')), ['Cours/Maths:6']);
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE completion = date(2026-12-05)')), ['Cours/Maths:6']);
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE contains(text, "candide")')), [], 'contains distingue les majuscules');
assert.deepStrictEqual(ids(run('dataview', 'TASK WHERE icontains(text, "candide")')), ['Cours/Français:3']);
assert.deepStrictEqual(ids(run('dataview', 'TASK FROM "Cours" WHERE !due')), ['Cours/Français:4']);
assert.deepStrictEqual(ids(run('dataview', 'TASK FROM "@Ext"')), [], 'les tâches d\'un dossier branché ne sont pas données');
r = run('dataview', 'TASK WHERE !completed GROUP BY file.name');
assert.deepStrictEqual(r.groups.map((g) => [g.key, g.items.length]), [['Français', 2], ['Idées', 1], ['Maths', 2]]);
const one = run('dataview', 'TASK WHERE due = date(today)').items[0];
assert.deepStrictEqual(one, { note: 'Cours/Maths', title: 'Maths', line: 7, raw: '- [ ] Réviser le chapitre 3 ⏫ 📅 2026-12-08 #maths/algebre', text: 'Réviser le chapitre 3', done: false, due: '2026-12-08', doneAt: null, important: true, tags: ['maths/algebre'] }, 'ce que la page reçoit pour cocher');

// ---------- Tasks ----------
const tk = (src) => ids(run('tasks', src));
assert.deepStrictEqual(tk('not done'), ['Idées:2', 'Cours/Maths:7', 'Cours/Maths:5', 'Cours/Français:3', 'Cours/Français:4'], 'ordre de l\'extension : échéance, sans date à la fin');
assert.deepStrictEqual(tk('done'), ['Cours/Maths:6']);
assert.deepStrictEqual(tk('not done\ndue today'), ['Cours/Maths:7']);
assert.deepStrictEqual(tk('not done\ndue before friday'), ['Idées:2', 'Cours/Maths:7', 'Cours/Maths:5'], 'les devoirs à rendre avant vendredi');
assert.deepStrictEqual(tk('due after today\nnot done'), ['Cours/Maths:5', 'Cours/Français:3']);
assert.deepStrictEqual(tk('due on or before 2026-12-08'), ['Idées:2', 'Cours/Maths:7', 'Cours/Maths:6']);
assert.deepStrictEqual(tk('due before in 7 days\ndue after yesterday'), ['Cours/Maths:7', 'Cours/Maths:5', 'Cours/Français:3']);
assert.deepStrictEqual(tk('due before next week\nnot done'), ['Idées:2', 'Cours/Maths:7', 'Cours/Maths:5', 'Cours/Français:3']);
assert.deepStrictEqual(tk('due tomorrow'), []);
assert.deepStrictEqual(tk('due 2026-12-14'), ['Cours/Français:3']);
assert.deepStrictEqual(tk('no due date'), ['Cours/Français:4']);
assert.deepStrictEqual(tk('has due date\nnot done\nlimit 1'), ['Idées:2']);
assert.deepStrictEqual(tk('done on 2026-12-05'), ['Cours/Maths:6']);
assert.deepStrictEqual(tk('not done\ntag includes #maths'), ['Cours/Maths:7', 'Cours/Maths:5'], 'tag includes : une partie de l\'étiquette (#maths/algebre)');
assert.deepStrictEqual(tk('tags include #MATHS\nnot done\ntag does not include algebre'), ['Cours/Maths:5']);
assert.deepStrictEqual(tk('path includes cours/fran'), ['Cours/Français:3', 'Cours/Français:4']);
assert.deepStrictEqual(tk('path does not include Cours'), ['Idées:2']);
assert.deepStrictEqual(tk('description includes CANDIDE'), ['Cours/Français:3']);
assert.deepStrictEqual(tk('filename includes idées.md'), ['Idées:2']);
assert.deepStrictEqual(tk('priority is high'), ['Cours/Maths:7']);
assert.deepStrictEqual(tk('priority is not high\nnot done\nsort by description'), ['Cours/Maths:5', 'Cours/Français:4', 'Cours/Français:3', 'Idées:2']);
assert.deepStrictEqual(tk('not done\nsort by due reverse'), ['Cours/Français:4', 'Cours/Français:3', 'Cours/Maths:5', 'Cours/Maths:7', 'Idées:2']);
assert.deepStrictEqual(tk('not done\nsort by path\nlimit to 2 tasks'), ['Cours/Français:3', 'Cours/Français:4']);
assert.deepStrictEqual(tk('not done\nhide edit button\nhide backlink\nshort mode\n# un commentaire\n\nexplain\nshow urgency'), tk('not done'), 'hide, show… ignorés sans erreur');
assert.strictEqual(tk('').length, TASKS.length, 'vide : toutes les tâches');

// ---------- erreurs : en français, la ligne et le mot, jamais d'exception ----------
assert.strictEqual(err(run('tasks', 'not done\nblah blah')), 'Ligne 2, « blah blah » : instruction inconnue.');
assert.match(err(run('tasks', 'due before la saint glinglin')), /^Ligne 1, « la saint glinglin » : date inconnue/);
assert.match(err(run('tasks', 'scheduled today')), /^Ligne 1, « scheduled » : Cortex ne connaît que l'échéance/);
assert.match(err(run('tasks', 'priority is medium')), /^Ligne 1, « medium » : Cortex ne connaît que la priorité haute/);
assert.match(err(run('tasks', 'description regex matches /a+/')), /expressions régulières ne sont pas prises en charge/);
assert.match(err(run('tasks', '(not done) AND (due today)')), /combinaisons \(AND, OR\)/);
assert.match(err(run('tasks', 'group by filename')), /groupes ne sont pas pris en charge/);
assert.match(err(run('tasks', 'sort by urgency')), /« urgency » : tri inconnu/);
assert.match(err(run('tasks', 'due')), /date attendue/);
assert.strictEqual(err(run('dataview', '')), 'Le bloc est vide : écris LIST, TASK ou TABLE.');
assert.match(err(run('dataview', 'LISTE FROM #maths')), /^Ligne 1, « LISTE » : la liste commence par LIST, TASK ou TABLE\.$/);
assert.match(err(run('dataview', 'LIST\nFROM #maths\nWHER statut')), /^Ligne 3, « WHER » : instruction inconnue/);
assert.match(err(run('dataview', 'LIST WHERE file.taille > 3')), /« file\.taille » : champ inconnu/);
assert.match(err(run('dataview', 'LIST WHERE regexmatch("a+", file.name)')), /« regexmatch » : fonction inconnue/);
assert.match(err(run('dataview', 'LIST WHERE contains(file.name)')), /contains\(\) attend 2 valeurs/);
assert.match(err(run('dataview', 'LIST WHERE dur(3 parsecs)')), /durée inconnue/);
assert.match(err(run('dataview', 'LIST WHERE date(la veille de Noël)')), /date inconnue/);
assert.match(err(run('dataview', 'LIST WHERE statut = "en cours')), /guillemet non fermé/);
assert.match(err(run('dataview', 'LIST WHERE (statut')), /parenthèse fermante attendue/);
assert.match(err(run('dataview', 'LIST WHERE')), /valeur attendue/);
assert.match(err(run('dataview', 'LIST WHERE statut ~ 3')), /« ~ » : caractère inattendu/);
assert.match(err(run('dataview', 'LIST FROM [[Maths]]')), /liens dans FROM ne sont pas pris en charge/);
assert.match(err(run('dataview', 'LIST FROM statut')), /FROM attend une #étiquette ou un "Dossier"/);
assert.match(err(run('dataview', 'LIST WHERE statut FROM #maths')), /un seul FROM/);
assert.match(err(run('dataview', 'LIST LIMIT beaucoup')), /nombre attendu après LIMIT/);
assert.match(err(run('dataview', 'LIST FLATTEN file.tags')), /FLATTEN n'est pas pris en charge/);
assert.match(err(run('dataview', 'CALENDAR file.mtime')), /CALENDAR ne sont pas prises en charge/);
assert.match(err(run('dataview', 'LIST GROUP BY file.folder SORT file.name')), /après GROUP BY, seul « key »/);
assert.match(err(run('dataview', 'LIST GROUP BY file.folder AS dossier')), /GROUP BY … AS/);
assert.match(err(run('dataview', 'LIST GROUP BY 3')), /GROUP BY se fait sur un champ/);
assert.match(err(run('dataview', 'TABLE a, b c')), /« c » : instruction inconnue/);
assert.match(err(run('dataview', 'LIST '.padEnd(Q.MAX_SOURCE + 10, ' '))), /trop longue/);
assert.match(err(run('sql', 'SELECT *')), /Liste inconnue/);
// dataviewjs : jamais exécuté, quoi qu'il contienne
let ran = false;
globalThis.__cortexQueryRan = () => { ran = true; };
for (const src of ['globalThis.__cortexQueryRan()', 'dv.list(dv.pages())']) assert.match(err(run('dataviewjs', src)), /dataviewjs ne sont pas pris en charge : Cortex n'exécute jamais de code/);
for (const src of ['LIST WHERE globalThis.__cortexQueryRan()', 'LIST WHERE constructor.constructor("globalThis.__cortexQueryRan()")()', 'TABLE __proto__, constructor FROM "Cours"']) run('dataview', src);
assert.strictEqual(ran, false, 'aucun code exécuté');
assert.deepStrictEqual(run('dataview', 'TABLE __proto__, constructor, toString FROM #francais').items[0].cells, [null, null, null], 'les noms d\'objet JavaScript ne sont que des champs absents');
const code = fs.readFileSync(path.join(repo, 'lib', 'query.js'), 'utf8');
assert.ok(!/\beval\s*\(|new Function|Function\s*\(|new RegExp\(/.test(code.replace(/^\s*\/\/.*$/gm, '')), 'ni eval, ni Function, ni expression régulière construite');
// une erreur de programmation n'est pas avalée en message, mais rien ne lève sur une entrée bizarre
for (const src of ['', '\u0000', 'LIST WHERE '.repeat(300), '((((((((((', 'LIST FROM ' + '('.repeat(50), '"', '#', '[[', 'TABLE ,', 'LIST SORT', 'TASK WHERE date(today', 'LIST WHERE -', 'LIST WHERE 1 +', 'LIST WHERE !']) {
  for (const lang of ['dataview', 'tasks']) assert.ok(typeof run(lang, src).ok === 'boolean', `${lang} : ${src.slice(0, 20)}`);
}

// ---------- limites : 500 résultats, durée bornée ----------
{
  const many = Array.from({ length: 1200 }, (_, i) => page(`Beaucoup/N${String(i).padStart(4, '0')}`, { tags: ['tas'] }));
  const manyTasks = many.map((p, i) => task(p.id, 1, `- [ ] tâche ${i} 📅 2026-12-${String((i % 28) + 1).padStart(2, '0')}`));
  let big = Q.run({ lang: 'dataview', source: 'LIST FROM #tas', pages: many, tasks: manyTasks, now: NOW });
  assert.deepStrictEqual([big.items.length, big.count, big.truncated], [Q.MAX_RESULTS, 1200, true]);
  assert.strictEqual(View.headText(big), 'Liste automatique · 500 premiers sur 1200');
  big = Q.run({ lang: 'tasks', source: 'not done', pages: many, tasks: manyTasks, now: NOW });
  assert.deepStrictEqual([big.items.length, big.count, big.truncated], [500, 1200, true]);
  big = Q.run({ lang: 'dataview', source: 'LIST FROM #tas GROUP BY file.name', pages: many, tasks: [], now: NOW });
  assert.deepStrictEqual([big.groups.flatMap((g) => g.items).length, big.count, big.truncated], [500, 1200, true]);
  assert.deepStrictEqual([Q.run({ lang: 'dataview', source: 'LIST FROM #tas LIMIT 3', pages: many, now: NOW }).items.length], [3]);
  // une requête trop longue s'arrête avec un message
  const huge = Array.from({ length: 30000 }, (_, i) => page(`H/${i}`, { tags: ['h'] }));
  const slow = Q.run({ lang: 'dataview', source: 'LIST WHERE ' + Array.from({ length: 200 }, () => 'contains(file.path, "zzz")').join(' or '), pages: huge, now: NOW, timeMs: 50 });
  assert.match(err(slow), /prend trop de temps/);
}

// ---------- l'affichage (public/query-view.js) : tout échappé ----------
{
  const evil = { ok: true, kind: 'table', columns: ['<img src=x onerror=alert(1)>'], withoutId: false, items: [{ id: 'A"><script>', title: '<b>T</b>', cells: [['<i>x</i>', { link: 'L"x', text: '<u>l</u>' }, { date: '2026-12-01', text: '1 <déc>' }]] }], count: 1 };
  const h = View.html(evil, { tick: true, today: '2026-12-08' });
  assert.ok(!/<(img|script|b|i|u)\b/i.test(h), h);
  assert.ok(h.includes('&lt;img src=x onerror=alert(1)&gt;') && h.includes('data-qnote="A&quot;&gt;&lt;script&gt;"'));
  const tasksR = run('tasks', 'not done');
  const th = View.html(tasksR, { tick: true, today: '2026-12-08' });
  assert.strictEqual((th.match(/data-qtask="/g) || []).length, 5);
  assert.ok(th.includes('class="qdue late"'), 'une tâche en retard');
  assert.ok(!View.html(tasksR, { tick: false }).match(/data-qtask="\d+"(?![^>]*disabled)/), 'en lecture seule : cases désactivées');
  assert.strictEqual(View.tasksOf(tasksR)[1].line, 7);
  assert.match(View.html({ ok: false, message: 'Ligne 1, « <x> » : instruction inconnue.' }), /Liste automatique · erreur.*&lt;x&gt;/s);
  assert.match(View.html(run('dataview', 'LIST WHERE false')), /Liste automatique · 0 résultat.*Aucun résultat\./s);
  assert.strictEqual(View.headText(run('dataview', 'LIST FROM #idee')), 'Liste automatique · 1 résultat');
}

// ---------- le dossier de notes : ce qui est lu ----------
const w = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const vaultDir = fs.mkdtempSync(path.join(scratch, 'query-'));
const extDir = fs.mkdtempSync(path.join(scratch, 'query-ext-'));
w(vaultDir, 'Cours/Maths.md', '---\nstatut: en cours\n---\n# Maths #maths\n\n- [ ] DM de maths #maths 📅 2026-12-10\n- [x] Exercices #maths ✅ 2026-12-05\n');
w(vaultDir, 'Cours/Français.md', '# Français\n\n- [ ] Lire Candide #francais 📅 2026-12-14\n');
w(vaultDir, 'Moi.md', '# Moi #maths\n\n- [ ] Secret du profil #maths\n');
w(vaultDir, 'Moi/Santé.md', '# Santé #maths\n\n- [ ] Fiche du profil #maths\n');
w(vaultDir, '_brain/x.md', '# Cerveau #maths\n\n- [ ] Pas ça #maths\n');
w(vaultDir, '_templates/Cours.md', '# Modèle #maths\n\n- [ ] Modèle #maths\n');
w(vaultDir, 'Hubs/Index.md', '---\ngenerated: cortex-auto\ntags: [hub]\n---\n# Index #maths\n');
w(vaultDir, 'Thèmes/maths.md', '---\ngenerated: cortex-auto\n---\n# maths #maths\n');
w(vaultDir, 'Ailleurs/Auto.md', '---\ngenerated: cortex-auto\n---\n# Auto #maths\n');
w(vaultDir, 'Tableau.md', [
  '# Tableau de bord', '',
  '```tasks', 'not done', 'tag includes #maths', '```', '',
  '```dataview', 'LIST FROM "Cours" SORT file.name', '```', '',
  '```dataviewjs', 'dv.list(dv.pages())', '```', '',
  '- [ ] Une tâche à moi', '',
].join('\n'));
w(extDir, 'Cours/a.md', '# A #maths\n\n- [ ] Tâche du dossier branché #maths\n');
fs.writeFileSync(path.join(vaultDir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Ext', path: extDir }] }));
env.trustMounts(vaultDir);
{
  const v = new Vault(vaultDir).scan();
  assert.ok(v.notes.has('@Ext/Cours/a'), 'le dossier branché est lu par le dossier de notes');
  const fv = (lang, source, from) => Q.forVault(v, { lang, source, from, now: NOW });
  assert.deepStrictEqual(ids(fv('dataview', 'LIST FROM #maths')), ['Cours/Maths'], 'ni _brain, ni Moi, ni modèle, ni hub, ni dossier branché');
  assert.deepStrictEqual(ids(fv('dataview', 'LIST')), ['Cours/Français', 'Cours/Maths', 'Tableau']);
  assert.deepStrictEqual(ids(fv('dataview', 'LIST FROM "Moi" or "_brain" or "_templates" or "Hubs"')), [], 'même nommés');
  assert.deepStrictEqual(ids(fv('dataview', 'LIST FROM "@Ext"')), ['@Ext/Cours/a'], 'un dossier branché nommé dans FROM');
  assert.deepStrictEqual(ids(fv('tasks', 'not done\ntag includes maths')), ['Cours/Maths:5'], 'les tâches du dossier de notes seulement');
  assert.deepStrictEqual(ids(fv('dataview', 'TASK WHERE !completed')), ['Cours/Français:2', 'Cours/Maths:5', 'Tableau:15'], 'une case d\'un bloc de code n\'est pas une tâche');
  assert.deepStrictEqual(ids(fv('dataview', 'LIST WHERE file.folder = this.file.folder', 'Cours/Maths')), ['Cours/Français', 'Cours/Maths']);
  const ct = fv('dataview', 'TABLE file.ctime FROM "Cours/Maths"').items[0].cells[0];
  assert.ok(ct && /^\d{4}-\d{2}-\d{2}/.test(ct.date), 'file.ctime lu au disque');
  assert.ok(!fs.readdirSync(vaultDir).some((f) => /query/i.test(f)), 'rien d\'écrit');
}

// ---------- la route, puis la page ----------
const must = process.env.CORTEX_TEST_BROWSER === '1';
(async () => {
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const post = async (body, headers = {}) => {
    const res = await fetch(srv.url + '/api/query', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const before = fs.readFileSync(path.join(vaultDir, 'Tableau.md'), 'utf8');
  let chrome = null;
  try {
    let a = await post({ lang: 'tasks', source: 'not done\ntag includes #maths', from: 'Tableau' });
    assert.deepStrictEqual([a.status, a.ok, a.items.map((t) => t.text)], [200, true, ['DM de maths']]);
    a = await post({ lang: 'dataview', source: 'LIST FROM "Cours"' }, { 'X-Cortex-Chat': 'c1' });
    assert.deepStrictEqual([a.status, a.items.map((x) => x.id)], [200, ['Cours/Français', 'Cours/Maths']], 'l\'assistant peut lire');
    a = await post({ lang: 'dataviewjs', source: 'dv.list()' });
    assert.deepStrictEqual([a.status, a.ok], [200, false]);
    a = await post({ lang: 'dataview', source: 'LIST WHERE file.name = this.file.name', from: 'Tableau' });
    assert.deepStrictEqual(a.items.map((x) => x.id), ['Tableau'], 'from : this.file');
    a = await post({ lang: 'dataview', source: 'LIST WHERE file.name = this.file.name', from: 'Absente' });
    assert.deepStrictEqual(a.items, [], 'une note inconnue : pas de this');
    assert.strictEqual((await post({ lang: 'dataview' })).status, 400);
    assert.strictEqual((await fetch(srv.url + '/api/query', { headers: { 'X-Cortex': '1' } })).status, 405);
    const raw = await env.rawFetch(srv.url + '/api/query', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: 'dataview', source: 'LIST' }) });
    assert.strictEqual(raw.status, 401, 'sans le secret local');
    assert.strictEqual(fs.readFileSync(path.join(vaultDir, 'Tableau.md'), 'utf8'), before, 'le bloc n\'est jamais réécrit');

    // ---------- Chromium ----------
    let pw;
    try { pw = require('playwright'); } catch { pw = null; }
    if (pw) { try { chrome = await pw.chromium.launch(); } catch (e) { if (must) throw e; chrome = null; } }
    if (!chrome) {
      if (must) throw new Error('navigateur exigé (CORTEX_TEST_BROWSER=1)');
      console.log('query: OK (navigateur sauté)');
      return;
    }
    const origin = `http://127.0.0.1:${srv.port}`;
    const errors = [];
    const watch = async (ctx) => {
      await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url()); if (u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:') return rt.continue(); errors.push('hors du serveur : ' + u.href); return rt.abort(); });
      ctx.on('page', (p) => { p.on('pageerror', (e) => errors.push('pageerror : ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); }); });
    };
    const until = async (fn, what, ms = 6000) => {
      const end = Date.now() + ms;
      for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v) return v; if (Date.now() > end) throw new Error(`${what} : rien après ${ms} ms`); await new Promise((res) => setTimeout(res, 100)); }
    };
    const shots = process.env.CORTEX_QUERY_SHOTS; // un dossier : les captures pour les regarder
    for (const theme of ['light', 'dark']) {
      const ctx = await chrome.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
      await watch(ctx);
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript((t) => { try { localStorage.setItem('cortexTheme', t); localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } }, theme);
      const page = await ctx.newPage();
      await page.goto(origin + '/#/Tableau', { waitUntil: 'load' });
      await until(() => page.evaluate(() => state.current?.id === 'Tableau'), 'Tableau ouverte');
      await page.evaluate(() => setMode('read'));
      await until(() => page.$$eval('#preview .qbox .qhead', (h) => h.length === 3 && h.every((x) => !/chargement/.test(x.textContent))), 'les trois blocs dessinés');
      const seen = await page.$$eval('#preview .qbox', (boxes) => boxes.map((b) => ({ head: b.querySelector('.qhead').textContent, tasks: [...b.querySelectorAll('.qtask .qtext')].map((x) => x.textContent), links: [...b.querySelectorAll('.qlist [data-qnote]')].map((x) => x.dataset.qnote), from: [...b.querySelectorAll('.qfrom')].map((x) => x.textContent), err: b.querySelector('.qerr')?.textContent || null })));
      assert.deepStrictEqual(seen[0], { head: 'Liste automatique · 1 résultat', tasks: ['DM de maths'], links: [], from: ['Maths'], err: null });
      assert.deepStrictEqual(seen[1], { head: 'Liste automatique · 2 résultats', tasks: [], links: ['Cours/Français', 'Cours/Maths'], from: [], err: null });
      assert.match(seen[2].err, /dataviewjs ne sont pas pris en charge/);
      assert.strictEqual(await page.$$eval('#preview input[data-task]', (x) => x.length), 1, 'la case de la note garde son rang');
      assert.strictEqual(await page.evaluate(() => document.querySelector('#editor').value.includes('```tasks')), true, 'en édition, le bloc reste du texte');
      if (theme === 'dark') {
        const color = await page.$eval('#preview .qbox', (b) => getComputedStyle(b).backgroundColor);
        assert.notStrictEqual(color, 'rgba(0, 0, 0, 0)');
      }
      if (shots) await page.screenshot({ path: path.join(shots, `query-${theme}.png`) });
      if (theme === 'dark') {
        // cocher depuis le bloc : la tâche est cochée dans sa note d'origine, le bloc se redessine
        await page.click('#preview .qbox input[data-qtask="0"]');
        await until(() => /- \[x\] DM de maths #maths 📅 2026-12-10 ✅ \d{4}-\d{2}-\d{2}/.test(fs.readFileSync(path.join(vaultDir, 'Cours/Maths.md'), 'utf8')), 'DM cochée dans Cours/Maths');
        await until(() => page.$eval('#preview .qbox .qhead', (h) => h.textContent === 'Liste automatique · 0 résultat'), 'le bloc à jour');
        assert.strictEqual(fs.readFileSync(path.join(vaultDir, 'Tableau.md'), 'utf8'), before, 'la note du bloc n\'a pas changé');
        // une note changée sur le disque : la liste suit (SSE change)
        fs.appendFileSync(path.join(vaultDir, 'Cours/Maths.md'), '- [ ] Nouveau DM #maths\n');
        await until(() => page.$eval('#preview .qbox .qtext', (x) => x.textContent === 'Nouveau DM'), 'la nouvelle tâche dans le bloc');
        // un lien du bloc ouvre la note
        await page.locator('#preview .qbox').nth(1).locator('[data-qnote="Cours/Français"]').click();
        await until(() => page.evaluate(() => state.current?.id === 'Cours/Français'), 'Français ouverte par le bloc');
      }
      await ctx.close();
    }
    // ---------- le téléphone ----------
    const phone = await chrome.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1 });
    await watch(phone);
    await env.browserTrust(phone, srv);
    const m = await phone.newPage();
    await m.goto(origin + '/m.html', { waitUntil: 'load' });
    await m.click('#notesBtn');
    await m.click('#find');
    await m.fill('#nq', 'Tableau');
    await until(() => m.$('#nfound [data-nid="Tableau"]'), 'Tableau trouvée');
    await m.click('#nfound [data-nid="Tableau"]');
    await until(() => m.$$eval('#nbody .qbox .qhead', (h) => h.length === 3 && h.every((x) => !/chargement/.test(x.textContent))), 'les blocs sur le téléphone');
    assert.deepStrictEqual(await m.$$eval('#nbody .qbox .qtext', (x) => x.map((e) => e.textContent)), ['Nouveau DM']);
    assert.deepStrictEqual(await m.$$eval('#nbody .qbox .qlist [data-qnote]', (x) => x.map((e) => e.dataset.qnote)), ['Cours/Français', 'Cours/Maths']);
    if (shots) await m.screenshot({ path: path.join(shots, 'query-phone.png'), fullPage: true });
    await m.click('#nbody .qbox input[data-qtask="0"]');
    await until(() => /- \[x\] Nouveau DM #maths ✅/.test(fs.readFileSync(path.join(vaultDir, 'Cours/Maths.md'), 'utf8')), 'cochée depuis le téléphone');
    await until(() => m.$eval('#nbody .qbox .qhead', (h) => h.textContent === 'Liste automatique · 0 résultat'), 'le bloc du téléphone à jour');
    await m.click('#nbody .qbox [data-qnote="Cours/Maths"]');
    await until(() => m.$eval('#ntitle', (t) => t.textContent === 'Maths'), 'Maths ouverte depuis le bloc');
    await phone.close();
    assert.deepStrictEqual(errors, []);
    console.log('query: OK');
  } catch (e) { console.error(e); process.exitCode = 1; } finally {
    if (chrome) await chrome.close();
    srv.server.close();
    setTimeout(() => process.exit(process.exitCode || 0), 50);
  }
})();
