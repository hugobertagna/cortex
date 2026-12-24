#!/bin/bash
# Mise à jour automatique de Cortex sur le serveur (lancée par cortex-update.timer, toutes les 15 minutes) :
# si la branche suivie a avancé, prend le nouveau code, réinstalle les modules si la liste a changé, redémarre
# Cortex, et revient à la version d'avant s'il ne repart pas. Rien ne se fait tant que Cortex se verrouillerait au
# redémarrage (« Rester ouvert » non choisi) : la lecture des mails s'arrêterait jusqu'à la prochaine connexion.
# Personne n'est coupé : elle attend que plus personne ne parle à Cortex (quiet, plus bas).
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
state() { mkdir -p "$(dirname "$STATE")" && printf '{"at":%s,"result":"%s","from":"%s","to":"%s"%s}\n' "$(date +%s%3N)" "$1" "${OLD:0:7}" "${NEW:0:7}" "${BANKSTATE:+,\"bank\":\"$BANKSTATE\"}" > "$STATE.tmp" && chmod 644 "$STATE.tmp" && mv -f "$STATE.tmp" "$STATE"; }
# ---------- personne n'est coupé ----------
# Le code n'est posé, et Cortex redémarré, qu'au calme : chaque Cortex du serveur le dit par le seul code HTTP de /calme
# (lib/calm.js) : 423 une réponse ou un envoi en cours, 425 quelqu'un parlait il y a moins de trois minutes. Rien de ce
# qu'il écrit n'est lu. Tout autre code (version plus ancienne, Cortex en panne) : rien à attendre.
# Après 45 minutes, trois minutes de silence ne sont plus demandées ; après 2 heures, plus rien : un Cortex détourné qui
# se dirait toujours occupé ne retient pas les mises à jour. L'attente se compte depuis WAIT, que root seul écrit.
WAIT=/var/lib/cortex/update-wait
port_of() { systemctl show "$1" -p Environment --value | tr ' ' '\n' | grep '^CORTEX_PORT=' | tail -1 | cut -d= -f2; }
# les ports de tous les Cortex qui redémarrent ensemble : le propriétaire, puis les autres personnes (add-user.sh)
ports() {
  local p u; p=$(port_of cortex); echo "${p:-4747}"
  for u in $(others); do u=${u#cortex@}; sed -n 's/^CORTEX_PORT=\([0-9]\{2,5\}\)$/\1/p' "/etc/cortex/users/${u%.service}.env" 2>/dev/null; done
}
# 0 : au calme ; 1 : on parlait il y a peu ; 2 : une réponse en cours
talk() {
  local p code t=0
  for p in $(ports); do
    code=$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:$p/calme")
    [ "$code" = 423 ] && return 2
    [ "$code" = 425 ] && t=1
  done
  return $t
}
# attend dix minutes au plus ; le passage suivant de la minuterie reprend, avec la version la plus récente
quiet() {
  local start now t tries=60
  mkdir -p "$(dirname "$WAIT")"
  while :; do
    now=$(date +%s); start=$(cat "$WAIT" 2>/dev/null)
    [[ "$start" =~ ^[0-9]{1,12}$ ]] && [ "$start" -le "$now" ] || { start=$now; echo "$now" > "$WAIT"; }
    talk; t=$?
    [ $t = 0 ] && return 0
    [ $((now - start)) -ge 2700 ] && [ $t = 1 ] && return 0
    [ $((now - start)) -ge 7200 ] && { echo "occupé depuis deux heures : la mise à jour passe quand même"; return 0; }
    tries=$((tries - 1)); [ $tries -gt 0 ] || return 1
    sleep 10
  done
}
OLD=; NEW=; BANKSTATE= # refused : la version de la banque ne tenait pas ; failed : pas posée
# le service de la banque tient : on le demande à systemd, pas à sa socket, que cortex pourrait encombrer
bank_holds() { for i in 1 2 3 4; do sleep 1; systemctl is-active -q cortex-banque.service || return 1; done; }
bank_restart() { systemctl daemon-reload; systemctl stop cortex-banque.service cortex-banque.socket; systemctl start cortex-banque.socket cortex-banque.service; bank_holds; }
# ce script et la banque, pris dans SRC. Un redémarrage verrouille la banque : seulement si ses propres fichiers ont
# changé et que la copie est entière. Une version qui ne tient pas est défaite, et pas reprise avant la suivante (BANK.refused).
root_side() {
  local vm="$SRC/scripts/vm" units=/etc/systemd/system id u changed=
  BANKSTATE=failed
  git -C "$SRC" reset -q --hard "$NEW" || return 1
  cmp -s "$vm/update.sh" "$SELF" || { install -m 755 "$vm/update.sh" "$SELF.new" && mv -f "$SELF.new" "$SELF"; }
  # pas installée (ou retirée). L'unité sans le dossier : coupé au milieu d'un échange, le dossier se repose
  [ -d "$BANK" ] || [ -f "$units/cortex-banque.service" ] || { BANKSTATE=; return 0; }
  id=$(git -C "$SRC" rev-parse HEAD:scripts/vm/banque HEAD:scripts/vm/cortex-banque.service HEAD:scripts/vm/cortex-banque.socket | tr '\n' ' ')
  [ -d "$BANK" ] && [ "$id" = "$(cat "$BANK.refused" 2>/dev/null)" ] && { BANKSTATE=refused; return 0; }
  for u in cortex-banque.service cortex-banque.socket; do cmp -s "$vm/$u" "$units/$u" || changed=1; done
  diff -rq "$vm/banque" "$BANK" >/dev/null 2>&1 || changed=1
  [ -n "$changed" ] || { BANKSTATE=; return 0; }
  # tout est prêt à côté avant de toucher à quoi que ce soit
  rm -rf "$BANK.new" "$BANK.old" "$BANK.units" && mkdir "$BANK.units" || return 1
  for u in cortex-banque.service cortex-banque.socket; do
    [ ! -f "$units/$u" ] || cp "$units/$u" "$BANK.units/" || return 1
    install -m 644 "$vm/$u" "$units/.$u.new" || return 1
  done
  cp -r "$vm/banque" "$BANK.new" && diff -rq "$vm/banque" "$BANK.new" >/dev/null && chmod -R a+rX,go-w "$BANK.new" || { echo "la banque n'a pas pu être copiée (disque plein ?) : rien n'a changé"; rm -rf "$BANK.new"; return 1; }
  [ ! -d "$BANK" ] || mv "$BANK" "$BANK.old"
  mv "$BANK.new" "$BANK"
  for u in cortex-banque.service cortex-banque.socket; do mv -f "$units/.$u.new" "$units/$u"; done
  if bank_restart; then echo "banque mise à jour : verrouillée jusqu'au mot de passe Cortex"; rm -rf "$BANK.old" "$BANK.units" "$BANK.refused"; BANKSTATE=; return 0; fi
  echo "la banque ne tient pas avec cette version : retour à celle d'avant"
  BANKSTATE=refused
  printf '%s' "$id" > "$BANK.refused"
  if [ -d "$BANK.old" ]; then
    rm -rf "$BANK" && mv "$BANK.old" "$BANK"
    for u in cortex-banque.service cortex-banque.socket; do [ ! -f "$BANK.units/$u" ] || mv -f "$BANK.units/$u" "$units/$u"; done
    bank_restart
  fi
  rm -rf "$BANK.units"
  return 1
}
# banque.sh : seulement la partie de root, à la version déjà prise dans SRC
[ "${1:-}" = banque ] && { NEW=$(git -C "$SRC" rev-parse HEAD); root_side; exit $?; }
if [ -n "$SAFE" ]; then
  # root va chercher lui-même la version sur GitHub et pose sa partie, avant tout ce que cortex pourrait retenir
  BRANCH=$(git -C "$SRC" rev-parse --abbrev-ref HEAD)
  git -C "$SRC" fetch -q origin "$BRANCH" || { echo "fetch impossible"; state fetch-failed; exit 0; }
  NEW=$(git -C "$SRC" rev-parse "origin/$BRANCH")
  root_side || echo "la partie de root n'est pas à jour"
else
  BRANCH=$(as git -C "$APP" rev-parse --abbrev-ref HEAD)
fi
as git -C "$APP" fetch -q origin "$BRANCH" || { echo "fetch impossible"; state fetch-failed; exit 0; }
OLD=$(as git -C "$APP" rev-parse HEAD)
[ -n "$SAFE" ] || NEW=$(as git -C "$APP" rev-parse "origin/$BRANCH")
[ "$OLD" = "$NEW" ] && { rm -f "$WAIT"; state ok; exit 0; }
if [ -z "$DATA" ] || [ ! -f "$DATA/master-key.keep" ]; then
  echo "nouvelle version $NEW en attente : Cortex se verrouillerait au redémarrage (choisir « Rester ouvert »)"
  state waiting
  exit 0
fi
# les autres personnes du serveur (add-user.sh) et l'aiguillage : le même code, redémarrés ensemble
others() { systemctl list-units --type=service --state=active --plain --no-legend 'cortex@*' 'cortex-hub.service' | awk '{print $1}'; }
# avant de toucher au moindre fichier : l'ancien Cortex servirait sinon les nouvelles pages
quiet || { echo "nouvelle version $NEW prête : quelqu'un parle à Cortex, elle attend"; state talking; exit 0; }
echo "mise à jour $OLD -> $NEW"
as git -C "$APP" reset -q --hard "$NEW"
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
# une question posée pendant l'installation des modules : sa réponse finit d'abord (deux minutes au plus)
for i in $(seq 1 24); do talk; [ $? = 2 ] || break; sleep 5; done
rm -f "$WAIT"
systemctl restart cortex $(others)
# le port de Cortex (4750 derrière l'aiguillage, 4747 sinon)
PORT=$(port_of cortex)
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
