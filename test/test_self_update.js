// « Mise à jour » d'un Cortex lancé depuis le code (lib/self-update.js, routes /api/self-update*, fenêtre
// #selfUpdModal) : sur un faux dépôt git local (un dépôt nu « origin », le clone « code » que Cortex met à jour, un
// clone « dev » qui pousse des commits). Jamais le vrai GitHub, jamais le dépôt de Cortex lui-même.
/* global state, document, openSelfUpdate -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const env = require('./env');
const [repo, scratch] = env.args;
const { SelfUpdate, findGit, isCheckout, needsOf, BRANCHES } = require(repo + '/lib/self-update');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('Chromium sauté : ' + why);
};
const base = fs.mkdtempSync(path.join(scratch, 'self-update-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const GIT = findGit();
const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const git = (dir, ...args) => execFileSync(GIT, ['-C', dir, '-c', 'user.name=Essai', '-c', 'user.email=essai@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=' + path.join(base, 'no-hooks'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ---------- sans git ----------
assert.deepStrictEqual(BRANCHES, ['develop', 'main']);
assert.deepStrictEqual(needsOf(['public/app/x.js', 'public/css/home.css']), { install: false, build: false, restart: false, reload: true }, 'la page seule : recharger');
assert.deepStrictEqual(needsOf(['lib/vault.js']), { install: false, build: false, restart: true, reload: false }, 'le serveur : relancer');
assert.ok(needsOf(['public/errors.js']).restart, 'un script partagé avec le serveur : relancer');
assert.ok(needsOf(['electron/main.js']).restart && needsOf(['mcp.js']).restart && needsOf(['server.js']).restart);
assert.deepStrictEqual(needsOf(['package-lock.json']), { install: true, build: false, restart: true, reload: false }, 'les modules : npm install');
assert.deepStrictEqual(needsOf(['editor/cortex-docx.jsx']), { install: false, build: true, restart: false, reload: true }, "l'éditeur : reconstruit");
assert.ok(needsOf(['scripts/build-editor.js']).build);
assert.deepStrictEqual(needsOf(['CHANGELOG.md', 'test/test_x.js', 'docs/RECETTE.md']), { install: false, build: false, restart: false, reload: false }, 'rien à relancer');
assert.strictEqual(isCheckout(path.join('C:', 'Program Files', 'Cortex', 'resources', 'app.asar')), false, "jamais l'application empaquetée");
assert.strictEqual(isCheckout(base), false, 'un dossier sans .git');
assert.strictEqual(findGit({ PATH: ['.', 'bin', ''].join(path.delimiter) }), null, 'jamais un dossier relatif du PATH');
// la source : ni shell, ni reset, ni stash, ni changement de branche ; un pull en avance rapide seulement
const src = fs.readFileSync(path.join(repo, 'lib', 'self-update.js'), 'utf8');
const code = src.replace(/^\s*\/\/.*$/gm, '');
assert.ok(!/shell\s*:|\bexec\(|execSync|spawn/.test(code), 'git lancé par execFile, sans shell');
for (const word of ['reset', 'stash', 'checkout', 'switch', 'clean', '--force', 'rebase\'']) assert.ok(!new RegExp(`'${word}`).test(code), `jamais « git ${word} »`);
assert.ok(/\['pull', '--ff-only'/.test(code), 'git pull --ff-only');
const { PC_ONLY, SERVER_OFF, pcOnly, serverOff } = require(repo + '/server');
assert.ok(PC_ONLY.some(([m, p, tree]) => m === '*' && p === '/api/self-update' && tree), 'PC seulement');
assert.ok(SERVER_OFF.some(([m, p, tree]) => m === '*' && p === '/api/self-update' && tree), 'pas sur le serveur');
assert.ok(pcOnly('/api/self-update', 'GET') && pcOnly('/api/self-update/pull', 'POST') && serverOff('/api/self-update/check', 'POST'));

(async () => {
  if (!GIT) { console.log('test_self_update : git absent de ce PC, le reste est sauté'); return; }
  // ---------- le faux dépôt ----------
  const origin = path.join(base, 'origin.git');
  const dev = path.join(base, 'dev');
  const codeDir = path.join(base, 'code');
  fs.mkdirSync(origin, { recursive: true });
  execFileSync(GIT, ['init', '--bare', '--quiet', '--initial-branch=develop', origin]);
  execFileSync(GIT, ['clone', '--quiet', '-c', 'core.autocrlf=false', origin, dev], { stdio: 'ignore' });
  git(dev, 'checkout', '--quiet', '-B', 'develop');
  let n = 0;
  // un commit poussé par « quelqu'un d'autre » : { fichier: texte }
  const push = (title, files) => {
    for (const [f, t] of Object.entries(files)) w(path.join(dev, ...f.split('/')), t);
    git(dev, 'add', '-A');
    git(dev, 'commit', '--quiet', '-m', title);
    git(dev, 'push', '--quiet', 'origin', 'develop');
    n++;
    return git(dev, 'rev-parse', '--short', 'HEAD');
  };
  push('chore: premier commit', { 'package.json': '{ "name": "cortex", "version": "1.0.0" }\n', 'server.js': '// serveur\n', 'public/app/x.js': '// page\n', 'editor/cortex-docx.jsx': '// éditeur\n' });
  execFileSync(GIT, ['clone', '--quiet', '-c', 'core.autocrlf=false', '--branch', 'develop', origin, codeDir], { stdio: 'ignore' });
  const head = () => git(codeDir, 'rev-parse', 'HEAD');
  const builds = [];
  let buildFails = false;
  const su = new SelfUpdate({ root: codeDir, build: async (root) => { builds.push(root); if (buildFails) throw new Error('esbuild introuvable'); } });
  const refuses = async (fn, status, codeName, re) => {
    await assert.rejects(fn, (e) => { assert.strictEqual(e.status, status, e.message); assert.strictEqual(e.code, codeName, e.message); if (re) assert.match(e.message, re); return true; });
  };

  // pas un dépôt : rien à montrer, rien à faire
  const none = new SelfUpdate({ root: path.join(base, 'data') });
  fs.mkdirSync(none.root, { recursive: true });
  assert.strictEqual(none.available, false);
  assert.deepStrictEqual(await none.status({ fetch: true }), { available: false });
  await refuses(() => none.pull(), 400, 'no-repo', /pas lancé depuis le code/);

  // ---------- à jour ----------
  let s = await su.status();
  assert.strictEqual(su.available, true);
  assert.deepStrictEqual([s.available, s.version, s.branch, s.upstream, s.behind, s.ahead, s.dirty, s.blocked], [true, '1.0.0', 'develop', 'origin/develop', 0, 0, [], null]);
  assert.match(s.commit, /^[0-9a-f]{7,}$/);
  let r = await su.pull();
  assert.deepStrictEqual([r.updated, r.commits, r.files, r.needs.restart, r.needs.reload], [false, [], [], false, false], 'déjà à jour : rien ne change');

  // ---------- deux commits de la page à récupérer ----------
  const c1 = push('feat(page): un bouton « Mise à jour »', { 'public/app/x.js': '// page 2\n' });
  const c2 = push('fix(page): accents é à ç', { 'public/css/home.css': 'a{}\n' });
  s = await su.status();
  assert.strictEqual(s.behind, 0, 'sans réseau : rien de nouveau connu');
  assert.ok(!s.checked);
  s = await su.status({ fetch: true });
  assert.deepStrictEqual([s.behind, s.checked, s.blocked], [2, true, null]);
  assert.deepStrictEqual(s.commits, [{ id: c2, title: 'fix(page): accents é à ç' }, { id: c1, title: 'feat(page): un bouton « Mise à jour »' }], 'les plus récents d\'abord');

  // un fichier suivi modifié sur ce PC : refus, rien n'est touché
  const before = head();
  w(path.join(codeDir, 'server.js'), '// serveur, modifié ici\n');
  s = await su.status();
  assert.deepStrictEqual([s.blocked.code, s.dirty], ['dirty', ['server.js']]);
  assert.match(s.blocked.message, /server\.js/);
  await refuses(() => su.pull(), 409, 'dirty', /modifiés sur ce PC/);
  assert.strictEqual(head(), before, 'le code n\'a pas bougé');
  assert.strictEqual(fs.readFileSync(path.join(codeDir, 'server.js'), 'utf8'), '// serveur, modifié ici\n', 'la modification est toujours là');
  w(path.join(codeDir, 'server.js'), '// serveur\n');
  // un fichier non suivi ne gêne pas (node_modules, vendor-built, notes de travail)
  w(path.join(codeDir, 'brouillon.txt'), 'à moi\n');
  assert.strictEqual((await su.status()).blocked, null);

  // deux clics en même temps : un seul pull
  const both = await Promise.allSettled([su.pull(), su.pull()]);
  assert.deepStrictEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  assert.strictEqual(both.find((x) => x.status === 'rejected').reason.code, 'busy');
  r = both.find((x) => x.status === 'fulfilled').value;
  assert.deepStrictEqual([r.updated, r.from, r.to, r.total, r.fileCount], [true, before.slice(0, 7), c2, 2, 2]);
  assert.deepStrictEqual(r.commits.map((c) => c.id), [c2, c1]);
  assert.deepStrictEqual(r.files.slice().sort(), ['public/app/x.js', 'public/css/home.css']);
  assert.deepStrictEqual(r.needs, { install: false, build: false, restart: false, reload: true }, 'la page seule : recharger');
  assert.deepStrictEqual([r.built, builds.length, r.status.behind, r.status.blocked], [false, 0, 0, null]);
  assert.strictEqual(fs.readFileSync(path.join(codeDir, 'public', 'app', 'x.js'), 'utf8'), '// page 2\n');
  assert.ok(fs.existsSync(path.join(codeDir, 'brouillon.txt')), 'le fichier non suivi est toujours là');

  // ---------- l'éditeur a changé : reconstruit ; les modules : npm install demandé, pas lancé ----------
  push('feat(editor): tableau', { 'editor/cortex-docx.jsx': '// éditeur 2\n' });
  r = await su.pull();
  assert.deepStrictEqual([r.needs.build, r.needs.install, r.built, r.buildError, builds], [true, false, true, '', [codeDir]]);
  buildFails = true;
  push('feat(editor): image', { 'editor/cortex-docx.jsx': '// éditeur 3\n' });
  r = await su.pull();
  assert.deepStrictEqual([r.updated, r.built, r.buildError], [true, false, 'esbuild introuvable'], "l'échec de la construction est dit, le pull est fait");
  buildFails = false;
  push('chore: modules', { 'package.json': '{ "name": "cortex", "version": "1.1.0" }\n', 'editor/cortex-docx.jsx': '// éditeur 4\n', 'lib/vault.js': '// vault\n' });
  r = await su.pull();
  assert.deepStrictEqual(r.needs, { install: true, build: true, restart: true, reload: false });
  assert.deepStrictEqual([r.built, builds.length, r.version, r.status.version], [false, 2, '1.1.0', '1.1.0'], 'npm install reconstruira : pas deux fois');

  // ---------- la branche a un commit à elle : avance rapide seulement ----------
  const clean = head();
  w(path.join(codeDir, 'local.txt'), 'x\n');
  git(codeDir, 'add', 'local.txt');
  git(codeDir, 'commit', '--quiet', '-m', 'wip local');
  push('feat: pendant ce temps', { 'server.js': '// serveur 2\n' });
  s = await su.status({ fetch: true });
  assert.deepStrictEqual([s.ahead, s.behind, s.blocked.code], [1, 1, 'ahead']);
  const mine = head();
  await refuses(() => su.pull(), 409, 'ahead', /avance rapide/);
  assert.strictEqual(head(), mine, 'ni fusion ni rebase');
  git(codeDir, 'reset', '--quiet', '--hard', clean); // l'essai remet son faux dépôt en état : Cortex ne le fait jamais

  // ---------- une autre branche, aucune branche ----------
  git(codeDir, 'checkout', '--quiet', '-b', 'feature/essai');
  s = await su.status();
  assert.deepStrictEqual([s.branch, s.blocked.code], ['feature/essai', 'branch']);
  assert.match(s.blocked.message, /feature\/essai.*develop ou main/);
  await refuses(() => su.pull(), 409, 'branch');
  assert.strictEqual(git(codeDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/essai', 'Cortex ne change pas de branche');
  git(codeDir, 'checkout', '--quiet', '--detach');
  assert.strictEqual((await su.status()).blocked.code, 'detached');
  await refuses(() => su.pull(), 409, 'detached');
  git(codeDir, 'checkout', '--quiet', 'develop');
  // develop sans branche suivie
  git(codeDir, 'branch', '--unset-upstream');
  assert.strictEqual((await su.status({ fetch: true })).blocked.code, 'upstream');
  await refuses(() => su.pull(), 409, 'upstream');
  git(codeDir, 'branch', '--quiet', '--set-upstream-to=origin/develop');

  // ---------- le dépôt distant ne répond pas ----------
  git(codeDir, 'remote', 'set-url', 'origin', path.join(base, 'nulle-part.git'));
  await refuses(() => su.status({ fetch: true }), 502, 'network', /Impossible de joindre/);
  await refuses(() => su.pull(), 502, 'network');
  assert.strictEqual(head(), clean);
  assert.strictEqual(su.busy, false, 'libre après un échec');
  git(codeDir, 'remote', 'set-url', 'origin', origin);
  r = await su.pull();
  assert.deepStrictEqual([r.updated, r.needs.restart], [true, true]);

  // ---------- les routes ----------
  const vaultDir = path.join(base, 'vault');
  w(path.join(vaultDir, 'Idées.md'), '# Idées\n');
  process.env.CORTEX_CODE_DIR = codeDir;
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const call = async (method, p, headers = {}) => {
    const res = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : '{}' });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    assert.strictEqual((await call('GET', '/api/info')).body.selfUpdate, true, 'le menu montre « Mise à jour… »');
    let a = await call('GET', '/api/self-update');
    assert.deepStrictEqual([a.status, a.body.available, a.body.branch, a.body.version, a.body.behind], [200, true, 'develop', '1.1.0', 0]);
    const c3 = push('feat(page): troisième', { 'public/app/x.js': '// page 3\n' });
    a = await call('POST', '/api/self-update/check');
    assert.deepStrictEqual([a.status, a.body.behind, a.body.commits.map((c) => c.id)], [200, 1, [c3]]);
    // l'assistant : refusé à la porte (PC_ONLY), rien n'est lancé
    for (const [m, p] of [['GET', '/api/self-update'], ['POST', '/api/self-update/check'], ['POST', '/api/self-update/pull']]) {
      const x = await call(m, p, { 'X-Cortex-Chat': 'c1' });
      assert.deepStrictEqual([x.status, x.body], [403, { error: "Réservé à l'utilisateur, sur le PC où Cortex tourne." }], `assistant ${m} ${p}`);
    }
    assert.strictEqual((await env.rawFetch(srv.url + '/api/self-update/pull', { method: 'POST', headers: { 'X-Cortex': '1' }, body: '{}' })).status, 401, 'sans le secret local');
    assert.strictEqual((await fetch(srv.url + '/api/self-update/pull', { method: 'POST', body: '{}' })).status, 403, 'sans X-Cortex');
    assert.strictEqual((await call('POST', '/api/self-update/autre')).status, 404);
    assert.notStrictEqual(git(codeDir, 'rev-parse', '--short', 'HEAD'), c3, 'aucun de ces refus n\'a fait le pull');
    // un refus du module arrive en français, avec son code
    w(path.join(codeDir, 'server.js'), '// modifié\n');
    a = await call('POST', '/api/self-update/pull');
    assert.deepStrictEqual([a.status, a.body.code], [409, 'dirty']);
    assert.match(a.body.error, /modifiés sur ce PC \(server\.js\)/);
    git(codeDir, 'checkout', '--quiet', '--', 'server.js');

    // ---------- la fenêtre, dans Chromium (sombre : la page seule ; clair : le serveur) ----------
    let pw = null;
    try { pw = require('playwright'); } catch { skip('Playwright absent'); }
    let chrome = null;
    if (pw) try { chrome = await pw.chromium.launch(); } catch (e) { skip(e.message.split('\n')[0]); }
    if (chrome) {
      try {
        for (const theme of ['dark', 'light']) {
          if (theme === 'light') push('feat(serveur): une route', { 'lib/routes/x.js': '// route\n' });
          const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 }, deviceScaleFactor: 1 });
          await env.browserTrust(ctx, srv);
          await ctx.addInitScript((t) => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortexTheme', t); } catch { /* */ } }, theme);
          const page = await ctx.newPage();
          const errors = [];
          page.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
          page.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
          page.on('request', (q) => { if (!q.url().startsWith(srv.url) && !q.url().startsWith('data:')) errors.push('requête : ' + q.url()); });
          await page.goto(srv.url + '/', { waitUntil: 'load' });
          await page.waitForFunction(() => typeof openSelfUpdate === 'function' && state.selfUpdate === true);
          await page.click('#actNotes');
          await page.click('#vaultBtn');
          await page.click('#frameMenu [role=menuitem]:has-text("Mise à jour…")');
          await page.waitForSelector('#selfUpdModal:not(.hidden)');
          await page.waitForFunction(() => /1 commit à récupérer/.test(document.querySelector('#suStatus').textContent));
          assert.match(await page.textContent('#suInfo'), /Cortex 1\.1\.0 · branche develop · commit [0-9a-f]{7}/, theme);
          assert.strictEqual(await page.$$eval('#suCommits li', (els) => els.length), 1);
          assert.ok(await page.isEnabled('#suPull'), 'le bouton « Mettre à jour »');
          assert.strictEqual(await page.isVisible('#suResult'), false);
          await page.click('#suPull');
          await page.waitForSelector('#suResult:not([hidden])');
          const text = await page.textContent('#suResult');
          assert.match(text, /Cortex est à jour.*1 commit, 1 fichier changé/s, theme);
          assert.strictEqual(await page.isEnabled('#suPull'), false, 'plus rien à récupérer');
          if (theme === 'dark') {
            assert.match(text, /Seule la page a changé/);
            assert.deepStrictEqual(errors, [], 'aucune erreur de la page');
            await Promise.all([page.waitForNavigation(), page.click('#suReload')]);
            await page.waitForFunction(() => typeof openSelfUpdate === 'function');
          } else {
            assert.match(text, /Ferme Cortex et relance-le/);
            assert.strictEqual(await page.$('#suReload'), null);
            // rouverte : à jour, rien à faire
            await page.click('#selfUpdModal [data-close]');
            await page.evaluate(() => openSelfUpdate());
            await page.waitForFunction(() => /Cortex est à jour\./.test(document.querySelector('#suStatus').textContent));
            assert.strictEqual(await page.isVisible('#suResult'), false);
            // une branche de travail : dit pourquoi, bouton éteint
            git(codeDir, 'checkout', '--quiet', '-b', 'feature/page');
            await page.click('#suCheck');
            await page.waitForFunction(() => /feature\/page/.test(document.querySelector('#suStatus').textContent));
            assert.strictEqual(await page.isEnabled('#suPull'), false);
            git(codeDir, 'checkout', '--quiet', 'develop');
            await page.keyboard.press('Escape');
            await page.waitForSelector('#selfUpdModal.hidden', { state: 'attached' });
            assert.deepStrictEqual(errors, [], 'aucune erreur de la page');
          }
          await ctx.close();
        }
        // un Cortex dont le code n'est pas un dépôt git (application installée) : pas d'entrée dans le menu
        process.env.CORTEX_CODE_DIR = path.join(base, 'data');
        const plain = await startServer({ vaultDir, port: 0, log: () => {} });
        try {
          assert.strictEqual((await (await fetch(plain.url + '/api/info')).json()).selfUpdate, false);
          assert.deepStrictEqual(await (await fetch(plain.url + '/api/self-update')).json(), { available: false });
          const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
          await env.browserTrust(ctx, plain);
          const page = await ctx.newPage();
          await page.goto(plain.url + '/', { waitUntil: 'load' });
          await page.waitForFunction(() => typeof openSelfUpdate === 'function' && state.selfUpdate === false);
          await page.click('#actNotes');
          await page.click('#vaultBtn');
          await page.waitForSelector('#frameMenu [role=menuitem]:has-text("Réglages…")');
          assert.strictEqual(await page.$('#frameMenu [role=menuitem]:has-text("Mise à jour…")'), null, 'pas de « Mise à jour… » hors du code');
          await ctx.close();
        } finally { plain.close(); plain.server.closeAllConnections?.(); }
      } finally { await chrome.close(); }
    }
  } finally {
    srv.close(); srv.server.closeAllConnections?.();
  }

  // ---------- sur le serveur (CORTEX_SERVER=1) : rien, c'est scripts/vm/update.sh qui met à jour ----------
  process.env.CORTEX_CODE_DIR = codeDir;
  const vm = await startServer({ vaultDir, port: 0, log: () => {}, server: true });
  try {
    for (const [m, p] of [['GET', '/api/self-update'], ['POST', '/api/self-update/pull']]) {
      const res = await fetch(vm.url + p, { method: m, headers: { 'X-Cortex': '1' }, body: m === 'GET' ? undefined : '{}' });
      assert.strictEqual(res.status, 404, `serveur ${m} ${p}`);
    }
  } finally { vm.close(); vm.server.closeAllConnections?.(); delete process.env.CORTEX_CODE_DIR; }

  console.log(`test_self_update OK (${n} commits poussés dans le faux dépôt)`);
  process.exit(process.exitCode || 0); // les serveurs d'essai gardent des minuteries : inutile de les attendre
})().catch((e) => { console.error(e); process.exit(1); });
