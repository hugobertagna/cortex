# Rôles du serveur, des PC et du téléphone

Date : 15 décembre 2026. Décidé avec Mathéo dans la conversation du même jour.

## Pourquoi

Aujourd'hui, deux Cortex font le même travail : celui du PC (souvent éteint) et celui de la VM Oracle (toujours
allumée). Ils relèvent les mêmes comptes, gardent chacun leurs conversations, leur historique et leur index, et ont
créé des rendez-vous en double. Le serveur, qui ne s'éteint jamais, en sait moins que le PC : il ne voit aucun dossier
branché. But : **un seul cerveau, le serveur**, qui a accès à tout ce qui est « Mathéo » ; les autres appareils sont
des fenêtres sur lui, et le PC fait en plus ce qui demande Windows.

## Buts

- Le serveur relève **tous** les comptes (mails, agendas, Drive), lit les mails **dès leur arrivée**, crée les
  rendez-vous (après avoir regardé tous les agendas), apprend des documents, garde **toutes** les conversations, les
  cartes, l'historique et l'index de recherche.
- Le serveur peut lire **n'importe quel document** de OneDrive (perso, Documents, Bureau, puis Chartreux) et de
  Google Drive quand il en a besoin, en le téléchargeant à ce moment-là, sans tout garder sur son disque.
- Les connexions Google et Microsoft se font **depuis le téléphone** (ou le PC), et arrivent au serveur.
- Le serveur repart seul après un redémarrage (option « Rester ouvert », déjà livrée), se met à jour seul, est
  sauvegardé.
- Le Cortex du PC ouvre la page du serveur (mêmes conversations partout) et garde ce qui demande Windows.

## Non-buts

- C:\ et Téléchargements ne vont pas sur le serveur (ils restent lus par le PC seul, pour ce qui demande le PC).
- Pas de copie complète de OneDrive sur la VM (35 Go libres).
- Pas de Cortex qui marche seul sur le PC sans internet (choix de Mathéo : le PC dépend du serveur).

## Anti-buts (échec même si « ça marche »)

- Deux appareils qui relèvent ou lisent la même chose : un rendez-vous, une carte ou un fait en double.
- Un secret (mot de passe, jeton) qui sort du serveur ou passe en clair.
- Un serveur qui s'arrête de travailler en silence (verrouillé, compte expiré) sans que le téléphone le dise.

## Rôles

