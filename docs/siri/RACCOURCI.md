# « Dis Siri, Cortex »

Siri lance un raccourci de l'iPhone. Il écoute, envoie le texte à ton Cortex, dit la réponse, puis écoute encore. Les étapes sont dans Cortex : Réglages, Assistant sur le PC ; ⋯, « Dis Siri, Cortex » sur l'iPhone. Cette page dit pourquoi le raccourci a cette forme, d'où vient chaque affirmation, et ce qui reste à essayer.

**Essayé une première fois sur un vrai iPhone le 24 décembre 2026** : le raccourci répond à voix haute. Ce qu'on y a appris est plus bas, « Vu sur un vrai iPhone ». Les essais qui restent sont dans [la recette](../RECETTE.md).

## Tout fait, ou à la main ?

À la main, une fois : 12 actions. Cortex ne peut pas donner un raccourci tout prêt : un fichier de raccourci doit être signé par Apple, avec un Mac (`shortcuts sign`) ou en le partageant depuis un iPhone. Un lien iCloud public marcherait aussi, avec une question « colle ta clé » à l'installation ; aucun n'a été créé.

## Ce que Raccourcis permet (lu le 24 décembre 2026)

« Apple » : documentation d'Apple. « Tiers » : un site qui décrit les actions. « Forum » : le témoignage d'une personne. « Aperçu » : vu dans un résultat de recherche seulement, la page ne s'ouvrait pas.

