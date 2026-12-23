# Audit de Cortex avant la refonte

Fait le 23 décembre 2026 sur `develop` (`ea98ed6`). Aucun code de l'appli n'a changé.

**En bref.** Presque tout marche. Le problème est l'ordre : ce qui sert dix fois par jour est au même rang que ce qui sert deux fois par an. Les mails n'ont pas de place à eux. Sur le téléphone, la journée commence sous les dépenses.

## 1. Comment c'est testé

- Cortex lancé sur un dossier de notes inventé (Camille Martin, 75 notes, 89 mails, 25 événements), puis sur un dossier vide.
- Faux services : mails, agendas, Mes Dépenses, Tricount, Claude. Chromium sans fenêtre.
- PC à 1366 × 768 et 1920 × 1080, panneaux ouverts et fermés. Téléphone à 390 × 844. Clair et sombre pour les vues principales ; les fenêtres et les cartes n'ont été vues qu'en sombre.
- Captures dans [captures/](captures/) : `pc-…`, `tel-…`, `page-…`. Celles des dossiers branchés, de la gestion des dossiers et du terminal ne sont pas là : elles montraient de vrais noms de ce PC.

**Écart à signaler.** Au début, le banc réglait l'adresse du faux Tricount trop tard. Un essai a donc touché le **vrai** Tricount : un enregistrement anonyme, puis une lecture avec un lien inventé, refusée (404). Aucune donnée personnelle n'est partie. Le banc a ensuite été corrigé et refuse les autres hôtes.

**Vitesse.** Sur ce petit dossier, chaque route de lecture mesurée répond en moins de 10 ms. Rien de lent vu, mais un vrai dossier de plusieurs milliers de notes n'a pas été mesuré.

## 2. Problèmes, du plus grave au moins grave

### Graves : un geste de tous les jours échoue ou se perd

| N° | Problème | Preuve et cause |
|---|---|---|
| G1 | **Téléphone : la journée est enterrée.** « En retard » commence à 2 300 px (presque 3 écrans), 3 600 px avec Tricount. « Aujourd'hui » vient après. | [tel-jour-entier](captures/tel-jour-entier.jpg). `loadDay` de `public/m.js` écrit contrôles, fiches, dépenses et Tricount avant les tâches. Trois cartes de dépense dépliées prennent 1 600 px. |
| G2 | **« coiffeur vendredi 15h30 » devient une tâche** sur le téléphone et dans la saisie rapide Ctrl+Alt+Espace. L'accueil du PC en fait un rendez-vous. Rien n'arrive dans l'agenda. | [tel-ajout-rdv](captures/tel-ajout-rdv.jpg). `addTask` de `public/m.js:674` et `public/capture.js:116` envoient toujours à `/api/tasks`. Seul `draft()` de `public/dashboard.js` lit `q.event`. |
| G3 | **Aucun bouton « Répondre » sur un mail**, ni sur PC ni sur téléphone. Pas d'archivage non plus. Il faut demander à l'assistant, puis valider une carte. | [pc-mail](captures/pc-mail.jpg), [tel-mail](captures/tel-mail.jpg). `showItem` de `public/app/mail-attachments.js:73`. L'envoi existe déjà côté serveur (`lib/actions.js`). |
| G4 | **Les mails n'ont pas d'endroit.** Il faut ouvrir Recherche, puis le filtre « Mails ». Le bouton à l'enveloppe ouvre des réglages (« Comptes »). Ctrl+P ne trouve pas un mail et propose de créer une note du même nom. | [pc-aller-a-mail](captures/pc-aller-a-mail.jpg). `public/app/switcher.js:48` ne lit que `state.notes`. |
| G5 | **Téléphone : pas de modification.** Une note se lit seulement. Une tâche se coche, mais ne se reporte pas et ne se supprime pas. Un rendez-vous ne s'ouvre pas. | [tel-note](captures/tel-note.jpg). Dans `loadDay`, une tâche est une simple case et un événement un simple bloc. |

### Moyens : ça marche, mais mal

