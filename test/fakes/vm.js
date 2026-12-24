// Une fausse VM : les scripts de scripts/vm lancés pour de vrai par bash dans un faux disque (chemins remplacés dans une
// copie, systemctl, sudo, curl, date… simulés, faux dépôt à la place de GitHub). Pour test_bank_vm et test_update_calm.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const [repo, scratch] = require('../env').args;

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
const VM = path.join(repo, 'scripts', 'vm');
const read = (f) => fs.readFileSync(f, 'utf8');
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=essai', '-c', 'user.email=essai@exemple.test', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ---------- un faux disque de VM ----------
let n = 0;
// edit(fichier, texte) : un script changé pour l'essai
function machine({ edit = (f, t) => t } = {}) {
  const root = path.join(scratch, 'vm' + ++n).replace(/\\/g, '/');
  const at = (p) => root + p;
  for (const d of ['/bin', '/etc/systemd/system', '/home/cortex/.cortex/data/v', '/opt', '/run/cortex-banque', '/var/lib', '/usr/local/lib', '/work', '/state']) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at('/home/cortex/.cortex/data/v/master-key.keep'), 'x');
  // « GitHub » : les scripts d'ici, un server.js, un lib/bank.js
  git(root + '/work', 'init', '-q', '-b', 'develop');
  fs.mkdirSync(at('/work/scripts/vm'), { recursive: true });
  const put = (rel, text) => { fs.mkdirSync(path.dirname(at('/work/' + rel)), { recursive: true }); fs.writeFileSync(at('/work/' + rel), text); };
  // les chemins de la VM, remplacés dans chaque script : rien n'est écrit hors du dossier d'essai
  const local = (text) => text.replace(/(?<![\w.}$])\/(home\/cortex|opt\/|etc\/|run\/cortex|var\/|usr\/local\/)/g, root + '/$1').replace('https://github.com/hugobertagna/cortex.git', root + '/github.git');
  for (const f of fs.readdirSync(VM)) if (/\.(sh|service|socket|timer)$/.test(f)) put('scripts/vm/' + f, /\.sh$/.test(f) ? edit(f, local(read(path.join(VM, f))).replace(/\r\n/g, '\n')) : read(path.join(VM, f)));
  for (const f of fs.readdirSync(path.join(VM, 'banque'))) put('scripts/vm/banque/' + f, read(path.join(VM, 'banque', f)));
  put('server.js', '// 1\n');
  put('lib/bank.js', '// 1\n');
  put('package-lock.json', '{}\n');
  const push = (text) => { git(at('/work'), 'add', '-A'); git(at('/work'), 'commit', '-qm', text); git(at('/work'), 'push', '-q', root + '/github.git', 'develop'); return git(at('/work'), 'rev-parse', 'HEAD'); };
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', at('/github.git')]);
  push('un');
  execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '-q', at('/github.git'), at('/home/cortex/cortex')]);
  // les commandes de la VM : notées dans log ; sudo lance vraiment, systemctl répond ce qu'il faut
  const stub = (name, text) => fs.writeFileSync(at('/bin/' + name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
  const log = at('/state/log');
  stub('systemctl', `echo "systemctl $*" >> "${log}"
case "$*" in "is-active -q cortex-banque.service") [ ! -f "${at('/state/bank-down')}" ]; exit ;; esac
case "$*" in *list-units*) cat "${at('/state/units')}" 2>/dev/null ;; *cortex-hub.service*) ;; "show cortex-update"*) echo inactive ;; "show cortex "*) echo CORTEX_PORT=4750 ;; esac
exit 0`);
  stub('sudo', `[ "$1" = -l ] && { cat "${at('/state/sudo')}" 2>/dev/null || echo "User cortex is not allowed to run sudo on vm."; exit 0; }
echo "sudo $*" >> "${log}"; [ "$1" = -u ] && shift 2; "$@"; code=$?
[ ! -f "${at('/state/live')}" ] || bash "${at('/state/live')}"; exit $code`); // live : un programme de cortex qui réécrit son dossier sans arrêt
  // ce que chaque Cortex répond à /calme : une ligne « port code » par réponse dans state/calme, la dernière reste
  stub('curl', `case "$*" in */calme) port=$(echo "$*" | sed 's/.*:\\([0-9]*\\)\\/calme$/\\1/'); echo "calme $port" >> "${log}"
f="${at('/state/calme')}-$port"; [ -f "$f" ] || { echo -n 404; exit; }; head -1 "$f" | tr -d '\\n'; [ "$(wc -l < "$f")" -lt 2 ] || sed -i 1d "$f"; exit ;; esac
echo -n 401`);
  stub('npm', `echo "npm $*" >> "${log}"`);
  // l'heure de la VM : state/clock, que sleep avance ; sans elle, la vraie
  stub('sleep', `f="${at('/state/clock')}"; [ ! -f "$f" ] || echo $(($(cat "$f") + $1)) > "$f"`);
  stub('date', `f="${at('/state/clock')}"; [ -f "$f" ] || exec /usr/bin/date "$@"; case "$1" in +%s) cat "$f" ;; *) echo "$(cat "$f")000" ;; esac`);
  stub('id', 'case "$*" in "-u") echo 0 ;; "-nG cortex") cat "' + at('/state/groups') + '" ;; "-u cortex-banque") [ -f "' + at('/state/user') + '" ] ;; esac');
  stub('useradd', `echo "useradd $*" >> "${log}"; touch "${at('/state/user')}"`);
  stub('userdel', `echo "userdel $*" >> "${log}"; rm -f "${at('/state/user')}"`);
  stub('chown', `echo "chown $*" >> "${log}"`);
  stub('tailscale', `cat "${at('/state/tailscale')}"`);
  stub('node', `exec "${process.execPath.replace(/\\/g, '/')}" "$@"`);
  stub('cp', `[ -f "${at('/state/full')}" ] && case "$*" in *cortex-banque.new*) exit 1 ;; esac; exec /usr/bin/cp "$@"`); // disque plein
  fs.writeFileSync(at('/state/groups'), 'cortex\n');
  fs.writeFileSync(at('/state/tailscale'), JSON.stringify({ Self: { DNSName: 'vm.exemple.ts.net.' } }));
  const run = (script, ...args) => {
    fs.writeFileSync(log, '');
    const r = spawnSync(bash, ['-c', 'export PATH="$(cd "$1" && pwd):$PATH"; shift; exec bash "$@"', '-', at('/bin'), script, ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false' } });
    return { code: r.status, out: r.stdout + r.stderr, log: read(log) };
  };
  return {
    at, put, push, run,
    install: (...a) => run(at('/work/scripts/vm/banque.sh'), ...a),
    // la mise à jour, comme systemd la lance : par le fichier que nomme le service, ajout de banque.sh compris
    update: () => { const over = at('/etc/systemd/system/cortex-update.service.d/banque.conf'); return run(fs.existsSync(over) ? /ExecStart=\/bin\/bash (.+)/.exec(read(over))[1] : at('/home/cortex/cortex/scripts/vm/update.sh')); },
    state: () => JSON.parse(read(at('/var/lib/cortex/update.json'))),
    has: (p) => fs.existsSync(at(p)),
    read: (p) => read(at(p)),
    set: (f, text) => (text === null ? fs.rmSync(at('/state/' + f), { force: true }) : fs.writeFileSync(at('/state/' + f), text)),
  };
}

module.exports = { machine, bash, VM, read, git };
