// Cortex: the page that hosts the Excel / PowerPoint editor (ONLYOFFICE, run entirely in the browser by
// onlyoffice-web-comp). It lives on its own origin, served by lib/onlyoffice.js with a policy that forbids
// every network access but its own files; it knows nothing of the vault. The Cortex page gives it the bytes
// of one file and asks them back to save:
//   Cortex -> here : { cortexOO, type: 'open', req, name, ext, bytes, readOnly } | { type: 'export', req } | { type: 'readonly', on } | { type: 'close' }
//   here -> Cortex : { cortexOO, type: 'ready' | 'opened' | 'dirty' | 'save' | 'exported' | 'error' | 'blocked', ... }
// License: AGPL-3.0, like the code it builds on (see LICENSE and README.md in this folder).
import { OnlyOfficeManager, onlyofficeEventbus, ONLYOFFICE_EVENT_KEYS, FILE_TYPE, OFFICE_THEME } from './onlyoffice-web-comp/index.ts';

const TAG = 'cortex-oo-1';
const CONTAINER = 'oo';
const params = new URLSearchParams(location.search);
// the only page this one talks to: the Cortex page that framed it (given in the URL, checked on every message)
const PARENT = (() => { try { return new URL(params.get('parent') || '').origin; } catch { return ''; } })();
const TYPES = { xlsx: FILE_TYPE.XLSX, pptx: FILE_TYPE.PPTX };

let manager = null;
let busy = false; // opening or exporting
let wasDirty = false;
let openReq = null; // the request of the file being opened: given back with « opened »
const send = (msg, transfer = []) => { if (PARENT && window.parent !== window) window.parent.postMessage({ cortexOO: TAG, ...msg }, PARENT, transfer); };
const status = (text) => { const el = document.getElementById('status'); el.textContent = text || ''; el.hidden = !text; };
const fail = (req, e) => send({ type: 'error', req, message: String(e?.message || e || 'Erreur') });

async function open({ name, ext, bytes, readOnly }) {
  const fileType = TYPES[String(ext || '').toLowerCase()];
  if (!fileType) throw new Error('Type de fichier non pris en charge : ' + ext);
  if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength) throw new Error('Fichier vide');
  if (manager) { try { manager.destroy(); } catch { /* already gone */ } manager = null; }
  wasDirty = false;
  status('Ouverture de ' + name + '…');
  const file = new File([bytes], String(name || 'Document.' + ext));
  manager = await OnlyOfficeManager.createWithFile(
    { containerId: CONTAINER, fileType, defaultFileName: file.name, readOnly: Boolean(readOnly), lang: 'fr', theme: params.get('theme') === 'light' ? OFFICE_THEME.WHITE : OFFICE_THEME.DARK },
    file,
  );
  status(''); // the editor shows its own progress from here
}

// The editor drops an export asked right after another one (measured: 60 ms apart, the second one never answers and
// times out 30 s later; 700 ms apart, both answer). So exports are spaced.
const EXPORT_GAP_MS = 1500;
let lastExport = 0;
async function exportBytes() {
  if (!manager) throw new Error("Aucun fichier n'est ouvert");
  const rest = lastExport + EXPORT_GAP_MS - Date.now();
  if (rest > 0) await new Promise((r) => setTimeout(r, rest));
  let out;
  try { out = await manager.exportAsBlob(); } finally { lastExport = Date.now(); }
  if (out.isOriginalFileFallback) throw new Error('Ce fichier est trop gros pour être enregistré depuis cet éditeur');
  const bytes = await out.blob.arrayBuffer();
  if (bytes.byteLength < 4 || new Uint8Array(bytes, 0, 2).join() !== '80,75') throw new Error("L'éditeur n'a pas rendu un fichier valide"); // "PK": a zip
  return bytes;
}

// Ctrl+S in the editor: the Cortex page saves (the wrapper swallows the key further down, at the document)
function hookSave() {
  const frame = document.querySelector('#' + CONTAINER + ' iframe, iframe[name="frameEditor"]');
  const win = frame?.contentWindow;
  if (!win || win.__cortexSave) return;
  win.__cortexSave = true;
  win.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { tellDirty(); send({ type: 'save' }); } }, true);
}

