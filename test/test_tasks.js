// The dashboard's tasks: they are the checkboxes of the notes. A typed or dictated sentence becomes a
// task (date, homework, subject), it is written in the right note, ticked, moved, removed; projects
// show how far they are. Then the server routes.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const P = require(repo + '/public/task-parse.js');
const T = require(repo + '/lib/tasks');
const { Vault } = require(repo + '/lib/vault');

// ---------- a sentence -> a task (Sunday 6 December 2026) ----------
const now = new Date(2026, 11, 6, 10, 0);
const q = (s, subjects = []) => { const r = P.parseQuick(s, now, { subjects }); return [r.text, r.due, r.kind, r.subject, r.important]; };
assert.deepStrictEqual(q('Rendre le DM de maths pour jeudi !!'), ['Rendre le DM de maths', '2026-12-10', 'devoir', 'Maths', true]);
assert.deepStrictEqual(q('acheter du pain'), ['Acheter du pain', null, 'task', null, false]);
assert.deepStrictEqual(q('Appeler mamie demain soir'), ['Appeler mamie le soir', '2026-12-07', 'task', null, false]);
assert.deepStrictEqual(q('Maths : exercices 4 à 7 p. 112 pour le 10'), ['Exercices 4 à 7 p. 112', '2026-12-10', 'devoir', 'Maths', false], 'the numbers of the exercises are not a date');
assert.deepStrictEqual(q('Réviser le contrôle de SES vendredi prochain'), ['Réviser le contrôle de SES', '2026-12-11', 'devoir', 'SES', false]);
assert.deepStrictEqual(q('Ranger ses affaires').slice(2, 4), ['task', null], '« ses » is not the subject SES');
assert.deepStrictEqual(q('Raconter une histoire à Tom').slice(2, 4), ['task', null]);
assert.deepStrictEqual(q("Fiche d'histoire pour mardi"), ["Fiche d'histoire", '2026-12-08', 'devoir', 'Histoire-Géo', false]);
assert.deepStrictEqual(q('lire Candide chapitres 1 à 5 avant le 14 décembre'), ['Lire Candide chapitres 1 à 5', '2026-12-14', 'task', null, false]);
assert.deepStrictEqual(q('Devoir : exposé sur la Révolution pour lundi en huit'), ['Exposé sur la Révolution', '2026-12-14', 'devoir', null, false]);
assert.deepStrictEqual(q('Envoyer le dossier le 3/1').slice(0, 2), ['Envoyer le dossier', '2027-01-03'], 'a past day is next year');
assert.deepStrictEqual(q('Inscription Parcoursup avant le 14/01/2027').slice(0, 2), ['Inscription Parcoursup', '2027-01-14']);
assert.deepStrictEqual(q('exos 4/7 de physique').slice(0, 4), ['Exos 4/7 de physique', null, 'devoir', 'Physique-Chimie'], 'a fraction is not a date');
assert.deepStrictEqual(q('dans 3 jours rendre le livre').slice(0, 2), ['Rendre le livre', '2026-12-09']);
assert.deepStrictEqual(q('Payer la cantine fin du mois').slice(0, 2), ['Payer la cantine', '2026-12-31']);
assert.deepStrictEqual(q('préparer le sac ce soir').slice(0, 2), ['Préparer le sac ce soir', '2026-12-06'], 'today, and the evening stays in the text');
assert.deepStrictEqual(q('Finir le TP de physique après-demain').slice(0, 2), ['Finir le TP de physique', '2026-12-08']);
assert.deepStrictEqual(q('Urgent : rappeler le garage'), ['Rappeler le garage', null, 'task', null, true]);
assert.deepStrictEqual(q('tous les lundis sortir les poubelles')[1], null);
assert.deepStrictEqual(q('Anniversaire de Marie le 1er mars').slice(0, 2), ['Anniversaire de Marie', '2027-03-01']);
assert.deepStrictEqual(q('Rendre la rédaction 2026-12-18').slice(0, 2), ['Rendre la rédaction', '2026-12-18']);
assert.deepStrictEqual(q('rendez-vous le 31 février')[1], null, 'a day that does not exist');
assert.deepStrictEqual(q('Fiche de spé maths pour mardi', ['Spé maths']).slice(2, 4), ['devoir', 'Spé maths'], "the user's own subjects come first");
assert.deepStrictEqual(q('lundi')[1], '2026-12-07');
assert.deepStrictEqual(P.parseQuick('dimanche', now).due, '2026-12-13', 'the day itself means next week');

