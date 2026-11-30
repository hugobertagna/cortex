---
tags: [guide]
---
# Bienvenue dans Cortex

Cortex = ton second cerveau local. Chaque note est un fichier `.md` dans ce dossier : tu gardes tout, gratuit, lisible par n'importe quel outil **et par l'IA**.

## Les bases
- `[[Nom de note]]` crée un lien → ex : [[Hubs/Index|Index des sources]], [[Thèmes/Index|Thèmes]]
- `[[Nom|texte affiché]]` pour un alias, `![[Note]]` pour intégrer une note, `![[capture.png]]` pour une image
- `#tag` pour classer → #guide
- Colle une capture (Ctrl+V) : elle va dans `_assets/`
- Un lien vers une note qui n'existe pas apparaît en pointillé : clique pour la créer

## Encadrés
> [!critical] Sévérité : Critical
> Utilise `> [!critical]`, `[!high]`, `[!medium]`, `[!low]`, `[!note]`, `[!warning]`, `[!tip]`, `[!bug]`.

## Raccourcis
| Touche | Action |
| --- | --- |
| Ctrl+P | Ouvrir / créer une note |
| Ctrl+N | Nouvelle note (avec modèle) |
| Ctrl+G | Graphe global |
| Ctrl+J | Journal du jour |
| Ctrl+E | Éditer → Split → Lecture |
| Ctrl+Shift+F | Recherche plein texte |
| Ctrl+B / I / K | Gras / italique / lien |
| Ctrl+Shift+A | Assistant Claude (« Demander au cerveau ») |
| Ctrl+² | Terminal intégré |
| Ctrl+Alt+F | Filtrer l'explorateur (dossiers et notes) |

## Rapports
Bouton **Copier pour plateforme** : copie le Markdown sans frontmatter ni `[[liens]]`, prêt à coller sur HackerOne / YesWeHack / Intigriti. **PDF** : export imprimable.

## Le cerveau en 3D
Icône ✦ (ou Ctrl+G) : chaque source est une galaxie, chaque note une étoile. Survole une étoile pour voir ses liens, clique pour y voler.

## PDF
Glisse un PDF dans Cortex : il est lu, indexé et l'assistant peut le lire page par page.

## IA = cerveau
- Serveur MCP `cortex-brain` : l'IA cherche, lit, suit les liens et écrit des notes.
- `_brain/INDEX.md` et `_brain/graph.json` sont régénérés à chaque modif : une IA sans MCP peut tout charger d'un coup.
- Les modifs faites par l'IA apparaissent en direct dans l'appli.

- [ ] Créer ma première note
- [ ] Brancher un dossier existant (bouton ⚙ en bas à gauche → Ajouter un dossier au cerveau)
- [x] Lancer Cortex
