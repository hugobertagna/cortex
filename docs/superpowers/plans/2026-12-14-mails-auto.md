# Mails lus dès leur arrivée — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** un mail utile qui arrive dans une boîte Gmail est lu dans la minute ; Claude en tire faits de profil, rendez-vous, tâches et dépenses, ajoutés seuls quand l'expéditeur est sûr, proposés en carte sinon.

**Architecture :** la passe de lecture existante (`lib/deduce.js`) garde son lot et sa règle de confiance, et sa réponse JSON porte désormais un `type` par entrée. Les entrées autres que des faits passent par un nouveau module `lib/mail-actions.js` (cartes en attente, dépenses, historique annulable), qui écrit dans l'agenda favori (`accounts.eventWrite`) ou les tâches (`tasks.addTask`). Une surveillance IMAP IDLE (`lib/mail-watch.js`) relance relevé + lecture à l'arrivée d'un mail.

**Tech Stack :** Node (CommonJS, `'use strict'`), `imapflow` 2.11, tests `node test/test_*.js` avec `assert` (lancés par `npm test`), front en JS sans framework (`public/app/*.js`).

**Spec :** `docs/superpowers/specs/2026-12-14-mails-auto-design.md`

## Global Constraints

- Tout texte visible en français, tutoiement, comme le reste de l'app.
- Rendez-vous et tâches ajoutés sans clic quand Claude répond `confidence: 'sûr'` (quel que soit l'expéditeur, choix de l'utilisateur) ; sinon carte. Les faits de profil gardent `isTrusted(mailDomain(src), trusted) && authenticated(src)`.
- Un mail n'est jamais envoyé deux fois à Claude (`state.seen`) ; une passe sans mail nouveau n'appelle pas Claude.
- La réception immédiate ne tourne que si « Apprendre de mes mails » est activé sur ce PC (`deducer.state.enabled`).
- Données locales au PC (dossier `dataDir(VAULT_DIR)`), jamais dans le coffre, comme `deduce.json`.
- Pas de nouvelle dépendance.
- Fichiers en CRLF : éditer avec l'outil d'édition, pas `sed` multi-lignes.

## Review Focus

