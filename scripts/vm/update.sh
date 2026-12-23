#!/bin/bash
# Mise à jour automatique de Cortex sur le serveur (lancée par cortex-update.timer, toutes les 15 minutes) :
# si la branche suivie a avancé, prend le nouveau code, réinstalle les modules si la liste a changé, redémarre
# Cortex, et revient à la version d'avant s'il ne repart pas. Rien ne se fait tant que Cortex se verrouillerait au
# redémarrage (« Rester ouvert » non choisi) : la lecture des mails s'arrêterait jusqu'à la prochaine connexion.
set -u
APP=/home/cortex/cortex
DATA=$(ls -d /home/cortex/.cortex/data/*/ 2>/dev/null | head -1)
as() { sudo -u cortex "$@"; }
# le résultat de chaque passage, lu par le carnet de santé de Cortex (lib/health.js readUpdate)
STATE=/var/lib/cortex/update.json
state() { mkdir -p "$(dirname "$STATE")" && printf '{"at":%s,"result":"%s","from":"%s","to":"%s"}\n' "$(date +%s%3N)" "$1" "${OLD:0:7}" "${NEW:0:7}" > "$STATE.tmp" && chmod 644 "$STATE.tmp" && mv -f "$STATE.tmp" "$STATE"; }
OLD=; NEW=
BRANCH=$(as git -C "$APP" rev-parse --abbrev-ref HEAD)
as git -C "$APP" fetch -q origin "$BRANCH" || { echo "fetch impossible"; state fetch-failed; exit 0; }
OLD=$(as git -C "$APP" rev-parse HEAD)
NEW=$(as git -C "$APP" rev-parse "origin/$BRANCH")
[ "$OLD" = "$NEW" ] && { state ok; exit 0; }
if [ -z "$DATA" ] || [ ! -f "$DATA/master-key.keep" ]; then
  echo "nouvelle version $NEW en attente : Cortex se verrouillerait au redémarrage (choisir « Rester ouvert »)"
  state waiting
  exit 0
fi
echo "mise à jour $OLD -> $NEW"
as git -C "$APP" reset -q --hard "$NEW"
[ -f /etc/cortex/hub.json ] && chmod -R a+rX "$APP"
if ! as git -C "$APP" diff --quiet "$OLD" "$NEW" -- package-lock.json; then
  as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null" || { echo "npm ci a échoué : retour à $OLD"; as git -C "$APP" reset -q --hard "$OLD"; as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null"; state rollback; exit 1; }
fi
# les services ont changé : réinstallés (ceux que setup.sh installe tels quels)
for u in cortex cortex-display cortex-chrome cortex-vnc cortex-onedrive cortex-update cortex-hub cortex@; do
  for ext in service timer; do
    f="$APP/scripts/vm/$u.$ext"
    [ -f "$f" ] && ! cmp -s "$f" "/etc/systemd/system/$u.$ext" && install -m 644 "$f" /etc/systemd/system/ && RELOAD=1
  done
done
[ -n "${RELOAD:-}" ] && systemctl daemon-reload
# les autres personnes du serveur (add-user.sh) et l'aiguillage : le même code
others() { systemctl list-units --type=service --state=active --plain --no-legend 'cortex@*' 'cortex-hub.service' | awk '{print $1}'; }
systemctl restart cortex $(others)
# le port de Cortex (4750 derrière l'aiguillage, 4747 sinon)
PORT=$(systemctl show cortex -p Environment --value | tr ' ' '\n' | grep '^CORTEX_PORT=' | tail -1 | cut -d= -f2)
for i in $(seq 1 20); do
  sleep 3
  # Cortex répond (n'importe quel code HTTP) : la porte d'entrée refuse une page sans le secret local (401), mais
  # c'est bien la nouvelle version qui répond. 000 = rien n'écoute encore.
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 3 "http://127.0.0.1:${PORT:-4747}/login.html")
  [ "$CODE" != 000 ] && [ "${CODE:0:1}" != 5 ] && systemctl is-active -q cortex && { echo "Cortex reparti en $NEW (HTTP $CODE)"; OLD=$NEW; state ok; exit 0; }
done
echo "Cortex ne repart pas en $NEW : retour à $OLD"
as git -C "$APP" reset -q --hard "$OLD"
as git -C "$APP" diff --quiet "$OLD" "$NEW" -- package-lock.json || as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null"
systemctl restart cortex $(others)
state rollback
exit 1
