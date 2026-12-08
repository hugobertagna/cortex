// Drawing editor for Cortex (Excalidraw, MIT): wraps @excalidraw/excalidraw behind a tiny framework-free API.
// Bundled by scripts/build-editor.js into public/vendor-built/excalidraw/ (served at /vendor/excalidraw/), with its
// fonts next to it. Nothing is fetched from elsewhere: the fonts come from Cortex (EXCALIDRAW_ASSET_PATH, set by the
// page before this module loads; the package's CDN fallback is cut by the build), no library browser, no sharing,
// no collaboration, no AI, no web embeds.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, exportToSvg, getSceneVersion } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';

// What goes in the file: the format of excalidraw.com and of the Obsidian plugin, without anything of this PC
// (no collaborators, no scroll nor zoom, no source address). lib/drawing.js cleans it again before writing.
const KEEP_STATE = ['viewBackgroundColor', 'gridSize', 'gridStep', 'gridModeEnabled'];
function sceneOf(elements, appState, files) {
  const live = elements.filter((e) => !e.isDeleted);
  const used = new Set(live.filter((e) => e.type === 'image' && e.fileId).map((e) => e.fileId));
  const keptFiles = {};
  for (const id of used) {
    const f = files && files[id];
    if (f && f.dataURL) keptFiles[id] = { id: f.id, mimeType: f.mimeType, dataURL: f.dataURL, created: f.created };
  }
  const state = {};
  for (const k of KEEP_STATE) if (appState && appState[k] !== undefined) state[k] = appState[k];
  return { type: 'excalidraw', version: 2, source: 'cortex', elements: live, appState: state, files: keptFiles };
}

// mount(el, scene, { theme, readOnly, onChange, onSave }) -> { scene, setTheme, setReadOnly, load, destroy }
// onChange fires for the user's edits only (a version change of the elements, or a change of the kept state, or a
// new image), never for a selection, a scroll or a zoom.
function mount(el, scene, opts = {}) {
  const root = createRoot(el);
  const state = { theme: opts.theme === 'dark' ? 'dark' : 'light', readOnly: !!opts.readOnly, key: 0 };
  let api = null;
  let initial = scene || {};
  let seen = null; // what the file holds: compared to tell an edit from a selection or a scroll
  const mark = (elements, appState, files) => JSON.stringify([getSceneVersion(elements), KEEP_STATE.map((k) => appState?.[k]), Object.keys(files || {}).sort()]);
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) { // Ctrl+S: written now (Excalidraw would offer a download)
      e.preventDefault();
      e.stopPropagation();
      if (opts.onSave) opts.onSave();
    }
  };
  el.addEventListener('keydown', onKey, true);
  const render = () => root.render(
    <div style={{ height: '100%', width: '100%' }}>
      <Excalidraw
        key={state.key}
        excalidrawAPI={(a) => { api = a; }}
        initialData={{ elements: initial.elements || [], appState: { ...(initial.appState || {}), collaborators: new Map() }, files: initial.files || {}, scrollToContent: true }}
        theme={state.theme}
        viewModeEnabled={state.readOnly}
        langCode="fr-FR"
        aiEnabled={false}
        validateEmbeddable={false}
        renderEmbeddable={() => null}
        isCollaborating={false}
        detectScroll
        handleKeyboardGlobally={false}
        autoFocus
        UIOptions={{ canvasActions: { export: false, loadScene: false, saveToActiveFile: false, toggleTheme: null, saveAsImage: true, clearCanvas: true, changeViewBackgroundColor: true }, tools: { image: true } }}
        onLinkOpen={(element, event) => { event.preventDefault(); if (opts.onLink) opts.onLink(element.link); }}
        onChange={(elements, appState, files) => {
          const now = mark(elements, appState, files);
          if (seen === null) { seen = now; return; } // the first one: the scene just loaded
          if (now === seen) return;
          seen = now;
          if (opts.onChange) opts.onChange();
        }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>
    </div>
  );
  render();
  return {
    // the scene to write (the format of the file)
    scene() {
      if (!api) throw new Error('Éditeur non prêt');
      return sceneOf(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
    },
    setTheme(t) { const next = t === 'dark' ? 'dark' : 'light'; if (next !== state.theme) { state.theme = next; render(); } },
    setReadOnly(b) { state.readOnly = !!b; render(); },
    // another state of the file (changed on the disk): the editor starts again on it
    load(next) { initial = next || {}; seen = null; state.key++; api = null; render(); },
    destroy() { el.removeEventListener('keydown', onKey, true); api = null; root.unmount(); },
  };
}

// The fonts of a drawing exported to SVG arrive inlined (data: URLs, cut to the letters used) in a <style>: they
// join the page's fonts instead (FontFace from those data: URLs: nothing fetched), and the <style> goes, so that
// the SVG goes through the page's cleaning (DOMPurify, neutralizeRemote) like any other picture.
const added = new Set();
function adoptFonts(svg) {
  const style = svg.querySelector('style.style-fonts') || svg.querySelector('style');
  if (!style) return;
  const css = style.textContent || '';
  for (const rule of css.match(/@font-face\s*{[^}]*}/g) || []) {
    const family = (/font-family:\s*["']?([^;"']+)["']?/.exec(rule) || [])[1];
    const src = (/url\(\s*["']?(data:font\/[\w.+-]+;base64,[A-Za-z0-9+/=]+)["']?\s*\)/.exec(rule) || [])[1];
    if (!family || !src) continue;
    const key = family + src.length + src.slice(-40);
    if (added.has(key)) continue;
    added.add(key);
    try {
      const face = new FontFace(family.trim(), `url(${src})`);
      document.fonts.add(face);
      face.load().catch(() => {});
    } catch { /* an odd rule: the text keeps a system font */ }
  }
  svg.querySelectorAll('style').forEach((s) => s.remove());
}

// toSvg(scene, { theme }) -> the SVG text of the drawing (still to be cleaned by the page)
async function toSvg(scene, opts = {}) {
  const s = scene || {};
  const svg = await exportToSvg({
    elements: (s.elements || []).filter((e) => !e.isDeleted),
    appState: { ...(s.appState || {}), exportBackground: true, exportWithDarkMode: opts.theme === 'dark', exportEmbedScene: false },
    files: s.files || {},
    exportPadding: 10,
    renderEmbeddables: false,
  });
  adoptFonts(svg);
  return svg.outerHTML;
}

window.CortexDraw = { mount, toSvg, sceneOf };
