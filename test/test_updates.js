// Updates of the application (lib/updates.js, electron/main.js, release.yml): which copy updates how, semver with
// pre-releases, the band and the line of Réglages, release notes as plain text, the release files that
// electron-updater reads, signing only with a certificate. Electron itself does not run here (see CLAUDE.md).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo] = require('./env').args;
const U = require(repo + '/lib/updates');

const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');

// --- lib/updates.js stays without Electron (it is required by the tests and by main.js)
assert.ok(!/require\(['"]electron/.test(read('lib/updates.js')), 'lib/updates.js ne charge pas Electron');

// --- which copy: installed (electron-updater), portable (a link), run from the code / a browser (nothing)
assert.strictEqual(U.updateMode({ packaged: true, platform: 'win32' }), 'installed');
assert.strictEqual(U.updateMode({ packaged: true, portableDir: 'C:\\Users\\a\\Desktop', platform: 'win32' }), 'portable');
assert.strictEqual(U.updateMode({ packaged: false, platform: 'win32' }), 'source', 'npm run app : pas de mise à jour');
assert.strictEqual(U.updateMode({ packaged: false, portableDir: 'X', platform: 'win32' }), 'source');
assert.strictEqual(U.updateMode({ packaged: true, platform: 'linux' }), 'portable', 'seul l\'installeur Windows est publié');
assert.strictEqual(U.updateMode({}), 'source');

// --- versions (semver, pre-releases)
const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '1.10.0', '2.0.0-rc.1', '2.0.0'];
for (let i = 0; i < order.length; i++) {
  for (let j = 0; j < order.length; j++) assert.strictEqual(U.compareVersions(order[i], order[j]), Math.sign(i - j), `${order[i]} / ${order[j]}`);
}
assert.strictEqual(U.compareVersions('v1.9.0', '1.9.0'), 0, 'le « v » du tag');
assert.strictEqual(U.compareVersions('1.9.0+build.5', '1.9.0'), 0, 'la partie build ne compte pas');
assert.strictEqual(U.compareVersions('1.9', '1.9.0'), null);
assert.strictEqual(U.compareVersions('01.9.0', '1.9.0'), null);
assert.strictEqual(U.compareVersions('', '1.0.0'), null);
assert.strictEqual(U.compareVersions(null, '1.0.0'), null);
assert.strictEqual(U.isNewer('1.9.0', '1.8.0'), true);
assert.strictEqual(U.isNewer('1.8.0', '1.8.0'), false);
assert.strictEqual(U.isNewer('1.9.0-beta.1', '1.8.0'), true);
assert.strictEqual(U.isNewer('1.9.0-beta.1', '1.9.0'), false, 'une préversion vient avant sa version');
assert.strictEqual(U.isNewer('pas une version', '1.0.0'), false);
assert.strictEqual(U.cleanVersion('v2.0.0-rc.1+abc'), '2.0.0-rc.1');

// --- release notes: a few lines of plain text, never HTML
const feed = '<h2>Ajouté</h2>\n<ul>\n<li><strong>Mises à jour automatiques</strong> : Cortex te prévient &amp; s&#39;installe.</li>\n<li>Deuxième &lt;img src=x onerror=alert(1)&gt; ligne</li>\n</ul><script>alert(1)</script><p>Fin&nbsp;!</p>';
const nt = U.notesText(feed);
assert.strictEqual(nt, 'Ajouté\n• Mises à jour automatiques : Cortex te prévient & s\'installe.\n• Deuxième <img src=x onerror=alert(1)> ligne\nFin !');
assert.ok(!/alert\(1\)<\/script>|<script/.test(nt), 'pas de script');
const md = '## Cortex 1.9.0\n\n- **Rappels** : [voir la doc](https://example.com) et `Ctrl+,`\n* _italique_ ici\n![image](x.png)\n> citée';
assert.strictEqual(U.notesText(md), 'Cortex 1.9.0\n• Rappels : voir la doc et Ctrl+,\n• italique ici\ncitée');
assert.strictEqual(U.notesText('a\nb\nc\nd\ne\nf\ng\nh'), 'a\nb\nc\nd\ne\nf…', 'six lignes au plus');
const long = U.notesText('mot '.repeat(300));
assert.ok(long.length <= 421 && long.endsWith('…') && !/\smo…$/.test(long), 'coupé à un mot, avec …');
assert.strictEqual(U.notesText([{ version: '1.9.0', note: '<p>Un</p>' }, { version: '1.8.1', note: '<p>Deux</p>' }]), 'Un\nDeux', 'notes de plusieurs versions');
assert.strictEqual(U.notesText(null), '');
assert.strictEqual(U.notesText('No content.\u202e\u0007'), 'No content.', 'caractères de contrôle et d\'inversion retirés');
assert.strictEqual(U.notesText('&#0;&#x110000;&unknown;'), '&unknown;');

// --- errors: short, in French
assert.match(U.errorText(new Error('net::ERR_INTERNET_DISCONNECTED')), /Pas de connexion à GitHub/);
assert.match(U.errorText(Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' })), /Pas de connexion/);
assert.match(U.errorText(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })), /Pas de connexion/);
assert.match(U.errorText(Object.assign(new Error('GitHub 403'), { statusCode: 403 })), /limite/);
assert.match(U.errorText(new Error('sha512 checksum mismatch, expected x, got y')), /ne correspond pas/);
assert.match(U.errorText(new Error('New version 1.9.0 is not signed by the application owner: publisherNames: X')), /signée/);
assert.match(U.errorText(Object.assign(new Error('Cannot find latest.yml'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), /fichier de mise à jour/);
assert.match(U.errorText(new Error('quelque chose d\'inattendu')), /n'a pas abouti/);
assert.match(U.errorText(undefined), /n'a pas abouti/);

// --- the portable copy: GitHub's API releases/latest
const rel = (o) => ({ tag_name: 'v1.9.0', draft: false, prerelease: false, html_url: U.RELEASES_PAGE + '/tag/v1.9.0', body: '- **Nouveau** : truc', ...o });
assert.deepStrictEqual(U.portableRelease(rel(), '1.8.0'), { version: '1.9.0', notes: '- **Nouveau** : truc', url: U.RELEASES_PAGE + '/tag/v1.9.0' });
assert.strictEqual(U.portableRelease(rel(), '1.9.0'), null, 'même version');
assert.strictEqual(U.portableRelease(rel(), '2.0.0-beta.1'), null, 'plus ancienne');
assert.strictEqual(U.portableRelease(rel({ draft: true }), '1.8.0'), null);
assert.strictEqual(U.portableRelease(rel({ prerelease: true }), '1.8.0'), null);
assert.strictEqual(U.portableRelease(rel({ tag_name: 'nightly' }), '1.8.0'), null);
assert.strictEqual(U.portableRelease(null, '1.8.0'), null);
assert.strictEqual(U.portableRelease('<html>', '1.8.0'), null);
assert.strictEqual(U.portableRelease(rel({ html_url: 'https://evil.example/x' }), '1.8.0').url, U.RELEASES_PAGE, 'jamais un lien d\'ailleurs');
assert.strictEqual(U.portableRelease(rel({ html_url: U.RELEASES_PAGE + 'x' }), '1.8.0').url, U.RELEASES_PAGE);
assert.strictEqual(U.LATEST_API, 'https://api.github.com/repos/hugobertagna/cortex/releases/latest');
assert.strictEqual(U.RELEASES_PAGE, 'https://github.com/hugobertagna/cortex/releases');
assert.deepStrictEqual(Object.keys(U.API_HEADERS).sort(), ['Accept', 'User-Agent']);
assert.strictEqual(U.API_HEADERS['User-Agent'], 'Cortex', 'un nom de client, rien sur l\'utilisateur');
// electron-updater's random id of this PC is replaced by the same value for everyone
assert.deepStrictEqual(Object.keys(U.UPDATER_HEADERS), ['x-user-staging-id']);
assert.match(U.UPDATER_HEADERS['x-user-staging-id'], /^0{8}-0{4}-0{4}-0{4}-0{12}$/);
assert.strictEqual(U.FIRST_CHECK_MS, 30000);
assert.strictEqual(U.EVERY_MS, 6 * 3600 * 1000);

// --- the state of the installed copy, from the check to the install
const T0 = new Date(2026, 11, 7, 14, 5).getTime();
let s = U.initial({ mode: 'installed', enabled: true, current: '1.8.0' });
assert.strictEqual(s.phase, 'idle');
assert.strictEqual(U.bandOf(s), null);
assert.match(U.statusOf(s, T0), /30 secondes après le démarrage, puis toutes les 6 heures/);
assert.strictEqual(U.shouldCheck(s), true);
s = U.next(s, { type: 'checking' }, T0);
assert.strictEqual(U.shouldCheck(s, { manual: true }), false, 'jamais deux vérifications à la fois');
assert.strictEqual(U.view(s, T0).canCheck, false);
assert.strictEqual(U.statusOf(s, T0), 'Recherche d\'une nouvelle version…');
s = U.next(s, { type: 'none' }, T0);
assert.strictEqual(s.phase, 'uptodate');
assert.strictEqual(U.statusOf(s, T0), 'Cortex est à jour (vérifié à 14:05).');
assert.strictEqual(U.statusOf(s, T0 + 86400e3), 'Cortex est à jour (vérifié le 7/12 à 14:05).');
assert.strictEqual(U.bandOf(s), null);
// a newer version
s = U.next(s, { type: 'available', version: '1.9.0', notes: feed, url: U.RELEASES_PAGE + '/tag/v1.9.0' }, T0);
let band = U.bandOf(s);
assert.strictEqual(band.text, 'Cortex 1.9.0 est disponible');
assert.deepStrictEqual(band.actions, [{ act: 'download', label: 'Mettre à jour' }, { act: 'later', label: 'Plus tard' }]);
assert.strictEqual(band.notes, nt, 'les notes, en texte');
assert.strictEqual(U.statusOf(s, T0), 'Cortex 1.9.0 est disponible.');
assert.strictEqual(U.shouldCheck(s), true, 'une version plus récente encore peut sortir');
assert.deepStrictEqual(U.view(s, T0).action, { act: 'download', label: 'Mettre à jour' }, 'Réglages a aussi le bouton');
// « Plus tard »: the band goes, for this version
const later = U.next(s, { type: 'later' });
assert.strictEqual(U.bandOf(later), null);
assert.strictEqual(U.bandOf(U.next(U.next(later, { type: 'checking' }), { type: 'available', version: '1.9.0', notes: '' }, T0)), null, 'la vérification des 6 h ne la remontre pas');
assert.ok(U.bandOf(U.next(later, { type: 'available', version: '1.9.1', notes: '' }, T0)), 'une version plus récente revient');
// … but the user may change their mind: Réglages keeps « Mettre à jour », « Chercher maintenant » brings the band back
assert.deepStrictEqual(U.view(later, T0).action, { act: 'download', label: 'Mettre à jour' }, 'Réglages garde « Mettre à jour » après « Plus tard »');
const again = U.next(U.next(later, { type: 'checking', manual: true }), { type: 'available', version: '1.9.0', notes: '' }, T0);
assert.deepStrictEqual(U.bandOf(again).actions[0], { act: 'download', label: 'Mettre à jour' }, '« Chercher maintenant » remontre la bande');
assert.strictEqual(U.next(later, { type: 'download' }).later, null, 'Mettre à jour depuis Réglages : la progression dans la bande');
// « Mettre à jour » clicked while the check of every 6 h runs: the band keeps its button, main.js waits for the check
const recheck = U.next(s, { type: 'checking' });
assert.strictEqual(U.bandOf(recheck).actions[0].act, 'download');
assert.strictEqual(U.canDownload(recheck), true, 'un clic pendant une vérification n\'est pas perdu');
assert.strictEqual(U.canDownload(s), true);
assert.strictEqual(U.canDownload(U.initial({ mode: 'installed', current: '1.8.0' })), false, 'rien de connu');
assert.strictEqual(U.canDownload({ ...s, mode: 'portable' }), false, 'la portable ne télécharge rien');
// a later check fails while a version waits: the band stays, the error goes to Réglages only
let failed = U.next(s, { type: 'checking' });
failed = U.next(failed, { type: 'error', error: new Error('net::ERR_INTERNET_DISCONNECTED') }, T0);
assert.strictEqual(failed.phase, 'available');
assert.strictEqual(U.bandOf(failed).text, 'Cortex 1.9.0 est disponible');
assert.match(U.statusOf(failed, T0), /Pas de connexion à GitHub/);
// the click: download, with its progress
assert.strictEqual(U.next(U.initial({ mode: 'installed', current: '1.8.0' }), { type: 'download' }).phase, 'idle', 'rien à télécharger');
s = U.next(s, { type: 'download' });
assert.strictEqual(s.phase, 'downloading');
assert.strictEqual(U.shouldCheck(s, { manual: true }), false);
s = U.next(s, { type: 'progress', percent: 41.7 });
band = U.bandOf(s);
assert.strictEqual(band.text, 'Téléchargement de Cortex 1.9.0… 41 %');
assert.strictEqual(band.progress, 41);
assert.deepStrictEqual(band.actions, []);
assert.strictEqual(U.next(s, { type: 'progress', percent: 41.9 }), s, 'même pourcentage : rien à renvoyer à la page');
assert.strictEqual(U.next(s, { type: 'progress', percent: 250 }).progress, 99, 'jamais 100 avant la fin');
assert.strictEqual(U.next(s, { type: 'progress', percent: -3 }).progress, 0);
assert.strictEqual(U.bandOf(U.next(s, { type: 'later' })).kind, 'downloading', '« Plus tard » n\'arrête pas un téléchargement');
// the download fails: back to « disponible », « Réessayer »
const dlErr = U.next(s, { type: 'error', error: new Error('net::ERR_CONNECTION_RESET') }, T0);
assert.strictEqual(dlErr.phase, 'available');
assert.strictEqual(U.bandOf(dlErr).text, 'Cortex 1.9.0 est disponible · le téléchargement n\'a pas abouti');
assert.deepStrictEqual(U.bandOf(dlErr).actions[0], { act: 'download', label: 'Réessayer' });
assert.match(U.statusOf(dlErr, T0), /Le téléchargement n'a pas abouti : Pas de connexion/);
assert.strictEqual(U.next(dlErr, { type: 'download' }).phase, 'downloading', 'réessayer');
assert.strictEqual(U.view(dlErr, T0).action.act, 'download');
assert.strictEqual(U.view(s, T0).action, null, 'pendant le téléchargement : la progression, pas de bouton');
// downloaded: « Redémarrer pour installer »
s = U.next(s, { type: 'downloaded', version: '1.9.0' });
assert.strictEqual(s.phase, 'downloaded');
band = U.bandOf(s);
assert.strictEqual(band.text, 'Cortex 1.9.0 est prêt : il s\'installera au redémarrage');
assert.ok(band.text.length <= 60, 'court : la bande tient à 760 px avec ses boutons');
assert.deepStrictEqual(band.actions, [{ act: 'install', label: 'Redémarrer pour installer' }, { act: 'later', label: 'Plus tard' }]);
assert.strictEqual(U.canDownload(s), false, 'téléchargée : plus de téléchargement');
assert.strictEqual(U.bandOf(U.next(s, { type: 'later' })), null);
assert.deepStrictEqual(U.view(U.next(s, { type: 'later' }), T0).action, { act: 'install', label: 'Redémarrer pour installer' }, 'après « Plus tard », Réglages garde l\'installation');
assert.strictEqual(U.shouldCheck(s, { manual: true }), false, 'téléchargée : plus de vérification');
assert.strictEqual(U.next(s, { type: 'none' }), s, 'une vérification tardive n\'efface pas ce qui est téléchargé');
assert.strictEqual(U.next(s, { type: 'checking' }), s);
const instErr = U.next(s, { type: 'error', error: new Error('spawn EACCES') });
assert.strictEqual(instErr.phase, 'downloaded');
assert.match(U.statusOf(instErr, T0), /redémarre Cortex pour l'installer.*n'a pas abouti/);
assert.match(U.statusOf(s, T0), /^Cortex 1\.9\.0 est téléchargé : redémarre Cortex/);
// never an older version, nor something that is not one
let o = U.initial({ mode: 'installed', current: '1.9.0' });
assert.strictEqual(U.next(o, { type: 'available', version: '1.8.0' }, T0).phase, 'uptodate');
assert.strictEqual(U.next(o, { type: 'available', version: '1.9.0-beta.3' }, T0).phase, 'uptodate');
assert.strictEqual(U.next(o, { type: 'available', version: 'v1.10.0-rc.1' }, T0).latest.version, '1.10.0-rc.1');
assert.strictEqual(U.next(o, { type: 'available', version: 'n\'importe quoi' }, T0).phase, 'uptodate');
assert.strictEqual(U.next(o, { type: 'available', version: '2.0.0', url: 'https://evil.example/' }, T0).latest.url, U.RELEASES_PAGE);
// a first check fails: no band, the error in Réglages
o = U.next(U.next(o, { type: 'checking' }), { type: 'error', error: new Error('net::ERR_NAME_NOT_RESOLVED') }, T0);
assert.strictEqual(o.phase, 'error');
assert.strictEqual(U.bandOf(o), null, 'une erreur ne gêne pas : rien dans la bande');
assert.strictEqual(U.statusOf(o, T0), 'Dernière vérification impossible (à 14:05) : Pas de connexion à GitHub (pas de réseau ?).');
assert.strictEqual(U.view(o, T0).error, 'Pas de connexion à GitHub (pas de réseau ?).');
assert.strictEqual(U.shouldCheck(o), true, 'la suivante a lieu');
assert.strictEqual(U.next(o, { type: 'unknown' }), o);

// every band that offers « Mettre à jour » is one that main.js accepts (canDownload), whatever happened before
{
  const evs = [{ type: 'checking' }, { type: 'checking', manual: true }, { type: 'available', version: '1.9.0' }, { type: 'none' }, { type: 'download' },
    { type: 'progress', percent: 50 }, { type: 'downloaded', version: '1.9.0' }, { type: 'error', error: new Error('x') }, { type: 'later' }];
  const seen = new Set();
  let todo = [U.initial({ mode: 'installed', current: '1.8.0' })];
  while (todo.length) { // every state reachable from the start (the checked time does not change: T0)
    const st = todo.pop();
    const b = U.bandOf(st), a = U.prefsActionOf(st);
    if (b?.actions.some((x) => x.act === 'download') || a?.act === 'download') assert.ok(U.canDownload(st), 'bouton sans effet : ' + JSON.stringify(st));
    if (b?.actions.some((x) => x.act === 'install') || a?.act === 'install') assert.strictEqual(st.phase, 'downloaded');
    for (const ev of evs) {
      const n = U.next(st, ev, T0);
      const k = JSON.stringify(n);
      if (!seen.has(k)) { seen.add(k); todo.push(n); }
    }
  }
  assert.ok(seen.size > 20);
}

// --- turned off: no automatic check, « Chercher maintenant » still checks once
let off = U.initial({ mode: 'installed', enabled: false, current: '1.8.0' });
assert.strictEqual(U.shouldCheck(off), false);
assert.strictEqual(U.shouldCheck(off, { manual: true }), true);
assert.match(U.statusOf(off, T0), /désactivée/);
off = U.next(off, { type: 'enabled', on: true });
assert.strictEqual(U.shouldCheck(off), true);
assert.strictEqual(U.initial({ mode: 'installed', enabled: undefined }).enabled, true, 'allumé par défaut');

// --- run from the code (or the page in a browser, which has no bridge): nothing, ever
const src = U.initial({ mode: 'source', current: '1.8.0' });
assert.strictEqual(U.shouldCheck(src, { manual: true }), false);
assert.strictEqual(U.bandOf(U.next(src, { type: 'available', version: '9.0.0' }, T0)), null);
assert.match(U.statusOf(src), /git pull/);
assert.strictEqual(U.view(src).canCheck, false);
assert.strictEqual(U.view(src).modeLabel, 'lancée depuis le code');

// --- the portable copy: a link, never a download
let p = U.initial({ mode: 'portable', current: '1.8.0' });
p = U.next(p, { type: 'available', ...U.portableRelease(rel(), '1.8.0') }, T0);
band = U.bandOf(p);
assert.strictEqual(band.text, 'Une nouvelle version est disponible : Cortex 1.9.0');
assert.deepStrictEqual(band.actions, [{ act: 'open', label: 'Voir la page des versions' }, { act: 'later', label: 'Plus tard' }]);
assert.strictEqual(band.url, U.RELEASES_PAGE + '/tag/v1.9.0');
assert.strictEqual(band.notes, '• Nouveau : truc');
assert.strictEqual(U.next(p, { type: 'download' }), p, 'la version portable ne télécharge rien');
assert.match(U.statusOf(p, T0), /page des versions/);
const pv = U.view(p, T0);
assert.deepStrictEqual(pv.action, { act: 'open', label: 'Voir la page des versions', url: U.RELEASES_PAGE + '/tag/v1.9.0' }, 'Réglages : le lien, même après « Plus tard »');
assert.deepStrictEqual(U.view(U.next(p, { type: 'later' }), T0).action, pv.action);
assert.strictEqual(U.view(U.initial({ mode: 'portable', current: '1.8.0' }), T0).action, null);
assert.strictEqual(U.view(src).action, null);
assert.strictEqual(pv.modeLabel, 'version portable');
assert.match(pv.how, /tu la télécharges toi-même/);
assert.strictEqual(pv.releases, U.RELEASES_PAGE);
pv.latest.version = 'x';
assert.strictEqual(p.latest.version, '1.9.0', 'la vue est une copie');

// --- package.json: electron-updater shipped with the app, GitHub as the source of app-update.yml, no publisherName
const pkg = JSON.parse(read('package.json'));
assert.ok(pkg.dependencies['electron-updater'], 'electron-updater est une dépendance de l\'application (pas de développement)');
assert.ok(!pkg.devDependencies['electron-updater']);
assert.deepStrictEqual(pkg.build.publish, [{ provider: 'github', owner: 'hugobertagna', repo: 'cortex' }]);
assert.strictEqual(pkg.build.nsis.artifactName, 'Cortex-Setup-${version}.exe');
assert.ok(!JSON.stringify(pkg.build).includes('publisherName'), 'pas de publisherName sans certificat (les mises à jour non signées seraient refusées)');
assert.ok(pkg.build.win.verifyUpdateCodeSignature !== false, 'la signature reste vérifiée dès qu\'il y a un certificat');
// what electron-builder 26 names: the artifact name is kept as is (safe for GitHub), the blockmap next to it
require(path.join(repo, 'node_modules', 'app-builder-lib')); // its modules load in this order
const { computeSafeArtifactNameIfNeeded } = require(path.join(repo, 'node_modules', 'app-builder-lib', 'out', 'platformPackager'));
assert.strictEqual(computeSafeArtifactNameIfNeeded('Cortex-Setup-1.9.0.exe', () => 'autre'), null, 'latest.yml désigne Cortex-Setup-X.Y.Z.exe tel quel');
assert.strictEqual(computeSafeArtifactNameIfNeeded('Cortex-Setup-1.10.0-beta.1.exe', () => 'autre'), null);
assert.strictEqual(require(path.join(repo, 'node_modules', 'app-builder-lib', 'out', 'targets', 'differentialUpdateInfoBuilder')).BLOCK_MAP_FILE_SUFFIX, '.blockmap');

// --- release.yml: latest.yml and the blockmap are published, signing only with the secrets
const yml = read('.github/workflows/release.yml');
assert.ok(yml.includes('npm run dist -- --publish never'), 'electron-builder ne publie rien lui-même');
const create = yml.slice(yml.indexOf('gh release create')).split('\n').slice(0, 2).join(' ');
for (const f of ['"dist/Cortex-Setup-$v.exe"', '"dist/Cortex-Setup-$v.exe.blockmap"', 'dist/latest.yml', '"dist/Cortex-portable-$v.exe"']) assert.ok(create.includes(f), `la release reçoit ${f}`);
assert.ok(/case "\$v" in \*-\*\) pre=\(--prerelease\);; esac/.test(yml) && create.includes('"${pre[@]}"'), 'une préversion est marquée comme telle (les copies installées suivent « latest »)');
assert.ok(yml.includes('grep -qx "path: Cortex-Setup-$v.exe" dist/latest.yml'), 'latest.yml vérifié : il désigne l\'installeur envoyé');
assert.ok(yml.includes('grep -qx "version: $v" dist/latest.yml'));
assert.ok(yml.indexOf('Fichiers de mise à jour') < yml.indexOf('gh release create'), 'vérifié avant de publier');
assert.ok(/CSC_LINK: \$\{\{ secrets\.CSC_LINK \}\}/.test(yml) && /CSC_KEY_PASSWORD: \$\{\{ secrets\.CSC_KEY_PASSWORD \}\}/.test(yml), 'certificat lu dans les secrets');
const build = yml.slice(yml.indexOf('- name: Installeur et version portable'), yml.indexOf('- name: Fichiers de mise à jour'));
assert.ok(/if \[ -n "\$CSC_LINK" \]; then[\s\S]*else[\s\S]*unset CSC_LINK CSC_KEY_PASSWORD[\s\S]*export CSC_IDENTITY_AUTO_DISCOVERY=false[\s\S]*fi[\s\S]*npm run dist/.test(build), 'sans certificat : CSC_IDENTITY_AUTO_DISCOVERY=false, rien de signé');
assert.ok(!/^\s+CSC_IDENTITY_AUTO_DISCOVERY: 'false'/m.test(yml), 'plus désactivée d\'office');
// only a commit of main is published, checked before anything runs; actions pinned to a commit; least permissions
const onMain = yml.indexOf('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
assert.ok(onMain > 0 && onMain < yml.indexOf('npm ci') && /fetch-depth: 0/.test(yml), 'release.yml : le tag doit être sur main, vérifié avant npm ci');
assert.ok(/^permissions: \{\}$/m.test(yml) && /permissions:\n\s+contents: write/.test(yml), 'release.yml : droits du job seulement');
for (const f of ['release.yml', 'test.yml']) {
  for (const m of read('.github/workflows/' + f).matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f} : ${m[1]} épinglée par son commit`);
}
// the real latest.yml that electron-builder writes, checked the same way as in release.yml
const sample = 'version: 1.9.0\nfiles:\n  - url: Cortex-Setup-1.9.0.exe\n    sha512: abc\n    size: 10\npath: Cortex-Setup-1.9.0.exe\nsha512: abc\nreleaseDate: \'2026-12-07T10:00:00.000Z\'\n';
const builderUtil = require(path.join(repo, 'node_modules', 'builder-util'));
const dumped = builderUtil.serializeToYaml({ version: '1.9.0', files: [{ url: 'Cortex-Setup-1.9.0.exe', sha512: 'abc', size: 10 }], path: 'Cortex-Setup-1.9.0.exe', sha512: 'abc', releaseDate: '2026-12-07T10:00:00.000Z' }, false, true);
assert.strictEqual(dumped, sample, 'le format de latest.yml (builder-util) est celui que release.yml vérifie');
assert.ok(dumped.split('\n').includes('path: Cortex-Setup-1.9.0.exe') && dumped.split('\n').includes('version: 1.9.0'));

// --- CONTRIBUTING.md: how to sign, and why no publisherName yet
const contrib = read('CONTRIBUTING.md');
for (const w of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'Trusted Signing', 'SmartScreen', 'publisherName']) assert.ok(contrib.includes(w), `CONTRIBUTING.md parle de ${w}`);
const signSection = contrib.slice(contrib.indexOf('## Signer l\'installeur'), contrib.indexOf('## Les tests automatiques'));
assert.ok(signSection.includes('scripts/release-notes.js') && /retire[^.]*README/.test(signSection), 'une fois signé : les notes de version et le README ne disent plus « pas signé »');

// --- the release notes (also the « Nouveautés » of the band): « pas signé » only without a certificate
const { execFileSync } = require('child_process');
const notesOf = (...a) => execFileSync(process.execPath, [path.join(repo, 'scripts', 'release-notes.js'), ...a], { encoding: 'utf8' });
const lastVersion = /^## \[(\d+\.\d+\.\d+)\]/m.exec(read('CHANGELOG.md'))[1];
const downloadOf = (...x) => { const t = notesOf(...x); return t.slice(t.lastIndexOf('### Télécharger')); }; // the changelog itself may speak of SmartScreen
assert.match(downloadOf(lastVersion), /L'exe n'est pas signé/);
assert.doesNotMatch(downloadOf(lastVersion, '--signed'), /pas signé|SmartScreen/, 'signé : plus d\'avertissement');
assert.match(notesOf('--signed', 'v' + lastVersion), /Cortex-Setup-/);
assert.ok(yml.includes('node scripts/release-notes.js "$GITHUB_REF_NAME" ${{ secrets.CSC_LINK != \'\' && \'--signed\' || \'\' }}'), 'release.yml : --signed avec le certificat');

// --- README: what a check contacts, said exactly (latest.yml comes from GitHub's file servers)
const readme = read('README.md');
const privacy = readme.slice(readme.indexOf('Les mises à jour ne contactent que GitHub'));
assert.ok(/latest\.yml/.test(privacy.split('\n')[0]) && /githubusercontent\.com/.test(privacy.split('\n')[0]), 'README : une vérification lit latest.yml sur les serveurs de fichiers de GitHub');
assert.ok(!/au téléchargement, les serveurs de fichiers/.test(readme));

// --- the window shows the server's page (no bridge, no band): the application itself says it (a Windows notification,
// the menu of the icon near the clock, Fichier → « Chercher les mises à jour… »)
{
  const feed = { type: 'available', version: '1.9.1', notes: '- **Accueil** plus clair', url: U.RELEASES_PAGE + '/tag/v1.9.1' };
  const s0 = U.initial({ mode: 'installed', current: '1.9.0' });
  assert.strictEqual(U.appItemOf(s0), null, 'rien de nouveau : pas de ligne');
  assert.strictEqual(U.noticeOf(s0), null);
  const s1 = U.next(s0, feed);
  assert.deepStrictEqual(U.appItemOf(s1), { act: 'download', label: 'Mettre à jour vers Cortex 1.9.1…', enabled: true });
  assert.strictEqual(U.noticeOf(s1).title, 'Cortex 1.9.1 est disponible');
  assert.strictEqual(U.noticeOf(U.next(s1, { type: 'checking' })), null);
  assert.strictEqual(U.noticeOf(U.next(U.next(s1, { type: 'checking' }), feed)).key, U.noticeOf(s1).key, 'la vérification de toutes les 6 h : même clé, pas redite');
  const later = U.next(s1, { type: 'later' });
  assert.strictEqual(U.noticeOf(later), null, '« Plus tard » : plus de notification');
  assert.strictEqual(U.appItemOf(later).act, 'download', '« Plus tard » : la ligne du menu reste');
  const s2 = U.next(U.next(s1, { type: 'download' }), { type: 'progress', percent: 40.7 });
  assert.deepStrictEqual(U.appItemOf(s2), { act: null, label: 'Téléchargement de Cortex 1.9.1… 40 %', enabled: false });
  assert.strictEqual(U.noticeOf(s2), null);
  const failed = U.next(s2, { type: 'error', error: new Error('sha512 checksum mismatch') });
  assert.match(U.noticeOf(failed).title, /pas pu être téléchargé/);
  assert.notStrictEqual(U.noticeOf(failed).key, U.noticeOf(s1).key, 'un échec après le clic se dit');
  const s3 = U.next(s2, { type: 'downloaded', version: '1.9.1' });
  assert.strictEqual(U.appItemOf(s3).act, 'install');
  assert.match(U.noticeOf(s3).title, /1\.9\.1 est prêt/);
  const p = U.next(U.initial({ mode: 'portable', current: '1.9.0' }), feed);
  assert.strictEqual(U.appItemOf(p).act, 'open', 'portable : la page des versions, rien de téléchargé');
  assert.strictEqual(U.appItemOf(U.next(U.initial({ mode: 'source', current: '1.9.0' }), feed)), null);
  assert.strictEqual(U.noticeOf(U.next(U.initial({ mode: 'source', current: '1.9.0' }), feed)), null);
}

// --- electron/main.js and preload.js: what the page may call, and how
const main = read('electron/main.js');
const preload = read('electron/preload.js');
assert.ok(main.includes("require('../lib/updates')"));
assert.ok(/updater\.autoDownload = false/.test(main), 'jamais de téléchargement sans clic');
assert.ok(/updater\.autoInstallOnAppQuit = true/.test(main));
assert.ok(/updater\.requestHeaders = \{ \.\.\.updates\.UPDATER_HEADERS \}/.test(main));
assert.ok(/require\('electron-updater'\)/.test(main.slice(main.indexOf('function startUpdates'))), 'electron-updater chargé dans l\'application installée seulement');
assert.ok(main.includes('process.env.PORTABLE_EXECUTABLE_DIR') && main.includes('app.isPackaged'));
assert.ok(main.includes('readConfig().checkUpdates !== false') && main.includes('writeConfig({ checkUpdates: Boolean(on) })'), 'réglage gardé dans config.json');
assert.ok(main.includes('setTimeout(() => checkUpdates(), updates.FIRST_CHECK_MS)') && main.includes('setInterval(() => checkUpdates(), updates.EVERY_MS)'));
const channels = [...preload.matchAll(/'(cortex:updates[\w-]*)'/g)].map((m) => m[1]);
assert.deepStrictEqual(channels.sort(), ['cortex:updates', 'cortex:updates-check', 'cortex:updates-download', 'cortex:updates-enable', 'cortex:updates-install', 'cortex:updates-later', 'cortex:updates-state']);
for (const c of channels.filter((x) => x !== 'cortex:updates')) {
  const h = main.slice(main.indexOf(`ipcMain.handle('${c}'`));
  assert.ok(main.includes(`ipcMain.handle('${c}'`), `${c} a son gestionnaire`);
  assert.ok(/^ipcMain\.handle\('[\w:-]+', (?:async )?\(e(?:, \w+)?\) => (?:\{\s*if \(!fromApp\(e\)|\(fromApp\(e\))/.test(h), `${c} : seulement la page de Cortex (fromApp)`);
}
assert.ok(main.includes("win.webContents.send('cortex:updates'") && /isApp\(win\.webContents\.getURL\(\)\)/.test(main), 'l\'état ne part que vers la page de Cortex');
// the releases page opens from the page (EXTERNAL_OK), nothing else of GitHub
const allowed = [...main.split('const EXTERNAL_OK = [')[1].split('];')[0].matchAll(/'(https:[^']+)'/g)].map((m) => m[1]);
assert.ok(allowed.includes(U.RELEASES_PAGE));
assert.ok(allowed.some((a) => (U.RELEASES_PAGE + '/tag/v1.9.0').startsWith(a)));
assert.ok(!allowed.some((a) => 'https://github.com/hugobertagna/cortex/issues'.startsWith(a)));
// « Redémarrer pour installer »: the window closes first; « Rester » keeps Cortex open and installs nothing
assert.ok(/installing = true;\s*\n\s*if \(win\) win\.close\(\)/.test(main));
// the server's page in the window gets no bridge: told by the application, from its own page never twice
assert.ok(/if \(!win \|\| win\.isDestroyed\(\) \|\| !isBrain\(win\.webContents\.getURL\(\)\)\) return;/.test(main.slice(main.indexOf('function noticeUpd'))), 'notification seulement quand la fenêtre montre la page du serveur');
assert.ok(/if \(upd !== before\) \{ sendUpd\(\); noticeUpd\(\); \}/.test(main));
assert.ok(main.includes("label: 'Chercher les mises à jour…'") && main.includes('update: updates.appItemOf(upd)'));
assert.ok(/else if \(installing\) \{ installing = false; sendUpd\(\); \}/.test(main), '« Rester » : le bouton de la bande revient');
// « Mettre à jour » during a check: accepted (canDownload), after the check
const dl = main.slice(main.indexOf('async function downloadUpd'));
assert.ok(/!updates\.canDownload\(upd\)\) return false;[^\n]*\n\s*if \(upd\.phase === 'checking'\) await checking;[^\n]*\n\s*if \(upd\.phase !== 'available'\) return false;/.test(dl), 'un clic pendant une vérification attend sa fin');
assert.ok(/setUpd\(\{ type: 'checking', manual \}\)/.test(main), '« Chercher maintenant » est une vérification manuelle');
assert.ok(/if \(installing && updater\) \{[\s\S]*?updater\.quitAndInstall\(true, true\)/.test(main));

// --- the page: its ids, its place in index.html, text only
const html = read('public/index.html');
const page = read('public/app/updates.js');
for (const id of ['updBar', 'updIcon', 'updText', 'updActs', 'updNotes', 'updProgress', 'prefsUpdates']) assert.ok(html.includes(`id="${id}"`), `#${id} dans index.html`);
for (const id of ['updTitle', 'updVersion', 'updAuto', 'updCheck', 'updState', 'updHow']) assert.ok(page.includes(`id="${id}"`), `#${id} dessiné par la section`);
const order2 = [...html.matchAll(/<script src="\/app\/([\w-]+)\.js"/g)].map((m) => m[1]);
assert.ok(order2.indexOf('prefs') < order2.indexOf('updates') && order2.indexOf('updates') < order2.indexOf('boot'), 'updates.js après prefs.js, avant boot.js');
assert.ok(/const updApi = window\.cortexApp\?\.updates \|\| null;/.test(page));
assert.ok(/if \(updApi\) \{\s*\n\s*onPrefsOpen\('#prefsUpdates'/.test(page), 'la section n\'est dessinée que dans l\'application');
assert.ok(/function startUpdates\(\) \{\s*\n\s*if \(!updApi\) return;/.test(page), 'rien dans un navigateur');
assert.ok(read('public/app/boot.js').includes('startUpdates();'));
assert.ok(page.includes("$('#updText').textContent = b.text") && page.includes("$('#updNotes').textContent = b.notes"), 'texte et notes en texte');
assert.ok(!/innerHTML = [^;]*b\.(text|notes)/.test(page), 'jamais les notes en HTML');
assert.ok(/await leaveCurrent\(\)[\s\S]{0,300}updApi\.install\(\)/.test(page), 'ce qui attend est écrit avant de redémarrer');
assert.ok(/if \(btn\) btn\.disabled = true;[\s\S]*await leaveCurrent\(\)/.test(page), '« Redémarrer pour installer » désactivé pendant l\'enregistrement (pas deux fois)');
assert.ok(!/redémarrera après/.test(page), 'pas de redémarrage promis qui n\'aurait pas lieu');
assert.ok(/clique à nouveau sur « Redémarrer pour installer »/.test(page));
assert.ok(/if \(!await updApi\.download\(\)\) renderUpdates\(await updApi\.state\(\)\)/.test(page), 'un téléchargement refusé : le bouton revient');
assert.ok(page.includes('id="updGo"') && /\$\('#updGo'\)\.hidden = !v\.action/.test(page), 'Réglages : le bouton de la version qui attend');
const css = read('public/style.css').split('\n').filter((l) => /^\.upd-|^\.prefs-sec p\.warn/.test(l));
assert.ok(css.length >= 8);
for (const l of css) assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(l), 'pas de couleur écrite en dur : ' + l);
assert.ok(!/ellipsis|nowrap/.test(css.find((l) => l.startsWith('.upd-text'))), 'le texte de la bande passe à la ligne, jamais coupé (fenêtre étroite)');

console.log('updates: OK');
