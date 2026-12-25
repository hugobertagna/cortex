# Contribuer à Cortex

Le dépôt suit **git flow** : deux branches permanentes, des branches courtes pour le reste, et une release taguée à chaque version publiée.

## Les branches

| Branche | Rôle | Part de | Revient dans |
| --- | --- | --- | --- |
| `main` | Ce qui est publié. Chaque commit de `main` correspond à une version taguée `vX.Y.Z`. | — | — |
| `develop` | Intégration : la prochaine version en cours. | `main` | — |
| `feature/<sujet>` | Une fonctionnalité ou une amélioration. | `develop` | `develop` (pull request) |
| `release/X.Y.Z` | Préparer une version : numéro, changelog, derniers correctifs. Pas de nouvelle fonctionnalité. | `develop` | `main` **et** `develop` |
| `hotfix/X.Y.Z` | Corriger en urgence une version publiée. | `main` | `main` **et** `develop` |

Pas de barrière : chacun peut fusionner ses propres pull requests, sans relecture obligatoire ; les tests tournent tout seuls à chaque push (voir plus bas) mais ne bloquent rien. La pull request sert surtout de trace (ce qui a changé et pourquoi). Pour un petit changement, un commit direct sur `develop` suffit.

## Une fonctionnalité

```powershell
git switch develop
git pull
git switch -c feature/recherche-floue
# ... commits ...
git push -u origin feature/recherche-floue
gh pr create --base develop --fill
```

