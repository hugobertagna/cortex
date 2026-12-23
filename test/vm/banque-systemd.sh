#!/bin/bash
# scripts/vm/banque.sh installé pour de vrai, sous systemd : seulement sur la machine jetable des tests de GitHub
# (.github/workflows/test.yml, job « banque »), jamais sur une vraie VM. Faux Tailscale ; ni Enable Banking, ni banque.
#   sudo bash test/vm/banque-systemd.sh <chemin de node>
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" = runner ] || { echo "seulement sur la machine des tests de GitHub"; exit 1; }
trap 'echo "ÉCHEC ligne $LINENO"; systemctl status cortex-banque --no-pager -l | tail -15; journalctl -u cortex-banque -u cortex-banque-essai --no-pager -n 40' ERR
ok() { echo "ok : $*"; }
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
! systemctl show cortex-update.service -p ExecStart --value | grep -q /home/cortex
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
! sudo -u cortex cat /var/lib/cortex-banque/coffre.json 2>/dev/null
! grep -q 'PRIVATE KEY\|mot de passe' /var/lib/cortex-banque/coffre.json
PID=$(systemctl show cortex-banque -p MainPID --value)
! sudo -u cortex cat "/proc/$PID/environ" 2>/dev/null
! sudo -u cortex touch /opt/cortex-banque/x /opt/cortex-source/x /usr/local/lib/cortex/x /etc/cortex-banque/x 2>/dev/null
grep -q '^Max core file size *0 *0' "/proc/$PID/limits"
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
as unlock 'un mauvais mot de passe' | grep -q 'ERREUR password' || [ "${PIPESTATUS[0]}" = 1 ]
as status | grep -q '"state":"locked"'
as unlock 'un mot de passe d essai' >/dev/null
as status | grep -q '"state":"unlinked"'
ok "un redémarrage verrouille, le mot de passe rouvre"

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

! bash /root/banque.sh remove 2>/dev/null
bash /root/banque.sh remove force
[ ! -e /var/lib/cortex-banque ] && [ ! -e /opt/cortex-banque ] && ! id cortex-banque 2>/dev/null
as status | grep -q '"installed":false'
ok "retiré"
