# Accueil « Studio » — conception

## Intention

Cortex est aujourd'hui « noir, minimal » et presque immobile (cinq petites animations en tout). Son utilisateur
veut **un maximum de style et d'animations**. Deux tours de maquettes ont tranché : décorer la mise en page actuelle
ne suffit pas (jugé « moche »), il faut redessiner. La direction retenue s'appelle **Studio** : des tuiles arrondies
de tailles différentes, une grande tuile de couleur franche, de gros chiffres, du mouvement à ressort.

Cette première étape refait **l'accueil du PC** et pose la **base Studio** sur le cadre de l'appli. Les autres
écrans (notes, assistant, fenêtres, téléphone) viendront ensuite, un par un, dans le même style.

Trois demandes de l'utilisateur pèsent sur tout le reste :

1. **Tout l'accueil tient sur un écran** : « c'est chiant qu'on doive descendre pour tout voir ».
2. **Voir toute sa journée et toute sa semaine** : chaque cours avec son heure et sa salle, comme aujourd'hui,
   pas un résumé « 5 cours ».
3. Le style doit se voir : ce n'est pas une retouche.

Référence visuelle (maquette jetable, cliquable, non versionnée) :
`.superpowers/brainstorm/496-1797436195/content/studio-v5.html`, version « A · Semaine en grand », et son bouton
« Téléphone » pour l'étape suivante. La maquette fait foi pour l'allure ; ce document fait foi pour le contenu et
les règles. Ses données sont inventées.

## Buts

- L'accueil du PC en tuiles Studio, animé, sur un seul écran, dans les deux thèmes.
- La base Studio visible partout : barre de gauche en dock, panneau des notes arrondi, onglets en pastilles.
- Aucune fonction de l'accueil perdue : tout ce qui se fait aujourd'hui depuis l'accueil se fait encore.

## Hors de cette étape

- Les notes, l'éditeur, l'assistant, les fenêtres (Réglages, Comptes, corbeille…), Ctrl+P, la carte : ils gardent
  leur allure, à part ce que la base Studio change du cadre.
- La page du téléphone (`m.html`) : **étape suivante**, déjà maquettée (vue Aujourd'hui en tuiles empilées, onglets
  du bas en pastille, bulles de l'assistant). Rien n'y change ici.
- Aucune nouvelle donnée, aucune nouvelle route : l'accueil montre ce que `/api/dashboard` rend déjà.

## Ce qu'il ne faut surtout pas faire

- Une version qui ressemble à l'accueil d'aujourd'hui avec des coins ronds : c'est ce qui a été refusé.
- Des taches de couleur floues, du verre translucide, des dégradés qui bougent : refusé aussi (« surtout le verre »).
- Une animation qui gêne un geste : on ne doit jamais rater un clic sur une case ou un événement parce que la
  tuile penche, ni attendre la fin d'une animation pour agir.
- Une page d'accueil qui défile à une taille de fenêtre courante.

## Contraintes du projet

- Sans build, scripts classiques, CSP `script-src 'self'` : ni script écrit dans la page ni attribut `on…=`.
- Rien ne se charge d'Internet : ni police ni bibliothèque. Polices du système (`"Segoe UI Variable Display"`,
  puis `"Segoe UI"`, `system-ui`).
- Toute couleur de `public/style.css` est une variable définie dans les deux palettes (`:root, .keep-dark` et
  `[data-theme="light"]`), contraste 4,5:1 (`test_theme`). Les couleurs Studio s'ajoutent comme variables aux deux.
- Icônes dessinées par `icon()` ; jamais d'émoji. Tout bouton de la barre de gauche garde son libellé
  (`test_interface`). Chaque `$('#id')` d'un script existe dans la page.
- Règle de chargement des scripts (`test_load_order`).
- Git : branche `feature/accueil-studio` depuis `develop`, ligne dans `CHANGELOG.md`, suites adaptées
  (`test_page`, `test_interface`, `test_theme`, et celles qui lisent l'accueil : `test_tasks`, `test_school`,
  `test_flashcards`, `test_weekly`, `test_read_later`, `test_journal_calendar`, `test_actions_api`,
  `test_profile`), vérifications à la main dans `docs/RECETTE.md`.

## Approches

**Par où commencer**

