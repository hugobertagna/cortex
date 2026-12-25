# La banque dans Cortex : ce qui est protégé, contre quoi, et ce qui ne l'est pas

Cortex lit le compte courant (La Banque Postale) par [Enable Banking](https://enablebanking.com), trois fois par jour, en
**lecture seule**. Ce document dit où sont les secrets, qui peut les atteindre, et **ce qui reste possible**.

## Ce qu'on protège

| Quoi | Pourquoi | Où |
|---|---|---|
| La clé privée | elle signe chaque demande à Enable Banking | coffre du service, chiffrée |
| L'identifiant de l'accord et celui du compte | avec la clé, ils donnent les opérations | coffre du service, chiffrés |
| Les opérations | elles racontent une vie | coffre du service, chiffrées ; en mémoire dans Cortex pendant qu'il s'en sert |
| Le mot de passe de la banque | il ouvre tout | **jamais ici** : il ne se tape que sur le site de la banque |

Le solde n'est pas demandé. Ton IBAN et ton nom peuvent arriver dans la réponse de l'accord : ils sont jetés aussitôt. Un IBAN écrit
par la banque dans un libellé ou une référence est masqué avant d'être gardé (reconnu par son pays, sa
longueur et sa clé ; un IBAN espacé et collé au mot d'avant peut échapper). Mais **les noms
restent dans les libellés** : « VIREMENT DE … » dit de qui, et Cortex s'en sert.

## Qui fait quoi

```
 toi ──https (Tailscale)──▶ Cortex (utilisateur cortex)            lit des mails de tiers, fait tourner Claude
                              │  socket Unix, sept ordres
                              ▼
                            cortex-banque (utilisateur cortex-banque)   seul à avoir la clé
                              │  https, hôte fixe
                              ▼
                            api.enablebanking.com ──▶ ta banque
```

Les sept ordres : `status`, `prepare` (rend le certificat, jamais la clé), `link`, `finish`, `unlock`, `read`, `remove`. Aucun
ne rend la clé, l'identifiant de l'accord ni un IBAN reconnu. Aucun ne paie : les appels permis sont une liste fermée (`PERMIS` de
`scripts/vm/banque/api.js`), sans aucun chemin de paiement, et tout autre appel est refusé avant de partir.

## Ce qui sort de Cortex

Quand la banque est reliée **et** que Mes Dépenses est branchée, Cortex envoie à cette appli (la tienne, à l'adresse donnée dans
Comptes) la référence, le libellé, le montant et les dates de **toutes les opérations gardées** : elle répond lesquelles y sont déjà,
et propose un nom et une catégorie. L'envoi se fait tout seul, quand la liste ou la pastille « À valider » se dessine et qu'il y a du
nouveau (à la banque ou dans Mes Dépenses), jamais seulement parce que le temps passe. En https, avec ta clé.

- Cette question n'écrit **rien** dans Mes Dépenses. Un ajout ou un lien ne part qu'à ton clic.
- Mes Dépenses et son hébergeur voient donc passer aussi les opérations que tu n'y ajoutes jamais, noms des virements compris.
- Mes Dépenses pas branchée : rien n'y part.

**Tricount** : « Ajouter au Tricount » depuis une opération envoie à Tricount le nom, le montant, la date et le partage que
tu lis dans le résumé, à ton clic seulement, une ligne à la fois. Une dépense que tu dis ou écris à l'assistant (« et mets-le
dans le Tricount … ») peut y aller aussi : Cortex, pas le modèle, relit la ligne et attend ton oui. Les membres de ce tricount les voient. Ni la référence de la
banque ni son libellé d'origine ne partent d'eux-mêmes ; un nom que tu laisses tel quel vient de ce libellé.

Rien ne va à un autre service, sauf ce qui suit.

### Vers Claude, sauf si tu l'éteins

« L'assistant peut lire mon argent » (Réglages, « Assistant ») est **allumé de base dès que Mes Dépenses ou la banque est branchée**.
Toi seul peux l'éteindre ou le rallumer, là, ou d'un clic sur « Allumer et répondre » sous une réponse quand c'est éteint ; éteint par
toi, il le reste. L'assistant ne peut pas y toucher. Éteint, rien ne va à Claude. Allumé, quand tu poses une question d'argent, Cortex
fait le calcul et envoie à Claude, par le compte branché à Cortex :