| Point | Ce qui est écrit | D'où |
|---|---|---|
| Lancer par la voix | On dit « Dis Siri » et le nom du raccourci. Verrouillé, une action qui ouvre une app demande de déverrouiller. Un nom qui est déjà une commande de Siri ne marche pas. | [Apple](https://support.apple.com/guide/shortcuts/run-shortcuts-with-siri-apd07c25bb38/ios) |
| CarPlay, écouteurs | Apple n'en dit rien sur cette page. Un témoignage : la voix sort en CarPlay si Siri lance le raccourci, pas toujours. | [Forum](https://developer.apple.com/forums/thread/713589) |
| « Dicter du texte » | Langue, et arrêt de l'écoute : après une pause, une pause courte, ou au toucher. | [Tiers](https://matthewcassinelli.com/actions/dictate-text/) |
| « Dicter du texte » lancé par Siri | Début ou fin de phrase perdus (iOS 16.2, en français). | [Forum, aperçu](https://discussions.apple.com/thread/254565868) |
| « Demander une entrée » | Avec Siri, la réponse se dicte. Aucune source trouvée sur un « non » qui l'arrêterait. | [Tiers](https://matthewcassinelli.com/actions/ask-for-input/) |
| « Obtenir le contenu de l'URL » | GET, POST, PUT, PATCH, DELETE ; corps JSON, formulaire ou fichier. | [Apple](https://support.apple.com/guide/shortcuts/apd58d46713f/ios) |
| Ses en-têtes | « Ajouter un en-tête ». | [Tiers](https://matthewcassinelli.com/actions/get-contents-of-url/) |
| Son délai maximal | Apple ne donne pas de chiffre. Quelqu'un a entendu dire 25 secondes. | [Forum](https://discussions.apple.com/thread/254691588) |
| « Énoncer le texte » | Attendre la fin, vitesse, langue, voix ; des voix de Siri sont dans la liste. | [Tiers](https://matthewcassinelli.com/actions/speak-text/) |
| Longs textes | Arrêt après une phrase, ou « Terminé » seulement, depuis iOS 18.4. | [Forum, aperçu](https://discussions.apple.com/thread/256030381) |
| iPhone verrouillé | Une étape « Ignorer Siri et continuer » bloquait la voix ; retirée, elle marchait. | [Forum](https://discussions.apple.com/thread/256078223) |
| Conditions « Si » | « est », « n'est pas », « contient ». | [Apple](https://support.apple.com/guide/shortcuts/use-if-actions-apd83dcd1b51/ios) |
| Autorisation | « Autoriser une fois », « Toujours autoriser », « Ne pas autoriser ». | [Apple](https://support.apple.com/guide/shortcuts/adjust-privacy-settings-apd961a4fc65/ios) |
| Partager | Lien iCloud, ou fichier validé par Apple ; questions à l'installation possibles. | [Apple](https://support.apple.com/guide/shortcuts/share-shortcuts-apdf01f8c054/ios) |
| Signer un fichier | `shortcuts sign`, sur un Mac. | [Apple](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac) |

## Les choix

- **« Dicter du texte » plutôt que « Demander une entrée »** : on choisit la langue et la fin de l'écoute, et un « non » est un texte comme un autre. À remplacer par « Demander une entrée » si l'essai verrouillé ou en voiture échoue : le reste ne change pas.
- **« Énoncer le texte » plutôt qu'« Afficher »** : rien à l'écran pendant la conduite. Pas d'étape « Ignorer Siri ». Cortex dit une ou deux phrases (`lib/aloud.js`), plus si on lui demande de lire ou d'expliquer, et jamais plus de 700 caractères.
- **Jamais plus de 20 secondes d'attente.** Sans réponse au bout de 12 secondes, Cortex dit « Je cherche. » et le raccourci redemande tout seul, 20 secondes au plus à chaque fois. Une réponse s'arrête après 5 minutes.
- **Des mots pour les conditions** : `more` vaut `encore` (écoute-moi), `encore attends` (redemande sans écouter) ou `fin`.
- **30 tours au plus** : le raccourci ne tourne jamais sans fin.

## Vu sur un vrai iPhone

- **Mode silencieux** : rien ne s'entend, sauf avec Réglages, Siri, « Réponses de Siri », « Privilégier les réponses énoncées ».
- **`next` réglé sur « Texte » au lieu de la variable `Suite`** : il vaut alors toujours `début`. Les questions courtes marchent, les longues perdaient leur réponse. Cortex rend maintenant la réponse en route, ou jamais remise, à un `début` sans un mot ; deux silences de suite (moins d'une minute) finissent le raccourci. Quand c'est sûr (deux fois, sans aucun `encore` entre les deux : un `début` muet moins de 5 secondes après « encore attends » ou juste après « Je t'écoute », ou un « oui » à « Je valide ? » envoyé avec `début`), il le dit, une seule fois par iPhone : « Dans ton raccourci, next doit être Suite. » Avec ce réglage, un « oui » ne valide jamais rien : la carte est relue, et cette règle ne change pas.
- **Le premier mot mangé** : « Ajoute un rendez-vous chez le dentiste mardi à 10 h » arrive sans « Ajoute ». Par Siri seulement, un rendez-vous avec son nom, un seul jour et une heure sûrs, et rien d'autre dans la phrase, vaut « Ajoute … » (`lib/siri-event.js`) ; « annule » l'enlève. Pas après une question de Cortex, qui en ferait une réponse. Au moindre doute, Cortex demande, comme avant. Limite : « est-ce que j'ai un rendez-vous chez le dentiste mardi à 10 h », si tout le début se perd, l'ajoute aussi (jamais en double s'il y est déjà).

## La route

`POST /api/siri/ask`, en-tête `Authorization: Bearer <clé>`, corps JSON :

| Champ | Sens |
|---|---|
| `text` | ce que l'iPhone a entendu |
| `next` | `début` au lancement, puis le dernier `more` reçu |
| `chat` | facultatif : la conversation reçue ; une autre que la sienne en commence une neuve |

Réponse, toujours 200 une fois la clé acceptée : `{ say, chat, more }`, et au plus une action : `action` (`trajet`, `minuteur`, `appel`, `message`) avec `to`, `body` ou `minutes`. Un refus (401, 403, 429) porte aussi `say` et `more: "fin"`.

La même phrase renvoyée pendant que sa réponse s'écrit, ou renvoyée au lancement suivant (`next` : `début`, trois minutes au plus), rend cette réponse : rien n'est demandé ni écrit deux fois.

## « Je valide ? »

Cortex lit la carte, puis demande. La réponse suivante du raccourci vaut le bouton de la carte (`lib/assent-run.js`), une seule fois.

- La question est toujours dite en entier. Si les cartes sont trop longues (1 500 caractères), Cortex le dit, et un accord ne vaut rien.
- Raccourci relancé (`next` : `début`) : personne ne sait si la question a été entendue. « Oui » la fait donc relire d'abord. Les mêmes mots, eux, rendent la réponse perdue.
- Un mail validé part après 25 secondes. « Attends », « stop », « non », « laisse tomber » l'arrêtent.
- « Envoie-le » dans la demande elle-même part en 8 secondes, comme dans la page : par Siri, c'est souvent trop court pour l'arrêter.

## Ce qui protège

- La clé (32 octets au hasard) est montrée une fois ; Cortex n'en garde que l'empreinte. Elle n'ouvre que cette route, et cette route ne s'ouvre que par elle.
- Elle ne marche que par l'adresse Tailscale (`.ts.net`), jamais par Funnel (Internet). Dix clés fausses en dix minutes : cette adresse attend.
- **Un iPhone verrouillé peut répondre.** Qui le tient peut donc demander des mails et des notes, et faire écrire à la place de l'utilisateur : la page le dit avant de faire la clé. D'où : l'argent fermé d'office, iPhone par iPhone ; et le réglage d'iOS « Autoriser Siri à l'état verrouillé » à couper si ça gêne.
- Qui partage le raccourci partage la clé. iPhone perdu : « Retirer ». Changer le mot de passe Cortex ne retire pas les clés.
- L'argent fermé vaut pour lire et pour écrire : une dépense dite à la voix est refusée (`shutSpend` de `lib/siri.js`), et une conversation où l'argent a été lu ne se reprend pas, même après un redémarrage. Dès qu'on l'éteint, une réponse gardée pour être redite est oubliée, et la question d'une dépense en attente n'est pas dite.
- Une action de l'iPhone est lue par du code simple dans la phrase de l'utilisateur (`lib/phone-actions.js`). Jamais dans la réponse du modèle, ni dans un mail, une page ou un document. « Emmène-moi à mon prochain rendez-vous » n'ouvre donc rien : l'assistant dit l'adresse, l'utilisateur la redit.
