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

## Qui écoute, et quand

Sur un iPhone, l'oreille du serveur écoute toutes les phrases. Apple ne sert que si l'utilisateur la choisit dans « Qui m'écoute » ;
même alors, elle n'écoute que la phrase qui suit un toucher.

Le micro et le son de la page s'ouvrent dans le toucher, et restent ouverts jusqu'à la fin de la conversation. Fermés par un appel ou
l'écran verrouillé, ils attendent un nouveau toucher. Un niveau à zéro ne ferme rien : l'iPhone filtre le bruit, un silence peut
valoir zéro. L'écran dit « Je n'entends rien encore. Parle, puis touche la bulle. », et la bulle envoie l'enregistrement.

Pendant ce temps, Cortex relit l'enregistrement sur le téléphone, toutes les 0,6 seconde : si la voix y est alors que le niveau dit zéro,
la phrase part toute seule, comme d'habitude. Le nombre d'octets ne suffirait pas : un silence en donne aussi.

Pourquoi pas Apple : la reconnaissance d'Apple a un défaut ouvert chez WebKit ([321436](https://bugs.webkit.org/show_bug.cgi?id=321436)). Après un son
lu ou une écoute coupée, elle dit écouter et n'entend rien, sans erreur. Trois essais sur un vrai iPhone, le 24 décembre 2026 :

1. Six secondes sans un mot passaient pour de la surdité : Cortex remplaçait Apple trop vite, avec une phrase d'excuse.
2. Apple relancée sans toucher après chaque silence : une phrase sur trois entendue. Elle marche après un toucher, plus ensuite.
3. Six écoutes sur six ratées : Apple muette même après un toucher, puis le micro de la page, ouvert sans toucher 4,5 secondes plus
   tard, à zéro tout rond, même rouvert. Cause pas prouvée : la session audio laissée par Apple, le toucher manquant, ou un simple
   silence pris pour une panne. D'où les trois changements : pas d'Apple, le micro dans le toucher, zéro ne ferme plus rien.

Une page ne peut pas voir qu'Apple est sourde (code de WebKit lu ce jour-là, `Source/WebCore/Modules/speech`) : `soundstart` n'est
jamais envoyé, `speechstart` part avec le premier mot reconnu, et une Apple sourde n'envoie que `start` et `audiostart`, comme
pendant un silence. L'oreille du serveur, elle, a le niveau du micro.

Quand Apple est choisie :

- Apple n'a pas donné un mot en 4,5 secondes : l'oreille du serveur continue, sans rien dire ni changer l'écran.
- Il parlait déjà à ce moment-là : la phrase a perdu son début (« n'envoie pas » deviendrait « envoie »). Elle ne part pas, et Cortex
  dit « Je n'ai pas eu le début. Répète. ».
- Le micro ouvert ne donne que des zéros pendant 1,5 seconde : il est rouvert. Toujours rien : « Touche pour parler ».
- Pas d'oreille du serveur : après une réponse, « Touche la bulle pour parler ».

## La trace des écoutes

Une ligne par écoute, pour savoir pourquoi une phrase n'a pas été entendue. **Aucun mot, aucun son.** Elle reste sur le serveur,
dans `voice-trace.jsonl` des données locales de Cortex (0600), 400 lignes au plus, effacée après 7 jours. L'assistant n'y a pas accès.

```json
{"at":"2026-12-24T18:00:00.000Z","ear":"cortex","touch":false,"got":"mots","ms":2400,"max":0.1235,"muted":false,"ready":"live","ctx":"running","bytes":38211,"rec":null,"events":[["garde",0],["parle",640]],"ios":"26.6","app":true}
```

| Champ | Ce qu'il dit |
|---|---|
| `ear` | `apple`, `cortex` (l'oreille du serveur), `tel` (la reconnaissance d'un autre téléphone) |
| `touch` | l'écoute suit un toucher |
| `ms` | sa durée |
| `max` | le niveau le plus fort du micro, de 0 à 1 ; une voix compte à partir de 0,012 environ. Toujours 0 pour Apple, qui ne le donne pas |
| `muted`, `ready`, `ctx` | à la fin de l'écoute (`cortex` seulement) : micro coupé par le téléphone, piste `live` ou `ended`, état du son de la page |
| `bytes` | taille de l'enregistrement ; un silence en a aussi |
| `rec` | niveau le plus fort relu dans l'enregistrement, seulement quand le niveau direct reste à zéro ; sinon `null` |
| `events` | ce que Safari a annoncé, avec l'instant en ms ; et `touche` (« j'ai fini »), `parle` (voix détectée), `garde` (micro resté ouvert depuis l'écoute d'avant), `rouvert`, `muted` et `unmuted` (le téléphone coupe ou rend le micro), `ctx:…` (le son de la page change d'état) |
| `ios`, `app` | la version annoncée par Safari ; ouvert depuis l'écran d'accueil |

`got`, le résultat : `mots` ; `vide` (voix entendue, rien de compris) ; `silence` ; `attente` (Apple muette 4,5 s) ; `rien` (Apple a fini
sans un mot) ; `refus` ; `reseau` ; `debut` (le début a manqué) ; `muet` (micro sans aucun son) ; `coupe` (micro pris) ; `panne` (la
transcription a échoué) ; `quitte` (arrêtée par un geste ou l'écran verrouillé).

Quand `max` vaut 0 :

- `rec` plus grand que 0,01 : le micro marche, c'est la mesure du niveau qui ment ;
- `rec` proche de 0 avec `muted` à `true` : l'iPhone a coupé le micro ;
- `rec` proche de 0, `muted` à `false`, `ctx` à `running` : personne n'a parlé, ou l'iPhone donne un micro vide.

Pour la lire sur la VM : `find /home/cortex/.cortex/data -name voice-trace.jsonl -exec tail -n 60 {} +`, en tant que `cortex`.
