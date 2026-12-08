// Drawings (schémas) of the folder of notes: .excalidraw files, the JSON of Excalidraw (excalidraw.com, the Obsidian
// plugin: { type: "excalidraw", version: 2, source, elements, appState, files }). Read here for the brain (the text
// of their text elements is searchable and read by the assistant), cleaned here before Cortex writes one: nothing of
// a PC in the file (no collaborators, scroll, zoom, selection, source address), only what draws it the same on every
// PC (its elements, the background colour and the grid, the pictures its elements use), else OneDrive makes conflicts.
'use strict';

const MAX_DRAWING_BYTES = 10 * 1024 * 1024; // a file Cortex writes, pasted pictures included
const MAX_ELEMENTS = 50000;
const MAX_TEXT = 600000; // characters of text kept for the brain
const EXT = /\.excalidraw$/i;
const isDrawing = (id) => EXT.test(String(id || ''));
// the pictures a drawing may hold: written in the file itself (data: URL), never an address
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/bmp', 'image/avif']);

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// text of a .excalidraw file -> the scene; throws a short French message when it is not one
function parse(text) {
  let s;
  try { s = JSON.parse(String(text).replace(/^﻿/, '')); } catch { throw new Error("Ce fichier n'est pas un schéma Excalidraw lisible (JSON abîmé)"); }
  if (!isObj(s) || (s.type !== undefined && s.type !== 'excalidraw') || !Array.isArray(s.elements)) throw new Error("Ce fichier n'est pas un schéma Excalidraw");
  return s;
}

// the background colour and the grid: the only state of the editor that belongs to the drawing
function cleanState(a) {
  const out = {};
  if (!isObj(a)) return out;
  if (typeof a.viewBackgroundColor === 'string' && a.viewBackgroundColor.length <= 64 && !/[<>;{}()\\]/.test(a.viewBackgroundColor)) out.viewBackgroundColor = a.viewBackgroundColor;
  if (a.gridSize === null || (Number.isFinite(a.gridSize) && a.gridSize > 0 && a.gridSize <= 1000)) out.gridSize = a.gridSize;
  if (Number.isFinite(a.gridStep) && a.gridStep > 0 && a.gridStep <= 1000) out.gridStep = a.gridStep;
  if (typeof a.gridModeEnabled === 'boolean') out.gridModeEnabled = a.gridModeEnabled;
  return out;
}

// scene (from the editor or a file) -> what Cortex writes. Elements are kept as Excalidraw made them (a deleted one
// goes); the pictures kept are those of an image element still there, each a data: URL of a picture type.
function clean(scene) {
  if (!isObj(scene) || !Array.isArray(scene.elements)) throw new Error('Schéma invalide');
  if (scene.type !== undefined && scene.type !== 'excalidraw') throw new Error('Schéma invalide');
  const elements = scene.elements.filter((e) => isObj(e) && typeof e.id === 'string' && typeof e.type === 'string' && !e.isDeleted);
  if (elements.length > MAX_ELEMENTS) throw new Error('Schéma trop grand (' + MAX_ELEMENTS + ' éléments au plus)');
  const used = new Set(elements.filter((e) => e.type === 'image' && typeof e.fileId === 'string').map((e) => e.fileId));
  const files = {};
  const given = isObj(scene.files) ? scene.files : {};
  for (const id of used) {
    const f = given[id];
    if (!isObj(f) || typeof f.dataURL !== 'string') continue;
    const mime = String(f.mimeType || '').toLowerCase();
    const comma = f.dataURL.indexOf(',');
    const m = /^data:([\w.+/-]{1,100});base64$/.exec(comma > 0 ? f.dataURL.slice(0, comma) : '');
    if (!m || !IMAGE_MIME.has(m[1].toLowerCase()) || (mime && mime !== m[1].toLowerCase())) continue;
    if (!/^[A-Za-z0-9+/=\s]*$/.test(f.dataURL.slice(comma + 1))) continue; // base64 only: nothing else hides in it
    files[id] = { mimeType: m[1].toLowerCase(), id, dataURL: f.dataURL, created: Number.isFinite(f.created) ? f.created : 0 };
  }
  return { type: 'excalidraw', version: 2, source: 'cortex', elements, appState: cleanState(scene.appState), files };
}

// what Cortex writes in the file (2 spaces, as excalidraw.com); throws when it is over the limit
function serialize(scene) {
  const text = JSON.stringify(clean(scene), null, 2) + '\n';
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_DRAWING_BYTES) throw Object.assign(new Error(`Schéma trop lourd (${Math.ceil(bytes / 1048576)} Mo) : 10 Mo au plus, images comprises. Retire ou réduis une image.`), { tooBig: true });
  return text;
}

const EMPTY = () => ({ type: 'excalidraw', version: 2, source: 'cortex', elements: [], appState: { viewBackgroundColor: '#ffffff', gridSize: 20, gridStep: 5, gridModeEnabled: false }, files: {} });

// the words of a drawing, for the brain: its texts (as typed, top to bottom then left to right), the names of its
// frames and the links of its elements
function textOf(scene) {
  const items = [];
  for (const e of Array.isArray(scene?.elements) ? scene.elements : []) {
    if (!isObj(e) || e.isDeleted) continue;
    const t = e.type === 'text' ? (typeof e.originalText === 'string' ? e.originalText : e.text)
      : (e.type === 'frame' || e.type === 'magicframe') ? e.name : null;
    const y = Number(e.y) || 0;
    const x = Number(e.x) || 0;
    if (typeof t === 'string' && t.trim()) items.push({ y, x, t: t.trim() });
    if (typeof e.link === 'string' && e.link.trim()) items.push({ y, x: x + 0.5, t: e.link.trim() });
  }
  items.sort((a, b) => (Math.round(a.y / 10) - Math.round(b.y / 10)) || a.x - b.x);
  const text = items.map((i) => i.t).join('\n');
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '\n[… texte coupé]' : text;
}

// the bytes of a file -> its text for the brain
const fileText = (buf) => textOf(parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : buf));

module.exports = { MAX_DRAWING_BYTES, isDrawing, parse, clean, serialize, textOf, fileText, EMPTY };
