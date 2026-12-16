# Relais des PC — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un PC qui ouvre l'appli Cortex sur le serveur se voit proposer la copie du OneDrive de l'école et des mails d'Outlook ; « Activer » suffit, les copies passent par l'appli en HTTPS avec un jeton de relais par PC.

**Architecture:** Côté serveur, `lib/relay.js` (état, jetons, fichiers, mails) derrière `lib/routes/relay.js` et une exception étroite de la porte d'entrée de `server.js` (jeton → `/api/relay/*` seulement). Côté PC, `lib/relay-client.js` (pur, `fetch` et lanceur de script injectés) piloté par `electron/main.js`, une fenêtre locale « Copies de ce PC », et `lib/win/outlook-relay.ps1` pour Outlook. Santé et « Mes PC » lisent l'état du serveur.

**Tech Stack:** Node (http, fs, crypto), Electron, PowerShell 5.1 (COM Outlook), page sans build, tests `test/test_*.js` (Playwright si présent).

**Spec:** `docs/superpowers/specs/2026-12-16-relais-des-pc-design.md`

## Global Constraints

- Réponses, textes d'écran, commits (Conventional Commits) et docs en français ; vocabulaire de `CLAUDE.md` (« dossier de notes », « dossier branché »).
- Toute route `/api/relay/*` : `X-Cortex-Chat` → 403 (ajoutée à `REFUSED` de `test/test_routes.js`) ; jamais dans `PC_ONLY` ; 404 si le relais n'est pas actif.
- Relais actif : `CORTEX_RELAY_ROOT` réglé (tests), sinon `CORTEX_SERVER=1` et `CORTEX_OWNER=1` (racine = `os.homedir()`).
- Jamais lire un fichier « en ligne uniquement » ; jamais suivre un lien ou une jonction hors de la racine ; jamais écrire hors de `<racine>/OneDrive - <ORG>` et de `relay/` des données locales (`dataDir(VAULT_DIR)`).
- Jeton : 32 octets aléatoires, seul son sha256 est gardé, comparaison `crypto.timingSafeEqual` ; n'ouvre que `/api/relay/*` hors `enroll`, `revoke`, `pcs`, `stop`, `forget`, `mail/retry`, `mail/drop`.
- Limites : plan ≤ 200 000 lignes ; morceau ≤ 8 Mo ; fichier ≤ 2 Go ; lot de mails ≤ 5 Mo ; noms par `winNameProblem` (`lib/names.js`).
- Pas de script écrit dans une page ni d'attribut `on…=` (CSP) ; toute couleur par une variable des deux palettes ; `$('#id')` de chaque script présent dans sa page (`test_interface`).
- PowerShell et `schtasks` par leur chemin complet (`lib/win-tools.js`).
- Chaque tâche : test d'abord (vu en échec), `npm run lint`, commit. Une ligne dans `CHANGELOG.md` [Non publié] à la tâche 8.

## Review Focus

- Un PC éteint entre le `Send()` d'Outlook et la note locale « envoyé » : le mail redonné ne doit pas repartir si la note existe, et la fenêtre restante (crash entre les deux) doit rester un seul appel — tâche 5, test « mail redonné et déjà noté ».
- Deux `take` simultanés de deux PC pour le même mail : un seul l'obtient (renommage atomique, `ENOENT` avalé) — tâche 2.
- `rel` piégé (`../x`, `C:/x`, `a//b`, `CON.txt`, segment se terminant par un point, lien posé dans la copie qui sort de la racine) — tâche 1.
- Morceau rejoué ou dans le désordre après une coupure réseau (`offset` ≠ taille reçue → 409 avec la taille) — tâche 1.
- Jeton valide présenté à une route hors relais (`/api/notes`, `/file/…`, une page) : 401 / redirection, comme sans rien — tâche 3 (`test_gate`).

---

### Task 1: `lib/relay.js` — état, jetons, copie du OneDrive

**Files:**
- Create: `lib/relay.js`
- Test: `test/test_relay.js`

