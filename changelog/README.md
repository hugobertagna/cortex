# Une nouveauté = un fichier

Deux PR qui ajoutent chacune une ligne en haut de `CHANGELOG.md` sont toujours en conflit : 50 fusions de `develop` sur 107 en trois jours, et chaque conflit réglé relance toute la CI. Ici, chaque PR a son fichier et rien ne se croise.

- `changelog/<sujet>.md`, au nom de ta branche ou du sujet : `changelog/argent-restes.md`.
- Dedans, une ou plusieurs lignes, écrites pour l'utilisateur : `- **Ce qui change.** Ce que ça fait pour lui.`
- Rien d'autre : ni titre, ni date, ni numéro de version.

À la release, `node scripts/changelog.js` les met dans `CHANGELOG.md`, section [Non publié], et retire les fichiers.
