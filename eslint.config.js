// ESLint (npm run lint). Node en CommonJS pour le serveur, les tests et Electron ; navigateur pour public/.
// Les scripts de la page (public/index.html, public/m.html) sont des scripts classiques qui partagent leurs
// noms de premier niveau : chaque fichier reçoit comme globales les noms déclarés par les autres scripts de sa
// page, relevés ici dans la page elle-même (jamais une liste tenue à la main), plus ceux des bibliothèques de
// /vendor/. Ainsi no-undef trouve un nom mal tapé n'importe où dans la page. L'ordre de chargement (un nom
// utilisé pendant le chargement avant d'exister) est vérifié à part, par test/test_load_order.js.
'use strict';
const fs = require('fs');
const path = require('path');
const js = require('@eslint/js');
const globals = require('globals');
const espree = require('espree');

const PUBLIC = path.join(__dirname, 'public');

// what a /vendor/ script of the page puts on window
const VENDOR = {
  'marked.js': ['marked'],
  'purify.js': ['DOMPurify'],
  'force-graph.js': ['ForceGraph'],
  '3d-force-graph.js': ['ForceGraph3D'],
  'xterm.js': ['Terminal'],
  'addon-fit.js': ['FitAddon'],
};

// the <script src> of a page, in order: [{ file: 'public/app/core.js', vendor, module }]
function scriptsOf(html) {
  const text = fs.readFileSync(path.join(PUBLIC, html), 'utf8');
  return [...text.matchAll(/<script\b([^>]*)\ssrc="(\/[^"]+\.m?js)"/g)].map(([, attrs, src]) => ({
    file: 'public' + src,
    vendor: src.startsWith('/vendor/') ? path.basename(src) : null,
    module: /type="module"/.test(attrs),
  }));
}

// the names a script gives the page: its top-level declarations (declared), and what it puts on window
// (window.X = …, globalThis.X = …, root.X = … in a shared file)
function namesOf(file, module) {
  const ast = espree.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'), { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' });
  const declared = new Set();
  const put = new Set();
  const pattern = (p) => {
    if (!p) return;
    if (p.type === 'Identifier') declared.add(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach((x) => pattern(x.type === 'RestElement' ? x.argument : x.value));
    else if (p.type === 'ArrayPattern') p.elements.forEach(pattern);
    else if (p.type === 'RestElement') pattern(p.argument);
    else if (p.type === 'AssignmentPattern') pattern(p.left);
  };
  if (!module) {
    for (const st of ast.body) {
      if ((st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') && st.id) declared.add(st.id.name);
      else if (st.type === 'VariableDeclaration') st.declarations.forEach((d) => pattern(d.id));
    }
  }
  (function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed
      && n.left.object.type === 'Identifier' && ['window', 'globalThis', 'self', 'root'].includes(n.left.object.name)) put.add(n.left.property.name);
    for (const k in n) {
      if (k === 'parent') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v);
    }
  })(ast);
  return { declared, put };
}

// file → { page: globals } for every page script of index.html and m.html
const pageGlobals = new Map();
for (const html of ['index.html', 'm.html']) {
  const scripts = scriptsOf(html);
  const all = new Set();
  const own = new Map();
  for (const s of scripts) {
    if (s.vendor) { (VENDOR[s.vendor] || []).forEach((n) => all.add(n)); continue; }
    const { declared, put } = namesOf(s.file, s.module);
    declared.forEach((n) => all.add(n));
    put.forEach((n) => all.add(n));
    own.set(s.file, declared);
  }
  for (const [file, declared] of own) {
    // a script's own declarations are not globals for it (no-redeclare); module scripts see only window
    const mine = [...all].filter((n) => !declared.has(n));
    if (!pageGlobals.has(file)) pageGlobals.set(file, []);
    pageGlobals.get(file).push(new Set(mine));
  }
}
// a script loaded by both pages only gets the names both pages have
const pageConfigs = [...pageGlobals].map(([file, sets]) => {
  const names = [...sets[0]].filter((n) => sets.every((s) => s.has(n)));
  return { files: [file], languageOptions: { globals: Object.fromEntries(names.map((n) => [n, 'writable'])) } };
});

// the browser's globals, without `when` (listed by the globals package, but no browser has it: public/m.js
// declares its own)
const browser = { ...globals.browser };
delete browser.when;

// the files of public/ that the server or the tests also load by require
const shared = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.js') && /module\.exports/.test(fs.readFileSync(path.join(PUBLIC, f), 'utf8'))).map((f) => 'public/' + f);

module.exports = [
  {
    ignores: [
      'node_modules/**', 'public/vendor-built/**', 'editor/onlyoffice/**', '.claude/**', 'dist/**', 'build/**',
      'test/.deps/**', 'vault/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    // the eslint-disable-line comments of lib/brief.js stay valid, even though ignoreRestSiblings already covers them
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      // control characters (\x00-\x1f) are matched on purpose by the patterns that clean text
      'no-control-regex': 'off',
      // non-breaking spaces (French numbers and dates) are written as such in patterns and texts
      'no-irregular-whitespace': ['error', { skipStrings: true, skipComments: true, skipRegExps: true, skipTemplates: true }],
    },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { sourceType: 'script', globals: browser },
    rules: {
      // the page scripts share their top-level names: one used only by another script is not unused
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
  { files: ['public/brain3d.js'], languageOptions: { sourceType: 'module' } },
  { files: shared, languageOptions: { globals: { ...browser, ...globals.commonjs } } },
  ...pageConfigs,
  {
    // the Word editor, bundled by esbuild (scripts/build-editor.js)
    files: ['editor/**/*.jsx'],
    // ESLint 9 does not see a name used only in JSX (<DocxEditor>): components are written with a capital
    languageOptions: { sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } }, globals: browser },
    rules: { 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^[A-Z]' }] },
  },
  {
    // TEMPORAIRE, à corriger après la fusion des branches en cours : un \[ inutile (sans effet) dans une regex
    files: ['public/app/editor-tools.js'],
    rules: { 'no-useless-escape': 'off' },
  },
];
