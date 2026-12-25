// Écrire une note sur le téléphone (lib/phone-note.js, /api/phone-note/*, public/m/note-edit.js) : modifier, créer, annuler.
// La note changée ailleurs pendant qu'on tape, le réseau coupé, le double toucher, l'assistant refusé, et ce qui ne se
// modifie jamais d'ici. Vrai serveur, notes inventées, puis Chromium en iPhone 13 (sauté sans Playwright, échec avec
// CORTEX_TEST_BROWSER=1). CORTEX_SHOTS : un dossier pour les captures.
/* global document, window, innerWidth, innerHeight -- dans page.evaluate, côté page */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;

const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 25); }); } throw new Error('délai dépassé : ' + what); };

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'phonenote-'));
  const mount = fs.mkdtempSync(path.join(scratch, 'phonenote-cours-'));
  const file = (id) => path.join(dir, id + '.md');
  const read = (id) => fs.readFileSync(file(id), 'utf8');
  w(file('Idées'), '# Idées\n\nUne première idée.\n\nLe milieu.\n\nLa fin.\n');
  w(file('Windows'), '# Windows\r\n\r\nUne ligne.\r\n');
  w(file('Fiche'), '---\ntags: [cours]\n---\n# Fiche\n\nTexte.\n');
  w(file('Journal/2026-01-05'), '# 2026-01-05\n\nUn vieux jour.\n');
  w(file('Moi'), '# Moi\n\nProfil.\n'); w(file('Moi/Famille'), '# Famille\n\nFiche.\n');
  w(file('_templates/Cours'), '# {{title}}\n'); w(file('_brain/Interne'), '# Interne\n');
  w(file('Synthèse'), '---\ngenerated: cortex-auto\n---\n# Cours\n');
  w(file('Longue'), '# Longue\n\n' + 'x'.repeat(300001));
  w(path.join(mount, 'Cours.md'), '# Cours\n\nBranché.\n');
  fs.writeFileSync(path.join(dir, '.cortex.json'), JSON.stringify({ mounts: [{ name: '@Cours', path: mount }] })); env.trustMounts(dir);
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
  require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
  const srv = await require(repo + '/server').startServer({ vaultDir: dir, port: 0, log: () => {} });
  const get = async (id) => (await fetch(`${srv.url}/api/note?text=1&id=${encodeURIComponent(id)}`)).json();
  const post = async (what, body, more = {}) => { const r = await fetch(srv.url + '/api/phone-note/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...more }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const versions = async (id) => (await (await fetch(`${srv.url}/api/history?id=${encodeURIComponent(id)}`)).json()).versions.length;

  // ---------- modifier : la version lue, sinon rien ----------
  let n = await get('Idées');
  assert.strictEqual(n.writable, true);
  const first = n.content;
  let r = await post('edit', { id: 'Idées', content: first + 'Une de plus.\n', baseMtime: n.mtime });
  assert.deepStrictEqual([r.status, read('Idées'), await versions('Idées')], [200, first + 'Une de plus.\n', 1], "écrite, la version d'avant dans l'historique");
  const again = await post('edit', { id: 'Idées', content: first + 'Une de plus.\n', baseMtime: n.mtime });
  assert.deepStrictEqual([again.status, again.same], [200, true], 'renvoyée après une réponse perdue : la même');
  const late = await post('edit', { id: 'Idées', content: first + 'Autre chose.\n', baseMtime: n.mtime });
  assert.deepStrictEqual([late.status, late.conflict, late.content], [409, true, read('Idées')], 'changée depuis : refusée, avec le texte du disque');
  assert.strictEqual((await post('edit', { id: 'Idées', content: 'sans version' })).status, 400, 'sans dire de quoi elle part : jamais');
  for (const empty of ['', ' \n ', null, 3]) assert.strictEqual((await post('edit', { id: 'Idées', content: empty, baseMtime: r.mtime })).status, 400);
  assert.strictEqual((await post('edit', { id: 'Idées', content: 'x'.repeat(300001), baseMtime: r.mtime })).status, 413);
  // annuler : l'état exact, une fois, jamais par-dessus un autre changement
  assert.strictEqual((await post('undo', { undo: r.undo })).status, 200);
  assert.strictEqual(read('Idées'), first);
  assert.strictEqual((await post('undo', { undo: r.undo })).status, 404, 'une fois');
  n = await get('Idées');
  r = await post('edit', { id: 'Idées', content: first + 'Deux.\n', baseMtime: n.mtime });
  fs.appendFileSync(file('Idées'), 'Le PC.\n');
  assert.strictEqual((await post('undo', { undo: r.undo })).status, 409);
  assert.strictEqual(read('Idées'), first + 'Deux.\nLe PC.\n', 'rien de perdu');
  // une note du journal déjà là se modifie comme une autre
  n = await get('Journal/2026-01-05');
  assert.strictEqual((await post('edit', { id: n.id, content: n.content + 'Relu.\n', baseMtime: n.mtime })).status, 200);

  // ---------- ce qui ne se modifie jamais d'ici : ni proposé, ni accepté ----------
  for (const id of ['Moi', 'Moi/Famille', '_templates/Cours', 'Synthèse', '@Cours/Cours', 'Longue']) {
    n = await get(id);
    assert.ok(n.content, `${id} se lit`);
    assert.strictEqual(n.writable, undefined, id);
    assert.strictEqual((await post('edit', { id, content: 'écrasée', baseMtime: n.mtime })).status, 403, id);
  }
  for (const id of ['_brain/Interne', '../dehors', 'Nulle part', 'Mail/x', '']) assert.strictEqual((await post('edit', { id, content: 'x', baseMtime: 1 })).status, 404, id);
  assert.ok(!/écrasée/.test(fs.readFileSync(path.join(mount, 'Cours.md'), 'utf8') + read('Moi') + read('Longue')));
  // « en ligne uniquement » : ni lue ni écrite
  const cc = srv.vault.cloudCheck();
  const real = cc.isCloudOnly;
  cc.isCloudOnly = async () => true;
  n = await get('Fiche');
  assert.strictEqual((await post('edit', { id: 'Fiche', content: 'x', baseMtime: n.mtime })).status, 409);
  cc.isCloudOnly = real;
  // supprimée entre-temps : pas recréée en silence
  w(file('Partie'), '# Partie\n'); srv.vault._load(file('Partie'));
  n = await get('Partie'); fs.unlinkSync(file('Partie'));
  assert.strictEqual((await post('edit', { id: 'Partie', content: 'revenue', baseMtime: n.mtime })).status, 404);
  assert.ok(!fs.existsSync(file('Partie')));

  // ---------- créer : jamais par-dessus une autre ----------
  const once = 'a'.repeat(32);
  const [a, b] = await Promise.all([post('new', { title: 'Vacances', content: 'Lyon', once }), post('new', { title: 'Vacances', content: 'Lyon', once })]);
  assert.deepStrictEqual([a.id, b.id, read('Vacances')], ['Vacances', 'Vacances', '# Vacances\n\nLyon\n'], 'le double toucher : une note');
  r = await post('new', { title: 'vacances', content: 'Nice' });
  assert.deepStrictEqual([r.id, r.renamed, read('Vacances')], ['vacances (2)', true, '# Vacances\n\nLyon\n']);
  assert.strictEqual((await post('undo', { undo: r.undo })).removed, true);
  assert.deepStrictEqual([fs.existsSync(file('vacances (2)')), fs.existsSync(file('Vacances'))], [false, true]);
  assert.strictEqual((await post('new', { title: 'CON', content: 'x' })).id, 'CON (note)', 'un nom que Windows accepte');
  assert.strictEqual((await post('new', { title: '../../Dehors', content: 'x' })).id, 'Dehors');
  for (const title of ['', ' .. ', '2026-12-30', '2026-01-05']) assert.strictEqual((await post('new', { title, content: 'x' })).status, 400, `refusé : « ${title} »`);
  assert.ok(!fs.existsSync(file('2026-12-30')) && !fs.existsSync(file('Journal/2026-12-30')), "jamais le journal d'un autre jour");

  // ---------- l'assistant : rien ----------
  const before = read('Idées');
  n = await get('Idées');
  for (const [what, body] of [['edit', { id: 'Idées', content: 'x', baseMtime: n.mtime }], ['new', { title: 'Du modèle', content: 'x' }], ['undo', { undo: a.undo }]]) assert.strictEqual((await post(what, body, { 'X-Cortex-Chat': 'c1' })).status, 403, what);
  assert.deepStrictEqual([read('Idées'), fs.existsSync(file('Du modèle')), fs.existsSync(file('Vacances'))], [before, false, true]);

  // ---------- le téléphone ----------
  let chrome = null;
  let pw;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error(`navigateur exigé (CORTEX_TEST_BROWSER=1) : ${e.message}`);
    console.log('phone note: OK (navigateur sauté)');
    process.exit(0);
  }
  const errors = [];
  async function open(more = {}) {
    const ctx = await chrome.newContext({ ...pw.devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce', ...more });
    await env.browserTrust(ctx, srv);
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    m.on('pageerror', (e) => errors.push(e.message));
    m.sent = [];
    m.on('request', (q) => { if (q.url().includes('/api/phone-note/')) m.sent.push(q.url().split('/').pop()); });
    await m.goto(srv.url + '/m.html');
    await m.click('#notesBtn');
    await m.waitForSelector('#nlist .nitem');
    return m;
  }
  const snap = async (m, name) => { if (process.env.CORTEX_SHOTS) await m.screenshot({ path: path.join(process.env.CORTEX_SHOTS, name + '.png') }); };
  const gone = (m) => m.waitForSelector('#writeBox', { state: 'hidden' });
  const says = (m, sel, re) => m.waitForFunction(([s, x]) => new RegExp(x, 's').test(document.querySelector(s)?.innerText || ''), [sel, re.source]);
  const openNote = async (m, title) => { await m.locator('#nlist .nitem', { hasText: title }).first().click(); await m.waitForFunction((t) => document.querySelector('#ntitle').textContent === t && document.querySelector('#nbody').innerText.trim() && !/Chargement/.test(document.querySelector('#nbody').innerText), title); };
  const edit = async (m, title) => { await openNote(m, title); await m.click('#nedit'); await m.waitForSelector('#writeBox:not([hidden])'); };
  const kept = (m) => m.evaluate(() => localStorage.getItem('cortexNotes'));

  const SCENES = {
    async 'modifier : le texte seul, « Annuler », les propriétés gardées'() {
      w(file('Fiche'), '---\ntags: [cours]\n---\n# Fiche\n\nTexte.\n'); srv.vault._load(file('Fiche'));
      const m = await open();
      await edit(m, 'Fiche');
      assert.strictEqual(await m.inputValue('#wText'), '# Fiche\n\nTexte.\n', "l'en-tête de la note n'est pas à l'écran");
      assert.strictEqual(await m.isVisible('#wTitle'), false);
      assert.strictEqual(await m.isDisabled('#wSave'), true, 'rien de changé : rien à enregistrer');
      await m.fill('#wText', '# Fiche\n\nTexte corrigé.\n');
      await snap(m, 'note-modifier');
      // le double toucher : un seul envoi
      await m.evaluate(() => { const b = document.querySelector('#wSave'); b.click(); b.click(); });
      await gone(m);
      await says(m, '#nbody', /Texte corrigé/);
      assert.deepStrictEqual([m.sent, read('Fiche'), await kept(m)], [['edit'], '---\ntags: [cours]\n---\n# Fiche\n\nTexte corrigé.\n', null]);
      await says(m, '#dadded', /Note enregistrée/);
      await snap(m, 'note-enregistree');
      await m.click('#dadded .added-undo');
      await says(m, '#nbody', /Texte\./);
      await says(m, '#dadded', /Version d'avant remise/);
      assert.strictEqual(read('Fiche'), '---\ntags: [cours]\n---\n# Fiche\n\nTexte.\n');
      await m.context().close();
    },
    async 'les fins de ligne de Windows restent'() {
      const m = await open();
      await edit(m, 'Windows');
      await m.fill('#wText', '# Windows\n\nUne ligne.\nDeux.\n');
      await m.click('#wSave'); await gone(m);
      assert.strictEqual(read('Windows'), '# Windows\r\n\r\nUne ligne.\r\nDeux.\r\n');
      await m.context().close();
    },
    async 'pas de crayon là où rien ne se modifie'() {
      const m = await open();
      await openNote(m, 'Fiche');
      assert.ok(await m.isVisible('#nedit'));
      for (const id of ['Moi', '@Cours/Cours', 'Synthèse']) {
        await m.evaluate((x) => window.openNoteView(x), id);
        await m.waitForFunction((x) => window.eval('nstate').open?.id === x, id);
        assert.strictEqual(await m.isVisible('#nedit'), false, id);
      }
      await m.context().close();
    },
    async 'changée ailleurs pendant la saisie : réunie, ou à toi de choisir'() {
      const base = '# Idées\n\nUne première idée.\n\nLe milieu.\n\nLa fin.\n';
      const set = (t) => { w(file('Idées'), t); srv.vault._load(file('Idées')); };
      set(base);
      const m = await open();
      await edit(m, 'Idées');
      await m.fill('#wText', base.replace('première', 'belle'));
      set(base.replace('La fin.', 'La fin, vue du PC.')); // un autre endroit
      await m.click('#wSave'); await gone(m);
      assert.strictEqual(read('Idées'), base.replace('première', 'belle').replace('La fin.', 'La fin, vue du PC.'), 'les deux y sont');
      // le même endroit : rien d'écrit, rien de perdu, il choisit
      for (const [pick, want] of [['mine', 'du téléphone'], ['theirs', 'du PC'], ['both', 'du téléphone']]) {
        set(base);
        await m.click('#nback'); await edit(m, 'Idées');
        await m.fill('#wText', base.replace('milieu', 'milieu du téléphone'));
        set(base.replace('milieu', 'milieu du PC'));
        await m.click('#wSave');
        await m.waitForSelector('#wSay [data-wpick]');
        assert.strictEqual(await m.locator('#dadded.show').count(), 0, "l'« Annuler » d'avant n'est plus là");
        assert.strictEqual(read('Idées'), base.replace('milieu', 'milieu du PC'), 'rien écrasé');
        assert.match(await m.inputValue('#wText'), /milieu du téléphone/, 'rien perdu');
        if (pick === 'mine') await snap(m, 'note-deux-versions');
        await m.click(`#wSay [data-wpick="${pick}"]`); await gone(m);
        assert.ok(read('Idées').includes(want), pick);
        if (pick === 'both') assert.ok(read('Idées').includes('milieu du PC'));
        // le texte laissé de côté est dans l'historique
        const left = pick === 'mine' ? 'du PC' : 'du téléphone';
        if (pick !== 'both') { const v = srv.vault.history.list('Idées').map((x) => srv.vault.history.get('Idées', x.ts)); assert.ok(v.some((t) => t.includes('milieu ' + left)), `${left} gardé`); }
      }
      await m.context().close();
    },
    async 'réseau coupé : le texte reste, même la page rechargée'() {
      const base = '# Fiche\n\nTexte.\n';
      w(file('Fiche'), base); srv.vault._load(file('Fiche'));
      const m = await open();
      await edit(m, 'Fiche');
      await m.fill('#wText', base + 'Écrit dans le métro.\n');
      await m.route('**/api/phone-note/edit', (x) => x.abort());
      await m.click('#wSave');
      await says(m, '#wSay', /Pas enregistrée/);
      assert.strictEqual(await m.isDisabled('#wSave'), false, 'il peut réessayer');
      await snap(m, 'note-reseau-coupe');
      await m.reload();
      await m.click('#notesBtn');
      await m.waitForSelector('#nkept [data-wkept]');
      await snap(m, 'note-a-reprendre');
      await m.unroute('**/api/phone-note/edit');
      await m.click('#nkept [data-wkept]');
      await m.waitForSelector('#writeBox:not([hidden])');
      assert.strictEqual(await m.inputValue('#wText'), base + 'Écrit dans le métro.\n');
      assert.strictEqual(read('Fiche'), base);
      await m.click('#wSave'); await gone(m);
      assert.strictEqual(read('Fiche'), base + 'Écrit dans le métro.\n');
      await m.waitForSelector('#nkept [data-wkept]', { state: 'detached' });
      await m.context().close();
    },
    async 'supprimée ailleurs pendant la saisie : une nouvelle note, au toucher'() {
      w(file('Partie'), '# Partie\n'); srv.vault._load(file('Partie'));
      const m = await open();
      await edit(m, 'Partie');
      await m.fill('#wText', '# Partie\n\nTout ce que je tape.\n');
      srv.vault.remove('Partie');
      await m.click('#wSave');
      await m.waitForSelector('#wSay [data-wnew]');
      assert.strictEqual(fs.existsSync(file('Partie')), false, 'pas recréée toute seule');
      await m.click('#wSay [data-wnew]');
      await m.click('#wSave'); await gone(m);
      assert.strictEqual(read('Partie'), '# Partie\n\nTout ce que je tape.\n');
      assert.strictEqual(await kept(m), null);
      await m.context().close();
    },
    async 'la session finie : la page d\'écriture revient avec son texte'() {
      const m = await open();
      await m.click('#nnew'); await m.fill('#wTitle', 'Après'); await m.fill('#wText', 'la connexion');
      await m.route('**/api/phone-note/new', (x) => x.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Session finie."}' }));
      await m.click('#wSave'); await m.waitForURL(/login\.html/);
      await m.goto(srv.url + '/m.html');
      await m.waitForSelector('#writeBox:not([hidden])');
      assert.deepStrictEqual([await m.inputValue('#wTitle'), await m.inputValue('#wText'), fs.existsSync(file('Après'))], ['Après', 'la connexion', false]);
      await m.context().close();
    },
    async 'écrite, mais la réponse perdue : pas deux fois'() {
      const m = await open();
      await m.click('#nnew');
      await m.fill('#wTitle', 'Liste de courses'); await m.fill('#wText', 'Du pain');
      let cut = true;
      await m.route('**/api/phone-note/new', async (x) => { if (!cut) return x.continue(); cut = false; await x.fetch(); return x.abort(); });
      await m.click('#wSave'); await says(m, '#wSay', /Pas enregistrée|pas sûr/);
      await m.click('#wSave'); await gone(m);
      assert.deepStrictEqual([fs.existsSync(file('Liste de courses')), fs.existsSync(file('Liste de courses (2)'))], [true, false]);
      await m.context().close();
    },
    async 'nouvelle note : titre obligatoire, ouverte ensuite, « Annuler »'() {
      const m = await open();
      await m.click('#nnew');
      await m.waitForSelector('#writeBox:not([hidden])');
      assert.strictEqual(await m.evaluate(() => document.activeElement.id), 'wTitle');
      await m.fill('#wText', 'Sans titre');
      assert.strictEqual(await m.isDisabled('#wSave'), true);
      await m.fill('#wTitle', 'Projet jardin');
      await snap(m, 'note-nouvelle');
      await m.evaluate(() => { const b = document.querySelector('#wSave'); b.click(); b.click(); });
      await gone(m);
      await m.waitForFunction(() => document.querySelector('#ntitle').textContent === 'Projet jardin');
      assert.deepStrictEqual([m.sent, read('Projet jardin')], [['new'], '# Projet jardin\n\nSans titre\n']);
      await m.click('#dadded .added-undo');
      await m.waitForSelector('#nlist .nitem');
      await until(() => !fs.existsSync(file('Projet jardin')), 'retirée');
      // un titre déjà pris : à côté, et c'est dit
      await m.click('#nnew'); await m.fill('#wTitle', 'Vacances'); await m.fill('#wText', 'Encore'); await m.click('#wSave'); await gone(m);
      await says(m, '#dadded', /Vacances \(2\)/);
      assert.strictEqual(read('Vacances'), '# Vacances\n\nLyon\n');
      // un jour : le journal ne se crée pas d'ici, le texte reste
      await m.goBack();
      await m.click('#nnew'); await m.fill('#wTitle', '2026-12-30'); await m.fill('#wText', 'x'); await m.click('#wSave');
      await says(m, '#wSay', /journal/);
      assert.strictEqual(await m.inputValue('#wText'), 'x');
      await m.context().close();
    },
    async 'Retour garde le texte ; « Abandonner » le retire'() {
      const m = await open();
      await m.click('#nnew'); await m.fill('#wTitle', 'Brouillon'); await m.fill('#wText', 'À finir');
      await m.goBack(); await gone(m);
      assert.ok(await m.isVisible('#nfind'), 'on revient aux notes');
      await m.click('#nkept [data-wkept]');
      assert.deepStrictEqual([await m.inputValue('#wTitle'), await m.inputValue('#wText')], ['Brouillon', 'À finir']);
      await m.click('#wDrop'); assert.ok(await m.isVisible('#writeBox'), 'deux touchers');
      await m.click('#wDrop'); await gone(m);
      assert.strictEqual(await kept(m), null);
      assert.strictEqual(await m.locator('#nkept [data-wkept]').count(), 0);
      assert.strictEqual(fs.existsSync(file('Brouillon')), false);
      // ouverte puis fermée sans rien changer : rien de gardé
      await edit(m, 'Fiche'); await m.click('#wClose'); await gone(m);
      assert.strictEqual(await kept(m), null);
      await m.context().close();
    },
    async 'cibles de 44 px, clavier ouvert, rien ne dépasse, clair et sombre'() {
      const wrong = [];
      for (const colorScheme of ['light', 'dark']) for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
        const m = await open({ colorScheme, viewport });
        const look = async (name) => {
          for (const x of await m.evaluate(() => {
            const bad = [];
            const top = document.querySelector('#writeBox:not([hidden])') || document.querySelector('#notes');
            for (const el of top.querySelectorAll('button, input, textarea')) {
              if (!el.checkVisibility()) continue;
              const r2 = el.getBoundingClientRect();
              if (r2.bottom < 0 || r2.top > innerHeight) continue;
              if (r2.width < 43.5 || r2.height < 43.5) bad.push(`${el.id || el.className} ${Math.round(r2.width)}×${Math.round(r2.height)}`);
              if (/INPUT|TEXTAREA/.test(el.tagName) && parseFloat(window.getComputedStyle(el).fontSize) < 16) bad.push(`${el.id} : zoom de Safari`);
            }
            if (document.documentElement.scrollWidth > innerWidth) bad.push('dépasse');
            return bad;
          })) wrong.push(`${name} ${colorScheme} ${viewport.width} : ${x}`);
        };
        await look('liste');
        await edit(m, 'Fiche'); await look('modifier');
        // le clavier de l'iPhone : la page n'a plus que 300 px ; la barre et la zone de texte restent dedans
        await m.evaluate(() => { document.documentElement.style.setProperty('--vvh', '300px'); });
        const fit = await m.evaluate(() => ['#wSave', '#wText'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom)));
        assert.ok(fit.every((y) => y <= 301) && await m.evaluate(() => document.querySelector('#wText').clientHeight) > 90, `au-dessus du clavier : ${fit}`);
        await m.evaluate(() => { document.documentElement.style.removeProperty('--vvh'); });
        await m.click('#wClose'); await gone(m); await look('lue');
        if (viewport.width === 390) await snap(m, `note-lue-${colorScheme}`);
        await m.click('#nback'); await m.click('#nnew'); await look('nouvelle');
        if (viewport.width === 390) await snap(m, `note-nouvelle-${colorScheme}`);
        await m.context().close();
      }
      assert.deepStrictEqual(wrong, []);
    },
  };
  const bad = [];
  for (const [name, run] of Object.entries(SCENES)) {
    if (process.env.CORTEX_NOTE_SCENE && !name.includes(process.env.CORTEX_NOTE_SCENE)) continue;
    try { await run(); } catch (e) { bad.push(`${name} : ${e.message}\n${(e.stack.match(/test_phone_note\.js:\d+/g) || []).join(' ')}`); }
  }
  await chrome.close();
  if (bad.length || errors.length) { console.error(`${bad.length} en échec\n- ${bad.join('\n- ')}\n${errors.join('\n')}`); process.exit(1); }
  console.log('phone note: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
