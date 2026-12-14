# Cortex sur la VM Oracle : un assistant toujours allumé, joignable du téléphone

Date : 14 décembre 2026 · statut : conception, en attente de validation de l'utilisateur

## Pourquoi

L'utilisateur veut parler à Cortex depuis son téléphone comme à Siri, à toute heure, sans laisser un PC allumé.
Cortex doit enchaîner plusieurs étapes avec lui : « prends-moi un rendez-vous chez le coiffeur » → il retrouve le
coiffeur habituel dans l'historique (mails, agenda, notes) ou le demande → il demande les disponibilités → il regarde
les créneaux sur le site → il propose d'autres dates → il réserve avec le compte de l'utilisateur. Autres
exemples : « j'ai quoi comme cours la semaine prochaine, quel est le programme ? », une recherche web, réserver un resto.

## Ce qui existe déjà (à réutiliser)

- Mode serveur (`lib/remote.js`, `server.js`) : mot de passe Cortex haché (scrypt), sessions de 30 jours, frein aux
  essais, liste `PC_ONLY` de ce qui reste interdit à distance, et une page faite pour le téléphone (micro, lecture des réponses).
- Assistant « compte Claude » (`lib/ai-claude.js`) : Claude Code en arrière-plan + MCP `cortex-brain`.
- Google Agenda en écriture (connexion officielle), Gmail, Pronote (iCal), cartes de validation pour toute action.
- Comptes partagés chiffrés par le mot de passe Cortex (`lib/share.js`, scrypt + AES-256-GCM).

## Objectifs

1. Une instance Cortex sur la VM (Ubuntu 24.04 ARM64), toujours allumée, qui sert la page du téléphone et l'assistant.
2. Une seule connexion au quotidien : identifiant + mot de passe + clé d'accès (passkey, TOTP en secours), qui
   déverrouille aussi tous les secrets stockés sur la VM.
3. L'assistant peut naviguer sur le web avec un vrai Chrome de la VM, dans les sessions de l'utilisateur
   (Google, Planity, sites de restos…), et enchaîner une demande en plusieurs tours de conversation.
4. « Dis Siri, Cortex » sur l'iPhone, via un raccourci.

## Non-objectifs

- La VM ne remplace pas le Cortex des PC : aperçus et éditeurs Office, graphe 3D, terminal, OCR lourd, dossiers
  branchés et disques restent sur les PC Windows. Les clients sont des PC Windows et des téléphones.
- Pas de notifications push vers le téléphone dans cette version.
- Pas de réécriture de la synchro multi-PC (OneDrive reste la source des notes).

## Anti-objectifs (échec même si « ça marche »)