| N° | Problème | Preuve et cause |
|---|---|---|
| M1 | Téléphone : une réponse de l'assistant montre `[[Suites numériques]]` tel quel, sans lien. | [tel-assistant-reponse](captures/tel-assistant-reponse.jpg). `render` de `public/m.js:54` ne traite pas les liens. |
| M2 | Téléphone : la source d'une réponse, quand c'est une note, ne peut pas être touchée. Lu dans le code, pas vu à l'écran. | `public/m.js:268` et `:1016` : un `<span>`. |
| M3 | « Ajouter une dépense » ressemble à un texte. Il est seul sur sa ligne, parmi six liens semblables. | [pc-accueil-1366-ferme-sombre](captures/pc-accueil-1366-ferme-sombre.jpg). `public/index.html:290`, classe `link-btn`. |
| M4 | « 15 dépenses à envoyer » n'est qu'un compteur. Le bouton « Ouvrir » est plus bas, dans une tuile à faire défiler. | [pc-accueil-depenses-onglet](captures/pc-accueil-depenses-onglet.jpg). `public/dashboard.js:106`. |
| M5 | Fenêtre Dépenses : 6 formulaires ouverts sur 15, 2 500 px de haut. Une carte traitée est remplacée par une autre : on n'a pas l'impression d'avancer. | [pc-depenses-fenetre](captures/pc-depenses-fenetre.jpg). `cardHtml` de `public/spending-view.js`. |
| M6 | Assistant : les cartes à valider s'empilent dans 295 px. Avec 8 cartes de profil et un mail, on ne voit rien en entier. | [pc-assistant-profil-cartes](captures/pc-assistant-profil-cartes.jpg). |
| M7 | À 1366 avec les deux panneaux ouverts, l'accueil défile sur 1 640 px. Devoirs et tâches passent hors de l'écran. | [pc-accueil-1366-panneaux-sombre](captures/pc-accueil-1366-panneaux-sombre.jpg). |
| M8 | Les boutons du panneau Notes (nouvelle note, nouveau dossier, chercher, replier) n'apparaissent qu'au survol de son titre. | `public/style.css:910`. |
| M9 | Mail à une adresse nouvelle : « Envoyer » compte 5 secondes, **puis** refuse et demande de confirmer. L'avis était pourtant déjà affiché. | `/api/actions/send` rend 409 après le compte à rebours de `public/app/actions.js`. |
| M10 | Les formules restent brutes (`$u_{n+1}$`) partout, et les encadrés (`[!note]`) sur le téléphone. | [tel-note](captures/tel-note.jpg). |
| M11 | Suggestions de l'assistant hors sujet : « OAuth », « findings », « hunts », « pistes à tester ». Même ton dans la barre d'écriture (Crit, High, Med, Low) et « Copier pour HackerOne ». | `public/app/assistant.js:7-8`, `public/app/search.js:75`, `public/index.html:168` et `:186`. |
| M12 | « Version complète » sur le téléphone ouvre la page du PC serrée sur 390 px. | [tel-version-complete](captures/tel-version-complete.jpg). |

### Petits

- PDF et schéma : « 0 mots », « 1 pages », « texte lisible par Claude », « pas de texte » en orange.
- « Aujourd'hui » et « Notes » sont allumés en même temps dans la barre de gauche.
- La colonne du jour coupe les retards à 1366. « 2 en retard » ne se touche pas.
- Bilan : la carte « Note » recouvre la fin du texte ([pc-bilan](captures/pc-bilan.jpg)).
- Vue à côté : le titre de la note est coupé par ses boutons ([pc-a-cote](captures/pc-a-cote.jpg)).
- La confirmation d'un ajout reste affichée pendant l'ajout suivant ; sur le téléphone elle cache le bas de la liste.
- Dossier vide : « Cortex peut lire 1 dossier pour compléter ton profil », alors qu'il n'y a rien à lire.
- Choix du dossier d'une note : propose aussi Hubs et Thèmes, qui sont fabriqués par Cortex.
- Téléphone : beaucoup de boutons font 36 px de haut (44 conseillés). Les cases font 22 px, mais toute la ligne se touche.
- Téléphone : le micro est un émoji pâle, les autres icônes sont dessinées.

