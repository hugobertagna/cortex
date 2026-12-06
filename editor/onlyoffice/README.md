# L'éditeur Excel et PowerPoint de Cortex (ONLYOFFICE)

Ce dossier contient la page qui fait tourner ONLYOFFICE dans Cortex. Il est sous licence **AGPL-3.0** (voir `LICENSE`), contrairement au reste de Cortex (MIT), parce qu'il reprend du code AGPL.

## D'où vient le code

| Quoi | Origine | Licence |
|---|---|---|
| `onlyoffice-web-comp/` | Copie intacte de `src/components/onlyoffice-web-comp` du dépôt [electroluxcode/onlyoffice-web-comp](https://github.com/electroluxcode/onlyoffice-web-comp), commit `99dbe255893b82fba46b82b337c571eb7d41f668` | AGPL-3.0 |
| `cortex-oo.mjs`, `no-exceljs.mjs` | Écrits pour Cortex | AGPL-3.0 |
| L'éditeur lui-même (sdkjs, web-apps, polices, convertisseur x2t en WebAssembly) | Dossier `public/packages/onlyoffice/9.4.0-develop` du même commit. **Pas dans ce dépôt** : téléchargé chez l'utilisateur, à sa demande | AGPL-3.0 (ONLYOFFICE, Ascensio System SIA) et les licences de ses composants |

onlyoffice-web-comp est le projet d'une personne, pas une version officielle d'ONLYOFFICE. Il fait tourner l'éditeur sans serveur de documents : la conversion se fait dans le navigateur.

## Ce que Cortex en fait

- `scripts/build-editor.js` empaquette `cortex-oo.mjs` et le worker du convertisseur dans `public/vendor-built/oo-host.js` et `oo-x2t-worker.js`, avec la licence à côté (`oo-LICENSE.txt`).
- `lib/onlyoffice.js` télécharge l'archive du commit ci-dessus quand l'utilisateur clique sur « Télécharger et installer », n'en garde que ce qui sert (tableur et présentation, aide en français et en anglais), compare le résultat à une empreinte SHA-256 inscrite dans le code, puis sert le tout sur une adresse à part (`127.0.0.1`, un autre port que Cortex).
- `public/office-edit.js` encadre cette page, lui donne les octets du fichier ouvert et les reprend pour enregistrer.

## Modifications faites à la construction

Le dossier `onlyoffice-web-comp/` n'est pas modifié. Trois substitutions sont faites pendant l'empaquetage (`scripts/build-editor.js`, qui échoue si le texte attendu a changé) :

1. `internal/editor/x2t.ts` : le worker est chargé depuis `./oo-x2t-worker.js`, le fichier construit par Cortex.
2. `const/index.ts` : le logo de l'en-tête n'est plus pris sur un CDN (`cdn.jsdelivr.net`) mais sur `/oo-logo.svg`, servi localement. L'éditeur n'a ainsi aucune adresse extérieure à demander.
3. `core/editor-manager.ts` : `featuresTips: false`, pour ne pas afficher les bulles « Nouveau » à chaque ouverture.

L'import de `exceljs` (ouverture des CSV, que Cortex ne confie jamais à cet éditeur) est remplacé par `no-exceljs.mjs`.

## Isolation

L'éditeur est du code tiers, volumineux, que personne ici n'a relu en entier. Il est donc tenu à l'écart :

- **Une origine à lui** : il n'a accès ni aux routes de Cortex, ni au vault, ni aux mails. Il ne reçoit que les octets et le nom du fichier ouvert.
- **Pas de réseau** : chaque fichier servi porte une politique (`Content-Security-Policy`) qui n'autorise que sa propre origine pour les scripts, images, polices, connexions, cadres et workers, interdit l'envoi de formulaires et WebRTC. Le serveur refuse toute requête dont l'en-tête `Host` n'est pas `127.0.0.1:<son port>`.
- **Un cadre bridé** : `sandbox` sans fenêtres surgissantes ni navigation de la page de Cortex. Les pages de Cortex déclarent `frame-src` limité à ce PC, et l'appli de bureau annule toute navigation d'un cadre vers Internet : un cadre ne peut donc pas emporter de données dans une adresse.
- **Ce qu'il rend est vérifié** : avant d'écraser un fichier, le serveur contrôle que c'est bien un classeur ou une présentation, et garde la version précédente dans l'historique.

Limites connues : c'est une isolation de navigateur, pas une preuve. Les protections reposent sur Chromium (l'appli de bureau, Chrome, Edge) ; un autre navigateur peut ignorer certaines règles (`webrtc`, préchargement DNS). L'éditeur n'est pas proposé en mode serveur (accès à distance).

## Mettre à jour la version d'ONLYOFFICE

1. Copier le nouveau `src/components/onlyoffice-web-comp` ici et relire ce qui a changé.
2. Dans `lib/onlyoffice.js`, changer `SOURCE.commit` et, s'il a changé, `SOURCE.version` / `SOURCE.prefix`.
3. Télécharger l'archive dans un dossier de travail, vérifier que chaque fichier gardé correspond au commit (empreinte git de chaque fichier), calculer la nouvelle empreinte avec `treeDigest` et l'inscrire dans `SOURCE.digest` (avec `files`, `downloadMb`, `diskMb`).
4. `npm run build:editor`, puis ouvrir un vrai `.xlsx` et un vrai `.pptx` : ouverture, modification, enregistrement, et aucune adresse refusée dans la console.
