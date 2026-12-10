// Les formules d'une note : $…$ dans une ligne et $$…$$ en bloc (comme Obsidian), dessinées par KaTeX servi par
// Cortex (rien d'Internet, polices comprises), dans l'aperçu d'une note, une note intégrée, une réponse de
// l'assistant (\(…\) et \[…\] aussi), une fiche de révision et la note lue sur le téléphone. Le code, « \$ » et
// « 5 $ et 10 $ » ne sont pas des formules ; une formule ne peut ni faire un lien ni charger un fichier ; un texte
// plein de « $ » se lit en temps linéaire.
/* global document, state, openNote, openNoteView, render, renderMarkdown, CortexFlash, CortexMath -- dans page.evaluate, côté page */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const M = require(path.join(repo, 'public', 'math.js'));

// ---------- le relevé des formules, sans navigateur ----------
const count = (s) => (s.match(new RegExp(M.OPEN, 'g')) || []).length;
const found = (md, opts) => { const p = M.protect(md, opts); return [count(p), M.restore(p)]; };
// une formule en ligne, deux, un bloc sur plusieurs lignes
assert.deepStrictEqual(found('Une suite $(u_n)$ telle que $u_{n+1} = u_n + r$.'), [2, 'Une suite $(u_n)$ telle que $u_{n+1} = u_n + r$.']);
assert.deepStrictEqual(found('$$\n\\sum_{k=0}^{n} q^k\n$$'), [1, '$$\\sum_{k=0}^{n} q^k$$']);
// le mot opaque ne contient rien que Markdown lise : ni « _ », ni « * », ni « | », ni « # »
assert.match(M.protect('$a_1 * b_2 | #c$'), new RegExp(`^${M.OPEN}i[0-9a-f]+${M.CLOSE}$`));
// de l'argent n'est pas une formule ; « \$ » est un dollar
assert.strictEqual(count(M.protect('Ça coûte 5 $ ici et 10 $ là.')), 0);
assert.strictEqual(count(M.protect('de $5 à $10 par mois')), 0);
assert.deepStrictEqual(found('prix \\$5, puis $a$'), [1, 'prix \\$5, puis $a$']);
assert.strictEqual(count(M.protect('$ pas une formule $')), 0);
assert.strictEqual(count(M.protect('une ligne $a\net la suite b$')), 0, 'une formule en ligne tient sur sa ligne');
// le code reste du code : `en ligne`, bloc ``` et ~~~, même jamais refermé
assert.strictEqual(count(M.protect('`$x$` et ``a $y$ ` b``')), 0);
assert.strictEqual(count(M.protect('```\n$x$\n```\n\n~~~js\n$y$\n~~~\n')), 0);
assert.strictEqual(count(M.protect('```python\nprix = "$5 et $6"\n')), 0);
assert.strictEqual(count(M.protect('avant $a$\n```\n$x$\n```\naprès $b$')), 2);
// dans un tableau, une liste, un encadré : la formule entière, sans le « > » de ses lignes
assert.strictEqual(count(M.protect('| $a|b$ | $c$ |')), 2);
assert.deepStrictEqual(found('> [!note]\n> $$\n> a+b\n> $$'), [1, '> [!note]\n> $$a+b$$']);
// \(…\) et \[…\] : seulement pour une réponse de l'assistant
assert.strictEqual(count(M.protect('une \\(parenthèse\\) échappée')), 0);
assert.deepStrictEqual(found('donc \\(a+b\\) et \\[ c^2 \\]', { brackets: true }), [2, 'donc $a+b$ et $$c^2$$']);
// lines : le texte garde son nombre de lignes (le téléphone coche une tâche par sa ligne)
const multi = 'a\n$$\nx+y\n$$\n- [ ] tâche';
assert.strictEqual(M.protect(multi, { lines: true }).split('\n').length, multi.split('\n').length);
// les deux caractères privés d'un texte venu d'ailleurs ne font jamais un mot
assert.strictEqual(count(M.protect(`${M.OPEN}i0041${M.CLOSE}`)), 0);
assert.strictEqual(M.restore(`x ${M.OPEN}i00610062${M.CLOSE} y ${M.OPEN}d0063${M.CLOSE}`), 'x $ab$ y $$c$$');
// rien à faire : le texte revient tel quel
for (const s of ['', 'sans formule', 'un # titre et [[lien]]']) assert.strictEqual(M.protect(s), s);
assert.strictEqual(M.protect(null), '');
// temps linéaire : des textes pleins de « $ », de « ` », de « \ »
for (const evil of ['$'.repeat(300000), '$a '.repeat(100000), '`'.repeat(200000), '`a``b```c'.repeat(30000), '\\('.repeat(100000), '$$a'.repeat(100000), '~~~\n'.repeat(50000), '$a$'.repeat(100000)]) {
  const t = Date.now();
  M.protect(evil, { brackets: true, lines: true });
  assert.ok(Date.now() - t < 3000, `${JSON.stringify(evil.slice(0, 8))}… lu en ${Date.now() - t} ms`);
}
// le mot traverse marked tel quel
const { marked } = require(path.join(repo, 'node_modules', 'marked'));
const through = marked.parse(M.protect('- **gras** $a_1 * b_2$ et *ital* $c_3$\n\n| $x|y$ | z |\n| --- | --- |\n| 1 | 2 |'));
assert.strictEqual(count(through), 3);
assert.match(M.restore(through), /\$a_1 \* b_2\$[\s\S]*\$c_3\$[\s\S]*<th>\$x\|y\$<\/th>/);