## 3. Les gestes de tous les jours

Compté depuis l'accueil, sans raccourci. « Clics » compte aussi les appuis au doigt ; la frappe et Entrée sont à part.

| Geste | PC aujourd'hui | Téléphone aujourd'hui | But |
|---|---|---|---|
| Voir sa journée | 0, mais les retards sont coupés à 1366 | 1, puis 3 à 4 écrans à faire défiler | 0, sans défiler |
| Ajouter une tâche | 1 + phrase | 2 + phrase | 1 + phrase |
| Ajouter un rendez-vous | 1 + phrase | Impossible sans l'assistant | 1 + phrase |
| Ajouter une dépense | 2 + phrase, bouton mal vu | 3 + phrase | 1 + la même phrase |
| Retrouver un mail | 3 + mots | 3 + mots | 1 pour les récents, 2 en cherchant |
| Répondre à un mail | 3 de plus, et une demande à écrire | Demande à écrire dans un autre onglet | 2 de plus |
| Lire une note | 2 ou 3 | 2 | 2 |
| Écrire une note | 2 + nom + dossier | Note rapide seulement | 1 |
| Demander à l'assistant | 1 + question | 0 ou 1 + question | 1 |
| Réviser | 1 | 2 | 1 |

## 4. Garder, fusionner, déplacer, cacher, retirer

**Garder.** La case d'ajout en une phrase. La confirmation avec « Annuler ». La semaine. Les cartes à valider avant tout envoi. L'éditeur de notes et ses versions. La lecture d'un mail. La révision au clavier. Les messages d'erreur, qui disent quoi faire.

| Action | Quoi | Pourquoi |
|---|---|---|
| Fusionner | Recherche, « Aller à une note », Récents | Trois portes pour une seule envie : retrouver. Une seule recherche, qui montre les récents quand elle est vide. |
| Fusionner | Journal dans Notes | Le journal est déjà fait de notes. Il s'ouvre par trois endroits. |
| Fusionner | « Dossiers branchés » et « Gérer les dossiers » | Cinq boutons mènent à deux fenêtres voisines. |
| Fusionner | Réglages, Comptes, réglages de l'assistant, Santé, Accès à distance, Mise à jour | Tout ce qui se règle une fois va dans une seule fenêtre à rubriques. |
| Fusionner | Cartes de profil, mails et dépenses en « À valider » | Une pile, une carte à la fois, avec « 3 sur 15 ». |
| Fusionner | Téléphone : Conversations dans Assistant | Un onglet entier pour un historique. |
| Déplacer | Engrenage du bas : ouvre les Réglages | C'est ce qu'un engrenage promet. |
| Déplacer | Santé | Dans Réglages. Une pastille sur l'accueil seulement en cas de panne. |
| Déplacer | Nouvelle note, dépense, lien à lire | Dans la case d'ajout. Les liens du haut de l'accueil disparaissent. |
| Cacher | Carte, Terminal, Bilan, Lire plus tard, nouveau schéma | Utiles parfois : dans la recherche (« carte », « terminal ») et dans un menu « Plus ». |
| Cacher | Projets, À lire et contrôles quand ils sont vides | Une tuile vide prend la place d'une utile. |
| Cacher | Barre Crit / High / Med / Low, filtres de la carte | Pour quelques notes seulement. |
| Cacher | « Déduire de mon cerveau », « Vérifier mon profil », recherche par le sens | Dans Réglages → Assistant. |
| Retirer | « 73 notes, 83 liens, 19 tags » sur l'accueil | Ne sert à aucune décision. |
| Retirer | Suggestions OAuth, findings, hunts | Remplacées par la journée, les cours et les mails. |
| Retirer | « Version complète » du menu du téléphone | Mène à une page qui n'est pas faite pour lui. À retirer quand G5 est réglé. |

