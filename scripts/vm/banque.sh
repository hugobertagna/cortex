#!/usr/bin/env bash
# Installe la banque sur la VM : le service cortex-banque (scripts/vm/banque/, docs/banque/SECURITE.md), qui garde la clé et
# lit le compte courant. À lancer une fois, à la main ; se relance sans casse (rien ne redémarre si rien n'a changé).
# Pris sur GitHub, jamais dans le dossier de cortex, où Cortex peut écrire :
#   ssh oracle-vm 'curl -fsSL https://raw.githubusercontent.com/hugobertagna/cortex/develop/scripts/vm/banque.sh | sudo bash'
# Retirer (après « Tout effacer » dans Cortex) : la même commande, terminée par « sudo bash -s remove ».
# Ce qu'il fait : l'utilisateur cortex-banque ; /opt/cortex-source, copie du dépôt que root seul écrit ; la mise à jour
# automatique lancée depuis /usr/local/lib/cortex, et non plus depuis le dossier de cortex ; le service et sa socket.
set -euo pipefail

REPO=https://github.com/hugobertagna/cortex.git
SRC=/opt/cortex-source
BANK=/opt/cortex-banque
LIB=/usr/local/lib/cortex
UNITS=/etc/systemd/system
stop() { echo "ARRÊT : $*" >&2; exit 1; }

remove() {
  if [ -f /var/lib/cortex-banque/coffre.json ] && [ "${1:-}" != force ]; then
    stop "la banque est encore préparée. Dans Cortex : Banque → Retirer la banque → Tout effacer, pour terminer l'accord ; puis relance.
Sans Cortex : termine l'accord sur https://enablebanking.com/data-sharing-consents/, puis relance avec « remove force »."
  fi
  systemctl disable --now cortex-banque.socket cortex-banque.service >/dev/null 2>&1 || true
  rm -f "$UNITS/cortex-banque.service" "$UNITS/cortex-banque.socket"
  rm -rf "$BANK" "$BANK.new" "$BANK.old" "$BANK.units" "$BANK.refused" /etc/cortex-banque /var/lib/cortex-banque
  systemctl daemon-reload
  if id -u cortex-banque >/dev/null 2>&1; then userdel cortex-banque; fi
  echo "Banque retirée. Si Cortex dit encore qu'elle ne répond pas : dans son écran Banque, « Oublier la banque ». La mise à jour automatique reste prise dans $SRC : plus sûr ainsi."
}

# rien de ce que root lance ne doit être modifiable par cortex : sinon Cortex pourrait devenir root, donc lire la clé
check() {
  local f d dirs text
  [ -d /home/cortex/cortex/.git ] || stop "Cortex n'est pas installé ici (scripts/vm/setup.sh)."
  node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || stop "Node 22 ou plus est nécessaire (scripts/vm/setup.sh)."
  for f in $(id -nG cortex); do
    case "$f" in sudo|admin|root|docker|lxd|adm|disk|shadow|libvirt) stop "l'utilisateur cortex est dans le groupe $f, qui ouvre la machine. Retire-le : gpasswd -d cortex $f" ;; esac
  done
  # chaque unité qui lance un fichier du dossier de cortex, avec ses ajouts, où qu'elle soit posée
  # (fichiers seulement : un service qui passe par un autre script, ou par un chemin relatif, n'est pas vu)
  dirs="$UNITS /run/systemd/system /usr/local/lib/systemd/system /usr/lib/systemd/system"
  for f in $(find $dirs -maxdepth 2 \( -name '*.service' -o -path '*.service.d/*.conf' \) -exec grep -lE '^Exec[A-Za-z]*=.*/home/cortex/' {} + 2>/dev/null | sed -E 's#\.service\.d/[^/]*$#.service#; s#.*/##' | sort -u); do
    [ "$f" != cortex-update.service ] || continue
    text=$(for d in $dirs; do cat "$d/$f" "$d/$f".d/*.conf 2>/dev/null || true; done)
    # « + » et « ! » devant la commande : root, malgré User=
    if grep -E '^Exec[A-Za-z]*=[-@:]*[+!].*/home/cortex/' <<<"$text" >/dev/null; then stop "$f lance en root un fichier du dossier de cortex."; fi
    case "$(sed -n 's/^User=[[:space:]]*//p' <<<"$text" | tail -1)" in
      ''|root|0) stop "$f lance en root un fichier du dossier de cortex." ;;
    esac
  done
  # le texte trouvé, pas le code de grep : il dit « erreur » dès qu'un des fichiers manque
  text=$(grep -rhsE '^[[:space:]]*%?cortex[[:space:]]' /etc/sudoers /etc/sudoers.d || true)
  [ -z "$text" ] || stop "l'utilisateur cortex a des droits sudo, retire-les : $text"
  text=$(LC_ALL=C sudo -l -U cortex 2>/dev/null | grep -F 'may run' || true)
  [ -z "$text" ] || stop "l'utilisateur cortex a des droits sudo, retire-les : $text"
  text=$(grep -rlsE '/home/cortex/' /etc/cron.d /etc/crontab /etc/cron.daily /etc/cron.hourly /etc/cron.weekly /var/spool/cron/crontabs/root || true)
  [ -z "$text" ] || stop "ces tâches lancent en root un fichier du dossier de cortex : $text"
}

