# Relais des PC — conception

## Intention

Cortex tourne sur un serveur (la VM). Deux choses ne peuvent venir que d'un PC, parce que l'école bloque toute
application extérieure : la **copie du OneDrive de l'école** et les **mails de l'école lus dans l'Outlook classique**.
Aujourd'hui elles s'installent à la main sur un seul PC (rclone, deux tâches planifiées, une clé SSH qui a tous les
droits sur la VM). But : **un PC qui ouvre Cortex se voit proposer ces copies, et un « Oui » suffit** — ni clé, ni
rclone, ni tâche planifiée, ni SSH. Et l'utilisateur voit, par le nom de chaque PC, **quel PC importe quoi**.

## Buts, non-buts, à éviter

- **Buts** : proposition à l'ouverture de l'appli Windows sur un PC qui a de quoi relayer ; copies faites par l'appli
  avec la connexion qu'elle a déjà au serveur ; un nom par PC = le **nom Windows du PC** (l'utilisateur renomme ses
  PC dans les paramètres de Windows : « PC-ECOLE », « PC-MAISON ») ; une ligne par PC et par copie dans la page
  Santé ; « Mes PC » dans Réglages ; plusieurs PC peuvent relayer sans se gêner.
- **Non-buts** : macOS / Linux (les relais n'existent que sous Windows) ; le navigateur et le téléphone (ils ne
  peuvent rien installer) ; les Cortex invités (`cortex@`) — comme aujourd'hui, les relais sont ceux du propriétaire ;
  les pièces jointes des mails de l'école ; écrire dans le OneDrive de l'école (toujours un seul sens, PC → serveur).
- **À éviter** : un mail écrit par Cortex envoyé deux fois, ou jamais ; un fichier « en ligne uniquement » téléchargé
  par la copie (règle du produit) ; un PC au OneDrive incomplet qui efface sur le serveur ce qu'un autre a envoyé ;
  une clé ou un mot de passe que l'utilisateur aurait à gérer lui-même ; redemander à chaque ouverture.

## Approches