// ---------- KaTeX : celui de Cortex, épinglé, et ce qu'une formule ne peut pas faire ----------
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
assert.match(pkg.dependencies.katex, /^\d+\.\d+\.\d+$/, 'katex est une dépendance directe, version exacte');
const mathSrc = fs.readFileSync(path.join(repo, 'public', 'math.js'), 'utf8');
assert.match(mathSrc, /trust: false/, 'KaTeX sans confiance : ni \\href, ni \\url, ni \\includegraphics');
assert.match(mathSrc, /root\.neutralizeRemote\(html\)/, 'ce que KaTeX dessine passe par neutralizeRemote');
assert.ok(!/https?:\/\//.test(mathSrc.replace(/\/\/.*$/gm, '')), 'aucune adresse d\'Internet dans math.js');
const katex = require(path.join(repo, 'node_modules', 'katex'));
const OPTS = { throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' };
for (const evil of ['\\href{https://pirate.example/x}{clic}', '\\url{https://pirate.example/x}', '\\includegraphics{https://pirate.example/a.png}', '\\htmlData{x=y}{a}', '\\href{javascript:alert(1)}{x}']) {
  const html = katex.renderToString(evil, OPTS);
  assert.ok(!/<a\b|<img\b|\shref=|\ssrc=|data-x/i.test(html), `${evil} ne fait ni lien ni image`);
}
for (const page of ['index.html', 'm.html']) {
  const html = fs.readFileSync(path.join(repo, 'public', page), 'utf8');
  assert.ok(html.indexOf('/safe-html.js') < html.indexOf('/math.js'), `${page} : math.js après safe-html.js`);
  assert.ok(!html.includes('/vendor/katex'), `${page} : KaTeX n'est chargé qu'à la première formule`);
}
// une fiche de révision sans page (les tests) : le texte, la formule telle qu'écrite
const F = require(path.join(repo, 'public', 'flashcards.js'));
assert.strictEqual(F.toHtml('Aire : $\\pi r^2$'), 'Aire : $\\pi r^2$');

const w = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const vaultDir = path.join(scratch, 'math-vault');
w(path.join(vaultDir, 'Suites.md'), '# Suites\n\nUne suite $(u_n)$ et `$code$`.\n\n## Somme $S_n$\n\n$$\n\\sum_{k=0}^{n} q^k = \\frac{1 - q^{n+1}}{1 - q}\n$$\n\n- [ ] Exercice sur $u_n$\n- [ ] Autre exercice\n\n| a | b |\n| --- | --- |\n| $x|y$ | $z$ |\n\n```python\nprix = "$5 et $6"\n```\n\nRaison::$r = u_{n+1} - u_n$\n#flashcards/maths\n');
w(path.join(vaultDir, 'Hôte.md'), '# Hôte\n\n![[Suites]]\n');
w(path.join(vaultDir, 'Tâches.md'), '# Tâches\n\n- [ ] Finir le DM\n');

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exit(1); }
  console.log('math: OK (navigateur sauté : ' + why + ')');
  process.exit(0);
};