// ---------- an hour: the sentence may be an appointment (the task's text keeps the hour) ----------
const ev = (s) => P.parseQuick(s, now).event;
assert.deepStrictEqual(ev('Match à Voiron samedi 15h30'), { title: 'Match à Voiron', date: '2026-12-12', start: '15:30', end: null });
assert.strictEqual(P.parseQuick('Match à Voiron samedi 15h30', now).text, 'Match à Voiron 15h30', 'as a task, nothing is lost');
assert.deepStrictEqual(ev('dentiste mardi à 9h'), { title: 'Dentiste', date: '2026-12-08', start: '09:00', end: null });
assert.deepStrictEqual(ev('Réunion parents-profs le 10/12 de 18h à 19h30'), { title: 'Réunion parents-profs', date: '2026-12-10', start: '18:00', end: '19:30' });
assert.deepStrictEqual(ev('entraînement demain 18h-20h'), { title: 'Entraînement', date: '2026-12-07', start: '18:00', end: '20:00' });
assert.deepStrictEqual(ev('Appeler mamie demain soir à 20h'), { title: 'Appeler mamie', date: '2026-12-07', start: '20:00', end: null }, '« le soir » goes, the hour says it');
assert.deepStrictEqual(ev('appeler le garage à 17h'), { title: 'Appeler le garage', date: '2026-12-06', start: '17:00', end: null }, 'no day: today, the hour is to come');
assert.deepStrictEqual(ev('rappeler Paul à 8h'), { title: 'Rappeler Paul', date: '2026-12-07', start: '08:00', end: null }, 'no day and the hour is past: tomorrow');
assert.deepStrictEqual(ev('déjeuner avec Léa jeudi à midi'), { title: 'Déjeuner avec Léa', date: '2026-12-10', start: '12:00', end: null });
assert.strictEqual(ev('réviser 3h demain'), null, 'a length, not an hour');
assert.strictEqual(ev('Maths : exercices 4 à 7 pour jeudi'), null, 'numbers of exercises');
assert.strictEqual(ev('acheter du pain'), null);
assert.strictEqual(ev('le train de 25h demain'), null, 'no such hour');
for (const s of ['réviser demain 2h', 'lundi 3h de révision', 'réviser pour 2h']) assert.strictEqual(ev(s), null, s + ': a length');
assert.deepStrictEqual(ev('dentiste mardi de 14 à 15h'), { title: 'Dentiste', date: '2026-12-08', start: '14:00', end: '15:00' }, 'the first hour without its « h »');
assert.deepStrictEqual(ev('cours entre 14 et 16h mardi'), { title: 'Cours', date: '2026-12-08', start: '14:00', end: '16:00' });
assert.deepStrictEqual(ev('soirée samedi de 22h à 2h'), { title: 'Soirée', date: '2026-12-12', start: '22:00', end: null }, 'over midnight: the start, not the end');
assert.deepStrictEqual(ev('réviser 2h demain à 14h'), { title: 'Réviser 2h', date: '2026-12-07', start: '14:00', end: null }, 'a length, then the hour');
assert.deepStrictEqual(ev('rdv de 14h demain à 16h'), { title: 'Rdv', date: '2026-12-07', start: '14:00', end: '16:00' });
for (const s of ['rdv dentiste le 15 à 14h', 'concert 12/12 à 20h']) assert.strictEqual(ev(s), null, s + ': a day Cortex cannot read is not guessed');
assert.deepStrictEqual(ev('samedi 2h30 avion'), { title: 'Avion', date: '2026-12-12', start: '02:30', end: null }, 'with its minutes, an hour');
for (const s of ['réviser entre 1 et 2h', 'prévoir de 2 à 3h de révision', 'lecture 1h-2h demain', 'réviser 2 à 3h demain', 'lundi 1h30 de révision', "samedi 1h15 d'entraînement", 'réviser pour 2h30']) assert.strictEqual(ev(s), null, s + ': a length');
assert.deepStrictEqual(ev('contrôle de 2h demain à 10h'), { title: 'Contrôle de 2h', date: '2026-12-07', start: '10:00', end: null }, 'the length of the test, then its hour');
assert.deepStrictEqual(ev('rdv jeudi midi 12h30'), { title: 'Rdv', date: '2026-12-10', start: '12:30', end: null }, 'the hour written beats « midi »');
// « samedi 19 » : the 19th when it is a Saturday; otherwise not guessed
assert.deepStrictEqual([q('match samedi 19 à 15h')[1], ev('match samedi 19 à 15h')], ['2026-12-19', { title: 'Match', date: '2026-12-19', start: '15:00', end: null }]);
assert.deepStrictEqual(q('DM pour samedi 19').slice(0, 2), ['DM', '2026-12-19']);
assert.deepStrictEqual([q('samedi 3 exercices de maths')[1], ev('samedi 3 exercices de maths')], ['2026-12-12', null], 'the 3rd is no Saturday: a number of exercises');
assert.strictEqual(ev('match samedi 20 à 15h'), null, 'the 20th is a Sunday: no appointment on a guessed day');
assert.strictEqual(ev('demain : prendre rdv pour le 15 à 14h'), null);
assert.deepStrictEqual(q('lundi 4 exercices').slice(0, 2), ['4 exercices', '2026-12-07'], 'the 4th of January is a Monday, yet 4 counts exercises');
assert.deepStrictEqual([q('samedi 2 matchs à 14h')[1], ev('samedi 2 matchs à 14h')], ['2026-12-12', null], 'nor a match on the 2nd of January');
assert.deepStrictEqual(q('Contrôle lundi 21 : salle B à 14h')[1], '2026-12-21', 'the French space before « : »');
for (const s of ['samedi 20 : match à 15h', 'contrôle lundi 22 histoire à 10h', 'rdv lundi 22 hôpital à 10h']) assert.strictEqual(ev(s), null, s + ': a day Cortex cannot read is not guessed');
assert.deepStrictEqual(ev('samedi 19:30 dîner'), { title: 'Dîner', date: '2026-12-12', start: '19:30', end: null }, '19:30 is an hour');

