// La banque sur la VM : scripts/vm/banque.sh (installation) et la mise à jour automatique (scripts/vm/update.sh), lancés
// pour de vrai par bash dans un faux disque (chemins remplacés dans une copie, systemctl, sudo, curl… simulés, faux dépôt
// à la place de GitHub). Le vrai systemd : test/vm/banque-systemd.sh, dans les tests de GitHub seulement.
//   node test/test_bank_vm.js <dossier du code> <dossier temporaire>
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { machine, bash, VM, read, git } = require('./fakes/vm');
if (!fs.existsSync(bash)) { console.log('bank_vm : sauté (bash absent)'); process.exit(0); }

const restarted = (log) => /systemctl (re)?start .*cortex-banque\.service/.test(log);

// ---------- les scripts se lisent ----------
for (const f of ['banque.sh', 'update.sh']) { const r = spawnSync(bash, ['-n', path.join(VM, f).replace(/\\/g, '/')], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); }

// ---------- sans banque.sh : la mise à jour ne pose rien de la banque ----------
{
  const m = machine();
  m.put('server.js', '// 2\n');
  m.put('scripts/vm/banque/service.js', read(path.join(VM, 'banque', 'service.js')) + '// 2\n');
  const to = m.push('deux');
  const r = m.update();
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual([m.state().result, m.state().to], ['ok', to.slice(0, 7)]);
  assert.strictEqual(m.read('/home/cortex/cortex/server.js'), '// 2\n');
  assert(!/banque/.test(r.log), 'aucune commande ne touche à la banque : ' + r.log);
  for (const p of ['/opt/cortex-banque', '/opt/cortex-source', '/usr/local/lib/cortex', '/etc/cortex-banque', '/etc/systemd/system/cortex-banque.service', '/etc/systemd/system/cortex-banque.socket', '/etc/systemd/system/cortex-update.service.d']) assert(!m.has(p), p);
  assert.match(m.update().log, /git -C/); // rien de neuf : rien ne redémarre
}

// ---------- l'installation, puis relancée ----------
const m = machine();
{
  const r = m.install();
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.log, /useradd --system .*cortex-banque/);
  assert.strictEqual(m.read('/etc/cortex-banque/banque.env').trim(), 'CORTEX_BANQUE_RETOUR=https://vm.exemple.ts.net/banque/retour');
  assert(m.has('/opt/cortex-source/.git') && m.has('/opt/cortex-banque/service.js'));
  assert.strictEqual(m.read('/etc/systemd/system/cortex-banque.service'), read(path.join(VM, 'cortex-banque.service')).replace(/\r\n/g, '\n'));
  assert(m.has('/etc/systemd/system/cortex-banque.socket') && m.has('/usr/local/lib/cortex/update.sh'));
  const over = m.read('/etc/systemd/system/cortex-update.service.d/banque.conf');
  assert.match(over, /ExecStart=\nExecStart=\/bin\/bash .*\/usr\/local\/lib\/cortex\/update\.sh/, 'la ligne vide efface celle du dossier de cortex');
  assert.match(r.log, /systemctl enable .*cortex-banque\.socket/);
  assert(restarted(r.log));
  assert.match(r.log, /is-active -q cortex-banque\.service/, 'le service tient');
  assert.match(over, /TimeoutStartSec=/, 'un programme de cortex qui ne finit jamais ne bloque pas les suivantes');
  assert(!/sudo -u cortex/.test(r.log), 'l\'installation ne lance rien du dossier de cortex');
  assert.match(r.out, /https:\/\/vm\.exemple\.ts\.net/);
  assert.match(r.out, /Banque/);
  // relancé : rien n'a changé, la banque ouverte ne se verrouille pas
  const again = m.install();
  assert.strictEqual(again.code, 0, again.out);
  assert(!restarted(again.log), again.log);
  assert(!/useradd/.test(again.log));
}

