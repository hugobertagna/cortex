# Cortex sur la VM Oracle (mode serveur)

Une VM Ubuntu 24.04 ARM64 (Oracle Free Tier) fait tourner Cortex en continu pour le téléphone et l'assistant.
Les PC Windows gardent leur Cortex complet ; la VM n'en a que la partie « serveur ».

**Aucun port public** : Cortex écoute sur `127.0.0.1:4747`, la vue du Chrome (x11vnc) sur `127.0.0.1:5900`,
le bureau à distance (xrdp) sur `127.0.0.1:3389`, la voix de Cortex (Piper) sur `127.0.0.1:5050` et, si tu l'installes, le narrateur sur `127.0.0.1:5052`. On y accède par Tailscale (`tailscale serve`) ou par un tunnel SSH.

## Installer ou mettre à jour

```
ssh oracle-vm 'sudo bash -s' < scripts/vm/setup.sh
ssh oracle-vm 'sudo systemctl restart cortex'
```

Services : `cortex` (Cortex), `cortex-display` (écran virtuel `:20`), `cortex-chrome` (le Chrome de l'assistant),
`cortex-vnc` (sa vue), `cortex-voice` (la voix de Cortex). Journal : `sudo journalctl -u cortex -f`.

## La voix de Cortex

Les réponses sont dites par **Piper** ([OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl)), une synthèse
vocale libre qui tourne sur la VM, sans service payant et sans envoyer le texte ailleurs. `setup.sh` l'installe
(`~/.cortex/piper`, paquet `piper-tts[http]`) avec la voix d'homme française `fr_FR-tom-medium`.
Autre voix : `CORTEX_VOICE=fr_FR-siwis-medium` (féminine) devant `setup.sh` :
`ssh oracle-vm 'sudo CORTEX_VOICE=fr_FR-siwis-medium bash -s' < scripts/vm/setup.sh`. Essai :
`ssh oracle-vm "curl -s -X POST -H 'Content-Type: application/json' -d '{\"text\":\"Bonjour\"}' 127.0.0.1:5050/synthesize | wc -c"`.
Si le service est arrêté, le téléphone reprend sa propre voix.

**Le narrateur (facultatif, libre, sur la VM)** : une voix plus vive, dans le ton des vidéos TikTok (Supertonic 3 ;
à écouter dans [docs/voix](../../docs/voix/README.md)). Une fois Cortex à jour sur la VM :

    ssh oracle-vm 'sudo bash /home/cortex/cortex/scripts/vm/narrator.sh'

Autre voix : `sudo CORTEX_NARRATOR_VOICE=M3 bash …/narrator.sh` (M1 à M5, F1 à F5). Tout retirer : la même commande suivie de
`remove`. Le script télécharge environ
450 Mo (versions et empreintes fixées : `narrator-requirements.txt`, `narrator-model.sha256`), les range dans
`~/.cortex/narrator`, demande 1,2 Go de mémoire libre, puis **mesure la vitesse** : trop lente, la voix est arrêtée et Piper
continue. Service `cortex-narrator` (`tts_server.py`), sans accès à internet. En panne ou trop lent en cours de route,
Piper dit la phrase et garde la parole 5 minutes. La voix est générée par une machine.

**La voix de Brian, celle des vidéos IA (facultatif, chez ElevenLabs)** : avec une clé [ElevenLabs](https://elevenlabs.io) (compte à
créer par toi ; l'offre gratuite donne quelques minutes par mois), Cortex parle avec **Brian**, la voix grave de
narrateur très utilisée sur TikTok et YouTube, en français (modèle `eleven_multilingual_v2`). À chaque phrase dite, ElevenLabs reçoit son
texte (donc ce que Cortex cite de tes notes, de tes mails ou de ton agenda) et ta clé ; jamais ta voix, ni une note entière que
Cortex ne lit pas à voix haute. Le plus simple : depuis le téléphone, menu ⋯ → **Voix de Cortex**, colle la clé (essayée,
puis gardée chiffrée dans les données de Cortex). Ou, depuis un terminal :

    ssh -t oracle-vm 'read -rsp "Clé ElevenLabs : " k; echo; sudo mkdir -p /etc/cortex; echo "CORTEX_ELEVENLABS_KEY=$k" | sudo tee /etc/cortex/cortex.env >/dev/null; sudo chmod 600 /etc/cortex/cortex.env; sudo systemctl restart cortex'

Autre voix : ajoute `CORTEX_ELEVENLABS_VOICE=<identifiant>` dans `/etc/cortex/cortex.env` (identifiant copié depuis la
bibliothèque de voix d'ElevenLabs). Pour revenir à la voix du serveur : `ssh oracle-vm 'sudo rm /etc/cortex/cortex.env && sudo systemctl restart cortex'`.
Si ElevenLabs refuse (crédit épuisé, réseau), la voix du serveur reprend la parole pendant 10 minutes, sans couper la conversation.

## L'oreille de Cortex

En mode vocal, ce que tu dis est reconnu par **Whisper** ([faster-whisper](https://github.com/SYSTRAN/faster-whisper)),
sur la VM, hors ligne : service `cortex-ears` (`scripts/vm/stt_server.py`, 127.0.0.1:5051, `~/.cortex/whisper`), modèle
`base` en int8 (1,5 s pour une phrase de 5 s ; `CORTEX_STT_MODEL=small` devant `setup.sh` pour plus de justesse, ~4,6 s).
Rien n'est écrit dans un journal. Sur iPhone, l'écoute d'Apple passe d'abord quand elle marche, celle-ci prend la suite
(⋯ → « Qui m'écoute »). Si le service est arrêté, le téléphone garde sa propre reconnaissance, sauf si « Cortex » est choisi.

**Une bien meilleure oreille (facultatif, libre, sur la VM)** : Parakeet v3 de NVIDIA (CC BY 4.0) à la place de Whisper,
deux fois moins de mots faux au téléphone et plus rapide que `base` ([mesures](../../docs/voix/oreille.md)). Une fois Cortex à jour sur la VM :

    ssh oracle-vm 'sudo bash /opt/cortex-source/scripts/vm/ears.sh'

`/opt/cortex-source` est la copie que root seul écrit (posée par `banque.sh`, plus bas). Elle suit GitHub toute seule, d'ordinaire en
15 minutes : « No such file » veut dire que cette version n'y est pas encore. Sans la banque installée, ce dossier
n'existe pas : le même script est dans `/home/cortex/cortex/scripts/vm/`, et il refuse de partir de là si l'autre existe.

Le script télécharge environ 700 Mo (versions et empreintes fixées : `ears-requirements.txt`, `ears-model.sha256`), les range
dans `~/.cortex/parakeet`, demande 2,5 Go de mémoire libre, puis transcrit une phrase d'essai et **mesure le temps** : fausse
ou trop lente, Whisper est remis. Le service reste `cortex-ears`, réglé par
`/etc/systemd/system/cortex-ears.service.d/parakeet.conf`, sans accès à internet. Tout retirer : la même commande suivie de `remove`.

## Réglages à faire une fois (par toi)

1. **Tailscale** : `ssh -t oracle-vm sudo tailscale up` (connexion à ton compte), puis
   `ssh oracle-vm sudo tailscale serve --bg 4747`. Installe Tailscale sur ton téléphone (connexion permanente).
   L'adresse de Cortex est `https://<nom-de-la-vm>.<ton-tailnet>.ts.net`.
2. **Connexion Cortex** : `ssh -t oracle-vm sudo -u cortex node /home/cortex/cortex/scripts/remote-2fa.js`
   — mot de passe Cortex, identifiant, code à 6 chiffres (ajoute-le dans Bitwarden), codes de récupération.
   Puis, sur le téléphone, connecte-toi à l'adresse ts.net : Cortex propose d'ajouter une clé d'accès (Face ID).
   Après un redémarrage de la VM, Cortex est verrouillé jusqu'à ta prochaine connexion (ou relance ce script), et le
   téléphone l'affiche dans un bandeau. Pour un vrai serveur qui repart seul, coche **Rester déverrouillé après les
   redémarrages** (bandeau, ou menu ⋯ → Ce que voit Cortex) : la clé des secrets est alors gardée dans
   `master-key.keep` (0600, utilisateur `cortex`) ; une copie du disque de la VM donnerait les secrets. Décoche pour l'effacer.
   La lecture des mails peut aussi être confiée au serveur (Ce que voit Cortex → Confier au serveur) : tes PC arrêtent alors de les lire.
3. **Claude** : `ssh -t oracle-vm "sudo -u cortex env CLAUDE_CONFIG_DIR=/home/cortex/.cortex/claude /home/cortex/.local/bin/claude auth login"`.
4. **Chrome de l'assistant** : tunnel `ssh -N -L 13389:127.0.0.1:3389 oracle-vm`, puis `mstsc /v:localhost:13389`,
   session « Chrome de Cortex », mot de passe : `ssh oracle-vm sudo cat /home/cortex/.cortex/vncpass`.
   Installe l'extension **Claude in Chrome** et connecte-la à ton compte Claude. Si tu y mets **Bitwarden** :
   Paramètres → Sécurité → délai d'expiration « Immédiatement », action « Verrouiller », déverrouillage par code PIN.
   L'assistant ne doit jamais trouver un coffre ouvert.
   Les extensions Claude in Chrome et Bitwarden sont installées par la politique de Chrome (les téléchargements sont
   bloqués, le Web Store aussi). **Fixer le navigateur** : ton compte Claude voit aussi le Chrome de tes PC ; Cortex
   ne navigue que si le Chrome du serveur est fixé. Son identifiant (« isLocal: true ») se lit avec
   `list_connected_browsers` ; puis
   `ssh oracle-vm "sudo mkdir -p /etc/systemd/system/cortex.service.d && printf '[Service]\nEnvironment=CLAUDE_CHROME_PAIRED_DEVICE_ID=<id>\n' | sudo tee /etc/systemd/system/cortex.service.d/chrome.conf && sudo systemctl daemon-reload && sudo systemctl restart cortex"`.
5. **Notes (OneDrive)** : sur ton PC, `rclone authorize "onedrive"` (connexion Microsoft), copie la ligne `{…}`, puis
   `ssh -t oracle-vm sudo -u cortex node /home/cortex/cortex/scripts/onedrive-setup.js` et colle-la.
6. **Siri** : app Raccourcis → « Ouvrir l'URL » `https://<…>.ts.net/m.html?dicter=1`, nommé « Cortex » (une dictée),
   ou `https://<…>.ts.net/m.html?vocal=1`, nommé « Parle à Cortex » (le mode vocal, mains libres).

## Connexions aux sites

L'assistant ne tape jamais de mot de passe. Quand un site lui demande une connexion, il t'envoie une carte
« connecte-toi » : « Se connecter à … » montre ce Chrome en plein écran dans Cortex, sur la page de connexion du site (page
`/bureau` : un doigt fait défiler, pincer agrandit, ← ⟳ 🌐, Coller), tu te connectes (Bitwarden remplit après ton PIN), puis
« C'est fait » en haut te ramène à la conversation, qui reprend seule. Chaque réservation passe par une carte à valider.

## Brancher un compte depuis le téléphone

Menu ⋯ → Ce que voit Cortex → **Ajouter ou reconnecter un compte** ouvre la page complète sur les comptes.
- **Gmail, iCloud** : mot de passe pour application, comme sur le PC.
- **Outlook / Microsoft** : un code à taper sur microsoft.com/devicelogin (marche de partout).
- **Google Drive / Google Agenda** : Google renvoie sa réponse au serveur, `https://<nom-de-la-vm>.<ton-tailnet>.ts.net/oauth/google`.
  Une seule fois, dans le projet Google « Cortex » : Clients → Créer un client → **Application Web**, URI de
  redirection autorisée = cette adresse exacte ; télécharger le JSON et le choisir dans le formulaire. Les fois
  suivantes, l'identifiant gardé est repris.

## Ne plus être coupé de Google tous les 7 jours

En mode « Test », Google coupe l'accès de Cortex au bout de 7 jours. Pour un usage personnel, publier sans faire
vérifier l'application suffit (Google affiche un avertissement à la connexion, 100 utilisateurs au plus) :
1. Google Auth Platform → **Branding** : nom « Cortex », adresse d'assistance et adresse du développeur (la tienne).
   Enregistrer.
2. Google Auth Platform → **Audience** → **Publier l'application** → Confirmer (état « En production »).
3. Reconnecter une fois chaque compte Google (bouton Reconnecter) : le nouvel accès ne s'arrête plus au bout de 7 jours.

## OneDrive vu par le serveur

Le service `cortex-onedrive` monte tout le OneDrive en lecture seule dans `/home/cortex/OneDrive` (rclone mount,
cache de 5 Go dans `~/.cortex/onedrive-mount/cache`). Cortex écrit sa configuration (le jeton de la synchro des
notes) une fois déverrouillé ; d'ici là, le service réessaie toutes les 30 secondes. Le dossier de notes en est
exclu (il est copié à part, en lecture-écriture). État : `systemctl status cortex-onedrive`.

## Copies depuis les PC

Une école bloque souvent les applications extérieures (« Approbation administrateur requise ») : le serveur ne peut
se connecter lui-même ni à son OneDrive ni à sa messagerie. Un PC, lui, a déjà les deux : l'appli OneDrive de Windows
et l'Outlook classique. **L'appli Cortex de ce PC les copie vers le serveur**, sans SSH, sans rclone, sans tâche
planifiée (`lib/relay-client.js` côté PC, `lib/relay.js` côté serveur) :

- sur un PC qui ouvre le Cortex du serveur, la fenêtre **Copies de ce PC** s'ouvre toute seule la première fois (ou :
  clic droit sur l'icône près de l'horloge → « Copies de ce PC… »). Elle liste ce que ce PC a vraiment : ses dossiers
  « OneDrive - <ORGANISME> », les boîtes de son Outlook classique. **Activer** suffit ; « Pas sur ce PC » ne
  redemande plus. Un PC sans l'un ni l'autre ne voit rien ;
- les copies tournent tant que l'appli est lancée (elle propose de démarrer avec Windows) : les fichiers toutes les
  15 minutes, les mails toutes les 2 minutes quand Outlook est ouvert (l'appli ne l'ouvre jamais) ;
- le PC porte son **nom Windows** (Paramètres → Système → Renommer ce PC) : renommé là, renommé dans Cortex ;
- « Activer » donne au PC un **jeton de relais** qui ne sert qu'aux copies (ni notes, ni mails reçus, ni réglages),
  gardé chiffré sur le PC. **Réglages → Mes PC** montre chaque PC, ce qu'il copie, son dernier passage, et
  « Arrêter les copies de ce PC » (PC perdu ou prêté : son jeton ne vaut plus rien) ;
- la page **Santé** a une ligne par PC et par copie.

Ce que le serveur en fait :

- **fichiers** : dans `/home/cortex/OneDrive - <ORGANISME>` (même nom que sur le PC : Cortex y retrouve le dossier
  branché « OneDrive – <ORGANISME> »). Un seul sens, PC → serveur. Deux PC, deux versions d'un fichier : **le plus
  récent gagne**. Un fichier n'est supprimé sur le serveur que par le PC qui l'avait envoyé ou listé ; si beaucoup
  disparaissent d'un coup (plus de 20 et plus d'un cinquième, ou plus de 1 000), rien n'est supprimé avant ta réponse
  dans « Mes PC ». Un fichier
  « en ligne uniquement » n'est jamais téléchargé par la copie ; au-delà de 2 Go, un fichier est sauté et compté ;
- **mails** : `relay/mail/<adresse>/` des données locales ; un compte « Outlook du PC » par adresse, créé tout seul.
  Ce que Cortex écrit (réponse, brouillon) attend dans `relay/outbox/` et n'est donné qu'à **un seul PC**, dont
  Outlook a la boîte. Un mail qui ne part pas (ou dont le PC n'a pas confirmé l'envoi au bout d'une heure) apparaît
  dans « Mes PC » sous **Mails non partis**, avec « Réessayer » et « Abandonner » : il ne repart jamais tout seul.
  Pas de pièce jointe par ce chemin.

**Sur une VM installée avant ces copies, une fois** (déplace l'ancienne copie par SSH dans le dossier de Cortex, qui
ne pouvait qu'y lire ; `setup.sh` le fait aussi) :

```
ssh -t oracle-vm "sudo bash /home/cortex/cortex/scripts/vm/relay-migrate.sh"
```

Active ensuite les copies dans l'appli sans attendre : tant que l'ancienne tâche planifiée tourne encore, elle recopie
dans `/srv/cortex-ecole/OneDrive`, que Cortex ne lit plus.

Sans cette commande : les mails marchent, mais la copie du OneDrive attend, avec une ligne rouge dans Santé (« dossier à
déplacer sur le serveur »). Ensuite, « Activer » sur le PC retire ses tâches planifiées « Cortex - OneDrive ecole »
et « Cortex - Outlook du PC ». Pour essayer ailleurs : `CORTEX_RELAY_ROOT` (dossier qui reçoit les copies).

### L'ancienne méthode (SSH et tâches planifiées)

`scripts/onedrive-ecole-sync.ps1` et `scripts/outlook-pc-sync.ps1` copiaient par `rclone` et `ssh` vers
`/srv/cortex-ecole/` (clé SSH d'administration sur chaque PC, tâches planifiées). Ils marchent encore sur un PC dont
l'appli n'est pas à jour ; les mails qu'ils déposent dans `/srv/cortex-ecole/mail/` sont toujours lus. Leurs deux
lignes de Santé (« Copie du OneDrive de l'école », « Outlook du PC ») disparaissent dès qu'un PC copie par l'appli.

## Santé de Cortex

La page **Santé** (Réglages → Santé de Cortex sur le PC, ⋯ → Santé de Cortex sur le téléphone, `GET /api/health`, `lib/health.js`)
dit ce qui marche et ce qui est à réparer. Le Cortex de `cortex.service` est le **propriétaire** (`CORTEX_OWNER=1`) :
il voit aussi le OneDrive monté, les relais du PC, les mises à jour et la place sur le disque ; un Cortex invité ne
voit que ses comptes, sa synchro, sa connexion Claude et sa sauvegarde. Un élément qui passe au rouge envoie une
notification « Cortex a besoin de toi », une fois par panne (pannes déjà dites : `health-alerts.json` des données).

- les relais du PC écrivent à chaque passage `/srv/cortex-ecole/status/ecole.json` et `outlook.json`
  (`{ at, pc, ok, detail }`, par `ssh`) : sans nouvelles depuis un jour → « PC éteint ou hors ligne » (orange) ;
- `scripts/vm/update.sh` écrit `/var/lib/cortex/update.json` (`ok`, `rollback`, `waiting`, `fetch-failed`).

Ces deux dossiers sont créés par `setup.sh`. Sur une VM déjà installée, une fois :
`sudo install -d -o ubuntu -g cortex -m 2750 /srv/cortex-ecole/status && sudo install -d -m 0755 /var/lib/cortex`
(sans le premier, les relais du PC n'apparaissent pas : leur `ssh` échoue, noté seulement dans le journal du PC).
Pour essayer ailleurs : `CORTEX_RELAY_DIR`, `CORTEX_UPDATE_STATE`.

## La banque

Facultatif. Le service `cortex-banque` garde la clé et lit le compte courant (La Banque Postale, par Enable Banking), hors
de portée de Cortex. Ce qui est protégé, et ce qui ne l'est pas : [docs/banque/SECURITE.md](../../docs/banque/SECURITE.md).
Une fois, à la main (se relance sans casse) :

    ssh oracle-vm 'curl -fsSL https://raw.githubusercontent.com/hugobertagna/cortex/develop/scripts/vm/banque.sh | sudo bash'

Puis dans Cortex : téléphone, ⋯ → **Banque** ; PC, Réglages → Mes Dépenses, Tricount → **Banque**. Avant cette commande, rien
ne change sur la VM et l'écran reste caché.

Elle met aussi la mise à jour automatique à l'abri : root la lance depuis `/usr/local/lib/cortex/update.sh` et installe ce
qui vient de `/opt/cortex-source`, sa propre copie du dépôt. **Ensuite, ne lance plus en root un script de
`/home/cortex/cortex`**, même là où cette notice l'écrit : prends le même dans `/opt/cortex-source/scripts/vm/`.

- Journal : `sudo journalctl -u cortex-banque` (jamais une opération, un code ni un secret).
- Après un redémarrage de la VM, ou une mise à jour du service lui-même, la banque attend ton mot de passe Cortex.
- Retirer : dans Cortex, « Tout effacer », puis la même commande terminée par `| sudo bash -s remove`.

## Mises à jour automatiques

`cortex-update.timer` lance `scripts/vm/update.sh` toutes les 15 minutes : nouvelle version de la branche suivie →
modules réinstallés si besoin → Cortex redémarré → retour à la version d'avant s'il ne répond pas en une minute.
Rien ne se fait tant que le serveur se verrouillerait au redémarrage. Elle attend aussi que plus personne ne parle à
Cortex depuis trois minutes, sur aucun des Cortex du serveur ; après 45 minutes, seulement la fin de la réponse en cours ;
après deux heures, elle passe. Journal : `journalctl -u cortex-update`.

## Sauvegardes

Chaque jour, `<notes>/.cortex-serveur/sauvegardes/AAAA-MM-JJ.cortexbak` (chiffré) et `master-key.json` (la clé,
enveloppée par le mot de passe). Restaurer sur une VM neuve, Cortex arrêté :

    sudo systemctl stop cortex
    sudo -u cortex node /home/cortex/cortex/scripts/restore-backup.js "/home/cortex/notes/.cortex-serveur/sauvegardes/AAAA-MM-JJ.cortexbak"
    sudo systemctl start cortex

## Accueillir d'autres personnes sur le même serveur

Chaque personne a **son propre Cortex** : son utilisateur Linux (`cx-<nom>`), son dossier de notes, ses comptes,
sa clé des secrets (personne d'autre ne peut ouvrir ses comptes, pas même le propriétaire de la VM), son port.
Un aiguillage (`cortex-hub`, lib/hub.js) prend l'adresse que sert Tailscale et envoie chaque appareil vers le Cortex
choisi (« Quel est ton Cortex ? », une fois par appareil ; menu ⋯ → Changer de personne).

    sudo bash /home/cortex/cortex/scripts/vm/add-user.sh --owner matheo lea   # la première fois
    sudo bash /home/cortex/cortex/scripts/vm/add-user.sh paul                 # les suivantes
    sudo bash /home/cortex/cortex/scripts/vm/add-user.sh --invite lea         # un nouveau lien

Le script affiche un lien `https://<serveur>/bienvenue.html#…` à envoyer à la personne (valable 7 jours, une
fois) : elle y choisit son identifiant, son mot de passe et son code à 6 chiffres, puis branche ses comptes depuis
« Ce que voit Cortex ». La personne doit être dans ton réseau Tailscale (Tailscale → Partager la machine, ou
l'inviter dans ton réseau). La première fois, ton Cortex passe du port 4747 au port 4750 (l'aiguillage prend 4747).

Ce que les autres personnes n'ont pas (partagé avec le propriétaire, donc jamais) : le navigateur du serveur pour
se connecter aux sites, le OneDrive monté. Leurs notes se synchronisent avec leur OneDrive comme les tiennes.
Une mise à jour redémarre tous les Cortex ; ceux qui n'ont pas choisi « Rester ouvert » attendent la connexion de
leur personne.