# cette version a la banque, et une mise à jour qui sait rester hors du dossier de cortex
has_bank() {
  if git -C "$1" cat-file -e "$2:scripts/vm/banque/service.js" 2>/dev/null && git -C "$1" show "$2:scripts/vm/update.sh" | grep -F 'root_side()' >/dev/null; then return 0; fi
  stop "cette version de Cortex n'a pas encore la banque : rien n'est installé."
}

install_bank() {
  local host branch env timer=
  check
  host=$(tailscale status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{try{const h=JSON.parse(s).Self.DNSName.replace(/\.$/,"");if(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h))console.log(h)}catch{}})')
  [ -n "$host" ] || stop "adresse Tailscale introuvable (sudo tailscale up)."
  # la branche : celle de la copie de root, sinon develop. Jamais lue dans le dossier de cortex, qui la choisirait ;
  # à la première installation, une différence arrête seulement
  if [ -d "$SRC/.git" ]; then branch=$(git -C "$SRC" rev-parse --abbrev-ref HEAD); else branch=develop; fi
  branch=${CORTEX_BRANCH:-$branch}
  case "$branch" in develop|main) ;; *) stop "branche inconnue : $branch (develop ou main)." ;; esac
  if [ ! -d "$SRC/.git" ] && [ "$(head -c 200 /home/cortex/cortex/.git/HEAD)" != "ref: refs/heads/$branch" ]; then
    stop "Cortex ne suit pas la branche $branch. S'il suit main : la même commande avec « sudo CORTEX_BRANCH=main bash »."
  fi

  # pas de mise à jour automatique pendant l'installation
  if systemctl is-active -q cortex-update.timer; then timer=1; trap 'systemctl start cortex-update.timer' EXIT; systemctl stop cortex-update.timer; fi
  while [ "$(systemctl show cortex-update.service -p ActiveState --value)" = activating ]; do echo "une mise à jour est en cours : j'attends"; sleep 5; done

  if [ -d "$SRC/.git" ]; then
    git -C "$SRC" fetch -q origin "$branch"
    has_bank "$SRC" "origin/$branch"
    git -C "$SRC" checkout -q -f -B "$branch" "origin/$branch"
  else
    rm -rf "$SRC.new"
    git clone -q -b "$branch" "$REPO" "$SRC.new"
    has_bank "$SRC.new" HEAD
    mv "$SRC.new" "$SRC"
  fi
  chown -R root:root "$SRC"
  chmod -R go-w "$SRC"

  id -u cortex-banque >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin cortex-banque

  # la mise à jour automatique, à l'abri de cortex : la ligne vide efface celle du dossier de cortex
  mkdir -p "$LIB" "$UNITS/cortex-update.service.d"
  install -m 755 "$SRC/scripts/vm/update.sh" "$LIB/update.sh.new" && mv -f "$LIB/update.sh.new" "$LIB/update.sh"
  printf '# scripts/vm/banque.sh : jamais un script que cortex peut modifier\n[Service]\nExecStart=\nExecStart=/bin/bash %s\nTimeoutStartSec=30min\n' "$LIB/update.sh" > "$UNITS/cortex-update.service.d/banque.conf"

  # l'adresse où la banque renvoie, lue par le service au démarrage
  mkdir -p /etc/cortex-banque
  env="CORTEX_BANQUE_RETOUR=https://$host/banque/retour"
  if [ "$env" != "$(cat /etc/cortex-banque/banque.env 2>/dev/null)" ]; then
    echo "$env" > /etc/cortex-banque/banque.env
    rm -f "$UNITS/cortex-banque.service" # l'adresse a changé : le service redémarre
  fi

  # le code, les unités, le démarrage et l'essai : la même suite que la mise à jour automatique
  mkdir -p "$BANK"
  rm -f "$BANK.refused"
  systemctl daemon-reload
  bash "$LIB/update.sh" banque || stop "le service ne tient pas : sudo journalctl -u cortex-banque -n 20"
  systemctl enable -q cortex-banque.socket

  echo "La banque est installée."
  [ -f /home/cortex/cortex/lib/bank.js ] || echo "Cortex n'est pas encore à jour : l'écran arrive avec sa prochaine mise à jour automatique."
  echo "Dans Cortex (https://$host) : sur le téléphone, ⋯ → Banque ; sur le PC, Réglages → Mes Dépenses, Tricount → Banque."
  echo "Ne lance plus en root un script de /home/cortex/cortex : prends le même dans $SRC/scripts/vm/."
  [ -z "$timer" ] || echo "Mises à jour automatiques : reprises."
}

# tout est lu avant de commencer : une commande « curl | bash » coupée en route ne fait rien
main() {
  umask 022
  cd /
  [ "$(id -u)" = 0 ] || stop "à lancer avec sudo."
  case "${1:-}" in
    '') install_bank ;;
    remove) remove "${2:-}" ;;
    *) stop "je ne connais que « remove »." ;;
  esac
}
main "$@"