| | Serveur (VM) | PC | Téléphone |
|---|---|---|---|
| Comptes (mails, agendas, Drive) | relève, seul | non | non |
| Connexion Google / Microsoft | reçoit la réponse | peut lancer | peut lancer |
| Lecture des mails (à l'arrivée) | oui, seul | non | non |
| Création de rendez-vous | oui, seul | non | non |
| Documents OneDrive / Drive | lit à la demande | non | non |
| C:\, Téléchargements | non | oui (pour le PC seul) | non |
| Conversations, cartes, historique, index | oui, seul | affiche ceux du serveur | affiche ceux du serveur |
| Assistant (compte Claude) | celui de la VM | via le serveur | via le serveur |
| Voix, écoute, navigateur pour les sites | oui | via le serveur | via le serveur |
| Éditeurs Word / Excel, terminal | non | oui | non |

Règle : **le serveur fait tout ce qu'il peut faire seul ; le PC ne fait que ce que le serveur ne peut pas faire.**

## Approches retenues

1. **Connexions sur la VM.**
   - Envisagé : la page Google dans le navigateur du serveur (rien à créer, mais pénible) ; un lien direct vers le
     serveur ; un code à taper.
   - Retenu : **Google par lien direct** (un identifiant Google « Application Web » dont l'adresse de retour est
     `https://<nom-de-la-vm>.<ton-tailnet>.ts.net/…` ; la page Google s'ouvre dans le navigateur du téléphone, avec son
     gestionnaire de mots de passe) et **Microsoft par code** (« code d'appareil » sur microsoft.com/devicelogin).
     Google refuse le code pour Gmail.
2. **Documents.**
   - Envisagé : une liste des fichiers plus un téléchargement à la demande, comme Google Drive (tout le code de
     lecture serait à refaire).
   - Retenu : **OneDrive branché comme un dossier du serveur** (`rclone mount`, cache plafonné, par exemple 5 Go).
     Tout le code des dossiers branchés (catalogue, recherche, lecture, apprentissage) sert tel quel. Google Drive
     reste par son API.
3. **PC.**
   - Envisagé : le PC garde son propre Cortex mais délègue (deux cerveaux à garder d'accord).
   - Retenu : **l'appli du PC ouvre la page du serveur**, et garde ses fonctions Windows (éditeurs, terminal).

## Étapes (chacune livrée, testée et déployée avant la suivante) — toutes faites le 15 décembre

1. **OneDrive vu par le serveur** (délai mesuré le 15 décembre : un fichier créé sur le PC arrive sur la VM en 1 min 51, validé par Mathéo) : `rclone mount` (service systemd, cache plafonné) des dossiers OneDrive perso,
   Documents et Bureau, branchés comme volumes du serveur ; apprentissage des documents sur le serveur.
2. **Connexions depuis le téléphone** : Google par lien direct, Microsoft par code ; guide pas à pas dans
   l'appli ; publication de l'application Google (fiche « Branding »), pour ne plus être coupé tous les 7 jours.
   Puis OneDrive Chartreux (compte de l'école) par la connexion Microsoft.
3. **Le serveur seul à relever et lire** : les PC arrêtent de relever les comptes et de lire les mails (le
   réglage « lecture par le serveur » s'étend aux relevés) ; les conversations, cartes et l'historique du PC sont
   rapatriés sur le serveur.
4. **Le PC ouvre la page du serveur** : l'appli Windows se connecte au serveur ; éditeurs et terminal restent locaux.
5. **Fiabilité** : mises à jour automatiques du serveur depuis `develop` ; sauvegardes de ses données (chiffrées,
   vers OneDrive) ; notifications sur le téléphone (serveur verrouillé, compte qui ne se relève plus, rendez-vous
   ajouté).

## Cortex pour d'autres personnes (fait le 15 décembre, pas encore activé)

Mathéo veut qu'une autre personne puisse avoir son Cortex, brancher une fois ses mails, agendas et Drive, depuis
un téléphone ou un PC. Choisi (décision prise la nuit du 15 décembre, Mathéo ayant délégué) : **un Cortex par
personne sur la même VM**, plutôt que tout le code rendu multi-utilisateur.
- Chaque personne : son utilisateur Linux, ses notes, ses comptes, sa clé des secrets, son port (`cortex@<nom>`).
  Données séparées par construction ; le code de Cortex ne change pas.
- Un aiguillage (`cortex-hub`) prend l'adresse servie par Tailscale et envoie chaque appareil au Cortex choisi
  (cookie) ; la liste des personnes n'est jamais affichée.
- La personne s'inscrit elle-même par un lien d'invitation à usage unique (identifiant, mot de passe, code à
  6 chiffres). Créer son Cortex reste un geste du propriétaire (`scripts/vm/add-user.sh`) : une inscription libre
  depuis le web demanderait des droits d'administrateur au serveur web.
- Non partagés : le navigateur du serveur et le OneDrive monté (ceux du propriétaire).

## Laissé au constructeur

- Les options exactes de `rclone mount` (temps de cache, plafond, relecture des dossiers).
- La forme du guide de connexion dans l'appli.
- Le format des sauvegardes, dans les limites ci-dessus.

## Déjà fait (15 décembre 2026)

- Vérification de tous les agendas avant de créer un rendez-vous.
- Lecture des mails par le serveur, les PC s'abstiennent (`mailReader: "server"` dans `.cortex.json`).
- Option « Rester ouvert » après un redémarrage.
- Écran « Ce que voit Cortex » et bandeau « verrouillé » sur le téléphone.