| | Ce que ça donne | Pourquoi (pas) |
|---|---|---|
| **L'accueil d'abord** (choisi) | L'accueil en tuiles + la base Studio sur le cadre ; le reste ensuite. | On voit le résultat vite et on corrige le style sur un écran avant de le répandre. |
| Toute l'appli d'un coup | Tous les écrans changent ensemble. | Long avant de voir quoi que ce soit, risqué (1 550 lignes de style, dix suites lisent l'accueil). |
| Garder la mise en page, ajouter des animations | — | Refusé au premier tour de maquettes. |

**Comment montrer la journée entière sur un seul écran**

| | Ce que ça donne | Pourquoi (pas) |
|---|---|---|
| **A · Semaine en grand + ruban + jour qui s'ouvre** (choisi) | La semaine liste tout sur la moitié basse ; un ruban sous la date donne la forme de la journée ; un clic ouvre un jour en frise horaire. | Toute la semaine sans clic, comme l'utilisateur l'a demandé. |
| B · Colonne « Ma journée » | Aujourd'hui en frise sur toute la hauteur, les six autres jours en petit. | Les autres jours sont coupés après deux cours ; la frise se retrouve de toute façon en ouvrant un jour. |

## Le cadre (base Studio, toute l'appli)

- **Barre de gauche** (`.activity`) : un dock arrondi, détaché du bord ; chaque bouton garde son icône et son
  libellé dessous ; le bouton actif est une pastille de la couleur d'accent ; survol : léger grossissement à ressort.
- **Panneau des notes** : un panneau arrondi détaché, même fond que les tuiles ; ses lignes glissent de 3 px au survol.
- **Onglets** de la zone centrale : des pastilles ; l'onglet actif est plein (clair sur sombre, sombre sur clair).
- **Fond de l'appli** un ton plus sombre que les panneaux, pour que les tuiles se détachent.
- Arrondis : 22 px pour tuiles et panneaux, 10 à 14 px pour ce qui est dedans, pastilles entièrement rondes.

Les panneaux de droite (assistant) et les autres vues gardent leur contenu ; ils reçoivent seulement l'arrondi et
le fond du cadre, pour ne pas jurer.

## L'accueil

Une grille de 12 colonnes, deux rangées, qui remplit exactement la hauteur de la zone centrale.

```
┌─ violet ──────────────────────┐ ┌─ Contrôles ─────────┐ ┌ anneau ┐
│ Semaine 51   Nouvelle note …  │ │ Dérivées      J-2   │ │  3/8   │
│ Mercredi 16 décembre          │ │ Bac blanc     J-6   │ ├────────┤
│ ▂▂▂ ▂▂▂   ▂█▂ ▂▂▂   (ruban)   │ │                     │ │12 fiches│
│ [ + Ajouter…        Ajouter ] │ └─────────────────────┘ └────────┘
└───────────────────────────────┘
┌─ Les 7 prochains jours ───────────────────────┐ ┌ Devoirs│Tâches ┐
│ 16      17     18     19     20    21    22   │ │ ○ …            │
│ 08:00   jour   jour   19:00  17:30 jour  jour │ ├────────────────┤
│ 10:15   08:00  10:15  19:00              08:30│ │ Projets│À lire…│
│ ─14:10  …      …                              │ │ ▬▬▬▬           │
└───────────────────────────────────────────────┘ └────────────────┘
```

### Tuile violette (colonnes 1 à 6)

Fond plein de la couleur d'accent. De haut en bas :

- Pastille « Semaine N » et les liens d'aujourd'hui : Nouvelle note, Journal du jour, Carte du cerveau, Bilan de la
  semaine, Lire plus tard… (les mêmes actions qu'aujourd'hui).
- La date en très gros sur une ligne : le jour en gras, « 16 décembre » en maigre.
- **Le ruban de la journée** (nouveau) : une bande horaire. Chaque événement daté d'aujourd'hui est un bloc à sa
  place ; passé : estompé ; en cours : entouré ; un repère vertical à l'heure qu'il est, qui avance. Graduations
  toutes les deux heures. Sous la bande, une ligne de texte : par défaut le résumé qu'affiche l'accueil actuel
  (retards, à faire aujourd'hui, prochain événement, férié) ; au survol ou au focus d'un bloc, son horaire, son
  titre et son lieu. Un clic sur un bloc ouvre la fenêtre de l'événement, comme un clic dans la semaine.
  Plage : 8 h à 21 h, élargie si un événement du jour commence avant ou finit après. Événements « jour entier » :
  pas dans la bande (ils sont dans la semaine). Journée sans événement daté : la bande reste, vide, avec le repère.
- **La barre « Ajouter… »** : le formulaire actuel, entier. Ses options (Tâche / Devoir / Rendez-vous, Quand,
  heure, agenda, matière, projet, Important) s'ouvrent dans un volet **par-dessus** les tuiles du dessous quand la
  barre a le focus, sans rien pousser, et se referment quand elle le perd (et pas pendant qu'on choisit dans ce volet).

### Contrôles (colonnes 7 à 10), anneau et fiches (colonnes 11 et 12)

- **Contrôles** : une ligne par contrôle, le compte à rebours en gros (« J-2 ») dans la couleur chaude, la matière
  en barre de couleur, les mêmes boutons qu'aujourd'hui (Prévoir les révisions / Révisions prévues, Interroge-moi,
  Créer des fiches).
- **Anneau « faits aujourd'hui »** (nouveau, calculé dans la page) : *faits* = tâches et devoirs cochés aujourd'hui
  (`doneAt` = aujourd'hui) ; *total* = faits + ceux encore à faire dus aujourd'hui ou en retard. L'anneau se
  remplit en animation et avance quand on coche. Total nul : anneau vide et « rien à faire aujourd'hui ».
- **Fiches** : tuile menthe, présente dès qu'un paquet existe (comme `#dashCardsBlock` aujourd'hui). Le nombre de
  fiches à voir en gros (dues + nouvelles, comme aujourd'hui ; « à jour » quand il n'y en a pas), « Réviser » =
  « Tout réviser ». Un bouton « Paquets » ouvre un petit volet (même style que le menu d'une tâche) avec la liste
  actuelle des paquets, chacun avec son compte et son « Réviser » : la révision par paquet n'est pas perdue
  (choix du rédacteur).

### Semaine (colonnes 1 à 9, rangée du bas)

Sept colonnes, aujourd'hui un peu plus large et teinté. Chaque jour **liste tout** :

- les événements « jour entier » en étiquettes en haut ;
- chaque événement : heure, titre (deux lignes au plus), lieu ; barre de couleur de son agenda ; un contrôle en
  couleur chaude ; aujourd'hui, les passés estompés, l'en-cours entouré, et la ligne de l'heure à sa place ;
- les cours d'un emploi du temps Pronote (`lesson`) gardent le comportement d'aujourd'hui (choix du rédacteur) :
  regroupés en un bouton « N cours jusqu'à … » qu'un clic déplie un par un, avec « Regrouper les cours »
  (`lessonsGrouped`, `st.lessonsOpen`). Les événements d'un agenda ordinaire, comme ceux de l'utilisateur, sont
  toujours listés un par un. Dans le ruban et la frise, chaque cours est toujours un bloc à part ;
- puis les tâches et devoirs du jour, à cocher ; aujourd'hui, les retards sous « En retard » ;
- jours fériés, vacances, week-end, jour passé : les mêmes marques qu'aujourd'hui, redessinées.

Flèches ‹ › et « Aujourd'hui » comme maintenant. Un jour trop rempli défile **dans sa colonne**, avec un fondu en bas.

**Un jour qui s'ouvre** (nouveau) : un clic sur l'en-tête d'un jour (son numéro) l'ouvre par-dessus la tuile de la
semaine, en grandissant depuis sa colonne : à gauche sa **frise horaire** (blocs dont la hauteur suit la durée,
deux événements à la même heure côte à côte, ligne de l'heure si c'est aujourd'hui), à droite ce qu'il y a à faire
ce jour-là. « Fermer », Échap ou un clic sur un autre jour le referme. Un clic sur un bloc ouvre la fenêtre de
l'événement.

### Colonne de droite (colonnes 10 à 12, rangée du bas)

Deux tuiles à onglets, l'une sur l'autre :

- **Devoirs · n | Tâches · n** : les listes d'aujourd'hui (devoirs groupés par matière, « Afficher les N autres »).
- **Projets | À lire | Dépenses** : Projets avec leur barre d'avancement animée et « Nouveau projet » ; « À lire »
  et « Dépenses » seulement s'ils ont quelque chose. L'onglet **Dépenses** est un résumé (choix du rédacteur) : une
  ligne par dépense récurrente (nom, rythme, montant) et, si Mes Dépenses est branché, « N dépenses à envoyer » et
  le budget du mois. Un bouton « Ouvrir » montre dans une fenêtre les deux blocs actuels **entiers et inchangés**
  (`#dashSpendBlock` avec ses cartes, « Relire mes mails », et `#dashExpBlock` avec « Lire les montants des PDF ») :
  ils sont trop lourds pour une tuile de trois colonnes.

L'onglet choisi est retenu sur ce PC. Un onglet sans contenu n'apparaît pas ; une tuile dont tous les onglets
sont vides affiche son état vide actuel.

### Ce qui n'apparaît que par moments

Ces trois-là sont des **bandes fines** sur toute la largeur, au-dessus de la grille, une ligne chacune, qui prennent
leur hauteur sur la semaine. (La maquette met l'alerte dans la ligne des onglets : écarté, cette ligne est cachée
quand aucun onglet n'est ouvert, ce qui est l'état courant de l'accueil.)

- **Compte en panne** (`#dashHealth`) : une ligne par compte comme aujourd'hui, avec son point qui pulse, son
  bouton de réparation, « Comptes » et le « × » qui la cache jusqu'à ce que le problème change
  (`cortexHealthHidden`). Au-delà de deux comptes : une seule ligne « N comptes ne se mettent plus à jour » avec
  « Comptes » et « × ».
- **Bilan de la semaine** (`#dashWeekly`, dimanche et lundi matin) : sa phrase et « Voir le bilan ».
- **« Apprendre de tes dossiers »** (`#dashLearnBlock`) : une ligne qui résume (ce que Cortex propose de lire, ou
  la progression en cours) et « Voir », qui ouvre le bloc actuel entier dans une fenêtre (liste des dossiers,
  boutons, « Tout lire »), inchangé (choix du rédacteur).
- **Pas d'agenda branché** (`#dashNoCal`) : son invitation dans la tuile de la semaine, comme aujourd'hui.
- **Statistiques** (`#stats`) : en petit dans l'en-tête de la tuile de la semaine, à gauche des flèches.

### Quand une tuile manque

Les tuiles Contrôles et Fiches n'existent que s'il y a des contrôles ou des fiches dues. La rangée du haut se
réarrange, et les tuiles glissent vers leur place (transition animée) :

| Présent | Rangée du haut |
|---|---|
| Contrôles et fiches | violet 1–6 · contrôles 7–10 · anneau au-dessus des fiches 11–12 |
| Contrôles seuls | violet 1–6 · contrôles 7–10 · anneau 11–12 |
| Fiches seules | violet 1–8 · anneau au-dessus des fiches 9–12 |
| Ni l'un ni l'autre | violet 1–8 · anneau en grand 9–12 |

### Tailles de fenêtre

- La grille remplit la hauteur disponible ; la rangée du haut prend la hauteur **de la tuile violette**, la semaine
  le reste. Contrôles, anneau et fiches s'y plient : une tuile Contrôles trop remplie défile en elle-même.
- **Une autre semaine affichée** (flèches ‹ ›) : la tuile violette, son ruban et l'anneau parlent toujours
  d'aujourd'hui. `/api/dashboard` ne rend que la semaine affichée : la page garde les événements d'aujourd'hui de
  son dernier chargement de la semaine en cours, sans nouvel appel.
- Zone centrale de moins de 620 px de haut, ou de moins de 900 px de large (assistant ouvert en grand, petite
  fenêtre) : l'accueil repasse en une colonne qui défile, tuiles empilées dans l'ordre violet, contrôles, anneau
  et fiches, semaine, devoirs et tâches, projets. Seuils à ajuster par le constructeur sur un vrai écran.

## Le mouvement

| Où | Quoi |
|---|---|
| Arrivée sur l'accueil | Les tuiles montent et se posent l'une après l'autre (60 ms d'écart) ; les colonnes de la semaine suivent ; blocs du ruban, anneau et barres de projet se remplissent. Une fois par affichage de l'accueil, pas à chaque mise à jour des données. |
| Survol d'une tuile | Elle penche vers la souris avec un reflet qui la suit. Force inversement proportionnelle à sa largeur : franche sur l'anneau et les fiches, à peine visible sur la semaine. |
| Case cochée | La coche se dessine, la case rebondit, le texte se barre, l'anneau avance ; la même tâche se coche partout où elle est affichée. |
| Boutons, pastilles | S'enfoncent au clic, remontent en ressort. |
| Ruban | Le bloc survolé grossit ; le repère de l'heure avance. |
| Jour ouvert | La frise grandit depuis la colonne cliquée ; ses blocs se déplient l'un après l'autre. |
| Volet d'« Ajouter… » | Descend en ressort, par-dessus. |
| Onglets d'une tuile | Le contenu glisse de côté. |
| Tuile qui apparaît ou disparaît | Les autres glissent vers leur place (View Transitions quand le moteur les a, sinon sans animation). |
| Alerte, prochain événement | Un point qui pulse. |

Courbes : ressort `cubic-bezier(.3, 1.6, .5, 1)` pour les petits éléments, `cubic-bezier(.2, .9, .25, 1.12)` pour
les entrées ; 200 à 700 ms. **`prefers-reduced-motion: reduce`** : plus d'entrée en cascade, plus d'inclinaison, plus
de pulsation ni de rotation ; les états changent sans transition. Rien n'anime en continu à part les points qui
pulsent, le repère de l'heure et l'ornement de la tuile violette (une étoile en filigrane qui tourne très lentement).

## Couleurs

Nouvelles variables, dans les deux palettes (valeurs de la maquette, à ajuster si `test_theme` refuse un contraste) :

| Rôle | Sombre | Clair |
|---|---|---|
| Fond de l'appli | `#09090c` | `#e9e9ef` |
| Tuile, panneau | `#15151a` | `#ffffff` |
| Trait | `#26262e` | `#dedee6` |
| Fond d'un élément dans une tuile | `#25252d` | `#ececf2` |
| Texte / texte discret | `#f3f3f6` / `#8e8e9a` | `#14141a` / `#666672` |
| Accent (tuile violette) / texte dessus | `#c9c3ff` / `#0f0c26` | `#5b4fd6` / `#ffffff` |
| Pastille sur l'accent / son texte | `#0f0c26` / `#ffffff` | `#ffffff` / `#14141a` |
| Menthe (fiches) / texte dessus | `#9fe6cf` / `#06281f` | `#bdf0df` / `#06281f` |
| Chaud (J-2, retard, alerte) | `#ff9a5c` | `#c2510c` |

L'accent est celui que Cortex a déjà. Les couleurs de matière et d'agenda restent celles d'aujourd'hui.

## Ce qui ne change pas

- Les données, les routes, le format des tâches, la fenêtre d'un événement (`#evPop`), le menu d'une tâche
  (`#dashPop`), le formulaire de projet, les raccourcis, les mises à jour en direct (SSE).
- Les ids que les scripts et les tests utilisent restent, sauf raison ; un id déplacé ou retiré l'est dans la page,
  les scripts et les suites ensemble.
- L'accessibilité actuelle : tout se fait au clavier (le jour qui s'ouvre et les onglets des tuiles aussi), le
  focus reste visible, les libellés `aria` restent.

## Laissé au constructeur

- Le découpage du code (nouveau fichier de style ou section de `style.css`, aides de `dashboard.js`), les noms des
  variables et des classes.
- Les seuils exacts de repli, les durées, la force de l'inclinaison, à régler à l'œil sur le vrai accueil.
- La façon de retenir l'onglet d'une tuile (`store` de la page).
- Jusqu'où la base Studio touche les vues hors de l'accueil, tant que rien n'y est cassé ni illisible.

## Vérifier

- `test_page` : l'accueil s'affiche sans erreur, une tâche tapée dans la barre s'ajoute, une case se coche, un
  jour s'ouvre et se referme, les onglets d'une tuile changent ; pas de défilement de la page à 1440 × 900.
- `test_theme` : les nouvelles variables dans les deux palettes, contraste tenu, page claire et sombre.
- `test_interface` : libellés de la barre de gauche, ids.
- Une suite pour ce qui est calculé dans la page : l'anneau (faits / total) et la place des blocs du ruban et de
  la frise (heure → position, plage élargie, événements simultanés), en fonctions pures testables par require.
- À la main (`docs/RECETTE.md`) : l'allure et la fluidité dans l'application Windows, fenêtre petite et grande,
  assistant ouvert, « réduire les animations » de Windows, un vrai agenda chargé.