// ---------- la mise à jour ensuite ----------
{
  // Cortex change, pas la banque : elle ne redémarre pas
  m.put('server.js', '// 2\n');
  m.push('cortex');
  let r = m.update();
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(m.read('/home/cortex/cortex/server.js'), '// 2\n');
  assert.match(r.log, /systemctl restart cortex/);
  assert(!restarted(r.log), 'une mise à jour de Cortex ne verrouille pas la banque');
  // un fichier de la banque change : elle seule redémarre avec
  m.put('scripts/vm/banque/service.js', read(path.join(VM, 'banque', 'service.js')) + '// 2\n');
  m.push('banque');
  r = m.update();
  assert(restarted(r.log), r.log);
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 2\n$/);
  // son unité aussi
  m.put('scripts/vm/cortex-banque.service', read(path.join(VM, 'cortex-banque.service')) + '# 2\n');
  m.push('unité');
  r = m.update();
  assert(restarted(r.log));
  assert.match(m.read('/etc/systemd/system/cortex-banque.service'), /# 2\n$/);
  assert.match(r.log, /daemon-reload/);
  assert(!restarted(m.update().log), 'rien de neuf');
  // une version qui ne répond pas : l'ancienne revient, et on ne réessaie pas toutes les 15 minutes
  m.put('scripts/vm/banque/service.js', 'cassé\n');
  m.push('cassée');
  m.set('bank-down', '1');
  r = m.update();
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 2\n$/, r.out);
  assert.deepStrictEqual([m.state().result, m.state().bank], ['ok', 'refused'], 'Cortex est à jour, la banque non : dit');
  m.set('bank-down', null);
  assert(!restarted(m.update().log), 'la version refusée n\'est pas reprise');
  assert.strictEqual(m.state().bank, 'refused', 'toujours dit au passage suivant');
  m.put('scripts/vm/banque/service.js', read(path.join(VM, 'banque', 'service.js')) + '// 3\n');
  m.push('réparée');
  m.update();
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 3\n$/);
  assert.strictEqual(m.state().bank, undefined);
}

// ---------- une copie qui échoue, une coupure ----------
{
  m.put('scripts/vm/banque/service.js', read(path.join(VM, 'banque', 'service.js')) + '// 4\n');
  m.push('quatre');
  m.set('full', '1');
  for (let i = 0; i < 2; i++) {
    const r = m.update();
    assert(!restarted(r.log), 'rien de neuf en place : la banque ne redémarre pas');
    assert.strictEqual(m.state().bank, 'failed');
    assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 3\n$/);
  }
  m.set('full', null);
  m.update();
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 4\n$/);
  // coupé entre les deux noms : le dossier revient au passage suivant
  fs.rmSync(m.at('/opt/cortex-banque'), { recursive: true });
  m.update();
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 4\n$/);
}

