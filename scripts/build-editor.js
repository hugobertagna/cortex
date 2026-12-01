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
