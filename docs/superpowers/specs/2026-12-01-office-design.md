# Word, Excel et PowerPoint dans Cortex, avec Claude à côté, et garder les versions

Date : 2026-12-01 · Statut : à valider

## Pourquoi

L'utilisateur refait son CV (un .docx). Aujourd'hui il le fait avec une conversation claude.ai d'un côté et Word de l'autre. Après chaque modification, il régénère un PDF en supprimant l'ancien, et il n'a aucun historique. Il veut faire tout cela dans Cortex, **pour toute la suite Office** (Word, Excel, PowerPoint) :

- ouvrir le fichier dans Cortex **avec son vrai rendu** ;
- deux façons de le modifier :
  - **mode « moi »** : il modifie lui-même, texte **et mise en forme** ;
  - **mode « Claude »** : il demande dans le panneau de l'assistant, et Claude modifie le fichier ;
- **l'historique des versions** du fichier et du PDF qu'il en tire.

Le CV (Word) est le premier usage et passe en premier.

## Ce qui existe aujourd'hui

- `lib/docs.js` extrait le **texte** des .docx, .xlsx, .pptx (et OpenDocument, .txt, .csv), avec un lecteur zip maison qui ne dépend que de `zlib`. `public/app.js` (`showDoc`, `docHtml`) affiche ce texte en lecture seule, avec les boutons « Ouvrir dans Word/Excel/PowerPoint », « Demander » et « Afficher dans l'Explorateur ».
- `Vault.write` (`lib/vault.js:721`) **refuse** d'écrire un document Office.
- L'assistant ne peut rien modifier. Moteur « compte Claude » (`lib/ai-claude.js`) : Claude Code en mode `-p`, avec seulement les outils en lecture de `mcp.js` (`READ_TOOLS`). Moteur « clé API » (`lib/ai.js`) : ses propres outils, dans le serveur. Un outil MCP qui doit agir dans Cortex passe par le serveur HTTP, comme `propose_profile_update` → `POST /api/profile/suggest`.
- `lib/history.js` ne garde que des versions **texte** de notes Markdown, dans `<vault>/_brain/history/<sha1(id)>/<mtime>.md`. Il en garde 100 par note et au plus une toutes les 10 minutes pendant la frappe. La fenêtre Historique (`openHistory` dans `app.js`) affiche les différences ligne à ligne et sait restaurer. Le watcher de `server.js` garde la version précédente d'une note `.md` modifiée hors de Cortex, parce qu'il a encore l'ancien texte en mémoire.
- L'interface n'a **pas d'étape de compilation** : `public/` est servi tel quel, et les bibliothèques viennent de `node_modules` via la table `/vendor/...` de `server.js`. Les PDF s'affichent avec pdf.js.

## Objectifs

1. **Word (.docx)** : le fichier s'ouvre dans un **éditeur Word intégré** à Cortex (pages, polices, couleurs, colonnes, images). **Mode moi dans Cortex** : texte et mise en forme, enregistrement automatique.
2. **Excel (.xlsx) et PowerPoint (.pptx)** : on vise aussi un **éditeur intégré à Cortex**, à choisir après un essai sur les vrais fichiers de l'utilisateur (section 3). Si aucun candidat n'est assez fidèle, le repli est : **aperçu fidèle** en lecture seule dans Cortex, et **mode moi** par « Ouvrir dans Excel / PowerPoint », avec les versions gardées par Cortex.
3. **Mode Claude pour les trois** : avec le fichier ouvert dans Cortex, l'utilisateur demande dans le panneau de l'assistant (« raccourcis mon expérience chez X », « mets la colonne C en euros », « résume la diapo 3 en trois puces »). Claude lit la structure du fichier et applique directement ses modifications de contenu et de mise en forme. La vue se recharge et montre le résultat.
4. **Historique pour les trois et pour les PDF** : chaque état est gardé, que la modification vienne de l'utilisateur dans Cortex, de Claude, de Word/Excel/PowerPoint ou d'une restauration. On peut voir une ancienne version et la restaurer.
5. **Exporter en PDF** pour les trois. Le PDF est écrit à côté du fichier, avec le même nom (`CV.docx` → `CV.pdf`), et remplace le précédent, dont la version est gardée dans **l'historique du PDF**.

