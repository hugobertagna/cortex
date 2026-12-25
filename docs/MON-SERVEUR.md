# Ton Cortex, sur ton serveur

Pour avoir Cortex sur ton téléphone, il faut une machine qui reste allumée. Ce guide en monte une **à toi** : ton serveur, ton mot de passe, tes comptes. Rien n'est partagé avec la personne qui t'a donné Cortex : elle ne peut ni voir ni ouvrir ton serveur.

Tu n'as pas besoin de savoir programmer. Tu vas surtout copier des lignes et suivre des pages.

> **Tu veux seulement essayer ?** Installe Cortex sur ton PC ([page d'accueil](../README.md#installer)). Ce guide peut attendre.

## Avant de commencer

| Il te faut | Pourquoi | Prix |
|---|---|---|
| Un compte [Oracle Cloud](https://www.oracle.com/cloud/free/) | la machine qui reste allumée | gratuit dans les limites « Always Free » ; une carte bancaire est demandée pour vérifier ton identité |
| Un compte [Tailscale](https://tailscale.com) | le chemin privé entre ton téléphone et ta machine | gratuit pour une personne |
| Une appli de codes (Google Authenticator, Bitwarden…) | la deuxième étape de ta connexion | gratuit |
| Un compte Claude payant | l'assistant | facultatif ; le reste marche sans |

Une chose à savoir : **ce serveur se met à jour tout seul** avec le code publié sur cette page GitHub. Tu fais donc confiance à ceux qui le publient, comme pour toute appli. Pour l'arrêter : [Les mises à jour](#les-mises-à-jour).

## 1. Installer Cortex sur ton PC

1. Ouvre la page des [versions](https://github.com/hugobertagna/cortex/releases/latest), télécharge **Cortex-Setup-X.Y.Z.exe** et lance-le.
2. Windows affiche « Windows a protégé votre ordinateur ». Clique **Informations complémentaires**, puis **Exécuter quand même**.

**Pourquoi cet avertissement ?** Une signature coûte de l'argent chaque année, et Cortex n'en a pas. Windows ne dit pas que le fichier est dangereux : il dit qu'il ne connaît pas son auteur. Il a raison d'être prudent, et tu devrais l'être aussi : n'accepte que si le fichier vient de la page ci-dessus, jamais d'un lien reçu dans un message.

## 2. Créer la machine chez Oracle

1. Connecte-toi à Oracle Cloud, menu **Compute → Instances → Create instance**.
2. **Image** : Ubuntu 24.04. **Shape** : Ampere, `VM.Standard.A1.Flex` (la seule qui convienne : Cortex attend une machine ARM). Prends 2 processeurs et 12 Go de mémoire, et vérifie que la page affiche « Always Free ».
3. **SSH keys** : choisis « Generate a key pair » et télécharge la clé privée. C'est la clé de ta machine : ne la donne à personne.
4. **Create**. Quand l'état devient « Running », note l'adresse **Public IP**.

Si Oracle répond « Out of capacity », ce n'est pas une erreur de ta part : il n'y a plus de place, réessaie plus tard.

## 3. Entrer dans la machine

Sur ton PC, ouvre **PowerShell** (menu Démarrer). Remplace le nom du fichier et l'adresse par les tiens :

```powershell
ssh -i "$HOME\Downloads\ssh-key.key" ubuntu@ADRESSE
```

La première fois, réponds `yes`. Si on te dit que la clé est « too open » :

```powershell
icacls "$HOME\Downloads\ssh-key.key" /inheritance:r /grant:r "${env:USERNAME}:R"
```

Tu es dans la machine quand la ligne commence par `ubuntu@`. **Toutes les commandes des étapes 4 à 7 se tapent là.**

## 4. Installer Cortex sur la machine

```bash
curl -fsSL https://raw.githubusercontent.com/hugobertagna/cortex/main/scripts/vm/setup.sh | sudo CORTEX_BRANCH=main bash
```

C'est long, et souvent muet : laisse faire. À la fin, une suite de lignes `active` veut dire que tout tourne. La même commande peut être relancée sans rien casser.

`main` est la branche des versions publiées. L'autre, `develop`, reçoit les nouveautés avant qu'elles soient éprouvées.

## 5. Le chemin privé jusqu'à ton téléphone

```bash
sudo tailscale up
```

Une adresse s'affiche : ouvre-la dans ton navigateur et connecte-toi à **ton** compte Tailscale. Puis :

```bash
sudo tailscale serve --bg 4747
```

La réponse donne l'adresse de ton Cortex, qui finit par `.ts.net`. Garde-la. Si on te demande d'activer HTTPS, suis le lien proposé.

Installe l'appli **Tailscale** sur ton téléphone, avec le même compte. Seuls tes appareils peuvent ouvrir cette adresse : ta machine n'a aucune porte ouverte sur Internet pour Cortex.

## 6. Ton mot de passe

```bash
sudo -u cortex node /home/cortex/cortex/scripts/remote-2fa.js
```

La commande demande un mot de passe Cortex (12 caractères au moins), un identifiant, puis un code à 6 chiffres à ajouter dans ton appli de codes. Elle donne aussi des codes de secours : **écris-les sur papier**. Personne ne peut retrouver ce mot de passe à ta place, il protège tes comptes.

Sur le téléphone, ouvre l'adresse en `.ts.net` et connecte-toi. Dans Safari : Partager → **Sur l'écran d'accueil**.

Cortex te propose alors **Rester déverrouillé après les redémarrages**. Oui : il repart seul et se met à jour. Mais la clé de tes comptes est alors écrite sur la machine, et une copie de son disque suffirait à les ouvrir. Non : après chaque redémarrage, il attend que tu te connectes.

## 7. L'assistant (facultatif)

```bash
sudo -u cortex env CLAUDE_CONFIG_DIR=/home/cortex/.cortex/claude /home/cortex/.local/bin/claude auth login
```

Une adresse s'affiche : ouvre-la, connecte-toi à **ton** compte Claude, recopie le code. N'utilise pas le compte de quelqu'un d'autre : son propriétaire pourrait voir passer tes questions.

## 8. Brancher ton Google

Google n'a pas de bouton tout prêt pour Cortex. Tu crées donc ta propre inscription, gratuite, une seule fois. Elle t'appartient : personne d'autre ne s'en sert. Le plus simple est de le faire sur un ordinateur, avec le compte Google à brancher.

1. **Le projet.** Ouvre [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate), nomme-le `Cortex`, clique **Créer**.
2. **L'agenda.** Ouvre [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), clique **Activer**.
3. **Le Drive**, si tu le veux. Ouvre [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com), clique **Activer**. Les mails n'ont besoin de rien.
4. **Le nom.** Ouvre [Google Auth Platform](https://console.cloud.google.com/auth/overview) : nom `Cortex`, ton adresse, type **Externe**.
5. **Sans date de fin.** Dans [Audience](https://console.cloud.google.com/auth/audience), clique **Publier l'application**, puis **Confirmer**. Sans cela, Google coupe l'accès tous les 7 jours. Publier ne rend rien public : ni tes mails, ni ton Cortex.
6. **La clé.** Dans [Clients](https://console.cloud.google.com/auth/clients/create), choisis **Application Web**. Sous « URI de redirection autorisés », colle l'adresse de ton Cortex suivie de `/oauth/google` : `https://ton-serveur.ton-reseau.ts.net/oauth/google`. Clique **Créer**, puis **Télécharger au format JSON**. Ce fichier est à toi, ne l'envoie à personne.
7. **Dans Cortex.** Ouvre ton adresse en `.ts.net` : **Réglages → Mails et agendas** sur un ordinateur, **⋯ → Ce que voit Cortex** sur le téléphone. Choisis Google : la fenêtre redonne l'adresse exacte de l'étape 6. Choisis le fichier, puis **Se connecter avec Google**.

**Google affiche « Google n'a pas validé cette application ».** C'est attendu : l'application, c'est ton inscription de tout à l'heure, et tu ne l'as pas fait examiner par Google. Clique **Paramètres avancés**, puis **Accéder à Cortex**, et laisse les cases cochées. Ne le fais que pour l'inscription que tu viens de créer : devant le même message pour une application que tu ne connais pas, arrête-toi.

iCloud et Outlook se branchent au même endroit, la fenêtre donne les étapes.

## 9. Le même Cortex sur ton PC

Installe [Tailscale](https://tailscale.com/download) sur ton PC, avec le même compte, puis ouvre l'adresse en `.ts.net` dans ton navigateur : c'est le même Cortex que sur le téléphone.

L'application Cortex de ton PC, elle, garde son propre dossier de notes tant que les deux ne sont pas reliés. Pour les relier, il faut un OneDrive personnel : suis « Notes (OneDrive) » dans la [notice technique](../scripts/vm/README.md#réglages-à-faire-une-fois-par-toi), puis ouvre dans l'application ce même dossier de notes. Elle y trouve l'adresse de ton serveur et l'ouvre toute seule.

## Après

### Les sauvegardes

Cortex en écrit une chiffrée chaque jour, à côté de tes notes. **Si tes notes ne sont pas dans OneDrive, cette sauvegarde est sur la même machine : elle disparaît avec elle.** La restaurer : [Sauvegardes](../scripts/vm/README.md#sauvegardes).

### Les mises à jour

La machine regarde toutes les 15 minutes, et revient à la version d'avant si la nouvelle ne démarre pas. Pour l'arrêter, puis la remettre :

```bash
sudo systemctl disable --now cortex-update.timer
sudo systemctl enable --now cortex-update.timer
```

### Quand ça ne marche pas

| Ce que tu vois | Ce que tu fais |
|---|---|
| La page ne s'ouvre pas sur le téléphone | Ouvre l'appli Tailscale : elle doit être connectée. |
| « Cortex a redémarré et attend ton mot de passe » | Connecte-toi avec ton mot de passe. |
| Google redemande une connexion chaque semaine | L'étape 8.5 manque : publie l'application, puis reconnecte le compte. |
| Autre chose | ⋯ → **Santé de Cortex** dit ce qui est à réparer. Sur la machine : `sudo systemctl status cortex`. |

### Tout retirer

Supprime la machine chez Oracle (**Terminate**, en cochant la suppression du disque), le projet dans la console Google, et l'appareil dans Tailscale. Tes notes partent avec la machine : copie-les d'abord.

---

Pour la voix, la banque, les copies depuis un PC de l'école ou plusieurs personnes sur une même machine : la [notice technique du serveur](../scripts/vm/README.md).
