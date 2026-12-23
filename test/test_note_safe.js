// Un texte tapé n'est jamais perdu : enregistré avant chaque changement d'écran, gardé si l'écriture échoue, et réuni
// ou demandé quand un autre PC a changé la même note (public/note-merge.js, public/app/editor.js, PUT /api/note).
/* global document, state, openNote, uploadImage */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const M = require(repo + '/public/note-merge');

// ---------- réunir deux versions, sans page ----------
const base = 'un\ndeux\ntrois\nquatre\ncinq\n';
assert.strictEqual(M.merge(base, base.replace('un', 'UN'), base.replace('cinq', 'CINQ')), 'UN\ndeux\ntrois\nquatre\nCINQ\n');
assert.strictEqual(M.merge(base, base + 'six\n', base.replace('un\n', 'zéro\nun\n')), 'zéro\n' + base + 'six\n');
assert.strictEqual(M.merge(base, base.replace('deux\n', ''), base.replace('quatre', '4')), 'un\ntrois\n4\ncinq\n');
assert.strictEqual(M.merge(base, base.replace('trois', 'A'), base.replace('trois', 'B')), null, 'la même ligne : à l\'utilisateur de choisir');
assert.strictEqual(M.merge(base, base + 'A\n', base + 'B\n'), null, 'deux ajouts au même endroit');
assert.strictEqual(M.merge(base, base.replace('deux', 'A'), base.replace('trois', 'B')), null, 'deux lignes voisines : dans le doute, demandé');
assert.strictEqual(M.merge(base, base, 'autre\n'), 'autre\n');
assert.strictEqual(M.merge(base, 'autre\n', base), 'autre\n');
assert.strictEqual(M.merge(base, 'pareil\n', 'pareil\n'), 'pareil\n');
assert.strictEqual(M.merge('a\r\nb\r\nc\r\n', 'A\r\nb\r\nc\r\n', 'a\r\nb\r\nC\r\n'), 'A\r\nb\r\nC\r\n', 'les fins de ligne restent');
assert.strictEqual(M.both('a\nb\n', 'a\nc\n'), 'a\nb\n\nc\n');
assert.strictEqual(M.both('a\nb\n', 'b\na\n'), 'a\nb\n', 'rien de plus dans l\'autre');
assert.strictEqual(require(repo + '/lib/conflicts').mergeDraft, M.both, 'une seule règle pour les deux fenêtres');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('texte jamais perdu : règles et serveur OK, navigateur sauté, ' + why);
};
const until = async (fn, what, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };

