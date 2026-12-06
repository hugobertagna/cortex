// Les onglets de la zone centrale (public/tabs.js) : aperçu remplacé au clic suivant, onglet gardé,
// fermeture vers le voisin puis vers le tableau de bord, renommage, restauration d'une session.
// La page (public/app.js) n'y ajoute que l'affichage : on vérifie aussi qu'elle est bien branchée.
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;
const T = require(path.join(repo, 'public', 'tabs.js'));

let n = 0;
const ok = (cond, msg) => { n++; if (!cond) { console.error('ÉCHEC : ' + msg); process.exit(1); } };
const ids = (t) => t.list.map((x) => (x.preview ? '~' : '') + x.id).join(' ');

// --- un clic ouvre un aperçu, le clic suivant le remplace à la même place
let t = T.create();
T.open(t, 'A');
ok(ids(t) === '~A' && t.active === 'A', 'un premier clic ouvre un aperçu : ' + ids(t));
T.open(t, 'B');
ok(ids(t) === '~B' && t.active === 'B', 'le clic suivant remplace l\'aperçu : ' + ids(t));
ok(T.pin(t, 'B') === true && ids(t) === 'B', 'garder l\'aperçu : ' + ids(t));
ok(T.pin(t, 'B') === false, 'garder un onglet déjà gardé ne change rien');
ok(T.pin(t, 'Z') === false, 'garder un onglet absent ne change rien');
T.open(t, 'C');
ok(ids(t) === 'B ~C' && t.active === 'C', 'un nouvel aperçu se range à droite de l\'onglet affiché : ' + ids(t));
T.open(t, 'B');
ok(ids(t) === 'B ~C' && t.active === 'B', 'revenir sur un onglet ne touche pas à l\'aperçu : ' + ids(t));
T.open(t, 'D');
ok(ids(t) === 'B ~D' && t.active === 'D', 'l\'aperçu est remplacé même s\'il n\'était pas à l\'écran : ' + ids(t));

// --- ouvrir pour garder (nouvelle note, Ctrl+P, double-clic)
T.open(t, 'E', { pin: true });
ok(ids(t) === 'B ~D E' && t.active === 'E', 'un onglet gardé ne prend pas la place de l\'aperçu : ' + ids(t));
T.open(t, 'D', { pin: true });
ok(ids(t) === 'B D E' && t.active === 'D', 'ouvrir pour garder un aperçu existant le garde : ' + ids(t));
T.open(t, 'F', { pin: true });
ok(ids(t) === 'B D F E', 'un onglet gardé se range à droite de celui à l\'écran : ' + ids(t));
t.active = null; // le tableau de bord est à l'écran
T.open(t, 'G');
ok(ids(t) === 'B D F E ~G', 'depuis le tableau de bord, le nouvel onglet va au bout : ' + ids(t));

// --- fermer : le voisin de droite, sinon celui de gauche, sinon le tableau de bord
t = T.create();
for (const id of ['A', 'B', 'C']) T.open(t, id, { pin: true });
T.open(t, 'B');
ok(T.close(t, 'B') === 'C' && ids(t) === 'A C', 'fermer l\'onglet affiché montre son voisin de droite');
ok(T.close(t, 'C') === 'A', 'sans voisin de droite, celui de gauche');
T.open(t, 'Z', { pin: true });
ok(T.close(t, 'A') === 'Z' && t.active === 'Z' && ids(t) === 'Z', 'fermer un onglet qui n\'est pas à l\'écran ne change pas ce qu\'on regarde');
ok(T.close(t, 'inconnu') === 'Z', 'fermer un onglet absent ne change rien');
ok(T.close(t, 'Z') === null && t.active === null && !t.list.length, 'le dernier onglet fermé : plus rien, le tableau de bord');

// --- fermer les autres, tout fermer
t = T.create();
for (const id of ['A', 'B', 'C']) T.open(t, id, { pin: true });
T.closeOthers(t, 'A');
ok(ids(t) === 'A' && t.active === null, 'fermer les autres : il n\'en reste qu\'un, à remettre à l\'écran');
T.open(t, 'A');
T.closeOthers(t, 'A');
ok(t.active === 'A', 'fermer les autres depuis l\'onglet affiché : il reste à l\'écran');
T.closeAll(t);
ok(!t.list.length && t.active === null, 'tout fermer');

// --- la carte : un onglet comme les autres, jamais un aperçu
t = T.create();
T.open(t, 'A');
T.open(t, T.GRAPH, { pin: true });
ok(ids(t) === '~A ' + T.GRAPH && t.active === T.GRAPH, 'la carte s\'ouvre à côté de l\'aperçu, sans le remplacer');
T.open(t, 'B');
ok(ids(t) === '~B ' + T.GRAPH, 'une note ouverte depuis la carte remplace l\'aperçu, pas la carte');

