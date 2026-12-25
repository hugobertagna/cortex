# Refonte de Cortex : le dessin

Suite de [AUDIT.md](AUDIT.md) (les numéros G1 à M12 y renvoient). Aucun code n'a changé.

**À ouvrir d'abord** : [maquettes/index.html](maquettes/index.html). Elle mène à [pc.html](maquettes/pc.html), [telephone.html](maquettes/telephone.html) et [fondations.html](maquettes/fondations.html). La barre noire du bas change l'écran, le thème et l'état (normal, vide, en cours, erreur) ; elle ne fait pas partie de Cortex. Planches : [captures/](maquettes/captures/).

**Qui a raison en cas de doute** : ce document pour le comportement, [palette.css](palette.css) pour les couleurs, [composants.css](maquettes/composants.css) pour les composants, les maquettes pour la mise en page. Les données des maquettes sont inventées ; leur analyse de phrase (`understand`) est un faux, ne pas la recopier.

## 1. L'idée

Une page de cahier. Un filet rouge fait la marge. **À gauche du filet : quand. À droite : quoi.** La même page sert à la journée, aux devoirs, aux mails, aux dépenses et à la recherche. L'étoile ✦ de Cortex est dans la marge, à l'heure qu'il est.

Cinq règles :

1. **Un seul bloc d'encre par écran** (`--ink`, réglure de cahier) : la date sur Aujourd'hui, la feuille « Ajouter », le mode vocal. Le bouton ＋ et tes messages à l'assistant sont d'encre aussi, sans réglure.
2. **Un seul bouton plein par écran** (`.b.main`) : ce qu'on fait le plus souvent là. Un second niveau est gris, un troisième est du texte.
3. **Le surligneur jaune veut dire « Cortex a compris »** : les mots lus par la case d'ajout, et un contrôle. Un mot trouvé par la recherche a une teinte plus pâle (`--mark`). Jamais pour décorer.
4. **Le rouge veut dire « en retard » ou « danger ».** Le filet a sa propre variable, plus sourde.
5. **Une chose à la fois** : une carte, une question, un geste. Une tuile vide disparaît ou dit quoi faire.

Interdits : verre translucide, dégradé qui bouge, étiquette en capitales, « · » entre deux infos (une virgule ou une phrase), émoji comme icône, texte qui bouge sous la souris.

## 2. Fondations

### Couleurs

Deux palettes complètes dans [palette.css](palette.css) : mêmes 97 variables dans les deux. Le tableau ancien → nouveau est en [annexe](#annexe--valeurs-des-variables). Dix variables sont nouvelles :

| Variable | Rôle |
|---|---|
| `--ink`, `--on-ink`, `--on-ink2` | bloc d'encre, son texte, son texte second ; identiques dans les deux thèmes |
| `--ink-well`, `--ink-well-fg`, `--ink-well-fg2` | la case d'ajout posée sur l'encre |
| `--margin` | le filet de marge |
| `--late` | en retard, erreur |
| `--hl`, `--hl-fg` | le surligneur et son texte |

Contraste mesuré : 107 paires par thème, aucune sous 4,5:1. Les plus basses : `--muted` sur `--st-today`, 4,69 en sombre et 5,17 en clair. Filet et contours de case : au moins 3:1.

Les couleurs de matières restent : `oklch(var(--sub-l) var(--sub-c) var(--h))`. Elles colorent le nom de la matière, jamais un fond.

### Lettres

- `--num: Bahnschrift, "DIN Alternate", "DIN 2014", "Roboto Condensed", system-ui, sans-serif` : date, heures, montants, compteurs, titre d'écran. Chiffres alignés (`tabular-nums`).
- `--sans: "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, Roboto, sans-serif` : tout le reste.
- Rien à télécharger. Sur Android, `--num` devient Roboto Condensed ou la police du système : c'est prévu, la mise en page ne dépend pas de la largeur des chiffres.

| Usage | PC | Téléphone |
|---|---|---|
| Date | 42/600, nombre et mois en 300 (32 sur écran bas, plus grand à partir de 1600 px) | 33 |
| Titre d'écran | 23 à 25 | 28 en `--num` |
| Montant d'une carte | 40 en `--num` | 46 |
| Lecture (note, mail) | 16/1,65 et 15/1,6, 72 et 68 caractères au plus | 17/1,6 et 16,5/1,58 |
| Ligne de liste | 14/20 | 16/22 |
| Détail | 12,5 | 14 |
| Libellé d'icône | 11 | 11,5 |

Champ de saisie au téléphone : 16 px au moins, sinon l'iPhone zoome.

### Formes, espaces, durées

- Rayons : tuile et carte à valider 20, avis et citation 14, contrôle 10, détail 6. Feuille du téléphone 26 en haut. Puce de choix : ronde.
- Espaces : 4, 8, 12, 16, 20, 28. Entre deux tuiles : 12. Marge `--gut` : 68 px sur PC, 66 au téléphone.
- Ombre : seulement ce qui flotte (carte, panneau, feuille, volet).
- `--t1` 120 ms (survol, appui), `--t2` 220 ms (bascule, volet), `--t3` 420 ms (entrée). `--ease: cubic-bezier(.2,.8,.2,1)`. `--spring` pour la coche seule.

### Composants

Classes de [composants.css](maquettes/composants.css), à reprendre telles quelles :

| Classe | Quoi | Règle |
|---|---|---|
| `.b`, `.b.main`, `.b.text`, `.b.danger` | boutons | 36 px sur PC, 44 au téléphone. Le libellé dit ce qui arrive : « Mettre à l'agenda », jamais « OK » |
| `.ib` | bouton d'icône | toujours `aria-label` et `title` |
| `.chip` | choix, filtre, source | `aria-pressed` |
| `.fact`, `.fact.miss` | ce que Cortex a compris ; ce qui manque, en tirets | un clic ouvre le choix sur place |
| `.page`, `.ln`, `.w`, `.t`, `.sec` | la page à marge | une ligne = un bouton ou une case, jamais deux cibles collées |
| `.now` | l'heure qu'il est | une seule par écran |
| `.hl`, `.found` | surligneur, mot trouvé | |
| `.ck`, `.tk`, `.sw` | case, tâche, bascule | vrais `input` |
| `.say` | avis | une phrase qui dit la cause, une qui dit ce qui est gardé, un bouton qui répare |
| `.void` | écran vide | une étoile, un fait, une phrase, un bouton au plus |
| `.sk`, `.spin` | attente | squelette pour une liste, tournant dans un bouton |
| `.pile`, `.card` | une carte à la fois | |
| `.meter` | budget du mois | gris : déjà dépensé ; accent : cette dépense ; rouge : dépasse |

Préfixer ces classes par `c-` si un nom existe déjà dans `style.css` ; la PR A2 tranche une fois pour toutes.

**Icônes** : trait 1,7, bouts ronds, 24 × 24, sans fond. Les tracés de `P` dans [common.js, repris dans pc.html](maquettes/pc.html) complètent `ICON_PATHS` de `public/app/core.js`. Le téléphone utilise les mêmes : le micro émoji disparaît.

### Mouvements

| Quand | Quoi | Durée |
|---|---|---|
| Ouvrir Aujourd'hui, une fois par ouverture | le filet se trace, l'étoile descend à l'heure, les lignes se posent l'une après l'autre (28 ms d'écart, 14 lignes au plus) | 600, 750, 420 |
| Taper dans la case d'ajout | le surligneur passe sur le mot compris | 220 |
| Ajouter | la ligne arrive à sa place et se fait surligner, puis redevient calme | 1 600 |
| Cocher | la coche se dessine, la phrase se barre, l'anneau avance | 220 et 420 |
| Valider une carte | elle part à droite ; ignorée, elle descend ; la suivante monte | 320, 260, 300 |
| Feuille du téléphone, panneau de l'assistant | glisse depuis son bord | 340, 220 |
| Mode vocal | l'étoile grossit avec ta voix, tourne quand Cortex réfléchit, bat quand il parle | continu |