- des totaux (par catégorie, par marchand, par mois), tes budgets, ce que des amis te doivent ;
- **8 lignes au plus par réponse, 40 par heure** en tout : date, nom, montant, catégorie, et si la dépense est déjà notée.

Une opération de la banque y est réduite au nom du marchand, ou au **prénom** pour un virement ; sans prénom connu, « Un virement ». Ne
partent jamais : l'IBAN, une référence, un numéro, le motif d'un virement, tes notes, un nom de famille reconnu. Un libellé d'une forme
inconnue devient « Autre opération de la banque ». Dans le nom d'une dépense que tu as tapée, le nom de famille est retiré après une
civilité, à côté d'un prénom connu, et après « remboursement », « loyer », « prêt », « cadeau »… (`lib/private-names.js`). Mais ce tri se
fait sur du texte : un prénom rare et son nom ailleurs dans une phrase (« Balade Xavierine Dupontel »), ou un nom de famille écrit seul,
peuvent passer.

**Ce compte Claude peut être à quelqu'un d'autre** : cette personne, et Anthropic, peuvent alors voir ces questions et ces réponses.
Cortex ne peut pas les reprendre une fois parties. L'éteindre arrête la suite, pas ce qui est déjà parti : même dans une conversation
commencée avant, les réponses sur ton argent ne sont plus redonnées à Claude, qui repart sur une session neuve.

## Ce que Cortex garde sur son disque

Le coffre reste dans `cortex-banque`. À côté, Cortex garde tes réponses dans ses données locales (lisibles par son seul utilisateur) :

| Fichier | Ce qu'il dit de la banque | Chiffré |
|---|---|---|
| `bank-cards.json` | des références et tes choix ; ta part, le temps qu'un envoi soit confirmé | en entier |
| `groups.json` | des références, et ce que tu as tapé (noms, montants des groupes) | en entier |
| `tricount-writes.json` | la référence, et la ligne envoyée à Tricount | en entier |
| `chats/`, `chat-shots/` | les échanges de l'assistant sur ton argent (« Ce qui est gardé ») | ces échanges, oui |
| `subscriptions.json` | tes réponses sur les abonnements, par empreintes : ni nom, ni montant | en entier |
| `spend-batch.json` (« Envoyer plusieurs ») | des références seulement | non |
| `tricount.json`, `tricount-cards.json` | rien de la banque, mais les lignes lues dans tes Tricounts, donc aussi celles ajoutées depuis une opération : nom, montant, date | non, sauf le lien et les jetons |

« En entier » veut dire avec la clé des secrets de Cortex, pas celle du coffre. **Avec « Rester déverrouillé », cette clé est
écrite sur le même disque** : une copie du disque ouvre alors ces fichiers. Elle n'ouvre toujours ni le coffre, ni la clé, ni l'accord.
Ces fichiers sont dans les sauvegardes de Cortex, elles-mêmes chiffrées.

## Les menaces, et la réponse