1. **Par l'appli Cortex, en HTTPS (retenue).** L'appli Windows (processus principal d'Electron) fait les copies vers
   les routes `/api/relay/*` du serveur, avec un **jeton de relais** propre à ce PC, créé au clic « Activer » (voir
   « Le droit d'envoyer »). Rien à installer sur un nouveau PC. Coût : les copies ne tournent que quand l'appli est
   lancée (elle sait déjà rester près de l'horloge et démarrer avec Windows) ; le serveur écrit lui-même la copie
   (aujourd'hui il ne fait qu'y lire).
2. **SSH + rclone, installés par l'appli.** Plus court à écrire, tourne sans l'appli ; mais chaque PC garde une clé
   d'administration de la VM (compte `ubuntu`, sudo) autorisée à la main, et deux PC se volent les mails à envoyer.
3. **SSH avec un compte restreint et un code d'enrôlement.** Sûr, mais c'est encore de l'administration de la VM
   (compte, `authorized_keys`, chroot sftp) que le serveur Cortex, sans privilèges, ne peut pas faire lui-même.

L'utilisateur a laissé le choix : **approche 1**. Les scripts SSH actuels sont **remplacés** : un PC qui active une
copie retire sa tâche planifiée, et après le déplacement des dossiers sur la VM (« Sur la VM, une fois ») ils n'ont
plus où écrire. Ils restent dans le dépôt le temps de la bascule, marqués « ancienne méthode » dans le guide.

## Ce qu'on voit

**Sur un PC, à l'ouverture de l'appli** (seulement si la fenêtre montre un serveur, `brainOn`, et que la session est
ouverte) : l'appli regarde ce que ce PC a —

- un OneDrive d'école ou de travail synchronisé (`cloudRoots()` de `lib/machine.js` : clés `onedrive:<ORGANISME>`) ;
- un Outlook classique installé (et, s'il est ouvert, ses boîtes).

S'il a l'un des deux et qu'on ne lui a jamais répondu, une petite fenêtre **« Copies de ce PC »** s'ouvre (page
locale `public/relay.html`, comme la saisie rapide) :

```
Copies de ce PC — PC-MAISON

[x] OneDrive – INSTITUTION CHARTREUX      1 240 fichiers, 3,1 Go
    Copié vers Cortex toutes les 15 minutes. Les fichiers « en ligne uniquement » ne sont pas téléchargés.
[x] Mails de l'école (Outlook)
    [x] prenom.nom@ecole.fr     [ ] perso@gmail.com (déjà dans Cortex)
    Lus toutes les 2 minutes quand Outlook est ouvert. Cortex envoie ses réponses par cet Outlook.
[x] Lancer Cortex au démarrage de Windows (sinon les copies s'arrêtent quand Cortex est fermé)

                                                   [ Pas sur ce PC ]   [ Activer ]
```

« Pas sur ce PC » : plus jamais proposé (réponse gardée dans `config.json` de l'appli) ; la fenêtre se rouvre par le
menu de l'icône près de l'horloge, **« Copies de ce PC… »**, où tout se change et où l'on voit le dernier passage et
la dernière erreur. Outlook fermé au moment de la proposition : « Ouvre Outlook pour choisir les boîtes », la case
reste décochée. Un PC qui n'a ni l'un ni l'autre (le PC télé) ne voit rien, et l'entrée du menu dit « Rien à copier
depuis ce PC ».

**Dans Cortex (page du serveur), Réglages → « Mes PC »** (propriétaire seulement) : une ligne par PC qui a relayé —
nom, ce qu'il copie (OneDrive – <organisme>, boîtes), dernier passage, état, et « Arrêter les copies de ce PC »
(le PC l'apprend à son passage suivant et coupe ses copies ; « Oublier » retire un PC arrêté de la liste).

**Page Santé** : une ligne par PC et par copie, à la place des deux lignes actuelles —
« OneDrive de l'école · PC-MAISON : à jour, il y a 3 min », « Outlook · PC-ECOLE : éteint ou hors ligne depuis 2 jours ».
Mêmes règles qu'aujourd'hui (`relayItem` de `lib/health.js`) : silencieux depuis plus d'un jour → orange ; « Outlook
fermé » → orange ; passe mais échoue → rouge (donc un push après 2 h) ; un mail écrit par Cortex qui n'est pas parti
→ rouge pendant 24 h (« un mail n'est pas parti de PC-ECOLE : … »), puis il reste listé dans « Mes PC ». Les fichiers
d'état des anciens scripts (`ecole.json`, `outlook.json`) ne donnent une ligne que tant qu'**aucun** PC ne relaie
cette copie par l'appli : dès qu'un PC le fait, l'ancienne ligne disparaît.

## Comment ça marche

### Identité d'un PC

`id` = l'identifiant de `machine.json` des données locales du PC (`thisMachine().id` de `lib/machine.js`, stable) ;
`name` = `os.hostname()` lu à chaque passage (un PC renommé dans Windows garde sa ligne et change de nom).

### Serveur : `lib/relay.js` + `lib/routes/relay.js`

Actif seulement pour le propriétaire en mode serveur (`CORTEX_SERVER=1` et `CORTEX_OWNER=1`), ou si
`CORTEX_RELAY_ROOT` est réglé (tests). Sinon toutes les routes répondent 404.

- **État** : `relay.json` des données locales du dossier de notes : par PC `{ name, first, last, stopped, onedrive:
  { [org]: { at, ok, detail, files, bytes, skipped } }, outlook: { at, ok, detail, addresses } }`. Lu par `collect` de
  `lib/routes/health.js` et par « Mes PC ».
- **Où vont les fichiers** : tout sous le dossier personnel du service, le seul où il peut écrire
  (`scripts/vm/cortex.service` : `ProtectSystem=strict`, `ReadWritePaths=/home/cortex` ; inchangé). OneDrive d'un
  organisme → `<home>/OneDrive - <ORGANISME>`, un vrai dossier (le nom que `cloudRoots` reconnaît déjà : le dossier
  branché ne change pas d'identité), créé s'il manque ; si c'est encore le lien vers `/srv/cortex-ecole/OneDrive`
  (non inscriptible), le passage échoue avec « dossier à déplacer sur le serveur » (ligne rouge) jusqu'à la commande
  de « Sur la VM, une fois ». Mails → `inboxDir()` / `outboxDir()` de `lib/pcmail.js`, dont le défaut en mode serveur
  devient `relay/mail` et `relay/outbox` des données locales du dossier de notes (`/srv/cortex-ecole/mail` n'est plus
  lu ; l'état de `syncPcMail` étant par nom de lot, les lots déplacés ne sont pas relus). Constat en passant :
  `/srv/cortex-ecole/outbox` n'est pas inscriptible par le service aujourd'hui (même bac à sable) ; ce déplacement
  le corrige.
- **Routes** (JSON, `X-Cortex`, refusées à l'assistant → 403 et listées dans `REFUSED` de `test_routes` ; permises à
  une session du mode serveur, c'est leur raison d'être ; jamais `PC_ONLY`) :
  - `POST /api/relay/pass` — début d'un passage : `{ id, name, onedrive: [org], outlook: { addresses } | null }` →
    `{ stop }` ; note le PC et l'heure.
  - `POST /api/relay/onedrive/plan` — `{ id, org, files: [{ rel, size, mtime, cloud }] }` (au plus 200 000 lignes)
    → `{ need: [rel…], deleted: n }`. **Le plus récent gagne** : un fichier lisible est demandé s'il manque sur le
    serveur, si sa date sur le PC est plus récente, ou à date égale si sa taille diffère ; jamais quand la copie du
    serveur est plus récente (un PC au OneDrive en retard n'écrase rien). Applique les suppressions (règle ci-dessous).
  - `PUT /api/relay/onedrive/file?id=&org=&rel=&size=&mtime=&offset=` — un **morceau** de 8 Mo au plus (un envoi
    entier dépasserait le délai de 5 minutes d'une requête), ajouté à un fichier temporaire du même dossier, nommé
    d'après `rel`, `size` et `mtime` ; `offset` doit être la taille déjà reçue (sinon 409 qui la donne : reprise
    après une coupure) ; au dernier morceau, taille vérifiée, fichier renommé, date posée. 2 Go au plus par fichier
    (au-delà : sauté et compté dans `skipped`) ; temporaires de plus d'un jour effacés.
  - `POST /api/relay/onedrive/done` — `{ id, org, ok, detail, files, bytes, skipped }` : fin de passage.
  - `POST /api/relay/mail` — `{ id, address, name, lines }` : un lot de mails (lignes JSON du script, 5 Mo au plus)
    écrit en `wx` dans `<inbox>/<adresse>/<nom>.jsonl`.
  - `POST /api/relay/outbox/take` — `{ id, addresses }` → les mails à envoyer dont `from` est une de ces adresses,
    **retirés de la boîte d'envoi dans le même geste** (renommés vers `relay/taken/<id>/`, hors de la boîte d'envoi),
    donc donnés à un seul PC ; rend aussi ceux que ce PC a déjà pris sans les confirmer (même PC, jamais un autre).
  - `POST /api/relay/outbox/done` — `{ id, name, ok, detail }` : envoyé → fichier effacé ; échec → déplacé dans
    `relay/failed/` avec `{ pc, at, detail }` (voir « Mails écrits par Cortex »).
  - `POST /api/relay/outlook/done` — `{ id, ok, detail }` (« Outlook fermé » compris).
  - `POST /api/relay/enroll { id, name }` → `{ token }` et `POST /api/relay/revoke { id }` : « Le droit d'envoyer ».
  - `GET /api/relay/pcs`, `POST /api/relay/stop { id, stopped }`, `POST /api/relay/forget { id }`,
    `POST /api/relay/mail/retry { name }`, `POST /api/relay/mail/drop { name }` — « Mes PC ».
- **Chemins** : `org` et chaque segment de `rel` passent par `winNameProblem` (`lib/names.js`) ; jamais `..`, chemin
  absolu, `\`, ni segment vide ; le chemin réel de la destination reste dans le dossier de l'organisme
  (même contrôle que `containedReal` : un lien dans la copie n'en fait pas sortir). `address` : `ADDRESS` de `pcmail`.
- **Suppressions (plusieurs PC)** : le serveur garde, par PC et par organisme, la liste des chemins de son dernier
  passage (`relay/<id>.<org>.paths` des données locales). Un fichier n'est supprimé de la copie que si **ce même PC**
  l'avait listé au passage précédent et ne le liste plus. Un fichier « en ligne uniquement » est listé (`cloud:
  true`) : jamais lu, jamais demandé, jamais supprimé pour cela. Un PC au OneDrive incomplet n'efface donc rien de
  ce qu'il n'a jamais vu.
- **Mails en double** : deux PC peuvent lire la même boîte ; `syncPcMail` écarte déjà une clé déjà vue, et écarte en
  plus un `messageId` déjà gardé pour ce compte.
- **Mails écrits par Cortex : jamais deux fois, jamais perdus en silence.** Un mail pris appartient à ce PC pour de
  bon. Le PC note sur son disque, juste après le `Send()` d'Outlook, le nom du mail envoyé ; un mail qu'on lui
  redonne et qu'il a déjà noté est confirmé sans être renvoyé (réponse de `take` ou `done` perdue, PC éteint entre
  les deux). Un échec, ou un mail pris depuis plus d'une heure sans confirmation, apparaît dans « Mes PC » sous
  « Mails non partis » (objet, PC, cause) avec **Réessayer** (remis dans la boîte d'envoi ; pour un mail non
  confirmé, l'avis « il est peut-être déjà parti ») et **Abandonner**. Seul ce clic de l'utilisateur le redonne.

### Le droit d'envoyer : un jeton de relais par PC

Une session de la fenêtre dure 30 jours fixes (`SESSION_DAYS` de `lib/remote.js`, jamais prolongée) : avec elle,
chaque PC relais s'arrêterait une fois par mois jusqu'à une nouvelle connexion. À la place :

- au clic « Activer », le processus principal de l'appli appelle `POST /api/relay/enroll` par le `fetch` de la
  session de la fenêtre principale (son cookie : **la session ouverte de l'utilisateur** ; mot de passe et second facteur déjà passés ; sans session ouverte, la
  fenêtre demande d'ouvrir Cortex d'abord) ; le serveur rend une fois un jeton aléatoire
  (32 octets) et n'en garde que le sha256 dans `relay.json` ; l'appli le garde chiffré (`protect` de
  `lib/secrets.js`, DPAPI) dans son `config.json` ;
- la porte d'entrée de `server.js` laisse passer une requête à distance sans session **seulement** si son chemin
  commence par `/api/relay/`, n'est pas `enroll`, `revoke`, `pcs`, `stop`, `forget` ni `mail/retry|drop` (réservés à
  une session), et porte `Authorization: Bearer <jeton>` d'un PC enrôlé et non révoqué (comparaison en temps
  constant ; `req.cortexRelay` = id du PC, et l'`id` du corps doit être le même) ; mêmes freins que les essais de mot
  de passe pour un jeton faux ; rien d'autre de Cortex ne s'ouvre avec ce jeton ;
- « Arrêter les copies de ce PC » et « Oublier » révoquent le jeton ; un PC volé ne peut qu'envoyer des fichiers et
  prendre les mails en attente d'envoi de ses boîtes, jusqu'à ce clic ;
- le jeton ne dépend pas du déverrouillage du serveur : les copies de fichiers continuent serveur verrouillé (les
  mails attendent d'être lus, comme aujourd'hui).

### PC : `lib/relay-client.js` (pur, testable sans Electron) + `electron/main.js`

- `lib/relay-client.js` : `detect()` (organismes OneDrive, Outlook installé), `listFiles(root)` (parcours sans suivre
  liens ni jonctions, `cloud` par les attributs Windows de `lib/cloud.js`, exclusions des scripts actuels : `~$*`,
  `*.tmp`, `desktop.ini`), `oneDrivePass({ fetch, … })` et `outlookPass({ fetch, runScript, … })` qui reçoivent leur
  `fetch` et leur lanceur de script (injectés : faux serveur dans les tests).
- `electron/main.js` : `fetch` avec le jeton de relais, **vers l'origine `brainOn` seulement** (celle où il a été
  créé, gardée avec lui ; une autre origine → jeton jamais envoyé) ; minuteurs (OneDrive 15 min, Outlook 2 min, premier passage 1 min après le démarrage, un passage à la
  fois) ; réglages dans `config.json` de l'appli (`relay: { answered, onedrive: [org], outlook: [adresses] }`) ; `stop`
  du serveur ou jeton refusé (401) → copies coupées, noté pour la fenêtre « Copies de ce PC » (« Réactiver »).
- Outlook : `lib/win/outlook-relay.ps1` (dans `lib/**`, donc hors de l'asar), repris de `scripts/outlook-pc-sync.ps1`
  sans rclone ni ssh : `-Probe` (boîtes de l'Outlook ouvert), `-Read` (nouveaux mails des boîtes choisies → lots
  `.jsonl` dans `%USERPROFILE%\.cortex\outlook-pc\out`), `-Send` (envoie les fichiers d'un dossier, un résultat par
  fichier). Lancé par `POWERSHELL` de `lib/win-tools.js`. Même dossier d'état que le script actuel : pas de mails
  relus en double au passage de l'un à l'autre.
- Fenêtre « Copies de ce PC » : `public/relay.html` + `public/relay.js` servis par le serveur local,
  `electron/relay-preload.js` (pont `cortexRelay` : `state`, `save`, `close`, rien d'autre), expéditeur vérifié par
  `AppOrigin.isPage` comme la saisie rapide. Entrée « Copies de ce PC… » dans `menuTemplate` de `lib/tray.js`.
- **Ce PC-ci** : quand l'appli active une copie, elle retire la tâche planifiée correspondante si elle existe
  (« Cortex - OneDrive ecole », « Cortex - Outlook du PC », par `schtasks` en chemin complet) : jamais les deux à la fois.

### Sur la VM, une fois

`scripts/vm/setup.sh` (relancé une fois, commande donnée dans le guide et la recette) déplace ce qui existe :
le lien `~cortex/OneDrive - <ÉCOLE>` est remplacé par le dossier `/srv/cortex-ecole/OneDrive` lui-même (`mv`, puis
`chown -R cortex:cortex`), les lots de `/srv/cortex-ecole/mail` vont dans `relay/mail` des données locales. Rien
n'est renvoyé par le PC (mêmes tailles, mêmes dates). C'est le seul geste d'administration ; aucun par nouveau PC.
Sans lui, les mails marchent quand même (seuls les nouveaux arrivent), la copie du OneDrive attend (ligne rouge).

## Règles du produit touchées

- « Ne jamais télécharger un fichier cloud "en ligne uniquement" sans action de l'utilisateur » : la copie les saute.
- Nouveau : un PC n'envoie ses fichiers et ses mails qu'après le « Activer » de l'utilisateur sur ce PC, seulement
  vers le serveur que sa fenêtre montre, seulement depuis le OneDrive et les boîtes cochés ; le serveur n'écrit que
  dans la copie de cet organisme et dans les mails du PC ; rien de cela n'est permis à l'assistant.
- La copie n'est plus en lecture seule pour le serveur : le PC reste la source, un fichier abîmé sur le serveur
  n'est pas réparé tant que sa date ne change pas sur le PC ; une version restaurée plus ancienne dans OneDrive ne
  remplace pas la copie (« le plus récent gagne ») (acceptés ; notés dans le guide).
- Nouveau, sécurité : le jeton de relais est la seule chose, avec la session, qui ouvre des routes à distance ; il
  n'ouvre que `/api/relay/*`, se crée seulement depuis une session, se révoque dans « Mes PC ». `test_gate` le couvre.

## Tests

- `test_relay` : routes sur des dossiers d'essai (`CORTEX_RELAY_ROOT`, `CORTEX_PCMAIL_DIR`, `CORTEX_PCMAIL_OUTBOX`) —
  plan / envoi / fin, chemins piégés (`..`, lien, nom réservé), taille fausse, trop gros, suppression par le même PC
  seulement, « en ligne uniquement » jamais demandé, un mail à envoyer donné à un seul de deux PC, adresse que le PC
  n'a pas → rien, mail redonné au même PC et confirmé sans renvoi, Réessayer / Abandonner, envoi par morceaux et
  reprise, « le plus récent gagne », PC arrêté → `stop`, 403 assistant, 404 hors propriétaire ; `test_gate` : le
  jeton n'ouvre que `/api/relay/*`, jeton révoqué ou d'un autre PC → 401, `enroll` sans session → 401 ; `relay-client` contre ces routes avec un
  faux lanceur de script ; lignes de santé par PC ; page « Copies de ce PC » et « Mes PC » dans Chromium.
- À la main (`docs/RECETTE.md`) : Electron, le vrai Outlook, les attributs OneDrive, la tâche planifiée retirée,
  deux PC.

## Laissé au constructeur

Forme exacte des réponses JSON, noms des fonctions internes, cadence de reprise après une erreur réseau, mise en
page des deux écrans (dans le style existant), découpage en tâches.