Jamais à un simple redessin (`tasks`, `accounts`, `change`). `prefers-reduced-motion` coupe tout : l'état final s'affiche d'un coup, l'étoile vocale reste fixe et le texte dit la phase.

**Retiré** : l'inclinaison des tuiles et leur reflet (`dash-motion.js`, `--st-glare`). Raison : le texte bouge sous la souris pendant qu'on le lit. Le style vient maintenant de la page, pas de l'effet.

## 3. PC

### Cadre

```
┌────┬──────────────────────────────────────────────────┐
│ ＋ │ [ Rechercher                Ctrl P ]  À valider 20│ 56 px
│Auj.├──────────────────────────────────────────────────┤
│Mail│                                                  │
│Note│                   écran                          │
│Dép.│                                                  │
│Ass.│                                                  │
│    │                                                  │
│Régl│                                                  │
└────┴──────────────────────────────────────────────────┘
 84 px
```

- Barre : **Ajouter**, Aujourd'hui, Mails, Notes, Dépenses, Assistant ; en bas Réglages. Un seul bouton allumé (`aria-current="page"`). « Assistant » s'allume en plus quand son panneau est ouvert (`aria-expanded`).
- **Dépenses** n'apparaît que si Mes Dépenses ou Tricount est branché, ou si Cortex a trouvé une dépense récurrente.
- **Réglages** porte un point rouge si `troubles` ou la santé dit `bad`.
- **À valider** : le total de ce qui attend un oui (dépenses, mails, agenda, notes, profil). Caché à zéro.
- Plus de panneau gauche permanent : l'arbre est dans Notes, la liste dans Mails. 240 px de gagnés sur Aujourd'hui.

Paliers, en pixels CSS (donc zoom de Windows compris) :

| Place | Règle |
|---|---|
| ≥ 1600 | l'assistant s'ancre à droite (420 px), textes un peu plus grands |
| 1000 à 1599 | l'assistant passe **par-dessus** la page (408 px) ; il ne l'écrase plus (M7) |
| hauteur < 700 | date à 32 px, tuile Réviser resserrée (cas du 1366 × 768 à 125 %) |
| < 1000 | une colonne qui défile : journée, réviser, listes, jours suivants. Liste de 250 px dans Mails et Notes, liens d'une note cachés |

### Aujourd'hui

Toute la journée sur un écran à partir de 1000 × 600. Une tuile trop pleine défile en elle-même.