// --- renommer une note ou un dossier : les onglets suivent
t = T.create();
for (const id of ['Cours/Maths', 'Cours/Maths/Suite', 'Cours/Mathsup', 'Perso']) T.open(t, id, { pin: true });
T.open(t, 'Cours/Maths');
ok(T.rename(t, 'Cours/Maths', 'Cours/Algèbre') === true, 'renommer rend vrai quand un onglet a bougé');
ok(ids(t) === 'Cours/Algèbre Cours/Algèbre/Suite Cours/Mathsup Perso', 'la note et ce qu\'elle contient suivent, pas le nom voisin : ' + ids(t));
ok(t.active === 'Cours/Algèbre', 'l\'onglet affiché reste à l\'écran sous son nouveau nom');
ok(T.rename(t, 'Rien', 'Autre') === false, 'renommer une note sans onglet ne change rien');
T.rename(t, 'Perso', 'Cours/Mathsup');
ok(ids(t) === 'Cours/Algèbre Cours/Algèbre/Suite Cours/Mathsup', 'renommée sur une note déjà ouverte : un seul onglet');
const item = T.open(t, 'Mail/x/12', { title: 'Convocation' });
ok(item.title === 'Convocation', 'un mail garde son objet pour titre');

// --- passer d'un onglet à l'autre
t = T.create();
ok(T.next(t) === null, 'aucun onglet : rien à suivre');
for (const id of ['A', 'B', 'C']) T.open(t, id, { pin: true });
ok(T.next(t) === 'A' && T.next(t, -1) === 'B', 'suivant et précédent tournent en boucle');
t.active = null;
ok(T.next(t) === 'A' && T.next(t, -1) === 'C', 'depuis le tableau de bord : le premier, ou le dernier');

// --- ce que la bande affiche
t = T.create();
T.open(t, 'Cours/Maths/Notes', { pin: true });
T.open(t, 'Cours/Physique/Notes', { pin: true });
T.open(t, 'Documents/Ventes.xlsx');
T.open(t, T.GRAPH, { pin: true });
let l = T.labels(t);
ok(l.map((x) => x.text).join('|') === 'Notes|Notes|Ventes.xlsx|Carte', 'le nom du fichier, et « Carte » : ' + l.map((x) => x.text).join('|'));
ok(l[0].hint === 'Maths' && l[1].hint === 'Physique' && l[2].hint === '', 'deux onglets du même nom montrent leur dossier');
ok(l[2].preview === true && l[0].preview === false && l[3].active === true && l[2].active === false, 'aperçu et onglet à l\'écran sont signalés');

// --- d'une session à l'autre
t = T.create();
T.open(t, 'A', { pin: true });
T.open(t, 'Mail/x/12', { pin: true, title: 'Convocation' });
T.open(t, T.GRAPH, { pin: true });
T.open(t, 'B');
const saved = JSON.parse(JSON.stringify(T.serialize(t)));
ok(saved.length === 4 && saved.every((x) => Object.keys(x).join() === 'id,preview'), 'seuls le nom et l\'état d\'aperçu sont gardés');
let r = T.restore(saved, (id) => id === 'A' || id === 'B');
ok(ids(r) === 'A ' + T.GRAPH + ' ~B', 'les notes disparues ne reviennent pas, la carte si : ' + ids(r));
ok(r.active === null, 'on rouvre sur le tableau de bord');
r = T.restore([{ id: 'A', preview: true }, { id: 'A' }, { id: 'B', preview: true }, { id: 3 }, null, { id: '' }, { id: T.GRAPH, preview: true }, 'x']);
ok(ids(r) === '~A ' + T.GRAPH, 'ni doublon, ni second aperçu, ni entrée abîmée, ni carte en aperçu : ' + ids(r));
ok(!T.restore(null).list.length && !T.restore({ list: 1 }).list.length, 'une sauvegarde illisible : aucun onglet');

// --- glisser un onglet ailleurs dans la rangée
t = T.create();
for (const id of ['A', 'B', 'C', 'D']) T.open(t, id, { pin: true });
ok(T.move(t, 'D', 'A') === true && ids(t) === 'D A B C', 'posé avant le premier : ' + ids(t));
ok(T.move(t, 'D', null) === true && ids(t) === 'A B C D', 'posé au bout : ' + ids(t));
ok(T.move(t, 'A', 'C') === true && ids(t) === 'B A C D', 'posé avant un onglet plus loin : ' + ids(t));
ok(T.move(t, 'A', 'C') === false && T.move(t, 'A', 'A') === false && T.move(t, 'Z', 'A') === false, 'posé où il est déjà, sur lui-même, ou onglet absent : rien ne change');
ok(t.active === 'D', 'déplacer ne change pas l\'onglet à l\'écran');

