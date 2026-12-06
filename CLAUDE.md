# Cortex — notes pour Claude

Second cerveau local en Markdown : appli Electron + serveur Node, interface sans build (`public/`), serveur MCP (`mcp.js`). Windows d'abord. Réponds en **français**.

## Git (voir CONTRIBUTING.md)
- Git flow sans barrière : `main` = versions publiées, `develop` = la suite, `feature/*`, `release/X.Y.Z`, `hotfix/*`.
- Pars de `develop`. On fusionne soi-même ses PR (`gh pr merge --merge --delete-branch`), pas de CI ni de relecture obligatoires.
- Commits en Conventional Commits (`feat(search): …`). Ajoute une ligne à `CHANGELOG.md`, section [Non publié].
- Release : `release/X.Y.Z` depuis develop → `npm version X.Y.Z --no-git-tag-version` + changelog daté → PR vers main → tag `vX.Y.Z` sur main → main fusionnée dans develop. Le tag lance `.github/workflows/release.yml`, qui construit l'installeur sur Windows et publie la release.

## Vérifier
- `npm test` : toutes les suites de `test/` (~40 s, Windows et Linux, faux serveurs, jamais de vrai service). `npm test -- --all` ajoute la recherche par le sens (modèle de ~280 Mo). `npm test -- <nom>` filtre.
- Nouvelle fonctionnalité ou correctif : ajoute ou complète une suite `test/test_<sujet>.js` (modèle : `const [repo, scratch] = require('./env').args;`).
- `npm run check` : syntaxe de tous les .js et démarrage du serveur sur un vault vide.
- `npm run serve` puis http://localhost:4747 pour l'interface sans Electron.
- Variables utiles pour les essais : `CORTEX_DATA_DIR` (données locales, sinon `~/.cortex/data`), `CORTEX_MODELS_DIR`, `CORTEX_CLOUD_ROOTS` (JSON `{"onedrive": "<chemin>"}` pour simuler les clouds d'un autre PC), `CORTEX_CATALOGUE_DELAY_MS`.
- `CORTEX_TEST_WORD=1` / `CORTEX_TEST_SOFFICE=1` : lancent les vraies conversions PDF (Word, LibreOffice).
- Hors Windows, ne se testent pas : DPAPI (`lib/secrets.js`), détection des volumes (`lib/places.js`), fichiers OneDrive « en ligne uniquement » (`lib/cloud.js`), l'export PDF par Word, Excel et PowerPoint (COM), le repli par impression Electron, l'appli Electron. Dis-le quand un changement y touche.
- L'éditeur ONLYOFFICE lui-même ne tourne dans aucune suite (`test_onlyoffice` couvre le téléchargement sur une fausse archive, le serveur isolé et les routes) : après un changement dans `editor/onlyoffice/`, `lib/onlyoffice.js` ou `public/office-edit.js`, ouvre un vrai .xlsx et un vrai .pptx dans le navigateur (ouvrir, modifier, Ctrl+S, fermer).
- Les suites n'écrivent jamais dans une vraie boîte ni un vrai agenda (faux SMTP, IMAP, Graph, CalDAV) : l'envoi par Gmail, l'écriture Outlook et iCloud réels se vérifient à la main.

## Repères dans le code
- `lib/vault.js` : notes, PDF, documents, sources branchées (« volumes »), y compris imbriquées (un fichier appartient à la source la plus profonde).
- `lib/machine.js`, `lib/share.js`, `lib/catalogue.js`, `lib/conflicts.js` : plusieurs PC sur un même vault synchronisé.
- `lib/accounts.js`, `lib/mail.js`, `lib/microsoft.js`, `lib/calendar.js`, `lib/items.js` : mails et agendas.
- `lib/search.js` (recherche), `lib/semantic.js` (recherche par le sens), `lib/history.js` (versions), `lib/profile.js` (note « Moi »).
- `lib/office.js` (droit d'édition de l'assistant limité au Word, Excel ou PowerPoint ouvert), `lib/ooxml.js` (zip des .docx/.xlsx/.pptx), `lib/xml-tree.js` (arbre XML partagé par les moteurs), moteurs d'édition `lib/docx-edit.js`, `lib/xlsx-edit.js`, `lib/pptx-edit.js`, et `lib/office-tools.js` (les six outils de l'assistant).
- `public/sheet-grid.js` (grille d'un .xlsx : vue par défaut d'un classeur, saisie cellule par cellule, annuler, copier-coller, onglets) et `public/sheet-calc.js` (formules françaises ↔ anglaises du fichier, formats de nombres et de dates, lecture d'une saisie, petit moteur de calcul pour l'affichage seulement ; partagé page et tests par require). Côté serveur : `xlsxGrid` de `lib/xlsx-edit.js` (une feuille entière, 20 000 cellules au plus), `grid` / `gridEdit` de `lib/office.js`, routes `GET` / `POST /api/office/grid` (écrit par `vault.writeOffice`, donc avec historique ; réservé à la page, l'assistant garde `/api/office/edit`). Le fichier ne contient jamais les résultats calculés par la page : `fullCalcOnLoad` les fait recalculer par Excel. Testé par `test_sheet_grid`.
- `lib/office-pdf.js` (PDF par Word, Excel ou PowerPoint en COM, sinon LibreOffice, sinon impression de l'éditeur pour Word), `lib/office-preview.js` (aperçu fidèle des Excel et PowerPoint : PDF en cache hors du vault).
- `lib/onlyoffice.js` (éditeur Excel / PowerPoint : archive d'un commit épinglé téléchargée à la demande, filtrée par `keep`, vérifiée par `SOURCE.digest`, installée dans `~/.cortex/data/onlyoffice` ; `startEditorServer` la sert sur une origine à part avec une CSP sans réseau ; `CORTEX_ONLYOFFICE_DIR` = dossier déjà installé, pour les essais), `lib/zip-extract.js` (extraction d'un zip lu depuis le disque, noms dangereux refusés), `editor/onlyoffice/` (page hôte `cortex-oo.mjs` + copie intacte d'onlyoffice-web-comp, AGPL-3.0, voir son README), `public/office-edit.js` (bouton Modifier, installation, pont `postMessage`, enregistrement par `PUT /api/office`). Routes `/api/onlyoffice*`.
- `editor/cortex-docx.jsx` : éditeur Word, empaqueté en ESM dans `public/vendor-built/` (non versionné) par `npm run build:editor` (aussi au `postinstall`).
- `lib/ai.js` (clé API) et `lib/ai-claude.js` (compte Claude via Claude Code) : l'assistant et ses outils. `findClaude` cherche le programme dans `CORTEX_CLAUDE_PATH`, `~/.local/bin`, le PATH, puis dans la copie livrée avec l'application Claude (`bundledClaude`, testé par `test_claude_find`) ; Cortex ne fait que l'exécuter, il n'y écrit jamais.
- `lib/app-vault.js` (quel dossier l'application ouvre au démarrage : jamais le code de Cortex lui-même, même cloné dans `DocumentsCortex` ; appelé par `electron/main.js`, testé par `test_app_vault`).
- `lib/remote.js` (mode serveur : mot de passe Cortex haché, sessions, freinage des essais ; la porte d'entrée est dans `server.js`, page `public/login.html`, `CORTEX_REMOTE=1`).
- `public/m.html` + `public/m.js` (page mobile de l'assistant, ouverte d'office sur un téléphone), `public/voice.js` (flux, texte à lire, voix française ; testé par require).
- `lib/actions.js` (actions préparées par l’assistant : mail envoyé ou en brouillon, réponse dans le fil, pièces jointes, rangement de la boîte, événement créé, modifié ou supprimé ; outil MCP `prepare_action`, routes `/api/actions/*`, journal `actions.log.jsonl` hors du vault), `lib/outbox.js` (Gmail : envoi SMTP par nodemailer, brouillon et rangement par IMAP). L'écriture Outlook est dans `lib/microsoft.js` (Graph), celle d'iCloud dans `lib/calendar.js` (CalDAV), le tout appelé par `lib/accounts.js` (`mail`, `tidy`, `eventWrite`).
- `lib/tasks.js` (tâches, devoirs, projets : une tâche est une case à cocher d'une note du vault, jamais d'une source montée ; écriture par `vault.write`, routes `/api/dashboard`, `/api/tasks*`, `/api/projects`), `public/task-parse.js` (phrase → tâche et format des lignes, partagé page et serveur, testé par require), `public/dashboard.js` (page d'accueil), vue « Aujourd'hui » de `public/m.js`. Outils de l'assistant : `list_tasks`, `add_task`, `complete_task` (`mcp.js`, `lib/ai.js` via `vault.assistantTasks`).
- `lib/brief.js` (ce que Cortex dit de l'utilisateur à un assistant : `aboutMe`, `myDay`, `listMails`, en lecture seule ; outils MCP `about_me`, `my_day`, `list_mails`, et les consignes du serveur dans `initialize` de `mcp.js`).
- `lib/web-sites.js` (web de l'assistant : recherche libre, lecture limitée aux sites de confiance), `lib/deduce.js` (faits tirés des mails, désactivé par défaut), `lib/interview.js` (entretien « Compléter mon profil »). Profil : `lib/profile.js` (résumé `Moi`, fiches `Moi/…`, journal).

## Règles du produit
- Ne jamais télécharger un fichier cloud « en ligne uniquement » sans action de l'utilisateur.
- L'assistant ne fait que proposer une action (`/api/actions/propose`) : un mail ne part, une boîte n'est rangée, un agenda n'est modifié que par une route appelée par la page, au clic de l'utilisateur. Jamais de suppression définitive, jamais d'envoi depuis un outil du modèle.
- Seule écriture directe de l'assistant dans les notes : ajouter ou cocher une tâche (`add_task`, `complete_task`), jamais pendant l'entretien, 40 ajouts par heure au plus. Tout le reste passe par une proposition.
- Mails, caches et secrets restent hors du vault (`~/.cortex/data`) ; les secrets sont chiffrés (DPAPI, ou la phrase secrète pour les comptes partagés).
- L'éditeur ONLYOFFICE est du code tiers : jamais téléchargé sans clic de l'utilisateur, jamais servi sur l'origine de Cortex, jamais d'adresse extérieure dans sa CSP ni dans le bundle (`scripts/build-editor.js` remplace celles du wrapper). Il ne reçoit que les octets et le nom du fichier ouvert ; ce qu'il rend est vérifié par `PUT /api/office` avant d'être écrit. Pas en mode serveur.
- Vocabulaire à l'écran, un mot par chose : « cerveau » (tout ce que Cortex connaît), « dossier de notes » (jamais « vault »), « dossier branché » (jamais « volume » ni « source »), « carte » (la vue en étoiles), « assistant ». Tout bouton de la barre de gauche porte un libellé. `test_interface` le vérifie, ainsi que l'existence dans la page de chaque `$('#id')` des scripts.
- Tout ce que Cortex écrit dans le vault doit être identique d'un PC à l'autre (pas de chemin de PC), sinon OneDrive crée des conflits.