- **Bloc d'encre** : la date, une phrase, la case d'ajout. La phrase dit d'abord les retards (cliquables : ils défilent à l'écran et prennent le focus), puis le prochain rendez-vous.
- **La journée** : En retard, puis les rendez-vous dans l'ordre avec l'étoile à l'heure, puis À faire aujourd'hui. Des cours qui se suivent font une ligne (« 2 cours jusqu'à 10 h »), dépliée au clic. Un événement passé pâlit. Deux événements en même temps : deux lignes, la même heure. Un clic sur un rendez-vous ouvre `#evPop` ; sur une tâche, un menu : reporter, modifier, ouvrir la note, supprimer. L'anneau compte les tâches du jour.
- **Devoirs, Tâches, Projets, À lire** : des onglets, cachés quand ils sont vides. Choix gardé (`dashTab`).
- **Réviser** : le prochain contrôle, surligné ; « Prévoir les révisions » ; dans ⋯ : Interroge-moi, Créer des fiches, les autres contrôles. Dessous, les fiches : « Réviser » et, par l'icône, les paquets (mettre de côté, reprendre). Rien à réviser : la tuile disparaît et les listes prennent la place.
- **Les jours suivants** : six jours, flèches, « Bilan de la semaine ». Un clic sur un jour l'ouvre dans la tuile, avec sa frise. Les vacances et jours fériés sont écrits à droite de la date.

Bandes : au plus une, sous le bloc d'encre, dans cet ordre : panne d'un compte (« Reconnecter »), un dossier que Cortex propose de lire (seulement s'il contient un fichier lisible), bilan (dimanche, lundi matin). Le reste attend dans Réglages.

### Ajouter, une seule case

La même partout : bloc d'Aujourd'hui, bouton ＋ (fenêtre par-dessus l'écran en cours), saisie rapide de Windows, feuille du téléphone.

1. On tape. Les mots compris se surlignent dans la case.
2. Dessous : le type choisi, puis ce que Cortex a compris en puces. Ce qui manque est en tirets.
3. Un clic sur un autre type le force jusqu'à l'ajout. Un clic sur une puce la corrige sur place.
4. Le bouton dit où ça va.

Type choisi tout seul, première règle vraie : un lien seul → Lien à lire ; « note : » au début → Note ; un montant avec € ou euros → Dépense ; un jour ou une date **et** une heure, ou une heure seule → Rendez-vous ; une matière ou un mot d'école (DM, DS, exercice, exposé) → Devoir ; sinon Tâche. « Payer 50 € à Jules » est une Tâche : un verbe à l'infinitif au début bat le montant. « Dentiste demain » sans heure reste une Tâche, avec « Quelle heure ? » en tirets : la remplir en fait un rendez-vous.

| Type | Puces | Bouton | Entrée |
|---|---|---|---|
| Tâche | date, projet, important | Ajouter la tâche | ajoute |
| Devoir | matière, pour quand, important | Ajouter le devoir | ajoute |
| Rendez-vous | jour, heure et durée, lieu, agenda | Mettre à l'agenda | ajoute |
| Dépense | montant, date, catégorie, partagée, photo du reçu | Envoyer à Mes Dépenses | **n'envoie jamais** : met le focus sur le bouton |
| Note | journal du jour ou dossier, ouvrir en grand | Noter | ajoute (Maj+Entrée : ligne) |
| Lien à lire | garder la page, ou noter le lien | Garder la page | ajoute |

Sans agenda modifiable, Rendez-vous propose « En faire une tâche » et « Brancher un agenda ». Sans Mes Dépenses, le type Dépense est caché, et un montant reste dans la tâche.

Après : la case se vide, la ligne se pose à sa place. Si elle n'est pas visible, la confirmation actuelle de `added.js` le dit (« Coiffeur ajouté à l'agenda, vendredi 25 décembre à 15:30 », Annuler) ; elle s'efface dès qu'on retape. Échec : la phrase reste dans la case, l'avis dit pourquoi.

### Recherche, une seule

Ctrl+P, Ctrl+Maj+F ou la barre du haut. Elle réunit Recherche, « Aller à une note » et Récents.

- Vide : les cinq derniers ouverts, puis « Aller à » (carte, terminal, journal, bilan, nouveau schéma, corbeille).
- Tapée : notes et dossiers locaux tout de suite (`findEntries`), puis `/api/search` après 150 ms, groupés : Mails, Notes et fichiers, Tâches et rendez-vous. Le groupe du meilleur résultat passe en premier. Une ligne trouvée ne bouge plus sous le curseur : ce qui arrive ensuite s'ajoute dessous.
- Filtres : Tout, Notes, Mails, Rendez-vous, Fichiers ; bouton « Plus récents ».
- « Créer la note … » est toujours la dernière ligne, jamais la première (G4).
- Clavier : flèches, Entrée ouvre, Ctrl+Entrée à côté, Tab passe aux filtres, Échap ferme et rend le focus.
- « Chercher par le sens » apparaît quand il y a peu de résultats, seulement si activé.

### Mails

Liste à gauche, mail à droite. Lignes : heure ou date dans la marge, expéditeur, objet, début du texte, trombone. Groupes : Aujourd'hui, Hier, Plus tôt. Filtre par boîte. 50 mails, puis les suivants en défilant.

**Cortex ne sait pas si un mail est lu** (rien dans `mailItem`) : ne pas dessiner de non-lus. Voir la section 8.

- **Répondre** (R) : la réponse s'ouvre sous le mail, curseur dedans. « Dis à l'assistant quoi écrire » remplit le texte ; on le relit, on envoie. Il ne part jamais seul. « Copie, objet » déplie les champs. Joindre, Brouillon, Abandonner. Le texte est gardé sur ce PC tant qu'il n'est ni parti ni abandonné.
- **Envoyer** : « Part dans 5 s » et « Annuler ». Adresse jamais écrite avant : une case « Première fois que tu lui écris. Vérifie l'adresse, puis coche » **avant** le compte à rebours, bouton éteint tant qu'elle n'est pas cochée (M9).
- **Archiver** (E) : la ligne part tout de suite, la demande au service attend 5 s ; « Annuler » la remet. Fermer la page l'envoie avant.
- **En faire une tâche** (T) : la case d'ajout, avec l'objet et un lien vers le mail.
- **Demander** (A) : ouvre l'assistant sur ce mail.
- **⋯** : répondre à tous, transférer, marquer lu, corbeille (confirmation), ouvrir à côté, texte d'origine.
- Pièces jointes : inchangées (Lire, Ranger dans mes notes), sous le mail.
- Mails qui méritent un geste (`mail-actions`) : une ligne sous le mail concerné, et dans À valider.

Les touches à une lettre ne marchent que si le focus est dans la liste ou le mail, jamais dans un champ.

### À valider et Argent

Le même composant : une liste, **une** carte, « Question 1 sur 15 », flèches.

- **À valider** : s'il n'y a que de l'argent, le bouton mène droit à la première question d'Argent. Sinon : les questions sur l'argent (une ligne, qui y mène), puis mails, agenda, notes, profil. « Trier pour moi » et « Enlever les doublons » sont sous les lignes du profil (M6).
- **Argent** : trois onglets, « Mon compte », « Dépenses », « Groupes ». « Mon compte » : à gauche, un seul grand chiffre (dépensé ce mois, bloc d'encre) puis **une** question ; à droite, une seule liste, les opérations par jour (la lettre du marchand, son nom, ce qu'elle est, le montant). Rien d'autre d'affiché.
- **Un seul nombre** : « Question 1 sur 6 », la pastille « À valider » et le bouton du téléphone comptent la même chose, les questions. Un lot (« 6 dépenses sont prêtes. Tu les ajoutes ? ») est une question, une part de Tricount comptée nulle part aussi. Ni la liste, ni les filtres, ni le menu ne portent de compteur de ce qui attend ; un filtre ne change jamais les questions.
- **« Plus »**, en haut de la liste, garde tout le reste : ajouter une dépense, envoyer plusieurs, filtrer (à ajouter, à comparer, rentrées, un mois, une catégorie), récurrentes, Tricount et mails, liens à vérifier, trop vieux, déjà rangé, tri automatique, relire (avec l'heure de la dernière lecture), ouvrir Mes Dépenses. Une nouveauté de cet écran entre là, pas dans la page.
- Une ligne à ranger le dit en mots, avec un point ; « Ajouter » et sa catégorie viennent avec la souris ou le clavier, et restent sous le filtre « À ajouter ». Cliquer la ligne ouvre sa question. Rien à faire : « Rien à faire, tout est rangé. », une ligne. Pas de solde. Sans banque reliée, la liste est celle des achats des mails et de Tricount.
- **Carte de dépense** : une question en grand (« Tu l'ajoutes à tes dépenses ? »), le montant, le nom, « Pas encore dans tes dépenses » avec l'heure de la vérification, la catégorie en boutons (déjà choisie, avec sa raison), le partage proposé et « On t'a déjà remboursé ? », le budget du mois, « Ignorer » et « Ajouter » (« Ajouter, ma part 53 € » quand une part est proposée). Date, partage, relevé et « Tout modifier » sont dans « Détails ». Le formulaire entier ne s'ouvre que par « Tout modifier » (M5).
- Doublon : « C'est la même dépense ? » avec la raison ; « Oui, la même » et « Non, l'ajouter ». Fin de la pile : « Rien à faire, tout est rangé. ».
- Montant à vérifier : la carte s'ouvre avec le montant en champ, bouton éteint tant qu'il est vide. Remboursement ou devise : comme aujourd'hui, jamais prête.
- Dans la pile, un clic = une carte. Pour plusieurs, **« Envoyer plusieurs »** : une liste à cocher relue par l'utilisateur, seules les sûres cochées d'avance, les autres à part avec leur raison ; le bouton dit le nombre et le total exacts de ce qui part, et une phrase dit avant l'envoi que Cortex ne sait pas retirer une dépense partie. Pas de « Tout envoyer » sans liste.
- **« Retirer plusieurs »** (lignes du profil en double, « À valider ») suit le même modèle : « Part » et « Reste » côte à côte, tout coché sauf ce qui changerait un fait (nombre, nom, négation, personne) ou la ligne qui reste pour une autre cochée. Le bouton dit le nombre ; ici tout s'annule, dans le bilan.
- Après un clic la carte part, la ligne dit « Boulanger : ajoutée », la suivante arrive. Clavier : Entrée sur le bouton, I ignore, ← →.

Les cartes de l'assistant restent aussi dans sa conversation. C'est la même carte : validée d'un côté, elle part de l'autre (SSE `actions`).

### Notes

- Colonne : onglets « Dossiers » et « Journal » ; ＋ et ⋯ toujours visibles (M8). En bas, le dossier de notes et son menu.
- Haut : onglets des notes ; à droite Écrire, Les deux, Lire.
- Sous le titre : état d'enregistrement, **Réviser** (bouton gris, l'action pleine est l'écriture), liens, ⋯.
- Le bouton des liens montre « Dans cette note » (plan), « Notes qui en parlent », « Notes proches », et les propriétés. Il remplace le panneau droit « Liens ».
- ⋯ : interroge-moi, historique, exporter en PDF, copier, ouvrir à côté, voir sur la carte, renommer, déplacer, supprimer.
- Barre Aa : visible en Écrire. Crit, High, Med, Low et « Copier pour HackerOne » restent, dans son menu ⋯ (M11).
- Formules (`$…$`, `$$…$$`) rendues par KaTeX, encadrés `> [!note]` dessinés, PC et téléphone (M10). KaTeX est déjà dans `node_modules` : l'écrire dans `package.json`, le servir par `/vendor`, nettoyer sa sortie avec le reste. `trust: false`, `maxSize` et `maxExpand` bornés. Une formule fausse reste en texte.
- PDF, Word, Excel, PowerPoint, schéma, image : même cadre, leurs boutons dans la même barre. « 1 page », pas de « 0 mot ».

### Assistant

- Panneau à droite : Conversations, Nouvelle, Fermer. Réglages du modèle au pied de la case.
- Vide : quatre suggestions tirées de la journée (un cours, un contrôle, les mails, l'agenda). Plus d'OAuth ni de « findings » (M11).
- Cartes : une à la fois, « 1 sur 2 ». Les sources sont des puces sous la réponse.
- En cours : une ligne dit ce qu'il fait (« Cherche dans ton agenda ») ; Envoyer devient Arrêter.
- L'entretien du profil s'ouvre depuis Réglages, Assistant.

### Réglages

Une vue, dix rubriques, plus de fenêtres séparées :

| Rubrique | Contient |
|---|---|
| Apparence | thème |
| Mails et agendas | l'ancien « Comptes », Google Drive, partage entre PC |
| École | Pronote, zone de vacances, jours fériés |
| Mes Dépenses, Tricount | connexion, tricounts, « Qui es-tu ? » |
| Dossiers de notes | changer, brancher, proposés, conflits, corbeille |
| Assistant | compte Claude ou clé, web, mails, documents à lire, profil (entretien, déduire, vérifier), recherche par le sens, reconnaissance du texte |
| Rappels | inchangé |
| Ce PC | près de l'horloge, raccourci, mises à jour, copies, Mes PC, accès à distance |
| Santé de Cortex | le carnet, « Ranger » |
| Aide et raccourcis | F1 |

`#sante` et les anciens points d'entrée (`openPrefs`, `openAccounts`, `openHealth`, `toggleHelp`, `openPlaces`) ouvrent leur rubrique. Une rubrique sans pont Electron ou sans droit reste cachée, comme aujourd'hui.

### Raccourcis

Ctrl+P et Ctrl+Maj+F recherche. Ctrl+N case d'ajout sur « Note », Ctrl+Maj+N case d'ajout (Alt+N dans un navigateur, qui garde les deux autres pour lui). Ctrl+Maj+A assistant, Ctrl+Maj+J journal, Ctrl+G carte, Ctrl+, réglages, F1 aide. Ctrl+W, Ctrl+Tab, Ctrl+Maj+T, Ctrl+S et la touche du terminal (Ctrl et la touche sous Échap) : inchangés. Ctrl+K reste le lien de l'éditeur.

## 4. Téléphone

Onglets : **Aujourd'hui, Mails, Argent, Notes, Assistant** ; ＋ est dans l'en-tête de chaque écran. Il s'ouvre sur Aujourd'hui, sauf lien (`#sante`, `?web=`, partage) ou réponse en cours. Le geste retour ferme la couche du dessus (`openLayer`, `dropLayer`), jamais l'appli tant qu'il en reste une.

- Tout ce qui se touche fait 44 × 44 au moins. La case de 24 px a une zone de 48.
- L'action principale est en bas, sous le pouce. Rien d'important en haut à droite sauf recherche, ＋ et ⋯.
- `env(safe-area-inset-*)` en haut et en bas. `100dvh`. Le clavier ne cache jamais le bouton : la feuille suit `visualViewport`.
- Thème : celui du téléphone par défaut, réglable.

| Écran | Contenu et gestes |
|---|---|
| **Aujourd'hui** | En retard, les rendez-vous et l'étoile, À faire. Puis trois lignes au plus : À valider, Réviser, prochain contrôle. Puis demain et les six jours suivants (G1). Tirer pour relire |
| **Une tâche** touchée | feuille : Aujourd'hui, Demain, Lundi, Autre jour ; fait ; changer le texte ; ouvrir la note ; supprimer, avec « Annuler » |
| **Un rendez-vous** | heure ou jour, titre, demander, supprimer (confirmé). Un agenda en lecture seule dit pourquoi et n'a pas ces boutons |
| **Un contrôle** | prévoir les révisions, interroge-moi, créer des fiches |
| **＋** | la case d'ajout, avec micro et photo. La photo va dans le journal, ou avec la dépense si le type est Dépense |
| **Mails** | la liste ; un mail plein écran, « Répondre » et « Demander » en bas ; archiver, en faire une tâche et ⋯ en haut |
| **Répondre** | plein écran ; dicter ou dire quoi écrire ; envoyer attend 5 s. Fermer garde le texte |
| **À valider** | une carte ; Ignorer et l'action en bas. Pas de balayage : trop facile de se tromper avec de l'argent |
| **Argent** | un bloc d'encre : dépensé ce mois et un bouton, « Répondre aux 6 questions » ; puis le compte par jour et « Plus » (une feuille). Une ligne à décider ouvre sa carte en page, une ligne rangée une feuille |
| **Notes** | noter une idée, micro, photo ; journal du jour ; modifiées récemment ; recherche. Lire, cocher, réviser |
| **Assistant** | la conversation, l'horloge pour les anciennes, l'onde pour le mode vocal. Les `[[liens]]` et les sources s'ouvrent (M1, M2) |
| **Réviser** | la fiche ; « Montrer la réponse », puis quatre boutons avec leur délai |
| **Recherche** | la même, plein écran |
| **⋯** | une page : mois et bilan, santé, ce que voit Cortex, thème, lire à voix haute, voix, notifications, changer de personne, verrouiller |

Coupure du serveur : la dernière journée lue reste affichée, avec son âge ; les boutons qui écrivent sont éteints ; ce qui était tapé reste. Ne rien mettre dans un service worker pour cela : la mémoire de la page suffit.

### Mode vocal

Habillage seulement. La logique de la PR 39 (`public/voice-mode.js`) ne change pas, ni ses phrases, ni ses id (`#voice`, `#vmode`, `#vclose`, `#vyou`, `#vorb`, `#vstate`, `#vbot`, `#vcards`, `#vhands`, `#vtype`).

- Fond d'encre réglé, plein écran, le même dans les deux thèmes. `#vorb` : 190 px, une étoile de 132.
- `data-phase="idle"` étoile pâle ; `listen` elle suit `--lvl` et un anneau s'élargit ; `think` elle tourne ; `speak` elle bat. Si la page ne donne pas `--lvl`, valeur 0,4.
- Un souci (micro refusé, rien entendu, pas de voix) : phase `idle`, le texte existant dans `#vstate` et `#vbot`. Jamais une étoile qui bouge quand rien n'écoute.

## 5. Les mots

| Avant | Après |
|---|---|
| Demander au cerveau | Assistant |
| Comptes | Mails et agendas |
| Fantômes | Notes pas encore écrites |
| Isolées | Sans lien |
| Constellation | Notes proches |
| Hub | Page de sujet |
| Aller à une note | Rechercher |
| Garder la page / Lire plus tard | Lien à lire |

Restent : cerveau, dossier de notes, dossier branché, carte (la vue en étoiles). Pour éviter deux sens, l'écran dit « à valider », jamais « carte à valider », sauf la phrase du mode vocal, qui existe déjà.

Écrire : tutoiement, présent, phrase courte. Un bouton est un verbe, et la confirmation reprend ce verbe. Une erreur dit la cause, puis ce qui est gardé : « Pas envoyé : Gmail n'a pas répondu. Ta réponse est gardée ici. » Pas d'excuse, pas de point d'exclamation. Passer par `errors.js`.

Vides : « Rien de prévu aujourd'hui. » « Aucune boîte branchée. » « Rien à valider. » « Tout est rangé. » « Pas encore de note. » « Rien avec « attestaton ». » « Rien à revoir. » Chacun suivi d'une phrase et d'un bouton au plus.

## 6. Clavier et lecteur d'écran

- Ordre : barre, recherche, À valider, écran, panneau. Focus toujours visible (2 px `--accent`, blanc sur l'encre).
- Onglets : `role="tablist"`, flèches. Fenêtre et feuille : `role="dialog"`, `aria-modal`, focus gardé dedans, Échap, focus rendu.
- Changer d'écran met le focus sur son titre (`tabindex="-1"`).
- Liste de mails et de dépenses : flèches haut et bas, un seul arrêt de tabulation.
- Le filet, l'étoile et la réglure sont muets. L'heure est lue dans la ligne : « 11:00, Point avec le tuteur ».
- La couleur n'est jamais seule : « En retard » est écrit, un contrôle porte son mot, une carte qui dépasse le budget l'écrit.
- Case d'ajout : l'input garde le vrai texte ; le calque surligné est `aria-hidden` ; ce que Cortex a compris est annoncé (`aria-live="polite"`, 600 ms après la dernière touche).
- Couleurs forcées de Windows (`forced-colors`) : bordures sur `.b`, `.chip`, `.card` ; le calque du surligneur est coupé.

## 7. Où va chaque fonction

Inventaire de la section 7 de l'audit. **Même** : même endroit, nouveau dessin.

### PC

| Fonction | Où |
|---|---|
| Aujourd'hui, Notes | barre |
| Recherche, Récents, Aller à une note | recherche unique |
| Journal, calendrier, agenda du jour | Notes, onglet Journal ; recherche ; Ctrl+Maj+J |
| Comptes, École, partage entre PC | Réglages |
| Santé | Réglages ; bande sur Aujourd'hui en cas de panne |
| Carte 2D et 3D, ses filtres | recherche, Ctrl+G, ⋯ d'une note ; filtres repliés dans un bouton de la carte |
| Terminal, son avertissement | recherche ; menu du dossier |
| Assistant, conversations, modèle, effort | barre, panneau |
| Aide | Réglages, F1 |
| Éditer, Les deux, Lire ; onglets et leur menu | même |
| Liens entrants et sortants, plan, propriétés, constellation | bouton des liens de la note |
| Bande de mise à jour | même place, nouveau dessin |
| Arbre, glisser, nouveau dossier, replier, filtre, portée | Notes ; replier et portée dans ⋯ |
| Conflits | bandeau de Notes et de la note touchée ; Réglages |
| Menu du dossier, ouvrir un autre, brancher, gérer | bas de la colonne Notes ; Réglages |
| Corbeille | ⋯ de Notes, recherche, Réglages |
| Accès à distance, mise à jour depuis le code | Réglages, Ce PC |
| Recherche par le sens | recherche quand il y a peu de résultats ; réglage dans Assistant |
| Case d'ajout et ses options, confirmation, Annuler | bloc d'encre ; les options sont les puces |
| Liens du haut de l'accueil | case d'ajout ou recherche |
| Ajouter une dépense, sa photo | case d'ajout, type Dépense (M3) |
| Ruban de la journée | remplacé par la journée à marge, qui dit la même chose avec les titres lisibles |
| Anneau, cocher, menu de date | La journée |
| Contrôles, révisions, interroge-moi, fiches, paquets | Réviser |
| Semaine, jour ouvert, frise | Les jours suivants |
| Fenêtre d'un événement | même |
| Devoirs, Tâches, Projets, À lire | onglets |
| Dépenses à envoyer, Tricount, récurrentes, changements après envoi | écran Dépenses (M4) |
| Dossier à lire pour le profil | bande, si le dossier a de quoi lire ; Réglages, Assistant |
| Bilan | jours suivants ; recherche ; bande |
| Éditeur, versions, coller une image, exporter, listes automatiques, images distantes | même |
| Crit, High, Med, Low, copier pour HackerOne | menu ⋯ de la barre Aa |
| Réviser, Interroge-moi | bouton et ⋯ de la note |
| Vue à côté | même ; le titre passe sur sa propre ligne |
| PDF, Word, Excel, CSV, PowerPoint, schéma, image, éditeur complet, reconnaissance | même |
| Mail, pièces jointes, texte d'origine | écran Mails |
| Événement et fichier Drive en onglet | même, ouverts depuis la recherche |
| Entretien, déduire, vérifier le profil | Réglages, Assistant |
| Trier pour moi, annuler un tri, cartes du profil | À valider |
| Cartes mail, rendez-vous, note, tri de mails, réservation, connexion à un site | conversation et À valider ; réservation et connexion : conversation seulement |
| Envoi direct et son annulation | même |
| Clé, compte Claude, web, documents | Réglages, Assistant |
| Rappels, horloge, mises à jour, copies, Mes PC | Réglages |
| Saisie rapide | même fenêtre, avec la case unique (G2) |
| Connexion, invitation, changer de personne | même page, nouvelle palette ; Réglages, Ce PC |

### Téléphone

| Fonction | Où |
|---|---|
| Question, réponse, cartes, sources, nouvelle conversation | Assistant |
| Onglet Conversations | bouton horloge d'Assistant |
| Lire à voix haute, voix, notifications, thème, ce que voit Cortex, santé | ⋯ |
| Mode vocal | onde d'Assistant ; bloc « Parler avec Cortex » quand la conversation est vide |
| Dictée | ＋, Notes, Assistant, réponse à un mail |
| Tâches, retards, événements | Aujourd'hui, feuilles |
| Mois, bilan | ⋯ ; bilan aussi en ligne dimanche et lundi matin |
| Contrôles, fiches, reprendre un paquet | lignes d'Aujourd'hui ; paquets dans l'écran Réviser |
| Dépenses, Tricount, ajouter une dépense | Argent, À valider ; ＋ |
| Notes : chercher, filtres, lire, PDF, plein écran d'une photo | Notes, recherche |
| Note rapide, journal du jour, photo, galerie | Notes et ＋ |
| Garder la page, noter le lien, partage Android | ＋, type Lien ; le partage l'ouvre rempli |
| Réviser, Interroge-moi | pied d'une note |
| Changer de personne, verrouiller | ⋯ |

### Ce qui disparaît

| Quoi | Raison |
|---|---|
| « 73 notes, 83 liens, 19 tags » sur l'accueil | n'aide à rien décider ; le compte reste dans la carte |
| Inclinaison et reflet des tuiles | fait bouger le texte sous la souris |
| Ruban horaire de l'accueil | la journée à marge le remplace |
| Suggestions OAuth, findings, hunts | remplacées par la journée, les cours, les mails |
| « Version complète » du téléphone | page faite pour un PC (M12). `/bureau` reste joignable par son adresse, et le retour `?web=` marche toujours |
| Plusieurs formulaires de dépense ouverts d'un coup | une carte à la fois ; « Tout modifier » ouvre le même formulaire |

Rien d'autre ne disparaît. Une PR qui perd une fonction de ces tableaux n'est pas finie.

## 8. À décider par l'utilisateur

1. **Modifier une note au téléphone.** Les règles du produit l'interdisent aujourd'hui (seulement note rapide, photo, cases). Dessiné sans. Conseil : l'ouvrir au texte des notes Markdown du dossier de notes, avec historique et refus si la note a changé. Une PR à part, après les autres.
2. **Lu et non lu.** Cortex ne le sait pas. Le savoir demande de garder `\Seen` (Gmail) et `isRead` (Outlook) à chaque synchro. Conseil : oui, plus tard ; la liste gagnerait un vrai « nouveau ».
3. **Désarchiver.** L'archivage attend 5 s avec « Annuler ». Après, il faut aller dans la boîte. Conseil : suffisant.
4. **Le téléphone suit clair ou sombre tout seul** ; le PC reste sombre par défaut. Conseil : garder.

## 9. Ce que le serveur doit apprendre

Toutes : `X-Cortex-Chat` → 403, ajoutées à `REFUSED` de `test_routes`, permises à une session à distance. La page ne peut pas passer par `/api/actions/propose`, réservé à l'assistant.

| Route | Rôle |
|---|---|
| `GET /api/mails?box=&before=&limit=50` | liste du cache, plus récents d'abord : `{ items: [{ id, from, addr, subject, snippet, date, box, att }], boxes, next }`. Lecture : permise à l'assistant |
| `POST /api/mail/reply` `{ id, body, to, cc, subject, files, all, known, draft }` | réponse écrite par l'utilisateur, dans le fil. Reprend `deliver` et `knownAddress`. Adresse nouvelle sans `known: true` → 409 `{ unknown }`, avant tout envoi. Un second appel en cours → 409 |
| `POST /api/mail/draft-text` `{ id, ask, body }` | fait écrire le texte par l'assistant et le rend. N'écrit rien, n'envoie rien. Le mail arrive au modèle encadré (`frameResult`), sans aucun outil |
| `POST /api/mail/tidy` `{ id, op: 'archive' \| 'trash' \| 'read' }` | un seul mail, par `accounts.tidy`. Jamais de suppression définitive |
| `POST /api/tasks/edit` `{ note, line, raw, text }` | change le texte, garde date et marques ; ligne changée → 409, comme `due` |
| `GET /api/pending` | ce qui attend un oui : `{ total, spending, tricount, mail, agenda, note, profile }`, pour le compteur. Lecture seule, 403 à l'assistant (il ne voit pas les dépenses) |

`accounts.tidy` refuse pendant une synchro du compte : la route rend 409 `{ busy: true }`, la page réessaie deux fois à 5 s, puis remet la ligne et le dit.

Une boîte que Cortex ne peut pas écrire (relais Outlook d'un PC) : la liste dit `tidy: false`, `reply: true` si le relais envoie ; la page cache le bouton au lieu de le laisser échouer.

## 10. Découpage en PR

### Règles

- Une PR fusionnée arrive seule sur le serveur : **chacune laisse une appli entière**. Pas de conteneur vide, pas de bouton qui ne mène à rien.
- Deux PR d'une même vague ne changent pas le même fichier. Exceptions permises : `index.html` et `m.html`, chacune dans la section de son écran seulement.
- `CHANGELOG.md` et `CLAUDE.md` : la ligne va dans la description de la PR ; D2 les écrit.
- Chaque PR : `npm run check`, `npm run lint`, `npm test`, puis ses captures en 1366 × 768, 1093 × 614 et 390 × 844, clair et sombre, comparées à la maquette.
- Partir de `develop` à jour, qui a déjà les PR 37 et 38.

### Contrats entre les PR

Fixés ici pour que personne n'attende personne :

```js
// public/app/screens.js (B1) et public/m/core.js (A1) : même forme
registerScreen('mails', { open(args) {}, close() {} }); // close enregistre ce qui attend
goScreen('mails', { id }); // allume la barre, met le focus sur le titre

// public/add-parse.js (A4), pur, partagé page, saisie rapide, téléphone, tests
CortexAddParse.understand(text, now, { subjects, categories, canEvent, canSpend })
// → { kind, marks: [{ from, to, what }], title, date, time, end, amount, subject, category, url, important }

// public/add-box.js (A4)
CortexAdd.mount(box, { kind, submit(kind, value), mic, photo }) // → { focus(), set(text, kind), clear(), fail(message) }

// public/pile.js (A4)
CortexPile.mount(box, { items, key, card(item), main(item), skip(item), empty }) // → { set(items), next(), prev() }
```

`add-parse.js` appelle `parseQuick` et `parseExpense`, il ne les réécrit pas. Tout passe par `esc` ou `textContent`.

### Vague A : le socle

| PR | Contenu | Fichiers | Tests à changer |
|---|---|---|---|
| **A1** Couper le script du téléphone | Rien ne change à l'écran. **Attend les PR 39 et 40** (`voice-mode.js` est déjà à part) | `public/m.js` → `public/m/{core,chat,day,notes,review,spend,boot}.js` ; `m.html` | `env.js` (lecture des scripts du téléphone), `load_order`, `interface`, `self_update`, et les suites qui lisent `m.js` : added, chats, depense_main, errors, event_cards, flashcards, gate, health, hub, journal_calendar, mail_view, mes_depenses, mobile_notes, phone_photo, phone_voice, query, read_later, review_document, school, siri, tricount_cards, voice, voice_ears, voice_mode, web_actions, weekly |
| **A2** Couleurs, lettres, composants | Après A1. Toute l'appli change de peau, sans bouger une fonction. Une seule palette pour PC et téléphone | `style.css` → `public/css/{tokens,base,frame,home,notes,mails,spending,assistant,search,prefs,docs}.css` et `m-*.css` ; `theme.js` (`BG`, défaut par page), `index.html`, `m.html`, `login.html`, `capture.html`, `relay.html`, `electron/main.js` (couleur de fenêtre si écrite en dur) | theme (fichiers lus, `PAIRS`, `FIXED`), tabs, tray, updates, gate, self_update, mail_view |
| **A3** Routes du serveur | Section 9. Rien à l'écran | nouveaux `lib/routes/mails.js`, `lib/pending.js` ; `lib/routes/{index,tasks,actions}.js`, `lib/tasks.js`, `lib/accounts.js` | routes ; nouvelle `test_mails_page` (faux SMTP, IMAP, Graph) |
| **A4** Case d'ajout et pile, à part | Les trois scripts, plus la **saisie rapide de Windows**, premier usage (G2) | nouveaux `public/{add-parse,add-box,pile}.js` ; `capture.html`, `capture.js`, `core.js` (icônes) | tray, read_later ; nouvelles `test_add_parse`, `test_pile` |

A3 est en parallèle de tout. A4 se fusionne après A2.

### Vague B : les cadres, en parallèle

| PR | Contenu | Fichiers | Tests |
|---|---|---|---|
| **B1** Cadre du PC | Barre à cinq, recherche en haut, compteur, assistant par-dessus, mots changés. En attendant C3, « Mails » ouvre la recherche actuelle filtrée sur les mails ; « Dépenses » et « À valider » ouvrent leurs fenêtres actuelles ; « Réglages » a un menu vers les fenêtres actuelles | `index.html`, nouveau `public/app/screens.js`, `boot.js`, `css/frame.css`, `tabs-view.js` | interface (libellés, nombre de boutons), page, tabs, load_order, assistant_words |
| **B2** Cadre du téléphone | Cinq onglets, ＋, ouverture sur Aujourd'hui, page ⋯, feuilles. En attendant C4, « Mails » ouvre Notes filtré sur les mails. Conversations dans Assistant | `m.html`, `public/m/{core,boot}.js`, `css/m-frame.css` | interface, mobile_notes, phone_photo, phone_voice, chats, health, page |

### Vague C : les écrans, en parallèle

| PR | Contenu | Fichiers | Tests | Attend |
|---|---|---|---|---|
| **C1** Aujourd'hui, PC | section 3 ; M3, M4, M7 | `dashboard.js`, `dash-motion.js`, `dash-time.js`, `css/home.css` | page, dash_time, added, school, flashcards, weekly, theme | A3, B1 |
| **C2** Aujourd'hui, téléphone | G1, G5 (tâches, rendez-vous) | `m/day.js`, `m/review.js`, `css/m-day.css` | added, school, flashcards, journal_calendar, weekly, page | A3, B2 |
| **C3** Mails, PC | G3, G4, M9 | nouveau `app/mails.js`, `mail-attachments.js`, `css/mails.css` | mail_view, mail_attachments, outlook_attachments ; nouvelle `test_mail_reply` | A3, B1 |
| **C4** Mails, téléphone | G3 | nouveau `m/mails.js`, `css/m-mails.css` | mobile_notes, mail_view | A3, B2 |
| **C5** Dépenses et À valider, PC et téléphone | M5, M6 | `spending-view.js`, `app/{spending,tricount}.js`, `m/spend.js`, nouveau `app/pending.js`, `css/{spending,m-spend}.css` | mes_depenses, depense_main, tricount_cards, expenses, profile_sort | A3, B1, B2 |
| **C6** Assistant, PC | M9, M11 | `app/{assistant,actions,ai-settings,chats}.js`, `css/assistant.css` | event_cards, note_card, chats, errors, desktop_view, web_actions | B1 |
| **C7** Assistant et habillage vocal, téléphone | M1, M2 | `m/chat.js`, `css/{m-chat,m-voice}.css`, le balisage de `#vorb` | phone_voice, voice_mode, chats, event_cards | B2 |
| **C8** Recherche unique, PC et téléphone | G4 | `app/{search,switcher}.js`, `m/notes.js`, `css/{search,m-notes}.css` | page, mobile_notes, interface, semantic_consent | B1, B2 |
| **C9** Notes et journal, PC | M8, petits défauts | `app/{explorer,journal,documents,side-view,editor-tools}.js`, `css/{notes,docs}.css` | journal_calendar, tabs, drawing, onlyoffice, sheet_grid, review_document | B1 |
| **C10** Réglages, PC | une vue | `app/{prefs,accounts,places,vaults,health,ocr,pcs}.js`, `css/prefs.css` | health, reminders, tray, updates, ocr, self_update, relay, school | B1 |

C5 et C6 touchent toutes deux aux cartes du profil : `aiSort` et les cartes de profil passent dans `app/pending.js` par **C6**, qui se fusionne **après C5**. C'est la seule paire à enchaîner.

### Vague D : finir

| PR | Contenu | Fichiers | Tests |
|---|---|---|---|
| **D1** Formules et encadrés | M10, PC et téléphone | `package.json`, `server.js` (`/vendor`), `app/markdown.js`, `m/notes.js`, `css/docs.css` | render_safety, safe_html, mobile_notes, gate |
| **D2** Ménage et papiers | Code et styles morts, aide, `docs/RECETTE.md`, `CLAUDE.md`, changelog, passage complet | tout | tous |

### Ordre et groupes

```
PR 39, 40 ─► A1 ─► A2 ─► A4 ─┬─► B1 ─► C1 C3 C9 C10 C8 · C5 ─► C6 ─┐
             A3 (à côté) ────┴─► B2 ─► C2 C4 C7 ───────────────────┴─► D1 ─► D2
```

**À livrer proches** : B1 et B2 (mêmes mots des deux côtés) ; C1 et C2 ; C3 et C4. Une vraie version ne se publie qu'après D2.

**Si le temps manque**, l'ordre du plus utile : A3, A4, C2, C3, C4, C5, C1.

### Fini, pour chaque PR

1. Ses fonctions de la section 7 sont toutes là, essayées une par une.
2. Vide, en cours et erreur existent, avec les textes d'ici.
3. Tout se fait au clavier. Aucun `outline: none` sans remplaçant.
4. Aucune couleur hors des palettes, aucun script ni `on…=` dans une page.
5. Rien ne part sans un clic, et l'assistant reçoit 403 sur les nouvelles routes.

## 11. Ce qui n'est pas vérifié

- Les maquettes tournent dans Chromium seulement. Pas vu : Electron, vrai iPhone (Safari, clavier, encoche, DIN Alternate), vrai Android, Narrateur, couleurs forcées de Windows.
- Les mouvements ont été écrits et captés à l'arrêt, pas jugés à l'œil en vrai.
- La réponse à un mail et l'archivage n'existent pas encore côté page : les routes de la section 9 sont une proposition lue dans le code, pas essayée.
- G3, G4 et M8 ont été confirmés en lisant le code ; G1, G2 et la recherche Ctrl+P l'ont été dans un Cortex d'essai isolé, qui n'a appelé aucun service extérieur.
- Pas dessinés : terminal, carte 2D et 3D, éditeurs Word et Excel, page de connexion, copies des PC, réservation et connexion à un site. Ils gardent leur mise en page et prennent la palette.
- La liste des tests par PR vient d'une recherche dans `test/` : une suite peut manquer.

## Annexe : valeurs des variables

Tiré de `public/style.css` et de [palette.css](palette.css). « = » : inchangée. « — » : nouvelle.

| Variable | Sombre, avant | Sombre, après | Clair, avant | Clair, après |
|---|---|---|---|---|
| `--bg` | `#000` | `#15122a` | `#fff` | `#ffffff` |
| `--bg1` | `#070708` | `#1b1734` | `#f6f6f8` | `#f7f6fc` |
| `--bg2` | `#0e0e10` | `#221d40` | `#f0f0f3` | `#f1eff9` |
| `--bg3` | `#17171a` | `#2b254e` | `#e7e7ec` | `#e7e4f4` |
| `--line` | `#1a1a1d` | `#2f2953` | `#e4e4e9` | `#e2dff0` |
| `--line2` | `#26262b` | `#443c70` | `#d3d3da` | `#cbc6e0` |
| `--fg` | `#e8e8ea` | `#f1effb` | `#1b1b20` | `#1b1730` |
| `--fg2` | `#9a9aa2` | `#c0bada` | `#55555f` | `#4f4968` |
| `--fg3` | `#7b7b85` | `#a39dc2` | `#6b6b75` | `#615b7b` |
| `--accent` | `#c9c3ff` | `#b9aeff` | `#5b4fd6` | `#4a3ac7` |
| `--accent-dim` | `rgba(201,195,255,.08)` | `rgba(185,174,255,.12)` | `rgba(91,79,214,.08)` | `rgba(74,58,199,.08)` |
| `--link` | `#c9c3ff` | `#b9aeff` | `#5047c8` | `#4a3ac7` |
| `--ghost` | `#5c5c64` | `#7f78a3` | `#8e8e98` | `#8d87a6` |
| `--tag` | `#8fd8c0` | `#8fddc3` | `#157a5e` | `#0d694f` |
| `--tag-bg` | `rgba(143,216,192,.07)` | `rgba(143,221,195,.10)` | `rgba(21,122,94,.08)` | `rgba(13,105,79,.08)` |
| `--crit` | `#ff5c7a` | `#ff8dab` | `#c42347` | `#b3204f` |
| `--high` | `#ff9a5c` | `#ff9fb6` | `#a84d08` | `#b3204f` |
| `--med` | `#f2cf63` | `#f5d565` | `#836300` | `#735600` |
| `--low` | `#6fb2ff` | `#8fc0ff` | `#1f6fd1` | `#1b62bd` |
| `--ok` | `#8fd8c0` | `#8fddc3` | `#13735a` | `#0d694f` |
| `--code-bg` | `#0b0b0d` | `#110e23` | `#f4f4f7` | `#f5f4fb` |
| `--shadow` | `0 20px 60px rgba(0,0,0,.8)` | `0 18px 50px rgba(8,5,24,.6)` | `0 20px 60px rgba(20,20,40,.18)` | `0 18px 50px rgba(38,28,96,.18)` |
| `--on-fg` | `#000` | `#15122a` | `#fff` | `#ffffff` |
| `--fg-body` | `#d9d9dd` | `#e4e0f4` | `#26262c` | `#262140` |
| `--dot` | `#fff` | `#ffffff` | `#5b4fd6` | `#4a3ac7` |
| `--glow` | `rgba(201,195,255,.7)` | `rgba(185,174,255,.6)` | `rgba(91,79,214,.35)` | `rgba(74,58,199,.35)` |
| `--bg0` | `#040405` | `#110e23` | `#f1f1f4` | `#f3f1fa` |
| `--rail-bg` | `#000` | `#15122a` | `#efeff3` | `#ebe9f5` |
| `--hover` | `#111114` | `#262047` | `#eeeef2` | `#efedf8` |
| `--sel` | `#1a1a20` | `#332b62` | `#e8e6fa` | `#e4dffb` |
| `--sep` | `#3a3a42` | `#4c4478` | `#b4b4bd` | `#b5afcf` |
| `--check-line` | `#55555e` | `#857dae` | `#8e8e98` | `#837c9f` |
| `--muted` | `#97979f` | `#a39dc2` | `#66666f` | `#615b7b` |
| `--scroll` | `#1d1d21` | `#352e5c` | `#cfcfd6` | `#cdc8e2` |
| `--scroll-hover` | `#2a2a30` | `#4a4279` | `#b2b2bc` | `#b0a9cc` |
| `--frame-bg` | `#1a1a1d` | `#1b1734` | `#e9e9ee` | `#ebe9f5` |
| `--overlay` | `rgba(0,0,0,.6)` | `rgba(10,7,26,.62)` | `rgba(30,30,45,.3)` | `rgba(27,23,48,.34)` |
| `--overlay-strong` | `rgba(0,0,0,.75)` | `rgba(10,7,26,.8)` | `rgba(255,255,255,.88)` | `rgba(255,255,255,.9)` |
| `--shade` | `rgba(0,0,0,.7)` | `rgba(8,5,24,.7)` | `rgba(20,20,40,.16)` | `rgba(38,28,96,.16)` |
| `--mark` | `rgba(242,207,99,.18)` | `rgba(255,226,122,.26)` | `rgba(245,190,30,.34)` | `rgba(255,214,64,.5)` |
| `--warn` | `#f0b15a` | `#f7c56b` | `#9a5b00` | `#8a5200` |
| `--danger` | `#ff8f8f` | `#ff9fb6` | `#c42347` | `#b3204f` |
| `--del-fg` | `#ffb3c1` | `#ffb9c9` | `#a3122f` | `#9c1a43` |
| `--add-fg` | `#c4f0e1` | = | `#0f6b4f` | `#0d694f` |
| `--sub-l` | `0.82` | `0.83` | `0.48` | `0.46` |
| `--sub-c` | `0.11` | = | `0.14` | = |
| `--doc-word` | `#7fb2ff` | `#8fbcff` | `#2563c9` | `#1f5bbd` |
| `--doc-sheet` | `#7fd8a0` | `#86dcaa` | `#1b7f45` | `#17703c` |
| `--doc-slide` | `#ffa070` | `#ffab80` | `#c2410c` | `#b03a09` |
| `--doc-pdf` | `#ffb38a` | `#ffb893` | `#b4441c` | `#a83d18` |
| `--doc-other` | `#9a9aa2` | `#a39dc2` | `#6b6b75` | `#615b7b` |
| `--tint-0` | `#c9c3ff` | `#b9aeff` | `#5b4fd6` | `#4a3ac7` |
| `--tint-1` | `#9fd4ff` | = | `#1f7fc4` | = |
| `--tint-2` | `#ffd6a5` | = | `#b8660f` | = |
| `--tint-3` | `#b9f5e1` | = | `#13856a` | = |
| `--tint-4` | `#ffc2d6` | = | `#c23b72` | = |
| `--tint-5` | `#e3d9ff` | = | `#7a5fd0` | = |
| `--tint-6` | `#a8c5ff` | = | `#3563d6` | = |
| `--tint-7` | `#fff1b8` | = | `#9a7a00` | = |
| `--tint-8` | `#c2f0ff` | = | `#0e8aa8` | = |
| `--tint-9` | `#ffcfb0` | = | `#c25a24` | = |
| `--map-bg` | `#000` | `#0f0c20` | `#fbfbfd` | `#faf9fe` |
| `--map-sky` | `#ffffff` | = | `#5b4fd6` | `#4a3ac7` |
| `--map-sky-a` | `1` | = | `0.35` | = |
| `--map-core` | `#ffffff` | = | `#26262c` | `#262140` |
| `--map-label` | `#e6e6ee` | `#e9e6f7` | `#2a2a33` | `#262140` |
| `--map-ghost` | `#56565f` | `#5d567f` | `#a8a8b2` | `#a8a2c0` |
| `--map-ghost-core` | `#77777f` | `#7f78a3` | `#8e8e98` | `#8d87a6` |
| `--map-plain` | `#ffffff` | = | `#3a3a48` | `#3a3458` |
| `--map-pdf` | `#ffb38a` | `#ffb893` | `#c2581c` | = |
| `--map-doc` | `#9cc8ff` | = | `#2b6fc4` | = |
| `--map-link` | `rgba(170,180,255,0.085)` | `rgba(185,174,255,.10)` | `rgba(70,60,160,0.16)` | `rgba(74,58,199,.16)` |
| `--map-link-tag` | `rgba(143,216,192,0.10)` | `rgba(143,221,195,.12)` | `rgba(19,133,106,0.2)` | `rgba(19,133,106,.2)` |
| `--map-link-on` | `rgba(220,215,255,0.65)` | `rgba(220,215,255,.65)` | `rgba(91,79,214,0.65)` | `rgba(74,58,199,.65)` |
| `--map-link-off` | `rgba(160,170,255,0.025)` | `rgba(185,174,255,.03)` | `rgba(70,60,160,0.05)` | `rgba(74,58,199,.05)` |
| `--st-app` | `#09090c` | `#15122a` | `#e9e9ef` | `#ebe9f5` |
| `--st-tile` | `#15151a` | `#1f1a3b` | `#ffffff` | = |
| `--st-line` | `#26262e` | `#342d5a` | `#dedee6` | `#dcd8ec` |
| `--st-well` | `#25252d` | `#2a244b` | `#efeff4` | `#f3f1fa` |
| `--st-today` | `#2a2a36` | `#362e66` | `#ece9fa` | `#e9e4ff` |
| `--on-accent` | `#0f0c26` | `#17122f` | `#ffffff` | = |
| `--st-pill` | `#0f0c26` | `#17122f` | `#ffffff` | = |
| `--st-pill-fg` | `#ffffff` | = | `#14141a` | `#1b1730` |
| `--st-mint` | `#9fe6cf` | = | `#bdf0df` | = |
| `--st-mint-fg` | `#06281f` | = | `#06281f` | = |
| `--st-glare` | `rgba(255,255,255,.10)` | `rgba(255,255,255,.08)` | `rgba(255,255,255,.55)` | `rgba(255,255,255,.5)` |
| `--st-shadow` | `rgba(0,0,0,.55)` | `rgba(8,5,24,.5)` | `rgba(20,20,40,.18)` | `rgba(38,28,96,.16)` |
| `--ink` | — | `#4c3cc9` | — | `#4a3ac7` |
| `--on-ink` | — | `#ffffff` | — | `#ffffff` |
| `--on-ink2` | — | `#ddd8ff` | — | `#ddd8ff` |
| `--ink-well` | — | `#17122f` | — | `#ffffff` |
| `--ink-well-fg` | — | `#f1effb` | — | `#1b1730` |
| `--ink-well-fg2` | — | `#b3accf` | — | `#5b5575` |
| `--margin` | — | `#e0567f` | — | `#e0567f` |
| `--late` | — | `#ff9fb6` | — | `#b3204f` |
| `--hl` | — | `#ffe27a` | — | `#ffe27a` |
| `--hl-fg` | — | `#2b2100` | — | `#2b2100` |
