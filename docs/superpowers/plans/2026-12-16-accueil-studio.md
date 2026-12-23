# Accueil « Studio » — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** refaire l'accueil du PC en tuiles Studio animées qui tiennent sur un écran (semaine en grand, ruban de la journée, jour qui s'ouvre) et poser la base Studio sur le cadre de l'appli.

**Architecture:** les calculs de temps et de place (anneau, ruban, frise, rangée du haut) vont dans un module pur partagé page / tests (`public/dash-time.js`, `CortexDashTime`), testé par require. `public/dashboard.js` garde le rendu et les écouteurs ; le mouvement à la souris (inclinaison, reflet) va dans un petit script à part chargé après lui (`public/dash-motion.js`). Le style va dans `public/style.css` (seul fichier lu par `test_theme`), dans une section « Studio » ; toute couleur passe par une variable des deux palettes.

**Tech Stack:** HTML / CSS / JS classiques sans build, CSP `script-src 'self'`, Node `assert` pour les suites, Playwright (Chromium) pour `test_page` et `test_theme`.

**Spec:** `docs/superpowers/specs/2026-12-16-accueil-studio-design.md` (et la maquette jetable `.superpowers/brainstorm/496-1797436195/content/studio-v5.html`, version « A », pour l'allure).

## Global Constraints

- Branche `feature/accueil-studio` partie de `develop`, dans son propre worktree (le dossier principal est sur `feature/relais-des-pc`, avec le travail en cours d'une autre session : ne rien y toucher). Commits Conventional Commits (`feat(accueil): …`), une ligne à `CHANGELOG.md`, section [Non publié].
- Aucune police, image ni bibliothèque chargée d'Internet ; polices `"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`.
- CSP : ni `<script>` écrit dans la page ni attribut `on…=` ; HTML produit par les scripts échappé par `esc`.
- Toute couleur de `public/style.css` = une variable définie dans `:root, .keep-dark` **et** `[data-theme="light"]` (mêmes noms), y compris ombres et reflets ; contraste 4,5:1 pour le texte.
- Icônes par `icon()` / SVG dessinés, jamais d'émoji ; chaque bouton de la barre de gauche garde son libellé ; chaque `$('#id')` d'un script existe dans `index.html`.
- Les ids actuels de l'accueil restent (`#dashDate`, `#dashSummary`, `#dashAdd`, `#dashInput`, `#dashWeek`, `#dashHomework`, `#dashTasks`, `#dashProjects`, `#dashExams*`, `#dashCards*`, `#dashRead*`, `#dashSpend*`, `#dashExp*`, `#dashLearn*`, `#dashHealth`, `#dashWeekly*`, `#stats`, `#dashPop`, `#evPop`…) ; un id déplacé l'est dans la page, les scripts et les suites ensemble.
- Courbes : ressort `cubic-bezier(.3, 1.6, .5, 1)` (petits éléments), entrée `cubic-bezier(.2, .9, .25, 1.12)` ; durées 200 à 700 ms ; décalage d'entrée 60 ms par tuile.
- `prefers-reduced-motion: reduce` : ni entrée en cascade, ni inclinaison, ni pulsation, ni rotation, ni transition de vue.
- Plage du ruban et de la frise : 8 h à 21 h, élargie à l'heure entière qui contient un événement du jour plus tôt ou plus tard ; graduations toutes les 2 h ; un événement sans fin dure 1 h.
- Rien de la page du téléphone (`m.html`, `m.js`) ne change.

## Review Focus

- Un événement qui commence la veille ou finit le lendemain (soirée, voyage) : coupé à minuit dans le ruban et la frise, jamais hors de la bande ni d'une hauteur négative. → Task 1, `test_dash_time` « à cheval sur minuit ».
- Trois événements à la même heure (deux soirées le samedi, plus un appel) : côte à côte en trois colonnes dans la frise, aucun caché. → Task 1, « trois en même temps ».
- Une journée très chargée (15 tâches en retard, 8 événements) : la colonne du jour défile en elle-même, la page ne défile pas à 1440 × 900. → Task 3, `test_page` « jour chargé ».
- Une petite fenêtre (1000 × 600) ou l'assistant ouvert en grand : l'accueil passe en une colonne qui défile, sans débordement à l'horizontale. → Task 3, `test_page` « petite fenêtre ».
- Une case cochée dans une liste : la même tâche cochée partout (semaine, liste, jour ouvert) et l'anneau avance sans recharger toute la page en animation d'entrée. → Task 4, `test_page` « case cochée ».

---

### Task 1: Le module pur du temps de l'accueil

**Files:**
- Create: `public/dash-time.js`
- Modify: `public/index.html` (ajouter `<script src="/dash-time.js"></script>` juste après `/journal-cal.js`)
- Test: `test/test_dash_time.js`

**Interfaces:**
- Produces (`window.CortexDashTime`, et `module.exports` sous Node ; même enveloppe que `public/journal-cal.js`) :
  - `hoursOf(iso: string, ymd: string) -> number` : heures (décimales) de `iso` en heure locale, comptées depuis le minuit de `ymd` (peut être < 0 ou > 24).
  - `timed(events: Event[], ymd: string) -> Item[]` : les événements non `allDay` qui touchent `ymd`, triés par début ; `Item = { ev, start: number, end: number }` coupés à [0, 24] ; `end` absent = `start + 1`.
  - `dayRange(items: Item[]) -> { from: number, to: number }` : `{ from: min(8, floor(min start)), to: max(21, ceil(max end)) }`.
  - `ribbon(items, range) -> { ev, left: number, width: number }[]` (en %, deux décimales).
  - `frieze(items, range) -> { ev, top: number, height: number, col: number, cols: number }[]` (en %) : un groupe d'événements qui se chevauchent partage la largeur ; chaque événement prend la première colonne libre du groupe ; `cols` = colonnes du groupe.
  - `ticks(range) -> number[]` : les heures paires de `from` à `to`.
  - `phase(item, nowHours: number) -> 'past' | 'cur' | ''`.
  - `ring(tasks: Task[], td: string) -> { done: number, total: number }` : `done` = tâches `done` avec `doneAt === td` ; `total` = `done` + tâches non faites avec `due` ≤ `td`.
  - `topLayout({ exams: boolean, cards: boolean }) -> 'xc' | 'x' | 'c' | 'none'`.
  - `Event = { start: string, end?: string, allDay?: boolean, … }` (forme de `/api/dashboard`) ; `Task = { done: boolean, doneAt?: string, due?: string, … }`.

- [ ] **Step 1: Write the failing test** `test/test_dash_time.js` (`const [repo] = require('./env').args;`, `process.env.TZ = 'Europe/Paris'` en tête, avant tout `Date`) :

```js
const D = require(path.join(repo, 'public/dash-time.js'));
const at = (d, h) => new Date(2026, 11, d, Math.floor(h), Math.round((h % 1) * 60)).toISOString(); // 10.25 = 10 h 15
const ev = (d, h1, h2, extra = {}) => ({ start: at(d, h1), end: h2 == null ? undefined : at(d, h2), ...extra });
// la journée de l'utilisateur : quatre cours
const day = [ev(16, 8, 10), ev(16, 10.25, 12.25), ev(16, 13.5, 15.5), ev(16, 15.75, 17.75)];
const items = D.timed(day, '2026-12-16');
assert.deepStrictEqual(items.map((i) => [i.start, i.end]), [[8, 10], [10.25, 12.25], [13.5, 15.5], [15.75, 17.75]]);
assert.deepStrictEqual(D.dayRange(items), { from: 8, to: 21 });
assert.deepStrictEqual(D.ribbon(items, { from: 8, to: 21 })[0], { ev: day[0], left: 0, width: 15.38 });
assert.deepStrictEqual(D.ticks({ from: 8, to: 21 }), [8, 10, 12, 14, 16, 18, 20]);
assert.strictEqual(D.phase(items[0], 14 + 10 / 60), 'past');
assert.strictEqual(D.phase(items[2], 14 + 10 / 60), 'cur');
assert.strictEqual(D.phase(items[3], 14 + 10 / 60), '');
// sans fin : une heure ; jour entier : absent
assert.deepStrictEqual(D.timed([ev(16, 9, null), { start: at(16, 0), allDay: true }], '2026-12-16').map((i) => [i.start, i.end]), [[9, 10]]);
// à cheval sur minuit : coupé aux deux jours, la plage s'élargit
const late = ev(19, 22, null); late.end = at(20, 1);
assert.deepStrictEqual(D.timed([late], '2026-12-19').map((i) => [i.start, i.end]), [[22, 24]]);
assert.deepStrictEqual(D.timed([late], '2026-12-20').map((i) => [i.start, i.end]), [[0, 1]]);
assert.deepStrictEqual(D.dayRange(D.timed([late], '2026-12-19')), { from: 8, to: 24 });
assert.deepStrictEqual(D.dayRange(D.timed([ev(22, 7.5, 9)], '2026-12-22')), { from: 7, to: 21 });
// trois en même temps : trois colonnes ; un quatrième après : seul
const sat = [ev(19, 19, 21), ev(19, 19, 21), ev(19, 20, 20.5), ev(19, 21.5, 22)];
const f = D.frieze(D.timed(sat, '2026-12-19'), { from: 8, to: 22 });
assert.deepStrictEqual(f.map((x) => [x.col, x.cols]), [[0, 3], [1, 3], [2, 3], [0, 1]]);
assert.ok(f.every((x) => x.top >= 0 && x.height > 0 && x.top + x.height <= 100));
// l'anneau
const T = [{ done: true, doneAt: '2026-12-16' }, { done: true, doneAt: '2026-12-15' }, { done: false, due: '2026-12-16' }, { done: false, due: '2026-12-10' }, { done: false, due: '2026-12-17' }, { done: false }];
assert.deepStrictEqual(D.ring(T, '2026-12-16'), { done: 1, total: 3 });
assert.deepStrictEqual(D.ring([], '2026-12-16'), { done: 0, total: 0 });
assert.deepStrictEqual(['xc', 'x', 'c', 'none'], [[1, 1], [1, 0], [0, 1], [0, 0]].map(([x, c]) => D.topLayout({ exams: !!x, cards: !!c })));
// le passage à l'heure d'été ne décale rien
assert.deepStrictEqual(D.timed([{ start: new Date(2026, 2, 29, 9).toISOString(), end: new Date(2026, 2, 29, 10).toISOString() }], '2026-03-29').map((i) => [i.start, i.end]), [[9, 10]]);
console.log('dash-time: OK');
```

- [ ] **Step 2: Run** `npm test -- dash_time` → FAIL (`Cannot find module …/public/dash-time.js`).
- [ ] **Step 3: Implement `public/dash-time.js`** avec l'enveloppe `(function (root) { … })(typeof self !== 'undefined' ? self : this)` de `journal-cal.js`. Minuit de `ymd` = `new Date(a, m - 1, j)` (jamais une addition de millisecondes) ; `hoursOf` = (instant − minuit) / 36e5 corrigé du décalage `getTimezoneOffset` entre les deux instants (journée de 23 ou 25 h). Arrondi des % à deux décimales par `Math.round(x * 100) / 100`.
- [ ] **Step 4: Run** `npm test -- dash_time` → `dash-time: OK` ; `npm run lint` → aucun problème.
- [ ] **Step 5: Commit** `feat(accueil): calculs du ruban, de la frise et de l'anneau (dash-time.js)`.

### Task 2: Palette Studio et cadre de l'appli

**Files:**
- Modify: `public/style.css` (les deux palettes ; `.layout`, `.activity`, `.act`, `.sidebar.left`, `.tabs`, `.tab` ; nouvelle section `/* ---------- Studio ---------- */`)
- Test: `test/test_theme.js`

**Interfaces:**
- Produces : variables, dans les deux palettes, aux valeurs de la spec :
  `--st-app` (`#09090c` / `#e9e9ef`), `--st-tile` (`#15151a` / `#ffffff`), `--st-line` (`#26262e` / `#dedee6`), `--st-well` (`#25252d` / `#ececf2`), `--on-accent` (`#0f0c26` / `#ffffff`), `--st-pill` (`#0f0c26` / `#ffffff`), `--st-pill-fg` (`#ffffff` / `#14141a`), `--st-mint` (`#9fe6cf` / `#bdf0df`), `--st-mint-fg` (`#06281f` / `#06281f`), `--st-glare` (`rgba(255,255,255,.10)` / `rgba(255,255,255,.55)`), `--st-shadow` (`rgba(0,0,0,.55)` / `rgba(20,20,40,.18)`).
  Le texte reste `--fg` / `--fg2` ; l'accent reste `--accent` ; le chaud (J-2, retard, alerte) est `--high`.
- Produces : `--st-r: 22px` (arrondi des tuiles et panneaux, dans `:root` hors palettes) et les classes de mouvement réutilisées par les tâches suivantes : `@keyframes st-in` (entrée d'une tuile), `st-pop` (case), `st-ping` (point qui pulse), `st-spin` (ornement).

- [ ] **Step 1: Write the failing test** : dans `test/test_theme.js`, ajouter à `PAIRS` : `['--fg', '--st-tile'], ['--fg2', '--st-tile'], ['--fg', '--st-well'], ['--fg2', '--st-well'], ['--fg', '--st-app'], ['--on-accent', '--accent'], ['--st-pill-fg', '--st-pill'], ['--st-mint-fg', '--st-mint'], ['--high', '--st-tile']`, et une assertion que les onze noms ci-dessus existent dans `dark`.
- [ ] **Step 2: Run** `npm test -- theme` → FAIL (variable absente).
- [ ] **Step 3: Add the variables** aux deux palettes ; ajuster une valeur seulement si un contraste échoue, en le notant dans le message de commit.
- [ ] **Step 4: Restyle the frame** : `.layout` sur `--st-app` avec 12 px d'écart et de marge ; `.activity` = dock arrondi `--st-r` sur `--st-tile`, bordure `--st-line` ; `.act.active` = pastille `--accent` / texte `--on-accent` (remplace le trait de gauche), survol `scale(1.08)` en ressort, `:active` `scale(.94)` ; `.sidebar.left` = panneau arrondi détaché ; `.tab` = pastille (bordure `--st-line`, fond `--st-tile`, `.tab.active` plein `--fg` / `--bg`). Ajouter le bloc `@media (prefers-reduced-motion: reduce)` de la section Studio qui coupe `animation` et `transition` des classes Studio.
- [ ] **Step 5: Run** `npm test -- theme` puis `npm test -- interface` → OK ; ouvrir `npm run serve` et regarder une note ouverte et la carte : rien de cassé ni d'illisible, en sombre et en clair.
- [ ] **Step 6: Commit** `feat(style): palette et cadre Studio`.

### Task 3: La grille de l'accueil sur un écran

**Files:**
- Modify: `public/index.html` (section `#emptyView`), `public/style.css` (section Studio : `.home`, `.dash`, tuiles), `public/app/ai-settings.js` (`renderLearn`), `public/app/spending.js` (appel du résumé)
- Test: `test/test_page.js`, `test/test_interface.js` (si un id déplacé y est cité)

**Interfaces:**
- Produces, dans `#dash` (ordre du document = ordre de lecture et de repli) :
  - `#dashBands` : `#dashHealth`, `#dashWeekly`, et `#dashLearnBand` (`#dashLearnLine`, bouton `#dashLearnOpen` « Voir ») ;
  - `.dash-grid[data-top="xc|x|c|none"]` contenant les tuiles `.tile` :
    - `.tile.t-hero` : `.dash-links` (tels quels), `#dashDate`, `#dashRibbon` (vide, rempli en Task 4), `#dashSummary`, `#dashAdd` (tel quel ; `.dash-add-opts` devient le volet) ;
    - `#dashExamsBlock.tile.t-exams` (`#dashExamsCount`, `#dashExams`) ;
    - `.t-stack` : `#dashRing.tile.t-ring` (`<svg>` deux cercles r=40, `#dashRingDone`, `#dashRingTotal`, `#dashRingText`) et `#dashCardsBlock.tile.t-cards` (`#dashCardsCount`, `#dashCardsAll` « Réviser », `#dashDecksBtn` « Paquets ») ;
    - `.tile.t-week` : en-tête `#dashWeekTitle`, `#stats`, `#dashPrev` / `#dashToday` / `#dashNext` ; `#dashWeek` ; `#dashDayOpen` (vide, caché ; Task 5) ;
    - `#dashListsTile.tile.t-lists` : onglets `[data-tab="hw"]` « Devoirs · n » (`#dashHwCount`), `[data-tab="tasks"]` « Tâches · n » (`#dashTasksCount`) ; panneaux `[data-pane="hw"]` = `#dashHomework`, `[data-pane="tasks"]` = `#dashTasks` ;
    - `#dashMoreTile.tile.t-more` : onglets `proj` (+ `#dashNewProject`), `read` (`#dashTabRead`), `money` (`#dashTabMoney`) ; panneaux `#dashProjectForm` + `#dashProjects`, `#dashReadBlock` (son `#dashRead`), `#dashMoneySum` + bouton `#dashMoneyOpen` « Ouvrir ».
  - `#dashDecks` (`popover`, même style que `#dashPop`) contenant `#dashCards` ;
  - `#dashMoneyModal.modal.acc-modal.hidden` (titre, `[data-close]`) contenant `#dashSpendBlock` et `#dashExpBlock` inchangés ;
  - `#dashLearnModal.modal.acc-modal.hidden` contenant `#dashLearnBlock` inchangé.
  - `.dash-grid` : 12 colonnes, rangées `auto minmax(0, 1fr)` ; héros 1–6, contrôles 7–10, pile 11–12 ; semaine 1–9, colonne de droite 10–12 ; `data-top` règle les colonnes de la rangée du haut selon le tableau de la spec (« Quand une tuile manque »). `.home` en `container-type: size` ; `@container (max-width: 900px) or (max-height: 620px)` : une colonne, `.dash` défile.
  - Chaque liste longue (`#dashExams`, `.day-body`, panneaux) défile dans sa tuile avec un fondu en bas (`mask-image` sur `linear-gradient` de `#000` à `transparent` : `#000` est une valeur de masque, pas une couleur affichée ; si `test_theme` la refuse, passer par une variable).

- [ ] **Step 1: Write the failing tests** dans `test/test_page.js`, étape « accueil », viewport 1440 × 900 :

```js
const home = await page.evaluate(() => ({
  pageScroll: document.documentElement.scrollHeight - innerHeight,
  tiles: [...document.querySelectorAll('#dash .tile')].filter((t) => t.offsetParent).map((t) => t.className),
}));
assert.ok(home.pageScroll <= 0, 'l\'accueil tient dans la fenêtre');
assert.ok(home.tiles.some((c) => c.includes('t-hero')) && home.tiles.some((c) => c.includes('t-week')), 'tuiles violette et semaine');
const dash = await page.evaluate(() => { const d = document.querySelector('#dash'); return d.scrollHeight - d.clientHeight; });
assert.ok(dash <= 1, 'l\'accueil ne défile pas à 1440 × 900');
```
  « jour chargé » : écrire avant le démarrage, dans le dossier d'essai, `Tâches.md` avec 15 lignes `- [ ] Retard n 📅 2026-01-0n` et refaire la même mesure (`dash <= 1`), plus `document.querySelector('#dashWeek .today .day-body').scrollHeight > clientHeight`.
  « petite fenêtre » : `page.setViewportSize({ width: 1000, height: 600 })`, puis `#dash` défile (`scrollHeight > clientHeight`) et aucun débordement horizontal (`document.documentElement.scrollWidth <= innerWidth`) ; revenir à 1440 × 900.
- [ ] **Step 2: Run** `npm test -- page` → FAIL (`t-hero` absent).
- [ ] **Step 3: Rewrite the markup** de `#emptyView` comme ci-dessus (blocs déplacés, ids gardés) et le style de la section Studio (tuiles `--st-tile`, bordure `--st-line`, rayon `--st-r` ; héros `--accent` / `--on-accent`, barre d'ajout et pastille du prochain événement `--st-pill` / `--st-pill-fg` ; menthe `--st-mint` ; date `clamp(26px, 9cqw, 50px)` sur une ligne, le jour en 700, le reste en 300).
- [ ] **Step 4: `renderLearn`** (`public/app/ai-settings.js`) remplit aussi `#dashLearnBand` : caché si `!ask.length && !s.running` ; sinon `#dashLearnLine` = « Cortex peut lire N dossiers pour compléter ton profil » ou « Lecture de tes documents : x / y (p %) » ; `#dashLearnOpen` ouvre `#dashLearnModal`. Le bloc lui-même ne change pas.
- [ ] **Step 5: Run** `npm test -- page`, `npm test -- interface`, `npm test -- theme` → OK.
- [ ] **Step 6: Commit** `feat(accueil): grille Studio sur un écran`.

### Task 4: Ce que montrent les tuiles

**Files:**
- Modify: `public/dashboard.js`, `public/app/spending.js`
- Test: `test/test_page.js`, et les suites qui lisent l'accueil si leurs sélecteurs changent (`test_tasks`, `test_school`, `test_flashcards`, `test_weekly`, `test_read_later`, `test_journal_calendar`, `test_actions_api`, `test_profile`)

**Interfaces:**
- Consumes : `CortexDashTime.timed`, `dayRange`, `ribbon`, `ticks`, `phase`, `ring`, `topLayout` (Task 1) ; les ids de Task 3.
- Produces, dans `dashboard.js` :
  - `st.todayEvents: Event[]` : `d.events` qui touchent aujourd'hui, retenus à chaque chargement où `d.from === today()` ; la tuile violette (résumé, prochain événement) et le ruban lisent `st.todayEvents`, jamais `d.events` d'une autre semaine.
  - `renderRibbon(events, now)` → `#dashRibbon` : `.rtrack` avec un `button.rb[data-ev]` par élément (`left` / `width` en %, classes `past` / `cur`), `.rnow` à l'heure, `.rticks`, et `#dashRibbonTip` qui montre `#dashSummary` par défaut, l'horaire, le titre et le lieu du bloc survolé ou focalisé. Le clic passe par l'écouteur `[data-ev]` existant.
  - `renderRing(tasks, td)` → `#dashRing` : `stroke-dashoffset` = `251.33 × (1 − done/total)` ; `total === 0` → anneau vide, `#dashRingText` « rien à faire aujourd'hui ».
  - `renderCards` : la tuile menthe montre `waiting` (« à jour » si 0), `#dashCardsAll` = `openReview(null, '')`, visible dès que `waiting > 0` ; `#dashDecksBtn` ouvre `#dashDecks` (liste actuelle des paquets, rendu inchangé).
  - `tabs(tileId: string, key: string)` : onglets d'une tuile, choix retenu par `store.set('dashTab.' + key, v)` ; un onglet caché (`#dashTabRead` sans page à lire, `#dashTabMoney` sans dépense) qui était choisi retombe sur le premier ; flèches gauche / droite entre onglets (rôle `tablist` / `tab` / `tabpanel`, `aria-selected`).
  - `renderMoney()` → `#dashMoneySum` : une ligne par dépense récurrente (nom, rythme, montant, depuis le dernier résultat de `/api/expenses`) et, si Mes Dépenses est branché, « N dépenses à envoyer » ; appelé par `renderExpenses` et par `spending.js` après chaque rendu de `#dashSpendBlock` (`window.Dashboard.moneyChanged()`). `#dashMoneyOpen` ouvre `#dashMoneyModal`.
  - `renderHealth` : jusqu'à deux comptes, une ligne chacun (inchangé) ; au-delà, une seule ligne « N comptes ne se mettent plus à jour » avec « Comptes » et « × » (le « × » range la clé de chacun dans `cortexHealthHidden`).
  - `render()` pose `data-top` de `.dash-grid` par `topLayout({ exams: d.exams.length > 0, cards: decks.length > 0 })`, dans `document.startViewTransition` quand la valeur change et que le moteur l'a (sauf mouvement réduit).
  - Un événement de la semaine : `button.ev[data-ev]` avec heure, titre (deux lignes au plus), lieu ; aujourd'hui, `past` / `cur` comme le ruban. Cours Pronote : `lessonsGrouped` inchangé.
  - Case cochée (`toggle`) : met à jour toutes les `.trow` de la même tâche et l'anneau tout de suite, avant la réponse du serveur, puis `load()` comme aujourd'hui (rendu sans entrée animée).

- [ ] **Step 1: Write the failing tests** dans `test/test_page.js` (dossier d'essai : `Tâches.md` avec `- [ ] Appeler mamie 📅 <aujourd'hui>`) :

```js
await page.click('#dashTasks .trow .tcheck');
await until(() => page.evaluate(() => document.querySelector('#dashRingDone').textContent === '1'), 'l\'anneau avance');
assert.ok(await page.evaluate(() => [...document.querySelectorAll('.trow')].filter((r) => r.textContent.includes('Appeler mamie')).every((r) => r.classList.contains('done'))), 'cochée partout');
await page.click('#dashListsTile [data-tab="tasks"]');
assert.ok(await page.isVisible('#dashTasks'), 'onglet Tâches');
await page.reload(); await until(() => page.isVisible('#dashTasks'), 'onglet retenu');
assert.strictEqual(await page.evaluate(() => document.querySelector('.dash-grid').dataset.top), 'none', 'ni contrôle ni fiche');
```
- [ ] **Step 2: Run** `npm test -- page` → FAIL.
- [ ] **Step 3: Implement** les fonctions ci-dessus dans `public/dashboard.js` (globales de la page déclarées dans son en-tête de commentaire) et l'appel dans `public/app/spending.js`.
- [ ] **Step 4: Run** `npm test` (toutes les suites) → OK ; corriger dans les suites citées un sélecteur qui ne trouve plus son bloc, sans affaiblir ce qu'elles vérifient.
- [ ] **Step 5: Commit** `feat(accueil): ruban, anneau, tuiles à onglets et résumés`.

### Task 5: Un jour qui s'ouvre

**Files:**
- Modify: `public/dashboard.js`, `public/style.css`
- Test: `test/test_page.js`

**Interfaces:**
- Consumes : `CortexDashTime.timed`, `dayRange`, `frieze`, `ticks`, `phase` ; `row()` de `dashboard.js` ; `#dashDayOpen` (Task 3).
- Produces : l'en-tête d'un jour devient `button.day-head[data-open-day="AAAA-MM-JJ"]` (`aria-expanded`). `openDay(ymd)` remplit `#dashDayOpen` : en-tête (numéro, jour en toutes lettres, étiquettes des événements « jour entier », bouton `#dashDayClose` « Fermer »), à gauche la frise (`.frise` : `.hr` par heure de la plage, `button.blk[data-ev]` placés par `frieze`, `.fnow` si c'est aujourd'hui ; chaque cours Pronote est un bloc à part), à droite « À faire ce jour » (tâches dues ce jour par `row()`, « Rien à faire ce jour-là. » sinon). `transform-origin` = centre de la colonne cliquée. `closeDay()` : Fermer, Échap (`stopPropagation`), clic sur l'en-tête d'un autre jour (ouvre celui-là), changement de semaine ; le focus revient à l'en-tête du jour.

- [ ] **Step 1: Write the failing test** dans `test/test_page.js` :

```js
await page.click('#dashWeek .day-head[data-open-day]');
await until(() => page.isVisible('#dashDayOpen .frise'), 'le jour s\'ouvre');
assert.ok(await page.evaluate(() => document.activeElement.id === 'dashDayClose'), 'le focus sur Fermer');
await page.keyboard.press('Escape');
await until(() => page.isHidden('#dashDayOpen'), 'Échap le referme');
assert.ok(await page.evaluate(() => document.activeElement.matches('.day-head[data-open-day]')), 'le focus revient au jour');
```
- [ ] **Step 2: Run** `npm test -- page` → FAIL.
- [ ] **Step 3: Implement** `openDay` / `closeDay` et le style de la frise (blocs `color-mix` de la couleur de l'agenda dans `--st-tile`, apparition `scaleY` de 70 ms en 70 ms).
- [ ] **Step 4: Run** `npm test -- page` → OK.
- [ ] **Step 5: Commit** `feat(accueil): un jour qui s'ouvre en frise horaire`.

### Task 6: Le mouvement

**Files:**
- Create: `public/dash-motion.js`
- Modify: `public/index.html` (`<script src="/dash-motion.js"></script>` juste après `/dashboard.js`), `public/dashboard.js` (entrée une fois par affichage), `public/style.css`
- Test: `test/test_page.js`, `test/test_load_order.js` (passe sans changement si l'ordre est respecté)

**Interfaces:**
- Consumes : `window.Dashboard.shown` (existant), les classes `.tile` (Task 3).
- Produces : `Dashboard.shown(true)` pose `#dash.st-enter` (retirée 1,2 s plus tard) ; les animations d'entrée ne s'appliquent que sous `.st-enter`, donc un `render()` venu d'une mise à jour en direct n'anime rien. `dash-motion.js` (IIFE, aucun nom exporté) : sur `pointermove` dans `#dash`, la `.tile` sous le pointeur reçoit `rotateX` / `rotateY` de force `clamp(170 / largeur, .12, 1) × 7deg` et `--mx` / `--my` pour le reflet (`radial-gradient` de `--st-glare`) ; rien sur `.t-week` pendant que `#dashDayOpen` est ouvert ; tout coupé si `matchMedia('(prefers-reduced-motion: reduce)').matches` (relu à son événement `change`).

- [ ] **Step 1: Write the failing test** dans `test/test_page.js` : `page.emulateMedia({ reducedMotion: 'reduce' })`, recharger, survoler `#dashRing`, puis `getComputedStyle(ring).transform === 'none'` et `getAnimations()` vide sur les tuiles ; puis `reducedMotion: 'no-preference'`, recharger, `#dash.st-enter` présent puis absent après 1,5 s.
- [ ] **Step 2: Run** `npm test -- page` → FAIL.
- [ ] **Step 3: Implement** `dash-motion.js`, la classe `st-enter`, et dans la section Studio les mouvements du tableau de la spec : coche dessinée + `st-pop`, pastilles enfoncées en ressort, volet d'ajout descendu en ressort (par-dessus, `position: absolute`, ouvert sur `:focus-within` de `#dashAdd`), glissement d'un panneau d'onglet, points `st-ping` (alerte, prochain événement), étoile en filigrane `st-spin` 50 s.
- [ ] **Step 4: Run** `npm test -- page`, `npm test -- load_order`, `npm run lint` → OK.
- [ ] **Step 5: Commit** `feat(accueil): mouvement des tuiles`.

### Task 7: Documentation et vérification finale

**Files:**
- Modify: `CHANGELOG.md`, `docs/RECETTE.md`, `CLAUDE.md` (Repères : `public/dash-time.js`, `public/dash-motion.js`, section Studio de `style.css`, palette `--st-*`)

- [ ] **Step 1:** `CHANGELOG.md` [Non publié] : « Accueil redessiné (Studio) : tuiles animées sur un seul écran, ruban de la journée, jour qui s'ouvre en frise horaire, anneau des tâches faites ; barre de gauche, panneau des notes et onglets arrondis. »
- [ ] **Step 2:** `docs/RECETTE.md`, « Fonctionnalités de la version » : dans l'application Windows, fenêtre en grand puis 1280 × 720 puis petite, assistant ouvert ; « Réduire les animations » de Windows coupe les mouvements ; un vrai agenda chargé (journée de cours, soirée après minuit, deux événements à la même heure) ; thème clair et sombre ; clavier seul (onglets des tuiles, jour ouvert, Échap).
- [ ] **Step 3: Run** `npm run check`, `npm run lint`, `npm test` → tout OK.
- [ ] **Step 4:** ouvrir `npm run serve` à 1440 × 900 et comparer à la maquette (version A) en sombre et en clair ; noter les écarts voulus dans la description de la PR.
- [ ] **Step 5: Commit** `docs(accueil): recette et repères de l'accueil Studio`.
