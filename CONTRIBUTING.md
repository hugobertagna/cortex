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
- Ajoute une ligne dans `CHANGELOG.md`, section **[Non publié]**.
- Avant de fusionner, `npm test` (les suites de tests, ~40 s) ou au moins `npm run check` (syntaxe + démarrage du serveur) évite les mauvaises surprises.
- Fusionne toi-même : `gh pr merge --merge --delete-branch`.

## Une release

Numérotation [semver](https://semver.org/lang/fr/) : `X.Y.Z` = rupture . fonctionnalités . correctifs.

```powershell
git switch develop
git pull
git switch -c release/1.1.0
npm version 1.1.0 --no-git-tag-version   # package.json + package-lock.json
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

## Les tests automatiques

À chaque push, sur n'importe quelle branche, `.github/workflows/test.yml` lance `npm run check` puis `npm test` sur Windows et sur Linux (onglet **Actions** du dépôt, ou la coche à côté du commit). Rien n'est bloqué par un échec : c'est un signal, à regarder avant de fusionner dans `develop` et avant une release.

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
