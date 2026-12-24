# L'oreille de Cortex : mesures et choix

Mesuré le 24 décembre 2026. But : le mode vocal doit comprendre du français parlé vite, au téléphone, avec du bruit.

**Choix : Parakeet TDT 0.6b v3 (NVIDIA), en int8, par sherpa-onnx.** Le plus juste des modèles essayés, et le plus rapide.
Les gros Whisper sont trop lents pour une conversation. À lancer une fois Cortex à jour sur la VM :

    ssh oracle-vm 'sudo bash /opt/cortex-source/scripts/vm/ears.sh'

Retour à Whisper : la même commande suivie de `remove`.

## Résultats

Mots faux (moins, c'est mieux) et phrases entièrement justes, sur 25 enregistrements par colonne, les mêmes pour tous.
Temps : une phrase de 5 secondes, deux fils, sur un PC de bureau (modèle seul, sans rien d'autre qui calcule).

| Modèle (int8) | Au téléphone, spontané | Texte lu | Temps (PC) | Temps estimé (VM) |
|---|---|---|---|---|
| **Parakeet v3** | **25,1 %** (40 % justes) | **4,6 %** (52 %) | **0,6 à 0,8 s** | **environ 1,2 s** |
| Whisper `base`, beam 1 (aujourd'hui) | 49,7 % (0 %) | 31,1 % (4 %) | 1,0 s | 1,5 s (mesuré avant) |
| Whisper `base`, beam 5 | 45,2 % (4 %) | 25,0 % (4 %) | | |
| Whisper `small`, beam 1 | 35,6 % (20 %) | 12,6 % (20 %) | 3,2 s | 4,6 s (mesuré avant) |
| Whisper `small`, beam 5 | 33,2 % (20 %) | 10,7 % (20 %) | 3,9 s | environ 6 s |
| Whisper `medium`, beam 1 | 28,7 % (32 %) | | 8,4 s | environ 12 s |
| Whisper `medium`, beam 5 | 28,7 % (36 %) | | 11,3 s | environ 17 s |
| Whisper `large-v3-turbo`, beam 1 | 27,2 % (36 %) | | 11,4 s | environ 17 s |
| Whisper `large-v3-turbo`, beam 5 | 26,9 % (40 %) | | 13,7 s | environ 20 s |
| Whisper distillé français, beam 1 | 28,1 % (36 %) | | 12,1 s | environ 18 s |
| Whisper distillé français, beam 5 | 27,5 % (36 %) | | | |

Sur 50 enregistrements : Parakeet 17,8 % au téléphone, 6,2 % en lecture, 10,1 % en lecture avec un bruit de route simulé ;
`base` 38,6 %, 29,4 % et 54,4 %. L'écart reste le même : deux fois moins de mots faux au téléphone, cinq fois moins en voiture.

Phrases très courtes (« oui », « annule », « je valide »… dites par une voix de synthèse) : Parakeet 13 justes sur 14, `base` 6.
Un silence, un souffle ou un bruit de route sans parole : Parakeet n'invente rien.

## Les noms

- Les mots connus que `lib/stt.js` donne à Whisper servent : sur six phrases avec des noms inventés, `base` en écrit quatre
  de plus. Ils font rarement inventer : un nom ajouté à tort sur 50 phrases qui n'en
  avaient aucun, et 41,5 % de mots faux au lieu de 39,2 %. Gardés pour Whisper.
- Parakeet ne prend pas de mots connus ; il écrit déjà la plupart de ces noms. Le reste est repris après l'écoute par
  `lib/heard.js`, pour lui comme pour Apple : seulement un nom qui a le même son qu'un nom connu, et l'écran le montre.

## Limites de ces mesures

- **Rien n'a tourné sur la VM.** Son temps est calculé : `base` et `small`, déjà mesurés là-bas, y sont environ 1,5 fois plus
  lents que sur ce PC. Le script mesure le vrai temps avant de garder Parakeet, et remet Whisper au-delà de 4 s.
- 25 phrases par modèle : un écart de quelques points entre deux gros modèles ne veut rien dire. Celui avec `base` est net.
- Les textes de référence des appels ont eux-mêmes des fautes : les pourcentages « au téléphone » sont tous trop hauts, le
  classement tient.
- Aucune voix de l'utilisateur n'a été enregistrée : sa voix, sa voiture et son iPhone se vérifient à la main (`docs/RECETTE.md`).
- L'écoute d'Apple n'est pas mesurable d'ici.
- Mémoire de Parakeet : 0,9 Go pour une phrase, 1,3 Go pour un message de 90 s. Le service coupe un long message en
  morceaux (sans cela : 2,4 Go).

## Ce qui a servi

| Quoi | Licence | Taille |
|---|---|---|
| Sons : MINDS-14 `fr-FR` (PolyAI), appels à une banque | CC BY 4.0 | 33 Mo |
| Sons : FLEURS `fr_fr`, partie test (Google), phrases lues | CC BY 4.0 | 445 Mo |
| Parakeet TDT 0.6b v3 int8 (NVIDIA ; conversion `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`) | CC BY 4.0 | 672 Mo |
| Whisper `base`, `small`, `medium`, `large-v3-turbo` (OpenAI ; conversions faster-whisper) | MIT | 145, 484, 1 528, 1 618 Mo |
| `bofenghuang/whisper-large-v3-distil-fr-v0.2` | MIT | 1 513 Mo |

Rien de tout cela n'est dans le dépôt.

## L'écoute d'Apple

Elle passe d'abord, mais elle a un défaut ouvert chez WebKit ([321436](https://bugs.webkit.org/show_bug.cgi?id=321436)) : sur iOS 26.6 et 27,
après un son lu ou une écoute coupée, elle dit écouter et n'entend rien, sans erreur.

Premier essai sur un vrai iPhone (24 décembre 2026) : Apple comprend bien, mais Cortex la remplaçait trop vite. Six secondes de
silence passaient pour de la surdité. Un silence n'est donc plus une panne : Apple est relancée après une courte pause, 20 secondes
en tout. Cortex ne prend une phrase que sur deux preuves de suite, et la suivante revient à Apple.

Ce que Safari dit vraiment (code de WebKit lu ce jour-là, `Source/WebCore/Modules/speech`) :

- `soundstart` existe mais n'est jamais envoyé ;
- `speechstart` part avec le premier mot reconnu, pas avec le premier son ;
- une Apple sourde n'envoie que `start` et `audiostart`, comme pendant un silence.

Sans toucher, une page ne peut donc pas distinguer une Apple sourde d'un silence. Ce qui le prouve : deux touchers « j'ai fini »
sans un mot reconnu.

Encore des hypothèses, à voir sur l'iPhone : qu'Apple finisse seule sur un silence, et qu'elle réécoute bien sans toucher après une
pause d'une demi-seconde. D'après le signalement, une courte phrase dite par la voix du téléphone juste avant l'écoute évite souvent
le défaut : c'est fait après deux phrases perdues de suite.