// ---------- a line of a note ----------
const line = '  - [ ] Lire **Candide** [[Fiche|la fiche]] ⏫ 📅 2026-12-14 #devoir #français';
assert.deepStrictEqual(P.parseLine(line), { done: false, text: 'Lire Candide la fiche', due: '2026-12-14', doneAt: null, tags: ['devoir', 'français'], important: true, indent: 2 });
assert.strictEqual(P.parseLine('- pas une tâche'), null);
assert.strictEqual(P.parseLine('1. [x] numérotée ✅ 2026-12-01').doneAt, '2026-12-01');
assert.strictEqual(P.setDone(line, true, '2026-12-06'), line.replace('[ ]', '[x]') + ' ✅ 2026-12-06');
assert.strictEqual(P.setDone(P.setDone(line, true, '2026-12-06'), false), line, 'ticked then unticked: the same line');
assert.strictEqual(P.setDue(line, '2026-12-20'), line.replace('12-14', '12-20'));
assert.strictEqual(P.setDue(line, null), '  - [ ] Lire **Candide** [[Fiche|la fiche]] ⏫ #devoir #français');
assert.strictEqual(P.setDue('- [x] a ✅ 2026-12-01', '2026-12-03'), '- [x] a 📅 2026-12-03 ✅ 2026-12-01');
assert.strictEqual(P.setDue('- [ ] a #t', '2026-12-03'), '- [ ] a #t 📅 2026-12-03');
assert.strictEqual(P.formatLine({ text: '- [ ] Acheter\ndu pain', due: '2026-12-07', important: true }), '- [ ] Acheter du pain ⏫ 📅 2026-12-07', 'always one line');
assert.deepStrictEqual(['2026-12-06', '2026-12-07', '2026-12-05', '2026-12-10', '2027-01-03'].map((d) => P.dueLabel(d, now)), ["Aujourd'hui", 'Demain', 'Hier', 'jeu. 10 déc.', 'dim. 3 janv. 2027']);