(async () => {
  // ---------- le serveur : KaTeX, son style et ses polices, rien d'autre du paquet ----------
  const { startServer } = require(repo + '/server');
  const { browserTrust } = require('./env');
  const srv = await startServer({ vaultDir, port: 0, fallbackPort: false, log: () => {} });
  const origin = `http://127.0.0.1:${srv.port}`;
  const get = (u) => fetch(origin + u, { redirect: 'manual' });
  for (const [u, type] of [['/vendor/katex/katex.min.js', /javascript/], ['/vendor/katex/katex.min.css', /css/], ['/vendor/katex/fonts/KaTeX_Main-Regular.woff2', /woff2/]]) {
    const r = await get(u);
    assert.strictEqual(r.status, 200, u);
    assert.match(r.headers.get('content-type'), type, u);
  }
  for (const u of ['/vendor/katex/katex.js', '/vendor/katex/package.json', '/vendor/katex/fonts/KaTeX_Main-Regular.ttf', '/vendor/katex/contrib/auto-render.min.js', '/vendor/katex/..%2Fpackage.json', '/vendor/katex/fonts/..%2F..%2Fpackage.json']) {
    assert.strictEqual((await get(u)).status, 404, u);
  }
  // le style de KaTeX ne nomme que ses polices, à côté de lui
  const css = fs.readFileSync(path.join(repo, 'node_modules', 'katex', 'dist', 'katex.min.css'), 'utf8');
  for (const m of css.matchAll(/url\(([^)]+)\)/g)) assert.match(m[1], /^fonts\/KaTeX_[\w-]+\.(woff2|woff|ttf)$/, m[1]);

  let pw;
  try { pw = require('playwright'); } catch { await srv.close?.(); return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const errors = [];
  const away = [];
  const asked = [];
  const watch = async (ctx) => {
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === origin) { asked.push(u.pathname); return r.continue(); }
      if (u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
      away.push(r.request().url());
      return r.abort();
    });
    ctx.on('page', (p) => {
      p.on('pageerror', (e) => errors.push('pageerror : ' + e.message));
      p.on('console', (m) => { if (m.type() === 'error') errors.push('console : ' + m.text()); });
    });
  };
  const until = async (fn, what, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      let v;
      try { v = await fn(); } catch { v = false; }
      if (v) return v;
      if (Date.now() > end) throw new Error(`${what} : rien après ${ms} ms`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  try {
    // ---------- la page du PC ----------
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 } });
    await watch(ctx);
    await browserTrust(ctx, srv);
    await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
    const page = await ctx.newPage();
    await page.goto(origin + '/', { waitUntil: 'load' });
    await until(() => page.evaluate(() => typeof openNote === 'function' && state.notes && state.notes.length > 0), 'la page et ses notes');
    assert.ok(!asked.some((p) => p.startsWith('/vendor/katex/')), 'KaTeX n\'est pas chargé tant qu\'aucune formule n\'est affichée');
    await page.evaluate(() => openNote('Suites', { pin: true }));
    await until(() => page.$$eval('#preview .math.math-done .katex', (e) => e.length >= 6), 'les formules de l\'aperçu dessinées');
    assert.ok(asked.includes('/vendor/katex/katex.min.js') && asked.includes('/vendor/katex/katex.min.css'));
    assert.ok(asked.some((p) => /^\/vendor\/katex\/fonts\/KaTeX_[\w-]+\.woff2$/.test(p)), 'les polices viennent de Cortex');
    const seen = await page.evaluate(() => {
      const p = document.querySelector('#preview');
      return {
        formulas: p.querySelectorAll('.math[data-tex]').length,
        pending: p.querySelectorAll('.math:not(.math-done)').length,
        blocks: p.querySelectorAll('.math.math-block .katex-display').length,
        inCode: p.querySelectorAll('code .math, pre .math').length,
        code: [...p.querySelectorAll('code')].map((c) => c.textContent),
        heading: p.querySelector('h2').id,
        cell: p.querySelector('td .math')?.dataset.tex,
        boxes: p.querySelectorAll('input[type=checkbox]').length,
        tags: [...p.querySelectorAll('a.tag')].map((a) => a.textContent),
        leftover: /[\uE010\uE011]/.test(p.innerHTML),
        width: p.querySelector('.math-block .katex-display')?.getBoundingClientRect().width > 50,
      };
    });
    assert.strictEqual(seen.formulas, 7, 'sept formules dans la note');
    assert.strictEqual(seen.pending, 0);
    assert.strictEqual(seen.blocks, 1, 'le bloc $$…$$ est une formule centrée');
    assert.strictEqual(seen.inCode, 0, 'jamais dans du code');
    assert.ok(seen.code.includes('$code$') && seen.code.some((c) => c.includes('prix = "$5 et $6"')), 'le code garde ses dollars');
    assert.strictEqual(seen.heading, 'h-somme-s-n', 'l\'ancre d\'un titre garde le texte écrit');
    assert.strictEqual(seen.cell, 'x|y', 'une barre dans une formule ne coupe pas la cellule');
    assert.strictEqual(seen.boxes, 2, 'les cases restent des cases');
    assert.deepStrictEqual(seen.tags, ['#flashcards/maths']);
    assert.ok(!seen.leftover, 'aucun mot opaque ne reste dans la page');
    assert.ok(seen.width, 'la formule en bloc a une taille : le style de KaTeX est là');
    // une case cochée dans l'aperçu coche toujours la bonne ligne
    await page.evaluate(() => document.querySelectorAll('#preview input[type=checkbox]')[1].click());
    await until(() => /- \[x\] Autre exercice/.test(fs.readFileSync(path.join(vaultDir, 'Suites.md'), 'utf8')) || page.evaluate(() => /- \[x\] Autre exercice/.test(document.querySelector('#editor').value)), 'la deuxième case cochée');
    // une note intégrée (![[note]]) : ses formules aussi
    await page.evaluate(() => openNote('Hôte', { pin: true }));
    await until(() => page.$$eval('#preview .embed .math.math-done .katex', (e) => e.length >= 6), 'les formules de la note intégrée');
    // une formule illisible : son texte reste, en rouge, sans erreur de la page ; une formule piégée ne fait ni lien ni image
    const odd = await page.evaluate(async () => {
      const d = document.createElement('div');
      document.body.appendChild(d);
      d.innerHTML = renderMarkdown('a $\\frac{1}{$ b $\\href{https://pirate.example/x}{clic}$ c $\\includegraphics{https://pirate.example/a.png}$ d $\\url{https://pirate.example}$ e $x^2$');
      await CortexMath.typeset(d);
      const out = { done: d.querySelectorAll('.math.math-done').length, links: d.querySelectorAll('a, img, [href], [src]').length, good: d.querySelectorAll('.katex').length, errors: d.querySelectorAll('.katex-error, .math-error').length, text: d.textContent };
      d.remove();
      return out;
    });
    assert.strictEqual(odd.done, 5);
    assert.strictEqual(odd.links, 0, 'une formule ne fait ni lien ni image');
    assert.ok(odd.errors >= 1 && odd.good >= 1, 'la formule illisible est signalée, les autres dessinées');
    // \(…\) et \[…\] : dans une réponse de l'assistant seulement
    const tex = await page.evaluate(() => {
      const d = document.createElement('div');
      d.innerHTML = renderMarkdown('donc \\(a+b\\) et\n\n\\[ c^2 \\]', { tex: true });
      const n = d.querySelectorAll('.math').length;
      d.innerHTML = renderMarkdown('donc \\(a+b\\)');
      return [n, d.querySelectorAll('.math').length];
    });
    assert.deepStrictEqual(tex, [2, 0]);
    assert.match(fs.readFileSync(path.join(repo, 'public', 'app', 'assistant.js'), 'utf8'), /renderMarkdown\(answer, \{ tex: true \}\)/, 'les réponses de l\'assistant lisent aussi \\(…\\)');
    // une fiche de révision : la formule dessinée, toujours ni image ni style venus de la fiche
    const card = await page.evaluate(async () => {
      const d = document.createElement('div');
      document.body.appendChild(d);
      d.innerHTML = CortexFlash.toHtml('Aire du disque : $\\pi r^2$ <img src="https://pirate.example/a.png"> <b style="position:fixed">x</b>');
      await CortexMath.typeset(d);
      const out = [d.querySelectorAll('.math.math-done .katex').length, d.querySelectorAll('img').length, d.querySelector('b')?.getAttribute('style')];
      d.remove();
      return out;
    });
    assert.deepStrictEqual(card, [1, 0, null]);
    // un texte plein de dollars ne fige pas la page
    const ms = await page.evaluate(() => { const t = performance.now(); renderMarkdown('# n\n' + '$a '.repeat(60000) + '$'.repeat(60000)); return performance.now() - t; });
    assert.ok(ms < 3000, `rendu en ${Math.round(ms)} ms`);
    await ctx.close();

    // ---------- le téléphone ----------
    const phone = await chrome.newContext({ ...pw.devices['iPhone 13'] });
    await watch(phone);
    await browserTrust(phone, srv);
    const m = await phone.newPage();
    await m.goto(origin + '/m.html', { waitUntil: 'load' });
    await m.click('#notesBtn');
    await until(() => m.evaluate(() => typeof openNoteView === 'function'), 'la page du téléphone');
    await m.evaluate(() => openNoteView('Suites'));
    await until(() => m.$$eval('#nbody .math.math-done .katex', (e) => e.length >= 6), 'les formules sur le téléphone');
    const tel = await m.evaluate(() => ({
      inCode: document.querySelectorAll('#nbody code .math, #nbody pre .math').length,
      lines: [...document.querySelectorAll('#nbody input[data-line]')].map((c) => Number(c.dataset.line)),
      leftover: /[\uE010\uE011]/.test(document.querySelector('#nbody').innerHTML),
      label: document.querySelector('#nbody input[data-line]').getAttribute('aria-label'),
    }));
    assert.strictEqual(tel.inCode, 0);
    assert.ok(!tel.leftover, 'aucun mot opaque ne reste dans la page du téléphone');
    assert.strictEqual(tel.label, 'Exercice sur $u_n$', 'le nom d\'une case garde la formule écrite');
    // les cases gardent le numéro de leur ligne dans la note, après une formule de plusieurs lignes
    const lines = fs.readFileSync(path.join(vaultDir, 'Suites.md'), 'utf8').split('\n');
    assert.deepStrictEqual(tel.lines, [lines.findIndex((l) => l.includes('Exercice sur')), lines.findIndex((l) => l.includes('Autre exercice'))]);
    // cocher la case d'une ligne qui a une formule : la bonne ligne, la formule intacte dans la note
    await m.click('#nbody input[data-line] >> nth=0');
    await until(() => /- \[x\] Exercice sur \$u_n\$/.test(fs.readFileSync(path.join(vaultDir, 'Suites.md'), 'utf8')), 'la case cochée depuis le téléphone');
    // une réponse de l'assistant sur le téléphone
    const ans = await m.evaluate(async () => {
      const d = document.createElement('div');
      document.body.appendChild(d);
      d.innerHTML = render('La dérivée de \\(x^2\\) est $2x$.');
      await CortexMath.typeset(d);
      const n = d.querySelectorAll('.math.math-done .katex').length;
      d.remove();
      return n;
    });
    assert.strictEqual(ans, 2);
    await phone.close();

    assert.deepStrictEqual(away, [], 'rien d\'Internet');
    assert.deepStrictEqual(errors, [], 'aucune erreur de la page');
  } finally { await chrome.close(); }
  console.log('math: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
