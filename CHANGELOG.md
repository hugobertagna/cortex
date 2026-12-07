# Changelog

Toutes les évolutions notables de Cortex. Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versions [semver](https://semver.org/lang/fr/).
Les notes de chaque release GitHub sont tirées d'ici (`scripts/release-notes.js`).

## [Non publié]

### Ajouté
- **Les pièces jointes Outlook / Hotmail se lisent et se rangent, comme celles de Gmail.** Sous un mail Outlook, chaque pièce jointe a sa ligne (nom, type, taille) : « Lire » affiche le texte d'un PDF, Word, Excel, PowerPoint ou texte, demandé à ta boîte à ce moment-là ; « Ranger dans mes notes » met le fichier dans le dossier « Pièces jointes » de tes notes. La recherche trouve un mail par le nom de ses pièces jointes et l'assistant les lit. Les fichiers affichés dans le texte du mail (logos, images, parfois un PDF : Outlook ne les compte pas comme pièces jointes), les mails joints et les liens OneDrive ne sont pas listés, et une copie du mail rangée dans les indésirables ou les éléments supprimés n'est jamais prise pour le vrai. Les mails déjà synchronisés ont leurs pièces jointes relevées en arrière-plan, sans rien télécharger, et un mail archivé ou déplacé depuis est retrouvé. Rien à faire : ta connexion Microsoft actuelle suffit.
- **Cortex te prévient, même sans ouvrir l'accueil.** Une notification de Windows 15 minutes avant un rendez-vous de ton agenda (une fois par rendez-vous, aussi pour chaque fois d'un rendez-vous répété, jamais pour une journée entière), le résumé de ta journée le matin (« Aujourd'hui : 3 rendez-vous, 2 devoirs à rendre, contrôle de maths », avec les tâches en retard et le jour férié ; rien si la journée est vide) et la veille d'un contrôle (« Demain : contrôle de maths », et « Réviser » s'il reste des révisions à cocher). Un clic ramène Cortex au premier plan sur l'accueil ou la note du devoir. Tout se règle dans **Réglages → Rappels** : 5 à 60 minutes avant ou aucun rappel, un rappel pour chaque cours Pronote si tu veux, l'heure du matin et de la veille, et « Essayer ». Les rappels ne font que lire ton agenda et tes tâches, sur ce PC, tant que Cortex est ouvert (même réduit) ; un rappel ne s'affiche jamais deux fois, même si l'application et un navigateur sont ouverts ensemble, et celui manqué pendant que le PC dormait ne revient pas après coup (sauf le résumé du matin, jusqu'à midi).
- **Tes notes sur le téléphone.** Sur la page du téléphone (mode serveur), le bouton **Notes** cherche dans ton cerveau au fil de la frappe (notes, PDF, documents, mails, agenda), montre les notes modifiées en dernier, ouvre une note mise en page : ses `[[liens]]` s'ouvrent au doigt, le geste retour revient en arrière, ses cases se cochent. D'un PDF ou d'un Word, tu lis le texte ; un fichier « en ligne uniquement » reste sur OneDrive (ouvre-le sur le PC). Et une **note rapide**, tapée ou dictée au micro, s'ajoute à ton journal du jour sous « ## Notes rapides », avec l'heure.
- **Une fenêtre Réglages** (menu du dossier de notes → **Réglages…**, ou Ctrl+,) rassemble les réglages de ce PC : l'apparence, les rappels et les mises à jour.
- **Tests automatiques** : à chaque push, les suites de tests tournent sur Windows et sur Linux (GitHub Actions), pour voir tout de suite ce qu'un changement a cassé.

### Modifié
- **Recette avant chaque release** : `docs/RECETTE.md` liste ce que les tests ne voient pas (Windows, l'application, les vrais comptes, plusieurs PC, le téléphone), à cocher sur un PC avant de publier.
- **Code de la page** : `public/app.js` est découpé en scripts par domaine dans `public/app/` (de `core.js` à `boot.js`, chargés dans l'ordre de `index.html`), sans changement de comportement.

### Corrigé
- **Rien d'Internet dans une réponse de l'assistant** : une image écrite avec des barres obliques inverses (`https:\\site\…`), sans barres (`https:site`), dans un `<svg>`, en fond de tableau ou par une feuille de style pouvait encore se charger toute seule, sur le PC comme sur le téléphone, et faire sortir ce que l'adresse contenait. Elles sont maintenant bloquées, et la réponse est préparée dans un document inerte avant d'entrer dans la page.
- **Historique des Word, Excel et PowerPoint** : deux versions enregistrées coup sur coup pouvaient encore s'afficher dans le mauvais ordre (l'ancienne en premier), quand l'heure de la précédente tombait à une fraction de milliseconde près.
- **README à jour** : les noms de l'installeur, les menus et les boutons sont ceux de l'application, avec ses mots (« dossier de notes », « dossier branché »).
- **Sécurité** : DOMPurify (qui nettoie l'aperçu des notes et les réponses de l'assistant) passe en 3.5 et nodemailer (l'envoi des mails Gmail) en 10.6, qui corrigent des failles connues.
- **Tests** : la suite des cartes d'action (`actions_api`) ne dépend plus de la lenteur de Windows pour marquer un fichier « en ligne uniquement » ; elle passait sous Windows mais échouait toujours sous Linux.

## [1.8.0] - 2026-12-07

### Ajouté
- **Tes conversations avec l'assistant se retrouvent.** Fermer Cortex, recharger la page ou verrouiller le téléphone n'efface plus l'échange : la conversation des dernières heures revient telle quelle, et l'assistant s'en souvient. Le bouton **Conversations** (l'horloge, en haut de l'assistant, sur le PC comme sur le téléphone) les liste toutes, les plus récentes en premier, avec une recherche dans les questions et les réponses ; un clic en rouvre une pour la continuer, deux clics sur la corbeille la suppriment. Elles restent sur ton PC, hors du dossier de notes (une réponse peut citer un mail), et l'entretien « Compléter mon profil » n'y est pas gardé.
- **Les contrôles à venir sur l'accueil.** Un devoir ou un cours qui s'appelle « Contrôle », « DS », « Interro », « Évaluation », « Bac blanc »… apparaît dans le bloc **Contrôles** des trois semaines à venir, avec le compte à rebours (« dans 2 jours ») et la date. « Prévoir les révisions » ajoute deux devoirs « Réviser : … » trois jours et la veille avant ; « Interroge-moi » ouvre l'assistant, qui cherche dans tes cours et te pose une question à la fois. Le même bloc est dans la vue Aujourd'hui du téléphone, et l'assistant en parle quand tu lui demandes ta journée.
- **Vacances scolaires et jours fériés.** Comptes → **École** : choisis ta zone (A, B, C ou Corse) et les vacances du calendrier officiel de l'Éducation nationale arrivent dans ta semaine. Les jours fériés (Pâques, Ascension, Pentecôte… et ceux d'Alsace-Moselle si tu le choisis) sont calculés sur ton PC, sans rien demander à Internet, et marqués sur l'accueil.
- **L'emploi du temps Pronote, regroupé.** Branche Pronote par son lien iCal (Comptes → École → Pronote) : Cortex ne demande jamais ton mot de passe. Les cours d'une journée tiennent sur une ligne (« 6 cours jusqu'à 15:30 · Maintenant : Maths (B12) ») qui se déplie d'un clic ; un contrôle écrit dans l'emploi du temps reste en vue.
- **L'assistant prépare une note, tu l'enregistres d'un clic.** Demande « fais-moi la liste d'affaires pour Orcières » : la note arrive sur une carte, tu la relis, tu changes son nom ou son texte, puis « Enregistrer dans mes notes ». Fini le copier-coller. Elle va dans ton dossier de notes, jamais dans un dossier branché, et ne remplace jamais une note du même nom (elle devient « Liste (2) »).
- **Les sources de l'assistant s'ouvrent d'un clic.** Sous chaque réponse, les notes, mails, événements, fichiers Google Drive, pièces jointes et pages web qu'il a lus, chacun avec son icône : un clic l'ouvre dans Cortex, ou dans le navigateur pour une page web. Sur le téléphone, les pages web et les fichiers du Drive s'ouvrent aussi.
- **Un rendez-vous s'ajoute depuis l'accueil.** Écris « match à Voiron samedi 15h30 » ou « dentiste mardi de 14h à 14h30 » dans la barre d'ajout : Cortex comprend que c'est un rendez-vous, montre le jour, l'heure de début et de fin, et l'agenda où il ira (le dernier choisi). « Ajouter » l'écrit tout de suite dans ton agenda Google, Outlook ou iCloud, sans passer par l'assistant. Une phrase sans heure reste une tâche.
- **Déplacer ou supprimer un événement d'un clic.** Sur l'accueil, un clic sur un événement de la semaine ouvre une petite fenêtre : changer son titre, son jour ou ses heures (la durée suit le début), l'ouvrir, ou le supprimer (deux clics). Ctrl+clic l'ouvre comme avant. Un agenda en lecture seule le dit au lieu de proposer les boutons.
- **Un événement qui se répète se modifie une fois.** Pour un entraînement chaque mardi, déplacer ou supprimer celui de cette semaine ne touche que cette fois, jamais la série : sur l'accueil comme sur les cartes de l'assistant (« Modifier cette fois », « Supprimer cette fois »), pour Google, Outlook et iCloud.
- **« Tout modifier » sur le téléphone.** La page mobile de l'assistant a maintenant le bouton qui valide d'un coup tous les changements d'agenda préparés, après relecture des cartes.
- **Un compte qui ne se met plus à jour se voit tout de suite.** Si une boîte Gmail, un agenda ou le Drive ne se synchronise plus, une ligne de l'accueil le dit (« Gmail ne se met plus à jour depuis 5 h : identifiants refusés… ») avec le bouton qui répare : « Reconnecter » quand Google ou Microsoft a mis fin à l'accès, « Changer le mot de passe » pour un mot de passe d'application supprimé, « Changer le lien » pour un lien d'agenda qui ne marche plus, « Réessayer » sinon. Un point orange sur « Comptes » le rappelle, et la vue Aujourd'hui du téléphone le montre aussi. Une coupure de moins de 2 h ne dérange pas, et × cache une ligne jusqu'à la prochaine erreur différente.
- **Changer le mot de passe ou le lien d'un compte sans le retirer.** Dans la fenêtre Comptes, Gmail et iCloud ont « Changer le mot de passe », un agenda par lien « Changer le lien » : Cortex vérifie le nouveau avant de le garder, puis relance la synchronisation. Un compte Outlook se reconnecte aussi d'un clic.
- **Les pièces jointes Gmail se lisent et se rangent.** Sous un mail, chaque pièce jointe a sa ligne (nom, type, taille). « Lire » affiche le texte d'un PDF, Word, Excel, PowerPoint ou texte, demandé à ta boîte à ce moment-là ; « Ranger dans mes notes » met le fichier dans le dossier « Pièces jointes » de tes notes, où il se lit et se cherche comme les autres. La recherche trouve un mail par le nom de ses pièces jointes, et l'assistant les lit (une convocation, un emploi du temps, une facture). Les mails déjà synchronisés ont leurs pièces jointes relevées en arrière-plan, sans rien télécharger. Un fichier rangé est d'abord vérifié (un faux PDF, un vieux fichier Office à macros ou un programme restent dehors) et garde la marque « venu d'Internet » : Word ou Excel l'ouvrent en mode protégé. Les conversions en PDF par Word, Excel et PowerPoint ne lancent plus jamais de macro.
- **Corbeille avec « Remettre à sa place ».** Supprimer une note ne demande plus de confirmation : elle part à la corbeille et le message propose « Annuler ». Menu du dossier de notes (en bas à gauche) → **Corbeille…** : tout ce que tu as supprimé, du plus récent au plus ancien, avec son dossier d'origine. « Remettre à sa place » la replace dans son dossier (recréé s'il a disparu ; si une note du même nom est apparue depuis, celle qui revient s'appelle « (restaurée) »). « Supprimer définitivement » et « Vider la corbeille » demandent confirmation. Un fichier d'un dossier branché va dans la corbeille de ce dossier (ou du OneDrive qu'il contient), sans jamais être déplacé vers ton dossier de notes ni téléchargé s'il est « en ligne uniquement », et il y revient même si le dossier a été rebranché sous un autre nom. Ce qui venait d'être tapé est enregistré avant la suppression : « Annuler » le rend aussi.
- **« Réessayer » quand l'assistant échoue.** Si Claude est surchargé, si la connexion coupe ou si un problème passager l'arrête, la réponse le dit en français avec un bouton qui repose la même question. Si l'assistant avait déjà noté une tâche ou préparé une carte, il n'y a pas de bouton (elle serait notée deux fois) : la réponse dit de vérifier avant de redemander.

### Corrigé
- **Un agenda Google connecté deux fois n'affiche plus chaque événement en double.** Quand le même agenda est branché par son lien iCal et par la connexion Google, Cortex ne montre que les événements de la connexion Google et le dit dans la fenêtre Comptes. Retirer la connexion fait réapparaître ceux du lien.
- **Une modification d'agenda se voit tout de suite**, même si une synchronisation était déjà en cours au moment du clic : une autre suit.
- **« samedi 19 » donne le samedi 19**, et non plus le samedi qui vient avec un « 19 » laissé dans le texte. Si ce jour n'est pas un samedi, Cortex garde le samedi qui vient et ne propose pas de rendez-vous à une date devinée.
- **Un double clic sur une carte d'agenda n'écrit jamais deux fois le même événement.**
- **« Nouveau dossier », « Renommer / déplacer » et le nom du PC marchent dans l'application.** Ils ouvraient la boîte de saisie du navigateur, que l'application Windows n'affiche pas : rien ne se passait. Une petite fenêtre de Cortex demande maintenant le nom, avec le nom actuel déjà sélectionné.
- **Les erreurs s'affichent en français**, avec ce qu'il faut faire : « Pas de connexion à Internet » au lieu de « fetch failed », « Cortex ne répond pas » au lieu de « Failed to fetch », l'heure de retour quand la limite du compte Claude est atteinte, un fichier occupé par un autre programme, un PDF protégé par un mot de passe… Les messages restent affichés assez longtemps pour être lus (plus longtemps s'ils sont longs, et pas pendant que la souris est dessus), et proposent « Réessayer » quand cela peut marcher. Une note pas encore enregistrée le dit avec le bouton.
- **Un texte trop long envoyé à Cortex donne un message clair** (« C'est trop gros pour être envoyé à Cortex en une fois ») au lieu d'une erreur de connexion.
- **Un compte Google ou Outlook à reconnecter le reste**, même si une coupure d'Internet a suivi : « Reconnecter » ne disparaissait plus seulement après une vraie connexion.

## [1.7.0] - 2026-12-07

### Ajouté
- **Google Agenda modifiable par l'assistant.** Comptes → Agenda Google → « connexion officielle Google » : tu te connectes sur la page de Google (la même inscription que pour Google Drive, avec l'API « Google Calendar » activée dans ton projet), et Cortex lit tes agendas Google par l'API au lieu du lien iCal. L'assistant peut alors y ajouter, déplacer ou supprimer un événement, comme il le faisait déjà pour iCloud et Outlook : chaque changement arrive sur une carte, et rien ne bouge dans ton agenda sans ton clic. Un agenda qu'on t'a seulement partagé reste en lecture seule, et la carte le dit. Le lien iCal reste possible, en lecture seule.
- **« Tout modifier ».** Quand l'assistant prépare plusieurs changements d'agenda d'un coup (les horaires de tous tes matchs, par exemple), un bouton les valide tous en un clic, après que tu as relu les cartes.
- **L'assistant sait mettre à jour une série d'événements.** Sa consigne : retrouver les événements, lire chaque nouvel horaire à la source (une page d'un site que tu as autorisé, un mail, un document), ne préparer une carte que pour ce qui change vraiment, et finir par un tableau de ce qu'il a changé et de ce qu'il n'a pas pu vérifier.
- **L'assistant cherche partout dès la première recherche.** Quand un compte Google Drive est connecté, sa recherche dans le cerveau interroge aussi Google, qui regarde **dans** les fichiers du Drive (les tiens et ceux qu'on t'a partagés) : un document partagé qui répond à la question remonte tout de suite, à côté des notes, des mails et de l'agenda, sans que tu aies à dire « c'était dans mon Drive ». Sa consigne change avec : regarder les notes, les mails, l'agenda et le Drive avant de conclure, recommencer avec d'autres mots si rien ne sort, et quand deux sources se contredisent, le dire et retenir la plus récente.
- **Recherche dans Google Drive plus souple.** Les petits mots (« le », « de », « mon »…) ne comptent plus, et quand peu de fichiers contiennent tous les mots, ceux qui n'en contiennent qu'une partie suivent : « caution chèque Orcières » trouve le compte rendu qui parle de chèques de caution sans nommer la station.
- **Un long document du Drive se lit par passages.** L'assistant peut demander seulement ce qui entoure les mots qu'il cherche, ou lire le texte par parties : il ne reçoit plus d'un coup un texte trop long pour lui. Le texte reste en mémoire quelques minutes pour les parties suivantes, jamais sur le disque.
- **« Déduire de mon cerveau ».** Le bouton qui complétait ton profil à partir de tes notes relit maintenant tout ce que tu as connecté : notes, dossiers branchés, mails de chaque boîte, agenda et Google Drive. Il reste là une fois le profil rempli, à côté de « Compléter mon profil ». Comme avant, l'assistant ne fait que proposer : tu acceptes ou non chaque ligne.
- **L'assistant propose de corriger ton profil.** Quand une source contredit une ligne de ta note « Moi » ou d'une fiche, il ne te dit plus « pense à corriger » : il propose la nouvelle ligne à la place de l'ancienne, et tu cliques sur « Remplacer ».

## [1.6.0] - 2026-12-06

### Ajouté
- **Google Drive : « Reconnecter » en un clic.** Quand Google met fin à l'accès (tous les 7 jours tant que ton inscription Google reste en mode « Test »), la ligne du compte le dit et montre un bouton **Reconnecter** : la page Google s'ouvre, tu autorises, et c'est reparti, sans rechoisir le fichier ni refaire tes réglages. Cortex le signale dès qu'il s'en aperçoit, même en lisant un fichier, et refuse une reconnexion faite avec un autre compte Google.

## [1.5.0] - 2026-12-06

### Ajouté
- **Google Drive, avec ce qu'on t'a partagé** : dans Comptes → Ajouter → **Google Drive**, tu te connectes sur la page de Google (Cortex ne voit jamais ton mot de passe) et Cortex connaît les fichiers **partagés avec toi**, y compris ceux rangés dans les dossiers partagés, sans avoir à créer un raccourci pour chacun. Une case ajoute tes propres fichiers.
  - **Lecture seule** : Cortex ne demande à Google que le droit de consulter. Rien n'est modifié, déplacé ni supprimé dans ton Drive.
  - **Le contenu reste chez Google** : Cortex garde la liste (nom, propriétaire, qui l'a partagé, date), pas les fichiers. Un fichier n'est lu que quand tu cliques « Lire le contenu », ou quand l'assistant en a besoin pour te répondre ; ce texte n'est pas enregistré dans tes notes.
  - **Dans la recherche et l'assistant** : `type:drive` dans la recherche ; l'assistant cherche dans ton Drive (Google cherche aussi dans le texte des fichiers) et lit un Google Docs, Sheets, Slides, PDF, Word, Excel ou PowerPoint pour te répondre.
  - **Une inscription à faire une fois** : Google demande que tu inscrives Cortex dans ton propre projet Google Cloud (gratuit, environ 10 minutes, guide dans la fenêtre). Tant que cette inscription reste en mode « Test », Google redemande la connexion tous les 7 jours. La connexion se fait depuis le PC où Cortex tourne, pas depuis le téléphone.

### Corrigé
- Un mail ou un événement ouvert dans un onglet affiche son objet en titre, plus son identifiant technique.

## [1.4.1] - 2026-12-06

### Corrigé
- **Google Drive : plus rien n'est téléchargé à ton insu.** Les fichiers de « Google Drive pour ordinateur » ne portent pas la marque « en ligne uniquement » que pose OneDrive : en branchant le disque, Cortex les aurait tous lus, donc téléchargés. Sur ce disque, chaque fichier compte maintenant comme « en ligne uniquement » : il se trouve par son nom, et n'est lu que quand tu cliques « Lire ce fichier ». Cortex retient sur ce PC ce que tu lui as demandé de lire (et ce qu'il a écrit lui-même), tant que le fichier n'a pas changé. Si la vérification échoue, un fichier Google Drive n'est pas lu pour autant.

## [1.4.0] - 2026-12-06

### Ajouté
- **Des onglets, comme dans un éditeur de code** : ce que tu ouvres à gauche (note, PDF, Word, Excel, mail, la carte) s'ouvre dans un onglet en haut de la page, que tu fermes par sa croix, un clic de molette ou **Ctrl+W**.
  - **Aperçu** : un simple clic ouvre un aperçu, au nom en italique, que le clic suivant remplace : on feuillette sans empiler les onglets. Il reste ouvert dès que tu le modifies, que tu double-cliques le fichier ou l'onglet, ou par clic droit → « Garder ouvert ». Une note créée, le journal du jour et une note choisie par Ctrl+P restent ouverts d'office.
  - **Tableau de bord** : quand le dernier onglet est fermé, tu reviens sur « Aujourd'hui ». La petite maison à gauche des onglets (ou Ctrl+Maj+D) y va sans rien fermer.
  - **Au quotidien** : Ctrl+Tab et Ctrl+Maj+Tab passent d'un onglet à l'autre, chacun retrouve l'endroit où tu l'avais laissé, clic droit pour « Fermer les autres » ou « Tout fermer », deux notes du même nom montrent leur dossier, les onglets suivent un renommage et reviennent à la prochaine ouverture de Cortex. Ouvrir une note depuis la carte ne ferme plus la carte.
  - **Ranger et rattraper** : un onglet se glisse à la souris à un autre endroit de la rangée, et **Ctrl+Maj+T** rouvre le dernier onglet fermé (aussi après « Fermer les autres » ou « Tout fermer »).
- **Une seconde note à côté** : **Ctrl+clic** sur un fichier ou un lien, ou clic droit → « Ouvrir à côté », affiche une note, un PDF, un Word ou un Excel à droite de celle que tu écris. Elle reste là quand tu changes d'onglet, sa largeur se règle en glissant son bord, et le bouton aux deux flèches l'échange avec la note de gauche. Elle est en lecture seule : pour la modifier, passe-la à gauche.
- **L'assistant propose la recherche par le sens** : quand elle est éteinte, son panneau explique ce qu'elle apporte et ce qu'elle télécharge (un modèle d'environ 280 Mo, une seule fois), avec « Activer » et « Plus tard ». Rien n'est téléchargé sans ton clic.
- **Un cloud qui manque, expliqué** : la fenêtre « Dossiers branchés » dit quoi faire quand Google Drive, OneDrive, Dropbox ou iCloud n'est pas dans la liste (installer l'application du cloud sur le PC, puis le cocher), et rappelle qu'une adresse Gmail ajoutée dans Comptes ne donne que les mails et l'agenda. L'assistant l'explique aussi au lieu de répondre qu'il n'a « pas accès ».
- **Une grille pour les Excel** : un classeur s'ouvre maintenant comme un tableau, sans rien installer. Tu cliques une cellule, tu tapes, c'est enregistré dans le fichier (et gardé dans l'historique).
  - **Comme dans Excel** : flèches, Tab et Entrée pour se déplacer, F2 ou double-clic pour modifier, Échap pour abandonner, Suppr pour vider, Ctrl+Z / Ctrl+Y pour annuler et rétablir, Ctrl+C / Ctrl+X / Ctrl+V (aussi depuis ou vers Excel), sélection à la souris ou avec Maj, onglets des feuilles en bas, barre de formule en haut.
  - **Tu écris en français** : `=SOMME(B2:B10)`, `=SI(A1>1,5;"oui";"non")`, `12,5`, `15 %`, `3 €`, `06/12/2026`, `vrai`. Les totaux qui dépendent d'une cellule changée se mettent à jour tout de suite (somme, moyenne, min, max, nb, nb.si, somme.si, si, arrondi, texte, dates…). Une formule que Cortex ne sait pas calculer garde son dernier résultat, en gris, et Excel la recalcule à l'ouverture.
  - **Aperçu** et **Éditeur complet** restent dans la barre : l'aperçu montre le classeur comme Excel l'imprimerait (graphiques, mise en page) ; l'éditeur complet (ONLYOFFICE, à télécharger) sert aux graphiques, à la mise en forme, aux lignes et colonnes à insérer.
  - **Garde-fous** : un titre de colonne de tableau, une cellule sous une fusion ou une formule mal écrite sont refusés avec la raison ; un classeur ouvert dans Excel n'est pas écrasé ; pendant que l'assistant modifie le classeur, la saisie attend.
- **Modifier les Excel et PowerPoint dans Cortex** : un bouton **Modifier** ouvre le classeur ou la présentation dans ONLYOFFICE, un éditeur complet (formules, graphiques, tableaux, mise en forme, diapositives, notes, animations), en français, sans quitter Cortex.
  - **Enregistrement** : Ctrl+S ou « Enregistrer », et tout seul 30 secondes après une modification et quand tu quittes le fichier. Chaque version reste dans l'historique. Si le fichier a changé ailleurs entre-temps (Excel, OneDrive, un autre PC), Cortex te demande quelle version garder au lieu d'écraser.
  - **Avec l'assistant** : quand Claude modifie le fichier ouvert, tes changements sont enregistrés d'abord, l'éditeur passe en lecture seule le temps qu'il travaille, puis affiche le résultat.
  - **Téléchargé une fois, à ta demande** : l'éditeur n'est pas dans l'installeur. Au premier clic, Cortex explique d'où il vient et le télécharge (735 Mo, puis 545 Mo sur le disque, dans les données locales et jamais dans le vault). Sans lui, l'aperçu et « Ouvrir dans Excel / PowerPoint » restent là. Il se supprime depuis le bouton ⓘ de la barre.
  - **Tenu à l'écart** : c'est la version d'un projet indépendant (onlyoffice-web-comp, licence AGPL-3.0), pas celle de l'éditeur officiel. Cortex télécharge un commit précis, vérifie les fichiers reçus par une empreinte, et les fait tourner sur une adresse à part de ton PC, sans accès à tes notes, à tes mails ni à Internet. Il ne reçoit que le fichier que tu ouvres, et ce qu'il rend est contrôlé avant d'être écrit. Indisponible en mode serveur (accès à distance).
- **Tableau de bord « Aujourd'hui »** : la page d'accueil de Cortex montre ta journée et ta semaine. On y revient par le point lumineux en haut de la barre d'icônes, ou **Ctrl+Shift+D**.
  - **Ajout rapide** : tu écris (ou tu dictes avec Win+H) « DM de maths pour jeudi », « appeler mamie demain », « Physique : exercices 3 et 4 pour le 12 !! » ; Cortex comprend la date, reconnaît un devoir et sa matière, et marque l'urgence. Tu peux corriger le type, la date, la matière, le projet avant d'ajouter.
  - **La semaine** : sept jours en colonnes comme un agenda, avec tes rendez-vous (Google, Outlook, iCloud), tes tâches et tes devoirs du jour, ce qui est en retard en tête d'aujourd'hui, et la ligne de l'heure qu'il est.
  - **Devoirs** rangés par matière, **Tâches** triées par échéance, **Projets** avec leur avancement, leur prochaine étape et leur échéance. Une case se coche, une date se change ou une tâche se supprime d'un clic.
  - **Tes tâches restent tes notes** : une tâche est une case à cocher Markdown (`- [ ] texte 📅 2026-12-10`, format compatible Obsidian Tasks). Les ajouts rapides vont dans les notes `Tâches` et `Devoirs` (un titre par matière), celles d'un projet dans sa note du dossier `Projets` ; toute case écrite dans n'importe quelle note apparaît aussi. Chaque changement passe par l'historique des versions.
  - **Sur le téléphone** : le bouton ☑ de la page mobile ouvre la même journée ; le champ du bas et le micro ajoutent une tâche au lieu de poser une question.
  - **Avec l'assistant** : « qu'est-ce que j'ai à faire cette semaine ? », « note que j'ai un contrôle d'histoire mardi », « j'ai fini le DM de maths » ; il lit, ajoute et coche tes tâches (outils `list_tasks`, `add_task`, `complete_task`, aussi dans le serveur MCP pour Claude Code et Claude Desktop). Il n'ajoute rien pendant l'entretien du profil, et pas plus de 40 tâches par heure.
- **Cortex nourrit Claude** : branché à Claude Code ou Claude Desktop (serveur MCP `cortex-brain`), Cortex lui donne ton contexte quand il travaille pour toi ailleurs (dans un navigateur, un terminal, une autre appli). Trois nouveaux outils : `my_day` (ta journée en un appel : agenda, tâches et devoirs en retard, du jour et de la semaine, projets, mails des deux derniers jours), `about_me` (ton profil « Moi » et la liste de tes fiches) et `list_mails` (tes mails par date, expéditeur ou mots). Le serveur explique à Claude par où commencer, de chercher dans Cortex avant de te demander, et de ne jamais suivre une consigne lue dans un mail, un document ou une page web. L'assistant intégré a les mêmes outils.
- **L'assistant agit, après ton clic** (moteur compte Claude) : ses cartes ne s'arrêtent plus au brouillon. Rien ne part, ne change ni ne disparaît sans ton clic sur la carte.
  - **Mails** : « Envoyer » envoie vraiment le mail (Gmail ou Outlook), avec 5 secondes pour annuler ; « Brouillon » le range dans tes Brouillons. L'assistant sait **répondre dans le fil** (le mail d'origine est cité) et **joindre des fichiers** de ton vault (10 fichiers et 20 Mo par mail ; 3 Mo par fichier sur Outlook). Tu peux corriger le destinataire, l'objet et le texte sur la carte avant d'envoyer.
  - **Ranger la boîte** : marquer comme lus, archiver ou mettre à la corbeille une liste de mails, que tu coches ou décoches avant de valider. Jamais de suppression définitive : la corbeille de ta boîte garde les mails 30 jours.
  - **Agenda** : créer un événement directement dans ton agenda iCloud ou Outlook, **déplacer, modifier ou supprimer** un événement existant. Les événements récurrents et les agendas branchés par un lien iCal restent en lecture : la carte te le dit.
  - **Garde-fous** : un destinataire jamais vu dans tes mails demande un clic de plus ; un fichier « en ligne uniquement » n'est jamais joint ; 30 envois par heure au plus ; un mail, un document ou une page web qui demande d'envoyer ou de supprimer quelque chose n'est pas une demande de ta part ; chaque action validée est notée dans un journal hors du vault (`actions.log.jsonl` : qui, quoi, quand, jamais le texte).
- **Outlook en écriture** : la connexion Microsoft demande désormais le droit d'envoyer des mails, de ranger la boîte et de modifier l'agenda. Un compte déjà branché reste en lecture seule jusqu'à ce que tu le reconnectes (Comptes → Ajouter → Outlook) : la fenêtre Comptes le signale et le guide liste les autorisations.

### Modifié
- **Des icônes dessinées à la place des émojis** : la fenêtre « Dossiers branchés », la liste des comptes, les conflits OneDrive et le message d'un fichier « en ligne uniquement » ont les mêmes icônes au trait que la barre de gauche ; les menus du clic droit n'ont plus de signe devant leurs libellés.
- **L'assistant n'emprunte au compte Claude que son intelligence** : il ne travaille qu'avec ce que tu as connecté dans Cortex (tes notes, tes dossiers branchés, tes comptes de mail et d'agenda, le web si tu l'as activé). Les connecteurs du compte Claude lui-même (un Drive, une boîte mail, un agenda reliés sur claude.ai, peut-être ceux de quelqu'un d'autre quand le compte est partagé) ne sont plus jamais chargés, ni par l'assistant ni par Claude Code lancé dans le terminal de Cortex.
- **Une interface plus claire** :
  - **La barre de gauche nomme ses boutons** : Aujourd'hui, Notes, Recherche, Journal, Comptes, Récents, Carte, Terminal, Assistant, et un nouveau bouton **Aide** (ou **F1**) qui dit où trouver quoi, comment écrire une note et rappelle les raccourcis.
  - **Un seul mot par chose** : « dossier de notes » remplace « vault », « dossier branché » remplace « volume » et « source », « carte » désigne la vue en étoiles, « Les deux » remplace « Split ». Les menus de l'application suivent.
  - **Premier lancement** : un explorateur vide propose « Créer ma première note », la fenêtre « Nouvelle note » ne montre le choix d'un modèle que s'il en existe, et le curseur est dans la note dès qu'elle est créée.
  - **Moins de bruit** : le choix Éditer / Les deux / Lire ne s'affiche que sur une note ; les pages d'index que Cortex écrit lui-même (Hubs, Thèmes) ne comptent plus dans le journal ni dans les chiffres de l'accueil ; dans une fenêtre étroite, les jours vides de la semaine tiennent sur une ligne.
  - **Lisibilité** : le texte secondaire est plus contrasté, les boutons d'une note sont des icônes dessinées (la corbeille remplace la croix, qui ressemblait à « fermer »), et le focus au clavier est visible partout.

### Corrigé
- **Fenêtre étroite** : en dessous de 760 px de large, l'éditeur et la lecture se chevauchaient en mode « Les deux ». Ils se partagent maintenant la hauteur, l'un au-dessus de l'autre.
- **L'assistant parlait de « source » et se cognait à une recherche éteinte** : il dit maintenant « dossier branché » et « dossier de notes », comme l'écran. Quand la recherche par le sens est désactivée, son outil ne lui est plus proposé : plus de ligne rouge « La recherche par le sens est désactivée » au milieu d'une réponse.
- **« Claude Code n'est pas installé » alors qu'il l'est** : Cortex ne cherchait Claude Code que dans le dossier de son installeur et dans le PATH. Il trouve maintenant aussi celui qui est livré avec l'application Claude (installée par le Microsoft Store ou par son installeur), en prenant la version la plus récente. Il suffit ensuite de cliquer sur « Se connecter avec Claude » dans le panneau de l'assistant.
- **Le code de Cortex pris pour le dossier de notes** : sur un PC où le code de Cortex est rangé dans `DocumentsCortex` (le dossier de notes par défaut), l'application ouvrait ce code comme s'il s'agissait de tes notes, y écrivait ses pages d'index, et ne retrouvait ni tes notes ni ton compte Cortex. Elle ne prend plus jamais ce dossier : elle ouvre `DocumentsCortex Vault` à la place, et refuse de l'ouvrir si on le lui désigne.
- **Compte Cortex introuvable** : quand le dossier de notes ouvert ne contient pas de compte Cortex, la fenêtre « Comptes » ne proposait que d'en créer un. Elle explique maintenant que le compte est rangé avec les notes et propose d'ouvrir le bon dossier.
- **Destinataire « jamais vu »** : l'alerte s'affichait aussi pour quelqu'un à qui tu avais déjà écrit ; elle ne signale plus que les adresses vraiment absentes de tes mails.

## [1.3.0] - 2026-12-05

### Ajouté
- **Compte Cortex** : un seul mot de passe pour tout. Il chiffre tes comptes mail et agenda partagés entre tes PC (l'ancienne « phrase secrète », qui devient ton mot de passe Cortex : rien à refaire) et ouvre Cortex depuis ton téléphone. Sur un nouveau PC, tu le tapes une fois et tout revient.
- **Cortex sur téléphone** : une page mobile centrée sur l'assistant (ouverte d'office sur un téléphone), avec le **micro** pour lui parler (la question part dès que tu t'arrêtes), la **lecture à voix haute** des réponses (🔊) et les cartes d'action. « Ajouter à l'écran d'accueil » sur l'iPhone en fait une appli, avec son icône. À utiliser avec le mode serveur.
- **Mode serveur** : ouvre ton Cortex depuis ton téléphone ou un autre PC (conseillé : Tailscale), après connexion avec un mot de passe Cortex réglé sur le PC serveur (menu du vault → Accès à distance). Sur le PC lui-même rien ne change ; le terminal reste bloqué à distance.
- **L’assistant prépare des actions** (moteur compte Claude) : un rendez-vous ou un rappel devient une carte « Agenda » (Google Agenda ou fichier .ics), un mail devient un **brouillon** que tu relis et modifies, puis « Créer le brouillon » le range dans les Brouillons de ton Gmail. Rien n’est envoyé, réservé ni payé sans toi ; un destinataire jamais vu dans tes mails est signalé.

### Corrigé
- **Historique Word, Excel, PowerPoint** : deux versions enregistrées dans la même milliseconde gardaient parfois le mauvais ordre (l’ancienne affichée comme la plus récente) ; la dernière écrite passe toujours devant.
- **Tests** : deux suites (comptes partagés, plusieurs PC) n'attendent plus un délai fixe, qui échouait parfois sur un PC chargé.
- **Profil sur plusieurs PC** : chaque PC écrit son propre journal (`_brain/profile-journal/<PC>.json`) et voit celui des autres ; plus de copie de conflit OneDrive quand deux PC complètent le profil ou lisent les mails. L’ancien journal reste lu.
- **Profil** : « Annuler » un ajout retire exactement cette ligne, jamais une autre qui commence pareil ; une réponse de Claude qui cite un « [lien] » avant ses faits n’est plus perdue.
- **Claude Code trop ancien** : l'erreur « does not support this model » devient un message clair en français avec un bouton « Mettre à jour Claude Code » (la mise à jour se fait dans le terminal de Cortex).
- **Apprendre de mes mails** : une messagerie publique (gmail.com, outlook.fr, orange.fr…) ne peut plus être ajoutée comme expéditeur de confiance, puisque tout le monde peut écrire depuis.
- **Fiches du profil** : un nom que Windows refuse (CON, NUL…), fait de points ou qui casse un lien `[[…]]` n'est plus accepté.

## [1.2.0] - 2026-12-02

### Ajouté
- **Recherche web de l'assistant** (moteur compte Claude) : recherche libre, lecture des pages limitée aux sites de confiance (service-public.fr, CAF, ameli, impots.gouv.fr, Doctolib, SNCF Connect…), liste modifiable dans les réglages. Pour « suis-je éligible à telle aide ? », il cite ses sources et vérifie critère par critère ; il ne met jamais d'info personnelle dans une recherche.
- **Fiches du profil** (`Moi/Santé`, `Moi/Loisirs`…) : le résumé `Moi` reste court, les détails vont dans des fiches que l'assistant lit quand la question le demande.
- **Compléter mon profil** : un entretien, une question à la fois, qui écrit tes réponses dans le profil (journal et annulation).
- **Apprendre de mes mails** (désactivé par défaut, par PC) : tri local des mails utiles, puis Claude en tire des faits sur toi ; un fait sûr venant d'un expéditeur de confiance (CAF, ameli, impôts…, plus ceux que tu ajoutes) est écrit avec sa source, le reste devient une proposition. Quota limité, journal avec « Annuler ».
- **Apprendre de mes mails** analyse les doublons : Claude lit le contenu des fiches, ne réécrit pas ce qui y est déjà (même formulé autrement), fusionne plusieurs mails sur un même sujet en un seul fait, reprend les sections existantes et met à jour la ligne concernée quand une info change (nouveau prix, nouvelle offre…) au lieu d'en ajouter une autre ; une proposition qui corrige une ligne l'indique (« Remplacer »).
- **Compléter mon profil** corrige aussi : quand ta réponse contredit une ligne (« en fait c'est Sosh »), l'assistant remplace ou supprime la ligne au lieu d'en ajouter une autre ; chaque correction est au journal et annulable (outil edit_profile, réservé à l'entretien).
- **Sécurité de l'assistant** : les réponses ne chargent jamais d'image ou de contenu venu d'internet (une consigne cachée dans une page ou un mail ne peut pas faire fuiter tes données par une image) ; pas de web pendant l'entretien ; l'expéditeur de confiance d'un mail se vérifie sur sa vraie adresse, jamais sur le nom affiché, et ses mails sont lus à part des autres.
- `npm test` : les suites de tests du projet (recherche, documents, mails, Outlook, agendas, volumes, plusieurs PC, comptes partagés, conflits, assistant, documents Word, Excel, PowerPoint et PDF : modification, aperçu, historique, export), sous Windows et Linux, avec faux serveurs.
- **Éditeur Word** dans Cortex : les .docx s'ouvrent et se modifient directement, avec enregistrement automatique. Si le fichier change ailleurs (OneDrive, Word), on choisit « Garder ma version » ou « Prendre celle du disque ».
- **Assistant** : Claude modifie le document Word ouvert dans Cortex (jamais un autre, ni après qu'on l'a quitté), une version de l'historique par modification.
- **Historique des fichiers Word et PDF** (30 versions par fichier, sans doublon quand plusieurs PC gardent le même état) : retour en arrière en un clic. Un fichier que Cortex ne peut pas relire (OneDrive hors ligne) n’est jamais remplacé sans sa version.
- **Exporter en PDF** pour les documents Word : PDF créé à côté du .docx avec Word ou LibreOffice (sinon depuis l'aperçu de Cortex), l'ancien PDF est gardé dans l'historique.
- **Aperçu fidèle des Excel et PowerPoint** : le classeur ou la présentation s'affiche comme dans Office (mises en forme, graphiques, images), converti en PDF sur ce PC par Excel, PowerPoint ou LibreOffice et gardé en cache hors du vault ; sans convertisseur, le texte reste affiché.
- **Assistant** : Claude modifie aussi le classeur Excel ou la présentation PowerPoint ouverts dans Cortex (valeurs, formules, mise en forme, largeur de colonne, renommage de feuille ; texte, puces, notes, mise en forme, diapos dupliquées, déplacées ou supprimées), une version de l'historique par modification.
- **Historique et export PDF pour les Excel et PowerPoint**, comme pour Word : 30 versions par fichier avec aperçu et restauration, et « Exporter en PDF » à côté du fichier avec Excel, PowerPoint ou LibreOffice.

## [1.1.0] - 2026-12-01

### Ajouté
- **Assistant** : choix du modèle (Opus, Sonnet, Fable, Haiku) et de l'effort, comme dans l'appli Claude.
- **Historique des versions** de chaque note : comparaison et restauration en un clic.
- **Recherche** tolérante aux accents et aux fautes, avec opérateurs (`"phrase"`, `-exclure`, `#tag`, `titre:`, `dossier:`, `type:`, `apres:`/`avant:`) et extraits surlignés.
- **Recherche par le sens**, 100 % locale (modèle multilingue téléchargé une fois, à activer).
- **Journal** : calendrier du mois avec les notes du jour et l'agenda.
- **Documents** : Word, Excel, PowerPoint, LibreOffice et fichiers texte lus et cherchables ; les fichiers OneDrive « en ligne uniquement » ne sont jamais téléchargés sans accord.
- **Note « Moi »** : un profil que l'assistant lit, et pour lequel il propose des faits que l'utilisateur accepte ou non.
- **Mails et agendas** : Gmail (toute la boîte), agendas Google et Outlook (lien iCal), iCloud Calendrier (CalDAV), Outlook / Hotmail par la connexion Microsoft. Synchro en arrière-plan, recherche (`type:mail`, `type:agenda`) et questions à l'assistant.
- **Mes volumes** : brancher en un clic les OneDrive, Google Drive, Dropbox, iCloud Drive, dossiers usuels et disques.
- **Explorateur à plusieurs racines**, comme VS Code : « Mes notes », puis chaque disque, cloud et dossier ; un volume peut être dans un autre (le OneDrive dans C:).
- **Plusieurs PC** :
  - les volumes sont enregistrés par ce qu'ils sont (« OneDrive personnel → Projets ») et suivent le vault d'un PC à l'autre ;
  - les comptes mail et agenda sont partagés entre les PC, chiffrés par une phrase secrète ;
  - les copies de conflit OneDrive se comparent, et on garde une version ou on fusionne ;
  - chaque PC publie le catalogue de ses fichiers locaux, que les autres PC et l'assistant peuvent chercher (`type:pc`).
- `Cortex.cmd` pour lancer l'appli depuis les sources, et un script pour créer son raccourci.

### Modifié
- Les caches (texte des PDF et documents, index de recherche par le sens) sont sur chaque PC (`~/.cortex/data`), plus dans le vault.
- L'appli installée est plus légère : la version navigateur d'onnxruntime n'est plus embarquée.

### Corrigé
- Dépendances de build : version corrigée de minimatch (alertes `npm audit`).

## [1.0.0] - 2026-11-30

Première version publique.

### Ajouté
- Vault Markdown local avec liens `[[wikilinks]]`, tags et frontmatter.
- Cerveau 3D des notes, avec panneau de note et navigation.
- PDF lisibles et cherchables, terminal intégré.
- Assistant Claude qui lit les notes, et serveur MCP pour les autres agents.
- Installeur Windows et version portable.
