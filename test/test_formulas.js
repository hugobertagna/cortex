// Formules et encadrés d'une note (public/note-view.js), PC et téléphone : ce qui est une formule et ce qui n'en est pas
// (un prix, du code), le rendu par KaTeX servi par Cortex, une formule fausse, énorme ou piégée qui reste en texte.
/* global document, window, getComputedStyle, openNote, openNoteView, notesChanged, goScreen, renderMarkdown, setMode, renderPreview, state */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const V = require(path.join(repo, 'public/note-view.js'));
const T = '`'.repeat(3);

// ---------- ce qui est une formule ----------
const tex = (s) => V.takeFormulas(s).list.map((f) => (f.block ? '▣' : '') + f.tex);
const is = (s, want) => assert.deepStrictEqual(tex(s), want, JSON.stringify(s));
is('Soit $u_{n+1} = u_n + r$ et $r > 0$.', ['u_{n+1} = u_n + r', 'r > 0']);
is('Le $n$ième terme, ($x$), $2$ et $3x+1$', ['n', 'x', '2', '3x+1']);
is('$$\\sum_{k=1}^n k$$', ['▣\\sum_{k=1}^n k']);
is('avant\n$$\na\nb\n$$\naprès $c$', ['▣a\nb', 'c']);
is('> [!note] $t$\n> $$\n> x\n> $$', ['t', '▣x']);
is('- $$\n  x\n  $$\n- [ ] faire $y$', ['▣x', 'y']);
is('$\\text{prix : 5\\$}$', ['\\text{prix : 5\\$}']);
is('$[[1,2],[3,4]]$', ['[[1,2],[3,4]]']);
is('| $|a|$ | $b$ |', ['|a|', 'b']);
// ni un prix, ni du code, ni un lien
for (const s of ['5 $ et 10 $', '5$ et 10$', '$5 et $10', '$5 and 10$ more', 'de $5 à 10$', 'de $5 à 7 € (soit 10$)', '$100M ou 200M$', 'US$5, A$10, 5$/mois', '5$, puis 10$.', '5 $, 6 $, 7 $',
  'un \\$x\\$ écrit', '`$x$` et ``$a ` $b``', `${T}\n$x$\n$$y$$\n${T}`, `~~~js\n$x$\n~~~`, `> ${T}\n> $x$\n> ${T}`, '[[Note $x$|y]]', '[a](http://x/$b$)', 'https://x.fr/$a$/$b$', '<a title="$x$">b</a>',
  '$ x$', '$x $', '$$', '$$$$', '$$\nsans fin', '$$\na\n\nb\n$$', 'a $x\ny$ b', '$', `\`${'$'}{a}\` et ${'$'}{b} puis ${'$'}`]) is(s, []);
// autant de lignes qu'avant : une case à cocher garde la sienne
const src = 'a\n$$\nx\n$$\n- [ ] b $y$\n';
assert.strictEqual(V.takeFormulas(src).text.split('\n').length, src.split('\n').length);
assert.strictEqual(V.takeFormulas(src).text.split('\n')[4].startsWith('- [ ] b '), true);
// lecture linéaire : des notes faites pour bloquer
for (const s of ['$'.repeat(2e5), '$a '.repeat(1e5), '$$\n'.repeat(5e4), '`$'.repeat(1e5), '[['.repeat(1e5), '<a '.repeat(1e5), '\\$'.repeat(1e5), '$x$'.repeat(1e5), '](('.repeat(1e5), '``` $'.repeat(5e4), '`'.repeat(5) + '`` $ `'.repeat(5e4)]) {
  const t = Date.now(); V.takeFormulas(s); assert.ok(Date.now() - t < 1500, `${JSON.stringify(s.slice(0, 12))} : ${Date.now() - t} ms`);
}

const skip = (why) => {
  if (process.env.CORTEX_TEST_BROWSER === '1') { console.error('ÉCHEC : navigateur exigé (CORTEX_TEST_BROWSER=1) : ' + why); process.exitCode = 1; return; }
  console.log('formules : navigateur sauté, ' + why);
};
const until = async (fn, what, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };

