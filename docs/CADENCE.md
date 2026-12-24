# Cadence : livrer vite sans rien sauter

À lire au début de chaque conversation qui change le code. Les chiffres viennent des 30 dernières PR et de 124 passages de la CI (23 et 24 décembre 2026).

## 1. Couper la demande en petites PR

| Taille de la PR | Du premier commit à la fusion | Passages de la CI |
| --- | --- | --- |
| 13 fichiers ou moins | 14 min au milieu | 1,8 |
| 14 à 25 fichiers | 24 min au milieu | 1,4 |
| plus de 25 fichiers | 77 min au milieu | 3,7 |

- Une PR = une chose que l'utilisateur peut voir ou qu'une autre PR attend. Vise **moins de 15 fichiers**.
- La plus utile d'abord. Le reste suit dans d'autres PR, chacune partant de `develop`.
- Coupe par tranche entière (serveur, écran et essai d'un même geste), jamais « tout le serveur » puis « tous les écrans ».
- `develop` s'installe tout seul chez l'utilisateur, en un quart d'heure : chaque PR doit être complète et sans danger seule. Une partie pas finie ne se montre pas à l'écran.
- Un défaut trouvé en route et sans rapport : une autre PR, ou une ligne dans le compte rendu.

## 2. Quoi lancer ici, quoi laisser à GitHub

| Moment | Commande | Durée |
| --- | --- | --- |
| Pendant le travail | `npm test -- <nom>` : la suite de ce que tu changes | secondes |
| Avant d'envoyer | `npm test -- --changed` et `npm run lint` | 5 min au rythme de GitHub, deux à trois fois plus si le PC est chargé |
| À chaque envoi | rien ici : GitHub passe tout, sur Windows et Linux | environ 4 min |

- **Jamais `npm test` entier sur ce PC** : il est partagé, et GitHub le fait plus vite.
- `--changed` choisit d'après les fichiers changés depuis `develop`, les suites courtes d'abord, puis les plus proches. Il nomme celles qu'il laisse à GitHub. Sur les vrais rouges de ces deux jours, il en voyait 21 sur 26 avant l'envoi. `--minutes=30` en passe plus.
- N'envoie pas pour voir : chaque envoi annule le passage en cours et repart de zéro. Regroupe tes corrections, puis envoie une fois.
- Pendant que GitHub travaille, avance sur la suite ; ne regarde pas la CI en boucle.

## 3. Un rouge

1. Lis le message de la suite rouge, puis relance **cette suite** ici.
2. Rouge par ta branche : corrige, `--changed`, un seul envoi.
3. Rouge au hasard : cherche la cause. Un délai plus long ou une relance ne la corrige pas, elle la cache. Attends ce que l'écran doit montrer (`waitForFunction`, `waitForSelector`), jamais une durée.
4. Sortie vide et code `0xC0000409` sur ce PC : Node s'est arrêté net, la suite n'a rien dit. Relance-la seule, et dis-le dans le compte rendu.

Pour ne pas en créer d'autres, quand tu écris un essai :

- Il vérifie **ce que le code fait**, jamais ses mots. Une regex sur `lib/…` rougit quand une autre conversation réécrit la ligne sans rien casser, et reste verte quand la ligne ne fait plus rien. Passe par la vraie route (modèle : `test_send_cancel`). Restent les gardes d'une règle du dépôt : route refusée, liste fermée, script oublié.
- Il n'attend pas une durée : il tient lui-même le minuteur (`test_send_cancel`) ou attend ce qui doit arriver.
- Une valeur tirée au hasard ne doit pas pouvoir ressembler à une valeur de l'essai.
- `waitForFunction(async …)` n'attend rien : la promesse compte comme « vrai », Playwright s'arrête au premier regard. `test_browser` refuse cette forme.
- **Cherche la course avant GitHub** : `CORTEX_TEST_SLOW=250 npm test -- <suite>` donne chaque réponse à la page 250 ms plus tard. Un rouge dit une course. Demande-toi d'abord si l'utilisateur la verrait avec une connexion lente : si oui, corrige Cortex, pas l'essai, et prouve-le avec une réponse retenue (`page.route`, modèle : `test_pile`). Une page dont l'horloge est truquée (`clock.install`) rougit toujours ainsi : ce n'est pas un défaut. GitHub ne règle jamais cette variable.
- Casse exprès la ligne qu'il garde : s'il reste vert, il ne prouve rien.

Une fusion demande les neuf tâches vertes, toujours.

## 4. Combien de conversations lourdes sur ce PC

- **Une seule suite de navigateur à la fois**, toutes conversations réunies. C'est automatique : la suivante écrit « attend son tour » et dit qui passe. Rien à nettoyer après un arrêt brutal.
- Cela ne vaut que pour les branches qui ont ce tour (`test/turn.js`) : mets ta branche à jour avec `develop`.
- **Trois conversations qui codent en même temps au plus**, dont une seule qui lance des suites d'écran ou un `npm ci`. Les autres lisent, écrivent, relisent. À cinq, le processeur était à 98 %, et les suites échouaient par lenteur.
- Deux conversations ne travaillent pas sur les mêmes fichiers : la seconde attend la fusion de la première.
- N'arrête que les programmes que tu as lancés.

## 5. Ce que la relecture doit recevoir

Dans la PR, en une demi-page :

- ce qui change pour l'utilisateur, en une phrase ;
- la cause, pour un correctif ;
- ce qui a été vérifié (suites, écran ouvert, captures si l'écran change) et **ce qui ne l'a pas été** ;
- ce qui est risqué : argent, envoi de mail, suppression, sécurité.

La ligne pour l'utilisateur va dans `changelog/<sujet>.md`, jamais dans `CHANGELOG.md` : sur 107 fusions de `develop`, 50 étaient en conflit à cause de lui.

Préviens la conversation pilote quand la CI est verte, pas avant. Si `develop` a avancé et crée un conflit, règle-le tout de suite : une PR verte qui attend finit en conflit et repasse toute la CI. Sept PR sur trente ont attendu plus de 5 minutes après le vert, 164 minutes en tout.
