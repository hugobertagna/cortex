# Mails lus dès leur arrivée : mémoire, agenda, tâches, dépenses

Date : 14 décembre 2026 · statut : validé par l'utilisateur (approche et conception)

## Pourquoi

L'utilisateur ne veut plus rien recopier : un mail arrive, Cortex le lit et range seul ce qu'il contient.
Un fait sur lui va dans son profil (sa mémoire), un rendez-vous dans son agenda, une échéance dans ses tâches,
une dépense dans Cortex (puis, plus tard, dans son app « mes-depenses »).

Aujourd'hui (`lib/deduce.js`) : les boîtes sont relevées toutes les 15 min (`lib/accounts.js`, `EVERY_MS`),
la lecture par Claude ne tire que des faits de profil, à chaque lancement puis toutes les heures (commit f735b1b).
Un billet SNCF ou une confirmation Doctolib n'ajoute rien à l'agenda.

## Objectifs

1. **Réception immédiate** : un nouveau mail dans une boîte Gmail (IMAP) est vu dans la minute, pas au relevé suivant.
2. **Lecture juste après** : les mails utiles nouveaux (même tri qu'aujourd'hui : promos et newsletters écartées)
   sont lus par Claude sans clic, par petits lots, dès leur arrivée.
3. **Quatre sortes de choses tirées d'un mail**, dans une seule réponse de Claude :
   - **fait de profil** (existant, inchangé) ;
   - **rendez-vous / trajet** : titre, début, fin (ou durée), lieu ;
   - **tâche à échéance** : « payer avant le 20 », « rendre le dossier lundi » ;
   - **dépense** : montant, marchand, date, catégorie si évidente.
4. **Ajout direct** quand le mail vient d'un expéditeur de confiance **et** que sa signature le prouve
   (la règle existante : `isTrusted` + `authenticated`). Sinon, une **carte à valider** (Ajouter / Modifier / Ignorer),
   comme « Ajouter à ton profil ».
5. **Agenda favori** : l'utilisateur choisit l'agenda où Cortex écrit (compte + calendrier de ce compte).
   S'il n'a qu'un seul agenda modifiable, c'est celui-là, sans rien demander. Pour l'utilisateur : son iCloud.
6. **Trace** : une notification courte (« 1 mail lu : trajet du 20/12 ajouté à iCloud »), et chaque ajout
   reste dans le journal du profil, annulable (supprimer l'événement, la tâche, la dépense).
7. **Dépenses** gardées dans Cortex dans un fichier simple, prêtes à être envoyées ailleurs.

## Non-objectifs

- Brancher « mes-depenses » : un second temps, quand l'utilisateur dira comment cette app reçoit des données.
- Écrire dans un agenda branché par lien iCal (lecture seule par nature). Google Agenda est déjà modifiable
  quand il est connecté par « Ajouter → Agenda Google » (OAuth, `type: 'gcal'`) : aucun développement en plus.
- Outlook en réception immédiate (Graph a ses propres abonnements) : il garde le relevé de 15 min.
- Répondre aux mails, les classer, les supprimer.

## Anti-objectifs (échec même si « ça marche »)

- Un rendez-vous en double : le même mail lu deux fois, ou un événement que l'agenda a déjà
  (Gmail/Google ajoutent souvent les billets et réservations eux-mêmes ; un mail transféré du même rendez-vous).
- Un événement créé à partir d'un mail imité (phishing) sans clic de l'utilisateur.
- Une facture Claude qui explose : un mail ne part jamais deux fois à Claude, un passage sans mail nouveau n'appelle pas Claude.
- Un rendez-vous passé ajouté (un mail ancien relu, un rappel d'un rendez-vous d'hier).

## Contraintes

- Les deux Gmail sont en IMAP avec mot de passe d'application (`imapflow` déjà en dépendance).
- L'écriture d'agenda passe par `accounts.eventWrite` (iCloud CalDAV, Google OAuth, Outlook) et `actions.canWriteCalendar`.
- Les tâches passent par `lib/tasks.js` (`addTask`).
- La lecture des mails n'est active que sur un PC (« à activer sur un seul PC », README) : la réception immédiate
  ne tourne que sur ce PC-là, sinon deux PC ajouteraient deux fois.
- Les cartes à valider existent pour l'assistant (`prepare_action`, `lib/actions.js`) : on s'en sert plutôt que d'en inventer.

## Approches envisagées

1. **Réception immédiate par IMAP IDLE + lecture enchaînée** (retenue). Une connexion IDLE par boîte Gmail sur
   « Tous les messages » ; à chaque nouveau mail, un relevé de cette seule boîte, puis la lecture par Claude des mails
   nouveaux. Le relevé de 15 min reste en filet de sécurité. Le plus proche de « dès que je reçois un mail ».
2. Relevé plus fréquent (toutes les 1-2 min) sans IDLE : simple, mais des connexions en boucle pour rien
   et toujours une ou deux minutes de retard.
3. Tout faire faire par l'assistant à la demande (« lis mes nouveaux mails ») : ne répond pas à « tout seul ».

L'utilisateur a validé la proposition construite sur l'approche 1.

## Ce qui est décidé

- Agenda favori : réglage dans la fenêtre Comptes (choix compte + calendrier parmi les agendas modifiables) ;
  un seul agenda modifiable → choisi d'office ; aucun → les rendez-vous restent des cartes avec « Choisis un agenda ».
- Expéditeur de confiance signé → ajout direct ; sinon → carte. Même règle pour les trois nouvelles sortes.
- Dépenses : gardées dans Cortex, pas encore envoyées ailleurs.

## Laissé au constructeur (ses choix, à signaler)

- Doublons d'agenda : avant de créer, chercher dans l'agenda un événement qui chevauche le créneau avec un titre proche ;
  s'il existe, ne rien créer (le noter « déjà dans ton agenda »).
- Rendez-vous dans le passé ou sans heure : pas d'ajout direct ; sans heure → événement sur la journée, en carte.
- Où vivent les cartes de mails (accueil, à côté de « Ajouter à ton profil ») et leur durée de vie (une carte
  dont la date est passée disparaît).
- Format du fichier des dépenses (`expenses.json` existe déjà pour les factures récurrentes : l'étendre ou en ouvrir un second).
- Rythme des lots : attendre quelques secondes après un mail pour grouper ceux qui arrivent ensemble.
- Reprise de la connexion IDLE (mise en veille du PC, réseau coupé) sans faire exploser le nombre de connexions.