## Ordre

- **Étape 1, Word** : éditeur, mode Claude, historique binaire, export PDF. Les fondations communes sont construites ici et pensées pour les trois formats : réécriture du zip, historique binaire, export par Office, verrou pendant que Claude modifie.
- **Étape 2, Excel et PowerPoint** : essai d'éditeurs intégrés (section 3), puis éditeur retenu ou aperçu fidèle, outils Claude propres à chaque format, et réutilisation des fondations.

Chaque étape se livre à part, sur sa propre branche et sa propre PR.

## Hors du projet

- Les formats OpenDocument (.odt, .ods, .odp), les anciens formats (.doc, .xls, .ppt), .txt et .csv restent comme aujourd'hui.
- Pas de suivi des modifications (track changes), de commentaires ni d'édition à plusieurs.
- Pas de comparaison visuelle entre deux versions : on affiche la version choisie, pas un diff.
- Excel, par Claude : pas d'insertion ni de suppression de lignes ou de colonnes. Il faudrait décaler toutes les formules, plages nommées et graphiques, avec un risque élevé d'abîmer le classeur. Claude écrit dans des cellules, il ne décale rien.
- Pas d'historique automatique de tous les fichiers du cerveau (voir « Quels fichiers sont suivis »).

## Ce qu'il ne faut surtout pas faire

- **Abîmer un fichier.** Après une modification, dans Cortex ou par Claude, le fichier doit toujours s'ouvrir dans Word/Excel/PowerPoint sans message de réparation, avec le même rendu pour tout ce qui n'a pas été touché. Ce que Cortex ne comprend pas doit être conservé.
- **Perdre une version.** Avant tout remplacement du fichier par Cortex (enregistrement, Claude, export PDF, restauration), l'état précédent est dans l'historique.
- **Écraser des modifications en cours.** Si l'utilisateur a des modifications non enregistrées pendant que Claude modifie, ou si Office a le fichier ouvert, on ne perd rien en silence.
- Enfreindre les règles du produit (`CLAUDE.md`) :
  - ne jamais télécharger un fichier « en ligne uniquement » sans action de l'utilisateur ;
  - n'écrire dans le vault que des choses identiques d'un PC à l'autre (aucun chemin propre à un PC).

## Contraintes

- Windows d'abord. L'appli Electron est la cible, mais `npm run serve` (navigateur) doit aussi fonctionner, au moins sans l'export PDF ni l'aperçu par Office.
- Licence du projet MIT : seules des dépendances compatibles (MIT, Apache 2.0, MPL 2.0…). Rien de payant. Rien d'AGPL **intégré à Cortex**, sauf si le propriétaire du projet accepte de passer Cortex sous AGPL (voir ONLYOFFICE, section 3). Appeler un programme installé à part (Microsoft Office, LibreOffice) ne pose pas de problème de licence.
- `npm test` doit passer sur Windows et Linux, sans vrai service. Hors Windows on ne teste ni Office/COM ni Electron : le dire là où c'est concerné.
- Une sortie de compilation n'est jamais modifiée à la main.

## Approches envisagées

### Pour Word

