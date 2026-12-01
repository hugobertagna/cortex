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

Pas de barrière : chacun peut fusionner ses propres pull requests, sans relecture ni CI obligatoires. La pull request sert surtout de trace (ce qui a changé et pourquoi). Pour un petit changement, un commit direct sur `develop` suffit.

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
- Avant de fusionner, un coup de `npm run check` (syntaxe + démarrage du serveur sur un vault vide) évite les mauvaises surprises.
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

Le tag déclenche `.github/workflows/release.yml` : il vérifie que le tag correspond à `package.json` et que le serveur démarre, construit l'installeur et la version portable sur Windows, puis publie la release GitHub avec les notes tirées de `CHANGELOG.md`. C'est la seule vérification automatique : elle empêche juste de publier un exe qui ne démarre pas.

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
```

## Réglage du dépôt (administrateur)

Dans *Settings* → *Branches* sur GitHub : `develop` comme branche par défaut, pour que les pull requests la visent sans y penser. Aucune protection de branche : personne n'est bloqué.
