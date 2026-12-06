#!/usr/bin/env node
// Bundles the Word editor (editor/cortex-docx.jsx + @docx-editor.dev/react) into public/vendor-built/.
// Runs from `postinstall`, so it must never fail an install: without the dev dependencies
// (production install) it prints one line and exits 0. Usage: npm run build:editor
'use strict';
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'vendor-built');

let esbuild;
try {
  esbuild = require('esbuild');
  require.resolve('@docx-editor.dev/react', { paths: [ROOT] });
  require.resolve('react-dom/client', { paths: [ROOT] });
} catch {
  console.log('build-editor : esbuild ou l\'éditeur Word absent (installation sans devDependencies), bundle ignoré.');
  process.exit(0);
}

esbuild.build({
  entryPoints: [path.join(ROOT, 'editor', 'cortex-docx.jsx')],
  outfile: path.join(OUT, 'docx-editor.js'), // the imported CSS lands next to it as docx-editor.css
  bundle: true,
  format: 'esm', // not iife: the engine awaits its WASM at top level; load with <script type="module"> or import()
  minify: true,
  jsx: 'automatic',
  platform: 'browser',
  target: 'chrome120',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.gif': 'dataurl' },
}).then(() => console.log('build-editor : public/vendor-built/docx-editor.js et .css prêts'))
  .catch((e) => {
    // A failed bundle must not break `npm install`; `npm run check` catches the missing file.
    console.error('build-editor : échec du bundle :', e.message);
    process.exit(process.env.npm_lifecycle_event === 'postinstall' ? 0 : 1);
  });

// The page that hosts the Excel / PowerPoint editor (editor/onlyoffice, AGPL-3.0): its script and the worker of
// the format converter. The vendored code stays untouched: the two things Cortex changes are replaced here.
//   - the converter's worker is a file next to the bundle (the original relies on the Next.js loader);
//   - the logo comes from the editor's own origin, not from a CDN (the page has no network access).
const fsOO = require('fs');
const OO = path.join(ROOT, 'editor', 'onlyoffice');
const patchOO = {
  name: 'cortex-onlyoffice',
  setup(build) {
    // file: its path from the vendored folder, with "/" (matched with "\" too, on Windows)
    const swap = (file, pairs) => build.onLoad({ filter: new RegExp(file.split('/').map((s) => s.replace(/\./g, '\\.')).join('[\\\\/]') + '$') }, async (args) => {
      let code = await fsOO.promises.readFile(args.path, 'utf8');
      for (const [from, to] of pairs) {
        if (!code.includes(from)) throw new Error('build-editor : ' + file + ' a changé, « ' + from.slice(0, 40) + ' » introuvable');
        code = code.split(from).join(to);
      }
      return { contents: code, loader: 'ts' };
    });
    swap('internal/editor/x2t.ts', [['new URL("./x2t.worker.ts", import.meta.url)', 'new URL("./oo-x2t-worker.js", import.meta.url)']]);
    swap('const/index.ts', [['https://cdn.jsdelivr.net/npm/simple-icons@9.21.0/icons/microsoftoffice.svg', '/oo-logo.svg']]);
    // no « Nouveau : ... » bubbles over the document at each opening
    swap('core/editor-manager.ts', [['features: {', 'features: { featuresTips: false,']]);
  },
};
// exceljs only serves to open CSV files, which Cortex never gives to this editor: a stub instead of 1 MB more
// the bundle is AGPL-3.0 like the code it is built from: it says so, and its licence is shipped next to it
const OO_NOTICE = '/*! Cortex: page of the Excel / PowerPoint editor. Built from editor/onlyoffice (onlyoffice-web-comp, AGPL-3.0). Licence: oo-LICENSE.txt. Source: https://github.com/hugobertagna/cortex/tree/main/editor/onlyoffice */';
const ooBase = { bundle: true, format: 'esm', minify: true, platform: 'browser', target: 'chrome120', logLevel: 'warning', plugins: [patchOO], banner: { js: OO_NOTICE }, legalComments: 'none', alias: { 'exceljs/dist/exceljs.min': path.join(OO, 'no-exceljs.mjs') } };
if (fsOO.existsSync(path.join(OO, 'cortex-oo.mjs'))) {
  Promise.all([
    esbuild.build({ ...ooBase, entryPoints: [path.join(OO, 'cortex-oo.mjs')], outfile: path.join(OUT, 'oo-host.js') }),
    esbuild.build({ ...ooBase, entryPoints: [path.join(OO, 'onlyoffice-web-comp', 'internal', 'editor', 'x2t.worker.ts')], outfile: path.join(OUT, 'oo-x2t-worker.js') }),
  ]).then(() => fsOO.promises.copyFile(path.join(OO, 'LICENSE'), path.join(OUT, 'oo-LICENSE.txt')))
    .then(() => console.log('build-editor : public/vendor-built/oo-host.js et oo-x2t-worker.js prêts'))
    .catch((e) => {
      console.error('build-editor : échec du bundle ONLYOFFICE :', e.message);
      process.exit(process.env.npm_lifecycle_event === 'postinstall' ? 0 : 1);
    });
}