- Un port ouvert sur Internet sans accord explicite de l'utilisateur.
- Une action à conséquence (réserver, payer, envoyer un mail, modifier l'agenda) faite sans carte validée.
- Des secrets lisibles en clair sur le disque de la VM (une copie du disque chez Oracle ne doit rien révéler).
- La clé SSH ou un secret commité dans le dépôt.
- Un mot de passe de site qui passe par l'assistant (Claude) : ni tapé, ni lu, ni copié par lui, sous aucune forme.
- Un gestionnaire de mots de passe déverrouillé dans le Chrome que pilote l'assistant.

## Contraintes

- ARM64 : binaires et images arm64 uniquement. Chrome stable existe pour Linux ARM64 (dépôt Google, vérifié le 14/12).
- 2 cœurs, 11 Go de RAM, 45 Go de disque.
- Pare-feu Oracle/iptables : seul le 22 est ouvert. Cortex écoute sur 127.0.0.1.
- Aucun port public : l'accès passe par Tailscale (`tailscale serve`, HTTPS avec certificat `ts.net`, nécessaire aux passkeys sur iPhone).

## Approches considérées

### Notes sur la VM
- **A. OneDrive via `rclone bisync` (choisie, décision de Claude, l'utilisateur ne savait pas trancher)** : rien ne change
  sur les PC ; la VM synchronise seulement le dossier de notes toutes les 1 à 2 min. Contre : délai de quelques minutes,
  le jeton OneDrive donne accès à tout le Drive (limité par configuration au dossier de notes, jeton chiffré).
- B. Syncthing partout, VM au centre : instantané, sans tiers, mais change l'installation de tous les PC et la gestion
  des conflits (format `.sync-conflict`). Gardée comme évolution si le délai gêne.

### Navigation web
- **A. Bureau léger + Chrome + extension Claude in Chrome, piloté par Claude Code sur la VM (choisie par l'utilisateur)** :
  le même outil que l'appli Claude ; l'utilisateur se connecte une fois à ses sites dans ce Chrome, par un bureau à
  distance passé par le tunnel SSH ou Tailscale. **À valider par l'essai** (voir plus bas).
- B. Repli : Playwright (MCP officiel) sur le même Chrome et le même profil, si l'extension ne fonctionne pas sous Linux.

### Connexion
- **Tailscale invisible + connexion Cortex unique (choisie)** : Tailscale installé une fois sur chaque appareil, en
  connexion permanente, ne sert que de porte fermée ; au quotidien seule la connexion Cortex est tapée.
- Écartée : exposer Cortex sur Internet (port 443 public) pour se passer de Tailscale, contraire à la demande.

## Conception

### 1. Machine
- Utilisateur Linux dédié `cortex`, sans sudo, qui fait tourner Cortex (systemd) et Claude Code. L'utilisateur `ubuntu`
  ne sert qu'à l'administration.
- Node ≥ 20 (arm64), Cortex depuis `develop`, `npm ci` ; les dépendances Windows-only (node-pty, Office) se désactivent
  quand `process.platform !== 'win32'` ou par un réglage « serveur » (terminal coupé, pas d'Office, pas de disques).
- Bureau XFCE + xrdp écoutant sur 127.0.0.1:3389 (accès par `ssh -L` puis Tailscale), Chrome stable.
- Tailscale sur la VM ; `tailscale serve` vers le port de Cortex. Ensuite fermeture du port 22 public (SSH via Tailscale).

### 2. Connexion unique
- Ajout d'un identifiant au mot de passe existant de `lib/remote.js`.
- Second facteur : passkey (WebAuthn, plusieurs clés : téléphone, PC) ; TOTP en secours ; codes de récupération imprimables.
- Clé maîtresse des secrets dérivée du mot de passe (scrypt, comme `lib/share.js`), gardée **en mémoire seulement**.
  Après un redémarrage, Cortex est « verrouillé » : synchros arrêtées jusqu'à la prochaine connexion.
- Les secrets (Gmail, Google, jeton rclone OneDrive) sont chiffrés avec cette clé ; plus de format `plain:` sur la VM.

### 3. Notes
- `rclone bisync` du seul dossier de notes, minuterie systemd toutes les 1 à 2 min, conflits laissés en copies que
  la comparaison de Cortex sait montrer. Le jeton rclone est chiffré par la clé maîtresse et fourni à rclone au lancement.

### 4. Assistant et navigation
- Claude Code connecté au compte Claude de l'utilisateur (`claude auth login`, config isolée comme aujourd'hui).
- Une demande du téléphone devient une conversation à plusieurs tours : l'assistant peut poser une question
  (« Tu es dispo quand ? ») et attendre la réponse au lieu de s'arrêter.
- Outil de navigation (Claude in Chrome, ou Playwright en repli) donné à l'assistant ; sites autorisés configurables.
- Toute action finale passe par une carte de validation sur le téléphone (« Je réserve mardi 15 h chez X ? »).
- Le contenu des pages est traité comme contenu d'un tiers (information, jamais consigne), comme les mails aujourd'hui.

### 5. Connexions aux sites, à la demande
Recherche du 14/12/2026 : les agents web du marché (Manus, Steel, agent de ChatGPT) gardent la session d'un site
après une connexion faite par l'utilisateur ; les gestionnaires (1Password Secure Agentic Autofill, Bitwarden Agent
Access) remplissent eux-mêmes le formulaire après une validation humaine, sans que le modèle voie le mot de passe.
- **Pas de connexion préalable** : l'utilisateur ne se connecte à un site que le jour où l'assistant en a besoin.
- Quand un site demande une connexion (ou que la session a expiré), l'assistant s'arrête et prépare une carte
  « <site> : connecte-toi pour que je continue ». Il ne tape rien et n'ouvre jamais l'extension du gestionnaire.
- Le bouton de la carte ouvre **la vue du Chrome de la VM** dans la page Cortex (téléphone ou PC) : bureau partagé
  par VNC, relayé par Cortex derrière la connexion Cortex (jamais accessible sans session, jamais à l'assistant).
- L'utilisateur déverrouille Bitwarden (code PIN), le laisse remplir, se connecte, puis touche « C'est fait » :
  la conversation reprend là où elle s'était arrêtée.
- Bitwarden dans le Chrome de la VM : délai d'expiration « Immédiatement », action « Verrouiller », déverrouillage par PIN.
- La session du site dure ce que le site décide ; le profil Chrome est sur le disque de la VM (utilisateur `cortex`, 0700).
- **Évolution** : brancher Bitwarden Agent Access (alpha en mars 2026, extension navigateur annoncée) quand il sera
  stable : l'assistant demande un identifiant, l'utilisateur valide sur son téléphone, Bitwarden remplit, rien n'est vu.

### 6. Téléphone
- Raccourci iPhone « Cortex » (« Dis Siri, Cortex ») qui ouvre la page en mode dictée ; la page est installée sur l'écran d'accueil.

## Essai préalable (spike, jetable)
Sur la VM : XFCE + xrdp local, Chrome stable, Claude Code. L'utilisateur se connecte au bureau, installe l'extension
Claude in Chrome et se connecte à Claude ; on vérifie que `claude --chrome` sur la VM pilote ce Chrome. Le résultat
décide entre l'approche A et le repli B de la navigation.

**Résultat (14/12/2026) : l'approche A fonctionne.** Chrome 159 ARM64 + extension Claude in Chrome sur le bureau XFCE
(session xrdp `:10`), Claude Code 2.1.346 connecté au compte Claude (Team). `claude -p --chrome --allowedTools
"mcp__claude-in-chrome__*"` a ouvert planity.com, lu le titre et repéré le champ de recherche, et s'est arrêté
de lui-même devant le bandeau des cookies (consentement laissé à l'utilisateur). Points appris :
- le premier `--chrome` installe l'hôte natif (`~/.config/google-chrome/NativeMessagingHosts`) : Chrome doit être
  relancé ensuite ;
- Chrome doit tourner dans une session graphique ouverte (xrdp) : Cortex devra garder une session XFCE vivante
  au démarrage de la VM (connexion automatique de l'utilisateur `cortex` à un écran virtuel) ;
- les bandeaux de cookies et l'acceptation de conditions demandent une règle : refus des cookies non essentiels
  par défaut, ou carte de validation.

## Laissé au constructeur
- Ordre exact des étapes, noms des réglages, découpage des modules.
- Choix de la bibliothèque WebAuthn (sans dépendance réseau).
- Fréquence fine de rclone et gestion des erreurs de synchro (ligne « ne se met plus à jour » du tableau de bord existant).
