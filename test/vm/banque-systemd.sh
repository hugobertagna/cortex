#!/bin/bash
# scripts/vm/banque.sh installé pour de vrai, sous systemd : seulement sur la machine jetable des tests de GitHub
# (.github/workflows/test.yml, job « banque »), jamais sur une vraie VM. Faux Tailscale ; ni Enable Banking, ni banque.
#   sudo bash test/vm/banque-systemd.sh <chemin de node>
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" = runner ] || { echo "seulement sur la machine des tests de GitHub"; exit 1; }
trap 'echo "ÉCHEC ligne $LINENO"; systemctl status cortex-banque --no-pager -l | tail -15; journalctl -u cortex-banque -u cortex-banque-essai --no-pager -n 40' ERR
ok() { echo "ok : $*"; }
# « ! commande » n'arrête jamais un script en set -e : ce qui doit échouer passe par no
no() { if "$@"; then echo "ÉCHEC : ceci aurait dû échouer : $*"; exit 1; fi; }
REPO=$(cd "$(dirname "$0")/../.." && pwd)
[ "$(readlink -f /usr/bin/node)" = "$(readlink -f "$1")" ] || { rm -f /usr/bin/node; install -m 755 "$(readlink -f "$1")" /usr/bin/node; }
printf '#!/bin/sh\necho '"'"'{"Self":{"DNSName":"vm.exemple.ts.net."}}'"'"'\n' > /usr/local/bin/tailscale; chmod 755 /usr/local/bin/tailscale

# la VM d'avant : Cortex dans le dossier de cortex, sa mise à jour lancée de là
useradd -m -s /bin/bash cortex
mkdir -p /srv/depot && cp -r "$REPO/." /srv/depot/ && rm -rf /srv/depot/.git && chown -R root:root /srv/depot
git -C /srv/depot init -q -b develop
git -C /srv/depot add -A
git -C /srv/depot -c user.name=essai -c user.email=essai@exemple.test commit -qm essai
git clone -q --bare /srv/depot /srv/depot.git
sudo -u cortex git -c safe.directory='*' clone -q /srv/depot.git /home/cortex/cortex
install -m 644 "$REPO"/scripts/vm/cortex-update.{service,timer} /etc/systemd/system/
systemctl daemon-reload
sed 's#^REPO=.*#REPO=/srv/depot.git#' "$REPO/scripts/vm/banque.sh" > /root/banque.sh

bash /root/banque.sh
systemctl is-active -q cortex-banque.service cortex-banque.socket
ok "installé et lancé"
systemctl show cortex-update.service -p ExecStart --value | grep -q '/usr/local/lib/cortex/update.sh'
no grep -q /home/cortex <<<"$(systemctl show cortex-update.service -p ExecStart --value)"
ok "la mise à jour ne vient plus du dossier de cortex"
systemd-analyze security cortex-banque.service --no-pager | tail -1

# Cortex parle au service ; un autre utilisateur non
cat > /tmp/ordre.js <<'JS'
const { Bank } = require('/home/cortex/cortex/lib/bank.js');
const b = new Bank({ socket: '/run/cortex-banque/banque.sock' });
const [what, ...a] = process.argv.slice(2);
b[what](...a).then((r) => console.log(JSON.stringify(r)), (e) => { console.log('ERREUR ' + e.code); process.exit(1); });
JS
as() { sudo -u cortex node /tmp/ordre.js "$@"; }
as status | grep -q '"state":"new"'
chmod 755 /home/cortex
sudo -u nobody node -e 'require("net").connect("/run/cortex-banque/banque.sock").on("connect",()=>process.exit(1)).on("error",(e)=>process.exit(e.code==="EACCES"?0:2))'
ok "la socket : cortex oui, un autre non"
as prepare 'un mot de passe d essai' | grep -q 'BEGIN CERTIFICATE'
as status | grep -q '"state":"unlinked"'
[ "$(stat -c '%U %a' /var/lib/cortex-banque)" = "cortex-banque 700" ]
[ "$(stat -c '%U %a' /var/lib/cortex-banque/coffre.json)" = "cortex-banque 600" ]
no sudo -u cortex cat /var/lib/cortex-banque/coffre.json
no grep -q 'PRIVATE KEY\|mot de passe' /var/lib/cortex-banque/coffre.json
PID=$(systemctl show cortex-banque -p MainPID --value)
no sudo -u cortex cat "/proc/$PID/environ"
for d in /opt/cortex-banque /opt/cortex-source /usr/local/lib/cortex /etc/cortex-banque; do no sudo -u cortex touch "$d/x"; done
ok "la clé est créée, chiffrée, hors de portée de cortex"