| Attaque | Réponse | Ce qui reste |
|---|---|---|
| Un mail ou un document piégé trompe l'assistant | éteint : aucun de ses outils ne lit l'argent. Allumé : un seul outil, en lecture, qui ne marche que pendant une réponse à toi ; quelques lignes par heure ; web et navigateur fermés dans cette conversation, sauf si tu demandes le web ; une carte (mail, note) ou une tâche qui cite un montant lu est refusée si tu n'as rien demandé d'écrire ; et rien n'est écrit sans carte avec un tel montant, sauf si ta phrase demande de l'écrire (« ajoute le total à ma note »). Les routes `/api/bank`, `/api/bank-cards`, `/api/money`, `/api/groups`, `/api/tricount`, les abonnements et le point argent de la semaine lui restent refusées ; il ne lit pas les données locales de Cortex ; le Chrome du serveur ne s'ouvre pas sur Cortex | **des totaux et 40 lignes par heure** peuvent arriver dans la réponse à l'écran, donc chez Claude. Si tu demandes toi-même le web, ou un mail, dans la même question, un texte piégé pourrait y glisser un montant : relis la carte. Le refus reconnaît un montant écrit en chiffres, pas en toutes lettres. Et **une dépense déjà ajoutée** se lit sur le site de Mes Dépenses ou de Tricount si tu t'y connectes dans le Chrome du serveur, que l'assistant conduit : n'y ouvre pas ces comptes |
| L'assistant est envoyé sur le site d'une banque | refusé par une liste de banques et par les noms qui se disent « banque » : sites de confiance, lecture du web, et chaque adresse ouverte dans le navigateur du serveur (`lib/bank-guard.js`) | une banque absente de la liste et au nom sans « banque » ; un lien **cliqué** dans une page n'est pas vérifié. Il ne tape jamais de mot de passe |
| Cortex lui-même est piraté | il ne peut lire ni le dossier ni la mémoire du service (autre utilisateur, dossier 0700) : pas de clé, pas d'accord | **il peut demander les opérations**, faire retirer l'accord, encombrer la socket, et **voir le mot de passe Cortex quand tu le tapes**. Changer d'application Enable Banking demande ce mot de passe : sans l'avoir vu, il ne peut pas faire relier ta banque à la sienne ; après l'avoir vu, si |
| Cortex piraté essaie de devenir root par la mise à jour automatique | `banque.sh` met `update.sh`, les services et le code de la banque à l'abri dans des dossiers de root, pris directement sur GitHub | voir « La mise à jour » |
| Copie du disque de la VM (sauvegarde, hébergeur, disque jeté) | coffre en AES-256-GCM ; sa clé est elle-même chiffrée par ton mot de passe (scrypt, N = 2^17) et n'est jamais écrite en clair. « Rester déverrouillé » de Cortex n'y change rien | **on peut essayer des mots de passe hors ligne** : sa longueur fait la sécurité. Le hachage de connexion de Cortex (`remote.json`), sur le même disque, est plus rapide à essayer |
| Quelqu'un écoute le réseau | https seulement, TLS 1.2 au moins, certificat vérifié avec les autorités livrées dans Node, proxys ignorés, redirections refusées. Tailscale chiffre entre tes appareils et la VM | une autorité de certification malhonnête |
| Un réglage affaiblit TLS ou espionne Node | le service refuse de démarrer avec `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `NODE_OPTIONS`, `NODE_DEBUG`… | root |
| Retour de la banque falsifié | `state` de 256 bits, une fois, 15 minutes, comparé en temps constant, valable seulement tant que la session Cortex qui l'a demandé vit ; le service le revérifie | rien de connu |
| L'adresse de retour (elle porte un code) traîne | jamais journalisée ; le navigateur est renvoyé aussitôt vers une adresse sans code | l'historique interne du navigateur peut la garder. Le code ne sert qu'une fois et seulement avec la clé |
| Réponse énorme ou piégée | 8 Mo par page, 100 pages, 20 000 opérations, chaque champ vérifié, arrêt vers 5 minutes ; d'une page, seuls les champs utiles restent | |
| Mot de passe essayé en boucle | freiné par Cortex, puis par le service | |
| Vidage mémoire, échange sur disque | `LimitCORE=1` : sur Ubuntu les vidages passent par un programme (apport), et le noyau n'écoute alors pas 0 ; 1 les arrête avant ([fs/coredump.c](https://raw.githubusercontent.com/torvalds/linux/v6.8/fs/coredump.c)). `CoredumpFilter=0` et `MemorySwapMax=0` en plus. Un plantage provoqué sur une machine d'essai ne laisse rien | root, qui peut lire la mémoire |

## Ce qui reste possible, dit franchement

- **Root sur la VM** peut tout, dès que la banque est déverrouillée : lire la mémoire du service, donc la clé et les
  opérations. Verrouillée, il doit attendre que tu tapes ton mot de passe. Aucun réglage ne l'empêche : la VM n'a pas de
  puce de sécurité, et l'hébergeur a techniquement la main sur la machine.
- **Ton PC ou ton téléphone piraté** : l'attaquant voit ce que tu vois et peut capter ton mot de passe.
- **Ton compte GitHub, ou celui de quelqu'un qui peut écrire dans `develop`** : la VM installe seule cette branche, avec les
  droits root. Un mauvais commit poussé là aurait la main sur tout. Double authentification indispensable.
- **Enable Banking** voit passer tes opérations (c'est le prix de ce service) et garde l'accès à ta banque pendant l'accord.
- **Node et Ubuntu** peuvent avoir des failles : la VM doit rester à jour.
- Le mot de passe et la clé vivent dans la mémoire de Node, qui ne permet pas de les effacer à coup sûr.
- Le service ne sait pas reconnaître une ancienne copie du coffre remise à sa place par root.

Au pire, avec la clé et l'accord, un voleur **lit** les opérations jusqu'à la fin de l'accord. Il ne peut pas payer : l'accord donné à
la banque ne couvre que la lecture des opérations.

**Pour tout couper, même sans la VM** : <https://enablebanking.com/data-sharing-consents/>.

## Le mot de passe

- Une clé tirée au hasard chiffre le coffre ; le mot de passe Cortex chiffre cette clé. Rien d'autre ne l'ouvre.
- **Après un redémarrage de la VM, la banque reste verrouillée** jusqu'à ce que tu tapes ton mot de passe dans Comptes → Banque.
  Cortex qui se met à jour ne la verrouille pas : le service ne redémarre que si ses propres fichiers changent.
- **Mot de passe Cortex changé** : le coffre s'ouvre encore avec l'ancien. L'écran demande les deux une fois, et le
  coffre reçoit une nouvelle clé.
- **L'ancien mot de passe a pu être vu** : le changer ne suffit pas. Une vieille copie du disque et l'ancien mot de passe donnent
  toujours la clé et l'accord en cours, donc aussi les opérations **à venir**, jusqu'à la fin de l'accord. Le bon geste : « Retirer »
  (termine l'accord), puis relier. Si la copie a pu être prise, « Tout effacer » est plus sûr : la clé change aussi ; supprime
  alors l'ancienne application chez Enable Banking.
- **Oublié** : personne ne peut rouvrir le coffre. « Tout effacer », puis recommencer.

## La mise à jour

`cortex-update.service` lançait en root `update.sh` depuis `/home/cortex/cortex`, un dossier où l'utilisateur `cortex` peut écrire,
et installait des services pris au même endroit. **Un Cortex piraté pouvait donc devenir root**, et la séparation ne valait
rien. `banque.sh` ferme ce chemin :

- `/opt/cortex-source` : une copie du dépôt que root seul écrit et va chercher lui-même sur GitHub ;
- `/usr/local/lib/cortex/update.sh` : la mise à jour lancée en root, prise dans cette copie ;
- les services et `/opt/cortex-banque` viennent de cette copie, jamais du dossier de `cortex` ; root pose sa partie avant tout
  ce que `cortex` pourrait retenir : un Cortex piraté ne bloque pas un correctif de la banque.

Il refuse aussi de s'installer si `cortex` peut déjà devenir root : groupe `sudo` ou `docker`, droits sudo, service ou tâche
de root qui lance un fichier de son dossier. Cette vérification lit les fichiers connus de systemd, sudo et cron : elle ne voit pas
un script de root, posé ailleurs, qui en appellerait un de `cortex`.

Une version de la banque qui ne démarre pas, ou qui n'a pas pu être posée, laisse l'ancienne en place, et Santé le dit.

Reste à ta charge : **ne lance plus en root un script de `/home/cortex/cortex`**, même si une notice l'écrit encore : prends le même
dans `/opt/cortex-source/scripts/vm/`. `setup.sh`, `add-user.sh`, `narrator.sh` et `ears.sh` prennent alors leurs fichiers dans la copie de root.
`banque.sh` ne répare pas une VM déjà piratée avant lui.

## Combien de lectures par jour

- Le [règlement (UE) 2018/389, article 36, paragraphe 5](https://eur-lex.europa.eu/eli/reg_del/2018/389/oj) : sans que l'utilisateur le demande
  lui-même, « no more than four times in a 24-hour period ». L'Autorité bancaire européenne précise qu'un accès peut
  tenir en plusieurs appels ([question 2018_4210](https://www.eba.europa.eu/single-rule-book-qa/qna/view/publicId/2018_4210)).
- La [FAQ d'Enable Banking](https://enablebanking.com/docs/faq/) parle elle aussi de 4 fois par jour chez beaucoup de banques, et
  conseille d'attendre 6 heures après un refus (`ASPSP_RATE_LIMIT_EXCEEDED`).
- Rien n'est écrit pour La Banque Postale en particulier.

Cortex en fait **trois par jour** tout seul (vers 6 h, 13 h et 19 h), et compte aussi tes clics : **4 au plus sur 24 heures**, la
cinquième est refusée ici, sans rien envoyer. La quatrième est gardée pour ton clic. Si tu cliques plus d'une fois, une lecture
automatique attend ou saute. Celle qui suit un accord que tu viens de donner compte comme un clic.

Un clic pourrait passer pour une demande de l'utilisateur, sans limite, mais il faudrait alors envoyer ton adresse internet et le type de ton navigateur : Cortex ne le fait pas.

## Ce qui est gardé

« Ajoute 12 € de resto ce midi », dit à l'assistant : Cortex lit la phrase lui-même et l'ajoute à Mes Dépenses, sans Claude
(`lib/spend-say.js`). Ni la phrase, ni la réponse ne partent chez Claude, seulement « une dépense a été ajoutée » ; l'échange est gardé
chiffré comme les autres. Aucun outil de l'assistant n'écrit une dépense : un texte lu ne peut pas en ajouter une. Une phrase que Cortex
ne reconnaît pas (« j'ai mangé pour 12 € ») va à Claude comme toute question, et n'ajoute rien.

Un échange avec l'assistant sur ton argent est gardé **chiffré** avec la conversation : ta question, sa réponse, ses étapes, et le nom de
la conversation si elle commence par lui. Sont chiffrés tous ceux où l'argent a été lu, ceux qui en parlent ou citent un montant lu, et, dans
cette conversation, toute réponse tirée d'aucun outil (« c'est beaucoup ? »). Les autres (un rendez-vous, une tâche) sont gardés comme
ailleurs, en clair. Une page du web montrée dans cette conversation est chiffrée aussi. La clé (`chats.key`) est elle-même chiffrée avec
la clé des secrets de Cortex : verrouillé, Cortex montre « déverrouille-le pour la relire » ; **avec « Rester déverrouillé », une copie du
disque ouvre aussi ces échanges**. Hors de Windows et du serveur, rien ne chiffre les secrets : la réponse reste alors en mémoire jusqu'à
l'arrêt de Cortex, et le fichier garde ta question et une phrase à sa place. Une question proposée par l'assistant, que tu touches, est
gardée sans ses montants.
Après un redémarrage, l'assistant retrouve ces échanges si l'interrupteur est allumé ; ils repartent alors à Claude avec ta question.
Claude Code, lui, écrit la conversation dans son dossier pendant qu'il répond, **en
clair** : Cortex l'efface dès la réponse finie, ou à son redémarrage s'il a été coupé. Un disque copié pile à ce moment la contiendrait, et
effacer un fichier n'enlève pas toujours ses traces du disque. Lue à voix haute, elle l'est par la voix du serveur ou du téléphone,
jamais par ElevenLabs.

90 jours lus la première fois, puis 10 jours de recouvrement à chaque lecture. Une opération s'efface du coffre 180 jours après sa
date.

Les opérations **en cours** (pas encore débitées) sont gardées à part, dans le même coffre : libellé masqué comme les autres, montant,
date, sans référence. La liste est remplacée en entier à chaque lecture réussie ; annulées, refusées ou prévues, elles sont jetées. Cortex
les montre dans « Mon compte », deux jours au plus après la dernière lecture, et c'est tout : rien n'en part à Mes Dépenses, à Tricount ni à
Claude, rien n'est écrit sur le disque de Cortex. Elles n'ont pas de bouton : leur référence, leur nom et leur montant peuvent changer
jusqu'au débit, et une dépense ajoutée trop tôt pourrait alors compter deux fois.

« Retirer » termine l'accord chez Enable Banking et efface les opérations ; « Tout effacer » efface aussi la clé. Le coffre n'est
**pas** dans les sauvegardes de Cortex : une VM perdue se relie de nouveau.

## Pas vérifié

- Les opérations en cours : la banque en donne au moins certaines ; on ne sait pas si elle les donne toutes, ni combien de temps après l'achat.
- L'assistant et ton argent : essayé avec le vrai Claude Code contre un faux Claude, et des données inventées. Pas avec le vrai Claude, ni
  le vrai navigateur du serveur.
- L'adresse de retour en `ts.net` : la documentation d'Enable Banking ne dit rien des adresses qu'elle accepte.
- La fin du certificat (un an) : elle ne dit pas ce qui se passe après, ni si on peut le remplacer. Cortex prévient 14 jours avant.
