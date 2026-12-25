// L'écran Notes du PC : la colonne et son menu, l'arbre au clavier, la note et son ⋯, le plan et les liens, la barre
// d'écriture, un PDF dans le même cadre, les filtres de la carte repliés (docs/refonte/DESIGN.md, « Notes »).
/* global document, state, window, getComputedStyle, openNote, renderTree */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('écran Notes : navigateur sauté, ' + why);
};
const until = async (fn, what, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };
// un PDF d'une page, avec une phrase
function onePage(text) {
  const stream = `BT /F1 18 Tf 60 700 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  return out + `xref\n0 6\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
}

(async () => {
  let pw;
  try { pw = require('./browser'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const root = fs.mkdtempSync(path.join(scratch, 'notes-screen-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  put('Cours/Maths/Suites.md', '---\nauteur: moi\n---\n# Suites\n\nVoir [[Dérivées]] et [[Limites]].\n\n## Arithmétique\n\nun\n\n## Géométrique\n\ndeux\n');
  put('Cours/Maths/Dérivées.md', '# Dérivées\n\nVoir [[Suites]].\n');
  put('Cours/Polycopié.pdf', onePage('Une suite est une fonction.'));
  put('Idées.md', '# Idées\n');
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const errors = [];
  try {
    const ctx = await chrome.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
    await env.browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); localStorage.setItem('cortex.extras', '{"since":0,"map":true,"term":true,"reports":true}'); } catch { /* */ } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(e.stack));
    page.on('dialog', (d) => d.accept());
    const url = `http://localhost:${srv.port}/`;
    const shown = (s) => page.$eval(s, (e) => e.checkVisibility({ visibilityProperty: true })).catch(() => false);
    const menu = async () => { await until(() => shown('#frameMenu'), 'un menu'); return page.$$eval('#frameMenu [role="menuitem"] b:first-child', (l) => l.map((b) => b.textContent)); };
    const pick = (label) => page.click(`#frameMenu [role="menuitem"]:has(b:text-is("${label}"))`);
    const closed = () => until(async () => !(await shown('#frameMenu')), 'le menu fermé');
    const at = () => page.evaluate(() => { const e = document.activeElement; return e.dataset.id || e.dataset.folder || e.id; });
    const key = (k) => page.keyboard.press(k);

    // ---------- la liste ne se lit pas : dit, et réessayé ----------
    let down = true;
    await page.route('**/api/notes', (r) => (down ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disque débranché"}' }) : r.continue()));
    await page.goto(url);
    await until(async () => /disque débranché/.test(await page.textContent('#tree')), 'la panne dite dans la colonne');
    down = false;
    await page.evaluate(() => document.querySelector('#tree [data-retry]').click());
    await until(() => page.evaluate(() => state.notes?.length >= 4).catch(() => false), 'les notes'); // la page se recharge
    errors.length = 0; // la panne de l'essai
    await key('Control+Shift+E');

    // ---------- la colonne : ＋ et ⋯ toujours là ----------
    await page.mouse.move(900, 500);
    for (const s of ['#btnNew', '#btnTreeMore']) {
      assert.ok(await shown(s), s);
      assert.strictEqual(await page.$eval(s, (e) => getComputedStyle(e).opacity), '1');
      assert.ok(await page.getAttribute(s, 'aria-label'), s);
    }
    await page.click('#btnTreeMore');
    assert.deepStrictEqual(await menu(), ['Nouveau dossier', 'Nouveau schéma', 'Filtrer cette liste', 'Tout replier', 'Carte du cerveau', 'Dossiers branchés', 'Corbeille']);
    await pick('Filtrer cette liste');
    assert.strictEqual(await at(), 'findInput');
    await key('Escape');

    // ---------- l'arbre au clavier ----------
    assert.strictEqual(await page.getAttribute('#tree', 'role'), 'tree');
    assert.strictEqual(await page.$$eval('#tree [role="treeitem"][tabindex="0"]', (l) => l.length), 1, 'Tab n\'entre qu\'une fois dans l\'arbre');
    await page.focus('#tree [data-folder="~"]');
    await key('ArrowDown'); assert.strictEqual(await at(), 'Cours');
    await key('ArrowRight'); assert.strictEqual(await page.getAttribute('#tree [data-folder="Cours"]', 'aria-expanded'), 'true');
    assert.strictEqual(await at(), 'Cours', 'le focus reste quand l\'arbre est redessiné');
    await key('ArrowRight'); assert.strictEqual(await at(), 'Cours/Maths');
    await key('Enter'); await key('ArrowDown'); await key('ArrowDown'); assert.strictEqual(await at(), 'Cours/Maths/Suites');
    await key('Enter');
    await until(() => page.evaluate(() => state.current?.id === 'Cours/Maths/Suites'), 'Suites ouverte');
    await key('ArrowLeft'); assert.strictEqual(await at(), 'Cours/Maths');
    await key('End'); assert.strictEqual(await at(), 'Idées');
    // le menu d'une ligne, au clavier aussi
    await page.click('#tree [data-id="Idées"]', { button: 'right' });
    assert.deepStrictEqual(await menu(), ['Ouvrir', 'Ouvrir à côté', 'Renommer ou déplacer', 'Copier le lien [[ ]]', 'Supprimer']);
    await key('ArrowDown');
    assert.strictEqual(await page.evaluate(() => document.activeElement.textContent.trim()), 'Ouvrir à côté');
    await page.evaluate(() => renderTree()); // une note a changé pendant que le menu est ouvert
    await key('Escape'); await closed();
    await until(async () => await at() === 'Idées', 'le focus revient à la ligne');
    await page.click('#tree [data-folder="Cours/Maths"] > .row', { button: 'right' });
    await pick('Ne voir que ce dossier');
    await until(async () => (await page.$$('#tree [role="treeitem"]')).length === 2, 'Maths seulement');
    await page.click('#btnTreeMore');
    assert.strictEqual((await menu())[0], 'Voir tous les dossiers');
    await pick('Voir tous les dossiers');
    await page.waitForSelector('#tree [data-folder="~"]');

    // ---------- la note : son état, Réviser, les liens, ⋯ ----------
    await page.evaluate(() => openNote('Cours/Maths/Suites'));
    await until(() => shown('#noteView'), 'la note');
    assert.strictEqual(await page.textContent('#saveState'), 'Enregistrée');
    await until(() => shown('#btnReview'), 'Réviser');
    for (const s of ['#btnQuiz', '#btnBrain', '#btnHistory', '#btnCopy', '#btnPrint', '#btnDelete']) assert.ok(!(await shown(s)), s + ' est dans ⋯');
    await page.click('#btnNoteMore');
    assert.deepStrictEqual(await menu(), ['Interroge-moi', 'Historique', 'Exporter en PDF', 'Copier', 'Ouvrir à côté', 'Voir sur la carte', 'Renommer', 'Déplacer', 'Supprimer']);
    await pick('Copier'); await closed();
    await until(async () => /\[\[Dérivées\]\]/.test(await page.evaluate(() => navigator.clipboard.readText())), 'le texte de la note, tel quel'); // eslint-disable-line no-undef
    await page.click('#btnNoteMore'); await pick('Renommer');
    assert.strictEqual(await at(), 'title');
    await key('Escape');
    await page.click('#btnNoteMore'); await pick('Ouvrir à côté');
    await until(() => shown('#sideView'), 'à côté');
    await page.evaluate(() => window.closeSide());

    // le plan et les liens
    await page.click('.note-head #btnPanel');
    await until(() => shown('#rpLinks'), 'le panneau');
    assert.deepStrictEqual(await page.$$eval('#rpLinks h4', (l) => l.map((h) => h.firstChild.textContent.trim())), ['Dans cette note', 'Notes qui en parlent', 'Notes citées', 'Notes proches', 'Propriétés']);
    assert.deepStrictEqual(await page.$$eval('#outline button', (l) => l.map((b) => b.textContent)), ['Suites', 'Arithmétique', 'Géométrique']);
    await page.focus('#backlinks button'); await key('Enter');
    await until(() => page.evaluate(() => state.current?.id === 'Cours/Maths/Dérivées'), 'une note liée, au clavier');
    await page.evaluate(() => window.closePanel());

    // ---------- la barre : visible quand on écrit ----------
    const mode = (m) => page.click(`#modeSeg [data-mode="${m}"]`);
    await mode('read'); assert.ok(!(await shown('#toolbar')));
    assert.strictEqual(await page.getAttribute('#modeSeg [data-mode="read"]', 'aria-pressed'), 'true');
    await mode('split'); assert.ok(await shown('#toolbar'));
    await mode('edit'); assert.ok(await shown('#toolbar'));
    assert.deepStrictEqual(await page.$$eval('#toolbar button', (l) => l.filter((b) => !b.getAttribute('aria-label') && !/\p{L}{3}/u.test(b.textContent)).length), 0, 'chaque bouton a un nom');
    await page.focus('#editor'); await key('Control+End');
    await page.click('#btnFmtMore');
    assert.deepStrictEqual(await menu(), ['Encadré Crit', 'Encadré High', 'Encadré Med', 'Encadré Low', 'Copier pour HackerOne']);
    await pick('Encadré High');
    assert.match(await page.inputValue('#editor'), /> \[!high\] Sévérité : High/);
    assert.strictEqual(await at(), 'editor', 'on continue d\'écrire');
    assert.notStrictEqual(await page.$eval('.editor-wrap', (e) => getComputedStyle(e).boxShadow), 'none', 'le focus de l\'éditeur se voit');
    await until(async () => (await page.textContent('#saveState')) === 'Enregistrée', 'enregistrée');

    // ---------- un PDF : le même cadre ----------
    await page.evaluate(() => openNote('Cours/Polycopié.pdf'));
    await until(async () => /^1 page\b/.test(await page.textContent('#pdfInfo')), '« 1 page »');
    assert.ok(!/0 mot|lisible par Claude/.test(await page.textContent('.note-head')), await page.textContent('.note-head'));
    assert.ok(await page.$('.note-head #pdfInfo') && await page.$('.note-head #docInfo'));
    assert.ok(!(await shown('#saveState')) && !(await shown('#modeSeg')) && !(await shown('#docInfo')) && !(await shown('#toolbar')));
    await page.click('#btnNoteMore');
    const pdf = await menu();
    assert.ok(pdf.includes('Historique') && pdf.includes('Ouvrir le dossier du fichier') && pdf.includes('Demander à l\'assistant') && !pdf.includes('Copier') && !pdf.includes('Exporter en PDF'), pdf.join());
    await key('Escape');

    // ---------- la carte : ses filtres repliés ----------
    await page.click('#btnTreeMore'); await pick('Carte du cerveau');
    await until(() => shown('#graphView'), 'la carte');
    assert.ok(!(await shown('#gTags')));
    await page.click('#gFilters summary');
    assert.ok(await shown('#gTags') && await shown('#g3d'));
    await key('Escape');
    assert.ok(!(await shown('#gTags')) && await shown('#graphView'), 'Échap replie les filtres, pas la carte');
    await key('Escape');
    await until(async () => !(await shown('#graphView')), 'la carte fermée');

    // ---------- le dossier de notes, en bas ----------
    await page.click('#vaultBtn');
    const v = await menu();
    for (const l of ['Ouvrir un autre dossier de notes…', 'Brancher un dossier…', 'Gérer les dossiers…', 'Corbeille…', 'Réglages…']) assert.ok(v.includes(l), l);
    await key('Escape'); await closed();

    // supprimer
    await page.evaluate(() => openNote('Idées'));
    await until(() => page.evaluate(() => state.current?.id === 'Idées'), 'Idées');
    await page.click('#btnNoteMore'); await pick('Supprimer');
    await until(() => !fs.existsSync(path.join(root, 'Idées.md')), 'à la corbeille');
    assert.deepStrictEqual(errors, []);
    console.log('OK écran Notes (colonne, arbre au clavier, note, liens, barre, PDF, carte)');
  } catch (e) { if (errors.length) console.log(errors.join('\n')); throw e; } finally { await chrome.close(); await srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