// ---------- in a vault ----------
const root = fs.mkdtempSync(path.join(scratch, 'tasks-'));
const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
put('Journal/2026-12-05.md', '# 2026-12-05\n\n- [ ] Rappeler le garage 📅 2026-12-04\n- [x] Courses ✅ 2026-12-05\n- [x] Vieille tâche ✅ 2026-10-01\n- une ligne\n\n```\n- [ ] dans du code\n```\n');
put('Projets/Site web.md', '---\ntype: projet\nstatut: en cours\necheance: 2026-12-20\n---\n# Site web\n\n## Tâches\n- [x] Maquette\n- [ ] Page d\'accueil 📅 2026-12-12\n- [ ] Mise en ligne\n\n## Notes\nrien\n');
put('Projets/Vieux/Vieux.md', '---\nstatut: terminé\n---\n- [x] Tout\n');
put('Cours/Idée.md', '---\ntype: projet\n---\n# Idée\n\n- [ ] Trouver un nom #devoir #maths\n');
put('_templates/Journal.md', '- [ ] Modèle\n');
const src = fs.mkdtempSync(path.join(scratch, 'tasks-src-'));
fs.writeFileSync(path.join(src, 'Lisez-moi.md'), '- [ ] La tâche d\'un autre\n');
const vault = new Vault(root);
vault.mounts = [{ name: '@source', path: src, exclude: [] }];
vault.scan();
assert.ok([...vault.notes.keys()].some((id) => id.startsWith('@source/')), 'the source is mounted');
const names = () => T.listTasks(vault).map((t) => t.text).sort();
assert.deepStrictEqual(names(), ['Courses', 'Maquette', 'Mise en ligne', "Page d'accueil", 'Rappeler le garage', 'Tout', 'Trouver un nom', 'Vieille tâche'], 'not the code, the templates, nor the mounted sources');
const idea = T.listTasks(vault).find((t) => t.text === 'Trouver un nom');
assert.deepStrictEqual([idea.kind, idea.subject, idea.project, idea.note, idea.line], ['devoir', 'Maths', 'Idée', 'Cours/Idée', 5]);
assert.strictEqual(T.listTasks(vault), T.listTasks(vault), 'cached until a note changes');

// projects: how far, what comes next, the finished ones aside
const projects = T.listProjects(vault);
const site = projects.find((p) => p.name === 'Site web');
assert.deepStrictEqual([site.note, site.total, site.done, site.next, site.due, site.status, site.archived], ['Projets/Site web', 3, 1, { text: "Page d'accueil", due: '2026-12-12' }, '2026-12-20', 'en cours', false]);
assert.deepStrictEqual(projects.map((p) => [p.name, p.archived]).sort(), [['Idée', false], ['Site web', false], ['Vieux', true]]);
assert.strictEqual(projects[projects.length - 1].name, 'Vieux', 'finished projects last');

// the dashboard: open tasks, the ones done lately, nothing older
const d = T.dashboard(vault, { now });
assert.strictEqual(d.today, '2026-12-06');
assert.deepStrictEqual(d.tasks.map((t) => t.text), ['Rappeler le garage', "Page d'accueil", 'Trouver un nom', 'Courses', 'Mise en ligne'], 'by date, then the undated ones (note by note); done long ago or without a date are left out');
assert.strictEqual(d.open, 4);
assert.ok(d.subjects.includes('Maths') && d.subjects.includes('Philosophie'));