**Mots à changer.** « Demander au cerveau » → « Assistant ». « Fantômes » → « Notes pas encore écrites ». « Isolées » → « Sans lien ». « Constellation » → « Notes proches ». « Hub » → « Page de sujet ». « Comptes » → « Mails et agendas », dans Réglages.

## 5. Organisation proposée

### PC

Barre de gauche, de onze boutons à cinq : **Aujourd'hui · Mails · Notes · Dépenses · Assistant**. En bas : **Réglages** (l'aide y est). « Dépenses » n'apparaît que si Mes Dépenses ou Tricount est branché.

En haut : **une recherche** (Ctrl+P et Ctrl+Maj+F) pour notes, mails, rendez-vous, fichiers et commandes.

- **Aujourd'hui** : la date et la case d'ajout ; à gauche la journée (retards d'abord, puis l'heure par heure) ; à droite les devoirs, les contrôles et les fiches ; dessous la semaine. Une ligne « À valider : 15 » si besoin. Rien d'autre.
- **Case d'ajout unique** : elle dit ce qu'elle a compris (tâche, devoir, rendez-vous, dépense, note, lien) et on peut le changer d'un clic.
- **Mails** : liste à gauche, mail à droite. Répondre, Archiver, « En faire une tâche », « Demander à l'assistant ». Répondre ouvre un brouillon tout de suite ; l'assistant peut l'écrire.
- **Notes** : arbre, récentes et calendrier du journal. Boutons toujours visibles.
- **Dépenses** : une carte à la fois, repliée en une ligne quand tout est sûr. « Ajouter », « Ignorer », suivante.
- **Panneaux** : à 1366, l'assistant passe par-dessus la page au lieu de l'écraser.

### Téléphone

Quatre onglets et un bouton au centre : **Aujourd'hui · Mails · ＋ · Notes · Assistant**. Il s'ouvre sur Aujourd'hui.

- **Aujourd'hui** : retards, aujourd'hui, demain. Puis une ligne chacun : contrôles, fiches, dépenses à valider. On touche une ligne pour l'ouvrir.
- **Une tâche touchée** ouvre une feuille : reporter, modifier, supprimer. Un rendez-vous aussi.
- **＋** : la même case unique que sur PC, avec micro et photo.
- **Notes** : lire et modifier le texte simple.
- **Menu ⋯** : Santé, Ce que voit Cortex, voix, dans une seule page Réglages.

## 6. Découpage en petites PR

Règle : dans une même vague, aucun fichier n'est touché par deux PR. Les fichiers communs (`index.html`, `boot.js`, `m.html`, `CHANGELOG.md`, `CLAUDE.md`) ne changent que dans les PR marquées « seule ». Les autres PR donnent leur ligne de changelog dans leur description.

**Vague 0, l'une après l'autre**

| PR | Contenu | Fichiers |
|---|---|---|
| 0a, seule | Couper `public/m.js` par vue, sans rien changer à l'écran | `public/m.js` → `public/m/{core,chat,day,notes,review,voice,settings}.js`, `m.html`, tests qui lisent `m.js` |
| 0b, seule | Nouvelles couleurs et styles de base ; un fichier de style par écran ; conteneurs vides de Mails et Dépenses | `style.css` → `public/css/*.css`, `index.html`, `m.html`, `boot.js`, `test_theme` |

La 0a attend la fin du travail en cours sur la voix.

**Vague 1, en parallèle**

| PR | Règle | Fichiers |
|---|---|---|
| 1a Case d'ajout qui comprend tout | G2 | `public/task-parse.js`, nouveau `public/add-parse.js`, `public/capture.js` |
| 1b Téléphone : Aujourd'hui | G1, G5 (tâches et rendez-vous) | `public/m/day.js`, `public/css/m-day.css` |
| 1c PC : écran Mails | G3, G4 | nouveaux `public/app/mails.js`, `public/css/mails.css`, `lib/routes/mails.js`, `public/app/mail-attachments.js` |
| 1d Dépenses, une carte à la fois | M5 | `public/spending-view.js`, `public/app/spending.js`, `public/app/tricount.js`, `public/css/spending.css` |
| 1e Assistant du PC | M6, M9, M11 | `public/app/assistant.js`, `actions.js`, `ai-settings.js`, `public/css/assistant.css` |
| 1f Téléphone : assistant et conversations | M1, M2 | `public/m/chat.js`, `public/css/m-chat.css` |