onlyofficeEventbus.on(ONLYOFFICE_EVENT_KEYS.DOCUMENT_READY, () => { status(''); hookSave(); send({ type: 'opened', req: openReq }); });
onlyofficeEventbus.on(ONLYOFFICE_EVENT_KEYS.ONSAVE, () => send({ type: 'save' }));
// "modified" is only known by asking: told to Cortex when it changes
function tellDirty() {
  const dirty = Boolean(manager?.getEditor?.().isDirty?.());
  if (dirty !== wasDirty) { wasDirty = dirty; send({ type: 'dirty', dirty }); }
}
setInterval(tellDirty, 400);

window.addEventListener('message', async (ev) => {
  if (!PARENT || ev.origin !== PARENT || ev.source !== window.parent) return;
  const m = ev.data;
  if (!m || m.cortexOO !== TAG) return;
  if (m.type === 'close') { try { manager?.destroy(); } catch { /* gone */ } manager = null; return; }
  if (m.type === 'readonly') { try { await manager?.setReadOnly(Boolean(m.on)); } catch { /* not ready: Cortex saves nothing meanwhile anyway */ } return; }
  if (busy) return fail(m.req, "L'éditeur est occupé : réessaie dans un instant");
  busy = true;
  try {
    if (m.type === 'open') { openReq = m.req; await open(m); }
    else if (m.type === 'export') { const bytes = await exportBytes(); wasDirty = false; send({ type: 'exported', req: m.req, bytes }, [bytes]); }
  } catch (e) { status(''); fail(m.req, e); }
  busy = false;
});
window.addEventListener('error', (e) => { if (!manager) fail(null, e.message); });
// what the policy of this origin refused (a file asked elsewhere...): told to Cortex, which may log it
const blocked = (e) => send({ type: 'blocked', directive: String(e.effectiveDirective || ''), uri: String(e.blockedURI || '').slice(0, 200) });
document.addEventListener('securitypolicyviolation', blocked);
// ?debug=1 (development): errors and warnings of this page and of the editor's frame go to the Cortex page
const DEBUG = params.get('debug') === '1';
function relayConsole(win, where) {
  if (!DEBUG || !win || win.__cortexLog) return;
  win.__cortexLog = true;
  const text = (a) => { try { return a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a); } catch { return String(a); } };
  for (const level of ['error', 'warn']) {
    const real = win.console[level].bind(win.console);
    win.console[level] = (...args) => { send({ type: 'log', where, level, text: args.map(text).join(' ').slice(0, 600) }); real(...args); };
  }
  win.addEventListener('error', (e) => send({ type: 'log', where, level: 'error', text: String(e.message).slice(0, 600) + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno }));
  win.addEventListener('unhandledrejection', (e) => send({ type: 'log', where, level: 'reject', text: String(e.reason?.stack || e.reason).slice(0, 600) }));
}
relayConsole(window, 'host');
if (DEBUG) {
  const short = (v) => JSON.stringify(v, (k, x) => (x instanceof ArrayBuffer || ArrayBuffer.isView(x) ? '[' + x.byteLength + ' octets]' : x))?.slice(0, 400);
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener('error', (e) => send({ type: 'log', where: 'worker', level: 'error', text: String(e.message) + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno }));
      this.addEventListener('message', (e) => send({ type: 'log', where: 'worker', level: 'message', text: short(e.data) }));
    }
  };
}
if (DEBUG) new MutationObserver(() => {
  for (const f of document.querySelectorAll('iframe')) {
    const hook = () => { try { relayConsole(f.contentWindow, 'editor'); f.contentDocument?.addEventListener('securitypolicyviolation', blocked); } catch (e) { send({ type: 'log', where: 'host', level: 'error', text: 'cadre illisible : ' + e.message }); } };
    if (!f.__cortexHook) { f.__cortexHook = true; f.addEventListener('load', () => { send({ type: 'log', where: 'host', level: 'info', text: 'cadre chargé : ' + (() => { try { return f.contentWindow.location.href.slice(0, 200); } catch (e) { return e.message; } })() }); hook(); }); hook(); }
  }
}).observe(document.body, { childList: true, subtree: true });
send({ type: 'ready' });