**Interfaces:**
- Produces:
  - `relayRoot() → string|null` (règle des Global Constraints).
  - `class Relay { constructor({ root, dir, now = Date.now }) }` — `dir` = `path.join(dataDir(VAULT_DIR), 'relay')`, état dans `dir/relay.json` (écrit tmp + rename, 0600).
  - `enroll({ id, name }) → { token }` ; `verify(token) → id|null` (non révoqué) ; `revoke(id)`.
  - `pass({ id, name, onedrive: string[], outlook: { addresses: string[] }|null }) → { stop: boolean }`.
  - `plan({ id, org, files: [{ rel, size, mtime, cloud }] }) → { need: string[], deleted: number }`.
  - `async chunk({ id, org, rel, size, mtime, offset }, readable) → { received, done }` ; erreurs `{ status, message, received? }` (400 chemin, 409 offset, 413 trop gros).
  - `oneDriveDone({ id, org, ok, detail, files, bytes, skipped })`.
  - `pcs() → [{ id, name, first, last, stopped, onedrive: { [org]: {...} }, outlook: {...}|null }]` ; `stop(id, stopped)` (arrêter révoque aussi le jeton) ; `forget(id)` (révoque, retire le PC et ses listes).
  - `safeRel(rel) → string[]` (segments) ou lève ; `orgDir(org) → string`.
  - Constantes exportées `MAX_FILES`, `CHUNK`, `MAX_FILE`.

- [ ] **Step 1: tests qui échouent** dans `test/test_relay.js` (modèle : `const [repo, scratch] = require('./env').args;`), sur une racine et un `dir` de `scratch` :

```js
const r = new Relay({ root, dir });
const { token } = r.enroll({ id: 'pc1', name: 'PC-MAISON' });
assert.strictEqual(r.verify(token), 'pc1'); assert.strictEqual(r.verify(token + 'x'), null);
assert.ok(!fs.readFileSync(path.join(dir, 'relay.json'), 'utf8').includes(token), 'le jeton n\'est jamais gardé en clair');
r.revoke('pc1'); assert.strictEqual(r.verify(token), null);
// stop('pc1', true) et forget('pc1') révoquent aussi : verify → null
// plan : manque, plus récent, même date autre taille → demandé ; serveur plus récent, « en ligne uniquement » → non
// (fichiers posés à la main dans orgDir('ECOLE') avec fs.utimesSync)
assert.deepStrictEqual(need.sort(), ['a/nouveau.txt', 'plus-recent.txt', 'taille.txt']);
// suppression : seulement par le PC qui l'avait listé au passage précédent
r.plan({ id: 'pc1', org, files: [f('x.txt')] }); r.plan({ id: 'pc2', org, files: [] });
assert.ok(fs.existsSync(path.join(r.orgDir(org), 'x.txt')), 'pc2 ne l\'a jamais vu');
assert.strictEqual(r.plan({ id: 'pc1', org, files: [] }).deleted, 1);
// un fichier « en ligne uniquement » listé puis toujours listé : jamais supprimé, jamais demandé
// morceaux : deux morceaux, offset faux → e.status 409 et e.received ; taille finale ≠ size → 400 et pas de fichier
// final : contenu exact, mtime posé (à la seconde), aucun .part restant
for (const bad of ['../x', '/x', 'C:/x', 'a//b', 'a\\b', 'CON.txt', 'fin.', '']) assert.throws(() => r.safeRel(bad));
// lien posé dans la copie vers l'extérieur : chunk refuse (400), rien écrit dehors (sauté si symlink impossible)
// size > MAX_FILE → 413 ; files.length > MAX_FILES → 413 ; PC arrêté : pass().stop === true
```

- [ ] **Step 2:** `npm test -- relay` → FAIL « Cannot find module …/lib/relay ».
- [ ] **Step 3: implémenter `lib/relay.js`.** Destination d'un organisme : `path.join(root, 'OneDrive - ' + org)` (créée ; si c'est un lien vers un dossier non inscriptible → erreur 409 « dossier à déplacer sur le serveur »). Fichier temporaire : `<dossier cible>/.<sha1(rel|size|mtime) 16 car.>.part` ; contrôle du chemin réel du dossier parent contre le chemin réel de `orgDir` avant chaque écriture ; `.part` de plus de 24 h effacés au `plan`. Liste du dernier passage : `dir/<id>.<sha1(org) 12 car.>.paths` (un chemin par ligne).
- [ ] **Step 4:** `npm test -- relay` → PASS.
- [ ] **Step 5:** commit `feat(relais): état, jetons et copie du OneDrive côté serveur`.