- Messages de commit au format [Conventional Commits](https://www.conventionalcommits.org/fr/) : `feat(search): …`, `fix(accounts): …`, `docs: …`, `chore: …`.
- Ajoute une ligne dans un fichier à toi, `changelog/<sujet>.md` (voir `changelog/README.md`) : écrite dans `CHANGELOG.md`, elle serait en conflit avec chaque autre PR.
- Avant d'envoyer, `npm test -- --changed` (les suites que ta branche touche) évite les mauvaises surprises ; GitHub passe toutes les autres.
- Fusionne toi-même : `gh pr merge --merge --delete-branch`.

## Une release

Numérotation [semver](https://semver.org/lang/fr/) : `X.Y.Z` = rupture . fonctionnalités . correctifs.

```powershell
git switch develop
git pull
git switch -c release/1.1.0
npm version 1.1.0 --no-git-tag-version   # package.json + package-lock.json
node scripts/changelog.js                        # changelog/*.md → CHANGELOG.md, section [Non publié]
# CHANGELOG.md : renommer [Non publié] en [1.1.0] - AAAA-MM-JJ, en garder une vide au-dessus
git commit -am "chore(release): 1.1.0"
git push -u origin release/1.1.0
gh pr create --base main --title "Release 1.1.0" --fill
```

Avant de la fusionner, fais la recette de [docs/RECETTE.md](docs/RECETTE.md) sur un PC Windows avec l'installeur de cette version (les sections que la version touche, plus le tronc commun) et note le résultat dans la PR : c'est tout ce que les tests ne voient pas (Windows, Electron, vrais comptes, plusieurs PC).

Fusionne-la (`gh pr merge --merge`), puis :

```powershell
git switch main
git pull
git tag -a v1.1.0 -m "Cortex 1.1.0"
git push origin v1.1.0
git switch develop
git merge main          # ramène le numéro de version et le changelog dans develop
git push
```

Le tag déclenche `.github/workflows/release.yml` : il vérifie que le tag correspond à `package.json` et que le serveur démarre, construit l'installeur et la version portable sur Windows, puis publie la release GitHub avec les notes tirées de `CHANGELOG.md`. Elle empêche de publier un exe qui ne démarre pas.

La release reçoit aussi `latest.yml` et `Cortex-Setup-X.Y.Z.exe.blockmap` : c'est ce que lit l'application installée pour se mettre à jour (`lib/updates.js`, electron-updater). Dans les 6 heures (ou à son prochain démarrage), chaque Cortex installé affiche « Cortex X.Y.Z est disponible » ; rien n'est téléchargé sans un clic. La version portable, elle, affiche seulement un lien vers la page des releases. Le workflow vérifie, avant de publier, que `latest.yml` désigne bien l'installeur envoyé. Un tag de préversion (`v1.9.0-beta.1`) est publié comme préversion : les copies installées ne suivent que la dernière version stable (celle que GitHub marque « Latest »). Ne supprime pas l'installeur ni le `.blockmap` d'une ancienne release : la mise à jour suivante s'en sert pour ne télécharger que ce qui a changé.

## Signer l'installeur

Aujourd'hui l'installeur n'est pas signé : au premier lancement, Windows SmartScreen affiche « Windows a protégé votre ordinateur » (il faut cliquer « Informations complémentaires » → « Exécuter quand même ») et l'éditeur apparaît comme « Éditeur inconnu ». Le workflow est prêt à signer : il suffit d'ajouter un certificat dans les secrets du dépôt.

### Ce que la signature change

- L'éditeur affiché devient le nom du certificat, et Windows garantit que l'exe n'a pas été modifié depuis sa signature.
- SmartScreen se fie à la **réputation** de l'éditeur, qui se construit au fil des téléchargements : avec un certificat neuf (même EV, depuis 2024), l'avertissement peut rester quelques semaines, puis disparaît. Sans signature, chaque nouvelle version repart de zéro.
- Les mises à jour : dès qu'une version signée est installée, electron-updater refuse toute mise à jour qui n'est pas signée par le même éditeur (voir plus bas).

### Avec un certificat de signature de code (secrets `CSC_LINK` et `CSC_KEY_PASSWORD`)

Il faut un certificat de signature de code (« code signing », OV ou EV) d'une autorité reconnue (Sectigo, DigiCert, SSL.com, Certum…), au format `.pfx` (PKCS#12) avec son mot de passe. Attention : depuis juin 2023, la clé d'un certificat neuf doit rester sur un matériel (clé USB ou HSM en ligne) ; un `.pfx` exportable n'est souvent plus délivré, et un HSM en ligne demande son propre outil de signature. Dans ce cas, Azure Trusted Signing (ci-dessous) est plus simple.

1. Encode le fichier en base64 (PowerShell) :
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\chemin\cortex.pfx")) | Set-Content cortex.pfx.b64
   ```
2. Ajoute deux secrets au dépôt (GitHub → *Settings* → *Secrets and variables* → *Actions*, ou en ligne de commande) :
   ```powershell
   gh secret set CSC_LINK < cortex.pfx.b64
   gh secret set CSC_KEY_PASSWORD   # tape le mot de passe du .pfx
   Remove-Item cortex.pfx.b64
   ```
3. Au tag suivant, l'étape « Installeur et version portable » affiche « Certificat présent : les exe sont signés » : electron-builder lit `CSC_LINK` et `CSC_KEY_PASSWORD` et signe `Cortex.exe`, l'installeur et la version portable. Sans ces secrets, elle garde `CSC_IDENTITY_AUTO_DISCOVERY=false` et ne signe rien. Vérifie sur un PC : clic droit sur l'installeur → *Propriétés* → *Signatures numériques*.
4. Les notes de la release (étape « Notes de version ») perdent d'elles-mêmes l'avertissement « L'exe n'est pas signé » : `release.yml` passe `--signed` à `scripts/release-notes.js` dès que `CSC_LINK` existe. Les pages du dépôt ne changent pas toutes seules : une fois la première version signée publiée, retire du README l'avertissement de Windows (section « Installer »), de `docs/MON-SERVEUR.md` celui de l'installeur, et de `docs/MANUEL.md` le paragraphe « L'exe n'est pas signé… » sous « Option 1 — Télécharger » (celui de « Option 2 — Compiler » reste vrai : un exe construit chez soi n'est pas signé).

Ne mets jamais le `.pfx` ni son mot de passe dans le dépôt.

### Avec Azure Trusted Signing

Le service de signature de Microsoft : pas de matériel, un abonnement mensuel, une vérification d'identité (entreprise, ou particulier selon les pays). Une fois le compte Trusted Signing et son profil de certificat (« Public Trust ») créés dans Azure, avec une application Entra qui a le rôle *Trusted Signing Certificate Profile Signer* :

1. Dans `package.json`, `build.win.azureSignOptions` : `publisherName` (le nom exact du certificat), `endpoint` (ex. `https://weu.codesigning.azure.net`), `codeSigningAccountName`, `certificateProfileName`.
2. Secrets du dépôt `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, passés en `env` à l'étape « Installeur et version portable » de `release.yml` (electron-builder les lit).
3. Dans ce cas, `CSC_LINK` reste vide : l'étape garde `CSC_IDENTITY_AUTO_DISCOVERY=false`, et electron-builder signe par Azure.
4. Toujours parce que `CSC_LINK` est vide, l'étape « Notes de version » ne sait pas que les exe sont signés : remplace sa condition par `secrets.AZURE_CLIENT_ID != ''`, et retire les mêmes avertissements du README, de `docs/MON-SERVEUR.md` et de `docs/MANUEL.md`.

### Pourquoi pas de `publisherName` aujourd'hui

electron-updater ne vérifie la signature d'une mise à jour que si le fichier `app-update.yml` de l'application installée contient un `publisherName`. Si on l'écrivait dans `package.json` (`build.win.signtoolOptions.publisherName`) sans certificat, toutes les mises à jour, non signées, seraient refusées (« not signed by the application owner ») : la mise à jour automatique ne marcherait plus. Il n'y a donc rien à écrire : dès qu'un certificat signe la release, electron-builder met lui-même le nom du certificat dans `app-update.yml` (avec Azure, c'est le `publisherName` de `azureSignOptions`).

Conséquences, une fois la première version signée publiée :

- toutes les versions suivantes doivent être signées, avec un certificat au **même nom** ; sinon les Cortex installés refusent la mise à jour (l'erreur apparaît dans Réglages → Mises à jour) ;
- pour changer de nom (nouveau certificat, passage à Azure), publie d'abord une version dont `build.win.signtoolOptions.publisherName` liste l'ancien **et** le nouveau nom ;
- les versions installées avant la signature ne vérifient rien et acceptent la version signée.

## Les tests automatiques

À chaque push, sur n'importe quelle branche, `.github/workflows/test.yml` lance `npm run check` puis `npm test` sur Windows et sur Linux (onglet **Actions** du dépôt, ou la coche à côté du commit). Sur Linux, il lance aussi `npm run lint` (ESLint) et installe pour la durée du test Playwright et Chromium (jamais dans `package.json`), avec `CORTEX_TEST_BROWSER=1` : `test_page` y parcourt la page et celle du téléphone dans le navigateur, et `test_safe_html` y vérifie qu'une réponse de l'assistant ne charge rien d'Internet. Sous Windows, ces parties dans le navigateur sont sautées. Les suites sont partagées entre plusieurs machines (`npm test -- --part=2/5` : la deuxième part sur cinq, les cinq de même poids d'après `test/durations.json`), trois à la fois sur chacune, dont deux d'écran au plus (`--jobs=3 --pages=2`) : toutes tournent, sur les deux systèmes (`test_run_parts` vérifie qu'aucune n'est oubliée). Rien n'est bloqué par un échec : c'est un signal, à regarder avant de fusionner dans `develop` et avant une release.

## Un correctif urgent

```powershell
git switch main
git pull
git switch -c hotfix/1.1.1
# correctif + npm version 1.1.1 --no-git-tag-version + CHANGELOG
gh pr create --base main --fill
```

Ensuite, même fin qu'une release : tag `v1.1.1` sur `main`, puis `main` fusionnée dans `develop`.

## Lancer Cortex depuis les sources

Double-clique `Cortex.cmd`, ou :

```powershell
npm install
npm run app      # appli Electron
npm run serve    # serveur seul sur http://localhost:4747
npm run check    # syntaxe + démarrage du serveur
npm test         # toutes les suites de tests
```

## Les tests

`test/` contient une suite par fonctionnalité (recherche, historique, documents, mails, Outlook, agendas, volumes, plusieurs PC, comptes partagés, conflits, assistant…). Aucune ne touche un vrai service : faux serveurs IMAP, Microsoft, iCal, CalDAV et API Claude démarrés par le test lui-même.

```powershell
npm test                  # tout, sauf la recherche par le sens
npm test -- --all         # + recherche par le sens (télécharge un modèle de ~280 Mo la première fois)
npm test -- --changed     # seulement les suites que ta branche touche depuis develop ; dit celles laissées à GitHub
npm test -- mail share    # seulement les suites dont le nom contient « mail » ou « share »
node test/test_search.js  # une suite seule
```

- Chaque suite travaille dans un dossier temporaire : jamais dans ton vault ni dans `~/.cortex`.
- Le faux serveur Gmail (`hoodiecrow-imap`) s'installe tout seul dans `test/.deps` au premier besoin. Il n'est pas dans `package.json`, car il est ancien et ne sert qu'aux tests.
- Documents de test : `test/fixtures/docs`, générés par `test/fixtures/make_docs.py`.
- Faux services pour essayer l'interface à la main : `test/fakes/gmail-and-ical.js` (IMAP sur 3993, iCal sur 3994) et `test/fakes/microsoft.js` (sur 3995, avec `CORTEX_MS_LOGIN` et `CORTEX_MS_GRAPH`).
- Tout passe sous Windows et sous Linux. Hors Windows, le chiffrement est simulé et les chemins `C:\` ne sont pas testés.

## Réglage du dépôt (administrateur)

Dans *Settings* → *Branches* sur GitHub : `develop` comme branche par défaut, pour que les pull requests la visent sans y penser. Aucune protection de branche : personne n'est bloqué.

### Protéger les releases

Chaque Cortex installé télécharge ce que la dernière release désigne : celui qui publie une release choisit ce qui s'installe sur tous les PC. Ce qui le garde :

- **Le tag doit être sur `main`** : l'étape « Le tag est sur main » de `release.yml` refuse de construire quoi que ce soit si le commit du tag n'est pas dans l'historique de `main` (un tag poussé depuis une autre branche, ou sur un commit jamais fusionné). Une préversion (`v1.9.0-beta.1`) se tague donc aussi sur un commit de `main`.
- **Protection des tags (à régler à la main sur GitHub)** : *Settings* → *Rules* → *Rulesets* → *New tag ruleset*, cible `v*`, cocher *Restrict creations*, *Restrict updates* et *Restrict deletions*, en n'autorisant (*Bypass list*) que l'administrateur du dépôt. Sans elle, toute personne qui peut pousser peut créer, déplacer ou supprimer un tag de version.
- **Actions épinglées** : `release.yml` et `test.yml` n'utilisent les actions de GitHub que par l'empreinte complète d'un commit (la version est en commentaire), pour qu'un tag déplacé chez elles ne change pas ce qui construit l'installeur. Pour les mettre à jour : `git ls-remote https://github.com/actions/checkout refs/tags/v4` (de même pour `setup-node` et `cache`), puis remplacer l'empreinte et le commentaire.
- **Droits minimaux** : `release.yml` n'a aucun droit par défaut ; son job n'a que `contents: write` (publier la release), et `actions/checkout` ne garde pas le jeton (`persist-credentials: false`).
- **Signature** : tant que l'installeur n'est pas signé, la mise à jour vérifie seulement l'empreinte sha512 de `latest.yml`, qui vient de la même release. Dès qu'un certificat signe la release (`CSC_LINK`, voir « Signer l'installeur »), electron-builder écrit son nom (`publisherName`) dans `app-update.yml` et electron-updater refuse toute mise à jour qui n'est pas signée par ce même éditeur. Rien à écrire dans `package.json` pour cela (voir « Pourquoi pas de `publisherName` aujourd'hui »).