1b appelle les routes d'agenda qui existent déjà. La nouvelle route de 1c est branchée dans `lib/routes/index.js` par 1c seule.

**Vague 2, en parallèle**

| PR | Règle | Fichiers |
|---|---|---|
| 2a Accueil du PC | M3, M4, M7 | `public/dashboard.js`, `public/dash-motion.js`, `public/css/home.css` |
| 2b Recherche unique | G4 | `public/app/search.js`, `switcher.js`, `public/css/search.css` |
| 2c Notes et journal | M8, petits défauts | `public/app/explorer.js`, `journal.js`, `documents.js`, `side-view.js`, `public/css/notes.css` |
| 2d Réglages en une fenêtre | doublons | `public/app/prefs.js`, `accounts.js`, `places.js`, `vaults.js`, `health.js`, `public/css/prefs.css` |
| 2e Téléphone : mails | G3 | nouveaux `public/m/mails.js`, `public/css/m-mails.css` |
| 2f Téléphone : modifier une note | G5 | `public/m/notes.js`, `lib/routes/notes.js`, `public/css/m-notes.css` |

**Vague 3, l'une après l'autre**

| PR | Contenu | Fichiers |
|---|---|---|
| 3a, seule | Barre de gauche à cinq boutons, onglets du téléphone, bouton ＋, mots changés | `index.html`, `m.html`, `boot.js`, `public/m/core.js`, `test_interface` |
| 3b | Formules et encadrés, PC et téléphone | `public/app/markdown.js`, `public/m/notes.js`, `server.js` (`/vendor`) |
| 3c, seule | Aide, `docs/RECETTE.md`, `CLAUDE.md`, changelog, passage complet à la main | docs |

2f demande une décision : aujourd'hui, une règle du produit limite le téléphone à la note rapide et à la photo. Je propose de l'ouvrir au texte des notes, avec l'historique et un refus si la note a changé entre-temps.

## 7. Inventaire et verdicts

**OK** : essayé, marche. **Défaut** : essayé, voir le numéro. **Vu** : affiché, mais pas essayé jusqu'au bout. **Non** : pas testé, avec la raison.

### PC : cadre

| Entrée | Rôle | Verdict |
|---|---|---|
| Aujourd'hui, Notes, Recherche, Journal, Récents | Ouvrent leur vue | OK |
| Comptes | Mails et agendas | OK ; G4 pour l'icône |
| Santé | Pannes et réparations | OK (tout au vert) ; panne rouge : Non, pas simulée |
| Carte 2D et 3D | Notes et liens | OK ; filtres un par un : Vu |
| Terminal | Console | OK, ouvert et fermé ; avertissement d'un dossier Claude : Non, pas simulé |
| Assistant, Aide | Panneau, fenêtre | OK |
| Aller à une note (Ctrl+P) | Ouvrir, créer | OK ; G4 pour les mails |
| Éditer / Les deux / Lire | Mode de la note | OK |
| Onglets : garder, fermer, rouvrir, suivant | | OK |
| Clic droit sur un onglet | Menu | Non, oublié du parcours |
| Panneau droit : liens entrants et sortants, plan, propriétés | | OK |
| Constellation | Mini-carte | Vu |
| Bande de mise à jour | Nouvelle version | Non : appli Windows seulement |
| Raccourcis F1, Ctrl+, Ctrl+P, Ctrl+G, Ctrl+Maj+F / J / A, Ctrl+W, Ctrl+Tab, Ctrl+Maj+T | | OK |
| Autres raccourcis de l'aide | | Non, pas essayés un par un |

### PC : panneau gauche et dossier

