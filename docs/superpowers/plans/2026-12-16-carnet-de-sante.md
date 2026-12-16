# Carnet de santé — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une page « Santé » (PC et téléphone) qui dit, élément par élément, ce qui marche et depuis quand, avec le bouton qui répare, et un push quand un élément passe au rouge.

**Architecture:** `lib/health.js` = fonctions pures (`evaluate`, `readRelay`, `alertsFor`) qui transforment des états déjà tenus par les modules en lignes ; `lib/routes/health.js` les réunit (`GET /api/health`) ; `public/health-view.js` (partagé PC / téléphone / tests) dessine. Les relais du PC et `update.sh` écrivent un petit JSON que le serveur lit.

**Tech Stack:** Node (sans dépendance nouvelle, `fs.statfs`), PowerShell + rclone SFTP, bash, page sans build, Playwright pour la suite.

**Spec:** `docs/superpowers/specs/2026-12-16-carnet-de-sante-design.md`

## Global Constraints

- Niveaux : `ok` (vert), `warn` (orange), `bad` (rouge). Rouge d'abord dans l'affichage.
- Sauvegarde : `bad` si dernière réussite > 36 h ou `error`.
- Disque : `warn` sous 15 % libres, `bad` sous 5 %.
- Relais du PC : `warn` « PC éteint ou hors ligne » sans signal depuis plus d'un jour ; `warn` « Outlook fermé » ; `bad` si le PC passe et échoue pour une autre cause.
- Panne passagère : pas de `bad` avant 2 h sans réussite (`STALE` de `public/errors.js`).
- Push : seulement au passage à `bad`, une fois par épisode (clé = id + cause + dernière réussite), jamais pour `warn` ni pour un retour au vert.
- Lignes « serveur » (OneDrive monté, relais du PC, mise à jour, disque) : seulement si `CORTEX_OWNER=1`. Un invité (`cortex@`) ne les voit jamais.
- Élément sans objet (pas configuré, pas de serveur, Claude non installé) : pas de ligne.
- Textes en français, vocabulaire de `CLAUDE.md` (« dossier de notes », « dossier branché », jamais « vault »).
- Rien ne sort du serveur hors le Web Push existant.

## Review Focus

1. Fichier de relais illisible ou à moitié écrit (transfert en cours) → traité comme absent (`warn` si vieux), jamais une erreur 500. → test dans Task 2.
2. Horloge du PC en avance (`at` dans le futur) → ramené à `now`, pas d'« il y a -3 h ». → test dans Task 2.
3. Redémarrage du serveur avec un élément déjà rouge → pas de second push (clés envoyées gardées sur disque). → test dans Task 3.
4. Cortex invité qui demande `/api/health` → aucune ligne serveur, même si les fichiers `/srv/cortex-ecole/status` existent. → test dans Task 3.
5. Assistant (`X-Cortex-Chat`) → 403 ; session à distance (téléphone) → permise. → test dans Task 3.

---

### Task 1: `lib/health.js` — évaluation pure

**Files:**
- Create: `lib/health.js`
- Test: `test/test_health.js` (modèle : `const [repo, scratch] = require('./env').args;`)

**Interfaces:**
- Produces: `evaluate(inputs, now) -> Item[]` où
  `inputs = { accounts?: troublesList & accountsList, sync?: {last, error}, claude?: {installed, loggedIn}, backup?: {last, error}, mount?: {ready, error, last}, relays?: {ecole?: Relay, outlook?: Relay}, update?: {at, result, from, to, detail}, disk?: {free, total}, owner: boolean }`
  et `Item = { id: string, label: string, scope: 'own'|'server', level: 'ok'|'warn'|'bad', last: number|null, text: string, action: null|'reconnect'|'renew'|'sync'|'claude' , cause: string }`.
  Ids fixes : `account:<id>`, `sync`, `claude`, `backup`, `mount`, `relay:ecole`, `relay:outlook`, `update`, `disk`.
- `Relay = { at, pc, ok, detail }` (Task 2 le produit).

