// What the desktop window (electron/main.js) lets through, decided here without Electron (test_electron_security).
// One rule for every check: an address belongs to Cortex when its parsed origin (scheme, host, port) is exactly the
// one of the local server, without a user name nor a password in it. Never a comparison of the start of the text:
// « http://localhost:4747@evil.example/ » and « http://localhost:47470 » start like Cortex and are elsewhere.
'use strict';
const path = require('path');

const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai'; // Chromium's PDF viewer, built in Electron

// the parsed address, or null (not an address, or with credentials)
function parse(u) {
  let url;
  try { url = new URL(String(u)); } catch { return null; }
  if (url.username || url.password) return null;
  return url;
}
const isWebUrl = (url) => Boolean(url) && (url.protocol === 'http:' || url.protocol === 'https:');

// « http://localhost:4747 » for any page of the local server, null for anything else
function originOf(u) {
  const url = parse(u);
  return isWebUrl(url) ? url.origin : null;
}

// u is a page of the local server at appUrl
function isApp(u, appUrl) {
  const a = originOf(appUrl);
  return Boolean(a) && originOf(u) === a;
}

// u is the quick capture page of the local server (and nothing else of it)
function isPage(u, appUrl, page) {
  if (!isApp(u, appUrl)) return false;
  return new URL(String(u)).pathname === page;
}

// an address the default browser may open: http(s) only (never file:, javascript:, a custom protocol...)
function isWeb(u) {
  let url;
  try { url = new URL(String(u)); } catch { return false; }
  return isWebUrl(url);
}

// where a navigation of the main window goes: 'app' (stays), 'external' (the default browser), 'deny'
function navigation(u, appUrl) {
  if (isApp(u, appUrl)) return 'app';
  return isWeb(u) ? 'external' : 'deny';
}

// ---------- the permissions of the pages (session.setPermissionRequestHandler / setPermissionCheckHandler) ----------
// What Cortex uses: the reminders' notifications, the clipboard (copy buttons, the terminal's paste), the dictation of
// the phone's page (microphone, never the camera), full screen. Only for the page of the local server, or for a frame
// of this PC that it shows (the Excel / PowerPoint editor: clipboard and full screen only). Everything else: refused.
const LOCAL_FRAME = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
const APP_ONLY = new Set(['notifications', 'media', ...LOCAL_FRAME]);
const localFrame = (u) => { const url = parse(u); return Boolean(url) && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost'); };

// { permission, requestingUrl, topUrl, appUrl, mediaTypes: ['audio', 'video'] }
function permissionAllowed({ permission, requestingUrl, topUrl, appUrl, mediaTypes }) {
  if (!APP_ONLY.has(permission)) return false;
  if (!isApp(topUrl, appUrl)) return false; // the window shows Cortex's own page
  const fromApp = isApp(requestingUrl, appUrl);
  if (!fromApp && !(LOCAL_FRAME.has(permission) && (localFrame(requestingUrl) || String(requestingUrl || '').startsWith(PDF_VIEWER + '/')))) return false;
  if (permission === 'media') {
    const types = (mediaTypes || []).filter(Boolean);
    return types.length > 0 && types.every((t) => t === 'audio'); // the microphone, never the camera nor the screen
  }
  return true;
}

// ---------- paths given by the page to the desktop shell ----------
// \\?\C:\..., \\.\pipe\... : never (they skip Windows' own checks of a path)
const devicePath = (p) => /^[\\/]{2}[?.][\\/]/.test(p);
const uncPath = (p) => /^[\\/]{2}[^\\/?.]/.test(p) || /^[\\/]{2}\.[^\\/]/.test(p);

// p is roots[i] itself or inside it. win32: no difference of case, \ and / alike.
function inside(p, roots, P = path) {
  const s = String(p || '');
  if (!s || s.includes('\0') || devicePath(s) || !P.isAbsolute(s)) return false;
  const norm = (x) => { const n = P.resolve(String(x)); return P.sep === '\\' ? n.toLowerCase() : n; };
  const target = norm(s);
  for (const r of roots || []) {
    if (!r || devicePath(String(r)) || !P.isAbsolute(String(r))) continue;
    const root = norm(r);
    if (uncPath(s) && !uncPath(String(r))) continue; // a network path only inside a network folder the user branched
    const rel = P.relative(root, target);
    if (rel === '' || (rel !== '..' && !rel.startsWith('..' + P.sep) && !P.isAbsolute(rel))) return true;
  }
  return false;
}

// « Afficher dans l'explorateur »: a folder or a file of the notes folder or of a branched folder
const revealable = (p, roots, P = path) => inside(p, roots, P);

// « Ouvrir dans Word… »: a document of the brain, opened by its own application; never a program
const OPENABLE = /\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv)$/i;
const openable = (f, roots, P = path) => OPENABLE.test(String(f || '')) && inside(f, roots, P);

module.exports = { originOf, isApp, isPage, isWeb, navigation, permissionAllowed, inside, revealable, openable, devicePath, uncPath, OPENABLE, PDF_VIEWER };