### Task 2: mails — lots reçus, boîte d'envoi donnée à un seul PC

**Files:**
- Modify: `lib/relay.js`, `lib/pcmail.js`
- Test: `test/test_relay.js`, `test/test_pcmail.js` (créer s'il n'existe pas ; sinon compléter la suite qui couvre `syncPcMail`)

**Interfaces:**
- Consumes: `Relay` (tâche 1) ; `inboxDir()`, `outboxDir()`, `ADDRESS` de `lib/pcmail.js`.
- Produces:
  - `lib/pcmail.js` : `inboxDir()` / `outboxDir()` prennent un défaut en mode serveur donné par `setRelayDirs({ inbox, outbox })` (appelé par `server.js`, tâche 3) ; sans appel ni variable → `null` comme hors serveur. `ADDRESS` exporté. `syncPcMail` écarte aussi un `messageId` déjà gardé (`state.mids`).
  - `Relay#mailBatch({ id, address, name, lines }) → { written: boolean }` (`wx` ; même nom déjà là → `written: false`, pas une erreur).
  - `Relay#outboxTake({ id, addresses }) → [{ name, job }]` ; `Relay#outboxDone({ id, name, ok, detail })`.
  - `Relay#outlookDone({ id, ok, detail })`.
  - `Relay#unsent(now) → [{ name, pc, pcName, at, subject, from, detail, state: 'failed'|'unconfirmed' }]` (pris depuis plus d'1 h sans `done` = `unconfirmed`) ; `Relay#mailRetry(name)` ; `Relay#mailDrop(name)`.
  - Dossiers : `dir/taken/<id>/`, `dir/failed/` ; `Relay` reçoit `inbox` et `outbox` au constructeur (`{ root, dir, inbox, outbox, now }`).

- [ ] **Step 1: tests qui échouent**

```js
// deux PC, un mail de from = 'a@ecole.fr' dans outbox (écrit par pcmail.queue)
assert.strictEqual(r.outboxTake({ id: 'pc2', addresses: ['b@ecole.fr'] }).length, 0, 'ce PC n\'a pas la boîte');
const got = r.outboxTake({ id: 'pc1', addresses: ['A@ecole.fr'] }); assert.strictEqual(got.length, 1);
assert.strictEqual(r.outboxTake({ id: 'pc2', addresses: ['a@ecole.fr'] }).length, 0, 'donné à un seul PC');
assert.strictEqual(r.outboxTake({ id: 'pc1', addresses: ['a@ecole.fr'] })[0].name, got[0].name, 'redonné au même PC tant qu\'il n\'a pas confirmé');
r.outboxDone({ id: 'pc1', name: got[0].name, ok: true }); assert.strictEqual(r.outboxTake({ id: 'pc1', addresses: ['a@ecole.fr'] }).length, 0);
// échec → unsent() state 'failed' avec subject ; mailRetry le remet dans outbox ; mailDrop l'efface
// pris, horloge + 61 min sans done → 'unconfirmed'
// mailBatch : adresse invalide → lève 400 ; nom avec '/' → 400 ; > 5 Mo → 413 ; deux fois le même nom → written false
// syncPcMail : deux lots de clés différentes mais même messageId → un seul mail gardé
```

- [ ] **Step 2:** `npm test -- relay pcmail` → FAIL sur `outboxTake is not a function`.
- [ ] **Step 3: implémenter.** `outboxTake` : pour chaque `[0-9]*.json` de `outbox` dont `from` (minuscules) est dans `addresses`, `fs.renameSync` vers `taken/<id>/` (un `ENOENT` = pris par un autre : ignoré), puis rend tout le contenu de `taken/<id>/`. `failed/<name>` garde le mail et `<name>.meta.json` `{ pc, at, detail }`.
- [ ] **Step 4:** `npm test -- relay pcmail outlook` (les suites qui touchent `pcmail`) → PASS.
- [ ] **Step 5:** commit `feat(relais): mails du PC reçus et envoyés par un seul PC`.

### Task 3: routes `/api/relay/*` et jeton à la porte d'entrée

**Files:**
- Create: `lib/routes/relay.js`
- Modify: `lib/routes/index.js` (après `./health`), `server.js` (création de `relay`, `shared.relay`, `pcmail.setRelayDirs`, porte d'entrée), `test/test_routes.js` (`REFUSED`), `test/test_gate.js`
- Test: `test/test_relay.js` (HTTP), `test/test_gate.js`

**Interfaces:**
- Consumes: tout `Relay` (tâches 1-2) ; `send`, `readBody`, `NEXT` du `ctx` ; `remoteAuth`, `clientKey` et le frein existant de `server.js`.
- Produces: les routes de la spec, corps JSON `{ id, … }` ; `PUT /api/relay/onedrive/file` lit `req` en flux (pas `readBody`) ; `req.cortexRelay` = id du PC quand la requête est entrée par jeton, et alors `id` du corps / de la requête doit lui être égal (sinon 403). `GET /api/relay/pcs` → `{ pcs, unsent }`. `shared.relay` (`null` si inactif).

- [ ] **Step 1: tests qui échouent.**
  - `test_relay` : serveur lancé avec `CORTEX_RELAY_ROOT`, `CORTEX_PCMAIL_DIR`, `CORTEX_PCMAIL_OUTBOX` : `enroll` → `pass` → `plan` → deux `PUT` → `done` → `GET /api/relay/pcs` montre le PC, l'organisme, `files`; chaque route avec `X-Cortex-Chat: 1` → 403 ; sans `CORTEX_RELAY_ROOT` (second serveur) → 404.
  - `test_gate` (appareil à distance, même montage que ses essais de session) : avec `Authorization: Bearer <jeton>` et sans cookie — `POST /api/relay/pass` → 200 ; `GET /api/notes`, `GET /`, `GET /file/x`, `POST /api/relay/enroll`, `GET /api/relay/pcs`, `POST /api/relay/stop` → 401 ou 302 comme sans jeton ; jeton révoqué → 401 ; `id` d'un autre PC dans le corps → 403 ; `enroll` sans session → 401 ; dix jetons faux de suite → freiné comme un mot de passe faux (429).
- [ ] **Step 2:** `npm test -- relay gate routes` → FAIL (404 sur `/api/relay/enroll`).
- [ ] **Step 3: implémenter.** Dans la porte d'entrée, juste avant `const known = …` : si `p` commence par `/api/relay/`, n'est pas une route réservée à la session, et `relay && relay.verify(bearer)` rend un id → `req.cortexRelay = id`, la requête passe sans session (et sans `holdStream`) même serveur verrouillé (`restarted`) ; un jeton présent mais faux passe par le même frein que `remoteAuth` avant de répondre 401. Le contrôle `X-Cortex` des mutations reste (le client l'envoie).
- [ ] **Step 4:** `npm test -- relay gate routes` → PASS ; `npm run check` → OK.
- [ ] **Step 5:** commit `feat(relais): routes du relais et jeton limité à /api/relay`.

### Task 4: Santé — une ligne par PC et par copie

**Files:**
- Modify: `lib/health.js`, `lib/routes/health.js`
- Test: `test/test_health.js`

**Interfaces:**
- Consumes: `relay.pcs()`, `relay.unsent(now)` ; `relayItem` existant.
- Produces: `evaluate` accepte `inputs.pcs` (forme de `relay.pcs()`) et `inputs.unsent` ; ids `relay:<pc id>:onedrive:<org>`, `relay:<pc id>:outlook`, `relay:<pc id>:unsent` ; libellés « OneDrive de l'école · PC-MAISON » (ou « OneDrive – <org> · … » si plusieurs organismes), « Outlook · PC-ECOLE ». `collect` passe `shared.relay`.

- [ ] **Step 1: tests qui échouent**

```js
const pcs = [{ id: 'p1', name: 'PC-MAISON', last: now, onedrive: { ECOLE: { at: now, ok: true } }, outlook: { at: now - 2 * D, ok: true, addresses: ['a@e.fr'] } }];
const h = ev({ owner: true, pcs, relays: { ecole: { at: now - 3 * D, pc: 'VIEUX', ok: true } } });
assert.strictEqual(by(h, 'relay:p1:onedrive:ECOLE').level, 'ok'); assert.match(by(h, 'relay:p1:onedrive:ECOLE').label, /PC-MAISON/);
assert.strictEqual(by(h, 'relay:p1:outlook').level, 'warn', 'silencieux depuis plus d\'un jour');
assert.ok(!by(h, 'relay:ecole'), 'l\'ancien signal disparaît dès qu\'un PC relaie par l\'appli');
// ok:false → bad ; detail 'Outlook fermé' → warn ; unsent de moins de 24 h → 'relay:p1:unsent' bad, plus vieux → pas de ligne
// PC arrêté (stopped) : aucune ligne ; sans pcs : les anciennes lignes restent (comportement actuel)
```

- [ ] **Step 2:** `npm test -- health` → FAIL.
- [ ] **Step 3: implémenter** en réutilisant `relayItem(key, label, r, now)` pour chaque couple PC / copie ; l'ancien signal `ecole` est caché si un PC non arrêté a un `onedrive`, `outlook` si un PC a un `outlook`.
- [ ] **Step 4:** `npm test -- health` → PASS.
- [ ] **Step 5:** commit `feat(sante): une ligne par PC et par copie`.

### Task 5: `lib/relay-client.js` et le script Outlook

**Files:**
- Create: `lib/relay-client.js`, `lib/win/outlook-relay.ps1`
- Test: `test/test_relay.js` (client contre le serveur d'essai de la tâche 3)

**Interfaces:**
- Consumes: routes de la tâche 3 ; `cloudRoots()` de `lib/machine.js` ; attributs « en ligne uniquement » de `lib/cloud.js` (lecture par lots, sans téléchargement) ; `POWERSHELL` de `lib/win-tools.js`.
- Produces:
  - `detect({ roots = cloudRoots(), outlookInstalled }) → { onedrive: [{ org, path }], outlook: boolean }` (clés `onedrive:<ORG>` seulement).
  - `async listFiles(root, { isCloudOnly }) → [{ rel, size, mtime, cloud }]` (`rel` en `/` ; exclus `~$*`, `*.tmp`, `desktop.ini`, `.849C9593-D756-4E56-8D6E-42412F2A707B` ; liens et jonctions non suivis).
  - `async oneDrivePass({ call, id, org, root, isCloudOnly, open = fs.createReadStream }) → { ok, detail, files, bytes, skipped }` — `call(method, path, { query, json, body }) → { status, json }` injecté ; envoie par morceaux de 8 Mo, reprend sur 409 à `received`, saute > 2 Go ; finit toujours par `onedrive/done`.
  - `async outlookPass({ call, id, addresses, run, dir }) → { ok, detail, sent, read }` — `run(mode, args) → { code, out }` lance le script (`Probe` | `Read` | `Send`) ; `dir` = `%USERPROFILE%\.cortex\outlook-pc` ; `sent.json` de `dir` garde les noms envoyés (écrit juste après le retour de `Send` pour ce fichier).
  - `outlook-relay.ps1 -Mode Probe|Read|Send -Base <dir> [-Addresses a,b]` : `Probe` → JSON `{ open, addresses }` sur la sortie ; `Read` → lots dans `<Base>\out\<adresse>\*.jsonl` (mêmes lignes et même `state.json` que `scripts/outlook-pc-sync.ps1`) ; `Send` → envoie chaque `<Base>\outbox\*.json`, écrit `<nom>.result.json` `{ ok, detail }` ; code 3 = Outlook fermé.

- [ ] **Step 1: tests qui échouent**

```js
// dossier d'essai : a.txt, sous/b.txt, ~$verrou.docx, desktop.ini, enligne.pdf (isCloudOnly → true), gros (size déclarée > MAX_FILE via stat simulé)
const res = await client.oneDrivePass({ call, id, org: 'ECOLE', root: src, isCloudOnly });
assert.deepStrictEqual(walk(dest).sort(), ['a.txt', 'sous/b.txt']); assert.strictEqual(res.skipped, 1);
assert.ok(!reads.includes('enligne.pdf'), 'jamais ouvert');            // open espionné
// second passage sans changement : aucun PUT ; a.txt supprimé du PC → supprimé du serveur
// coupure : call qui échoue une fois au 2e morceau → repris à received, contenu exact
// outlookPass avec un faux run : lots de out/ envoyés puis effacés ; mail pris → run('Send') → done ok ;
//   mail redonné dont le nom est dans sent.json → done ok SANS run('Send') ; run code 3 → outlook/done detail 'Outlook fermé'
```

- [ ] **Step 2:** `npm test -- relay` → FAIL.
- [ ] **Step 3: implémenter** le client ; écrire `outlook-relay.ps1` en reprenant de `scripts/outlook-pc-sync.ps1` la lecture (`Get-Key`, `state.json`, format des lignes) et l'envoi (compte choisi par `from`, réponse dans la conversation), sans rclone ni ssh. Vérifier sa syntaxe : `powershell -NoProfile -Command "[void][ScriptBlock]::Create((Get-Content -Raw lib/win/outlook-relay.ps1))"` (Windows seulement).
- [ ] **Step 4:** `npm test -- relay` → PASS.
- [ ] **Step 5:** commit `feat(relais): client des copies et script Outlook sans SSH`.

### Task 6: l'appli Windows — fenêtre « Copies de ce PC », minuteurs, jeton

**Files:**
- Create: `public/relay.html`, `public/relay.js`, `electron/relay-preload.js`, `lib/relay-app.js` (logique sans Electron)
- Modify: `electron/main.js`, `lib/tray.js` (`menuTemplate` : `{ id: 'relay', label: 'Copies de ce PC…' }`), `public/style.css` si la page en a besoin (variables des deux palettes), `eslint.config.js` si la page y est listée
- Test: `test/test_relay_app.js`

**Interfaces:**
- Consumes: `detect`, `oneDrivePass`, `outlookPass` (tâche 5) ; `thisMachine().id` ; `os.hostname()` ; `protect` / `unprotect` de `lib/secrets.js` ; `AppOrigin.isPage`.
- Produces:
  - `lib/relay-app.js` : `settingsOf(config) → { answered, origin, token, onedrive: [org], outlook: [adresses] }` ; `shouldOffer({ settings, found, brainOn, signedIn }) → boolean` ; `dueNow({ last, now }) → { onedrive, outlook }` (15 min / 2 min, premier passage 1 min après le démarrage) ; `mayUse({ settings, brainOn }) → boolean` (origine égale à celle du jeton) ; `tasksToRemove(choice) → string[]` (« Cortex - OneDrive ecole », « Cortex - Outlook du PC »).
  - Pont `cortexRelay` (preload) : `state() → { pc, found, settings sans jeton, last, signedIn, startsWithWindows }`, `save({ onedrive, outlook, login }) → { ok, message }`, `refuse()`, `close()`. IPC `cortex:relay-*`, expéditeur vérifié par `fromRelay` (comme `fromCapture`).
  - `electron/main.js` : `call` de la tâche 5 = `net.fetch`/`session.fetch` vers `brainOn` avec `Authorization: Bearer` et `X-Cortex: 1` ; `enroll` par `win.webContents.session.fetch` (cookie de la fenêtre) ; un passage à la fois ; 401 ou `stop` → copies coupées, `settings.token` effacé.

- [ ] **Step 1: tests qui échouent** (`test/test_relay_app.js`) :
  - logique : `shouldOffer` vrai seulement avec `brainOn`, `signedIn`, quelque chose de trouvé et `answered` faux ; `mayUse` faux pour une autre origine ; `dueNow` aux bornes ; `menuTemplate()` contient l'entrée `relay`.
  - sources lues en texte (comme `test_tray`) : `electron/relay-preload.js` n'expose que `state`, `save`, `refuse`, `close` ; `main.js` vérifie l'expéditeur par `AppOrigin.isPage(…, '/relay.html')` ; le jeton n'est écrit dans `config.json` que passé par `protect`.
  - Chromium (sauté sans Playwright) sur `/relay.html` avec un faux `window.cortexRelay` posé par `addInitScript` : le nom du PC, une case par organisme, les boîtes (celle « déjà dans Cortex » décochée), « Activer » appelle `save` avec les cases cochées, « Pas sur ce PC » appelle `refuse` ; rien trouvé → « Rien à copier depuis ce PC » ; Outlook fermé → « Ouvre Outlook pour choisir les boîtes » ; aucune erreur de page, thème clair et sombre.
- [ ] **Step 2:** `npm test -- relay_app` → FAIL.
- [ ] **Step 3: implémenter.** La fenêtre : créée à la demande (pas au démarrage), 560 × 420, même `webPreferences` que la saisie rapide avec `relay-preload.js`. Retrait d'une tâche planifiée : `schtasks /Delete /TN "<nom>" /F` par son chemin complet (`System32`), échec ignoré et noté.
- [ ] **Step 4:** `npm test -- relay_app tray interface theme load_order electron_security` → PASS ; `npm run lint` → 0 erreur.
- [ ] **Step 5:** commit `feat(relais): fenêtre « Copies de ce PC » et copies faites par l'appli`.

### Task 7: « Mes PC » dans Réglages

**Files:**
- Create: `public/app/pcs.js`
- Modify: `public/index.html` (`<section class="prefs-sec" id="prefsPcs" hidden>` et le script, avant `boot.js`), `public/style.css`
- Test: `test/test_relay.js` (Chromium)

**Interfaces:**
- Consumes: `GET /api/relay/pcs` → `{ pcs, unsent }` ; `POST /api/relay/stop|forget|mail/retry|mail/drop` ; `onPrefsOpen`, `api`, `esc`, `toastError`, `CortexHealth.ago`.
- Produces: section dessinée seulement si la route répond 200 (404 = pas le propriétaire : section cachée).

- [ ] **Step 1: test Chromium qui échoue** : Réglages ouverts sur le serveur d'essai (un PC enrôlé, un passage, un mail en échec) → `#prefsPcs` visible avec « PC-MAISON », « OneDrive – ECOLE », l'heure du dernier passage ; « Arrêter les copies de ce PC » → `pass` suivant rend `stop: true` et la ligne dit « arrêté » avec « Oublier » ; « Mails non partis » montre l'objet échappé (`<b>x</b>` reste du texte) ; « Réessayer » le remet dans la boîte d'envoi ; serveur sans relais → section absente ; clair et sombre sans erreur de page.
- [ ] **Step 2:** `npm test -- relay` → FAIL.
- [ ] **Step 3: implémenter** dans le style de `public/app/ocr.js` (section de Réglages) ; « Arrêter » et « Abandonner » passent par `confirm`.
- [ ] **Step 4:** `npm test -- relay interface theme load_order page` → PASS.
- [ ] **Step 5:** commit `feat(relais): « Mes PC » dans Réglages`.

### Task 8: la VM et la documentation

**Files:**
- Modify: `scripts/vm/setup.sh`, `scripts/vm/README.md`, `docs/RECETTE.md`, `CHANGELOG.md`, `CLAUDE.md`, en-têtes de `scripts/onedrive-ecole-sync.ps1` et `scripts/outlook-pc-sync.ps1` (« ancienne méthode »)
- Test: `test/test_relay.js` (lecture du script en texte)

- [ ] **Step 1: test qui échoue** : `setup.sh` contient le déplacement idempotent (teste le lien avant `mv`, `chown -R cortex:cortex`, lots de `/srv/cortex-ecole/mail` vers `relay/mail` des données locales de `cortex`) et ne redonne plus `/srv/cortex-ecole/OneDrive` à `ubuntu` ; `bash -n scripts/vm/setup.sh` passe.
- [ ] **Step 2:** `npm test -- relay` → FAIL.
- [ ] **Step 3: écrire** : `setup.sh` ; guide de la VM (section « Copies depuis les PC » : ce que fait l'appli, la commande unique, ce qui se passe sans elle, « le plus récent gagne », jeton et « Mes PC ») ; recette (deux PC, vrai Outlook, fichier « en ligne uniquement » non téléchargé, mail envoyé une fois, PC arrêté depuis « Mes PC », tâche planifiée retirée, PC renommé dans Windows) ; `CHANGELOG.md` ; `CLAUDE.md` (repère « Relais des PC » et la règle du produit de la spec).
- [ ] **Step 4:** `npm test` (suite complète) → tout passe, ou seuls `bombs` / `mail_attachments` échouent sous charge et passent relancés seuls ; `npm run lint`, `npm run check` → OK.
- [ ] **Step 5:** commit `docs(relais): VM, recette, changelog`.