# relancé, puis une mise à jour sans changement : le même processus, la banque reste ouverte
bash /root/banque.sh >/dev/null
systemctl start cortex-update.service
[ "$(systemctl show cortex-banque -p MainPID --value)" = "$PID" ]
as status | grep -q '"state":"unlinked"'
ok "relancer et mettre à jour ne verrouillent pas"
# un redémarrage : verrouillée jusqu'au mot de passe
systemctl restart cortex-banque.service
as status | grep -q '"state":"locked"'
[ "$(as unlock 'un mauvais mot de passe' || true)" = 'ERREUR password' ]
as status | grep -q '"state":"locked"'
as unlock 'un mot de passe d essai' >/dev/null
as status | grep -q '"state":"unlinked"'
ok "un redémarrage verrouille, le mot de passe rouvre"

# un plantage ne laisse rien de la mémoire : les vidages partent dans un programme, comme avec apport sur Ubuntu. Le
# témoin a LimitCORE=0, que le noyau ignore alors : son secret est bien dans le vidage, sinon l'essai ne prouverait rien
mkdir -m 700 /root/vidages
printf '#!/bin/sh\nexec cat > "/root/vidages/$1"\n' > /root/vidage.sh; chmod 755 /root/vidage.sh
PATTERN=$(sysctl -n kernel.core_pattern)
sysctl -qw 'kernel.core_pattern=|/root/vidage.sh %P'
crash() { # unité -> son vidage, s'il y en a un
  local pid; pid=$(systemctl show "$1" -p MainPID --value)
  kill -SEGV "$pid"
  for _ in $(seq 20); do [ -d "/proc/$pid" ] || break; sleep 0.5; done
  sleep 1; echo "/root/vidages/$pid"
}
systemd-run -q --unit=temoin -p User=cortex -p LimitCORE=0 /usr/bin/node -e 'global.s = Buffer.from("un mot de passe d essai"); setInterval(() => {}, 1e3)'
sleep 2
D=$(crash temoin.service)
grep -aq "un mot de passe d essai" "$D"
D=$(crash cortex-banque.service)
no test -e "$D"
sysctl -qw "kernel.core_pattern=$PATTERN"
no grep -rqs 'PRIVATE KEY\|un mot de passe d essai' /var/crash /var/lib/systemd/coredump /var/lib/cortex-banque
rm -rf /root/vidages
systemctl reset-failed cortex-banque.service 2>/dev/null || true
systemctl start cortex-banque.service
as status | grep -q '"state":"locked"'
ok "un plantage : aucun vidage de la banque (le témoin, lui, a livré son secret)"

# le réseau et le disque vus de la même cage : internet oui (ici github.com), la VM elle-même et ses dossiers non
cat > /opt/cortex-banque-essai.js <<'JS'
const net = require('net'), https = require('https'), fs = require('fs'), cp = require('child_process');
const reach = (host, port) => new Promise((r) => { const c = net.connect({ host, port, timeout: 4000 }); c.on('connect', () => { c.destroy(); r(true); }).on('timeout', () => { c.destroy(); r(false); }).on('error', () => r(false)); });
(async () => {
  const web = await new Promise((r) => https.get('https://github.com', (m) => { m.destroy(); r(m.statusCode); }).on('error', (e) => r(e.code)));
  const out = { web, local: await reach('127.0.0.1', 4747), meta: await reach('169.254.169.254', 80), home: 0, write: 0, run: 0 };
  try { fs.readdirSync('/home/cortex'); out.home = 1; } catch { /* voulu */ }
  try { fs.writeFileSync('/opt/x', ''); out.write = 1; } catch { /* voulu */ }
  out.run = cp.spawnSync('/bin/sh', ['-c', 'true']).status === 0 ? 1 : 0;
  console.log('CAGE ' + JSON.stringify(out));
})();
JS
node -e 'require("net").createServer().listen(4747,"127.0.0.1")' & LOCAL=$!
sed -e 's#^ExecStart=.*#ExecStart=/usr/bin/node /opt/cortex-banque-essai.js#' -e '/^Requires=/d' -e 's/^Restart=.*/Type=oneshot/' -e '/^RestartSec/d' /etc/systemd/system/cortex-banque.service > /etc/systemd/system/cortex-banque-essai.service
systemctl daemon-reload; sleep 1
systemctl start cortex-banque-essai.service; sleep 1
kill $LOCAL
SEEN=$(journalctl -u cortex-banque-essai -o cat --no-pager | grep '^CAGE'); echo "$SEEN"
echo "$SEEN" | grep -qE '"web":(200|301|302),"local":false,"meta":false,"home":0,"write":0,"run":0'
ok "la cage : internet, et rien d'autre"

no bash /root/banque.sh remove
bash /root/banque.sh remove force
no test -e /var/lib/cortex-banque
no test -e /opt/cortex-banque
no id cortex-banque
as status | grep -q '"installed":false'
ok "retiré"