(async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'note-safe-'));
  const file = (id) => path.join(root, id + '.md');
  const disk = (id) => fs.readFileSync(file(id), 'utf8');
  const LONG = '# Cours\n\nPremière ligne.\n\nMilieu.\n\nDernière ligne.\n';
  for (const [id, text] of [['Cours', LONG], ['Beta', '# Beta\n\nb\n'], ['Gamma', '# Gamma\n\ng\n'], ['Choix', '# Choix\n\nligne\n']]) fs.writeFileSync(file(id), text);
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const api = (p, method = 'GET', body) => fetch(`http://127.0.0.1:${srv.port}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...await r.json() }));
  const versions = async (id) => {
    const { versions: l } = await api('/api/history?id=' + encodeURIComponent(id));
    return Promise.all(l.map((v) => srv.vault.history.get(id, v.ts)));
  };
  try {
    // ---------- le serveur ----------
    const seen = await api('/api/note?id=Cours');
    fs.writeFileSync(file('Cours'), LONG + 'Écrit ailleurs.\n'); // OneDrive vient de poser la version d'un autre PC
    let r = await api('/api/note', 'PUT', { id: 'Cours', content: LONG + 'Écrit ici.\n', baseMtime: seen.mtime });
    assert.strictEqual(r.status, 409);
    assert.deepStrictEqual([r.conflict, r.content, r.mtime], [true, LONG + 'Écrit ailleurs.\n', fs.statSync(file('Cours')).mtimeMs]);
    assert.strictEqual(disk('Cours'), LONG + 'Écrit ailleurs.\n', 'rien d\'écrit par-dessus');
    r = await api('/api/note', 'PUT', { id: 'Cours', content: LONG + 'Les deux.\n', baseMtime: r.mtime, aside: 'Mon texte à moi.\n' });
    assert.deepStrictEqual([r.status, disk('Cours')], [200, LONG + 'Les deux.\n']);
    const kept = await versions('Cours');
    assert.ok(kept.includes('Mon texte à moi.\n') && kept.includes(LONG + 'Écrit ailleurs.\n'), 'les deux textes écartés sont dans l\'historique');
    assert.strictEqual((await api('/api/note', 'PUT', { id: 'Cours', content: LONG })).status, 200, 'sans baseMtime : comme avant');
    const again = fs.statSync(file('Cours')); fs.utimesSync(file('Cours'), again.atime, new Date(Date.now() + 5000));
    assert.strictEqual((await api('/api/note', 'PUT', { id: 'Cours', content: LONG, baseMtime: 1 })).status, 200, 'le même texte : aucun conflit');
    fs.rmSync(file('Gamma'));
    assert.strictEqual((await api('/api/note', 'PUT', { id: 'Gamma', content: '# Gamma\n\ntapé\n', baseMtime: 1 })).status, 200, 'effacée ailleurs : le texte tapé la recrée');

    let pw;
    try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
    let chrome;
    try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
    try { await inPage(chrome); } finally { await chrome.close(); }
    console.log('OK texte jamais perdu (règles, serveur, page)');
  } finally { await srv.close(); }

  async function inPage(chrome) {
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortex.mode', '"edit"'); } catch { /* */ } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.log('ERREUR', e.stack); });
    page.on('dialog', (d) => d.accept()); // « Quitter la page ? »
    const url = `http://localhost:${srv.port}/`;
    const start = async (hash = '') => { await page.goto('about:blank'); await page.goto(url + hash, { waitUntil: 'load' }); await until(() => page.evaluate(() => state.notes.length >= 4), 'les notes'); };
    const open = async (id) => { await page.evaluate((x) => openNote(x), id); await until(() => page.evaluate((x) => state.current?.id === x, id), id); };
    const text = () => page.inputValue('#editor');
    const add = async (t) => { await page.focus('#editor'); await page.keyboard.press('Control+End'); await page.keyboard.type(t); };
    const clean = () => until(() => page.evaluate(() => !state.current?.dirty), 'enregistrée');
    const here = () => page.evaluate(() => state.current?.id);
    const band = () => page.$eval('#noteBand', (e) => (e.getClientRects().length ? e.textContent.replace(/\s+/g, ' ').trim() : ''));
    let down = false;
    await page.route('**/api/note', (r) => (down && r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await start();

    // ---- tapé puis quitté aussitôt, par chaque chemin ----
    const ways = {
      'une autre note': () => page.evaluate(() => { openNote('Beta'); }),
      'Aujourd\'hui': () => page.click('#actHome'),
      Mails: () => page.click('#actMails'),
      'la fermeture de l\'onglet': () => page.keyboard.press('Control+w').then(() => page.evaluate(() => state.current && document.querySelector('#tabList .active .tab-x')?.click())),
      'le geste Retour': () => page.goBack(),
    };
    let n = 0;
    for (const [name, go] of Object.entries(ways)) {
      await open('Beta'); await open('Cours');
      const t = `mot${++n}`;
      await add(t);
      await go();
      await until(async () => (await here()) !== 'Cours' && disk('Cours').includes(t), 'enregistrée avant ' + name, 4000).catch(async (e) => { console.log(t, await here(), await page.evaluate(() => JSON.stringify([state.current && { ...state.current, data: 0 }, document.querySelector('#toast').textContent, document.querySelector('#layout').dataset.screen])), disk('Cours')); throw e; });
    }

    // ---- l'écriture échoue : on reste sur la note, avec son texte ----
    await open('Cours');
    down = true;
    await add('PANNE');
    for (const [name, go] of Object.entries(ways)) {
      await go();
      await page.waitForTimeout(150);
      assert.deepStrictEqual([await here(), (await text()).includes('PANNE'), await page.isVisible('#editor')], ['Cours', true, true], 'resté sur la note : ' + name);
    }
    assert.match(await band(), /Pas encore enregistrée.*Réessayer/);
    // la page fermée quand même : le texte revient
    await start('#/Cours');
    await until(async () => (await here()) === 'Cours' && (await text()).includes('PANNE'), 'le texte retrouvé au retour');
    down = false;
    await page.click('#noteBand [data-nb="retry"]').catch(() => {}); // ou l'enregistrement seul l'a devancé
    await until(() => disk('Cours').includes('PANNE'), 'enregistré une fois Cortex revenu');
    await clean();
    assert.strictEqual(await band(), '');
    await start('#/Cours');
    await until(async () => (await here()) === 'Cours', 'rouverte');
    assert.deepStrictEqual([await page.evaluate(() => state.current.dirty), await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('noteDraft')).length)], [false, 0], 'rien ne reste en attente');

    // ---- tapé pendant que la note suivante se charge ----
    let hold = null;
    await page.route('**/api/note?id=Beta', async (r) => { if (hold) await hold; await r.continue(); });
    let free; hold = new Promise((x) => { free = x; });
    await page.evaluate(() => { openNote('Beta'); });
    await page.waitForTimeout(80);
    await add('PENDANT');
    free(); hold = null;
    await until(async () => (await here()) === 'Beta', 'Beta');
    assert.ok(disk('Cours').includes('PENDANT'));

    // ---- deux écritures ne se croisent pas : la plus récente gagne ----
    await open('Cours');
    let slow = true;
    await page.unroute('**/api/note');
    await page.route('**/api/note', async (r) => { if (slow && r.request().method() === 'PUT') { slow = false; await new Promise((x) => setTimeout(x, 400)); } await r.continue(); });
    await add('V1'); await page.keyboard.press('Control+s');
    await add('V2'); await page.keyboard.press('Control+s');
    await until(() => disk('Cours').includes('V1V2'), 'V2');
    await page.waitForTimeout(600);
    assert.ok(disk('Cours').includes('V1V2') && await band() === '');

    // ---- un autre PC a changé un autre endroit : réunis, le curseur ne bouge pas ----
    await open('Cours');
    await clean();
    const was = disk('Cours');
    await add('ICI');
    fs.writeFileSync(file('Cours'), was.replace('Première ligne.', 'Première ligne, corrigée sur l\'autre PC.'));
    await until(() => /corrigée sur l'autre PC/.test(disk('Cours')) && disk('Cours').includes('ICI'), 'les deux changements');
    await until(async () => (await text()).includes('corrigée sur l\'autre PC') && (await text()).includes('ICI'), 'dans la page aussi');
    await page.keyboard.type('!');
    assert.ok((await text()).includes('ICI!'), 'le curseur est resté à sa place');
    assert.strictEqual(await band(), '');

    // ---- la même ligne : l'utilisateur choisit, rien n'est écrit avant ----
    for (const [keep, want] of [['mine', /^# Choix\n\nligne ICI0?\n?$/], ['theirs', /^# Choix\n\nligne AILLEURS\n$/], ['both', /ligne ICI[\s\S]*ligne AILLEURS/]]) {
      fs.writeFileSync(file('Choix'), '# Choix\n\nligne\n');
      await open('Beta');
      await until(() => srv.vault.notes.get('Choix').content === '# Choix\n\nligne\n', 'relue');
      await open('Choix');
      await page.evaluate(() => { const e = document.querySelector('#editor'); e.focus(); e.setSelectionRange(e.value.indexOf('ligne') + 5, e.value.indexOf('ligne') + 5); });
      await page.keyboard.type(' ICI');
      fs.writeFileSync(file('Choix'), '# Choix\n\nligne AILLEURS\n');
      await until(async () => /autre PC|ailleurs/.test(await band()), 'le bandeau');
      assert.strictEqual(disk('Choix'), '# Choix\n\nligne AILLEURS\n');
      // quitter : on reste tant que ce n'est pas réglé, et le texte survit à la page
      await page.click('#actHome');
      await page.waitForTimeout(150);
      assert.deepStrictEqual([await here(), (await text()).includes('ICI')], ['Choix', true]);
      if (keep === 'both') { await start('#/Choix'); await until(async () => (await text()).includes('ICI') && await band() !== '', 'le choix attend encore après un rechargement'); }
      await page.focus('#noteBand [data-nb]');
      await page.focus(`#noteBand [data-nb="${keep}"]`);
      await page.keyboard.press('Enter');
      await until(async () => await band() === '' && want.test(disk('Choix')), 'réglé : ' + keep);
      assert.strictEqual(await text(), disk('Choix'));
      const all = [disk('Choix'), ...await versions('Choix')].join('\n§\n');
      assert.ok(all.includes('ligne ICI') && all.includes('ligne AILLEURS'), 'aucun des deux textes n\'est perdu : ' + keep);
      await clean();
    }

    // ---- une image collée va dans la note où elle a été collée ----
    await open('Cours');
    await page.evaluate(() => { const up = uploadImage(new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' })); return openNote('Beta').then(() => up); });
    await page.waitForTimeout(100);
    assert.ok(!(await text()).includes('![['), 'jamais dans une autre note');
    await until(() => /!\[\[.*x.*\]\]/.test(disk('Cours')), 'dans la sienne');

    // ---- renommer sans avoir pu enregistrer : annulé ----
    await page.unroute('**/api/note');
    await page.route('**/api/note', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await open('Beta');
    await add('GARDE');
    await page.fill('#title', 'Autre nom');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    assert.deepStrictEqual([await here(), fs.existsSync(file('Autre nom')), (await text()).includes('GARDE')], ['Beta', false, true]);
    await page.unroute('**/api/note');
    await page.keyboard.press('Control+s');
    await until(() => disk('Beta').includes('GARDE'), 'GARDE');

    // ---- la copie d'un autre PC (OneDrive) : dite sur la note, et dans la colonne ----
    fs.writeFileSync(file('Beta-DESKTOP-ABC1234'), '# Beta\n\nversion de l\'autre PC\n');
    await until(async () => /deux versions/i.test(await band()), 'le bandeau de la note');
    assert.ok(await page.isVisible('#conflictBar'));
    await page.click('#noteBand [data-nb="copy"]');
    await page.waitForSelector('#cfModal:not(.hidden) .cf-cols');
    await page.click('[data-cfmerge]');
    await page.fill('#cfText', 'texte réuni à la main');
    await page.route('**/api/conflicts/resolve', (r) => r.abort());
    await page.click('[data-cfkeep="merged"]');
    await page.waitForTimeout(200);
    assert.strictEqual(await page.inputValue('#cfText'), 'texte réuni à la main', 'un échec ne perd pas la fusion');
    await page.unroute('**/api/conflicts/resolve');
    await page.click('[data-cfkeep="merged"]');
    await until(() => disk('Beta') === 'texte réuni à la main' && !fs.existsSync(file('Beta-DESKTOP-ABC1234')), 'réglé');
    await until(async () => await band() === '' && (await text()) === 'texte réuni à la main', 'la page suit');
    assert.deepStrictEqual(errors, []);
    await ctx.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