| | Mode moi | Pour | Contre |
|---|---|---|---|
| **A. docx-editor intégré** (choisie) | éditeur Word dans Cortex (`@docx-editor.dev/react` + `core`, Apache 2.0, React + ProseMirror) | tout se passe dans Cortex, texte et mise en forme ; ce que l'éditeur ne comprend pas est conservé | ajoute React et une étape de compilation pour ce composant ; colonnes et cadres non éditables, zones de texte en partie seulement, la mise en page peut bouger sans la bonne police |
| B. Word pour le mode moi | « Ouvrir dans Word », Cortex surveille et garde les versions | fidélité totale, léger | les retouches manuelles ne se font pas dans Cortex |
| C. ONLYOFFICE / Collabora / SuperDoc | éditeur complet | très complet | serveur de plusieurs centaines de Mo (ONLYOFFICE, Collabora) ou licence AGPL (SuperDoc) : écarté |

L'utilisateur a choisi **A**. **B reste le repli** si son CV s'affiche mal dans docx-editor (voir « Valider sur le vrai CV »). L'API de modification automatique (`@docx-editor.dev/editor-api`) et `@docx-editor.dev/docx-to-pdf` sont sous licence payante « EigenPal Pro » : on ne les utilise pas.

### Pour la suite Office

| | Mode moi Excel / PowerPoint | Pour | Contre |
|---|---|---|---|
| 1. Un éditeur libre par logiciel | Univer (Excel), une bibliothèque PowerPoint récente | tout dans Cortex, hors ligne | Univer fait payer l'import/export .xlsx ; les solutions gratuites réécrivent tout le fichier et perdent graphiques et tableaux croisés ; les éditeurs PowerPoint libres sont jeunes ; environ trois fois plus de travail |
| 2. Office pour le web dans Cortex | Word/Excel/PowerPoint en ligne, avec le compte Microsoft | rendu parfait pour les trois, peu de code | internet obligatoire, seulement les fichiers OneDrive, connexion Microsoft dans Cortex, interface de Microsoft, résultat de Claude visible après la synchronisation OneDrive |
| **3. Mélange** (choisie) | Word dans Cortex (A ci-dessus) ; Excel et PowerPoint : aperçu fidèle + « Ouvrir dans Excel / PowerPoint » | aucun risque pour les fichiers, hors ligne ; un éditeur pourra être ajouté plus tard | les retouches manuelles Excel et PowerPoint ne se font pas dans Cortex |

L'utilisateur a choisi **3**, puis a apporté une liste de suites libres. Elle a été passée en revue :

| Suite | Verdict |
|---|---|
| **LibreOffice** (MPL 2.0 / LGPL) | Retenue de deux façons : **convertisseur en PDF** sans affichage (`soffice --headless --convert-to pdf`), pour l'export et l'aperçu sans Microsoft Office ; et **ZetaOffice** (LibreOffice compilé en WebAssembly, hors ligne, pilotable en JavaScript par UNO via `zetajs`, MIT), candidat d'éditeur Excel/PowerPoint dans Cortex |
| **ONLYOFFICE** (AGPL v3) | Candidat d'éditeur : ses éditeurs web tournent dans le navigateur sans serveur (conversion `x2t` en WebAssembly, comme le projet `ranuts/document`). Meilleure fidélité libre avec les formats Microsoft. L'intégrer impose de passer Cortex sous **AGPL** : décision du propriétaire du projet |
| Apache OpenOffice (Apache 2.0) | Écartée : quasi plus développée, formats Microsoft moins bien gérés que LibreOffice |
| Collabora Online (MPL 2.0) | Écartée : serveur Linux (Docker), trop lourd pour une appli de bureau Windows |
| Calligra (GPL/LGPL) | Écartée : formats Microsoft mal gérés |
| ElixirOffice | Écartée : projet trop petit pour lui confier des fichiers |

Conséquences :
- l'étape Word ne change pas (docx-editor), sauf l'ajout de LibreOffice pour l'export PDF ;
- l'étape Excel/PowerPoint commence par un **essai d'éditeur intégré** (section 3) ; l'option 3 en devient le repli.

