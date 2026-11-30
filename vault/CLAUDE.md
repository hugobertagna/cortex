# Vault Cortex — instructions pour l'IA

Ce dossier est un « cerveau » Cortex : des notes Markdown (et des PDF) reliées par des liens `[[...]]`.

## Lire le cerveau
1. Si l'outil MCP `cortex-brain` est disponible : `brain_overview` d'abord, puis `search_notes`, `read_note`, `graph_neighbors`.
2. Sinon : lire `_brain/INDEX.md` (carte du vault) ou `_brain/graph.json` (graphe complet), puis les notes utiles.

## Écrire dans le cerveau
- Un fichier `.md` = une idée ou un objet (projet, cours, technique, rapport, journal…).
- Toujours relier : `[[Nom de note]]` vers les notes existantes.
- Ajouter des tags dans le frontmatter `tags: [...]` et/ou `#tag`.
- Partir des modèles de `_templates/` pour les nouvelles notes.
- Ne jamais éditer `_brain/`, `Hubs/` ni `Thèmes/` (générés automatiquement).

## Sources branchées (dossiers `@...`)
- Les dossiers qui commencent par `@` sont des **montages** déclarés dans `.cortex.json` : les fichiers restent à leur place d'origine. Modifier une note `@...` modifie l'original.
- `Hubs/` (un hub par dossier source) et `Thèmes/` (sujets transverses) se lisent pour naviguer : commencer par [[Hubs/Index]] et [[Thèmes/Index]].
- Les PDF sont des notes dont l'id finit par `.pdf` : `read_note` rend leur texte page par page (`page_from` / `page_to`).
