#!/usr/bin/env bash
# Les copies des PC passent par l'appli Cortex (lib/relay.js) : Cortex écrit lui-même la copie du OneDrive d'un
# organisme dans son dossier, /home/cortex/OneDrive - <ORGANISME>. L'ancienne méthode (rclone par SSH) la posait dans
# /srv/cortex-ecole/OneDrive, derrière un lien, où Cortex ne peut que lire. Ce script la déplace à la place du lien,
# une fois. Idempotent : sans lien, il ne fait rien. Rien n'est supprimé ; les mails déjà reçus restent où ils sont
# (Cortex continue de les lire dans /srv/cortex-ecole/mail).
#   sudo bash /home/cortex/cortex/scripts/vm/relay-migrate.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo"; exit 1; }
moved=0
for link in /home/cortex/OneDrive\ -\ *; do
  [ -L "$link" ] || continue
  target="$(readlink -f "$link")"
  case "$target" in
    /srv/cortex-ecole/*) ;;
    *) continue ;;
  esac
  [ -d "$target" ] || continue
  # à côté d'abord (long), puis à la place du lien d'un coup : Cortex, qui tourne, ne voit jamais le dossier manquer
  new="$link.deplacement"
  [ ! -e "$new" ] || { echo "Existe déjà, à regarder à la main : $new"; exit 1; }
  mv "$target" "$new"
  chown -R cortex:cortex "$new"
  chmod -R u+rwX,go-rwx "$new"
  rm "$link" && mv -T "$new" "$link"
  echo "Copie du OneDrive déplacée : $link"
  moved=$((moved + 1))
done
[ "$moved" -gt 0 ] || echo "Rien à déplacer (déjà fait, ou pas d'ancienne copie)."
