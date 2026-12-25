// Les notes par dossier sur le téléphone : GET /api/notes?folder= (lib/note-folders.js) et public/m/note-folders.js ;
// et, dans la même page, les projets (GET /api/projects) et les pages à lire (GET /api/read-later).
// Un niveau à la fois, le journal du plus récent au plus ancien, ce que l'arbre du PC cache reste caché, et Retour remonte
// d'un dossier. Vrai serveur, notes inventées, puis Chromium en iPhone 13 (sauté sans Playwright, échec avec
// CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : un dossier pour les captures.
/* global document, dirs -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'phonedir-'));
  const mount = fs.mkdtempSync(path.join(scratch, 'phonedir-cours-'));
  const file = (id) => path.join(dir, id + '.md');
  for (const id of ['Accueil', 'Lycée/Maths/Chapitre 10', 'Lycée/Maths/Chapitre 2', 'Lycée/Philo', 'Journal/2026-01-05', 'Journal/2026-02-01', 'Journal/Bilans/Semaine', 'Hubs/Lycée', 'Thèmes/x', '_templates/Cours', '_brain/Interne']) w(file(id), `# ${id.split('/').pop()}\n\nTexte.\n`);
  for (let i = 1; i <= 40; i++) w(file(`Recettes/Recette ${i}`), `# Recette ${i}\n\nTexte.\n`);
  w(file('Projets/Exposé'), '---\necheance: 2020-03-01\n---\n# Exposé\n\n- [x] Choisir le sujet\n- [ ] Écrire <b>le plan</b> 📅 2020-02-01\n- [ ] Relire\n');
  w(file('Projets/Jardin'), '# Jardin\n');
  w(file('Projets/Vieux'), '---\nstatut: terminé\n---\n# Vieux\n');
  w(file('Lire plus tard/Les marées'), '---\ntitle: Les marées\nsource: https://www.exemple.fr/marees\nsaved: 2026-01-04\ntags: [lire-plus-tard]\n---\nTexte des marées.\n');
  w(path.join(mount, 'Droit', 'Contrats.md'), '# Contrats\n\nBranché.\n');
  const hidden = fs.mkdtempSync(path.join(scratch, 'phonedir-cache-'));
  w(path.join(hidden, 'Secret.md'), '# Secret\n');
  fs.writeFileSync(path.join(dir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: mount, label: 'Cours de droit' }, { name: '@Cache', path: hidden, hidden: true }] })); env.trustMounts(dir);
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: dir, port: 0, log: () => {} });
  const ask = async (f) => { const r = await fetch(`${srv.url}/api/notes?folder=${encodeURIComponent(f)}`); return { status: r.status, ...(await r.json()) }; };
  const seen = (r) => [r.folders.map((x) => `${x.path}|${x.name}|${x.count}`), r.notes.map((x) => x.id)];

  // le haut : ses dossiers, puis les dossiers branchés sous leur nom ; ni les pages de Cortex ni ce qui est caché
  const top = await ask('');
  assert.deepStrictEqual(seen(top)[0].filter((x) => !/^Moi/.test(x)), ['Journal|Journal|3', 'Lire plus tard|Lire plus tard|1', 'Lycée|Lycée|3', 'Projets|Projets|3', 'Recettes|Recettes|40', '@Cours|Cours de droit|1']);
  assert.ok(top.notes.some((x) => x.id === 'Accueil'));
  assert.deepStrictEqual(seen(await ask('Lycée')), [['Lycée/Maths|Maths|2'], ['Lycée/Philo']]);
  assert.deepStrictEqual(seen(await ask('Lycée/Maths'))[1], ['Lycée/Maths/Chapitre 2', 'Lycée/Maths/Chapitre 10'], 'les nombres dans leur ordre');
  assert.deepStrictEqual(seen(await ask('Journal')), [['Journal/Bilans|Bilans|1'], ['Journal/2026-02-01', 'Journal/2026-01-05']], 'le dernier jour en premier');
  assert.deepStrictEqual(seen(await ask('@Cours/Droit'))[1], ['@Cours/Droit/Contrats']);
  for (const no of ['Lyc', 'Nulle part', '..', '../..', '_brain', '_templates', 'Hubs', '.trash', '@Cache']) assert.strictEqual((await ask(no)).status, 404, no);
  // jamais le texte d'une note, jamais un chemin du PC
  assert.ok(!JSON.stringify(top).includes(dir.replace(/\\/g, '\\\\')) && !/Texte\./.test(JSON.stringify(top)));
  // un très grand dossier : coupé, et c'est dit
  const { level, MAX } = require(repo + '/lib/note-folders');
  const big = level({ mounts: [], notes: new Map(Array.from({ length: MAX + 5 }, (_, i) => [`G/n${i}`, { id: `G/n${i}`, title: `n${i}` }])) }, 'G', (n) => n.id);
  assert.deepStrictEqual([big.notes.length, big.more], [MAX, 5]);

  // les projets et les pages à lire : lus seulement
  const json = async (p) => (await fetch(srv.url + p)).json();
  const { projects } = await json('/api/projects');
  assert.deepStrictEqual(projects.map((x) => [x.name, x.done, x.total, x.archived]).sort(), [['Exposé', 1, 3, false], ['Jardin', 0, 0, false], ['Vieux', 0, 0, true]]);
  assert.deepStrictEqual((await json('/api/read-later')).pages, [{ id: 'Lire plus tard/Les marées', title: 'Les marées', site: 'exemple.fr', saved: '2026-01-04' }]);

  let chrome = null;
  let pw;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
    console.log('phone folders: OK (navigateur sauté)');
    process.exit(0);
  }
  const errors = [];
  const wrong = [];
  for (const [colorScheme, width, height] of [['light', 390, 844], ['dark', 390, 844], ['light', 320, 568], ['dark', 260, 563]]) { // 260 : « aA » de Safari à 150 %
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    const at = (name) => m.waitForFunction((n) => { const x = document.querySelector('#ndir'); return n === null ? x.hidden && !document.querySelector('#nfind').hidden : !x.hidden && document.querySelector('#ndirName').textContent === n && document.querySelector('#ndirList button'); }, name);
    const go = (name) => m.locator('#ndirList [data-dir]', { hasText: name }).click();
    const look = async (where) => {
      if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `dossiers-${where}-${colorScheme}-${width}.png`) });
      for (const x of await m.evaluate(() => [...document.querySelectorAll('#notes button')].filter((b) => b.checkVisibility()).map((b) => [b.id || b.textContent, b.getBoundingClientRect()]).filter(([, r]) => r.width < 43.5 || r.height < 43.5).map(([n]) => n)
        .concat([document.documentElement, ...document.querySelectorAll('#nfind, #ndir')].some((x) => x.scrollWidth > x.clientWidth) ? ['dépasse'] : []))) wrong.push(`${where} ${colorScheme} ${width} : ${x}`);
    };
    await m.goto(srv.url + '/m.html');
    await m.click('#notesBtn'); await m.waitForSelector('#nlist .nitem'); await look('notes');
    await m.click('#nfolders'); await at('Dossiers'); await look('haut');
    await go('Lycée'); await at('Lycée');
    await go('Maths'); await at('Maths'); await look('maths');
    // une note, puis Retour, un niveau à la fois : par le geste, puis par le bouton
    await m.locator('#ndirList .nitem', { hasText: 'Chapitre 2' }).click();
    await m.waitForFunction(() => /Texte/.test(document.querySelector('#nbody').innerText));
    assert.strictEqual(await m.isVisible('#ndir'), false);
    await m.goBack(); await at('Maths');
    await m.goBack(); await at('Lycée');
    await m.click('#ndirBack'); await at('Dossiers');
    // le défilement revient où il était
    await go('Recettes'); await at('Recettes');
    await m.locator('#ndirList .nitem', { hasText: 'Recette 30' }).scrollIntoViewIfNeeded();
    await m.waitForFunction(() => dirs.at(-1).top > 0);
    const y = await m.$eval('#ndir', (x) => x.scrollTop);
    await m.locator('#ndirList .nitem', { hasText: 'Recette 30' }).click(); await m.waitForSelector('#nread:not([hidden])');
    await m.goBack(); await at('Recettes');
    assert.ok(Math.abs(await m.$eval('#ndir', (x) => x.scrollTop) - y) < 3, 'au même endroit');
    // une note ajoutée ailleurs apparaît sans rien toucher
    const added = `Recettes/Ajoutée ${colorScheme}${width}`;
    w(file(added), '# Nouvelle\n');
    await m.waitForFunction((id) => [...document.querySelectorAll('#ndirList .nitem')].some((b) => b.dataset.nid === id), added);
    // un autre onglet, puis Notes : la liste, pas un dossier oublié ; Retour ramène à Aujourd'hui
    await m.click('#today'); await m.waitForSelector('#day:not([hidden])');
    await m.click('#notesBtn'); await at(null);
    await m.goBack(); await m.waitForSelector('#day:not([hidden])');
    // les projets : où ils en sont, le retard, jamais un projet fini ; touché, sa note s'ouvre
    await m.click('#notesBtn'); await at(null);
    await m.click('#nprojects'); await at('Projets'); await look('projets');
    const say = await m.innerText('#ndirList');
    assert.match(say, /Exposé\s+1 sur 3 · pour .*2020\s+Ensuite : Écrire <b>le plan<\/b>, .*2020/);
    assert.match(say, /Jardin\s+Pas encore de tâche/); assert.ok(!/Vieux/.test(say));
    assert.strictEqual(await m.locator('#ndirList .late').count(), 2);
    await m.locator('#ndirList .nitem', { hasText: 'Exposé' }).click(); await m.waitForSelector('#nbody .tick, #nbody input[type=checkbox]');
    await m.goBack(); await at('Projets'); await m.goBack(); await at(null);
    // les pages gardées
    await m.click('#nreads'); await at('À lire'); await look('a-lire');
    assert.match(await m.innerText('#ndirList'), /Les marées\s+exemple\.fr · /);
    await m.locator('#ndirList .nitem').first().click(); await m.waitForFunction(() => /Texte des marées/.test(document.querySelector('#nbody').innerText));
    await m.goBack(); await at('À lire'); await m.click('#ndirBack'); await at(null);
    // le réseau coupé : dit, et Réessayer
    await m.route('**/api/notes?folder=*', (x) => x.abort());
    await m.click('#nfolders'); await m.waitForSelector('#ndirList [data-dretry]');
    await m.unroute('**/api/notes?folder=*');
    await m.click('#ndirList [data-dretry]'); await at('Dossiers');
    await ctx.close();
  }
  await chrome.close();
  assert.deepStrictEqual([wrong, errors], [[], []]);
  console.log('phone folders: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
