// Thème clair : the two palettes of public/css/tokens.css have the same variables and readable text, no color is
// written outside them (but the commented fixed ones of FIXED), « Apparence » of Réglages chooses the theme of this
// PC (localStorage, applied before the first paint, « Comme le système » live, printing in the light theme), the
// application is told (preload), the phone page (the same palettes) and the login page (its own) follow the system. Then the page in Chromium.
'use strict';
/* global document, window, getComputedStyle, CSSTransition, CortexTheme, openNote, openPrefs, setPanel, setRightTab -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { pageScripts, cssText } = require('./env');
const Theme = require(repo + '/public/theme.js');

const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');
const css = cssText();

// ---------- colors: luminance and contrast (WCAG 2) ----------
const hex6 = (h) => { h = h.replace('#', '').toLowerCase(); return h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6); };
const rgbOf = (c) => {
  c = c.trim();
  if (c.startsWith('#')) { const h = hex6(c); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
  const m = c.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  assert.ok(m, 'couleur illisible : ' + c);
  return m.slice(1, 4).map(Number);
};
const lum = (c) => {
  const [r, g, b] = rgbOf(c).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// ---------- the stylesheet, rule by rule (comments out, @media, @supports and @container kept as a prefix of the selector) ----------
function rules(text) {
  const out = [];
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (s, ctx) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      const sel = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      for (; j < s.length && depth; j++) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; }
      const body = s.slice(open + 1, j - 1);
      if (/^@(media|supports|container)\b/.test(sel)) walk(body, ctx + sel + ' ');
      else out.push({ sel: ctx + sel, body });
      i = j;
    }
  };
  walk(src, '');
  return out;
}
const vars = (body) => new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)].map((m) => [m[1], m[2].trim()]));
const all = rules(css);
const darkRule = all.find((r) => r.sel === ':root, .keep-dark');
const lightRule = all.find((r) => r.sel === '[data-theme="light"]');
assert.ok(darkRule && lightRule, 'les deux palettes de tokens.css');
const dark = vars(darkRule.body);
const light = vars(lightRule.body);

// the same variables in both, and a color-scheme each
assert.deepStrictEqual([...light.keys()].sort(), [...dark.keys()].sort(), 'mêmes variables dans les deux palettes');
assert.ok(dark.size >= 60, 'la palette a toutes ses couleurs : ' + dark.size);
assert.ok(/color-scheme:\s*dark/.test(darkRule.body) && /color-scheme:\s*light/.test(lightRule.body), 'color-scheme de chaque thème');
for (const name of ['--bg', '--bg1', '--bg2', '--bg3', '--line', '--line2', '--fg', '--fg2', '--fg3', '--accent', '--accent-dim', '--link', '--ghost', '--tag', '--tag-bg', '--crit', '--high', '--med', '--low', '--ok', '--code-bg', '--shadow']) {
  assert.ok(dark.has(name), 'variable d\'origine ' + name);
}
// the colors the canvas of the map reads (hexA of public/app/brain.js): plain #rrggbb
for (const [name, v] of [...dark, ...light]) {
  if (/^--(tint-\d|map-(sky|core|label|ghost|ghost-core|plain|pdf|doc)$)/.test(name)) assert.ok(/^#[0-9a-f]{6}$/i.test(v), `${name} en #rrggbb pour la carte : ${v}`);
}
assert.strictEqual([...dark.keys()].filter((k) => /^--tint-\d$/.test(k)).length, 10, 'dix teintes de dossiers');
// the window of the application before the page: the background of each palette (--st-app)
assert.strictEqual(Theme.BG.dark, '#' + hex6(dark.get('--st-app')));
assert.strictEqual(Theme.BG.light, '#' + hex6(light.get('--st-app')));

// ---------- readable text: WCAG AA (4.5:1) for the text of the page, in both themes ----------
const PAIRS = [
  ['--fg', '--bg'], ['--fg', '--bg1'], ['--fg', '--bg2'], ['--fg', '--bg3'], ['--fg-body', '--bg'], ['--fg-body', '--code-bg'],
  ['--fg2', '--bg'], ['--fg2', '--bg1'], ['--fg2', '--bg2'], ['--fg2', '--bg3'],
  ['--fg3', '--bg'], ['--fg3', '--bg1'], ['--fg3', '--bg2'], ['--muted', '--bg'],
  ['--accent', '--bg'], ['--accent', '--bg1'], ['--accent', '--bg2'], ['--link', '--bg'], ['--link', '--bg1'],
  ['--tag', '--bg'], ['--crit', '--bg'], ['--high', '--bg'], ['--med', '--bg'], ['--low', '--bg'], ['--ok', '--bg'],
  ['--warn', '--bg'], ['--danger', '--bg'], ['--del-fg', '--bg'], ['--add-fg', '--bg'], ['--on-fg', '--fg'],
  ['--fg', '--hover'], ['--fg', '--sel'], ['--map-label', '--map-bg'],
  // Studio (home tiles and frame)
  ['--fg', '--st-tile'], ['--fg2', '--st-tile'], ['--fg', '--st-well'], ['--fg2', '--st-well'], ['--fg', '--st-app'],
  ['--on-accent', '--accent'], ['--st-pill-fg', '--st-pill'], ['--st-mint-fg', '--st-mint'], ['--high', '--st-tile'],
  // the columns of the week (--st-well) and today's column (--st-today): hours, places, late, labels of the hours
  ['--muted', '--st-well'], ['--ok', '--st-well'], ['--high', '--st-well'], ['--med', '--st-well'],
  ['--fg', '--st-today'], ['--fg2', '--st-today'], ['--muted', '--st-today'], ['--ok', '--st-today'], ['--high', '--st-today'], ['--med', '--st-today'], ['--accent', '--st-today'],
  // the block of ink (the day, the voice), the box on it, what is late, the highlighter
  ['--on-ink', '--ink'], ['--on-ink2', '--ink'], ['--ink-well-fg', '--ink-well'], ['--ink-well-fg2', '--ink-well'], ['--late', '--ink-well'],
  ['--late', '--bg'], ['--late', '--st-tile'], ['--late', '--st-well'], ['--late', '--st-today'], ['--hl-fg', '--hl'],
  ['--accent', '--sel'], ['--fg', '--st-tile'], ['--accent', '--st-tile'], ['--muted', '--st-tile'], ['--fg3', '--st-tile'],
  // a note is a sheet of --st-tile
  ['--fg-body', '--st-tile'], ['--link', '--st-tile'], ['--tag', '--st-tile'], ['--crit', '--st-tile'], ['--med', '--st-tile'], ['--low', '--st-tile'], ['--ok', '--st-tile'], ['--warn', '--st-tile'], ['--danger', '--st-tile'], ['--del-fg', '--st-tile'], ['--add-fg', '--st-tile'],
];
for (const n of ['--st-app', '--st-tile', '--st-line', '--st-well', '--st-today', '--on-accent', '--st-pill', '--st-pill-fg', '--st-mint', '--st-mint-fg', '--st-glare', '--st-shadow']) {
  assert.ok(dark.has(n) && light.has(n), 'variable Studio ' + n);
}
for (const [pal, name] of [[dark, 'sombre'], [light, 'clair']]) {
  for (const [fg, bg] of PAIRS) {
    const c = contrast(pal.get(fg), pal.get(bg));
    assert.ok(c >= 4.5, `thème ${name} : ${fg} sur ${bg} = ${c.toFixed(2)} (4,5 au moins)`);
  }
  // the folder colors as text on the page (legend of the map, tree)
  for (let i = 0; i < 10; i++) assert.ok(contrast(pal.get('--tint-' + i), pal.get('--bg')) >= 3, `thème ${name} : --tint-${i} visible`);
}

// the faint labels of a day of the week (« Rien de prévu », a public holiday, the head of an empty day): a color checked above on both columns
for (const sel of ['.day-free', '.day-head .dferie', '.day.free .day-head']) {
  const own = all.filter((r) => r.sel === sel || r.sel.endsWith(') ' + sel)).map((r) => (r.body.match(/(?:^|[;\s])color:\s*var\((--[\w-]+)\)/) || [])[1]).filter(Boolean);
  assert.ok(own.length, `${sel} : une couleur de la palette`);
  for (const v of own) for (const bg of ['--st-well', '--st-today']) assert.ok(PAIRS.some(([f, b]) => f === v && b === bg), `${sel} : ${v} sur ${bg} n'est pas vérifiée par PAIRS`);
}

// ---------- no color written outside the palettes, but these (couleur fixe, commented in public/css/) ----------
const FIXED = [
  [/^#graph3d$|^\.b3-|^\.scene-tooltip$|^\.brain-card$|^\.bc-|^\.brain-note$|^\.bn-/, 'la carte 3D : un ciel sombre dans les deux thèmes (#graphView prend .keep-dark)'],
  [/^@media print #preview/, 'l\'impression : du noir sur le papier blanc'],
  [/^\.doc-sheet-grid$|^\.sg-/, 'la feuille Excel : un document, blanc comme dans Excel'],
];
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(?:white|black|red|green|blue|gray|grey|silver|yellow|orange|purple|pink)\b(?!-)/g;
const colorsIn = (body) => body.replace(/url\([^)]*\)/g, '').replace(/\b\w+\(\s*var\(--/g, 'var(--').match(COLOR);
const loose = [];
for (const r of all) {
  if (r === darkRule || r === lightRule) continue;
  // a color function made of the palette's variables (oklch(var(--sub-l) var(--sub-c) var(--h))) follows the theme
  const found = colorsIn(r.body);
  if (!found) continue;
  if (FIXED.some(([re]) => re.test(r.sel))) continue;
  loose.push(`${r.sel} : ${found.join(', ')}`);
}
assert.deepStrictEqual(loose, [], 'couleurs écrites en dur hors des palettes');
// each fixed place says why in the stylesheet
assert.ok((css.match(/couleur fixe/g) || []).length >= 1 + FIXED.length, 'chaque couleur fixe est commentée dans public/css/');

// ---------- the choice: public/theme.js ----------
assert.deepStrictEqual(Theme.CHOICES, ['dark', 'light', 'system']);
assert.deepStrictEqual(Object.values(Theme.LABELS), ['Sombre', 'Clair', 'Comme le système']);
assert.strictEqual(Theme.norm(undefined), 'dark', '« Sombre » tant que rien n\'est choisi');
assert.strictEqual(Theme.norm('rose'), 'dark');
assert.strictEqual(Theme.resolve('light', true), 'light');
assert.strictEqual(Theme.resolve('dark', false), 'dark');
assert.strictEqual(Theme.resolve('system', true), 'dark');
assert.strictEqual(Theme.resolve('system', false), 'light');
const html = read('public/index.html');
const head = html.slice(0, html.indexOf('</head>'));
assert.ok(/<script src="\/theme\.js"><\/script>/.test(head), 'theme.js dans le <head> : le thème avant le premier affichage');
assert.ok(!/<script[^>]*\b(defer|async)\b[^>]*theme\.js/.test(head), 'theme.js ni defer ni async');
const themeJs = read('public/theme.js');
assert.ok(/localStorage/.test(themeJs) && /prefers-color-scheme: dark/.test(themeJs) && /addEventListener\('change'/.test(themeJs), 'réglage du PC, suit le système en direct');
assert.ok(/beforeprint/.test(themeJs) && /afterprint/.test(themeJs), 'l\'impression en clair, puis le thème choisi');
assert.ok(!/fetch\(|\/api\//.test(themeJs), 'rien ne part vers le serveur ni le dossier de notes');
// the old handlers of printing are gone (one place for the theme)
for (const s of pageScripts('/app/')) assert.ok(!/dataset\.theme\s*=/.test(s.text), s.file + ' ne change pas le thème lui-même');

// ---------- « Apparence » of Réglages ----------
const scripts = pageScripts('/app/');
const at = (f) => scripts.findIndex((s) => s.file === f);
assert.ok(at('public/app/appearance.js') > at('public/app/prefs.js') && at('public/app/appearance.js') < at('public/app/boot.js'), 'appearance.js entre prefs.js et boot.js');
const appearance = scripts[at('public/app/appearance.js')].text;
assert.ok(/onPrefsOpen\('#prefsAppearance'/.test(appearance), 'la section Apparence est enregistrée');
assert.ok(/CortexTheme/.test(appearance) && /type="radio"/.test(appearance), 'trois choix');
assert.ok(/<section class="prefs-sec" id="prefsAppearance" hidden><\/section>/.test(html), 'la section dans la page');

// ---------- the application: preload and main process ----------
const preload = read('electron/preload.js');
const main = read('electron/main.js');
assert.ok(/setTheme: \(choice\) => ipcRenderer\.invoke\('cortex:set-theme', choice\)/.test(preload), 'preload : setTheme');
assert.ok(/ipcMain\.handle\('cortex:set-theme'/.test(main) && /nativeTheme\.themeSource = choice/.test(main), 'main : nativeTheme suit le choix');
assert.ok(/Theme\.CHOICES\.includes\(choice\)/.test(main) && /fromApp\(e\)/.test(main.slice(main.indexOf("'cortex:set-theme'"))), 'main : seulement de la page de Cortex, seulement les trois choix');
assert.ok(/backgroundColor: Theme\.BG\[themeNow\(\)\]/.test(main), 'la fenêtre a la couleur du dernier choix au démarrage');
assert.ok(/window\.cortexApp\?\.setTheme\?\.\(/.test(themeJs), 'sans l\'application (navigateur), rien ne casse');

// ---------- the phone: the palettes of the PC, « Comme le système » until something is chosen ----------
{
  const page = read('public/m.html');
  assert.ok(/<html[^>]* data-theme-first="system"/.test(page) && /dataset\.themeFirst/.test(themeJs), 'm.html : le système d\'office');
  const mHead = page.slice(0, page.indexOf('</head>'));
  assert.ok(/<script src="\/theme\.js"><\/script>/.test(mHead) && !/<style/.test(page), 'm.html : theme.js avant l\'affichage, aucun style dans la page');
  const phone = rules(cssText('m.html'));
  assert.ok(phone.some((r) => r.sel === ':root, .keep-dark') && phone.some((r) => r.sel === '[data-theme="light"]'), 'm.html : tokens.css');
  const loosePhone = phone.filter((r) => ![':root, .keep-dark', '[data-theme="light"]'].includes(r.sel) && colorsIn(r.body)).map((r) => r.sel);
  assert.deepStrictEqual(loosePhone, [], 'm-*.css : couleurs hors des palettes');
}
// every var(--…) of the two pages exists: a palette, a :root, the element or the script that sets it
for (const page of ['index.html', 'm.html']) {
  const text = (cssText(page) + ['added.css', 'mail-view.css', 'spend-add.css'].map((f) => read('public/' + f)).join('\n')).replace(/\/\*[\s\S]*?\*\//g, '');
  const known = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const js = pageScripts('/', page).map((s) => s.text).join('\n');
  const lost = [...new Set([...text.matchAll(/var\((--[\w-]+)\s*([,)])/g)].filter((m) => m[2] === ')').map((m) => m[1]))].filter((v) => !known.has(v) && !js.includes(v));
  assert.deepStrictEqual(lost, [], page + ' : variables qui n\'existent pas');
}

// ---------- the pages shown before the connection follow the system, with their own palettes (no other file is served) ----------
for (const f of ['public/login.html', 'public/bienvenue.html']) {
  const page = read(f);
  const style = page.slice(page.indexOf('<style>'), page.indexOf('</style>'));
  const r = rules(style.replace('<style>', ''));
  const d = r.find((x) => x.sel === ':root');
  const l = r.find((x) => x.sel === '@media (prefers-color-scheme: light) :root');
  assert.ok(d && l, f + ' : les deux palettes');
  const dv = vars(d.body);
  const lv = vars(l.body);
  assert.deepStrictEqual([...lv.keys()].sort(), [...dv.keys()].sort(), f + ' : mêmes variables');
  assert.ok(/color-scheme:\s*dark/.test(d.body) && /color-scheme:\s*light/.test(l.body), f + ' : color-scheme');
  for (const [pal, name] of [[dv, 'sombre'], [lv, 'clair']]) {
    for (const [fg, bg] of [['--fg', '--bg'], ['--fg', '--card'], ['--fg2', '--bg'], ['--fg2', '--card'], ['--accent', '--bg'], ['--err', '--bg'], ['--on-accent', '--accent']]) {
      const c = contrast(pal.get(fg), pal.get(bg));
      assert.ok(c >= 4.5, `${f}, thème ${name} : ${fg} sur ${bg} = ${c.toFixed(2)}`);
    }
  }
  if (f === 'public/login.html') {
    const metas = [...page.matchAll(/<meta name="theme-color" content="(#[0-9a-f]{6})" media="\(prefers-color-scheme: (dark|light)\)">/gi)];
    assert.deepStrictEqual(metas.map((m) => m[2]), ['dark', 'light'], f + ' : theme-color des deux thèmes');
    assert.strictEqual(metas[0][1].toLowerCase(), '#' + hex6(dv.get('--bg')), f + ' : theme-color sombre = --bg');
    assert.strictEqual(metas[1][1].toLowerCase(), '#' + hex6(lv.get('--bg')), f + ' : theme-color clair = --bg');
  }
  const looseHere = r.filter((x) => x !== d && x !== l).filter((x) => colorsIn(x.body)).map((x) => x.sel);
  assert.deepStrictEqual(looseHere, [], f + ' : couleurs hors des palettes');
}

// ---------- in Chromium: choose « Clair » in Réglages, reload, the system, printing ----------
(async () => {
  let pw;
  try { pw = require('playwright'); } catch { console.log('theme: OK (navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('theme: OK (navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = path.join(scratch, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n\nDu **texte**, un `code` et un #tag.\n\n```js\nconst a = 1;\n```\n\n> [!note] Une remarque\n> à lire\n');
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const errors = [];
  try {
    const ctx = await chrome.newContext({ viewport: { width: 1300, height: 850 }, colorScheme: 'dark' });
    await require('./env').browserTrust(ctx, srv); // the secret of the test server (lib/local-auth.js)
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const now = () => page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      fg: getComputedStyle(document.body).color,
      stored: localStorage.getItem('cortexTheme'),
      meta: document.querySelector('meta[name="theme-color"]').content,
    }));
    const isLight = (c) => lum(c) > 0.8;
    const isDark = (c) => lum(c) < 0.05;
    await page.goto(base + '/');
    await page.waitForFunction(() => typeof openPrefs === 'function' && document.querySelector('#tree, .tree'));
    let s = await now();
    assert.strictEqual(s.theme, 'dark', 'sombre par défaut');
    assert.ok(isDark(s.bg), 'fond sombre par défaut : ' + s.bg);
    assert.strictEqual(s.stored, null, 'rien n\'est écrit tant que rien n\'est choisi');

    // Réglages → Apparence → Clair
    await page.evaluate(() => openPrefs());
    await page.waitForSelector('#prefsAppearance:not([hidden]) input[value="light"]');
    assert.ok(await page.isChecked('#prefsAppearance input[value="dark"]'), '« Sombre » coché');
    assert.deepStrictEqual(await page.$$eval('#prefsAppearance label', (l) => l.map((x) => x.textContent.trim())), ['Sombre', 'Clair', 'Comme le système']);
    await page.check('#prefsAppearance input[value="light"]');
    s = await now();
    assert.strictEqual(s.theme, 'light', 'data-theme passe à light');
    assert.ok(isLight(s.bg), 'fond clair tout de suite, sans recharger : ' + s.bg);
    assert.ok(contrast(s.fg, s.bg) >= 4.5, 'texte lisible sur le fond clair');
    assert.strictEqual(s.stored, 'light', 'gardé sur ce PC');
    assert.strictEqual(s.meta, Theme.BG.light);
    // the modal itself is light too
    const box = await page.$eval('#prefsModal .acc-box', (el) => getComputedStyle(el).backgroundColor);
    assert.ok(isLight(box), 'la fenêtre Réglages est claire : ' + box);
    await page.keyboard.press('Escape');

    // a reload keeps it, from the first paint (the <head> script, before the scripts of the page)
    await page.reload();
    const first = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.strictEqual(first, 'light', 'clair dès le chargement');
    await page.waitForFunction(() => typeof openNote === 'function' && document.querySelector('#tree, .tree'));
    s = await now();
    assert.ok(isLight(s.bg), 'toujours clair après rechargement');

    // nothing dark on dark nor light on light: the text of a note, its code, the tree, the dashboard, the rail
    const scan = () => page.evaluate(async () => {
      // a color half way (the pill of the rail takes .2 s) is not the one that is read: the transitions first
      await Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {})));
      const parse = (c) => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
      const lumOf = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if ((c[3] ?? 1) > 0.5) return c; } return [255, 255, 255]; };
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        if (!el.offsetParent || el.closest('.keep-dark, svg, canvas, iframe, .hidden')) continue;
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const st = getComputedStyle(el);
        if (st.visibility !== 'visible' || Number(st.opacity) < 0.5) continue;
        const a = lumOf(parse(st.color));
        const b = lumOf(bgOf(el));
        const c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (c < 2.5) out.push(`${el.tagName.toLowerCase()}.${el.className} « ${el.textContent.trim().slice(0, 30)} » ${c.toFixed(2)}`);
      }
      return out;
    });
    assert.deepStrictEqual(await scan(), [], 'aucun texte illisible en thème clair : l\'accueil');
    await page.evaluate(() => openNote('Note.md'));
    await page.waitForTimeout(400);
    assert.deepStrictEqual(await scan(), [], 'aucun texte illisible en thème clair : une note');
    await page.evaluate(() => { setPanel(true); setRightTab('ai'); openPrefs(); });
    await page.waitForTimeout(300);
    assert.deepStrictEqual(await scan(), [], 'aucun texte illisible en thème clair : Réglages et l\'assistant');
    await page.keyboard.press('Escape');

    // « Comme le système »: follows prefers-color-scheme live
    await page.evaluate(() => CortexTheme.set('system'));
    assert.strictEqual((await now()).theme, 'dark', 'système sombre → sombre');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    // printing: light, then the user's own theme back (here: the system, dark)
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.strictEqual((await now()).theme, 'light', 'impression en clair');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.strictEqual((await now()).theme, 'dark', 'après l\'impression : le thème du système');
    // « Sombre » ignores the system
    await page.evaluate(() => CortexTheme.set('dark'));
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(100);
    assert.strictEqual((await now()).theme, 'dark', '« Sombre » ne suit pas le système');
    await ctx.close();

    // the phone page follows the system
    for (const scheme of ['dark', 'light']) {
      const c2 = await chrome.newContext({ viewport: { width: 390, height: 800 }, colorScheme: scheme });
      await require('./env').browserTrust(c2, srv); // the secret of the test server (lib/local-auth.js)
      const p2 = await c2.newPage();
      await p2.goto(base + '/m.html');
      const bg = await p2.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.ok(scheme === 'light' ? isLight(bg) : isDark(bg), `m.html suit le système (${scheme}) : ${bg}`);
      await c2.close();
    }
    assert.deepStrictEqual(errors, [], 'pas d\'erreur dans la page');
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
  console.log('theme: OK');
})().catch((e) => { console.error(e); process.exit(1); });
