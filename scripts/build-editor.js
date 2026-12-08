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

// The drawing editor (editor/cortex-draw.jsx + @excalidraw/excalidraw, MIT) -> public/vendor-built/excalidraw/,
// served at /vendor/excalidraw/. ESM split in chunks: the French texts only are loaded (each language is a chunk),
// and the worker that cuts the fonts for an export stays a file of its own (the package requires it).
// Nothing may be fetched from elsewhere: the package falls back on a CDN (esm.sh) for its fonts, cut here; its
// fonts are copied next to the bundle (window.EXCALIDRAW_ASSET_PATH = /vendor/excalidraw/, set by the page), but
// not Xiaolai (13 MB of Chinese letters: without it, such letters take a font of the system).
const fsX = require('fs');
const XDIR = path.join(OUT, 'excalidraw');
let xPkg = null;
try { xPkg = path.join(path.dirname(require.resolve('@excalidraw/excalidraw', { paths: [ROOT] })), '..', '..'); } catch { /* not installed */ }
// Each change: the files that hold `marker` must hold `re` (else the package changed: the build stops), replaced by `to`.
const X_PATCHES = [
  // createUrls of the fonts: [the asset path given by the page, then the CDN] -> the asset path only
  { what: 'le repli sur le CDN des polices', marker: 'ASSETS_FALLBACK_URL', re: /(\w+)\.push\(new URL\((\w+),(\w+)\.ASSETS_FALLBACK_URL\)\),\1\}/, to: '$1}' },
  { what: "l'adresse du CDN", marker: 'https://esm.sh/', re: /https:\/\/esm\.sh\//g, to: 'about:blank#' },
  // an « unload » listener (Chrome refuses them now and says so in the console): the page is going anyway
  { what: 'son écouteur « unload »', marker: 'window,"unload"', re: /\w+\(window,"unload",this\.onUnload,!1\),/, to: '' },
  // the « more tools » menu: no web embed (YouTube, Figma…: a page of the internet in the drawing), no « Generate »
  // (Mermaid is not bundled, below)
  { what: "l'outil « Intégration Web »", marker: 'setActiveTool({type:"embeddable"})', re: /\w+\(\w+\.Item,\{onSelect:\(\)=>\w+\.setActiveTool\(\{type:"embeddable"\}\),icon:\w+,"data-testid":"toolbar-embeddable",selected:\w+,children:\w+\("toolBar\.embeddable"\)\}\),/, to: '' },
  { what: 'le titre « Generate »', marker: 'children:"Generate"', re: /\w+\("div",\{style:\{margin:"6px 0",fontSize:14,fontWeight:600\},children:"Generate"\}\),/, to: '' },
  { what: "l'entrée Mermaid", marker: 'toolBar.mermaidToExcalidraw")}', re: /\w+\(\w+\.Item,\{onSelect:\(\)=>\w+\.setOpenDialog\(\{name:"ttd",tab:"mermaid"\}\),icon:\w+,"data-testid":"toolbar-embeddable",children:\w+\("toolBar\.mermaidToExcalidraw"\)\}\),/, to: '' },
];
// browser-fs-access (the files of Excalidraw): « supported » stays false, see the plugin below
const X_FILES_API = { what: "son choix de l'API des fichiers", re: /else if\("showOpenFilePicker"in self\)return"showOpenFilePicker";/ };
const xApplied = new Set();
const patchX = {
  name: 'cortex-excalidraw',
  setup(build) {
    build.onLoad({ filter: /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/][^\\/]+\.js$/ }, async (args) => {
      let code = await fsX.promises.readFile(args.path, 'utf8');
      for (const x of X_PATCHES) {
        if (!code.includes(x.marker)) continue;
        x.re.lastIndex = 0;
        if (!x.re.test(code)) throw new Error('build-editor : Excalidraw a changé, ' + x.what + ' introuvable');
        x.re.lastIndex = 0;
        code = code.replace(x.re, x.to);
        xApplied.add(x.what);
      }
      return { contents: code, loader: 'js' };
    });
    // « Exporter l'image… » and the image tool go through browser-fs-access, which takes the File System Access API
    // when the page has it (showSaveFilePicker, then createWritable): a permission the application refuses
    // (lib/app-origin.js), so the export ended on « Failed to execute 'createWritable' ». Its other way everywhere
    // instead: a download (the save window of the application, the downloads of a browser) and an <input type="file">.
    build.onLoad({ filter: /[\\/]browser-fs-access[\\/]dist[\\/]index\.[cm]?js$/ }, async (args) => {
      const code = await fsX.promises.readFile(args.path, 'utf8');
      if (!X_FILES_API.re.test(code)) throw new Error('build-editor : browser-fs-access a changé, ' + X_FILES_API.what + ' introuvable');
      xApplied.add(X_FILES_API.what);
      return { contents: code.replace(X_FILES_API.re, ''), loader: 'js' };
    });
    build.onEnd((result) => {
      const missed = [...X_PATCHES, X_FILES_API].filter((x) => !xApplied.has(x.what)).map((x) => x.what);
      if (missed.length && !result.errors.length) result.errors.push({ text: 'Excalidraw a changé, introuvable : ' + missed.join(', ') });
    });
    // the « text to diagram » dialog (Mermaid, several MB) is never offered (aiEnabled: false, entry removed above):
    // never bundled
    build.onResolve({ filter: /^@excalidraw\/mermaid-to-excalidraw$/ }, () => ({ path: 'no-mermaid', namespace: 'cortex-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'cortex-stub' }, () => ({ contents: 'export const parseMermaidToExcalidraw = async () => { throw new Error("Mermaid indisponible dans Cortex"); };', loader: 'js' }));
  },
};
// the package ships no licence file: its MIT text, shipped next to the bundle
const XLICENSE = `Excalidraw - https://github.com/excalidraw/excalidraw

MIT License

Copyright (c) 2020 Excalidraw

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
if (xPkg && fsX.existsSync(path.join(ROOT, 'editor', 'cortex-draw.jsx'))) {
  fsX.rmSync(XDIR, { recursive: true, force: true });
  esbuild.build({
    entryPoints: { 'draw-editor': path.join(ROOT, 'editor', 'cortex-draw.jsx') },
    outdir: XDIR,
    bundle: true,
    splitting: true,
    format: 'esm',
    minify: true,
    jsx: 'automatic',
    platform: 'browser',
    target: 'chrome120',
    logLevel: 'warning',
    chunkNames: 'chunk-[hash]',
    conditions: ['production'], // the package's exports: its built files (dist/prod)
    plugins: [patchX],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"PROD":true,"DEV":false,"MODE":"production"}' },
    loader: { '.woff2': 'file', '.png': 'dataurl', '.svg': 'dataurl' },
  }).then(async () => {
    const from = path.join(xPkg, 'dist', 'prod', 'fonts');
    await fsX.promises.cp(from, path.join(XDIR, 'fonts'), { recursive: true, filter: (src) => !/[\\/]Xiaolai([\\/]|$)/.test(src) });
    await fsX.promises.writeFile(path.join(XDIR, 'LICENSE.txt'), XLICENSE);
    console.log('build-editor : public/vendor-built/excalidraw/ prêt');
  }).catch((e) => {
    console.error('build-editor : échec du bundle Excalidraw :', e.message);
    process.exit(process.env.npm_lifecycle_event === 'postinstall' ? 0 : 1);
  });
}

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