const COURS = `# Suites $u_n$

Une suite arithmétique : $u_{n+1} = u_n + r$, donc $u_n = u_0 + nr$. Un cahier à 5 $ et un livre à 10 $.

$$
\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2} \\qquad \\sqrt{x^2+1}
$$

- [ ] Exercice sur $\\sqrt{2}$
- [x] Fait

> [!warning] Attention à $r$
> Si $r < 0$, la suite **décroît**.

> [!tip]- Pour retenir
> Premier plus dernier.
>
> > [!danger]
> > Jamais sans $n$.

> [!sorte-inconnue] Titre à part
> Texte.

> Une citation simple.

${T}
prix = $x$ + $y$
${T}
`;
const PIEGE = `# Pièges

Fausse : $\\frac{1$ fin.

Lien : $\\href{javascript:window.PWNED=1}{x}$ image : $\\includegraphics{https://pirate.example/a.png}$ classe : $\\htmlClass{tabbar}{x}$

Macro : $\\def\\a{\\a\\a}\\a$ énorme : $\\rule{9999em}{9999em}$ loin : $\\kern-9999em x$

Balise : $<img src=x onerror=window.PWNED=1>$ et $\\text{<img src=x onerror=window.PWNED=1>}$

![image $x$](https://pirate.example/b.png)
`;