1. Le même rendez-vous déjà dans l'agenda (Gmail ajoute seul billets et réservations) → aucun doublon créé, la carte dit « déjà dans ton agenda ». Test dans la tâche 4.
2. Un rendez-vous dont la date est passée, ou sans heure → jamais ajouté seul ; sans heure = carte « journée entière ». Test dans la tâche 4.
3. Aucun agenda modifiable (que des liens iCal) → l'événement reste en carte avec « Choisis un agenda dans Comptes », rien ne plante. Test dans la tâche 3 et 4.
4. Une rafale de mails (10 en 5 s) ou la connexion IDLE coupée (veille du PC, réseau) → une seule passe groupée, reconnexion avec attente croissante plafonnée. Test dans la tâche 6.
5. Claude « probable » (rendez-vous d'un tiers, date floue) → carte, jamais d'écriture. Test dans la tâche 4.

---

### Task 1 : la réponse de Claude porte rendez-vous, tâches et dépenses

**Files :**
- Modify : `lib/deduce.js` (`DEDUCE_SYSTEM`, nouvelle `parseActions`, export)
- Test : `test/test_deduce.js`

**Interfaces :**
- Produces : `parseActions(text: string, batchIds: string[], now: number) -> Array<Action> | null`, où
  `Action = { type: 'event', title, start: ISO, end: ISO|null, allDay: boolean, place, source }`
  `| { type: 'task', text, due: 'YYYY-MM-DD'|null, source }`
  `| { type: 'expense', amount: number, merchant, date: 'YYYY-MM-DD', category: string|null, source }`.
  `parseFacts` ne garde que les entrées sans `type` ou de `type: 'fact'` (comportement actuel inchangé pour elles).

- [ ] **Step 1 : tests qui échouent** — `parseActions` sur un tableau mêlant les quatre types :
  - un fait sans `type` → absent de `parseActions`, présent dans `parseFacts` ;
  - `{type:'event', title:'Train Lyon → Saint-Vallier', start:'2026-12-20T17:04:00+01:00', end:'2026-12-20T18:02:00+01:00', place:'Lyon Part-Dieu', source:ID}` → gardé, `allDay:false` ;
  - `{type:'event', title:'Dentiste', start:'2026-12-22', source:ID}` → `allDay:true`, `end:null` ;
  - `{type:'task', text:'Payer la facture EDF', due:'2026-12-20', source:ID}` → gardé ;
  - `{type:'expense', amount:'24,99', merchant:'Sosh', date:'2026-12-05', source:ID}` → `amount === 24.99` ;
  - `source` hors du lot, montant non numérique, date illisible, titre vide → écartés ;
  - un événement qui finit avant `now` → écarté (rendez-vous passé) ;
  - texte qui n'est pas un tableau JSON → `null`.
- [ ] **Step 2 :** `node test/test_deduce.js` → échoue (`parseActions is not a function`).
- [ ] **Step 3 :** écrire `parseActions` (réutilise `parseJsonArray`) et ajouter à `DEDUCE_SYSTEM` les trois types, en gardant les règles existantes. Copie à ajouter, exacte :
  > - En plus des faits, ajoute une entrée par rendez-vous, trajet ou réservation à venir : {"type": "event", "title": "...", "start": "AAAA-MM-JJTHH:MM", "end": "...", "place": "...", "source": "..."} (start sans heure = journée entière) ; par chose à faire avec une date limite : {"type": "task", "text": "...", "due": "AAAA-MM-JJ", "source": "..."} ; par dépense ou facture payée : {"type": "expense", "amount": 0.00, "merchant": "...", "date": "AAAA-MM-JJ", "category": "...", "source": "..."}. Les faits gardent leur forme, sans type. Rien de passé, rien qui ne concerne pas l'utilisateur.
- [ ] **Step 4 :** `node test/test_deduce.js` → `deduce: OK`.
- [ ] **Step 5 :** commit `Lecture des mails : rendez-vous, tâches et dépenses dans la réponse de Claude`.

### Task 2 : le magasin des cartes, des dépenses et de l'historique

**Files :**
- Create : `lib/mail-actions.js`
- Test : `test/test_mail_actions.js`

**Interfaces :**
- Produces : `class MailActions({ dir, now = Date.now })`, état dans `<dir>/mail-actions.json` = `{ pending: Card[], expenses: Expense[], done: Done[] }`.
  - `propose(action, { mailId, subject, why }) -> Card | null` : `Card = { id, ...action, mailId, subject, why, at }` ; `null` si une carte ou un `done` a déjà la même clé `type|source|title-ou-text-ou-merchant|start-ou-due-ou-date`.
  - `list() -> Card[]` : sans les cartes d'événement passé ni de tâche dont l'échéance est dépassée de plus de 7 jours (elles sont retirées et le fichier réécrit).
  - `take(id) -> Card` (la retire ; lève `Carte introuvable`), `dismiss(id)`.
  - `addExpense(e) -> Expense` (`{ id, amount, merchant, date, category, mailId }`, même clé anti-doublon), `expenses() -> Expense[]` du plus récent au plus ancien.
  - `record(done: { kind: 'event'|'task'|'expense', label, undo: object|null }) -> Done` (garde les 200 derniers) ; `history() -> Done[]` ; `forget(id)`.

- [ ] **Step 1 : tests** — doublon (même billet proposé deux fois → second `null`) ; persistance (nouvelle instance relit le fichier) ; `list()` purge un événement d'hier ; `take` puis `take` → lève ; `addExpense` deux fois le même → un seul ; `history` plafonné à 200.
- [ ] **Step 2 :** `node test/test_mail_actions.js` → échoue (module absent).
- [ ] **Step 3 :** écrire le module (écriture atomique : `tmp` puis `rename`, comme ailleurs dans `lib/`).
- [ ] **Step 4 :** test → `mail-actions: OK`.
- [ ] **Step 5 :** commit `Magasin des cartes tirées des mails`.

### Task 3 : l'agenda favori

**Files :**
- Modify : `lib/actions.js` (nouvelle `pickCalendar`, export), `lib/accounts.js` (lecture/écriture du favori), `lib/routes/actions.js` (routes), `public/app/accounts.js` (choix dans la fenêtre Comptes)
- Test : `test/test_actions.js` (ou le test existant de `writableCalendars`, `grep -l writableCalendars test/`)

**Interfaces :**
- Consumes : `writableCalendars(accounts)` (existant).
- Produces :
  - `pickCalendar(writable: Cal[], favorite: {account, id, calendar}|null) -> Cal | null` : le favori s'il est encore dans `writable` (même `account` et même `id`, ou même `calendar` si `id` vide) ; sinon l'unique agenda s'il n'y en a qu'un ; sinon `null`.
  - `accounts.favoriteCalendar() -> {account, id, calendar}|null` et `accounts.setFavoriteCalendar(fav|null)`, gardés dans le fichier local `<dir>/calendar-favorite.json` (propre à ce PC, comme la lecture des mails).
  - `GET /api/calendar/favorite -> { favorite, chosen: Cal|null, writable: Cal[] }`, `POST /api/calendar/favorite {account, id, calendar}` (refuse un agenda absent de `writable` : `Choisis un agenda que Cortex peut modifier.`).
  - Fenêtre Comptes : sous la liste, une ligne « Agenda où Cortex ajoute tes rendez-vous : [liste] » ; masquée s'il n'y a qu'un agenda modifiable (texte à la place : « Cortex ajoute tes rendez-vous dans « iCloud » ») ; s'il n'y en a aucun : « Aucun agenda modifiable : connecte iCloud, Agenda Google ou Outlook. »

- [ ] **Step 1 : tests de `pickCalendar`** : favori présent → lui ; favori retiré + 1 agenda → l'unique ; favori retiré + 2 agendas → `null` ; aucun → `null` ; deux agendas Google de même nom, `id` distinct → celui de l'`id`.
- [ ] **Step 2 :** test → échoue.
- [ ] **Step 3 :** écrire `pickCalendar`, les deux méthodes d'`Accounts`, les routes, la ligne de la fenêtre Comptes.
- [ ] **Step 4 :** tests → OK ; `npm test` → toutes les suites passent.
- [ ] **Step 5 :** commit `Agenda favori où Cortex ajoute les rendez-vous`.

### Task 4 : ranger ce que Claude a trouvé

**Files :**
- Modify : `lib/mail-actions.js` (fonction `route`), `lib/deduce.js` (option `onActions`), `lib/accounts.js` (`eventWrite` create renvoie `{ ok, uid }` quand il est connu : `newUid` pour iCloud, `r.id` de `G.createEvent`), `server.js` (branchement)
- Test : `test/test_mail_actions.js`, `test/test_deduce.js`

**Interfaces :**
- Consumes : `parseActions` (tâche 1), `MailActions` (tâche 2), `pickCalendar` + `accounts.favoriteCalendar()` (tâche 3), `tasks.addTask(vault, {text, due})`.
- Produces :
  - `new Deducer(..., { onActions })` : après chaque lot lu, `await onActions(actions, batch)` avec, sur chaque action, `sure: boolean` (même règle que les faits : `isSafe(src) && authenticated(src)`). Une erreur d'`onActions` est journalisée, ne casse pas la passe.
  - `route(actions, { store, calendar: Cal|null, events: Item[], write(cal, ev) -> {uid}, addTask(t), now }) -> { added: string[], proposed: number }` :
    - `event` + `sure` + `calendar` + pas `allDay` + futur + pas de doublon → `write`, `store.record({kind:'event', label, undo:{account, uid}})` ;
    - doublon = un événement de `events` qui chevauche `[start, end]` et dont le titre partage un mot de 4 lettres ou plus (insensible à la casse et aux accents) → ni écrit ni proposé, `store.record({kind:'event', label:'déjà dans ton agenda : …', undo:null})` ;
    - `task` + `sure` → `addTask`, `record` ; `expense` → `store.addExpense` quel que soit `sure` (rien ne sort du PC) et `record` ;
    - tout le reste → `store.propose(...)` avec `why` (« expéditeur non vérifié », « pas d'heure », « aucun agenda choisi »).
  - Côté serveur : `onActions` appelle `route`, puis `broadcast({ type: 'mail-actions', pending: store.list(), added })`.

- [ ] **Step 1 : tests de `route`** (faux `write`/`addTask` qui notent leurs appels) : billet SNCF sûr → écrit dans le favori ; même billet + événement existant « TER Lyon Saint-Vallier » au même créneau → rien écrit, `done` « déjà dans ton agenda » ; From `@sncf.fr` sans authentification (`sure:false`) → carte ; `allDay` → carte « pas d'heure » ; `calendar:null` → carte « aucun agenda choisi » ; événement d'hier → rien ; dépense → `expenses()` la contient.
- [ ] **Step 2 : test Deducer** : `complete` renvoie un fait + un événement ; `onActions` reçoit l'événement avec `sure` faux pour un expéditeur hors liste ; un `onActions` qui lève n'empêche pas `state.seen` d'être mis à jour.
- [ ] **Step 3 :** tests → échouent.
- [ ] **Step 4 :** écrire `route`, l'option `onActions`, le retour d'`eventWrite`, le branchement dans `server.js` (le `MailActions` vit à côté du `Deducer`, même `dir`).
- [ ] **Step 5 :** `node test/test_mail_actions.js && node test/test_deduce.js` → OK ; `npm test` → OK.
- [ ] **Step 6 :** commit `Les rendez-vous, tâches et dépenses des mails vont à leur place`.

### Task 5 : les cartes et la notification

**Files :**
- Modify : `lib/routes/actions.js` (routes), `public/app/actions.js` (rendu, à côté de `renderProfileSuggestions`), `public/app/boot.js` (message `mail-actions`), `public/index.html` (conteneur si besoin)
- Test : `test/test_mail_actions.js` (routes, via le serveur de test comme `test/test_errors.js`)

**Interfaces :**
- Consumes : `store.list/take/dismiss/history/forget`, `route` (tâche 4).
- Produces :
  - `GET /api/mail-actions -> { pending, history }` ; `POST /api/mail-actions/accept { id, accountId?, calendarId?, changes? }` (événement : écrit dans l'agenda donné ou le favori ; tâche : `addTask` ; répond `{ ok }`) ; `POST /api/mail-actions/dismiss { id }` ; `POST /api/mail-actions/undo { id }` (événement : `eventWrite(account, 'delete', { uid })` ; tâche : `tasks.removeTask` ; dépense : retirée).
  - Carte : en-tête « AJOUTER À TON AGENDA » / « AJOUTER À TES TÂCHES », le titre, la date lisible, le lieu, « tiré du mail « sujet » », boutons Ajouter / Modifier / Ignorer (même style que les cartes du profil).
  - Notification : `toast('1 mail lu : « Train Lyon → Saint-Vallier » ajouté à iCloud', 5000, { label: 'Annuler', run: undo })` pour chaque ajout sans clic ; quand des cartes arrivent et que le panneau Assistant est fermé : « Cortex a trouvé un rendez-vous dans tes mails (panneau Assistant) ».

- [ ] **Step 1 : tests des routes** : accept d'une carte événement → `eventWrite` appelé avec le favori, carte retirée ; accept sans agenda favori ni `accountId` → 400 `Choisis un agenda que Cortex peut modifier.` ; undo → `eventWrite(..., 'delete', { uid })`.
- [ ] **Step 2 :** tests → échouent.
- [ ] **Step 3 :** écrire routes et rendu.
- [ ] **Step 4 :** tests → OK ; lancer l'app (`npm start`), vérifier une carte à l'œil (thème sombre).
- [ ] **Step 5 :** commit `Cartes « Ajouter à ton agenda » tirées des mails`.

### Task 6 : réception immédiate (IMAP IDLE)

**Files :**
- Create : `lib/mail-watch.js`
- Modify : `lib/accounts.js` (`watchMail(onNew)`, `stopWatch()`), `server.js` (démarrer quand la lecture est activée, arrêter quand elle est coupée)
- Test : `test/test_mail_watch.js` (faux `ImapFlow` : un `EventEmitter` avec `connect`, `mailboxOpen`, `idle`, `logout`)

**Interfaces :**
- Consumes : `connect({ acct, password, ImapFlow })` de `lib/mail.js` (à exporter s'il ne l'est pas).
- Produces :
  - `watchMailbox({ acct, password, ImapFlow, onNew, signal, box = '[Gmail]/Tous les messages', debounceMs = 10000, retry = { first: 5000, max: 300000 } }) -> Promise<void>` : ouvre la boîte, écoute `exists` ; appelle `onNew()` une fois `debounceMs` après le dernier `exists` d'une rafale ; à la coupure (`close`, `error`), se reconnecte après `first`, doublé à chaque échec, plafonné à `max`, remis à `first` après une connexion réussie ; s'arrête sur `signal`.
  - `accounts.watchMail(onNew(id))` : un `watchMailbox` par compte `gmail` ; `onNew` → `this.sync(id)` puis `onNew(id)`.
  - Serveur : `onNew` → `if (!deducer.running) runDeduce()` (sans attendre l'heure : la règle horaire reste pour les relevés de 15 min).

- [ ] **Step 1 : tests** : 10 `exists` en 50 ms (avec `debounceMs: 100`) → un seul `onNew` ; `close` → reconnexion après `first`, puis `2×first` au second échec, plafonné ; `signal.abort()` → `logout` appelé, plus de reconnexion.
- [ ] **Step 2 :** test → échoue.
- [ ] **Step 3 :** écrire `watchMailbox`, `watchMail`/`stopWatch`, le branchement serveur.
- [ ] **Step 4 :** tests → OK ; `npm test` → OK.
- [ ] **Step 5 :** commit `Réception immédiate des mails Gmail (IMAP IDLE)`.

### Task 7 : documentation et vérification de bout en bout

**Files :**
- Modify : `README.md` (paragraphe « Apprendre de mes mails » : réception immédiate, rendez-vous, tâches, dépenses, agenda favori), `docs/RECETTE.md` (une ligne de recette)

- [ ] **Step 1 :** README et recette : « T'envoyer un mail de confirmation SNCF/Doctolib depuis une autre adresse : une carte apparaît dans la minute ; un vrai mail SNCF : le trajet est dans iCloud, une notification propose Annuler. »
- [ ] **Step 2 :** `npm test` → toutes les suites passent (multipc peut échouer en parallèle : le relancer seul).
- [ ] **Step 3 :** commit `Documentation : mails lus dès leur arrivée`, puis avancer `main` sur `develop` et pousser les deux.
