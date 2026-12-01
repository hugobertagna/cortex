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

On ne pousse jamais directement sur `main`. Sur `develop`, on passe par une pull request (sauf pour un correctif d'une ligne).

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
- La CI (`.github/workflows/ci.yml`) doit être verte : installation, vérification de syntaxe, démarrage du serveur sur un vault vide.
- L'autre personne relit la pull request avant de la fusionner dans `develop`.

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

Une fois la pull request vers `main` fusionnée :

```powershell
git switch main
git pull
git tag -a v1.1.0 -m "Cortex 1.1.0"
git push origin v1.1.0
git switch develop
git merge main          # ramène le numéro de version et le changelog dans develop
git push
```

Le tag déclenche `.github/workflows/release.yml` : il vérifie que le tag correspond à `package.json`, construit l'installeur et la version portable sur Windows, puis publie la release GitHub avec les notes tirées de `CHANGELOG.md`.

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
npm run check    # ce que vérifie la CI
```

## Réglages du dépôt (administrateur)

À faire une fois dans *Settings* sur GitHub :

- **Branches** : `develop` comme branche par défaut, pour que les pull requests la visent.
- **Protection de `main` et `develop`** : pull request obligatoire et CI verte.