ZetaOffice et ONLYOFFICE **réécrivent tout le fichier** à l'enregistrement, contrairement à docx-editor. C'est pourquoi ils ne remplacent pas docx-editor pour Word, et pourquoi l'essai juge la fidélité de l'enregistrement, pas seulement l'affichage.

## Conception

### 1. Valider sur le vrai CV (début de l'étape 1)

Avant de construire le reste, intégrer l'éditeur au minimum, ouvrir le CV réel de l'utilisateur (il donne le chemin) et vérifier avec lui :
- l'affichage (colonnes, barre latérale, polices, photo) ;
- la retouche d'un texte et d'une mise en forme ;
- l'enregistrement, puis l'ouverture dans Word sans dégât.

Si le CV casse, on s'arrête et on revient vers l'utilisateur pour passer à B pour Word.

### 2. L'éditeur Word (mode moi, étape 1)

- Le composant React de docx-editor est **compilé à part**, une seule fois, en un fichier servi par `/vendor/` (par exemple avec esbuild, en devDependency). Le reste de l'interface reste sans compilation. Le fichier produit n'est pas versionné. Il est construit automatiquement pour que `npm install` puis `npm run app` / `npm run serve` / `npm run dist` fonctionnent sans étape à retenir, et le workflow de release le construit aussi. La façon exacte est laissée au builder.
- Le bundle expose une petite API sans React pour `app.js`, par exemple `CortexDocx.mount(élément, octets, { onChange, readOnly })` qui renvoie `{ save(): Promise<ArrayBuffer>, load(octets), setReadOnly(b), destroy() }`.
- **Le .docx s'ouvre directement dans l'éditeur, plus de vue texte.** La vue texte reste pour un .docx « en ligne uniquement » (bouton « Lire ce fichier » comme aujourd'hui, l'éditeur ne s'ouvre qu'une fois le fichier sur le PC).
- Barre du document : **Historique**, **Exporter en PDF**, **Ouvrir dans Word**, **Demander à Claude** (ouvre le panneau de l'assistant avec le document en contexte), **Afficher dans l'Explorateur**.
- **Enregistrement automatique** environ 1 s après la dernière modification. Côté serveur, nouvel appel `PUT /api/office` (octets du fichier) qui écrit le fichier en passant par l'historique (section 5). Indicateur « Enregistré / Enregistrement… / Erreur » dans la barre.
- **Fichier verrouillé par Word** (`EBUSY`/`EPERM` à l'écriture) : message « Le document est ouvert dans Word : ferme-le pour enregistrer depuis Cortex ». Les modifications restent dans l'éditeur et on réessaie au prochain enregistrement.
- **Modifié ailleurs pendant qu'il est ouvert** (Word, OneDrive, un autre PC) : sans modifications en attente, l'éditeur recharge tout seul. Avec des modifications en attente, on demande « Garder ma version / Prendre celle du disque », et la version écartée va dans l'historique.
- Polices : sans la police du CV sur le PC, docx-editor mesure avec une police de remplacement. On utilise les polices installées sur le PC si l'éditeur le permet, et on n'ajoute un paquet de polices que si la validation sur le CV montre que c'est nécessaire. Choix laissé au builder.

### 3. Excel et PowerPoint (mode moi, étape 2)

**3a. D'abord, un essai d'éditeur intégré**

Essai jetable, sur des .xlsx et .pptx réels de l'utilisateur (il les fournit), de deux candidats :
- **ZetaOffice** (LibreOffice en WebAssembly, `zetajs`) : à essayer en premier, pas de question de licence ;
- **ONLYOFFICE dans le navigateur** (éditeurs web + `x2t` en WebAssembly) : seulement si le propriétaire de Cortex accepte l'AGPL. Sinon, on ne l'essaie pas.

Critères, notés avec l'utilisateur :
1. **Fidélité de l'enregistrement** : après une petite modification puis un enregistrement, le fichier s'ouvre dans Excel/PowerPoint sans réparation, et graphiques, formules, tableaux croisés, animations et mises en page sont intacts.
2. Fidélité de l'affichage.
3. Retouche de texte et de mise en forme.
4. Fonctionnement **hors ligne**, sans CDN : les fichiers de l'éditeur sont livrés avec Cortex ou téléchargés une fois avec l'accord de l'utilisateur, comme le modèle de recherche par le sens.
5. Poids et temps d'ouverture acceptables dans Electron.

Résultat :
- un candidat passe : il devient l'éditeur Excel/PowerPoint de Cortex. Cette sous-section est alors complétée (intégration, enregistrement automatique, verrou pendant que Claude modifie, comme pour Word section 2) avant de coder ;
- aucun ne passe : on applique le repli 3b.

Les outils Claude (section 4), l'historique (section 5) et l'export (section 6) ne dépendent pas de ce choix.

**Résultat de l'essai (2026-12-01)** : ZetaOffice est écarté. ONLYOFFICE n'a pas été essayé, car Cortex reste sous MIT. On applique le repli 3b.
- **Enregistrement** : il détruit les fichiers riches. Sur `Supply and Demand.pptx`, après la modification d'un seul mot, le fichier passe de 19,8 Mo à 58 Ko et PowerPoint refuse de l'ouvrir. Les sons, le classeur intégré au graphique et les sections sont perdus.
- **Autres pertes** : un complément web perdu dans un autre .pptx. Dans les .xlsx, VRAI/FAUX deviennent des formules `=TRUE()` et l'aspect des graphiques change.
- **Le reste convient** (affichage proche d'Office, hors ligne possible, environ 53 Mo à télécharger), mais ne compense pas ce défaut.

Le rapport complet est resté hors du dépôt.

**3b. Repli : aperçu fidèle et « Ouvrir dans Excel / PowerPoint »**

- **Aperçu fidèle par conversion en PDF** (choix de conception) : Cortex fait convertir le fichier en PDF par Excel ou PowerPoint, sinon par LibreOffice (même mécanisme que l'export, section 6), et l'affiche dans le lecteur PDF existant. Le PDF d'aperçu est un **cache propre au PC**, hors du vault, dans `~/.cortex/data`, indexé par chemin + mtime + taille. Il est refait quand le fichier change (Claude, Excel, PowerPoint) et un indicateur « Mise à jour de l'aperçu… » s'affiche pendant ce temps.
- **Ni Office ni LibreOffice** : la vue texte actuelle (feuilles en colonnes, diapos en texte), avec la mention « Aperçu fidèle : nécessite Microsoft Office ou LibreOffice sur ce PC ». Le builder peut ajouter un rendu JavaScript sous licence MIT si un essai sur des fichiers réels montre qu'il est fiable. Ce n'est pas exigé.
- Un fichier « en ligne uniquement » n'est ni converti ni lu sans le clic « Lire ce fichier », comme aujourd'hui.
- Barre du document : **Historique**, **Exporter en PDF**, **Ouvrir dans Excel / PowerPoint**, **Demander à Claude**, **Afficher dans l'Explorateur**.
- Mode moi = « Ouvrir dans Excel / PowerPoint ». Quand l'utilisateur y enregistre, le watcher voit le changement, garde la version et rafraîchit l'aperçu.

### 4. Mode Claude (Word à l'étape 1, Excel et PowerPoint à l'étape 2)

**Outils**, dans les deux moteurs : dans `lib/ai.js` pour la clé API, et dans `mcp.js` + `READ_TOOLS` de `lib/ai-claude.js` pour le compte Claude, où ils appellent le serveur Cortex en HTTP comme `propose_profile_update`. Chaque format a une paire « lire la structure » / « modifier ».

**Word : `docx_outline(id)` / `docx_edit(id, operations[])`**
- Le plan liste les paragraphes du corps (y compris dans les tableaux et les zones de texte), chacun avec un repère stable pour la durée de l'échange, son style, son texte et ses mises en forme visibles (gras, italique, couleur, taille, police). Les en-têtes et pieds de page sont listés à part.
- Opérations possibles :
  - remplacer un passage de texte dans un paragraphe, en gardant la mise en forme du passage ;
  - remplacer tout le texte d'un paragraphe ;
  - insérer un paragraphe avant ou après un autre, en copiant le style et la mise en forme d'un paragraphe modèle ;
  - supprimer un paragraphe ;
  - mettre en forme un paragraphe ou un passage : gras, italique, souligné, couleur, taille, police, alignement, style de paragraphe.

**Excel : `xlsx_outline(id)` / `xlsx_edit(id, operations[])`**
- Le plan liste les feuilles. Pour chacune : la plage utilisée, puis les cellules non vides avec leur adresse, leur valeur, leur formule et un résumé de leur mise en forme. Au-delà d'une taille raisonnable, il pagine par plages.
- Opérations possibles :
  - écrire une valeur (texte, nombre, date, booléen) ou une formule dans une cellule ou une plage ;
  - vider des cellules ;
  - mettre en forme une plage : gras, italique, couleur du texte, remplissage, format de nombre, alignement, bordures simples ;
  - largeur de colonne ;
  - renommer une feuille.
- Après une écriture de formule, le classeur est marqué pour être **recalculé à l'ouverture**. Les valeurs en cache des formules touchées sont retirées pour ne pas afficher de chiffres faux.

**PowerPoint : `pptx_outline(id)` / `pptx_edit(id, operations[])`**
- Le plan liste les diapos. Pour chacune : ses formes contenant du texte (titre, corps, zones de texte, cellules de tableau), chacune avec un repère, ses paragraphes et leur mise en forme, plus les notes de l'orateur.
- Opérations possibles :
  - remplacer un passage ou tout le texte d'un paragraphe ;
  - insérer ou supprimer un paragraphe dans une forme (puce copiée sur sa voisine) ;
  - mettre en forme un passage ou un paragraphe (gras, italique, couleur, taille, police, alignement) ;
  - écrire les notes ;
  - **dupliquer**, **supprimer** et **déplacer** une diapo.

**Règles communes**
- Une liste d'opérations s'applique d'un coup et produit une seule version. Une opération qui ne trouve pas sa cible fait échouer tout l'appel, avec un message clair pour que Claude relise le plan : rien n'est écrit.
- **Moteur de modification maison, côté serveur** (nouveau `lib/office-edit.js`, ou un module par format). Il partage le lecteur zip de `lib/docs.js` et ajoute l'écriture du zip, en **recopiant octet pour octet toutes les parties non touchées**. Il ne dépend que de `zlib`. Exigence : un fichier modifié s'ouvre dans Office sans message de réparation.
- **Les modifications s'appliquent directement**, sans demander de confirmation, puisque c'est le mode « c'est lui ». Une version est gardée avant chaque appel, avec la raison « Claude ». Claude résume en une ligne ce qu'il a changé.
- **Claude ne modifie que le fichier ouvert dans Cortex** (choix de conception), et c'est le serveur qui l'impose, pas seulement la consigne. L'id du fichier ouvert part avec le message (contexte `note` déjà envoyé par `aiSubmit`) jusqu'à `ask()`. Le serveur retient l'id autorisé pour ce `chatId`, et les outils de modification refusent tout autre id. Pour le moteur compte Claude, `mcp.js` tourne à part : il transmet le `chatId`, reçu par sa configuration ou par un argument, et le serveur vérifie. Le fichier doit aussi être présent sur le PC (pas « en ligne uniquement ») et faire moins de `MAX_DOC_BYTES`. Pour modifier un autre fichier, l'utilisateur l'ouvre d'abord.
- **Fichier ouvert dans Office** (verrouillé) : l'outil échoue avec « Le fichier est ouvert dans Excel/PowerPoint/Word : ferme-le pour que Claude le modifie », et Claude le dit à l'utilisateur.
- **Pendant que Claude modifie** : avant d'envoyer le message, l'interface enregistre les modifications en attente (Word). La vue passe en **lecture seule** avec le bandeau « Claude modifie le document… », puis se recharge à la fin de la réponse ou dès qu'une modification arrive (événement `change` existant).
- Les consignes des deux moteurs changent : « Tu ne peux pas modifier les notes » devient « Tu ne peux pas modifier les notes ; seul le fichier Word, Excel ou PowerPoint ouvert dans Cortex peut être modifié, avec les outils *_outline puis *_edit, quand l'utilisateur le demande ».

### 5. Historique des fichiers Office et des PDF

- `lib/history.js` accepte aussi des **versions binaires** : même dossier `<vault>/_brain/history/<sha1(id)>/`, fichiers `<mtime>.docx` / `.xlsx` / `.pptx` / `.pdf`, raisons dans `meta.json`. On ne garde que **30 versions** par fichier binaire. Les notes Markdown ne changent pas.
- **Rythme pendant la frappe** (Word dans Cortex) : comme pour les notes, l'enregistrement automatique crée **au plus une nouvelle version toutes les 10 minutes**. Entre-temps, la copie « état actuel » la plus récente est **remplacée sur place** si c'est une version de frappe de moins de 10 minutes. Claude, un changement hors de Cortex (Word, Excel, PowerPoint…), une restauration et un export créent **toujours** une nouvelle version.
- **Taille** : la limite de l'historique est celle de l'édition, `MAX_DOC_BYTES` (40 Mo). Si Cortex doit remplacer un fichier qu'il ne peut pas garder en version (par exemple un PDF existant plus gros), il refuse avec un message au lieu d'écraser sans version.
- Raisons affichées : « modifié dans Cortex », « modifié par Claude », « modifié hors de Cortex », « avant restauration », « avant export PDF ».
- **Quels fichiers sont suivis.** Garder une copie de chaque fichier Office et PDF du cerveau doublerait l'espace (sources montées, OneDrive). Un fichier est donc suivi **dès que Cortex le touche** : ouvert dans Cortex (éditeur ou aperçu), modifié par Claude, PDF produit par « Exporter en PDF ». Pour un fichier suivi, l'historique contient **toujours une copie de l'état actuel** : à la première ouverture, puis à chaque changement constaté (enregistrement Cortex, Claude, ou watcher pour un changement fait hors de Cortex). Le watcher n'a pas les anciens octets en mémoire, d'où cette copie : quand Excel enregistre, l'état précédent est déjà gardé. Pas de doublon si le contenu n'a pas changé. Un fichier « en ligne uniquement » n'est jamais copié de lui-même.
- **Fichier « en ligne uniquement » à remplacer** : surtout `CV.pdf` laissé en ligne par OneDrive au moment d'« Exporter en PDF », ou un fichier à « Restaurer ». Le clic de l'utilisateur **compte comme son action** : Cortex lit le fichier (Windows le télécharge) pour en garder la version, puis le remplace. Le message de progression le précise (« récupération de l'ancien PDF depuis OneDrive… »).
- **Fichier supprimé puis recréé avec le même nom** : l'historique est rangé par id (chemin dans le cerveau), donc il continue.
- **Fenêtre Historique** pour un fichier Office ou un PDF : la liste des versions (date, raison, taille, « version actuelle » sur celle qui correspond au fichier). Une version choisie s'affiche en lecture seule :
  - Word : dans l'éditeur ;
  - PDF : dans le lecteur PDF ;
  - Excel et PowerPoint : par l'aperçu (conversion en PDF, sinon la vue texte).

  Bouton **Restaurer** : l'état actuel est gardé d'abord, puis la version est recopiée. Pas de diff.
- Identique d'un PC à l'autre : noms de version fondés sur le mtime du fichier, sans chemin propre au PC. Si deux PCs gardent la même version, ils écrivent le même nom avec le même contenu.

### 6. Exporter en PDF (les trois formats)

- Bouton « Exporter en PDF ». Le PDF est écrit à côté du fichier, même nom, extension `.pdf`. S'il existe déjà, sa version est d'abord gardée dans l'historique du PDF.
- **Conversion par Office installé** (Windows) : Word, Excel ou PowerPoint convertit le fichier sans s'afficher (automatisation COM depuis le serveur, par exemple un script PowerShell). Rendu identique à Office. Le même mécanisme sert à l'aperçu Excel et PowerPoint (section 3).
- **Sans Microsoft Office, avec LibreOffice installé** : LibreOffice convertit le fichier sans s'afficher (`soffice --headless --convert-to pdf`), avec un profil LibreOffice temporaire pour ne pas gêner un LibreOffice déjà ouvert. Rendu proche d'Office, pas identique. Vaut pour les trois formats et pour l'aperçu de la section 3b. Cortex ne télécharge ni n'installe LibreOffice.
- **Ni l'un ni l'autre** :
  - Word : impression en PDF du rendu de l'éditeur (`webContents.printToPDF` dans Electron, la boîte d'impression du navigateur en mode `serve`) ;
  - Excel et PowerPoint : export indisponible, avec le message « Nécessite Microsoft Office ou LibreOffice sur ce PC ».

  L'interface indique quel moyen a été utilisé.
- Les enregistrements en attente sont faits avant l'export.

## Ce que décide le builder

- La façon de compiler et livrer le bundle de l'éditeur Word, en respectant « marche après `npm install`, construit en release ».
- Le format exact des repères (paragraphe, cellule, forme, diapo) et du schéma JSON des opérations.
- La façon de piloter Office (PowerShell + COM ou autre) et LibreOffice, leur délai maximal, la détection de Word/Excel/PowerPoint et de `soffice.exe`, et le fait que deux conversions ne se lancent pas en même temps.
- La taille de page du plan Excel.
- Les détails de l'interface (icônes, emplacement des boutons, textes), dans le style de Cortex.
- Le découpage en suites de tests. Au minimum :
  - une suite par format pour les opérations : chaque opération, parties non touchées identiques octet pour octet, échec si la cible est introuvable ;
  - historique binaire dans `test_history.js` : suivi, copie de l'état actuel, rythme de frappe, plafond, restauration, pas de copie d'un fichier cloud ;
  - les outils des deux moteurs avec le faux serveur existant, y compris le refus d'un id autre que le fichier ouvert.

  Office/COM, `printToPDF` et l'éditeur dans Electron ne se testent pas hors Windows ni sans appli : le dire.
- Les lignes `CHANGELOG.md` dans [Non publié], et la mise à jour de `CLAUDE.md` (repères : modules de modification Office, bundle de l'éditeur, conversion par Office).

## Sources

- docx-editor : https://github.com/eigenpal/docx-editor (licence Apache 2.0 ; `editor-api`, `pro` et `docx-to-pdf` sous licence EigenPal Pro)
- Fidélité DOCX de docx-editor : https://www.docx-editor.dev/docs/2.x/docx-fidelity
- Univer, import/export .xlsx réservé à la version Pro : https://docs.univer.ai/guides/sheets/features/import-export
- Licence de SuperDoc (AGPL) : https://cdn.jsdelivr.net/npm/superdoc@2.11.0/README.md
- ZetaOffice / LibreOffice WebAssembly : https://www.theregister.com/2025/02/13/libreoffice_wasm_zetaoffice/, https://npmjs.com/package/zetajs, https://cib.de/en/?p=121893
- ONLYOFFICE Docs (AGPL v3) : https://github.com/onlyoffice/documentserver ; dans le navigateur : https://github.com/ranuts/document/wiki
