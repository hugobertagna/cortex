#!/bin/bash
# Accueillir une autre personne sur ce serveur : son propre Cortex (utilisateur Linux cx-<nom>, notes, comptes,
# clé des secrets), un lien d'invitation à lui envoyer (identifiant, mot de passe et code à 6 chiffres réglés par elle).
#   sudo bash scripts/vm/add-user.sh --owner <ton-nom> <nom>    (la première fois : nomme aussi ton propre Cortex)
#   sudo bash scripts/vm/add-user.sh <nom>                      (les suivantes)
#   sudo bash scripts/vm/add-user.sh --invite <nom>             (un nouveau lien, l'ancien expiré ou perdu)
# La première fois, l'aiguillage (cortex-hub) prend le port 4747 et ton Cortex passe sur 4750 : les visites
# demandent alors « Quel est ton Cortex ? » une fois par appareil.
set -euo pipefail
APP=/home/cortex/cortex
# la banque installée (banque.sh) : tout ce que root lance ou installe vient de sa propre copie, jamais du dossier de cortex
FROM="$APP"
if [ -d /opt/cortex-source/.git ]; then FROM=/opt/cortex-source; fi
CFG=/etc/cortex/hub.json
OWNER=""; INVITE_ONLY=0
while [ $# -gt 1 ]; do
  case "$1" in
    --owner) OWNER="$2"; shift 2 ;;
    --invite) INVITE_ONLY=1; shift ;;
    *) break ;;
  esac
done
NAME=$(echo "${1:-}" | tr 'A-Z' 'a-z')
[[ "$NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || { echo "Nom invalide (lettres minuscules, chiffres, tirets) : ${1:-}"; exit 2; }
HOST=$(tailscale status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,""))}catch{}})')
[ -n "$HOST" ] || { echo "Adresse Tailscale introuvable"; exit 1; }
invite() { sudo -H -u "cx-$1" CORTEX_VAULT="/home/cx-$1/notes" node "$APP/scripts/invite.js" "https://$HOST"; }
if [ "$INVITE_ONLY" = 1 ]; then invite "$NAME"; exit 0; fi

mkdir -p /etc/cortex/users
chmod 755 /etc/cortex
# la première fois : l'aiguillage devant ton Cortex
if [ ! -f "$CFG" ]; then
  OWNER=$(echo "$OWNER" | tr 'A-Z' 'a-z')
  [[ "$OWNER" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || { echo "La première fois, donne aussi ton propre nom : --owner <ton-nom>"; exit 2; }
  [ "$OWNER" != "$NAME" ] || { echo "Ton nom et celui de la personne invitée doivent différer"; exit 2; }
  mkdir -p /etc/systemd/system/cortex.service.d
  printf '[Service]\nEnvironment=CORTEX_PORT=4750\n' > /etc/systemd/system/cortex.service.d/port.conf
  echo "{\"users\":{\"$OWNER\":{\"port\":4750,\"label\":\"$OWNER\"}}}" > "$CFG"
  chown root:cortex "$CFG"; chmod 640 "$CFG"
  install -m 644 "$FROM/scripts/vm/cortex-hub.service" /etc/systemd/system/
  systemctl daemon-reload
  systemctl restart cortex
  systemctl enable --now cortex-hub >/dev/null
fi
# le code lisible par les autres Cortex (pas les données du propriétaire : /home/cortex/.cortex reste 700)
chmod 711 /home/cortex
if [ "$FROM" = "$APP" ]; then chmod -R a+rX "$APP"
elif ! sudo -u cortex chmod -R a+rX "$APP"; then
  echo "Des fichiers de $APP ne sont pas à l'utilisateur cortex (une commande lancée en root ?). Rends-les-lui, puis relance :"
  echo "  sudo chown -R cortex:cortex $APP"
  exit 1
fi
install -m 644 "$FROM/scripts/vm/cortex@.service" /etc/systemd/system/
id "cx-$NAME" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/cx-$NAME" --shell /usr/sbin/nologin "cx-$NAME"
chmod 700 "/home/cx-$NAME"
sudo -u "cx-$NAME" mkdir -p "/home/cx-$NAME/notes"
PORT=$(node -e '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const n = process.argv[2];
if (c.users[n]) { console.log(c.users[n].port); process.exit(0); }
const used = new Set(Object.values(c.users).map((u) => u.port)); let p = 4751; while (used.has(p)) p++;
c.users[n] = { port: p, label: n }; require("fs").writeFileSync(process.argv[1], JSON.stringify(c, null, 2)); console.log(p);
' "$CFG" "$NAME")
printf 'CORTEX_PORT=%s\nCORTEX_VAULT=/home/cx-%s/notes\n' "$PORT" "$NAME" > "/etc/cortex/users/$NAME.env"
systemctl daemon-reload
systemctl enable --now "cortex@$NAME" >/dev/null
sleep 3
systemctl is-active "cortex@$NAME"
echo "Cortex de $NAME sur le port $PORT. Lien à lui envoyer :"
invite "$NAME"