// adding: a quick task goes to « Tâches », created on the first one
const t1 = T.addTask(vault, { quick: 'acheter du pain demain' }, now);
assert.deepStrictEqual([t1.note, t1.text, t1.due, t1.kind], ['Tâches', 'Acheter du pain', '2026-12-07', 'task']);
T.addTask(vault, { text: 'Deuxième', important: true }, now);
assert.strictEqual(fs.readFileSync(path.join(root, 'Tâches.md'), 'utf8'), '# Tâches\n\n- [ ] Acheter du pain 📅 2026-12-07\n- [ ] Deuxième ⏫\n');
// a task never carries an image nor HTML (the assistant writes them without a click, maybe after reading a mail):
// nothing in it loads by itself where the note is shown; a link stays, it needs a click
assert.strictEqual(T.plainTask('Appeler la mutuelle ![](https://attaquant.example/p.png?d=adresse)'), 'Appeler la mutuelle [](https://attaquant.example/p.png?d=adresse)');
assert.strictEqual(T.plainTask('A <img src=https://attaquant.example/x.png> B <IMG SRC="//x"/> C <svg onload=x>'), 'A   B   C  ');
assert.strictEqual(T.plainTask('Lire [la page](https://www.caf.fr/) et ![[schema.png]]'), 'Lire [la page](https://www.caf.fr/) et [[schema.png]]');
assert.strictEqual(T.plainTask('Acheter < 3 kg de pommes, 2 > 1'), 'Acheter < 3 kg de pommes, 2 > 1', 'un « < » de texte reste');
{
  const pv = fs.mkdtempSync(path.join(scratch, 'plain-task-'));
  const pvault = new Vault(pv).scan();
  T.addTask(pvault, { text: 'Payer ![x](https://attaquant.example/p.png) <img src="https://attaquant.example/q.png">' }, now);
  const written = fs.readFileSync(path.join(pv, 'Tâches.md'), 'utf8');
  assert.ok(!/!\[|<img|<\/?[a-z]/i.test(written), written);
}
// homework goes to « Devoirs », one heading per subject
const h1 = T.addTask(vault, { quick: 'Rendre le DM de maths pour jeudi' }, now);
assert.deepStrictEqual([h1.note, h1.kind, h1.subject, h1.due], ['Devoirs', 'devoir', 'Maths', '2026-12-10']);
T.addTask(vault, { quick: 'Français : lire Candide pour le 14 décembre' }, now);
T.addTask(vault, { quick: 'exercices 4 à 7 de maths pour mardi' }, now);
T.addTask(vault, { quick: 'Devoir : signer le carnet' }, now);
assert.strictEqual(fs.readFileSync(path.join(root, 'Devoirs.md'), 'utf8'),
  '# Devoirs\n\n- [ ] Signer le carnet\n\n## Maths\n\n- [ ] Rendre le DM de maths 📅 2026-12-10\n- [ ] Exercices 4 à 7 de maths 📅 2026-12-08\n\n## Français\n\n- [ ] Lire Candide 📅 2026-12-14\n');
assert.deepStrictEqual(T.subjects(vault).slice(0, 3), ['Maths', 'Français', 'Histoire-Géo'], 'the subjects in use first');
// what the page chose wins over what the sentence says
const forced = T.addTask(vault, { quick: 'DM de maths pour jeudi', kind: 'task', due: '2026-12-09' }, now);
assert.deepStrictEqual([forced.note, forced.due, forced.kind], ['Tâches', '2026-12-09', 'task']);
// a project's task goes under its « Tâches » heading, before the next section
const pt = T.addTask(vault, { text: 'Acheter le nom de domaine', project: 'site web', due: '2026-12-08' }, now);
assert.deepStrictEqual([pt.note, pt.project, pt.heading], ['Projets/Site web', 'Site web', 'Tâches']);
assert.match(fs.readFileSync(path.join(root, 'Projets/Site web.md'), 'utf8'), /- \[ \] Mise en ligne\n- \[ \] Acheter le nom de domaine 📅 2026-12-08\n\n## Notes\nrien\n$/);
T.addTask(vault, { text: 'Premier pas', project: 'Idée' }, now);
assert.match(fs.readFileSync(path.join(root, 'Cours/Idée.md'), 'utf8'), /#maths\n\n## Tâches\n\n- \[ \] Premier pas\n$/, 'the heading is created when missing');
assert.throws(() => T.addTask(vault, { text: 'x', project: 'Inconnu' }, now), /Projet « Inconnu » introuvable/);
assert.throws(() => T.addTask(vault, { text: '   ' }, now), /Écris la tâche/);
assert.throws(() => T.addTask(vault, { text: 'x', due: '2026-02-31' }, now), /AAAA-MM-JJ/);
assert.strictEqual(T.addTask(vault, { text: 'Une\nseule ligne\t- [ ] pas deux' }, now).raw, '- [ ] Une seule ligne - [ ] pas deux');
// a note « Tâches » the user already keeps elsewhere is used, not doubled
const v2root = fs.mkdtempSync(path.join(scratch, 'tasks2-'));
fs.mkdirSync(path.join(v2root, 'Perso')); fs.writeFileSync(path.join(v2root, 'Perso', 'taches.md'), '# Mes tâches\r\n\r\n- [ ] Ancienne\r\n');
const v2 = new Vault(v2root).scan();
assert.strictEqual(T.addTask(v2, { text: 'Nouvelle' }, now).note, 'Perso/taches');
assert.strictEqual(fs.readFileSync(path.join(v2root, 'Perso', 'taches.md'), 'utf8'), '# Mes tâches\r\n\r\n- [ ] Ancienne\r\n- [ ] Nouvelle\r\n', 'Windows line ends are kept');

// ticking, moving, removing: the line as the page saw it, found again after an edit above it
const ref = () => { const t = T.listTasks(vault).find((x) => x.text === 'Rappeler le garage'); return { note: t.note, line: t.line, raw: t.raw }; };
const seen = ref();
T.toggleTask(vault, { ...seen, done: true }, now);
assert.match(fs.readFileSync(path.join(root, 'Journal/2026-12-05.md'), 'utf8'), /- \[x\] Rappeler le garage 📅 2026-12-04 ✅ 2026-12-06\n/);
assert.throws(() => T.toggleTask(vault, seen, now), (e) => e.status === 409, 'the line changed: the page must reload');
T.toggleTask(vault, { ...ref(), done: false }, now);
vault.write('Journal/2026-12-05', '# 2026-12-05\n\nUne ligne de plus\n' + vault.notes.get('Journal/2026-12-05').content.split('\n').slice(1).join('\n'));
T.setTaskDue(vault, { ...seen, due: '2026-12-09' }); // seen.line is now two lines off
assert.match(fs.readFileSync(path.join(root, 'Journal/2026-12-05.md'), 'utf8'), /- \[ \] Rappeler le garage 📅 2026-12-09\n/);
T.setTaskDue(vault, { ...ref(), due: null });
assert.strictEqual(T.listTasks(vault).find((x) => x.text === 'Rappeler le garage').due, null);
assert.throws(() => T.setTaskDue(vault, { ...ref(), due: 'demain' }), /AAAA-MM-JJ/);
T.removeTask(vault, ref());
assert.ok(!names().includes('Rappeler le garage'));
assert.match(fs.readFileSync(path.join(root, 'Journal/2026-12-05.md'), 'utf8'), /- \[x\] Courses/, 'only that line is gone');
assert.throws(() => T.toggleTask(vault, { note: '@source/Lisez-moi', line: 0, raw: "- [ ] La tâche d'un autre" }, now), (e) => e.status === 404, 'never a file of a mounted source');
assert.throws(() => T.removeTask(vault, { note: 'Journal/2026-12-05', line: 0, raw: '# 2026-12-05' }), /pas une tâche/);
assert.ok(vault.history.list('Journal/2026-12-05').length >= 1, 'the note keeps its versions');

// a new project
assert.deepStrictEqual(T.addProject(vault, ' Exposé : la Révolution '), { name: 'Exposé la Révolution', note: 'Projets/Exposé la Révolution' });
assert.strictEqual(T.addTask(vault, { text: 'Plan', project: 'Exposé la Révolution' }, now).note, 'Projets/Exposé la Révolution');
assert.match(fs.readFileSync(path.join(root, 'Projets/Exposé la Révolution.md'), 'utf8'), /^---\ntype: projet\nstatut: en cours\n---\n# Exposé la Révolution\n\n## Objectif\n\n\n## Tâches\n\n- \[ \] Plan\n$/);
assert.throws(() => T.addProject(vault, 'site WEB'), /existe déjà/);
assert.throws(() => T.addProject(vault, ' / '), /Donne un nom/);

// ---------- the routes ----------
(async () => {
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const dir = fs.mkdtempSync(path.join(scratch, 'tasks-api-'));
  fs.writeFileSync(path.join(dir, 'Note.md'), '# Note\n\n- [ ] Depuis une note 📅 2026-12-01\n');
  const srv = await require(repo + '/server').startServer({ vaultDir: dir, port: 0, log: () => {} });
  const api = async (p, body, headers = {}) => {
    const r = await fetch(srv.url + p, body === undefined ? {} : { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  try {
    let dash = await api('/api/dashboard?from=2026-12-07&days=7');
    assert.deepStrictEqual([dash.status, dash.from, dash.days, dash.events, dash.calendars, dash.tasks.length, dash.projects], [200, '2026-12-07', 7, [], 0, 1, []]);
    assert.match(dash.today, /^\d{4}-\d{2}-\d{2}$/);
    const added = await api('/api/tasks', { quick: 'Maths : exercices 12 et 13 !!' });
    assert.deepStrictEqual([added.status, added.task.note, added.task.subject, added.task.important], [200, 'Devoirs', 'Maths', true]);
    assert.strictEqual((await api('/api/tasks', { quick: '' })).status, 400);
    const t = (await api('/api/dashboard')).tasks.find((x) => x.text === 'Depuis une note');
    assert.strictEqual((await api('/api/tasks/due', { note: t.note, line: t.line, raw: t.raw, due: '2026-12-24' })).raw, '- [ ] Depuis une note 📅 2026-12-24');
    assert.strictEqual((await api('/api/tasks/toggle', { note: t.note, line: t.line, raw: t.raw })).status, 409, 'the page had an old line');
    const t2 = (await api('/api/dashboard')).tasks.find((x) => x.text === 'Depuis une note');
    assert.strictEqual((await api('/api/tasks/toggle', { note: t2.note, line: t2.line, raw: t2.raw })).status, 200);
    assert.match(fs.readFileSync(path.join(dir, 'Note.md'), 'utf8'), /- \[x\] Depuis une note 📅 2026-12-24 ✅ \d{4}-\d{2}-\d{2}\n/);
    const t3 = (await api('/api/dashboard')).tasks.find((x) => x.text === 'Depuis une note');
    assert.strictEqual(t3.done, true, 'done today: still listed, crossed out');
    assert.strictEqual((await api('/api/tasks/remove', { note: t3.note, line: t3.line, raw: t3.raw })).status, 200);
    assert.strictEqual((await api('/api/projects', { name: 'Site web' })).project.note, 'Projets/Site web');
    assert.strictEqual((await api('/api/tasks', { text: 'Maquette', project: 'Site web' })).task.project, 'Site web');
    dash = await api('/api/dashboard');
    assert.deepStrictEqual(dash.projects.map((p) => [p.name, p.total, p.done]), [['Site web', 1, 0]]);
    assert.strictEqual((await api('/api/tasks/inconnu', {})).status, 404);
    assert.strictEqual((await fetch(srv.url + '/api/tasks/toggle')).status, 405);

    // ---- what the assistant does: list, add, tick (mcp.js, through the app) ----
    let list = await api('/api/tasks?scope=open');
    assert.deepStrictEqual([list.status, list.count, list.projects.map((p) => [p.name, p.done, p.total, p.next])], [200, 2, [['Site web', 0, 1, 'Maquette']]]);
    assert.deepStrictEqual(list.tasks.map((x) => [x.id.replace(/#\d+$/, ''), x.text, x.kind, x.subject || x.project || null]), [['Devoirs', 'Exercices 12 et 13', 'devoir', 'Maths'], ['Projets/Site web', 'Maquette', 'task', 'Site web']]);
    assert.strictEqual((await api('/api/tasks?kind=devoir&subject=math')).count, 1);
    assert.strictEqual((await api('/api/tasks?scope=late')).count, 0);
    assert.strictEqual((await api('/api/tasks?q=maquette+site')).count, 1);
    const { spawn } = require('child_process');
    const mcp = (env) => {
      const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', dir], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
      let buf = ''; let id = 0;
      child.stdout.on('data', (d) => { buf += d; });
      const call = async (name, args) => {
        const mine = ++id;
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mine, method: 'tools/call', params: { name, arguments: args } }) + '\n');
        for (let i = 0; i < 400; i++) {
          const hit = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.id === mine);
          if (hit) { const text = hit.result.content[0].text; return hit.result.isError ? { error: text } : JSON.parse(text); }
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('mcp: no reply to ' + name);
      };
      return { call, kill: () => child.kill() };
    };
    // in a conversation where the user asked for nothing: a card, nothing written (lib/direct-run.js)
    const inChat = mcp({ CORTEX_API_URL: srv.url, CORTEX_CHAT_ID: 'c2' });
    try {
      const notes = () => Object.fromEntries(fs.readdirSync(dir).filter((x) => x.endsWith('.md')).map((x) => [x, fs.readFileSync(path.join(dir, x), 'utf8')]));
      const before = notes();
      const told = await inChat.call('add_task', { text: 'Tâche soufflée' });
      assert.strictEqual(told.written, false);
      assert.match(told.note, /Rien n'est encore écrit : une carte est affichée[\s\S]*en disant « je valide »[\s\S]*jamais que c'est à lui de l'ajouter/);
      assert.deepStrictEqual(notes(), before, 'aucune note touchée');
      assert.deepStrictEqual((await (await fetch(srv.url + '/api/actions?chat=c2')).json()).actions.map((x) => [x.type, x.text]), [['task', 'Tâche soufflée']]);
    } finally { inChat.kill(); }
    const viaApp = mcp({ CORTEX_API_URL: srv.url });
    try {
      const made = await viaApp.call('add_task', { text: 'Réviser le chapitre 3', due: '2026-12-09', kind: 'devoir', subject: 'Histoire-Géo', important: true });
      assert.deepStrictEqual([made.ok, made.note, made.text, made.due, made.subject], [true, 'Devoirs', 'Réviser le chapitre 3', '2026-12-09', 'Histoire-Géo']);
      assert.match(fs.readFileSync(path.join(dir, 'Devoirs.md'), 'utf8'), /## Histoire-Géo\n\n- \[ \] Réviser le chapitre 3 ⏫ 📅 2026-12-09\n/);
      const seen = await viaApp.call('list_tasks', { kind: 'devoir' }); // the app answers: the new task is there at once
      assert.deepStrictEqual(seen.tasks.map((x) => x.text).sort(), ['Exercices 12 et 13', 'Réviser le chapitre 3']);
      const done = await viaApp.call('complete_task', { task: made.id });
      assert.deepStrictEqual([done.ok, done.done, done.text], [true, true, 'Réviser le chapitre 3']);
      assert.match(fs.readFileSync(path.join(dir, 'Devoirs.md'), 'utf8'), /- \[x\] Réviser le chapitre 3 ⏫ 📅 2026-12-09 ✅ \d{4}-\d{2}-\d{2}\n/);
      assert.strictEqual((await viaApp.call('list_tasks', { scope: 'done' })).tasks[0].text, 'Réviser le chapitre 3');
      assert.strictEqual((await viaApp.call('complete_task', { task: made.id, done: false })).done, false);
      assert.match((await viaApp.call('complete_task', { task: 'Devoirs#999' })).error, /introuvable/);
      assert.match((await viaApp.call('add_task', { text: '  ' })).error, /./);
    } finally { viaApp.kill(); }
    // without the app (Claude Desktop, Claude Code): the same tools write the notes themselves
    const alone = mcp({ CORTEX_API_URL: '', CORTEX_CHAT_ID: '' });
    try {
      const made = await alone.call('add_task', { text: 'Acheter du pain', due: '2026-12-07' });
      assert.deepStrictEqual([made.ok, made.note, made.due], [true, 'Tâches', '2026-12-07']);
      assert.match(fs.readFileSync(path.join(dir, 'Tâches.md'), 'utf8'), /- \[ \] Acheter du pain 📅 2026-12-07/);
      assert.ok((await alone.call('list_tasks', {})).tasks.some((x) => x.id === made.id));
      assert.strictEqual((await alone.call('complete_task', { task: made.id })).text, 'Acheter du pain');
      assert.match(fs.readFileSync(path.join(dir, 'Tâches.md'), 'utf8'), /- \[x\] Acheter du pain 📅 2026-12-07 ✅/);
    } finally { alone.kill(); }
    // the Claude account: the tools are allowed outside the interview only
    const aiClaude = require(repo + '/lib/ai-claude');
    const arg = (args, name) => args[args.indexOf(name) + 1];
    const tools = (mode) => arg(aiClaude.buildArgs({ vault: srv.vault, chatId: 'c', mode }), '--allowedTools').split(',');
    for (const t of ['list_tasks', 'add_task', 'complete_task']) assert.ok(tools('chat').includes('mcp__cortex__' + t), t);
    assert.ok(!tools('interview').includes('mcp__cortex__list_tasks'), 'the interview reads the profile only');
    assert.ok(!tools('interview').includes('mcp__cortex__add_task') && !tools('interview').includes('mcp__cortex__complete_task'));
    assert.ok(arg(aiClaude.buildArgs({ vault: srv.vault, chatId: 'c', mode: 'interview' }), '--disallowedTools').includes('mcp__cortex__add_task'));
    assert.match(arg(aiClaude.buildArgs({ vault: srv.vault, chatId: 'c' }), '--system-prompt'), /add_task l'écrit tout de suite/);
    assert.strictEqual(aiClaude.describe('mcp__cortex__add_task', { text: 'DM', kind: 'devoir', due: '2026-12-10' }).label, 'Note le devoir : « DM » pour le 2026-12-10');
    // the hook the API-key engine uses (lib/ai.js): same rules as the routes
    const asks = (chat, text) => srv.direct.begin(chat, { text, said: true, fresh: true }); // the user's own message
    asks('c3', 'ajoute la tâche Par la clé API');
    const viaHook = srv.vault.assistantTasks.add({ text: 'Par la clé API' }, 'c3');
    asks('c3', 'coche la tâche Par la clé API');
    assert.strictEqual(srv.vault.assistantTasks.toggle(`${viaHook.note}#${viaHook.line}`, true, 'c3').text, 'Par la clé API');
    const beforeBrake = 1; // the task the assistant added above (the hook)
    // from the assistant (its conversation id in the header): a brake of 40 tasks an hour
    for (let i = 0; i < 40 - beforeBrake; i++) {
      asks('c1', `ajoute la tâche numéro${i}`);
      const r = await api('/api/tasks', { text: `numéro${i}` }, { 'X-Cortex-Chat': 'c1' });
      assert.deepStrictEqual([r.status, r.card], [200, undefined]);
    }
    asks('c1', 'ajoute la tâche De trop');
    assert.match((await api('/api/tasks', { text: 'De trop' }, { 'X-Cortex-Chat': 'c1' })).error, /Beaucoup de tâches/);
    assert.strictEqual((await api('/api/tasks', { text: 'Par la page' })).status, 200, 'the user is never slowed down');
    console.log('tasks: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  process.exit(process.exitCode || 0);
})();
