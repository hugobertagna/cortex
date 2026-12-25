# Cortex

**Tes notes, ton agenda, tes mails et tes tâches au même endroit, sur ton PC, avec un assistant qui y cherche pour toi.**

![Aujourd'hui : les rendez-vous, les tâches et la semaine, avec une seule case pour ajouter](docs/images/aujourdhui.png)

Tu écris « coiffeur vendredi 15h30 » ou « rendre le livre lundi », Cortex range. Tu demandes « on dort où à Lyon ? », l'assistant relit tes notes et montre où il a trouvé.

| Une note, et l'assistant à côté | Sur le téléphone |
|---|---|
| ![Une note de voyage ouverte, l'assistant répond à côté et cite la note](docs/images/note-et-assistant.png) | <img src="docs/images/telephone.png" width="260" alt="La journée sur un téléphone"> |

Les noms et les rendez-vous de ces images sont inventés.

## Installer

1. Ouvre la page des [versions](https://github.com/hugobertagna/cortex/releases/latest) et télécharge **Cortex-Setup-X.Y.Z.exe** (Windows).
2. Lance-le. Windows affiche « Windows a protégé votre ordinateur » : **Informations complémentaires**, puis **Exécuter quand même**. Cet avertissement est normal ici : Cortex n'a pas acheté de signature, donc Windows ne sait pas qui l'a fait et ne peut pas s'en porter garant. Ne continue que si le fichier vient bien de cette page.
3. Cortex crée un dossier de notes dans tes Documents et s'ouvre. Rien d'autre n'est obligatoire.

Ensuite, si tu veux :

- **l'assistant** a besoin d'un compte Claude (un abonnement payant chez Anthropic) ou d'une clé API ;
- **tes mails et ton agenda** se branchent dans Réglages → Mails et agendas (Google, iCloud, Outlook) ;
- **ton téléphone** a besoin d'un Cortex qui reste allumé : [un serveur à toi](docs/MON-SERVEUR.md), ou un PC.

macOS et Linux : dans le navigateur, depuis le code ([comment faire](docs/MANUEL.md#option-3--mode-navigateur-windows-macos-linux)).

## Ce que Cortex voit, et ce qu'il ne voit pas

| | |
|---|---|
| **Tes notes** | De simples fichiers sur ton disque, lisibles sans Cortex. Il ne lit que ton dossier de notes et les dossiers que tu branches. |
| **Tes mails, ton agenda, ton Drive** | Seulement si tu les branches. Leur copie reste sur ta machine ; les mots de passe d'accès y sont chiffrés sous Windows. |
| **Ton argent** | Seulement si tu branches Mes Dépenses, Tricount ou ta banque. Lecture seule à la banque : aucun paiement n'est possible. |
| **Ce qui part chez Anthropic** | Quand tu parles à l'assistant : ta question et ce qu'il lit pour y répondre (des bouts de notes, de mails et, si l'argent est branché, quelques lignes de dépenses ; un interrupteur coupe l'argent). Sans l'assistant, rien. |
| **Ce qui part ailleurs** | Vers les services que tu branches, et vers GitHub pour savoir si une nouvelle version existe (ça se coupe dans Réglages). |
| **Les auteurs de Cortex** | Ne reçoivent rien : pas de compte Cortex, pas de statistiques, pas de publicité. |

L'assistant ne supprime rien pour toujours, et n'écrit à quelqu'un que si tu le demandes. Le détail est dans [Sécurité et vie privée](docs/MANUEL.md#sécurité-et-vie-privée).

## Pour aller plus loin

- [Le manuel](docs/MANUEL.md) : tout ce que Cortex sait faire, les raccourcis, l'installation depuis le code.
- [Ton Cortex, sur ton serveur](docs/MON-SERVEUR.md) : pour l'avoir sur ton téléphone, pas à pas.
- [Participer](CONTRIBUTING.md) et [ce qui change à chaque version](CHANGELOG.md).

Cortex est gratuit, sous licence [MIT](LICENSE), sauf `editor/onlyoffice/` (AGPL-3.0) : [le détail](docs/MANUEL.md#licence).
