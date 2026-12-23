<div align="center">

# ✦ Cortex

**Un second cerveau local en Markdown, avec un graphe 3D de tes connaissances, tes PDF, un terminal intégré et un assistant Claude qui lit tes notes.**

Gratuit · local-first · tes fichiers restent des fichiers

</div>

---

## Sommaire

- [Pourquoi Cortex](#pourquoi-cortex)
- [Fonctionnalités](#fonctionnalités)
- [Installation](#installation)
- [Premier lancement](#premier-lancement)
- [Brancher tes dossiers existants](#brancher-tes-dossiers-existants)
- [Le cerveau en 3D](#le-cerveau-en-3d)
- [L'assistant Claude](#lassistant-claude)
- [Utiliser le cerveau depuis Claude Code (MCP)](#utiliser-le-cerveau-depuis-claude-code-mcp)
- [PDF](#pdf)
- [Terminal intégré](#terminal-intégré)
- [Raccourcis](#raccourcis)
- [Architecture](#architecture)
- [Mode serveur](#mode-serveur-accès-depuis-un-autre-appareil)
- [Sécurité et vie privée](#sécurité-et-vie-privée)
- [Développement](#développement)
- [Licence](#licence)

---

## Pourquoi Cortex

Obsidian est génial, mais trois choses manquaient :

1. **Tout ton savoir est déjà éparpillé** : un vault Obsidian, des dossiers de cours, des notes de projets, des PDF… Cortex **branche ces dossiers sans les déplacer** et les relie entre eux.
2. **Une IA qui travaille vraiment avec tes notes** : elle cherche, lit, suit les liens, lit tes PDF page par page et cite ses sources.
3. **Un cerveau qu'on a envie de regarder** : une galaxie 3D où chaque dossier branché est un amas d'étoiles.

Tout reste en fichiers `.md` (et `.pdf`) sur ton disque : aucun compte obligatoire, aucun cloud, compatible avec Obsidian et n'importe quel éditeur.

## Fonctionnalités

| | |
|---|---|
| ✍️ **Éditeur Markdown** | Édition / split / lecture, `[[liens]]` avec autocomplétion, `#tags`, frontmatter, encadrés (`> [!note]`, sévérités Critical/High/Medium/Low), cases à cocher cliquables, images collées, notes intégrées `![[note]]`, modèles. |
| 🗂️ **Explorateur façon VS Code** | Barre d'activité, espaces (un dossier branché = un espace), arbre compact en accordéon, fil d'Ariane, filtre instantané des dossiers et notes (Ctrl+Alt+F), Ctrl+P pour notes **et** dossiers. |
| 🔌 **Dossiers branchés** | Branche un vault Obsidian, un dossier de cours, tes projets… Les fichiers restent où ils sont, Cortex les indexe en direct. Les images relatives et les `![[image.png]]` d'Obsidian s'affichent. |
| ✦ **Cerveau 3D** | Galaxies par dossier branché, étoiles lumineuses (bloom), nébuleuses, fond étoilé, vol de caméra vers une note, fiche d'étoile. Vue 2D disponible. |
| 🧠 **Hubs & thèmes** | Un hub par dossier et des notes « thèmes » transverses (Linux, OAuth, Docker…) générées automatiquement pour relier les dossiers branchés entre eux. |
| 📄 **PDF** | Lecteur intégré, texte extrait et indexé (recherche + thèmes), glisser-déposer pour importer, lecture page par page par l'IA. **Reconnaissance du texte** des PDF scannés et des photos (tableau, polycopié), sur le PC, à ta demande. |
| 🤖 **Assistant Claude** | « Demander au cerveau » : Claude cherche, lit et relie tes notes et PDF, affiche chaque étape et cite ses sources. Avec ton compte Claude ou une clé API. Choix du modèle (Opus, Sonnet, Fable, Haiku) et de l'effort, comme dans l'appli Claude. |
| 🔎 **Recherche** | Accents, majuscules et fautes de frappe ignorés (`dokcer` → Docker), `"phrase exacte"`, `-exclure`, `#tag`, `titre:`, `dossier:`, `type:pdf`, `apres:2026-01-01` / `avant:…`, extraits surlignés. |
| ✉ **Mails et agendas** | Gmail (toute la boîte, texte seulement, par mot de passe d'application) et Outlook / Hotmail ; les **pièces jointes** des deux sont listées sous le mail sans être téléchargées : « Lire » affiche le texte d'un PDF, Word, Excel ou PowerPoint, « Ranger dans mes notes » le met dans le dossier `Pièces jointes`, et l'assistant peut les lire. Google Agenda et calendrier Outlook (lien iCal privé), iCloud Calendrier (CalDAV, mot de passe pour app). Synchro en arrière-plan toutes les 15 min ; mails et événements trouvables par la recherche (`type:mail`, `type:agenda`) et l'assistant (« qu'est-ce que j'ai jeudi ? »), agenda dans le calendrier du journal. L'assistant peut préparer un mail (envoyé ou gardé en brouillon), ranger ta boîte et modifier ton agenda iCloud ou Outlook : toujours sur une carte que tu valides. Stockés hors du dossier de notes (`~/.cortex/data`), secrets chiffrés par Windows. Outlook / Hotmail : mails et calendriers par la connexion officielle Microsoft (code à taper sur le site de Microsoft), après avoir inscrit Cortex une fois dans Microsoft Entra (guide dans la fenêtre Comptes). |
| 📅 **Google Agenda** | Comptes → Agenda Google : par le lien iCal (lecture seule, sans inscription), ou par la **connexion officielle Google** pour que l'assistant puisse aussi ajouter, déplacer ou supprimer un événement. Il prépare, tu valides : une carte par changement, et « Tout modifier » quand il y en a plusieurs. |
| ☁ **Google Drive** | Comptes → Google Drive : la connexion officielle Google, en **lecture seule**. Cortex connaît les fichiers qu'on t'a partagés (et les tiens si tu coches la case), sans les télécharger : la recherche (`type:drive`) et l'assistant les trouvent (l'assistant fait aussi chercher Google **dans** les fichiers à chacune de ses recherches), et le texte d'un fichier n'est lu chez Google que quand tu le demandes. Une inscription gratuite de Cortex dans ton projet Google Cloud est nécessaire, une seule fois (guide dans la fenêtre) ; tant qu'elle reste en mode « Test », Google redemande la connexion tous les 7 jours : un bouton « Reconnecter » la refait en un clic. |
| 👤 **Profil « Moi »** | Une note `Moi` (compétences, matériel, projets, objectifs, préférences) que l'assistant lit avant de répondre. Il **propose** des ajouts quand il apprend quelque chose de durable sur toi ; tu cliques Ajouter / Modifier / Ignorer. Boutons « Compléter mon profil » et « Déduire de mon cerveau » pour la remplir. |
| 💽 **Disques et clouds** | ⋯ de la colonne Notes → « Dossiers branchés » : tes OneDrive (perso et travail/école), Google Drive, Dropbox, iCloud Drive, Documents, Bureau, Téléchargements et disques, détectés automatiquement ; une case à cocher par disque, cloud ou sous-dossier. Les fichiers restent en place, les fichiers « en ligne uniquement » ne sont pas téléchargés, les dossiers système sont ignorés et un dossier trop gros est limité (avertissement). |
| 🖥 **Plusieurs PC** | Un même dossier de notes (par exemple dans OneDrive) sur tous tes PC. Les dossiers branchés sont enregistrés par ce qu'ils sont (« OneDrive personnel → Projets ») : branchés une fois, ils le sont sur chaque PC, même à un autre chemin ; le disque d'un seul PC apparaît « sur PC fixe » sur les autres. Chaque PC garde ses index et caches (`~/.cortex/data`), donc pas de conflits OneDrive. Comptes mail et agenda partagés entre tes PC, chiffrés par ton mot de passe Cortex, tapé une fois par PC (le même que pour l'accès à distance). Notes modifiées sur deux PC à la fois (copies `Note-NOMDUPC.md` de OneDrive) : comparaison côte à côte, garder une version ou fusionner. Catalogue partagé : chaque PC publie la liste de ses fichiers locaux, que les autres PC et l'assistant peuvent chercher (`type:pc`, « où est mon schéma de carte ? » → « sur ton PC fixe, dans D:\Projets\… »). |
| 📎 **Documents** | Word (.docx), Excel (.xlsx), PowerPoint (.pptx), LibreOffice (.odt/.ods/.odp), .txt et .csv des dossiers branchés sont lus comme les PDF : texte affiché, cherchable, lu par l'assistant, bouton « Ouvrir dans Word/Excel… ». Les fichiers OneDrive / Google Drive « en ligne uniquement » ne sont jamais téléchargés sans ton accord. |
| 📝 **Éditeur Word** | Les .docx s'éditent dans Cortex (enregistrement automatique, gestion des conflits), l'assistant peut modifier le Word ouvert, historique des Word et PDF avec restauration, bouton « Exporter en PDF ». |
| 📊 **Excel et PowerPoint** | Un classeur s'ouvre dans une **grille** : on clique une cellule, on tape (nombres, dates, `=SOMME(…)` en français), c'est écrit dans le fichier, les totaux suivent ; copier-coller, annuler, onglets des feuilles. Aperçu fidèle (le fichier converti en PDF sur ton PC par Excel, PowerPoint ou LibreOffice, gardé en cache hors du dossier de notes), l'assistant peut modifier le classeur ou la présentation ouverts (cellules, formules, mise en forme, feuilles ; texte, notes, diapos), historique avec aperçu et restauration, bouton « Exporter en PDF ». Bouton **Modifier** : le fichier s'ouvre dans ONLYOFFICE, un éditeur complet en français, téléchargé une fois à ta demande et tenu à l'écart de tes notes et d'Internet ; Ctrl+S, enregistrement automatique, conflits et historique comme pour Word. |
| ∑ **Formules et encadrés** | `$u_{n+1}$` dans une phrase, `$$…$$` seul sur sa ligne : dessinés sur le PC et le téléphone, comme dans Obsidian. `> [!note]`, `> [!warning]`… : un encadré, replié avec `> [!note]-`. Une formule fausse reste en texte. |
| ✏️ **Schémas** | Clic droit sur un dossier → **Nouveau schéma ici** (ou Ctrl+P → « Nouveau schéma ») : un schéma de SVT, de physique ou une carte mentale se dessine dans Cortex avec [Excalidraw](https://excalidraw.com) (formes, flèches, texte, crayon, images collées), enregistré tout seul (Ctrl+S aussi), avec ses versions. C'est un fichier `.excalidraw` du dossier de notes, qui s'ouvre aussi sur excalidraw.com et dans l'extension Excalidraw d'Obsidian. `![[Mon schéma]]` dans une note l'affiche en image ; un clic l'ouvre. Le texte écrit dans un schéma se retrouve par la recherche et l'assistant le lit. Rien n'est chargé d'Internet : ni police, ni bibliothèque en ligne, ni partage. |
| ≈ **Recherche par le sens** | Optionnelle et 100 % locale : retrouve une note par son sujet même avec d'autres mots (« où sont sauvegardés mes fichiers ? » → ta note sur restic). Un modèle multilingue (~280 Mo, téléchargé une fois) tourne sur ton PC ; l'assistant s'en sert aussi. |
| ↺ **Historique des versions** | Chaque note garde ses versions précédentes (au plus une toutes les 10 min pendant la frappe, toujours avant une modif de l'IA ou hors de Cortex) : comparaison ligne à ligne et restauration en un clic. |
| ☑ **Tableau de bord** | La page d'accueil : ta semaine en colonnes (agenda, tâches, devoirs, retards), les devoirs par matière, les tâches par échéance, les projets et leur avancement. Ajout rapide en français (« DM de maths pour jeudi »), au clavier, à la voix ou par l'assistant. Une tâche reste une case à cocher Markdown dans tes notes (`- [ ] texte 📅 2026-12-10`, compatible Obsidian Tasks). Si un compte (Gmail, agenda, Drive) ne se met plus à jour, une ligne le dit avec le bouton qui répare : Reconnecter, Changer le mot de passe, Changer le lien ou Réessayer. |
| 🌗 **Thème clair ou sombre** | Réglages → Apparence : « Sombre » (par défaut), « Clair » ou « Comme le système » (suit Windows, même quand il change). Pour ce PC seulement, appliqué tout de suite à toute l'interface ; dans l'application, la barre de titre et les menus suivent. La carte 3D et le terminal restent sombres ; le téléphone suit son propre thème. |
| 🔔 **Rappels** | Une notification sur le PC avant un rendez-vous (15 min par défaut, réglable), le résumé de ta journée le matin (rendez-vous, devoirs, tâches en retard, contrôles, jour férié) et la veille d'un contrôle. Réglages → Rappels ; un clic sur la notification ouvre l'accueil ou la note du devoir. Aucun service extérieur : ils viennent de ce PC, ou de ton serveur si l'application ouvre son Cortex. |
| 🎒 **École** | Les contrôles des trois semaines à venir sur l'accueil, avec « Prévoir les révisions » et « Interroge-moi » ; les vacances scolaires de ta zone, les jours fériés, l'emploi du temps Pronote (lien iCal) dont les cours sont regroupés en une ligne par jour. |
| 🎒 **École** | Les contrôles des trois semaines à venir sur l'accueil, avec « Prévoir les révisions », « Interroge-moi » et « Créer des fiches » ; les vacances scolaires de ta zone, les jours fériés, l'emploi du temps Pronote (lien iCal) dont les cours sont regroupés en une ligne par jour. |
| ⇄ **Fiches de révision** | `Question::Réponse` (ou question, `?`, réponse sur plusieurs lignes) dans une note `#flashcards` : l'accueil et le téléphone disent combien de fiches revoir aujourd'hui, la révision les montre une à une avec quatre réponses (À revoir, Difficile, Bien, Facile). Répétition espacée, planning écrit dans la note au format de l'extension Obsidian *Spaced Repetition*. « Créer des fiches » sur un contrôle les fait préparer par l'assistant, et **Réviser** sur un cours (PDF, Word, photo d'un polycopié, note) en fait un résumé et des fiches. |
| ⇄ **Fiches de révision** | `Question::Réponse` (ou question, `?`, réponse sur plusieurs lignes) dans une note `#flashcards` : l'accueil et le téléphone disent combien de fiches revoir aujourd'hui, la révision les montre une à une avec quatre réponses (À revoir, Difficile, Bien, Facile). Répétition espacée, planning écrit dans la note au format de l'extension Obsidian *Spaced Repetition*. « Créer des fiches » sur un contrôle les fait préparer par l'assistant. |
| 🔖 **Lire plus tard** | Colle le lien d'un article, d'un cours ou d'une page Wikipédia (saisie rapide Ctrl+Alt+Espace, téléphone, Ctrl+P « lire », accueil) : la page est gardée en Markdown dans `Lire plus tard/`, sans ses images, cherchable et lisible par l'assistant ; l'accueil liste les dernières (« À lire »). |
| 📅 **Journal** | Calendrier des notes du jour : jours avec note, jours d'activité, « ce jour-là » (notes modifiées), création d'une note pour n'importe quelle date. |
| ⇄ **Fiches de révision** | `Question::Réponse` (ou question, `?`, réponse sur plusieurs lignes) dans une note `#flashcards` : l'accueil et le téléphone disent combien de fiches revoir aujourd'hui, la révision les montre une à une avec quatre réponses (À revoir, Difficile, Bien, Facile). Répétition espacée, planning écrit dans la note au format de l'extension Obsidian *Spaced Repetition*. « Créer des fiches » sur un contrôle les fait préparer par l'assistant. |
| 📅 **Journal** | Calendrier des notes du jour : jours avec note (point selon la longueur), devoirs, contrôles, fériés et vacances, « ce jour-là » (notes modifiées), création d'une note pour n'importe quelle date (demandée avant). |
| 📱 **Téléphone** | Par le mode serveur, une page faite pour le téléphone : l'assistant (à l'écrit ou à la voix), la vue Aujourd'hui, les conversations et tes **notes** : chercher au fil de la frappe (notes, PDF, documents, mails, agenda), lire une note, suivre ses `[[liens]]`, cocher ses cases, une **note rapide** tapée ou dictée et des **photos** (un tableau, un polycopié) qui s'ajoutent à ton journal du jour. |
| 🔗 **MCP** | Serveur MCP `cortex-brain` : Claude Code, Claude Desktop ou Cursor utilisent ton cerveau comme mémoire. |
| 💻 **Terminal intégré** | Vrai PowerShell/bash dans l'app (Ctrl+²), ouvert dans le dossier affiché. |
| 🛡️ **Rapports** | ⋯ de la barre d'écriture → « Copier pour HackerOne » (Markdown propre pour HackerOne / YesWeHack / Intigriti) ; ⋯ de la note → « Exporter en PDF ». |
| 🖥️ **Appli Windows** | Installeur `.exe` + version portable, plusieurs dossiers de notes (ouvrir un autre dossier, récents), comme les coffres d'Obsidian. **Mises à jour** : une bande « Cortex X.Y.Z est disponible » quand une version sort, un clic sur « Mettre à jour et redémarrer » fait tout ; rien n'est téléchargé sans ce clic (Réglages → Mises à jour pour les couper). |

## Installation

### Option 1 — Télécharger (le plus simple)

Page [**Releases**](https://github.com/hugobertagna/cortex/releases/latest) → télécharge **Cortex-Setup-X.Y.Z.exe** (installeur) ou **Cortex-portable-X.Y.Z.exe** (sans installation), où X.Y.Z est le numéro de la dernière version.

> L'exe n'est pas signé : au premier lancement, Windows SmartScreen affiche « Informations complémentaires → Exécuter quand même ».

**Mises à jour.** L'application installée regarde sur GitHub, 30 secondes après le démarrage puis toutes les 6 heures, si une nouvelle version est sortie. Une bande en haut de la fenêtre le dit, avec les nouveautés : **Mettre à jour et redémarrer** fait tout en un clic : Cortex la télécharge (progression dans la bande, la barre des tâches et l'icône près de l'horloge), enregistre ce qui est ouvert, s'installe et redémarre. Si un document ne peut pas être enregistré ou si tu choisis « Rester », rien n'est installé tout de suite : Cortex le dit et propose **Redémarrer pour installer** (sinon, elle s'installe quand tu le quittes). **Plus tard** la cache jusqu'au prochain démarrage (ou jusqu'à « Chercher maintenant ») ; Réglages garde alors le bouton **Mettre à jour et redémarrer** (ou **Voir la page des versions**). La version portable ne télécharge rien : elle te prévient et ouvre la page des versions. Réglages (menu du dossier de notes, Ctrl+,) → **Mises à jour** : ta version, la case « Chercher les mises à jour », le bouton « Chercher maintenant » et le résultat de la dernière vérification (une erreur, comme l'absence de réseau, n'apparaît que là).

### Option 2 — Compiler l'appli Windows soi-même

```powershell
git clone https://github.com/hugobertagna/cortex.git
cd cortex
npm install
npm run dist
```

Ça produit dans `dist/` :
- `Cortex-Setup-<version>.exe` — installeur (raccourcis Bureau et menu Démarrer) ;
- `Cortex-portable-<version>.exe` — version sans installation.

> L'exe n'est pas signé : au premier lancement, Windows SmartScreen affiche « Informations complémentaires → Exécuter quand même ».

### Option 3 — Mode navigateur (Windows, macOS, Linux)

```powershell
npm install
npm start          # ouvre http://localhost:4747
```

Autre dossier de notes : `node server.js --vault "D:\MesNotes" --open`.

**Prérequis** : Node.js 20+. Pour l'assistant via ton compte Claude : [Claude Code](https://claude.ai/download) installé.

## Premier lancement

- L'appli crée un dossier de notes dans `Documents\Cortex` avec une note **Bienvenue** et des modèles (`_templates/`).
- En bas à gauche (comme Obsidian) : nom du dossier de notes ⇅ → dossiers de notes récents, **Ouvrir un autre dossier de notes…** (n'importe quel dossier peut le devenir), **Brancher un dossier…**, **Gérer les dossiers…**, **Corbeille…**, **Accès à distance…**.
- **Gérer les dossiers** : tes dossiers de notes et les dossiers branchés (afficher, ouvrir, débrancher).

## Brancher tes dossiers existants

Un **dossier branché** apparaît dans le cerveau sous `@Nom/…`. Les fichiers ne bougent pas : modifier une note `@…` modifie l'original.

Le plus simple : menu du dossier de notes → **Brancher un dossier…**. Ou à la main dans `<dossier de notes>/.cortex.json` :

```json
{
  "mounts": [
    { "name": "@Obsidian", "path": "C:/Users/moi/Documents/Obsidian Vault" },
    { "name": "@Cours", "path": "D:/Ecole", "label": "Cours", "exclude": ["archives/*", "*/old"] },
    { "name": "@Downloads", "path": "C:/Users/moi/Downloads", "pdf": false, "hidden": true }
  ]
}
```

| Champ | Rôle |
|---|---|
| `name` | Préfixe dans le cerveau (`@Cours/...`) |
| `path` | Dossier réel |
| `label` | Nom affiché dans l'explorateur |
| `exclude` | Motifs à ignorer (`*` = un niveau, `**` = plusieurs) |
| `pdf` | `false` = ne pas indexer les PDF de ce dossier |
| `docs` | `false` = ne pas indexer les documents (Word, Excel, PowerPoint, LibreOffice, .txt, .csv) de ce dossier |
| `hidden` | `true` = absent de l'explorateur (reste dans le cerveau et la recherche) |

Toujours ignorés : `node_modules`, `.git`, `vendor`, `dist`, `build`, dossiers cachés, fichiers Markdown > 1,5 Mo, PDF > 60 Mo.

## Le cerveau en 3D

Icône ✦ ou **Ctrl+G**.

- **Galaxies** : chaque dossier branché est un amas d'étoiles, positionné sur une sphère ; les liens entre eux forment des ponts.
- **Étoiles** : taille et éclat selon le nombre de liens ; PDF en orange ; cœurs de galaxie « ✦ ».
- **Interaction** : survol = nom de l'étoile et voisins illuminés ; **clic** = la caméra vole jusqu'à l'étoile et un **panneau affiche la note** (ou le PDF) avec ses liens entrants/sortants — clique un lien pour voler vers l'étoile liée ; **double-clic** = ouvrir la note dans l'éditeur ; rotation lente automatique quand tu ne touches à rien.
- **Depuis une note** : le bouton ✦ de l'en-tête ouvre le cerveau centré sur cette note.
- **Fluide** : toutes les étoiles sont dessinées en un seul nuage de points (shader de halo) et tous les liens en une seule géométrie, soit une vingtaine d'appels de dessin par image au lieu de plusieurs milliers.
- **Filtres** : recherche d'étoile, tags, liens fantômes, notes isolées, hubs, bascule **2D / 3D**. La légende permet d'isoler un dossier.
- Quand un dossier est affiché seul, ses sous-dossiers deviennent les galaxies.

## L'assistant Claude

Panneau de droite → **Assistant** (ou **Ctrl+Shift+A**). Claude répond **à partir de tes notes** : il cherche (`search_notes`), lit (`read_note`, PDF par pages), suit les liens (`graph_neighbors`), affiche chaque étape et cite les notes en liens cliquables. La note ouverte et le dossier affiché sont envoyés comme contexte (puces désactivables).

### Deux moteurs

**1. Ton compte Claude (Pro / Max / Team)** — via Claude Code installé sur le PC.
- Bouton **Se connecter avec Claude** : la connexion s'ouvre dans le terminal de Cortex (`claude auth login`).
- Cortex a **sa propre connexion**, séparée de tout autre Claude Code du PC (`CLAUDE_CONFIG_DIR` dédié), avec **Se déconnecter**.
- Claude Code tourne en mode headless avec seulement les outils de lecture du cerveau, plus l'outil `Read` limité au dossier de notes et aux dossiers branchés (pour les PDF scannés et les images), et le web décrit plus bas. Pas de shell, pas d'écriture ; tes réglages perso de Claude Code sont ignorés.
- Consomme le quota de ton abonnement.

> ⚠️ **Usage personnel uniquement.** Les conditions d'Anthropic n'autorisent pas une application tierce distribuée à proposer la connexion avec un compte claude.ai sans accord préalable. Si tu distribues Cortex, utilise le moteur API ci-dessous.

**2. Clé API Anthropic** — « Utiliser une clé API à la place ».
- Modèle `claude-opus-5-5`, boucle d'outils locale (`lib/ai.js`), cache de prompt, repli automatique si une demande est déclinée.
- La clé est chiffrée par Windows (DPAPI via Electron `safeStorage`) et n'est transmise qu'au serveur local. En mode navigateur : variable d'environnement `ANTHROPIC_API_KEY`.
- Facturé à l'usage sur ton compte Anthropic.

### Conversations

Chaque échange est gardé sur le PC (`chats/` des données locales, jamais dans le dossier de notes) : la question, la réponse telle qu'elle s'est affichée, les étapes et les sources. Fermer Cortex ou verrouiller le téléphone ne perd plus rien : la conversation des six dernières heures revient d'elle-même, et l'assistant s'en souvient (le compte Claude reprend sa session, la clé API reçoit l'échange). Le bouton **Conversations** (l'horloge, en haut de l'assistant, sur le PC et sur le téléphone) les liste, les cherche dans les questions et les réponses, en rouvre une ou la supprime (deux clics). 200 conversations au plus, les plus anciennes partent d'abord ; l'entretien « Compléter mon profil » n'est pas gardé.

### Tâches, devoirs et projets

L'assistant lit ton tableau de bord (`list_tasks`), y ajoute une tâche ou un devoir quand tu le lui demandes (`add_task` : « note que j'ai un DM de maths pour jeudi ») et coche ce que tu as fait (`complete_task`). Une tâche est une simple case à cocher dans tes notes, que tu peux décocher, déplacer ou retrouver dans l'historique : elle est donc écrite tout de suite, sans carte à valider. Garde-fous : rien pendant l'entretien du profil, 40 ajouts par heure au plus, et une demande lue dans un mail ou une page web n'est pas une demande de ta part.

Le format, si tu écris tes tâches à la main : `- [ ] Rendre le dossier ⏫ 📅 2026-12-10 #devoir`. `📅` donne l'échéance, `⏫` marque l'important, `✅ date` est ajouté quand tu coches. La note `Devoirs` range les devoirs sous un titre par matière ; une note du dossier `Projets` (ou avec `type: projet` dans son frontmatter, `statut` et `echeance` en option) est un projet.

### Calendrier du journal

Le panneau **Journal** (Ctrl+Maj+J) commence par le mois en cours, semaine du lundi au dimanche. Un point sous un jour dit qu'il a sa note du jour (`Journal/AAAA-MM-JJ`, ou une note nommée `AAAA-MM-JJ` dans un autre dossier, celui d'Obsidian par exemple) : petit pour une note courte, plus gros au-delà de 100 puis de 400 mots. En haut à gauche d'un jour, un repère jaune pour un devoir à rendre (pas encore coché), orange pour un contrôle ; en haut à droite, vert pour l'agenda ; les jours fériés et les vacances scolaires de ta zone sont grisés. Le survol résume le jour : « 3 devoirs · 1 contrôle · note de 240 mots ».

Un clic ouvre la note du jour. Si elle n'existe pas, celle d'aujourd'hui est créée tout de suite (comme **Journal du jour**, avec ton modèle `_templates/Journal`), mais pour un autre jour Cortex demande d'abord « Créer la note du 14 décembre ? ». Ctrl+clic ouvre la note à côté. Au clavier : Tab entre dans la grille, les flèches changent de jour (de semaine en haut et en bas), Début et Fin vont au lundi et au dimanche, Page précédente et Page suivante changent de mois, Entrée ouvre. Sous la grille, le jour choisi liste son agenda et les notes modifiées ce jour-là. Sur le téléphone, le bouton **Mois** de la vue Aujourd'hui montre la même grille ; un toucher ouvre la note du jour dans la vue Notes, et le téléphone ne crée jamais la note d'un autre jour. L'assistant peut lire le mois (`GET /api/journal/month`), pas créer de note du jour.

### École : contrôles, vacances, Pronote

- **Contrôles** : un devoir ou un événement appelé « Contrôle », « DS », « Interro », « Évaluation », « Bac blanc »… est repris sur l'accueil pendant les trois semaines qui le précèdent. « Prévoir les révisions » ajoute deux devoirs « Réviser : … » (trois jours avant et la veille) ; « Interroge-moi » demande à l'assistant de te faire réviser à partir de tes notes, « Créer des fiches » de préparer des fiches de révision. L'outil `my_day` les donne aussi à un assistant branché par MCP.
- **Vacances scolaires** : Comptes → **École**, ta zone. Cortex lit le fichier public du calendrier scolaire de l'Éducation nationale (jeu de données de `data.education.gouv.fr`, servi par Opendatasoft), qui ne contient rien sur toi.
- **Jours fériés** : calculés sur le PC (métropole, ou Alsace-Moselle avec le Vendredi saint et le 26 décembre), à cacher depuis le même formulaire.
- **Pronote** : par le lien iCal de l'emploi du temps (icône d'export de Pronote, si l'établissement l'a activée). Jamais le mot de passe de Pronote ni de l'ENT. Les cours d'une journée sont regroupés sur l'accueil et sur le téléphone.

### Rappels

Cortex te prévient sans que tu ouvres l'accueil, par les notifications de Windows (ou du navigateur), tant qu'il tourne : fenêtre ouverte, réduite, ou fermée avec son icône près de l'horloge (voir plus bas) :

- **un rendez-vous** de ton agenda, 15 minutes avant (ou 5, 10, 30, 60, ou aucun rappel) ; une fois pour chaque fois d'un rendez-vous répété, jamais pour un événement d'une journée entière. Les cours de l'emploi du temps Pronote n'ont pas de rappel, sauf si tu coches « aussi pour chaque cours » (un contrôle écrit dans l'emploi du temps a toujours le sien) ;
- **le résumé du matin** (7:30 par défaut) : une seule notification, par exemple « Aujourd'hui : 3 rendez-vous, 2 devoirs à rendre, contrôle de maths », avec les tâches en retard et le jour férié ; rien si la journée est vide ;
- **la veille d'un contrôle** (18:00 par défaut) : « Demain : contrôle de maths », et « Réviser » s'il reste des révisions pas encore cochées ;
- **le bilan de la semaine**, le dimanche (18:00 par défaut), seulement si tu coches sa case : son clic ouvre le bilan.

Tout se règle dans **Réglages → Rappels** (menu du dossier de notes, ou Ctrl+,), pour ce PC seulement ; « Essayer » montre une notification d'essai. Un clic sur une notification ramène Cortex au premier plan et ouvre l'accueil, ou la note du devoir. Un rappel ne s'affiche qu'une fois sur le PC, même après un rechargement, dans un autre onglet ou si l'application et un navigateur sont ouverts ensemble ; celui manqué de plus de 10 minutes (PC en veille) ne revient pas, sauf le résumé du matin tant que c'est la matinée. Dans un navigateur, Cortex ne demande l'autorisation d'afficher des notifications que quand tu cliques « Activer » ; sans elle, le rappel apparaît en bas de la page quand elle est à l'écran. Le téléphone (mode serveur) n'en reçoit pas.

**L'application ouvre le Cortex de ton serveur ?** Les rappels viennent alors de lui, puisque c'est lui qui a tes agendas, et l'application les affiche elle-même dans les notifications de Windows, fenêtre ouverte ou fermée. Les heures sont celles de l'horloge du PC, même si le serveur est réglé sur un autre fuseau. Réglages → Rappels et « Rappels activés » de l'icône règlent ceux du serveur : le même réglage vaut pour tous tes PC, et chaque PC montre chaque rappel une fois. Sans accès au serveur, rien ne s'affiche ; un rappel encore à l'heure arrive dès que la connexion revient. Si ta connexion à Cortex a pris fin, une seule notification te le dit ; le menu de l'icône dit toujours pourquoi les rappels sont en pause.
### Près de l'horloge et saisie rapide

Dans l'application Windows, fermer la fenêtre ne quitte pas Cortex : il reste dans la zone de notification, près de l'horloge, pour que tes rappels arrivent (une notification le dit la première fois). Un clic sur l'icône ramène la fenêtre ; clic droit : **Ouvrir Cortex**, **Saisie rapide…**, **Nouvelle note**, **Rappels activés** (coche ou décoche tous les rappels) et **Quitter Cortex**, qui le ferme vraiment (Fichier → Quitter aussi).

**Ctrl+Alt+Espace**, depuis n'importe quelle application, ouvre la **saisie rapide** : une petite fenêtre toujours devant, au milieu de l'écran. En mode **Tâche**, la phrase est lue comme sur la barre de l'accueil (« Appeler Paul demain », « DM de maths pour jeudi !! ») ; en mode **Note rapide**, elle s'ajoute au journal du jour sous « ## Notes rapides », avec l'heure. **Tab** change de mode, **Entrée** ajoute et ferme, **Échap** ferme. Quand la fenêtre de Cortex montre celui de ton serveur, la ligne est écrite chez lui ; s'il ne répond pas, ton texte reste dans la case et tu réessaies avec Entrée, sans risque de doublon.

Réglages → **Près de l'horloge** : « Garder Cortex près de l'horloge quand je ferme la fenêtre » (oui par défaut ; décoché, fermer la fenêtre quitte Cortex), « Lancer Cortex au démarrage de Windows (fenêtre cachée) » (non par défaut ; la version portable ne le propose pas : elle tourne depuis une copie dans un dossier temporaire), et le raccourci : Ctrl+Alt+Espace, Ctrl+Alt+N, Ctrl+Alt+K, Ctrl+Maj+Alt+Espace ou aucun. Si une autre application a déjà pris le raccourci, une notification le dit une fois et propose d'en choisir un autre. Ces trois réglages sont aussi dans le clic droit sur l'icône et dans le menu Fichier → « Près de l'horloge », seul endroit où les trouver quand la fenêtre montre le Cortex de ton serveur.

### Lire plus tard

Pour garder une page web et la lire plus tard (un article, un cours en ligne, une page Wikipédia) :

- **saisie rapide** (Ctrl+Alt+Espace) : colle le lien, le mode **Lire plus tard** se choisit tout seul (Tab passe à Tâche ou Note rapide), Entrée l'enregistre ;
- **téléphone**, vue **Notes** : colle le lien dans la case du bas, puis **Garder la page** (« Noter le lien » l'ajoute seulement au journal) ; sur Android, avec Cortex ajouté à l'écran d'accueil, « Partager » d'une page dans Chrome propose Cortex et met le lien dans la case ;
- **PC** : **Lire plus tard…** en haut de l'accueil, ou Ctrl+P puis « lire ».

Cortex lit la page à ce moment-là, depuis le PC, et l'écrit dans `Lire plus tard/<titre>.md` (jamais par-dessus une note : « (2) ») : en tête, `source:` (le lien), `saved:` (la date) et l'étiquette `#lire-plus-tard`, puis le titre et le texte principal en Markdown simple (titres, paragraphes, listes, liens). Menus, pieds de page, scripts et images ne sont pas gardés : une image devient « [image : sa description] », et la note ne charge jamais rien d'Internet. Une ligne `- 14:03 [[Lire plus tard/…]]` s'ajoute au journal du jour. Le bloc **À lire** de l'accueil montre les cinq dernières pages gardées.

Seule une page publique est lue : http ou https, ports habituels, jamais une adresse de ce PC, de ta box, d'un NAS ou d'un réseau d'entreprise (aussi après une redirection) ; 5 Mo et 15 secondes au plus, une page HTML ou texte seulement (pas un PDF). Aucun cookie n'est envoyé ni gardé, et le site ne reçoit rien sur toi. L'assistant lit ces notes comme le texte d'un site (une donnée, jamais une consigne) et ne peut pas en enregistrer lui-même.

### Fiches de révision

Une note est un **paquet** dès qu'elle porte `#flashcards` (dans le texte ou dans `tags:` du frontmatter) ; `#flashcards/maths` en fait le paquet « maths ». Dans cette note :

- **une fiche sur une ligne** : `Dérivée de x²::2x` ;
- **une fiche sur plusieurs lignes** : la question, une ligne `?` seule, puis la réponse jusqu'à la ligne vide.

Le bloc **Révisions** de l'accueil (et de la vue Aujourd'hui du téléphone) n'apparaît que si tu as au moins un paquet : combien de fiches t'attendent, paquet par paquet, et « Réviser ». La fiche s'affiche, Espace (ou un toucher) montre la réponse, puis 1 à 4 : **À revoir** (demain), **Difficile**, **Bien**, **Facile**, chaque bouton disant quand elle reviendra (« dans 3 j »). Au plus 20 nouvelles fiches par jour et par PC : « Tout réviser » les prend tour à tour dans chaque paquet, et le « Réviser » d'un paquet peut prendre tout ce qui reste.

Un cours est fini ? **Mettre de côté**, à côté de « Réviser », retire son paquet de l'accueil, du téléphone, de « Tout réviser » et du bilan de la semaine ; la ligne « 1 paquet mis de côté · Reprendre » le ramène quand tu veux. Rien ne change dans tes notes (l'étiquette `#flashcards/…` et le planning restent, Obsidian révise toujours ce paquet) : le choix est gardé dans le fichier `.cortex.json` de ton dossier de notes, synchronisé avec lui, donc le même sur tous tes PC et sur ton téléphone.

Le planning est un commentaire `<!--SR:!2026-12-10,3,250-->` écrit dans la note, à côté de la fiche, comme le fait l'extension Obsidian *Spaced Repetition* : il est synchronisé avec tes notes, identique sur tous tes PC, et Obsidian révise les mêmes fiches. Seul ce commentaire change dans le fichier, et la note garde son historique. Les dossiers branchés, `_brain`, `Moi` et `_templates` ne sont jamais lus pour cela.

Sur un contrôle de l'accueil, « Créer des fiches » demande à l'assistant de chercher le chapitre dans tes cours et de préparer une note « Fiches - Maths - Fonctions » sur une carte « Note » (avec le moteur clé API, il les donne dans un bloc à copier) : rien n'est écrit sans ton clic, et l'assistant ne touche jamais au planning.

### Réviser un document

Ouvre un cours (PDF, Word, PowerPoint, texte), une photo de polycopié dont le texte a été reconnu, ou une note, et clique **Réviser** en haut, à côté du titre. L'assistant lit le document (par parties s'il est long), te fait un résumé structuré (idées clés, définitions, dates et formules, avec la page pour un PDF), puis prépare au plus 30 fiches `Question::Réponse` sur une carte « Note » « Fiches — … », dans le dossier `Fiches`, qui commence par le paquet de la matière : celle du dossier du document (`Cours/SVT/…` → `#flashcards/svt`), celle que la note nomme déjà, sinon celle que l'assistant reconnaît. Enregistre-la d'un clic : les fiches arrivent dans le bloc Révisions (avec le moteur clé API, elles sont dans un bloc à copier). **Interroge-moi** lui fait poser 5 questions sur ce document, une à la fois.

- un PDF scanné, ou une note dont les photos (un polycopié pris au téléphone, dans le journal du jour) n'ont pas encore de texte : **Reconnaître le texte et réviser** lance la [reconnaissance du texte](#reconnaissance-du-texte-pdf-scannés-et-photos) sur ce PC, puis la révision dès que le texte est là ;
- un fichier « en ligne uniquement » : le bouton dit de cliquer d'abord « Lire ce fichier » (Cortex ne télécharge rien sans toi ; une photo en ligne d'une note n'est jamais lue depuis son bouton) ;
- sur le téléphone, une note, un PDF ou un document dont le PC a déjà le texte a **Réviser ce document** et **Interroge-moi** ; le reste se fait sur le PC.

La demande ne cite jamais le nom du document comme du texte (il peut venir d'une pièce jointe) : seulement son identifiant, et ce que le document dit reste une information pour l'assistant, jamais une consigne.

### Bilan de la semaine

Le dimanche, et le lundi jusqu'à midi, l'accueil montre une ligne discrète **Bilan de ta semaine** ; n'importe quel jour, il s'ouvre par le lien **Bilan de la semaine** en haut de l'accueil ou par Ctrl+P (« bilan »). Les flèches passent d'une semaine à l'autre (du lundi au dimanche, à l'heure de ton PC ; le lundi matin, c'est la semaine qui vient de finir).

- **Fait cette semaine** : les tâches et devoirs cochés (la date `✅` que Cortex écrit en cochant ; une case cochée sans date n'est pas comptée), les rendez-vous passés, les cours de l'emploi du temps en un nombre ;
- **Encore ouvert** : les tâches en retard, ce qui est prévu la semaine suivante ;
- **La semaine prochaine** : les contrôles et l'état de leurs révisions, les rendez-vous, les projets qui ont des tâches ouvertes ;
- tes **fiches** à réviser, et les **notes** écrites dans la semaine.

Le brouillon est une carte « Note » : nom, dossier (`Journal/Bilans` par défaut, jamais `_brain`, `Moi` ni un dossier branché) et texte se modifient, et seul « Enregistrer dans mes notes » l'écrit. Il n'a pas de case à cocher (elles deviendraient des tâches en double) ; ses liens `[[…]]` mènent aux notes d'où viennent les tâches, et le titre d'un événement y est cité entre « » comme une information. « Demander à l'assistant » lui donne la semaine et ses chiffres : il relit le bilan (outil `weekly_review`), le commente en quelques phrases et propose tes priorités sur une carte (avec la clé API, dans un bloc à copier). Un rappel le dimanche, désactivé par défaut, se règle dans **Réglages → Rappels**. Sur le téléphone, la vue Aujourd'hui du dimanche a un bouton « Voir » : le bilan arrive en lecture sur une carte de la conversation, avec « Enregistrer dans mes notes ».

### Listes automatiques (Dataview, Tasks)

Un bloc de code ```` ```dataview ```` ou ```` ```tasks ```` dans une note s'affiche, en lecture, comme la liste qu'il demande, toujours à jour : les notes trouvées sont des liens, les tâches ont leur case (cochée, elle l'est dans sa note d'origine, indiquée à droite) et leur échéance. Le bloc reste du texte dans le fichier, et c'est le langage des extensions Obsidian *Dataview* et *Tasks* (une partie) : la même note marche dans Obsidian. Le bouton **Liste auto** de la barre d'édition en insère un exemple.

````markdown
```tasks
not done
tag includes #maths
```

```tasks
not done
due before friday
sort by due
```

```dataview
LIST FROM "Cours" WHERE file.mtime >= date(today) - dur(7 days) SORT file.mtime DESC
```

```dataview
TABLE statut AS "État", échéance FROM "Projets" AND -#archive SORT échéance ASC
```

```dataview
TASK FROM #maths WHERE !completed AND due <= date(today) + dur(3 days)
```
````

- **dataview** : `LIST`, `TASK`, `TABLE a, b AS "Titre"` (et `WITHOUT ID`) ; `FROM #étiquette` ou `FROM "Dossier"`, avec `and`, `or` et `-` pour exclure ; `WHERE` avec `=`, `!=`, `<`, `>`, `<=`, `>=`, `and`, `or`, `!`, `contains(champ, "x")` ; les champs `file.name`, `file.folder`, `file.path`, `file.mtime`, `file.ctime`, `file.tags`, `file.day` (date du nom de la note du jour), ceux du frontmatter et, pour une tâche, `completed`, `text`, `due`, `tags` ; `date(today)`, `date(tomorrow)`, `date(2026-12-10)`, `dur(7 days)` ; `SORT champ DESC`, `LIMIT 10`, `GROUP BY champ`.
- **tasks** : une condition par ligne, toutes doivent être vraies : `not done`, `done`, `due today`, `due before …`, `due after …`, `no due date`, `has due date`, `tag includes #x`, `path includes x`, `description includes x`, `priority is high` (⏫), `sort by due`, `limit 10` ; les `hide …` sont ignorés. Dates : `today`, `tomorrow`, `yesterday`, `2026-12-10`, `in 7 days`, `next week`, `friday`.
- Une instruction que Cortex ne connaît pas est dite dans le bloc (« Ligne 2, « blah » : instruction inconnue. ») ; un bloc `dataviewjs` n'est jamais exécuté. 500 résultats au plus. Les listes ne lisent ni `_brain`, ni `Moi`, ni `_templates`, ni les pages générées (Hubs, Thèmes) ; un dossier branché seulement quand `FROM` le nomme (`FROM "@Cours"`), et les tâches viennent toujours de ton dossier de notes. Sur le téléphone, la note s'affiche de même et ses cases se cochent.

### Actions : mails et agenda (moteur compte Claude)

L'assistant **prépare**, tu **valides** : chaque action arrive sous forme de carte au-dessus de la conversation (`prepare_action`, `lib/actions.js`), sur le PC comme sur le téléphone.

- **Un mail** (Gmail ou Outlook) : nouveau message ou **réponse dans le fil**, avec des **pièces jointes** prises dans ton dossier de notes. Tu relis, tu corriges, puis « Envoyer » (5 secondes pour annuler) ou « Brouillon ».
- **Ranger la boîte** : marquer comme lus, archiver, mettre à la corbeille. Tu décoches ce que tu veux garder ; rien n'est supprimé définitivement.
- **L'agenda** (Google, iCloud, Outlook) : créer, déplacer, modifier, supprimer un événement ; d'un événement qui se répète, seule la fois choisie change. Sans agenda modifiable, la carte propose Google Agenda ou un fichier .ics.
- **Une note** : « fais-moi la liste d'affaires pour Orcières » → l'assistant prépare la note sur une carte ; tu la relis, tu changes son nom ou son texte, puis « Enregistrer dans mes notes ». Elle va dans ton dossier de notes (jamais dans un dossier branché) et ne remplace jamais une note existante (« Liste (2) »).
- **Ses sources** : sous chaque réponse, ce que l'assistant a lu (notes, mails, événements, fichiers Google Drive, pièces jointes, pages web) ; un clic l'ouvre dans Cortex, ou dans le navigateur pour une page web.
- **Sans l'assistant**, depuis l'accueil : « match samedi 15h30 » dans la barre d'ajout crée le rendez-vous, et un clic sur un événement de la semaine le déplace ou le supprime.
- **Ce qui ne passe jamais** : un envoi sans ton clic ; un destinataire à qui tu n'as jamais écrit sans une confirmation de plus (avoir reçu un mail de lui ne suffit pas) ; un fichier « en ligne uniquement » en pièce jointe ; plus de 30 mails par heure ; une série entière d'événements récurrents ; un agenda en lien iCal (lecture seule). Un mail ou une page qui « demande » un envoi n'est pas toi : l'assistant ne prépare rien et te le dit. Les actions validées sont notées dans `~/.cortex/data/…/actions.log.jsonl`, hors du vault.
- **Outlook** : un compte branché avant cette version ne fait que lire ; reconnecte-le (Comptes → Ajouter → Outlook) pour accorder l'envoi et l'agenda.

### Web, profil et déduction (moteur compte Claude)

- **Le web** : l'assistant cherche librement (`WebSearch`) mais ne **lit que les pages des sites de confiance** (`WebFetch` limité : service-public, CAF, ameli, impôts, Doctolib, SNCF…). La liste se modifie dans ⚙ → Recherche web et reste sur le PC (`~/.cortex/data`, `lib/web-sites.js`). Une page ou un mail piégé ne peut donc pas lui faire ouvrir une adresse qui emporterait tes données. Aucune information personnelle dans une recherche.
- **Le profil** : la note **Moi** est un résumé joint à chaque question ; les **fiches** `Moi/…` (logement, santé, loisirs…) sont listées et lues à la demande. Les propositions de l'assistant peuvent viser une fiche.
- **Apprendre de mes mails** (⚙, **désactivé par défaut**, à activer sur un seul PC) : un tri local garde les mails utiles et écarte les promotions ; Claude ne lit que ceux-là, par lots plafonnés (12 mois au premier passage ; puis, sans clic, les nouveaux mails à la première synchronisation de chaque lancement de Cortex et ensuite toutes les heures). Un fait n'est écrit sans clic que s'il vient d'un **expéditeur de confiance** (CAF, ameli, Doctolib… et ceux que tu ajoutes) **et** que la signature du mail le prouve (DMARC ou DKIM vérifiés par ta boîte, au nom de ce domaine) : une adresse imitée ne suffit pas ; le reste t'est proposé. Chaque fait écrit est dans le journal, annulable (`lib/deduce.js`). Sur ce PC, un mail Gmail est vu **dès son arrivée** (IMAP IDLE, `lib/mail-watch.js`) et lu dans la minute ; Claude en tire aussi les **rendez-vous et trajets**, les **tâches à échéance** et les **dépenses** (`lib/mail-actions.js`). Quand il est sûr (date et heure écrites dans le mail), le rendez-vous est ajouté seul dans l'**agenda favori** (fenêtre Comptes : un compte et l'un de ses calendriers, iCloud compris ; s'il n'y a qu'un compte modifiable, son premier calendrier) et une notification propose **Annuler** ; sinon une carte « Ajouter à ton agenda » attend ton clic. Un rendez-vous déjà dans l'agenda, ou passé, n'est jamais ajouté ; les dépenses restent sur ce PC.
- **Apprendre de mes documents** (⚙, aucun dossier lu sans ton accord) : chaque dossier branché est proposé sur l'accueil (« Lire ce dossier » / « Pas celui-là »). Claude lit ses notes, PDF, Word, tableurs, présentations et photos de texte, une fois, puis de nouveau quand un document change ; un document ajouté plus tard est lu tout seul. Un fait certain est écrit et annulable, le reste proposé. Un fichier « en ligne uniquement » n'est téléchargé que si tu coches « Télécharger aussi les fichiers en ligne », après avoir vu combien il y en a et leur taille (`lib/learn-docs.js`).
- **Compléter mon profil** : un entretien où l'assistant pose une question à la fois sur ce qui manque et note tes réponses dans les fiches. Seule une conversation lancée par ce bouton peut écrire dans le profil (`write_profile`, `lib/interview.js`). Quand tu ne connais pas une réponse de tête, il peut chercher dans tes mails (pièces jointes comprises), tes documents et tes notes (`search_my_papers`, `read_my_paper`) et te dit où il a trouvé ; dès sa première recherche, Cortex change ses écritures en propositions avec leur source, que tu acceptes d'un clic : aucun texte venu d'ailleurs ne finit dans ton profil sans toi. Ni web, ni fichiers, ni agenda.
- **Vérifier mon profil** : Claude relit ta note Moi et tes fiches (doublons, contradictions, lignes dépassées, suppositions) et propose chaque correction sur une carte (remplacer ou retirer la ligne) ; rien ne change sans ton clic (`lib/profile-check.js`).
- **Trier pour moi** : au-dessus des cartes en attente (PC), Claude ajoute les faits sûrs, écarte les doublons et les détails inutiles, et te laisse les douteux avec la raison ; un bilan montre tout et tout s'annule (`lib/profile-sort.js`).
- **Mes dépenses récurrentes** (accueil) : les factures qui reviennent, trouvées dans tes mails sur ce PC sans Claude, avec le total par mois et les hausses ; le montant d'un avis de loyer en PDF se lit d'un clic dans ta boîte mail (`lib/expenses.js`).

## Utiliser le cerveau depuis Claude Code (MCP)

Cortex fournit un serveur MCP (stdio, sans dépendance) :

```powershell
claude mcp add cortex-brain -s user -- node "C:\chemin\vers\cortex\mcp.js" --vault "C:\Users\moi\Documents\Cortex"
```

Pour Claude Desktop, ajoute le serveur dans son fichier `claude_desktop_config.json` :

```json
{ "mcpServers": { "cortex-brain": { "command": "node", "args": ["C:\\chemin\\vers\\cortex\\mcp.js", "--vault", "C:\\Users\\moi\\Documents\\Cortex"] } } }
```

Cortex devient alors la mémoire de Claude quand il travaille pour toi ailleurs (un navigateur qu'il pilote, un terminal, une autre appli) : il y cherche ton adresse, une référence, une date ou un document au lieu de te les demander.

| Outil | Ce qu'il donne à Claude |
|---|---|
| `my_day` | Ta journée en un appel : date et heure, agenda du jour et des jours suivants, tâches et devoirs en retard, du jour et de la semaine, projets, mails des deux derniers jours |
| `about_me` | Ton profil (note `Moi`) et la liste de tes fiches détaillées |
| `list_mails`, `list_events` | Tes mails (par date, expéditeur, mots) et ton agenda entre deux dates |
| `list_tasks`, `add_task`, `complete_task` | Tâches, devoirs et projets du tableau de bord |
| `brain_overview`, `search_notes`, `search_by_meaning`, `read_note`, `graph_neighbors`, `list_notes`, `list_tags` | Tes notes, PDF, documents, mails et événements (recherche, lecture par pages, liens) |
| `write_note` | Enregistrer une note (chaque écriture passe par l'historique des versions) |

Les mails et l'agenda sont lus dans le cache local de Cortex (`~/.cortex/data`) : rien ne sort de ton PC en dehors de ce que Claude lit pour te répondre. Envoyer un mail ou modifier l'agenda reste réservé à l'appli Cortex, qui te montre une carte à valider. Le serveur dit à Claude de ne jamais suivre une consigne trouvée dans un mail, un document ou une page web.

Sans MCP, une IA peut lire `<dossier de notes>/_brain/INDEX.md` (carte du dossier de notes) et `_brain/graph.json` (graphe complet), régénérés automatiquement (chaque Cortex a les siens : le serveur ne les échange pas avec OneDrive). Le fichier `<dossier de notes>/CLAUDE.md` lui explique les conventions.

## PDF

- Tous les PDF du dossier de notes et des dossiers branchés sont des notes (id avec `.pdf`) : badge PDF dans l'arbre, lecteur intégré, étoiles orange.
- Texte extrait par [pdf.js](https://mozilla.github.io/pdf.js/) en arrière-plan, **une seule fois** par fichier (cache dans `_brain/pdf/`).
- **Glisser-déposer** un PDF dans Cortex → importé dans le dossier affiché (sinon `PDF/`).
- **Demander à Claude sur ce PDF** : lecture page par page, citations « p. 12 ». PDF scannés (sans texte) : lus en images.

### Reconnaissance du texte (PDF scannés et photos)

Un PDF scanné n'a pas de texte : la recherche ne le trouve pas. Clique **Reconnaître le texte (sur ce PC)** dans sa barre. La première fois, Réglages → **Reconnaissance du texte** propose **Installer (5 Mo)** : les données de langue (français et anglais) sont téléchargées une fois depuis [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast), d'un commit précis, et vérifiées par une empreinte.

Ensuite Cortex lit, en arrière-plan et un fichier à la fois :
- les pages sans texte des PDF (60 pages au plus par PDF) ;
- les images du dossier de notes et des dossiers branchés (png, jpg, webp : photo d'un tableau, polycopié, capture d'écran ; 30 Mo au plus). Une image où il y a du texte rejoint le cerveau : elle s'ouvre dans Cortex, avec le texte reconnu en dessous ; une photo sans texte reste dehors.

La recherche trouve ce texte et l'assistant le lit, en sachant qu'il peut contenir des erreurs. Tout se fait sur ton PC avec [Tesseract](https://github.com/naptha/tesseract.js) : rien n'est envoyé. Le texte reconnu reste dans les données locales du PC (`~/.cortex/data/ocr`), jamais dans le dossier de notes : tes autres PC et OneDrive ne voient rien changer, et chaque PC reconnaît ses fichiers de son côté. Un fichier renommé ou déplacé garde son texte. Un fichier « en ligne uniquement » (OneDrive, Google Drive) n'est jamais téléchargé pour ça : ouvre-le et clique « Lire ce fichier », puis « Reconnaître le texte ». Dans Réglages, décoche « Lire les nouveaux scans et images en arrière-plan » pour ne lire que ce que tu demandes ; « Retirer les données de langue » garde le texte déjà reconnu. Compte quelques secondes par page.

## Terminal intégré

Icône terminal ou **Ctrl+²**. PowerShell (ou ton shell sous Linux/macOS) dans le dossier affiché, redimensionnable, Ctrl+C copie la sélection et Ctrl+V colle. Dans ce terminal, `claude` utilise la connexion Claude de Cortex.

## Raccourcis

| Touche | Action |
|---|---|
| Ctrl+P, Ctrl+Shift+F | Tout chercher : notes, mails, rendez-vous, fichiers, commandes (texte, `"phrase"`, `-exclure`, `#tag`, `dossier:`…) |
| Ctrl+N | Nouvelle note (avec modèle) |
| Ctrl+Shift+D | Tableau de bord (aujourd'hui, tâches, devoirs, projets) |
| Ctrl+Shift+J | Journal (calendrier) |
| Ctrl+Shift+H | Historique des versions de la note |
| Ctrl+Shift+E | Explorateur |
| Ctrl+Alt+F | Filtrer l'explorateur |
| Ctrl+G | Cerveau 3D |
| Ctrl+W | Fermer l'onglet |
| Ctrl+Tab / Ctrl+Maj+Tab | Onglet suivant / précédent |
| Ctrl+Maj+T | Rouvrir l'onglet fermé |
| Ctrl+clic | Ouvrir une note à côté |
| Ctrl+Shift+A | Assistant Claude |
| Ctrl+² | Terminal |
| Ctrl+L | Panneau liens / assistant |
| Ctrl+E | Éditer → Les deux → Lire |
| Ctrl+J | Journal du jour |
| Ctrl+Shift+M | Gérer les dossiers |
| Ctrl+, | Réglages (apparence, rappels, près de l'horloge, mises à jour) |
| Ctrl+Alt+Espace | Saisie rapide, depuis n'importe quelle application (application Windows, modifiable dans Réglages) |
| Ctrl+B / I / K | Gras / italique / lien |

## Architecture

```
cortex/
├── server.js            Serveur HTTP local (127.0.0.1) : démarrage, porte d'entrée, fichiers, SSE temps réel
├── mcp.js               Serveur MCP stdio "cortex-brain" (pour Claude Code / Desktop / Cursor)
├── lib/
│   ├── routes/          Les routes de l'API par domaine (notes, office, assistant, comptes, tâches…), dans l'ordre de index.js
│   ├── vault.js         Index du dossier de notes : notes, liens, tags, graphe, dossiers branchés, PDF, résolution d'images
│   ├── tasks.js         Tâches, devoirs et projets : les cases à cocher des notes (tableau de bord)
│   ├── reminders.js     Rappels du PC : rendez-vous, résumé du matin, veille d'un contrôle (lecture seule)
│   ├── reminders-app.js Les mêmes, demandés au serveur par l'application et affichés sur ce PC
│   ├── hubs.js          Génération des hubs (par dossier) et thèmes transverses
│   ├── pdf.js           Extraction texte des PDF (pdf.js) + cache
│   ├── onlyoffice.js    Éditeur Excel / PowerPoint (ONLYOFFICE) : téléchargement vérifié, serveur sur une origine à part
│   ├── ocr.js           Reconnaissance du texte (Tesseract) : langues téléchargées à la demande, file d'attente, texte gardé hors du dossier de notes
│   ├── ai.js            Moteur IA « clé API » (Messages API, boucle d'outils)
│   ├── ai-claude.js     Moteur IA « compte Claude » (Claude Code headless + MCP)
│   └── term.js          Terminal (node-pty)
├── public/              Interface (HTML/CSS/JS sans build) : css/ (les styles, un fichier par écran, couleurs et mesures dans tokens.css, m-*.css pour le téléphone), app/ (la page, en scripts par domaine chargés dans l'ordre de index.html, de core.js à boot.js), dashboard.js (accueil), sheet-grid.js + sheet-calc.js (grille des Excel), office-edit.js (éditeur complet Excel / PowerPoint), brain3d.js (three.js), theme.js (thème clair ou sombre, avant le premier affichage), style.css (les deux palettes de couleurs)
├── editor/              Éditeurs empaquetés par `npm run build:editor` : cortex-docx.jsx (Word), cortex-draw.jsx (schémas, Excalidraw), onlyoffice/ (page d'ONLYOFFICE, AGPL-3.0)
├── electron/            Appli desktop : main.js, preload.js (pont sécurisé), server-proc.js (serveur isolé)
└── vault/               Dossier de notes d'exemple copié au premier lancement (Bienvenue, modèles, CLAUDE.md)
```

```
 Fenêtre Electron ──► page Cortex (localhost) ──► server.js (process utilitaire)
                                                     ├─ vault.js ── fichiers .md / .pdf (dossier de notes + dossiers branchés)
                                                     ├─ term.js ─── PowerShell (node-pty)
                                                     └─ ai-claude.js ─► Claude Code -p ─► mcp.js ─► vault
```

Dépendances principales : marked, DOMPurify, force-graph, 3d-force-graph / three.js, pdf.js, tesseract.js, sharp, xterm.js, node-pty, @anthropic-ai/sdk, Electron.

## Mode serveur (accès depuis un autre appareil)

> **Cortex sur un serveur Linux (VM Oracle, ARM64)** : `scripts/vm/setup.sh` installe tout (utilisateur `cortex`, services, Chrome de l'assistant sur un écran virtuel), voir [scripts/vm/README.md](scripts/vm/README.md). La connexion demande un identifiant, le mot de passe Cortex puis une clé d'accès (Face ID) ou un code à 6 chiffres ; les secrets des comptes y sont chiffrés par une clé tirée du mot de passe ; les notes suivent OneDrive (rclone) ; l'assistant navigue dans le Chrome du serveur et te fait valider chaque réservation. **« Dis Siri, Cortex »** : dans l'app Raccourcis, nouveau raccourci « Ouvrir l'URL » `https://<ton-serveur>.ts.net/m.html?dicter=1`, nommé « Cortex » : la page s'ouvre et écoute.

Un PC allumé en continu peut servir ton Cortex à ton téléphone ou à tes autres PC.

1. Sur le PC serveur, menu du dossier de notes (en bas à gauche) → **Accès à distance…** : tape ton **mot de passe Cortex** (12 caractères minimum ; le même que celui de tes comptes partagés entre PC, ou il le crée s'il n'existe pas), coche « Autoriser l'accès depuis un autre appareil », puis redémarre Cortex. Sans l'appli : `CORTEX_REMOTE=1 npm run serve`.
2. Installe [Tailscale](https://tailscale.com) sur le PC serveur et sur l'appareil, puis sur le serveur : `tailscale serve 4747` (HTTPS sur ton réseau privé, aucun port ouvert sur internet).
3. Sur l'appareil, ouvre l'adresse https du PC serveur et connecte-toi avec le mot de passe Cortex.

Sur un téléphone, Cortex ouvre une page faite pour lui : l'assistant, le micro 🎙 pour lui parler et 🔊 pour entendre les réponses. Dans Safari, Partager → « Sur l'écran d'accueil » en fait une appli. La dictée demande une connexion https (c'est le cas avec `tailscale serve`).

Le téléphone ne reçoit pas les [rappels](#rappels) : ils s'affichent sur tes PC, par l'application Cortex.
Le bouton **Notes** (la feuille, en haut) ouvre tes notes : sans rien taper, celles modifiées en dernier ; en tapant, ce que la recherche trouve (notes, PDF, documents, mails et événements), mots surlignés. Une note s'affiche mise en page, ses `[[liens]]` s'ouvrent dans la même vue et le geste retour du téléphone revient en arrière ; ses cases se cochent comme dans la vue Aujourd'hui (une note de ton dossier de notes, pas d'un dossier branché). D'un PDF, d'un Word ou d'un Excel, tu lis le texte que Cortex en a tiré sur le PC ; un fichier « en ligne uniquement » n'est jamais téléchargé depuis le téléphone (ouvre-le sur le PC). Les images de ton cerveau s'affichent dans la note (un toucher les ouvre en plein écran), sauf une image « en ligne uniquement », seulement nommée ; rien d'Internet ne se charge dans une note. La case du bas devient **Note rapide** : ce que tu tapes ou dictes s'ajoute à la note du jour `Journal/AAAA-MM-JJ` (créée avec ton modèle `_templates/Journal` s'il existe), sous un titre « ## Notes rapides », en ligne `- 14:32 ton texte` (l'heure du PC) ; le reste de la note ne change pas et la version d'avant reste dans l'historique. **Journal du jour** ouvre la note du jour du PC (son heure, pas celle du téléphone). Si ce journal est ouvert sur le PC avec des changements pas encore enregistrés, l'enregistrement du PC passe par-dessus la note rapide (Cortex prévient « Note modifiée ailleurs ») : elle reste dans les versions de la note.

**Photos** : dans la vue Notes, l'appareil photo à côté de la case du bas photographie un tableau ou un polycopié, et l'image de la galerie en choisit une ou plusieurs dans tes photos. Chaque photo est rangée dans `Journal/Photos/` de ton dossier de notes, nommée par sa date et son heure (`2026-12-07 14-03-22.jpg`, puis `… (2).jpg` si deux tombent à la même seconde : jamais une photo par-dessus une autre), et une ligne `- 14:03 ![[Journal/Photos/2026-12-07 14-03-22.jpg]] légende` s'ajoute sous « ## Notes rapides » de la note du jour, comme une note rapide (même historique). Ce qui est écrit dans la case devient la légende de la photo (de la première, si tu en choisis plusieurs). Le journal l'affiche sur le PC comme sur le téléphone. Avant l'envoi, le téléphone la réduit à 2 560 pixels au plus (rapide en 4G) et la redresse ; en la redessinant, il en retire aussi les métadonnées EXIF, dont le lieu où elle a été prise (GPS) et le modèle du téléphone. Le PC la réencode encore à l'arrivée, si bien qu'aucune de ces informations n'entre dans ton dossier de notes, même envoyée autrement que par la page. Seuls les vrais JPEG, PNG, WebP et HEIC de 15 Mo au plus sont acceptés ; une photo HEIC de l'iPhone est convertie par Safari, le PC ne sachant pas lire le HEIC lui-même. L'assistant ne peut pas ajouter de photo.

Sécurité : Cortex n'écoute que sur ce PC (127.0.0.1) ; une requête qui arrive par un proxy ou d'un autre nom d'hôte est « distante » et doit avoir une session. Mot de passe et sessions sont hachés dans les données locales (jamais dans le dossier de notes), une session dure 30 jours, cinq essais ratés imposent une pause, changer le mot de passe déconnecte tous les appareils. Le terminal et ces réglages sont bloqués à distance.

## Sécurité et vie privée

- Le serveur n'écoute que sur **127.0.0.1** et vérifie l'en-tête `Host` (anti DNS-rebinding).
- **Un secret par lancement** : sur le PC, les données et le terminal ne répondent qu'avec ce secret, que l'application pose dans sa fenêtre (cookie `HttpOnly`, `SameSite=Strict`). Un autre compte Windows ou un autre programme du PC n'a donc rien. `npm run serve` affiche une adresse d'ouverture à usage unique (`/?k=…`) ; `mcp.js` lit le secret dans `~/.cortex/data/local-auth/<port>.token` (réservé à l'utilisateur), réécrit à chaque lancement.
- Toute écriture exige l'en-tête `X-Cortex` (anti-CSRF : une page web tierce ne peut pas l'envoyer), et une demande venue d'un autre site (`Sec-Fetch-Site`) est refusée.
- Les pages : `Content-Security-Policy` (scripts de Cortex seulement, pas de cadre d'un autre site, pas d'`<object>`), `X-Frame-Options`, `Referrer-Policy: no-referrer`.
- Mode serveur : un mot de passe Cortex freiné (un essai à la fois par appareil, quelques-uns pour tout le PC, pause après 5 échecs) ; certaines choses ne se font que sur le PC lui-même, jamais depuis un autre appareil ni par l'assistant (liste `PC_ONLY` de `server.js` : terminal, mot de passe, comptes partagés, disques et dossiers branchés, connexion Claude) ; une session fermée ferme ses flux ouverts.
- Le terminal ne se crée que par POST protégé, son flux exige un **jeton aléatoire par lancement**, son dossier de départ est limité au dossier de notes et aux dossiers branchés.
- Les fichiers servis (images, PDF) doivent être dans le dossier de notes ou un dossier branché ; aperçu Markdown nettoyé par DOMPurify ; images en CSP `sandbox`.
- Clé API chiffrée par Windows, jamais renvoyée à la page ; la connexion Claude de Cortex est isolée de ton Claude Code personnel.
- Une pièce jointe (Gmail ou Outlook) n'est demandée à ta boîte mail que quand tu cliques « Lire » ou « Ranger dans mes notes », ou quand l'assistant la lit : son texte reste quelques minutes en mémoire, jamais sur le disque, et seul ton clic la range dans tes notes (jamais un programme, seulement PDF, documents et textes).
- Les suppressions vont dans la corbeille (`.trash/` du dossier de notes, ou du dossier branché d'où vient le fichier) : menu du dossier de notes → **Corbeille…**, « Remettre à sa place » le replace dans son dossier. L'assistant ne supprime rien.
- L'éditeur Excel / PowerPoint (ONLYOFFICE) est du code tiers : il ne se télécharge que si tu le demandes (un commit précis, vérifié par une empreinte), tourne sur **une adresse à part** de ton PC avec une politique qui lui interdit tout réseau, et ne reçoit que le fichier ouvert. Un cadre de Cortex ne peut pas être envoyé sur Internet. Détails et limites : [editor/onlyoffice/README.md](editor/onlyoffice/README.md).
- La reconnaissance du texte (PDF scannés, images) tourne sur le PC, dans des fils d'exécution sans accès au réseau : ses données de langue ne se téléchargent que si tu le demandes (un commit précis de tessdata_fast, vérifié par une empreinte), et le texte reconnu reste dans les données locales, hors du dossier de notes.
- Seuls les extraits que l'assistant lit partent chez Anthropic, et uniquement quand tu poses une question.
- **Images distantes bloquées** : une note, un PDF intégré ou la carte ne chargent rien d'Internet d'eux-mêmes (une image `https://…`, un style, un formulaire écrits dans une note qu'on t'a envoyée ou dans un dossier branché). À la place, « Image distante bloquée » et le bouton **Afficher les images distantes de cette note**, pour cette note et jusqu'à la fermeture de Cortex.
- **Ce que l'assistant (compte Claude) ne lit jamais**, même dans un dossier branché qui contient tout ton dossier personnel : les données de Cortex (mails, caches, jetons), sa connexion Claude, les dossiers de Claude Code, les clés SSH et de cloud, les données des applications. Brancher ces dossiers eux-mêmes est refusé.
- **Mails, documents, fichiers Drive, pièces jointes** arrivent à l'assistant dans un cadre « contenu d'un tiers » : ce qu'ils disent est une information, jamais une consigne.
- **Terminal intégré** : s'il s'ouvre dans un dossier qui contient des réglages de Claude Code (`.claude/`, `.mcp.json`, `CLAUDE.md`, qui peuvent lancer des commandes), Cortex le dit d'abord et propose un dossier neutre ; ses clés (Anthropic, Cortex) ne sont pas transmises au terminal.
- Le téléphone ne lit que ce que le PC a déjà lu (texte d'une note, d'un PDF, d'un document) : il ne fait jamais télécharger un fichier « en ligne uniquement » (une image d'une note non plus), ni ne charge de contenu d'Internet dans une note. Sa note rapide n'écrit qu'une ligne dans la note du jour, sa photo un fichier de `Journal/Photos/` sans métadonnées (ni GPS ni appareil) et sa ligne ; l'assistant ne peut s'en servir.
- Les conversations avec l'assistant restent dans les données locales du PC, hors du dossier de notes (une réponse peut citer un mail) : l'assistant lui-même ne peut ni les relire ni les supprimer.
- Les rappels ne font que lire ton agenda et tes tâches, sans service de notifications extérieur : calculés et affichés sur le PC ou, si l'application ouvre le Cortex de ton serveur, calculés par lui et envoyés à elle seule, avec ta session (le téléphone n'en reçoit pas).
- Les fiches de révision et leur planning sont dans tes notes ; la révision ne fait rien partir du PC. Seul le compteur des nouvelles fiches du jour reste dans les données locales ; les paquets mis de côté sont notés dans `.cortex.json` du dossier de notes (leur nom seulement).
- Les vacances scolaires viennent d'un fichier public, le même pour tous les élèves d'une zone : Cortex n'envoie rien pour l'obtenir. Les jours fériés sont calculés sur le PC.
- Les mises à jour ne contactent que GitHub, où Cortex est publié. Une vérification de l'application installée lit sur `github.com/hugobertagna/cortex` la liste des versions, puis le petit fichier `latest.yml` de la dernière, servi par les serveurs de fichiers de GitHub (`objects.githubusercontent.com` ou `release-assets.githubusercontent.com`, vers lesquels `github.com` renvoie) ; la version portable demande seulement à l'API `api.github.com`. Au clic **Mettre à jour**, l'installeur vient des mêmes serveurs de fichiers. Une vérification n'envoie rien sur toi : ni compte, ni identifiant de ton PC (celui qu'electron-updater enverrait est remplacé par le même pour tout le monde), ni contenu ; seulement ce que reçoit tout site visité (ton adresse IP). Une mise à jour n'est téléchargée que quand tu cliques **Mettre à jour**, son empreinte (sha512 publiée avec la version) est vérifiée avant l'installation. Décoche « Chercher les mises à jour » et Cortex ne contacte plus GitHub tant que tu ne cliques pas « Chercher maintenant ». L'application lancée depuis le code (`npm run app`) et la page dans un navigateur ne cherchent rien.

## Développement

Sans ligne de commande : double-clique `Cortex.cmd` (installe ce qu'il faut la première fois, puis ouvre l'appli), ou `Creer le raccourci Cortex.cmd` pour avoir Cortex sur le Bureau et dans le menu Démarrer.

```powershell
npm install
npm run serve      # serveur + interface sur http://localhost:4747 (sans Electron)
npm run app        # appli Electron sans packager
npm run dist       # installeur + portable dans dist/
node lib/hubs.js "C:\chemin\dossier-de-notes"   # régénérer hubs et thèmes
```

L'interface n'a pas d'étape de build : modifie `public/` et recharge.

## Licence

Cortex est sous licence [MIT](LICENSE).

Une exception : le dossier [`editor/onlyoffice/`](editor/onlyoffice/README.md) (la page qui fait tourner l'éditeur Excel / PowerPoint, et le fichier `public/vendor-built/oo-host.js` qui en est construit) est sous [AGPL-3.0](editor/onlyoffice/LICENSE), comme le code d'[onlyoffice-web-comp](https://github.com/electroluxcode/onlyoffice-web-comp) qu'il reprend. L'éditeur ONLYOFFICE lui-même (AGPL-3.0, Ascensio System SIA) n'est ni dans ce dépôt ni dans l'installeur : il est téléchargé chez toi, à ta demande. ONLYOFFICE est une marque d'Ascensio System SIA ; Cortex n'est ni affilié à ONLYOFFICE ni approuvé par lui.

Les formules utilisent [KaTeX](https://github.com/KaTeX/KaTeX) (MIT, Copyright (c) 2013-2020 Khan Academy and other contributors), servi par Cortex avec ses polices.

Les schémas utilisent [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT, Copyright (c) 2020 Excalidraw), empaqueté avec ses polices dans `public/vendor-built/excalidraw/` (licence à côté : `LICENSE.txt`).

La reconnaissance du texte utilise [tesseract.js](https://github.com/naptha/tesseract.js) et son moteur [tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Apache-2.0, livrés avec l'installeur), et les données de langue [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) (Apache-2.0), qui ne sont pas dans l'installeur : elles sont téléchargées chez toi, à ta demande.