- [ ] **Step 1: Write the failing tests** dans `test/test_health.js` :
  - backup `last = now - 37 h` → `level: 'bad'` ; `now - 20 h` sans erreur → `ok` ; `error: 'x'` → `bad`.
  - disk `free/total = 0.10` → `warn` ; `0.04` → `bad` ; `0.5` → `ok`.
  - `owner: false` avec `disk`, `mount`, `update` fournis → aucun item `scope: 'server'`.
  - `claude: { installed: false }` → pas d'item `claude` ; `{ installed: true, loggedIn: false }` → `bad`, `action: 'claude'`.
  - `update: { result: 'rollback', from: 'a', to: 'b' }` → `warn` (Cortex tourne, version d'avant) ; `result: 'ok'` → `ok` ; `result: 'waiting'` → `warn`.
  - un compte en `relogin` → `account:<id>` `bad`, `action: 'reconnect'` ; un compte sain → `ok`.
  - sync `error` avec `last = now - 1 h` → `ok` ; `last = now - 3 h` → `bad`.
  - tri : tous les `bad`, puis `warn`, puis `ok`.
- [ ] **Step 2:** `npm test -- health` → FAIL (module absent).
- [ ] **Step 3:** implémenter `evaluate`. Comptes : réutiliser `require('../public/errors').troubles(list, now)` pour les comptes en panne (level `bad`, `action` de troubles), les autres comptes en `ok`. `text` : cause en français ; quand une erreur brute est affichée, la passer par `CortexErrors.explain`.
- [ ] **Step 4:** `npm test -- health` → PASS.
- [ ] **Step 5:** commit `feat(sante): évaluation des éléments du carnet`.

### Task 2: Signal des relais du PC

**Files:**
- Modify: `lib/health.js` (ajouter `readRelay`, `relayItem` utilisé par `evaluate`)
- Modify: `scripts/onedrive-ecole-sync.ps1`, `scripts/outlook-pc-sync.ps1`
- Modify: `scripts/vm/setup.sh` (créer `/srv/cortex-ecole/status`, `install -d -o ubuntu -g cortex -m 2750`, comme `mail/`)
- Test: `test/test_health.js`

**Interfaces:**
- Produces: `readRelay(file: string, now: number) -> Relay|null` (null si absent ; JSON invalide → `ok: null`, date = mtime) ; `relayDir()` = `/srv/cortex-ecole/status` si `CORTEX_SERVER=1`, remplaçable par `CORTEX_RELAY_DIR` pour les tests ; fichiers `ecole.json`, `outlook.json`.
- Format écrit par le PC : `{ "at": <ms epoch>, "pc": "<COMPUTERNAME>", "ok": true|false, "detail": "<texte court>" }` ; `detail` vaut exactement `"Outlook fermé"` quand Outlook n'est pas ouvert.

- [ ] **Step 1: Write the failing tests** :
  - fichier absent → `readRelay` rend `null` et `evaluate` ne fait pas de ligne `relay:ecole` ; fichier avec `{"at":` tronqué → `readRelay` rend `{ at: <mtime>, ok: null, detail: 'signal illisible' }`, jugé sur son âge (récent → `ok`, plus d'un jour → `warn` « PC éteint ou hors ligne »), jamais une exception.
  - `at = now + 3 h` → `last` ramené à `now`, `level: 'ok'` si `ok: true`.
  - `at = now - 25 h`, `ok: true` → `warn`, texte contient « éteint ou hors ligne ».
  - `detail: 'Outlook fermé'`, `ok: true`, récent → `warn` « Outlook fermé ».
  - `ok: false`, `detail: 'code 3'`, récent → `bad`.
- [ ] **Step 2:** `npm test -- health` → FAIL.
- [ ] **Step 3:** implémenter `readRelay` / `relayItem`. Dans chaque `.ps1`, en fin de passage (et sur chaque sortie anticipée : dossier absent, rclone introuvable, Outlook fermé), écrire le JSON dans un fichier temporaire local puis l'envoyer par `rclone copyto <local> :sftp:/srv/cortex-ecole/status/<nom>.json` avec les mêmes options `--sftp-ssh` que le script ; un échec d'envoi n'est que journalisé.
- [ ] **Step 4:** `npm test -- health` → PASS ; `npm run lint`.
- [ ] **Step 5:** commit `feat(sante): signal des relais du PC`.

### Task 3: Mise à jour, disque, route et alertes

**Files:**
- Modify: `scripts/vm/update.sh` (écrire `/var/lib/cortex/update.json`, lisible par `cortex`, `install -d -m 0755 /var/lib/cortex` dans `setup.sh`)
- Modify: `scripts/vm/cortex.service` (`CORTEX_OWNER=1` dans la ligne `Environment=`)
- Modify: `lib/health.js` (ajouter `alertsFor`, `diskOf`, `readUpdate`)
- Create: `lib/routes/health.js` ; Modify: `lib/routes/index.js` (après `./remote`)
- Modify: `server.js` (remplacer la boucle « Un compte ne se met plus à jour » par celle du carnet)
- Test: `test/test_health.js`, `test/test_routes.js` (route refusée à l'assistant)

**Interfaces:**
- `update.json` : `{ "at": <ms>, "result": "ok"|"rollback"|"waiting"|"fetch-failed", "from": "<sha court>", "to": "<sha court>" }`, écrit à chaque fin de `update.sh` sauf « rien de nouveau ». Lu par `readUpdate(file)` (chemin `CORTEX_UPDATE_STATE`, défaut `/var/lib/cortex/update.json`).
- `diskOf(dir) -> {free, total}|null` par `fs.statfs`.
- `collect(shared, { owner, now }) -> Promise<Item[]>` dans `lib/routes/health.js` : lit `accounts.list()` (même forme que `GET /api/accounts` passe à `troubles`), `onedrive.status()`, `aiClaude.status()`, `backup?.status()`, `odMount?.status()`, relais, update, disque du dossier de notes.
- `alertsFor(items, sent: Set<string>, now) -> { send: Item[], sent: Set<string> }` : clé `id|cause|last` ; une clé `bad` absente de `sent` → envoyée ; `sent` réduit aux clés encore `bad`.
- Route `GET /api/health` → `{ items: Item[], owner: boolean }` ; `X-Cortex-Chat` → 403 ; permise à une session à distance.
- Clés envoyées gardées dans `health-alerts.json` des données locales (`writePrivate`).

- [ ] **Step 1: Write the failing tests** :
  - `alertsFor` : premier appel avec un `bad` → 1 envoi ; second appel identique → 0 ; même id avec `last` changé puis rouge à nouveau → 1 ; un `warn` → 0.
  - persistance : `sent` écrit, relu par un nouvel appel « après redémarrage » → 0 envoi.
  - HTTP sur `startServer` avec `CORTEX_RELAY_DIR` rempli et sans `CORTEX_OWNER` → aucune ligne `scope: 'server'` ; avec `CORTEX_OWNER=1` → `relay:ecole` présent.
  - `X-Cortex-Chat: 1` → 403 (ajouter à la liste de `test_routes`).
- [ ] **Step 2:** `npm test -- health routes` → FAIL.
- [ ] **Step 3:** implémenter ; dans `server.js`, toutes les 10 min si `push` : `collect` → `alertsFor` → `notify({ title: 'Cortex a besoin de toi', body: '<label> : <text>', url: '/m.html#sante', tag: 'health:' + id })` par élément envoyé.
- [ ] **Step 4:** `npm test -- health routes` → PASS ; `npm run check`.
- [ ] **Step 5:** commit `feat(sante): route /api/health, mise à jour, disque, alertes`.

### Task 4: La page « Santé » (PC et téléphone)

**Files:**
- Create: `public/health-view.js` (`CortexHealth.html(items, now) -> string`, tout échappé, `data-health-act="<action>" data-id="<id>"` sur le bouton qui répare ; partagé par require)
- Create: `public/app/health.js` (fenêtre `#healthModal`, `openHealth`, bouton « Santé » à côté de « Comptes » avec libellé ; chargé avant `boot.js` dans `index.html`)
- Modify: `public/index.html`, `public/m.html` (menu ⋯ : `<button id="healthBtn">` « Santé de Cortex », vue `#health`), `public/m.js`, `public/style.css` (couleurs par variables des deux palettes)
- Test: `test/test_health.js` (Chromium), `test/test_interface.js` passe

**Interfaces:**
- Consumes: `GET /api/health`.
- Actions : `reconnect` / `renew` / `sync` → mêmes appels que les boutons de `#dashHealth` (`public/dashboard.js`) ; `claude` → ouvre les réglages de l'assistant sur le PC, sur le téléphone un texte « à faire sur le PC ».
- Téléphone : `#sante` ouvre la vue (`openLayer`, geste Retour).

- [ ] **Step 1: Write the failing tests** :
  - require : `CortexHealth.html([{ label: '<img src=x>', ... }])` ne contient pas `<img` ; les `bad` sortent avant les `ok` ; « il y a 3 h » pour `last = now - 3 h`.
  - Chromium PC (clair et sombre) : bouton « Santé » ouvre `#healthModal`, une ligne par item de la route, aucune erreur de page.
  - Chromium téléphone (iPhone 13) : menu ⋯ → « Santé de Cortex » → lignes visibles ; Retour referme.
- [ ] **Step 2:** `npm test -- health` → FAIL.
- [ ] **Step 3:** implémenter.
- [ ] **Step 4:** `npm test -- health interface theme load_order` → PASS ; `npm run lint`.
- [ ] **Step 5:** commit `feat(sante): page Santé sur le PC et le téléphone`.

### Task 5: Documentation

**Files:**
- Modify: `scripts/vm/README.md` (section « Santé de Cortex » : `CORTEX_OWNER`, dossier `status/`, `update.json`), `docs/RECETTE.md` (signal réel du PC, push réel, PC éteint), `CHANGELOG.md` ([Non publié]), `CLAUDE.md` (une puce « Carnet de santé » dans « Repères dans le code »).

- [ ] **Step 1:** écrire ces ajouts.
- [ ] **Step 2:** `npm test` complet → PASS.
- [ ] **Step 3:** commit `docs(sante): guide, recette, changelog`.
