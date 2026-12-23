# La voix de Cortex : moteurs comparés

But : une voix française générée, vive, comme celles des vidéos TikTok, fabriquée **sur le serveur** (le texte n'en sort pas), sans carte graphique. Aucune voix n'est clonée par Cortex.

**Choix : Supertonic 3, voix M1.** Derrière elle, Piper, puis la voix du téléphone.

## Écouter

Le même texte inventé pour tous, au même volume : « Demain, grosse journée. Contrôle de maths à huit heures, puis rendez-vous chez le dentiste à seize heures trente. Il te reste deux fiches à revoir ce soir. Franchement, vingt minutes suffisent. On s'y met ? »

| Fichier | Voix |
|---|---|
| **[supertonic-M1](supertonic-M1.mp3)** | **homme, vif et sûr de lui : la voix choisie**, telle que Cortex la dira |
| [supertonic-M2](supertonic-M2.mp3) | homme, grave et calme |
| [supertonic-M3](supertonic-M3.mp3) | homme, posé, rapide |
| [supertonic-M4](supertonic-M4.mp3) | homme, doux |
| [supertonic-F3](supertonic-F3.mp3) | femme, présentatrice |
| [supertonic-F4](supertonic-F4.mp3) | femme, vive |
| [piper-tom](piper-tom.mp3) | homme : **la voix d'aujourd'hui** |
| [piper-siwis](piper-siwis.mp3) | femme |
| [kokoro-siwis](kokoro-siwis.mp3) | femme, seule voix française de Kokoro |
| [pocket-estelle](pocket-estelle.mp3) | femme, voix française de Pocket TTS |

## Mesures

> **Faites sur un PC (Intel i7-13620H, 2 processeurs logiques, 2 fils), le 23 décembre 2026. Elles ne valent pas pour la VM**, un ARM64 bien plus lent : elles ne servent qu'à classer les moteurs entre eux. `narrator.sh` mesure la vraie vitesse sur la VM.

| Moteur | Attente, phrase courte | Calcul par seconde de voix | Mémoire | Son | Mots compris (1) | Relief (2) | Licence |
|---|---|---|---|---|---|---|---|
| **Supertonic 3, M1, 5 pas** | 0,9 à 1,1 s | 0,19 s | 565 Mo | 44,1 kHz | 36/36 | **8,0** | code MIT, poids OpenRAIL-M |
| Supertonic 3, M1, 8 pas | 1,35 s | 0,25 s | 565 Mo | 44,1 kHz | 36/36 | 10,5 | idem |
| Piper, tom (aujourd'hui) | 0,12 s | 0,07 s | 370 Mo | 44,1 kHz | 36/36 | 5,2 | GPL-3.0 |
| Piper, siwis | 0,06 s | 0,04 s | 257 Mo | 22 kHz | 35/36 | 9,2 | GPL-3.0 |
| Kokoro 82M, siwis | 0,58 s | 0,36 s | 665 Mo | 24 kHz | 34/36 | 6,4 | Apache-2.0 |
| Pocket TTS, estelle | 0,45 s (premier son 0,07 s en flux) | 0,29 s | 1 040 Mo | 24 kHz | 36/36 | 4,2 | poids CC-BY-4.0 |

1. Le son retranscrit par Whisper `small` : mots retrouvés sur 36. Cela mesure la clarté, pas le naturel.
2. Écart de hauteur de la voix, en demi-tons : plus il est grand, moins la voix est monotone.

**Le naturel n'a été jugé par aucune oreille** : le choix vient de ces mesures et du ton annoncé par l'éditeur. C'est à toi d'écouter.

## Pourquoi celle-là

- Plus de relief que la voix d'homme actuelle, aussi claire, et un ton annoncé « lively, upbeat » (vif, enjoué) ; dix voix au choix.
- Kokoro et Pocket TTS demandent plus de calcul et n'ont qu'une voix française chacun, plus plate.
- Piper reste bien plus rapide : il parle dès que le narrateur manque, se trompe ou tarde (4 s, plus 30 ms par lettre).

## Ce qu'il faut savoir

- **Projet archivé par son éditeur le 9 septembre 2026** : il marche, mais n'aura plus de correctif. Versions et empreintes sont fixées, et le service n'a accès ni à internet ni à l'écriture sur le disque.
- **L'éditeur ne dit pas de qui viennent les voix** (M1 à M5, F1 à F5). Ce sont ses voix d'origine ; rien n'a été cloné ici.
- La licence OpenRAIL-M demande de dire que la voix est générée par une machine et interdit de se faire passer pour quelqu'un. Cortex l'écrit dans « Voix de Cortex » ; dis-le aussi si tu publies un enregistrement.
- Ces voix lisent mal les chiffres (« 14h30 », « 12,50 € ») : Cortex les écrit en lettres avant (`lib/say-fr.js`), pour Piper aussi.

## Installer sur le serveur

Rien ne s'installe tout seul. Voir [scripts/vm/README.md](../../scripts/vm/README.md), « La voix de Cortex ».

Versions essayées : `supertonic` 1.3.1 et `Supertone/supertonic-3` au commit `3cadd1ee6394` ; `piper-tts` 1.9.2 et `rhasspy/piper-voices` au commit `97f2183611` ; `onnx-community/Kokoro-82M-v1.0-ONNX` au commit `1939ad2a8e` ; Pocket TTS, variante sans clonage, au commit `0fc18535ef`.