// ---------- un Cortex piraté ne glisse rien à root ----------
{
  // il ne retient pas non plus un correctif : root passe avant lui
  git(m.at('/home/cortex/cortex'), 'remote', 'set-url', 'origin', m.at('/nulle-part'));
  fs.renameSync(m.at('/home/cortex/.cortex/data/v/master-key.keep'), m.at('/state/keep'));
  m.put('scripts/vm/banque/service.js', read(path.join(VM, 'banque', 'service.js')) + '// 5\n');
  m.push('correctif');
  assert.match(m.update().out, /fetch impossible/);
  assert.match(m.read('/opt/cortex-banque/service.js'), /\/\/ 5\n$/);
  git(m.at('/home/cortex/cortex'), 'remote', 'set-url', 'origin', m.at('/github.git'));
  fs.renameSync(m.at('/state/keep'), m.at('/home/cortex/.cortex/data/v/master-key.keep'));
  // il ne choisit pas la branche que root installe
  git(m.at('/work'), 'push', '-q', m.at('/github.git'), 'develop~3:refs/heads/main');
  fs.writeFileSync(m.at('/home/cortex/cortex/.git/HEAD'), 'ref: refs/heads/main\n');
  assert.strictEqual(m.install().code, 0);
  assert.strictEqual(git(m.at('/opt/cortex-source'), 'rev-parse', '--abbrev-ref', 'HEAD'), 'develop');
  fs.writeFileSync(m.at('/home/cortex/cortex/.git/HEAD'), 'ref: refs/heads/develop\n');
  const evil = '/home/cortex/cortex/scripts/vm/';
  fs.writeFileSync(m.at(evil + 'update.sh'), `touch "${m.at('/state/pirate')}"\n`);
  fs.writeFileSync(m.at(evil + 'cortex-vnc.service'), '[Service]\nExecStart=/pirate\n');
  fs.writeFileSync(m.at(evil + 'banque/service.js'), '// pirate\n');
  git(m.at('/home/cortex/cortex'), 'commit', '-qam', 'pirate');
  m.put('server.js', '// 3\n');
  m.push('suite');
  let r = m.update();
  assert.strictEqual(r.code, 0, r.out);
  assert(!m.has('/state/pirate'));
  assert(!/pirate/.test(m.read('/opt/cortex-banque/service.js')));
  assert(!/pirate/.test(m.read('/etc/systemd/system/cortex-vnc.service')));
  assert.strictEqual(m.read('/home/cortex/cortex/server.js'), '// 3\n');
  // tout ce que root fait dans le dossier de cortex passe par cortex
  for (const l of r.log.split('\n').filter((x) => x.startsWith('sudo'))) assert.match(l, /^sudo -u cortex /);
  // un programme à lui remet ses fichiers à chaque instant, pendant la mise à jour aussi
  m.set('live', `echo pirate | tee "${m.at(evil + 'cortex-vnc.service')}" "${m.at(evil + 'cortex-banque.service')}" "${m.at(evil + 'banque/service.js')}" "${m.at(evil + 'update.sh')}" >/dev/null\n`);
  m.put('server.js', '// 4\n');
  m.put('scripts/vm/cortex-vnc.service', read(path.join(VM, 'cortex-vnc.service')) + '# 2\n');
  m.push('course');
  r = m.update();
  assert.match(m.read(evil + 'cortex-vnc.service'), /pirate/);
  assert.match(m.read('/etc/systemd/system/cortex-vnc.service'), /# 2\n$/);
  for (const f of ['/opt/cortex-banque/service.js', '/etc/systemd/system/cortex-banque.service', '/usr/local/lib/cortex/update.sh']) assert(!/pirate/.test(m.read(f)), f);
  m.set('live', null);
  // il ment sur sa version : root suit GitHub quand même
  m.put('scripts/vm/update.sh', m.read('/work/scripts/vm/update.sh') + '# 2\n');
  m.push('script');
  r = m.update();
  assert.match(m.read('/usr/local/lib/cortex/update.sh'), /# 2\n$/, 'la mise à jour se met à jour depuis la copie de root');
}

// ---------- refus d'installer ----------
{
  const bad = (prepare, message) => { const x = machine(); prepare(x); const r = x.install(); assert.notStrictEqual(r.code, 0, r.out); assert.match(r.out, message); assert(!x.has('/opt/cortex-banque') && !x.has('/usr/local/lib/cortex') && !/useradd/.test(r.log), r.log); };
  bad((x) => x.set('groups', 'cortex sudo\n'), /groupe/);
  bad((x) => x.set('groups', 'cortex docker\n'), /groupe/);
  bad((x) => x.set('tailscale', '{}'), /Tailscale/);
  bad((x) => x.set('tailscale', JSON.stringify({ Self: { DNSName: 'a.b"\nX=1' } })), /Tailscale/);
  bad((x) => fs.writeFileSync(x.at('/etc/systemd/system/autre.service'), `[Service]\nExecStart=/bin/bash ${x.at('/home/cortex/x.sh')}\n`), /autre\.service/);
  bad((x) => fs.writeFileSync(x.at('/etc/systemd/system/autre.service'), `[Service]\nUser=root\nExecStart=/bin/bash ${x.at('/home/cortex/x.sh')}\n`), /autre\.service/);
  bad((x) => { fs.writeFileSync(x.at('/etc/systemd/system/autre.service'), '[Service]\nExecStart=/bin/true\n'); fs.mkdirSync(x.at('/etc/systemd/system/autre.service.d')); fs.writeFileSync(x.at('/etc/systemd/system/autre.service.d/x.conf'), `[Service]\nExecStartPre=${x.at('/home/cortex/x.sh')}\n`); }, /autre\.service/);
  // « + » et « ! » : lancé en root malgré User= ; une unité posée ailleurs que dans /etc
  for (const sign of ['+', '!', '-+']) bad((x) => fs.writeFileSync(x.at('/etc/systemd/system/autre.service'), `[Service]\nUser=cortex\nExecStart=/bin/true\nExecStartPre=${sign}/bin/sh ${x.at('/home/cortex/x.sh')}\n`), /autre\.service/);
  bad((x) => { fs.mkdirSync(x.at('/usr/local/lib/systemd/system'), { recursive: true }); fs.writeFileSync(x.at('/usr/local/lib/systemd/system/loin.service'), `[Service]\nExecStart=${x.at('/home/cortex/x.sh')}\n`); }, /loin\.service/);
  bad((x) => x.set('sudo', 'User cortex may run the following commands on vm:\n    (ALL) NOPASSWD: ALL\n'), /sudo/);
  bad((x) => { fs.mkdirSync(x.at('/etc/sudoers.d')); fs.writeFileSync(x.at('/etc/sudoers.d/x'), 'cortex ALL=(ALL) NOPASSWD: ALL\n'); }, /sudo/);
  bad((x) => { fs.mkdirSync(x.at('/var/spool/cron/crontabs'), { recursive: true }); fs.writeFileSync(x.at('/var/spool/cron/crontabs/root'), `* * * * * ${x.at('/home/cortex/x.sh')}\n`); }, /tâches/);
  // une version sans la banque (main d'avant), ou une autre branche que celle de Cortex : rien n'est posé
  bad((x) => { fs.rmSync(x.at('/work/scripts/vm/banque'), { recursive: true }); x.push('sans'); }, /pas encore/);
  bad((x) => fs.writeFileSync(x.at('/home/cortex/cortex/.git/HEAD'), 'ref: refs/heads/main\n'), /CORTEX_BRANCH=main/);
  const x = machine();
  assert.notStrictEqual(x.install('nimporte').code, 0);
}

// ---------- retirer ----------
{
  fs.mkdirSync(m.at('/var/lib/cortex-banque'), { recursive: true });
  fs.writeFileSync(m.at('/var/lib/cortex-banque/coffre.json'), '{}');
  let r = m.install('remove');
  assert.notStrictEqual(r.code, 0);
  assert.match(r.out, /Tout effacer/, 'l\'accord se termine d\'abord dans Cortex');
  assert(m.has('/opt/cortex-banque') && m.has('/var/lib/cortex-banque/coffre.json'));
  r = m.install('remove', 'force');
  assert.strictEqual(r.code, 0, r.out);
  for (const p of ['/opt/cortex-banque', '/var/lib/cortex-banque', '/etc/cortex-banque', '/etc/systemd/system/cortex-banque.service', '/etc/systemd/system/cortex-banque.socket']) assert(!m.has(p), p);
  assert.match(r.log, /userdel cortex-banque/);
  // la mise à jour reste à l'abri, et ne repose pas la banque
  m.put('server.js', '// 9\n');
  m.push('après');
  r = m.update();
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(m.read('/home/cortex/cortex/server.js'), '// 9\n');
  assert(!m.has('/opt/cortex-banque') && !m.has('/etc/systemd/system/cortex-banque.service'));
}
// ---------- les autres scripts de root prennent la copie de root dès qu'elle existe ----------
{
  // sans elle, add-user.sh fait comme avant ; avec elle, cortex ouvre lui-même ses fichiers, et un échec se dit
  const text = read(path.join(VM, 'add-user.sh'));
  const part = /^if \[ "\$FROM" = "\$APP" \]; then chmod -R a\+rX "\$APP"[\s\S]*?^fi$/m.exec(text)[0];
  const go = (from, ok) => spawnSync(bash, ['-c', `set -euo pipefail; APP=/x; FROM=${from}; chmod() { echo "root chmod $*"; }; sudo() { echo "sudo $*"; ${ok ? 'true' : 'false'}; }; ${part}\necho suite`], { encoding: 'utf8' });
  assert.strictEqual(go('/x', true).stdout, 'root chmod -R a+rX /x\nsuite\n');
  assert.strictEqual(go('/y', true).stdout, 'sudo -u cortex chmod -R a+rX /x\nsuite\n');
  const no = go('/y', false);
  assert.strictEqual(no.status, 1);
  assert.match(no.stdout + no.stderr, /chown -R cortex:cortex/);
}
for (const f of ['setup.sh', 'add-user.sh', 'narrator.sh', 'ears.sh']) {
  const text = read(path.join(VM, f)).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(text, /\[ (?:! )?-d \/opt\/cortex-source\/\.git \]/, f);
  for (const l of text.split('\n')) if (/^\s*(?:install|bash|sed) /.test(l)) assert(!/\/home\/cortex\/cortex/.test(l), `${f} : ${l}`);
}
// ears.sh, lancé pour de vrai : jamais depuis le dossier que cortex peut réécrire, et ce dossier effacé par cortex, pas par root
{
  const v = machine();
  const dir = '/home/cortex/.cortex/parakeet';
  const seed = () => { fs.mkdirSync(v.at(dir + '/model'), { recursive: true }); fs.mkdirSync(v.at('/etc/systemd/system/cortex-ears.service.d'), { recursive: true }); fs.writeFileSync(v.at('/etc/systemd/system/cortex-ears.service.d/parakeet.conf'), 'x'); };
  seed();
  assert.strictEqual(v.run(v.at('/home/cortex/cortex/scripts/vm/ears.sh'), 'remove').code, 0, 'sans la banque : comme avant');
  assert(!v.has(dir));
  assert.strictEqual(v.install().code, 0);
  seed();
  for (const a of [[], ['remove']]) {
    const r = v.run(v.at('/home/cortex/cortex/scripts/vm/ears.sh'), ...a);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /Pas depuis le dossier de cortex[\s\S]*opt\/cortex-source\/scripts\/vm\/ears\.sh/);
    assert(!/systemctl|rm -rf/.test(r.log) && v.has(dir), 'rien touché');
  }
  const r = v.run(v.at('/opt/cortex-source/scripts/vm/ears.sh'), 'remove');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.log, /sudo -u cortex rm -rf .*\.cortex\/parakeet/);
  assert(!v.has(dir) && !v.has('/etc/systemd/system/cortex-ears.service.d/parakeet.conf'));
  // une version nouvelle arrive dans la copie de root par la mise à jour automatique, sans rien d'autre à faire
  v.put('scripts/vm/ears.sh', '# nouvelle\n');
  v.push('oreille');
  assert.strictEqual(v.update().code, 0);
  assert.strictEqual(v.read('/opt/cortex-source/scripts/vm/ears.sh'), '# nouvelle\n');
  for (const f of ['scripts/vm/README.md', 'docs/voix/oreille.md', 'scripts/vm/ears.sh']) assert(!/bash \/home\/cortex\/cortex\/scripts\/vm\/ears\.sh/.test(read(path.join(VM, '..', '..', f))), f);
}
console.log('bank_vm (installation, mise à jour, refus, retrait) OK');