| Entrée | Verdict |
|---|---|
| Arbre : ouvrir, clic droit, glisser une note | OK |
| Nouvelle note, nouveau dossier, replier | OK ; M8 |
| Filtre de l'arbre | OK |
| Ne voir que ce dossier, voir sur la carte, sous-dossier | Vu |
| Barre des conflits et fenêtre | OK jusqu'à la comparaison ; choix d'une version : Non, non cliqué |
| Menu du dossier de notes | OK |
| Ouvrir un autre dossier | Refus clair hors de l'appli ; dans l'appli : Non |
| Brancher un dossier, Gérer les dossiers | Fenêtres ouvertes ; brancher vraiment : Non, aurait lu de vrais dossiers |
| Corbeille : liste, remettre | OK ; effacer pour de bon : Non, non cliqué |
| Accès à distance | Vu ; activer : Non, aurait ouvert le PC au réseau |
| Mise à jour depuis le code | Non : aurait contacté GitHub et changé le code |
| Recherche : mots, Mails | OK |
| Recherche : Plus récents, portée | Vu |
| Recherche par le sens | Non : modèle de 280 Mo à télécharger |
| Journal : calendrier, jour, création demandée, agenda du jour | OK |

### PC : accueil

| Entrée | Verdict |
|---|---|
| Bandes (dossier à lire, bilan, santé) | Dossier : OK ; bilan : Non, dimanche et lundi seulement ; santé : vue pendant un défaut du banc |
| Liens du haut : note, journal, carte, bilan, lire plus tard | OK |
| Ajouter une dépense | OK ; M3 |
| Case d'ajout : tâche, devoir, rendez-vous, Annuler | OK |
| Volet des options (date, heure, agenda, matière, projet, important) | Vu ; champs un par un : Non, faute de temps |
| Ruban de la journée, résumé | Vu ; cours superposés peu lisibles |
| Contrôles : prévoir les révisions | OK |
| Contrôles : interroge-moi, créer des fiches | Vu ; réponse du vrai Claude : Non |
| Anneau, cocher | OK |
| Fiches : réviser, paquets | OK ; mettre de côté : Vu |
| Semaine : suivante, retour, jour ouvert | OK |
| Fenêtre d'un événement | OK ; modifier et supprimer depuis elle : Non, faute de temps |
| Devoirs, Tâches : cocher, menu de date | OK, report à demain compris |
| Projets, nouveau projet | OK |
| À lire | OK |
| Dépenses : onglet, fenêtre, envoyer, ignorer | OK ; M4, M5 |
| Dépenses de Tricount | OK avec le faux service |
| Dépenses récurrentes | Vu |
| Dossier vide | Vu en clair et en sombre |

### PC : notes et documents

| Entrée | Verdict |
|---|---|
| Écrire, compléter un `[[lien]]`, enregistrer | OK |
| Renommer, supprimer, annuler | OK |
| Historique | Comparaison OK ; restaurer : Non, non cliqué |
| Barre Aa | Vu ; M11 |
| Copier, voir sur la carte | Vu |
| Coller une image | OK |
| Exporter une note en PDF | Impression bien appelée ; fichier non produit sans fenêtre |
| Réviser, Interroge-moi | Vu ; vrai Claude : Non |
| Listes automatiques, image distante bloquée | OK |
| Vue à côté | OK ; titre coupé |
| PDF | S'ouvre ; page grise dans ce Chromium, qui n'a pas de lecteur PDF |
| Reconnaissance du texte | Non : langue à télécharger |
| Word, Excel, CSV, schéma | OK ; saisie enregistrée dans Excel |
| Éditeur complet Excel / PowerPoint | Non : 735 Mo à télécharger |
| Export PDF de Word et Excel | Non : lance Microsoft Office |
| PowerPoint | Non : pas de fichier dans le dossier d'essai |
| Mail : lire, pièce jointe, demander à Claude | OK ; G3 |
| Pièce jointe : ranger dans mes notes | Non, non cliqué |
| Événement et fichier Drive ouverts en onglet | Non : pas de faux Drive dans le banc |

### PC : assistant