// --- rouvrir le dernier onglet fermé
t = T.create();
for (const id of ['A', 'B', 'C']) T.open(t, id, { pin: true });
T.close(t, 'A'); T.close(t, 'B');
ok(T.reopen(t) === 'B' && T.reopen(t) === 'A' && T.reopen(t) === null, 'du plus récent au plus ancien, puis plus rien');
T.close(t, 'C');
T.open(t, 'C');
ok(T.reopen(t) === null, 'un onglet rouvert à la main n\'est plus à rouvrir');
T.close(t, 'C', { gone: true });
ok(T.reopen(t) === null, 'une note supprimée ne se rouvre pas');
for (const id of ['A', 'B', 'C']) T.open(t, id, { pin: true });
T.closeOthers(t, 'B');
ok(T.reopen(t) === 'C' && T.reopen(t) === 'A', '« Fermer les autres » se rattrape aussi');
T.open(t, 'Vieux', { pin: true }); T.close(t, 'Vieux');
T.rename(t, 'Vieux', 'Neuf');
ok(T.reopen(t) === 'Neuf', 'un onglet fermé suit le renommage de sa note');
t = T.create();
for (let i = 0; i < 30; i++) { T.open(t, 'N' + i, { pin: true }); T.close(t, 'N' + i); }
ok(t.closed.length === 20 && T.reopen(t) === 'N29', 'on ne se souvient que des 20 derniers');
ok(Array.isArray(T.restore([{ id: 'A' }]).closed), 'une session restaurée peut fermer et rouvrir');

// --- la page est branchée
const css = fs.readFileSync(path.join(repo, 'public', 'style.css'), 'utf8');
ok(/draggable="true"/.test(fs.readFileSync(path.join(repo, 'public', 'app.js'), 'utf8')) && /Tabs\.move\(tabs, tabDrag\.id/.test(fs.readFileSync(path.join(repo, 'public', 'app.js'), 'utf8')), 'un onglet se glisse à la souris');
ok(/\.graph-view \{ position: absolute; inset: 80px 0 0;/.test(css), 'la carte laisse voir la barre du haut et les onglets');
ok(/\.panes\.mode-split #editor, \.panes\.mode-split \.preview \{ padding-bottom: 28px; \}/.test(css), 'fenêtre étroite : les deux volets ne se chevauchent plus');
const app = fs.readFileSync(path.join(repo, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
ok(html.indexOf('src="/tabs.js"') > 0 && html.indexOf('src="/tabs.js"') < html.indexOf('src="/app.js"'), 'tabs.js est chargé avant app.js');
ok(/id="tabBar"/.test(html) && /id="tabList"[^>]*role="tablist"/.test(html) && /id="tabHome"[^>]*aria-label="Aujourd'hui"/.test(html), 'la bande d\'onglets est dans la page, avec le retour à « Aujourd\'hui »');
ok(/Tabs\.open\(tabs, note\.id/.test(app), 'ouvrir une note ouvre son onglet');
ok(/if \(file\) return keepTab\(file\.dataset\.id, \{ later: true \}\)/.test(app), 'double-clic dans l\'arbre : l\'onglet est gardé');
ok(/keepTab\(state\.current\.id\)/.test(app) && /keepTab\(docState\.id\)/.test(app), 'modifier une note ou un document Word garde son onglet');
ok(/window\.keepTab\?\.\(id\)/.test(fs.readFileSync(path.join(repo, 'public', 'sheet-grid.js'), 'utf8')), 'modifier un classeur garde son onglet');
ok(/window\.keepTab\?\.\(st\.id\)/.test(fs.readFileSync(path.join(repo, 'public', 'office-edit.js'), 'utf8')), 'modifier dans l\'éditeur complet garde son onglet');
ok(/k === 'w'[^\n]*closeActiveTab\(\)/.test(app) && /closeActiveTab\(\)/.test(fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8')), 'Ctrl+W ferme l\'onglet, dans la page et dans le menu');
ok(/function closeGraph\(\) \{ return closeTab\(Tabs\.GRAPH\); \}/.test(app), 'fermer la carte ferme son onglet');
ok(!/closeGraph\(\);\s*(await )?openNote/.test(app), 'ouvrir une note depuis la carte ne ferme plus la carte');
ok(/Ctrl<\/kbd> <kbd>W<\/kbd>/.test(html), 'l\'aide annonce Ctrl+W');
ok(/k === 't' && e\.shiftKey[^\n]*reopenTab\(\)/.test(app) && /reopenTab\(\)/.test(fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8')), 'Ctrl+Maj+T rouvre l\'onglet fermé, dans la page et dans le menu');

// --- une seconde note à côté, en lecture seule
ok(/<div class="stage">/.test(html) && /id="sideView"[^>]*aria-label="Note affichée à côté"/.test(html), 'la zone centrale a sa vue « à côté »');
ok(html.indexOf('id="noteView"') < html.indexOf('id="sideView"') && html.indexOf('id="sideView"') < html.indexOf('id="graphView"'), 'elle est à droite de la note et du tableau de bord');
ok(/\['Ouvrir à côté', \(\) => openSide\(id\)\]/.test(app), 'clic droit → « Ouvrir à côté »');
ok(/if \(file && \(e\.ctrlKey \|\| e\.metaKey\)\) return openSide\(file\.dataset\.id\)/.test(app), 'Ctrl+clic dans l\'arbre ouvre à côté');
ok(/c\.disabled = true/.test(app) && /\[data-cloud-read\]'\)\?\.replaceWith/.test(app), 'à côté : rien ne se coche, rien ne se télécharge');
ok(/sideState\.id && msg\.ids\.includes\(sideState\.id\)/.test(app), 'la note à côté suit ce qui change sur le disque');

console.log(`OK onglets (${n} vérifications)`);
