/* Cortex page — drawings (schémas, .excalidraw files): the editor (Excalidraw, loaded the first time one opens),
   its autosave, « Nouveau schéma », and the picture of ![[Schéma]] in a note.
   A classic script of public/index.html, sharing its globals with the others (see public/app/core.js). */
'use strict';
// id: the drawing open; handle: the CortexDraw editor; dirty: edits not written yet; mtime: the file's as last read
// or written by this page; savingP: the write in progress; lastError: why the last write failed; conflict: asked
const drawState = { id: null, handle: null, dirty: false, loading: false, mtime: 0, gen: 0, timer: null, savingP: null, edits: 0, lastError: '', conflict: false };
let drawLib = null;
// the bundle (/vendor/excalidraw/, built by scripts/build-editor.js) is loaded the first time a drawing is shown,
// never at startup. Its fonts come from Cortex (EXCALIDRAW_ASSET_PATH), never from the internet.
function loadDrawEditor() {
  if (!drawLib) {
    window.EXCALIDRAW_ASSET_PATH = '/vendor/excalidraw/';
    if (!$('link[href="/vendor/excalidraw/draw-editor.css"]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/vendor/excalidraw/draw-editor.css">');
    drawLib = import('/vendor/excalidraw/draw-editor.js').then(() => {
      if (!window.CortexDraw) throw new Error('Éditeur de schémas indisponible');
      return window.CortexDraw;
    }).catch((e) => { drawLib = null; throw e; });
  }
  return drawLib;
}
const drawTheme = () => (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'); // set by public/theme.js
const isDrawingId = (id) => /\.excalidraw$/i.test(String(id || ''));
function setDrawSave(s) { setDocSave(s); } // the same place as the Word editor's: « Enregistrement… », « Enregistré »

async function fetchDrawing(id) {
  return api('/api/drawing?id=' + encodeURIComponent(id));
}
async function openDrawing(note) {
  const id = note.id;
  const gen = ++drawState.gen;
  if (drawState.handle) destroyDrawing();
  Object.assign(drawState, { id, dirty: false, loading: true, edits: 0, lastError: '', conflict: false });
  setDrawSave('');
  showDocText(`<div class="doc-cloud"><b>${drawLib ? 'Ouverture du schéma…' : 'Chargement de l\'éditeur de schémas…'}</b></div>`, null);
  let lib, file;
  try { [lib, file] = await Promise.all([loadDrawEditor(), fetchDrawing(id)]); }
  catch (e) {
    if (gen !== drawState.gen) return;
    drawState.loading = false;
    if (e.data?.cloud) { showDocText(docHtml({ ...note, textStatus: 'cloud' }), note); return; }
    showDocText(`<div class="doc-cloud"><b>Impossible d'ouvrir ce schéma dans Cortex</b>${esc(e.message)}</div>`, note);
    return;
  }
  if (gen !== drawState.gen) return; // another note was opened meanwhile
  $('#docBody').classList.add('hidden');
  const host = $('#drawHost');
  host.innerHTML = '<div class="draw-editor-host"></div>';
  host.classList.remove('hidden');
  Object.assign(drawState, { loading: false, mtime: file.mtime });
  drawState.handle = lib.mount(host.firstChild, file.scene, {
    theme: drawTheme(),
    onChange: onDrawEdit,
    onSave: () => { drawState.dirty = true; flushDrawSave({ typing: false }); },
    onLink: openDrawingLink,
  });
}
// a link of an element: a note of the brain opens in Cortex, an address of the web in the browser (a click)
function openDrawingLink(link) {
  const l = String(link || '').trim();
  if (!l) return;
  if (/^https?:\/\//i.test(l)) { window.open(l, '_blank', 'noopener'); return; }
  const id = resolve(l.replace(/^\[\[|\]\]$/g, ''));
  if (id) openNote(id); else toast('Lien introuvable : ' + l);
}
function destroyDrawing() {
  clearTimeout(drawState.timer);
  if (drawState.handle) { try { drawState.handle.destroy(); } catch { /* already gone */ } }
  drawState.handle = null;
  $('#drawHost').innerHTML = '';
  $('#drawHost').classList.add('hidden');
}
// the editor goes, edits included (the drawing was deleted, or renamed once written)
function dropDrawing() {
  drawState.gen++;
  destroyDrawing();
  Object.assign(drawState, { id: null, dirty: false, loading: false, lastError: '', conflict: false });
  setDrawSave('');
}
// leaving the drawing: its edits are written, then the editor goes. false: not written and the user stays
async function closeDrawing() {
  if (!drawState.id) return true;
  await flushDrawSave({ typing: false });
  if (drawState.handle && drawState.dirty) {
    const name = drawState.id.split('/').pop();
    if (!confirm(`« ${name} » n'a pas pu être enregistré${drawState.lastError ? ' (' + drawState.lastError + ')' : ''}.\n\nQuitter sans enregistrer ? Tes derniers traits seront perdus.\nAnnuler pour rester sur le schéma.`)) return false;
  }
  dropDrawing();
  return true;
}
function onDrawEdit() {
  if (!drawState.handle) return;
  drawState.dirty = true;
  drawState.edits++;
  keepTab(drawState.id);
  setDrawSave('dirty');
  clearTimeout(drawState.timer);
  drawState.timer = setTimeout(() => flushDrawSave({ typing: true }), 1000);
}
// write the pending edits now (Ctrl+S, leaving the drawing, before the history); one write at a time
function flushDrawSave({ typing = false } = {}) {
  clearTimeout(drawState.timer);
  if (drawState.savingP) return drawState.savingP.then(() => (drawState.dirty && !drawState.savingP ? flushDrawSave({ typing }) : undefined));
  if (!drawState.handle || !drawState.dirty || drawState.conflict) return Promise.resolve();
  drawState.savingP = putDrawing({ typing }).finally(() => { drawState.savingP = null; });
  return drawState.savingP;
}
async function putDrawing({ typing, base = drawState.mtime }) {
  const { id, handle } = drawState;
  const edits = drawState.edits;
  setDrawSave('saving');
  try {
    const r = await api('/api/drawing', { method: 'PUT', body: { id, scene: handle.scene(), baseMtime: base, typing } });
    if (drawState.id !== id) return true;
    Object.assign(drawState, { mtime: r.mtime, lastError: '' });
    if (drawState.edits === edits) drawState.dirty = false; // else: drawn during the write, the timer writes again
    setDrawSave(drawState.dirty ? 'dirty' : 'saved');
    return true;
  } catch (e) {
    if (drawState.id !== id) return false;
    drawState.lastError = e.message;
    setDrawSave('error');
    if (e.status === 409 && e.data?.conflict) { askDrawConflict(e.data.mtime); return false; }
    toastError(e, null, 'Schéma pas encore enregistré : ');
    return false;
  }
}
// edits waiting and the file changed on the disk (another PC, OneDrive…): keep mine (the disk's stays in the
// versions) or take the disk's
async function askDrawConflict(diskMtime) {
  if (drawState.conflict) return;
  drawState.conflict = true;
  const name = drawState.id.split('/').pop();
  const mine = confirm(`« ${name} » a changé sur le disque pendant que tu dessinais.\n\nOK : garder ta version (celle du disque reste dans l'historique).\nAnnuler : reprendre celle du disque (la tienne est perdue).`);
  drawState.conflict = false;
  if (!drawState.handle) return;
  if (mine) { drawState.dirty = true; await putDrawing({ typing: false, base: diskMtime }); return; }
  await reloadDrawing();
}
async function reloadDrawing() {
  const id = drawState.id;
  let file;
  try { file = await fetchDrawing(id); } catch (e) { toast('Rechargement impossible : ' + e.message, 4000); return; }
  if (drawState.id !== id || !drawState.handle) return;
  drawState.handle.load(file.scene);
  Object.assign(drawState, { mtime: file.mtime, dirty: false });
  setDrawSave('');
}
// a 'change' event for the open drawing: our own write (same mtime), or a change made elsewhere
async function onDrawDiskChange(note) {
  if (!drawState.handle || drawState.id !== note.id || drawState.conflict) return;
  if (drawState.savingP) await drawState.savingP;
  if (note.mtime === drawState.mtime || !drawState.handle) return;
  if (note.textStatus === 'cloud') return;
  if (!drawState.dirty) { await reloadDrawing(); toast('Schéma mis à jour depuis le disque'); return; }
  askDrawConflict(note.mtime);
}
window.addEventListener('cortex-theme', () => {
  drawState.handle?.setTheme(drawTheme());
  if (state.current && $('#preview .draw-embed')) renderPreview(); // the pictures of the drawings of the note, in the new theme
});
window.addEventListener('beforeunload', (e) => { if (drawState.dirty || drawState.savingP) { flushDrawSave(); e.preventDefault(); } });

// « Nouveau schéma » (menu of a folder, Ctrl+P): a name, an empty drawing, opened in its tab
async function newDrawing(folder = null) {
  const dir = folder ?? state.current?.data?.folder ?? '';
  const name = await askText({ title: 'Nouveau schéma', label: 'Nom du schéma', ok: 'Créer', placeholder: 'ex : Cellule animale', hint: dir && dir !== LOCAL ? 'Dans « ' + prettyPath(dir) + ' »' : '' });
  if (!name) return;
  let r;
  try { r = await api('/api/drawing/new', { method: 'POST', body: { folder: dir === LOCAL ? '' : dir, name } }); }
  catch (e) { toastError(e, null, 'Schéma pas créé : '); return; }
  await loadNotes();
  await openNote(r.id, { pin: true });
}

// ---------------- the picture of a drawing in a note: ![[Schéma]] ----------------
// Made in the page by the same bundle (no editor shown), then cleaned like any picture of a note: DOMPurify (SVG
// only) and neutralizeRemote (public/safe-html.js), parsed in an inert <template> before it enters the page.
// Kept per drawing, state of the file and theme.
const drawSvgCache = new Map(); // id|mtime|theme -> cleaned SVG markup
const DRAW_PURIFY = { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['style', 'foreignObject', 'script', 'a'], ADD_TAGS: ['use'], SANITIZE_NAMED_PROPS: true };
function cleanSvg(svg) {
  const html = neutralizeRemote(DOMPurify.sanitize(svg, DRAW_PURIFY));
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('use').forEach((u) => { // a <use> points inside the same drawing, nowhere else
    const h = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
    if (!h.startsWith('#')) u.remove();
  });
  tpl.content.querySelectorAll('image').forEach((im) => { // a picture of the drawing is written in it (data:), never an address
    const h = im.getAttribute('href') || im.getAttribute('xlink:href') || '';
    if (!/^data:image\//i.test(h)) im.remove();
  });
  const svgEl = tpl.content.querySelector('svg');
  if (!svgEl) return '';
  svgEl.removeAttribute('width'); // it takes the width of the note (its viewBox keeps the proportions)
  svgEl.removeAttribute('height');
  svgEl.setAttribute('class', 'draw-svg');
  return svgEl.outerHTML;
}
async function drawingSvg(id) {
  const file = await fetchDrawing(id);
  const key = id + '|' + file.mtime + '|' + drawTheme();
  if (drawSvgCache.has(key)) return drawSvgCache.get(key);
  const lib = await loadDrawEditor();
  const html = cleanSvg(await lib.toSvg(file.scene, { theme: drawTheme() }));
  if (drawSvgCache.size > 40) drawSvgCache.delete(drawSvgCache.keys().next().value);
  drawSvgCache.set(key, html);
  return html;
}
// box: the .embed of fillEmbeds (public/app/markdown.js); n: the drawing's note
async function fillDrawingEmbed(box, n) {
  const title = `<div class="embed-title" data-target="${esc(n.id)}">↳ ${esc(n.id.split('/').pop())}</div>`;
  if (n.textStatus === 'cloud') { box.innerHTML = title + '<div class="draw-embed-note">Schéma en ligne uniquement : ouvre-le pour le lire.</div>'; return; }
  box.innerHTML = title + '<div class="draw-embed-note">Chargement du schéma…</div>';
  try {
    const svg = await drawingSvg(n.id);
    box.innerHTML = title + `<button type="button" class="draw-embed" data-target="${esc(n.id)}" title="Ouvrir le schéma">${svg || '<span class="draw-embed-note">Schéma vide</span>'}</button>`;
  } catch (e) { box.innerHTML = title + `<div class="draw-embed-note">${esc(e.message)}</div>`; }
}