| Entrée | Verdict |
|---|---|
| Question, réponse, lien vers la note | OK |
| Liste des sources sous la réponse | Pas conclu : vide avec le faux Claude |
| Panne expliquée, Réessayer | OK |
| Conversations, nouvelle | OK |
| Modèle, effort | OK |
| Entretien de profil | Démarre ; suite : vrai Claude, Non |
| Déduire, vérifier mon profil | Vu ; vrai Claude : Non |
| Trier pour moi | Refus propre d'une réponse illisible du faux Claude ; tri réel : Non |
| Carte de profil : ajouter | OK ; M6 |
| Carte mail et réponse | OK ; M9 |
| Carte rendez-vous, carte note | OK |
| Carte tri de mails, modification d'agenda, réservation, connexion à un site | Vu ; validation : Non, non cliquée |
| Réglages : compte Claude, clé, web, mails, documents | Vu ; vrais services : Non |

### PC : fenêtres et pages à part

| Entrée | Verdict |
|---|---|
| Comptes : liste, formulaires Gmail, Outlook, Google, iCloud, École | Vu ; vraies connexions : Non |
| Compte Cortex partagé entre PC | Vu ; création : Non, un seul PC |
| Mes Dépenses, Tricount | OK avec les faux services |
| Réglages : apparence, rappels | OK ; notification Windows : Non, interdite pendant l'essai |
| Réglages : près de l'horloge, mises à jour | Non : appli Windows |
| Réglages : Mes PC, Copies de ce PC | Page vue ; copies : Non, demande un serveur et Outlook |
| Bilan : afficher, enregistrer | OK |
| Lire plus tard | Refus d'une adresse locale OK ; vraie page : Non, pas de sortie Internet |
| Saisie rapide : tâche | OK ; G2. Note rapide et lien : Non, faute de temps |
| Connexion, invitation | Vu (lien périmé bien expliqué) ; vraie session : Non, pas de mode serveur |
| Navigateur du serveur | Vu ; Non : demande le serveur |
| Impression d'un Word | Non : ouverte par l'export seulement |

### Téléphone

| Entrée | Verdict |
|---|---|
| Assistant : question, panne | OK ; M1 |
| Lire les réponses à voix haute | Case OK ; son : Non |
| Cartes : note enregistrée | OK |
| Cartes : mail, rendez-vous | Vu ; envoi essayé sur PC seulement |
| Nouvelle conversation, liste, rouvrir, supprimer | OK |
| Aujourd'hui | Défaut : G1, G5 |
| Ajouter une tâche, Annuler | OK ; rendez-vous : G2 |
| Cocher | OK ; une tâche en retard cochée disparaît aussitôt de la liste, sans « Annuler » |
| Mois | OK |
| Contrôles, reprendre un paquet | Vu |
| Réviser | OK |
| Bilan | Non : bouton présent dimanche et lundi matin seulement |
| Ajouter une dépense | Vu ; envoi essayé sur PC seulement |
| Cartes de dépenses, Tricount | Vu |
| Notes : chercher, filtrer, lire note, mail, PDF | OK ; G3, G5, M10 |
| Note rapide, journal du jour, photo | OK |
| Garder la page | Refus d'une adresse locale OK ; vraie page : Non. Noter le lien : Vu |
| Réviser, Interroge-moi sur une note | Vu ; vrai Claude : Non |
| Photo en plein écran | Non, non cliquée |
| Ce que voit Cortex, Santé | Vu |
| Voix de Cortex, mode vocal, dictée | Écran vu seulement : une autre session s'en occupe |
| Changer de personne, écran verrouillé | Non : mode serveur |
| Notifications push | Non : demande un serveur et un vrai téléphone |
| Dossier vide | Vu |
| Version complète | Défaut : M12 |

### Jamais testé ici

L'appli Windows elle-même (icône, raccourci global, notifications, mises à jour), un vrai iPhone (Safari, clavier, geste retour), les vrais Gmail, Outlook, Google, iCloud, Pronote, Mes Dépenses et Claude, le mode serveur, plusieurs PC, le Narrateur. La liste à faire à la main est dans [RECETTE.md](../RECETTE.md).
