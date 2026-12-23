#!/bin/bash
# Mise à jour automatique de Cortex sur le serveur (lancée par cortex-update.timer, toutes les 15 minutes) :
# si la branche suivie a avancé, prend le nouveau code, réinstalle les modules si la liste a changé, redémarre
# Cortex, et revient à la version d'avant s'il ne repart pas. Rien ne se fait tant que Cortex se verrouillerait au
# redémarrage (« Rester ouvert » non choisi) : la lecture des mails s'arrêterait jusqu'à la prochaine connexion.
set -u
APP=/home/cortex/cortex
# La banque installée (scripts/vm/banque.sh, docs/banque/SECURITE.md) : ce script est alors lancé depuis SELF, et tout ce
# que root installe vient de SRC, une copie du dépôt que root seul écrit, jamais du dossier de cortex. Sans SRC, rien ne change.
SRC=/opt/cortex-source
BANK=/opt/cortex-banque
SELF=/usr/local/lib/cortex/update.sh
SAFE=; FROM="$APP"
[ -d "$SRC/.git" ] && { SAFE=1; FROM="$SRC"; umask 022; cd /; }
DATA=$(ls -d /home/cortex/.cortex/data/*/ 2>/dev/null | head -1)
as() { sudo -u cortex "$@"; }
# le résultat de chaque passage, lu par le carnet de santé de Cortex (lib/health.js readUpdate)
STATE=/var/lib/cortex/update.json
state() { mkdir -p "$(dirname "$STATE")" && printf '{"at":%s,"result":"%s","from":"%s","to":"%s"}\n' "$(date +%s%3N)" "$1" "${OLD:0:7}" "${NEW:0:7}" > "$STATE.tmp" && chmod 644 "$STATE.tmp" && mv -f "$STATE.tmp" "$STATE"; }
OLD=; NEW=
# le service de la banque répond (à root, par sa socket)
bank_answers() { for i in 1 2 3 4 5; do sleep 1; node -e 'const c=require("net").connect("/run/cortex-banque/banque.sock",()=>c.write("{\"order\":\"status\"}\n"));let s="";c.on("data",(d)=>{s+=d}).on("close",()=>process.exit(/"ok":true/.test(s)?0:1)).on("error",()=>process.exit(1));setTimeout(()=>process.exit(1),5000)' && return 0; done; return 1; }
bank_restart() { systemctl daemon-reload; systemctl stop cortex-banque.service cortex-banque.socket; systemctl start cortex-banque.socket cortex-banque.service; bank_answers; }
bank_put() { rm -rf "$BANK.new" && cp -r "$1" "$BANK.new" && chmod -R a+rX,go-w "$BANK.new"; }
# ce script et la banque, pris dans SRC. Un redémarrage verrouille la banque : seulement si ses propres fichiers ont
# changé. Une version qui ne répond pas est défaite, et pas réessayée avant la suivante (BANK.refused).
root_side() {
  [ -n "$SAFE" ] || return 0
  local vm="$SRC/scripts/vm" id u changed=
  git -C "$SRC" reset -q --hard "$NEW" || return 1
  cmp -s "$vm/update.sh" "$SELF" || { install -m 755 "$vm/update.sh" "$SELF.new" && mv -f "$SELF.new" "$SELF"; }
  [ -d "$BANK" ] || return 0
  id=$(git -C "$SRC" rev-parse HEAD:scripts/vm/banque HEAD:scripts/vm/cortex-banque.service HEAD:scripts/vm/cortex-banque.socket | tr '\n' ' ')
  [ "$id" = "$(cat "$BANK.refused" 2>/dev/null)" ] && return 0
  for u in cortex-banque.service cortex-banque.socket; do cmp -s "$vm/$u" "/etc/systemd/system/$u" || changed=1; done
  diff -rq "$vm/banque" "$BANK" >/dev/null || changed=1
  [ -n "$changed" ] || return 0
  rm -rf "$BANK.old" && mkdir "$BANK.old" && cp -r "$BANK" "$BANK.old/code"
  for u in cortex-banque.service cortex-banque.socket; do [ ! -f "/etc/systemd/system/$u" ] || cp "/etc/systemd/system/$u" "$BANK.old/"; done
  bank_put "$vm/banque" && rm -rf "$BANK" && mv "$BANK.new" "$BANK"
  install -m 644 "$vm/cortex-banque.service" "$vm/cortex-banque.socket" /etc/systemd/system/
  if bank_restart; then echo "banque mise à jour : verrouillée jusqu'au mot de passe Cortex"; rm -rf "$BANK.old" "$BANK.refused"; return 0; fi
  echo "la banque ne répond pas avec cette version : retour à celle d'avant"
  printf '%s' "$id" > "$BANK.refused"
  bank_put "$BANK.old/code" && rm -rf "$BANK" && mv "$BANK.new" "$BANK"
  for u in cortex-banque.service cortex-banque.socket; do [ ! -f "$BANK.old/$u" ] || install -m 644 "$BANK.old/$u" /etc/systemd/system/; done
  rm -rf "$BANK.old"
  bank_restart
  return 1
}
# banque.sh : seulement la partie de root, à la version déjà prise dans SRC
[ "${1:-}" = banque ] && { NEW=$(git -C "$SRC" rev-parse HEAD); root_side; exit $?; }
if [ -n "$SAFE" ]; then
  # root va chercher lui-même la version sur GitHub, avant cortex
  BRANCH=$(git -C "$SRC" rev-parse --abbrev-ref HEAD)
  git -C "$SRC" fetch -q origin "$BRANCH" || { echo "fetch impossible"; state fetch-failed; exit 0; }
else
  BRANCH=$(as git -C "$APP" rev-parse --abbrev-ref HEAD)
fi
as git -C "$APP" fetch -q origin "$BRANCH" || { echo "fetch impossible"; state fetch-failed; exit 0; }
OLD=$(as git -C "$APP" rev-parse HEAD)
if [ -n "$SAFE" ]; then NEW=$(git -C "$SRC" rev-parse "origin/$BRANCH"); else NEW=$(as git -C "$APP" rev-parse "origin/$BRANCH"); fi
[ "$OLD" = "$NEW" ] && { root_side; state ok; exit 0; }
if [ -z "$DATA" ] || [ ! -f "$DATA/master-key.keep" ]; then
  echo "nouvelle version $NEW en attente : Cortex se verrouillerait au redémarrage (choisir « Rester ouvert »)"
  state waiting
  exit 0
fi
echo "mise à jour $OLD -> $NEW"
as git -C "$APP" reset -q --hard "$NEW"
[ -n "$SAFE" ] && git -C "$SRC" reset -q --hard "$NEW"
[ -f /etc/cortex/hub.json ] && { if [ -n "$SAFE" ]; then as chmod -R a+rX "$APP"; else chmod -R a+rX "$APP"; fi; }
if ! as git -C "$APP" diff --quiet "$OLD" "$NEW" -- package-lock.json; then
  as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null" || { echo "npm ci a échoué : retour à $OLD"; as git -C "$APP" reset -q --hard "$OLD"; as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null"; state rollback; exit 1; }
fi
# les services ont changé : réinstallés (ceux que setup.sh installe tels quels)
for u in cortex cortex-display cortex-chrome cortex-vnc cortex-onedrive cortex-update cortex-hub cortex@; do
  for ext in service timer; do
    f="$FROM/scripts/vm/$u.$ext"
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
  [ "$CODE" != 000 ] && [ "${CODE:0:1}" != 5 ] && systemctl is-active -q cortex && { echo "Cortex reparti en $NEW (HTTP $CODE)"; OLD=$NEW; root_side; state ok; exit 0; }
done
echo "Cortex ne repart pas en $NEW : retour à $OLD"
as git -C "$APP" reset -q --hard "$OLD"
as git -C "$APP" diff --quiet "$OLD" "$NEW" -- package-lock.json || as bash -c "cd $APP && npm ci --omit=dev --no-audit --no-fund >/dev/null"
systemctl restart cortex $(others)
state rollback
exit 1
