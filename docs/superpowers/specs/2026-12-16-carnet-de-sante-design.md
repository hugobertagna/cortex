# Carnet de santé — conception

## Intention

Cortex doit dépendre de moins en moins de son propriétaire. Première étape : un seul endroit qui dit ce qui marche,
ce qui ne marche plus et depuis quand, sans SSH ni `journalctl`, pour n'intervenir que quand c'est nécessaire.
Le carnet **constate et mène à la réparation** ; réparer tout seul (relancer, vider un cache) viendra ensuite.

## Ce qu'on voit

Page « Santé » (menu ⋯ du téléphone, et sur le PC à côté des Comptes) : une ligne par élément, avec un état
(vert / orange / rouge), « dernière réussite il y a … », la cause en français (`CortexErrors.explain`) et, quand
il existe, le bouton qui répare (Reconnecter, Réessayer, Renouveler — les mêmes que `troubles`).

| Élément | Pour qui | D'où vient l'état |
|---|---|---|
| Chaque compte (mails, agendas, Drive) | chaque Cortex | `troubles` de `public/errors.js` (repris tel quel) |
| Synchro des notes | chaque Cortex | `lib/onedrive-sync.js` `status()` |
| Session Claude | chaque Cortex | `aiClaude.status()` |
| Sauvegarde de la nuit | chaque Cortex | `Backup.status()` de `lib/backup.js` (rouge si > 36 h ou erreur) |
| OneDrive monté | propriétaire | `lib/onedrive-mount.js` `status()` |
| Copie du OneDrive de l'école | propriétaire | signal du PC (ci-dessous) |
| Outlook du PC | propriétaire | signal du PC (ci-dessous) |
| Dernière mise à jour | propriétaire | fichier d'état écrit par `scripts/vm/update.sh` |
| Place disque | propriétaire | `fs.statfs` sur le disque du dossier de notes (orange < 15 %, rouge < 5 %) |

Un élément sans objet (pas de relais configuré, mode navigateur sans serveur) n'apparaît pas.

**Propriétaire** : le Cortex lancé par `cortex.service` (nouvelle variable `CORTEX_OWNER=1`) ; les Cortex invités
(`cortex@`) ne voient que leurs propres lignes. Sur le PC (Electron, sans serveur) : seulement les lignes de ce
Cortex.

## Signal du PC

`scripts/onedrive-ecole-sync.ps1` et `scripts/outlook-pc-sync.ps1` écrivent, à chaque passage, un petit JSON dans
`/srv/cortex-ecole/status/<relais>.json` par le même chemin SFTP qu'ils utilisent déjà :
`{ at, pc, ok, detail }` où `detail` distingue « Outlook fermé », « dossier absent », « rclone introuvable »,
« code N ». Le serveur en déduit :

- **vert** : passage réussi récent ;
- **orange « PC éteint ou hors ligne »** : aucun signal depuis plus d'un jour (rien de cassé côté Cortex) ;
- **orange « Outlook fermé »** : le PC passe, mais Outlook n'est pas ouvert ;
- **rouge** : le PC passe et échoue (`ok: false`, autre cause que « Outlook fermé »).

## Alertes

Un push (Web Push existant, `lib/push.js`) seulement quand un élément passe **au rouge** et qu'il y a quelque
chose à faire ; une fois par épisode (clé = élément + cause + dernière réussite, comme `troubles`) ; pas
d'alerte pour un orange ni pour une panne passagère de moins de 2 h (`STALE`). Le passage au vert ne notifie pas.

## Non-objectifs

- Aucune réparation automatique dans cette étape.
- Pas d'historique ni de graphique : l'état présent et la dernière réussite suffisent.
- Le propriétaire ne voit pas les comptes des invités (leurs secrets et leurs comptes restent à eux).
- Rien de nouveau ne sort du serveur (pas de service de surveillance extérieur).

## Approches considérées

1. **Agrégateur côté serveur** (retenu) : un module `lib/health.js` réunit les états déjà tenus par les modules,
   plus les signaux du PC, de la mise à jour et du disque ; une route `GET /api/health` ; la page et le téléphone
   dessinent. Réutilise tout l'existant, testable par une fonction pure.
2. Chaque module pousse ses alertes lui-même : moins de code central, mais règles d'alerte dupliquées et pas de
   vue d'ensemble.
3. Script de surveillance systemd séparé : voit la VM même si Cortex est arrêté, mais ne connaît pas l'état des
   comptes ni la session de l'utilisateur, et n'a pas accès au push sans dupliquer les clés.

## Laissé au constructeur

Seuils exacts, emplacement du fichier d'état de la mise à jour (lisible par l'utilisateur `cortex`), textes,
ordre des lignes (rouge d'abord), droits de `/srv/cortex-ecole/status` (même schéma que `mail/`), tests
(`test_health` : fonction pure d'état, route refusée à l'assistant ou non selon ce qu'elle expose, page Chromium),
ajout des étapes au guide de la VM et à `docs/RECETTE.md` (signal réel du PC, push réel).