(async () => {
  let pw;
  try { pw = require('playwright'); } catch { return skip('Playwright absent'); }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { return skip(e.message.split('\n')[0]); }
  const root = fs.mkdtempSync(path.join(scratch, 'formules-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  put('Cours.md', COURS); put('Piège.md', PIEGE); put('Simple.md', '# Simple\n\nUn prix : 5 $ et 10 $.\n');
  put('Bombe.md', '# Bombe\n\n' + `$${'{'.repeat(450)}x${'}'.repeat(450)}$\n\n` + `$$\n${'\\frac{a}{b}+'.repeat(400)}c\n$$\n\n` + `$$${'x'.repeat(9000)}$$\n\n` + Array.from({ length: 1500 }, (_, i) => `$\\frac{a_{${i}}}{b}$`).join(' ') + '\n\nfin\n');
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const base = `http://localhost:${srv.port}/`;
  const shots = process.env.CORTEX_SHOTS;
  try {
    // ---------- servie par Cortex, et rien d'autre du dossier ----------
    for (const [f, type] of [['katex.min.js', /javascript/], ['katex.min.css', /css/], ['fonts/KaTeX_Main-Regular.woff2', /woff2/]]) {
      const r = await fetch(base + 'vendor/katex/' + f); assert.strictEqual(r.status, 200, f); assert.match(r.headers.get('content-type'), type);
    }
    for (const f of ['../package.json', '..%2fpackage.json', '..%5c..%5cpackage.json', 'contrib/auto-render.js', 'katex.js', 'fonts/../../package.json', 'fonts/..%2f..%2fcli.js']) assert.strictEqual((await fetch(base + 'vendor/katex/' + f)).status, 404, f);

    for (const phone of [false, true]) {
      const where = phone ? 'téléphone : ' : 'PC : ';
      const ctx = await chrome.newContext(phone ? { ...pw.devices['iPhone 13'] } : { viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      await env.browserTrust(ctx, srv);
      await ctx.addInitScript(() => { try { localStorage.setItem('cortex.graph3d', 'false'); } catch { /* */ } });
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      const errors = []; const asked = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => { const u = r.url(); if (u.includes('katex')) asked.push(u); if (!u.startsWith(base) && !/^(data|blob):/.test(u)) errors.push('dehors : ' + u); });
      page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); });
      await page.goto(base + (phone ? 'm.html' : ''));
      const box = phone ? '#nbody' : '#preview';
      const open = async (id, sure) => {
        await page.evaluate(([i, p]) => (p ? openNoteView(i) : openNote(i)), [id, phone]);
        await until(async () => (await page.textContent(box)).includes(sure), where + id);
      };
      await until(() => page.evaluate((p) => typeof (p ? openNoteView : openNote) === 'function' && !!window.CortexNoteView, phone).catch(() => false), 'la page');
      if (phone) { await page.waitForSelector('#dayIn > *'); await page.evaluate(() => goScreen('notes')); await page.waitForSelector('#nlist .nitem'); }
      if (!phone) await until(() => page.evaluate(() => state.notes?.length >= 4), 'les notes');

      // sans formule : rien de plus n'est demandé
      await open('Simple', '10 $');
      await new Promise((r) => setTimeout(r, 300));
      assert.deepStrictEqual(asked, [], where + 'KaTeX chargé pour rien');

      await open('Cours', 'Premier plus dernier');
      await until(() => page.evaluate((b) => document.querySelectorAll(b + ' .fx .katex').length === 8, box), where + '8 formules dessinées');
      assert.ok(asked.length && asked.every((u) => u.startsWith(base + 'vendor/katex/')));
      const c = await page.evaluate((b) => {
        const el = document.querySelector(b);
        const q = (s) => [...el.querySelectorAll(s)];
        const vis = (e) => { const d = e.cloneNode(true); d.querySelectorAll('.katex-mathml').forEach((x) => x.remove()); return d.textContent.replace(/\s+/g, ' ').trim(); };
        return {
          prix: el.textContent.includes('à 5 $ et un livre à 10 $'), code: q('pre code').map((x) => x.textContent), bloc: q('.fx.block').length,
          police: getComputedStyle(q('.fx .mathnormal')[0]).fontFamily, reste: /[\ue010\ue011]|\$[\\u]/.test(vis(el)),
          boxes: q('.callout').map((x) => [x.className, x.localName, vis(x.querySelector('.callout-title')), x.querySelectorAll('.callout-title svg').length >= 1]),
          quote: q('blockquote').map(vis), strong: q('.callout strong').length, ticks: q('input[type=checkbox]').length, h: q('h1')[0].id,
          large: el.scrollWidth <= el.clientWidth + 1, math: q('.katex-mathml math').length, note: q('annotation').length,
        };
      }, box);
      assert.ok(c.prix && !c.reste && c.large, where + JSON.stringify(c));
      assert.deepStrictEqual([c.code.map((x) => x.trim()), c.bloc, c.quote, c.strong, c.ticks, c.math, c.note], [['prix = $x$ + $y$'], 1, ['Une citation simple.'], 1, 2, 8, 0], where);
      assert.match(c.police, /KaTeX_Math/);
      assert.deepStrictEqual(c.boxes, [['callout callout-warning', 'div', 'Attention à r', true], ['callout callout-tip', 'details', 'Pour retenir', true], ['callout callout-danger', 'div', 'Danger', true], ['callout callout-note', 'div', 'Titre à part', true]], where);
      if (!phone) assert.strictEqual(c.h, 'h-suites-u-n', 'le plan mène au titre');
      // l'encadré replié s'ouvre au clavier
      await page.focus(box + ' details.callout > summary');
      await page.keyboard.press('Enter');
      assert.ok(await page.$eval(box + ' details.callout', (d) => d.open), where + 'déplié');
      if (phone) await page.evaluate(() => openNoteView('Cours', { push: false, quiet: true })); else await page.evaluate(() => renderPreview());
      await page.waitForTimeout(200);
      assert.ok(await page.$eval(box + ' details.callout', (d) => d.open), where + 'resté ouvert');
      if (shots) for (const t of ['light', 'dark']) {
        await page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);
        if (!phone) for (const [w, h] of [[1366, 768], [1093, 614]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `f-pc-${w}-${t}.png`) }); } else { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `f-tel-${t}.png`) }); }
      }
      // une case cochée écrit sa ligne, et elle seule
      if (phone) {
        await page.click(box + ' input[type=checkbox]:not(:checked)');
        await until(() => fs.readFileSync(path.join(root, 'Cours.md'), 'utf8').includes('- [x] Exercice sur $\\sqrt{2}$'), 'la case');
        assert.strictEqual(fs.readFileSync(path.join(root, 'Cours.md'), 'utf8').replace(/ ✅ [\d-]+/, ''), COURS.replace('[ ]', '[x]'), 'la note jamais réécrite');
        put('Cours.md', COURS);
        // la réponse d'une case cochée, venue tard, ne ramène pas la note qu'on a quittée
        await page.waitForTimeout(800);
        await open('Cours', 'Premier plus dernier');
        await page.route('**/api/tasks/toggle', async (r) => { const res = await r.fetch(); await new Promise((ok) => setTimeout(ok, 700)); await r.fulfill({ response: res }); });
        const answered = page.waitForResponse('**/api/tasks/toggle');
        await page.click(box + ' input[type=checkbox]:not(:checked)');
        await open('Simple', '10 $');
        await answered;
        await page.waitForTimeout(400);
        assert.ok((await page.textContent(box)).includes('Un prix : 5 $'), where + 'case cochée puis autre note');
        put('Cours.md', COURS);
        await page.waitForTimeout(800);
        await open('Cours', 'Premier plus dernier');
      }

      // une relecture de fond de la note qu'on quitte ne revient pas par-dessus celle qui se charge
      if (phone) {
        await page.route((u) => u.pathname === '/api/note' && u.searchParams.get('id') === 'Simple', async (r) => { await new Promise((ok) => setTimeout(ok, 900)); await r.continue(); });
        await page.evaluate(() => { notesChanged(['Cours']); openNoteView('Simple'); });
        await until(async () => (await page.textContent(box)).includes('Un prix : 5 $'), where + 'la note demandée');
        await page.waitForTimeout(500);
        assert.ok((await page.textContent(box)).includes('Un prix : 5 $'), where + 'la note demandée reste');
      }

      // ---------- fausse, énorme, piégée : son texte ----------
      await open('Piège', 'Pièges');
      await until(() => page.evaluate((b) => !document.querySelector(b + ' .fx[data-fx="wait"]') && document.querySelector(b + ' .fx .katex'), box), where + 'pièges lus');
      const p = await page.evaluate((b) => {
        const el = document.querySelector(b);
        return { bad: [...el.querySelectorAll('.fx[data-fx="bad"]')].map((x) => x.textContent), a: el.querySelectorAll('.fx a, .fx img, .tabbar').length, img: el.querySelectorAll('img').length, pwned: window.PWNED, w: el.scrollWidth <= el.clientWidth + 1,
          em: Math.max(0, ...[...el.querySelectorAll('.fx [style]')].flatMap((x) => [...x.getAttribute('style').matchAll(/(-?[\d.]+)em/g)].map((m) => Math.abs(m[1])))) };
      }, box);
      assert.deepStrictEqual(p.bad, ['$\\frac{1$', '$\\href{javascript:window.PWNED=1}{x}$', '$\\includegraphics{https://pirate.example/a.png}$', '$\\htmlClass{tabbar}{x}$', '$\\def\\a{\\a\\a}\\a$', '$\\kern-9999em x$'], where);
      assert.ok(p.a === 0 && p.img === 0 && p.pwned === undefined && p.em <= 60, where + JSON.stringify(p));

      // ---------- une note énorme : la page répond pendant qu'elle se dessine ----------
      await page.evaluate(() => { window.LONG = 0; let last = performance.now(); (function beat() { const n = performance.now(); window.LONG = Math.max(window.LONG, n - last); last = n; setTimeout(beat, 0); })(); });
      await open('Bombe', 'fin');
      await until(() => page.evaluate((b) => document.querySelectorAll(b + ' .fx .katex').length >= 900, box), where + 'la note énorme', 30000);
      const long = await page.evaluate(() => window.LONG);
      assert.ok(long < 2500, where + `page bloquée ${Math.round(long)} ms`);

      if (!phone) {
        // en écrivant : la formule suit, une formule pas finie reste du texte
        await open('Simple', '10 $');
        await page.evaluate(() => setMode('split'));
        const type = async (v, want) => { await page.fill('#editor', v); await until(() => page.evaluate((w) => { const f = document.querySelector('#preview .fx'); return w === null ? !f : f?.dataset.fx === w; }, want), 'aperçu : ' + v); };
        await type('$x', null); await type('$x^$', 'bad'); await type('$x^2$', 'on');
        assert.ok((await page.evaluate(() => renderMarkdown('Réponse : $a^2$.'))).includes('class="katex"'), 'une réponse de l\'assistant aussi');
      }
      assert.deepStrictEqual(errors, [], where);
      await ctx.close();
    }

    // ---------- KaTeX injoignable : le texte reste, la note se lit ----------
    const ctx = await chrome.newContext(); await env.browserTrust(ctx, srv);
    const page = await ctx.newPage();
    await page.route('**/vendor/katex/**', (r) => r.abort());
    await page.goto(base);
    await until(() => page.evaluate(() => state.notes?.length >= 4).catch(() => false), 'les notes');
    await page.evaluate(() => openNote('Cours'));
    await until(async () => (await page.textContent('#preview')).includes('$u_{n+1} = u_n + r$'), 'le texte de la formule');
    await ctx.close();
  } finally { await chrome.close(); srv.close(); srv.server.closeAllConnections?.(); }
  console.log('OK formules et encadrés (règles, KaTeX servi par Cortex, pièges, PC et téléphone)');
})().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e); process.exit(1); });
