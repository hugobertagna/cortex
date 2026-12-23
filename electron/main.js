// Cortex desktop shell: runs the local server in a utility process and shows it in an app window.
'use strict';
const { app, BrowserWindow, Menu, Tray, Notification, globalShortcut, nativeImage, shell, dialog, clipboard, utilityProcess, screen, ipcMain, safeStorage, session, nativeTheme, net } = require('electron');
const { localFrameUrl } = require('../lib/onlyoffice'); // where a frame may go: this PC only
const { isCortexSource, defaultVault, startVault } = require('../lib/app-vault'); // never the code as the notes folder
const updates = require('../lib/updates'); // what the updates decide (tested without Electron)
const { sendCapture, captureContext } = require('../lib/capture-app'); // a line of the quick capture, written on the server
const TrayLogic = require('../lib/tray'); // the icon near the clock and the quick capture: what they decide (tested without Electron)
const Theme = require('../public/theme.js'); // the choices of « Apparence » and the background of each theme
const RelayApp = require('../lib/relay-app'); // « Copies de ce PC »: what the application decides (tested without Electron)
const { RemindersApp } = require('../lib/reminders-app'); // the reminders of the server's Cortex, shown by this PC
const RelayClient = require('../lib/relay-client'); // … and what it sends to the server
const AppOrigin = require('../lib/app-origin'); // what is Cortex's page, where a link goes, which permission (tested without Electron)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SEED = path.join(ROOT, 'vault');
const ICON = path.join(__dirname, 'icon.png');
const TRAY_ICON = path.join(__dirname, process.platform === 'win32' ? 'tray.ico' : 'icon.png'); // 16 to 64 px: crisp at 100 % to 400 %
const CONFIG = path.join(app.getPath('userData'), 'config.json');
const LOG = path.join(app.getPath('userData'), 'cortex.log');
const DEFAULT_VAULT = defaultVault(app.getPath('documents')); // Documents\Cortex, unless Cortex's code is cloned there

let win = null;
let srv = null; // { url, proc }
let tray = null; // the icon near the clock (null: none, closing the window quits)
let relayWin = null; // the « Copies de ce PC » window, made when asked for
let capWin = null; // the quick capture window, made once (hidden) and shown again
let quitting = false; // « Quitter », app.quit(), an update that installs: the window really closes
let ending = false; // Windows logs off or shuts down
let shortcutOk = false; // the global shortcut accepted by Windows

function log(...a) {
  try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch { /* ignore */ }
}
process.on('uncaughtException', (e) => log('uncaught', e.stack || e.message));

// the theme chosen in Réglages (public/theme.js), kept here too: the window and the splash have its colors at start
const themeNow = () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
const SPLASH_INK = { dark: ['#a3abb9', '#b3a8ff'], light: ['#55555f', '#5b4fd6'] };
const splash = () => { const t = themeNow(); const [ink, title] = SPLASH_INK[t]; return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8">
<body style="margin:0;height:100vh;display:grid;place-items:center;background:${Theme.BG[t]};color:${ink};font:15px Segoe UI,sans-serif">
<div style="text-align:center"><div style="font-size:34px;font-weight:700;color:${title};margin-bottom:10px">Cortex</div>
Chargement du cerveau… (scan des notes et des sources)</div></body>`); };

// ---------- config ----------
function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; }
}
function writeConfig(patch) {
  const cfg = { ...readConfig(), ...patch };
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 }); // the API key is in it (encrypted)
  if (process.platform !== 'win32') try { fs.chmodSync(CONFIG, 0o600); } catch { /* not ours */ }
  return cfg;
}
const currentVault = () => startVault(readConfig().vault, app.getPath('documents')) || DEFAULT_VAULT;

// ---------- vault seeding (works from inside app.asar) ----------
function copyDir(src, dst, { onlyTemplates = false } = {}) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === '_brain') continue;
    if (onlyTemplates && e.name !== '_templates' && e.name !== 'CLAUDE.md') continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (!fs.existsSync(d)) fs.writeFileSync(d, fs.readFileSync(s));
  }
}
function prepareVault(dir, { full }) {
  fs.mkdirSync(dir, { recursive: true });
  const empty = fs.readdirSync(dir).filter((n) => !n.startsWith('.')).length === 0;
  if (empty && fs.existsSync(SEED)) copyDir(SEED, dir, { onlyTemplates: !full });
}

// ---------- Anthropic API key: encrypted with Windows DPAPI (safeStorage), never written in clear ----------
function getApiKey() {
  const enc = readConfig().aiKey;
  if (!enc || !safeStorage.isEncryptionAvailable()) return null;
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
}
function setApiKey(key) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Chiffrement système indisponible : clé non enregistrée');
  // Linux without a keyring: safeStorage « encrypts » with a key known to everyone; refused rather than said encrypted
  if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) throw new Error('Pas de trousseau de clés sur ce système : clé non enregistrée');
  writeConfig({ aiKey: safeStorage.encryptString(key).toString('base64') });
}

// ---------- the secret of this launch (lib/local-auth.js): the server answers only its page and this process ----------
// the window and the quick capture share the default session: a cookie for the server's exact address (HttpOnly,
// SameSite=Strict, this launch only); this process's own fetch() calls to the server send it as a header
const localAuth = require('../lib/local-auth');
let localServer = { url: null, token: null };
globalThis.fetch = localAuth.authFetch(globalThis.fetch, (u) => (localServer.token && u.startsWith(localServer.url + '/') ? localServer.token : null));
async function trustServer(url, token) {
  localServer = { url, token };
  const { port } = new URL(url);
  for (const host of ['localhost', '127.0.0.1']) {
    await session.defaultSession.cookies.set({ url: `http://${host}:${port}`, name: localAuth.cookieName(port), value: token, path: '/', httpOnly: true, sameSite: 'strict' });
  }
}

// ---------- server (utility process: the vault scan never freezes the window) ----------
function boot(vaultDir) {
  if (srv && srv.proc) srv.proc.kill();
  srv = null;
  if (win) win.loadURL(splash());
  return new Promise((resolve, reject) => {
    const key = getApiKey();
    const env = { ...process.env };
    if (key) env.ANTHROPIC_API_KEY = key; // only the local server process gets it
    if (brainUrl(vaultDir)) env.CORTEX_SENSOR = '1'; // the server's page in the window: accounts and mails left to it
    env.CORTEX_CLAUDE_DIR = path.join(app.getPath('userData'), 'claude'); // Cortex's own Claude sign-in
    const proc = utilityProcess.fork(path.join(__dirname, 'server-proc.js'), [], { serviceName: 'Cortex server', stdio: 'pipe', env });
    if (proc.stderr) proc.stderr.on('data', (d) => log('server:', String(d).trim()));
    const timer = setTimeout(() => reject(new Error('Le serveur local ne répond pas (timeout 120 s)')), 120000);
    proc.on('message', async (msg) => {
      if (msg.type === 'ready') {
        clearTimeout(timer);
        await trustServer(msg.url, msg.token).catch((e) => log('local secret:', e.message)); // before the window loads the page
        srv = { url: msg.url, proc };
        log('ready', msg.url, msg.notes + ' notes', vaultDir);
        const recent = [vaultDir, ...(readConfig().recentVaults || []).filter((p) => p !== vaultDir)].slice(0, 10);
        writeConfig({ vault: vaultDir, recentVaults: recent });
        buildMenu(); // refresh "Ouvrir récent"
        if (win) {
          loadMain();
          win.setTitle('Cortex — ' + path.basename(vaultDir));
        }
        // the quick capture, made now and hidden: it opens at once; made again on the server's new address
        if (capWin && !capWin.isDestroyed()) capWin.loadURL(srv.url + CAPTURE_PAGE);
        else if (win) makeCapture();
        resolve(srv);
      } else if (msg.type === 'error') {
        clearTimeout(timer);
        reject(new Error(msg.message));
      }
    });
    proc.on('exit', (code) => {
      log('server exited', code);
      if (srv && srv.proc === proc) {
        srv = null;
        if (win) dialog.showErrorBox('Cortex', `Le serveur local s'est arrêté (code ${code}).\nJournal : ${LOG}`);
      }
    });
    proc.postMessage({ type: 'start', vaultDir, port: 4747 });
  });
}

async function pickFolder(title) {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('documents') });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

async function openVault(dir) {
  if (!dir) return false;
  if (!fs.existsSync(dir)) { dialog.showErrorBox('Cortex', 'Dossier introuvable :\n' + dir); return false; }
  if (isCortexSource(dir)) { dialog.showErrorBox('Cortex', 'Ce dossier contient le code de Cortex, pas des notes :\n' + dir + '\n\nChoisis ton dossier de notes.'); return false; }
  prepareVault(dir, { full: false });
  try { await boot(dir); return true; } catch (e) { log('boot', e.message); dialog.showErrorBox('Cortex', e.message); return false; }
}

// VS Code "Open Folder…": the chosen folder becomes the vault
async function chooseVault() {
  return openVault(await pickFolder('Ouvrir un autre dossier de notes'));
}

// VS Code "Add Folder to Workspace…": the folder is mounted into the current brain, files stay in place
async function addFolder() {
  if (!srv) return;
  const dir = await pickFolder('Brancher un dossier au cerveau');
  if (!dir) return;
  const r = await fetch(srv.url + '/api/mounts', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ path: dir }) })
    .then((x) => x.json()).catch((err) => ({ error: err.message }));
  dialog.showMessageBox(win, { type: r.error ? 'error' : 'info', title: 'Cortex', message: r.error ? r.error : `« ${r.name} » est branché au cerveau (${r.notes} notes)` });
}

// IPC for the page (only from our own local server page: the same origin exactly, lib/app-origin.js)
const fromApp = (e) => Boolean(srv && e.senderFrame && AppOrigin.isApp(e.senderFrame.url, srv.url) && !(capWin && !capWin.isDestroyed() && e.sender === capWin.webContents) && !(relayWin && !relayWin.isDestroyed() && e.sender === relayWin.webContents)); // never the quick capture nor the copies window
ipcMain.handle('cortex:pick-folder', (e, title) => (fromApp(e) ? pickFolder(String(title || 'Choisir un dossier')) : null));
ipcMain.handle('cortex:open-vault', (e, dir) => (fromApp(e) ? openVault(String(dir)) : false));
ipcMain.handle('cortex:choose-vault', (e) => (fromApp(e) ? chooseVault() : false));
ipcMain.handle('cortex:recent-vaults', (e) => (fromApp(e) ? { current: currentVault(), recent: (readConfig().recentVaults || []).filter((p) => !isCortexSource(p)).map((p) => ({ path: p, exists: fs.existsSync(p) })) } : null));
ipcMain.handle('cortex:forget-vault', (e, dir) => {
  if (!fromApp(e)) return null;
  writeConfig({ recentVaults: (readConfig().recentVaults || []).filter((p) => p !== dir) });
  buildMenu();
  return true;
});
const EXTERNAL_OK = ['https://console.anthropic.com/', 'https://platform.claude.com/', 'https://claude.ai/download', 'https://code.claude.com/',
  // help pages of the Accounts window (app passwords, calendar links, Microsoft app registration)
  'https://myaccount.google.com/apppasswords', 'https://calendar.google.com/calendar/', 'https://outlook.live.com/calendar/', 'https://account.apple.com/',
  'https://azure.microsoft.com/free', 'https://entra.microsoft.com/',
  // Google Drive: the guide (the user's own Google Cloud project), Google's sign-in page, a file opened in Drive
  'https://console.cloud.google.com/', 'https://accounts.google.com/o/oauth2/v2/auth?', 'https://drive.google.com/', 'https://docs.google.com/',
  // where Microsoft asks to type the sign-in code (device code flow)
  'https://www.microsoft.com/link', 'https://microsoft.com/devicelogin', 'https://www.microsoft.com/devicelogin', 'https://login.microsoft.com/device',
  // the releases of Cortex (the portable copy downloads a new version there itself): updates.RELEASES_PAGE
  'https://github.com/hugobertagna/cortex/releases'];
ipcMain.handle('cortex:open-external', (e, url) => (fromApp(e) && EXTERNAL_OK.some((p) => String(url).startsWith(p)) ? shell.openExternal(String(url)) : null));
// a click on a reminder's notification: Cortex comes back in front, restored if it was minimized
// « Apparence » of Réglages: the title bar, the scrollbars and the native menus follow; kept for the next start
ipcMain.handle('cortex:set-theme', (e, choice) => {
  if (!fromApp(e) || !Theme.CHOICES.includes(choice)) return false;
  nativeTheme.themeSource = choice;
  if (readConfig().theme !== choice) writeConfig({ theme: choice });
  if (win) win.setBackgroundColor(Theme.BG[themeNow()]);
  return true;
});
ipcMain.handle('cortex:show-window', (e) => {
  if (!fromApp(e) || !win) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
});
ipcMain.handle('cortex:has-api-key', (e) => (fromApp(e) ? Boolean(getApiKey()) : null));
ipcMain.handle('cortex:set-api-key', async (e, key) => {
  if (!fromApp(e)) return { ok: false };
  const k = String(key || '').trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return { ok: false, error: 'Format de clé inattendu (elle commence par sk-ant-…)' };
  try { setApiKey(k); } catch (err) { return { ok: false, error: err.message }; }
  log('api key updated');
  boot(currentVault()).catch((err) => log('boot', err.message)); // restart the server with the key
  return { ok: true };
});
ipcMain.handle('cortex:clear-api-key', async (e) => {
  if (!fromApp(e)) return { ok: false };
  writeConfig({ aiKey: null });
  boot(currentVault()).catch((err) => log('boot', err.message));
  return { ok: true };
});
// the folders the page may show or open a file of: the notes folder and the folders branched to it (this PC's)
async function brainRoots() {
  const roots = [currentVault()];
  try { for (const m of await srvApi('/api/mounts')) if (m && m.path && m.exists !== false) roots.push(String(m.path)); } catch { /* the server starts: the notes folder only */ }
  return roots;
}
// « Afficher dans l'explorateur »: Explorer opens on the folder that holds it, the item selected; never opened, never run
ipcMain.handle('cortex:reveal', async (e, target) => {
  const p = String(target || '');
  if (!fromApp(e) || !AppOrigin.revealable(p, await brainRoots()) || !fs.existsSync(p)) return null;
  shell.showItemInFolder(p);
  return true;
});
// open a document of the brain in its own application (Word, Excel...): documents only, never a program, never
// outside the notes folder and the branched folders (a network path only inside a branched network folder)
ipcMain.handle('cortex:open-file', async (e, file) => {
  const f = String(file || '');
  if (!fromApp(e) || !AppOrigin.openable(f, await brainRoots())) return null;
  try { if (!fs.statSync(f).isFile()) return null; } catch { return null; }
  return shell.openPath(f);
});

// « Exporter en PDF » without Word or LibreOffice: the document is shown read-only in a hidden window and printed
// by Chromium. The bytes go to the server (never a path from the page), which keeps the previous PDF.
ipcMain.handle('cortex:print-docx', async (e, id) => {
  const docId = String(id || '');
  if (!fromApp(e) || !/\.docx$/i.test(docId)) return { ok: false, error: 'Export refusé' };
  const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: devToolsOn() } });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (ev) => ev.preventDefault());
  try {
    await w.loadURL(srv.url + '/print-docx.html?id=' + encodeURIComponent(docId));
    for (let i = 0; ; i++) {
      const st = await w.webContents.executeJavaScript('({ ready: window.__printReady === true, error: window.__printError })');
      if (st.error) return { ok: false, error: st.error };
      if (st.ready) break;
      if (i > 240) return { ok: false, error: 'Le document met trop de temps à s’afficher' };
      await new Promise((r) => setTimeout(r, 250));
    }
    const data = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4', preferCSSPageSize: false });
    const r = await fetch(srv.url + '/api/office/pdf', { method: 'PUT', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: docId, data: data.toString('base64') }) });
    const body = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, pdfId: body.pdfId } : { ok: false, error: body.error || r.statusText };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally { if (!w.isDestroyed()) w.destroy(); }
});

// ---------- updates (lib/updates.js): the GitHub releases of Cortex, never downloaded without a click ----------
// Installed copy: electron-updater, from the app-update.yml that electron-builder writes from build.publish, with
// autoDownload off: the page shows a band, « Mettre à jour et redémarrer » downloads (sha512 of latest.yml checked),
// writes what is open, installs and starts Cortex again, nothing else asked. Stopped by a document not saved or by
// « Rester »: « Redémarrer pour installer », or it installs when Cortex quits. Portable copy: GitHub's API says whether a newer
// version exists, the page links to the releases page. Run from the code: nothing. A check 30 s after the start,
// then every 6 h, unless turned off in Réglages (checkUpdates in config.json). An error only shows in Réglages.
let upd = null; // the state (lib/updates.js)
let updater = null; // electron-updater's autoUpdater, in the installed copy only
let installing = false; // « Redémarrer pour installer »: the window closes first, so that the page writes what waits
let checking = null; // the check under way (a promise): « Mettre à jour » clicked meanwhile waits for its end
function setUpd(ev) {
  const before = upd;
  upd = updates.next(upd, ev);
  if (upd !== before) { sendUpd(); noticeUpd(); showUpdProgress(); }
}
// the progress where it is seen with any page in the window, or none: the button of the taskbar, the icon near the clock
function showUpdProgress() {
  const p = updates.progressOf(upd);
  if (win && !win.isDestroyed()) win.setProgressBar(p.bar);
  if (tray) tray.setToolTip(p.tip);
}
// The window shows the server's page: no band there (preload.js gives it no bridge). A notification of Windows says
// the new version once, its click opens the dialog below; the menu of the icon and Fichier open it too.
let updNoticed = ''; // what was said last (lib/updates.js, noticeOf)
let updNotice = null; // kept: a collected Notification loses its click
function noticeUpd() {
  if (upd.phase === 'downloading' || upd.restarting) updNoticed = ''; // asked for again: a new failure is said again
  const n = updates.noticeOf(upd);
  if (!n || n.key === updNoticed) return;
  if (!win || win.isDestroyed() || !(isBrain(win.webContents.getURL()) || (n.failed && !win.isVisible()))) return;
  updNoticed = n.key;
  try {
    updNotice = new Notification({ title: n.title, body: n.body, icon: ICON });
    updNotice.on('click', () => openUpd());
    updNotice.show();
  } catch (err) { log('notice', err.message); }
}
// what is known of the updates, with the button that goes on: nothing is downloaded nor installed without it
let updAsking = false; // one dialog at a time
let updDialog = null; // closed by the restart: the window could not close under it
async function openUpd({ check = false } = {}) {
  if (!upd || updAsking) return;
  updAsking = true;
  try {
    if (check) await checkUpdates({ manual: true });
    showMain();
    const v = updates.view(upd);
    const { go, detail } = updates.askOf(upd);
    const dlg = updDialog = new AbortController();
    const r = await dialog.showMessageBox(win, {
      signal: dlg.signal,
      type: v.error ? 'warning' : 'info', title: 'Mises à jour de Cortex', noLink: true, message: v.status,
      detail, buttons: go ? [go.label, 'Plus tard'] : ['OK'], defaultId: 0, cancelId: go ? 1 : 0,
    });
    if (!go || dlg.signal.aborted) return;
    if (r.response !== 0) setUpd({ type: 'later' });
    else if (go.act === 'open') shell.openExternal(go.url);
    else if (go.act === 'install') installUpd().catch((err) => log('update', err.message));
    else downloadUpd().catch((err) => log('update', err.message));
  } finally { updAsking = false; updDialog = null; }
}
function sendUpd() {
  if (win && !win.isDestroyed() && isApp(win.webContents.getURL())) win.webContents.send('cortex:updates', updates.view(upd));
}
function checkUpdates({ manual = false } = {}) {
  if (!upd || !updates.shouldCheck(upd, { manual })) return checking || Promise.resolve();
  checking = runCheck(manual).finally(() => { checking = null; });
  return checking;
}
async function runCheck(manual) {
  setUpd({ type: 'checking', manual }); // manual: « Chercher maintenant » shows again a version hidden by « Plus tard »
  if (updater) {
    try { await updater.checkForUpdates(); } catch { /* said by the 'error' event */ }
    if (upd.phase === 'checking') setUpd({ type: 'error', error: new Error('no answer from electron-updater') }); // never stuck on « Recherche… »
    return;
  }
  try {
    const ses = session.fromPartition('cortex-updates', { cache: false }); // no cookie nor cache shared with the window
    const r = await ses.fetch(updates.LATEST_API, { headers: updates.API_HEADERS, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) { setUpd({ type: 'none' }); return; } // nothing published yet
    if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { statusCode: r.status });
    const rel = updates.portableRelease(await r.json(), upd.current);
    setUpd(rel ? { type: 'available', ...rel } : { type: 'none' });
  } catch (err) {
    log('update check', err.message);
    setUpd({ type: 'error', error: err });
  }
}
function startUpdates() {
  let mode = updates.updateMode({ packaged: app.isPackaged, portableDir: process.env.PORTABLE_EXECUTABLE_DIR, platform: process.platform });
  if (mode === 'installed') {
    try { updater = require('electron-updater').autoUpdater; } catch (err) { log('updater', err.message); mode = 'portable'; }
  }
  upd = updates.initial({ mode, enabled: readConfig().checkUpdates !== false, current: app.getVersion() });
  if (mode === 'source') return;
  if (updater) {
    updater.autoDownload = false; // only « Mettre à jour » downloads
    updater.autoInstallOnAppQuit = true; // once downloaded: installed when Cortex quits, if not restarted before
    updater.allowDowngrade = false;
    updater.requestHeaders = { ...updates.UPDATER_HEADERS }; // nothing that tells this PC from another
    updater.logger = { info: () => {}, debug: () => {}, warn: (m) => log('update', m), error: () => {} }; // errors: the 'error' event
    updater.on('checking-for-update', () => setUpd({ type: 'checking' }));
    updater.on('update-available', (info) => setUpd({ type: 'available', version: info.version, notes: info.releaseNotes, url: `${updates.RELEASES_PAGE}/tag/v${info.version}` }));
    updater.on('update-not-available', () => setUpd({ type: 'none' }));
    updater.on('download-progress', (p) => setUpd({ type: 'progress', percent: p.percent }));
    updater.on('update-downloaded', (info) => { log('update downloaded', info.version); setUpd({ type: 'downloaded', version: info.version }); if (updates.installsNow(upd)) installUpd().catch((err) => log('update', err.message)); }); // the click was « Mettre à jour et redémarrer »
    updater.on('error', (err) => { log('update', (err && (err.stack || err.message)) || String(err)); setUpd({ type: 'error', error: err }); });
  }
  setTimeout(() => checkUpdates(), updates.FIRST_CHECK_MS);
  setInterval(() => checkUpdates(), updates.EVERY_MS);
}
ipcMain.handle('cortex:updates-state', (e) => (fromApp(e) && upd ? updates.view(upd) : null));
ipcMain.handle('cortex:updates-check', async (e) => {
  if (!fromApp(e) || !upd) return null;
  await checkUpdates({ manual: true });
  return updates.view(upd);
});
ipcMain.handle('cortex:updates-enable', (e, on) => {
  if (!fromApp(e) || !upd) return null;
  writeConfig({ checkUpdates: Boolean(on) });
  setUpd({ type: 'enabled', on: Boolean(on) });
  return updates.view(upd);
});
ipcMain.handle('cortex:updates-later', (e) => {
  if (!fromApp(e) || !upd) return null;
  setUpd({ type: 'later' });
  return updates.view(upd);
});
ipcMain.handle('cortex:updates-download', (e) => (fromApp(e) ? downloadUpd() : false));
async function downloadUpd() {
  if (!updater || !upd || !updates.canDownload(upd)) return false;
  if (upd.phase === 'checking') await checking; // a check every 6 h is under way: the click waits for its answer
  if (upd.phase !== 'available') return false; // nothing newer after all, or already downloading (a second click)
  setUpd({ type: 'download' });
  try { await updater.downloadUpdate(); } catch (err) { if (upd.phase === 'downloading') setUpd({ type: 'error', error: err }); }
  return true;
}
ipcMain.handle('cortex:updates-install', (e) => (fromApp(e) ? installUpd() : false));
async function installUpd() {
  if (!updater || !upd || !updates.canInstall(upd)) return false;
  setUpd({ type: 'restart' });
  if (updDialog) updDialog.abort();
  if (win) showMain(); // hidden near the clock: a question about a document must be seen
  if (win && !await saveOpen()) { setUpd({ type: 'held', why: 'save' }); return false; } // nothing installed
  if (!upd.restarting) return false; // stopped meanwhile
  installing = true;
  if (win) win.close(); // the page writes what still waits; « Rester » keeps Cortex open and installs nothing
  else updater.quitAndInstall(true, true);
  return true;
}
// what is open is written by the page itself, this PC's or the server's (leaveCurrent of public/app/editor.js: a note, a
// Word document, a drawing…): false when a document could not be. A page without it (the sign-in) has nothing to write.
async function saveOpen() {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(false), 120e3); }); // no answer: Cortex stays
  const asked = win.webContents.executeJavaScript("typeof leaveCurrent === 'function' ? Promise.resolve(leaveCurrent()).then((ok) => ok !== false) : true").catch(() => true); // beforeunload still guards
  try { return await Promise.race([asked, late]); } finally { clearTimeout(timer); }
}

// ---------- the icon near the clock and the quick capture (lib/tray.js decides, tested without Electron) ----------
// Closing the window hides it: the server, the reminders of the page and the shortcut go on, until « Quitter Cortex »
// (menu of the icon, or Fichier → Quitter). The settings live in config.json (key tray), beside the theme.
const CAPTURE_PAGE = '/capture.html';
const traySettings = () => TrayLogic.settingsOf(readConfig().tray);
const writeTray = (patch) => writeConfig({ tray: { ...(readConfig().tray || {}), ...patch } });
const appMode = () => updates.updateMode({ packaged: app.isPackaged, portableDir: process.env.PORTABLE_EXECUTABLE_DIR, platform: process.platform });

// Cortex in front: restored if minimized, shown if hidden near the clock (made again if it was closed)
function showMain() {
  if (!win) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
// a request of the main process to the local server, like the page's (X-Cortex)
async function srvApi(p, body) {
  if (!srv) throw new Error('Cortex démarre');
  const r = await fetch(srv.url + p, body === undefined ? { headers: { 'X-Cortex': '1' } }
    : { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}

function createTray() {
  try {
    let img = nativeImage.createFromPath(TRAY_ICON);
    if (process.platform !== 'win32') img = img.resize({ width: 22, height: 22 });
    tray = new Tray(img);
  } catch (err) { log('tray', err.message); tray = null; return; }
  tray.setToolTip('Cortex');
  tray.on('click', showMain);
  tray.on('double-click', showMain);
  // the menu is made at each right click: the state of the reminders as the server has it now
  tray.on('right-click', async () => {
    let on = null; let note = null;
    if (brainUrl()) { // the window is for the server's Cortex: its reminders, as it answers now (what is known, if it is slow)
      await Promise.race([remApp.refresh(), new Promise((r) => setTimeout(r, 2500))]);
      const m = remApp.menu();
      if (m && m.note) note = m; else if (m) on = m.on;
    } else {
      try { on = Boolean((await srvApi('/api/reminders')).settings.on); } catch { /* the server starts: the line is left out */ }
    }
    if (tray) tray.popUpContextMenu(trayMenu(on, note));
  });
}
function trayMenu(remindersOn, remindersNote = null) {
  const run = {
    open: showMain,
    capture: openCapture,
    relay: openRelay,
    update: () => openUpd(),
    'new-note': () => { showMain(); runInPage("document.querySelector('#btnNew').click()"); },
    reminders: (item) => (brainUrl() ? remApp.setOn(item.checked) : srvApi('/api/reminders/settings', { on: item.checked })).catch((err) => {
      log('reminders', err.message);
      notifyKept({ title: 'Rappels inchangés', body: err.message }, null);
    }),
    'reminders-note': () => { showMain(); loadMain(); }, // the page of the server again: it asks to sign in
    quit: () => { quitting = true; app.quit(); },
  };
  return Menu.buildFromTemplate(TrayLogic.menuTemplate({ shortcut: shortcutOk ? traySettings().shortcut : '', remindersOn, remindersNote, ready: Boolean(srv), relay: relayHere(), update: updates.appItemOf(upd), settings: traySettingsItem() })
    .map((it) => (run[it.id] ? { ...it, click: (item) => run[it.id](item) } : it)));
}

// the global shortcut: registered again at each change; false when another application has it
function applyShortcut() {
  globalShortcut.unregisterAll();
  shortcutOk = false;
  const accel = traySettings().shortcut;
  if (!accel) return;
  try { shortcutOk = globalShortcut.register(accel, toggleCapture); } catch (err) { log('shortcut', err.message); }
  if (!shortcutOk) log('shortcut taken', accel);
}

// the quick capture window: made once, hidden, shown again by the shortcut or the menu of the icon
const CAPTURE_SIZE = { width: 640, height: 344 };
function makeCapture() {
  if (capWin && !capWin.isDestroyed()) return capWin;
  capWin = new BrowserWindow({
    ...CAPTURE_SIZE, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, title: 'Saisie rapide — Cortex', icon: ICON, backgroundColor: Theme.BG[themeNow()],
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, devTools: devToolsOn(), preload: path.join(__dirname, 'capture-preload.js') },
  });
  capWin.setMenu(null);
  capWin.on('close', (e) => { if (!quitting && !ending) { e.preventDefault(); capWin.hide(); } }); // Alt+F4: hidden, kept for next time
  capWin.on('blur', () => { if (capWin && !capWin.isDestroyed() && capWin.isVisible()) capWin.hide(); }); // clicked elsewhere: put away, the text stays
  capWin.on('closed', () => { capWin = null; });
  capWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  capWin.webContents.on('will-navigate', (e) => e.preventDefault());
  capWin.webContents.on('will-frame-navigate', (e) => { if (!e.isMainFrame) e.preventDefault(); });
  if (srv) capWin.loadURL(srv.url + CAPTURE_PAGE);
  return capWin;
}
function openCapture() {
  if (!srv) { showMain(); return; } // Cortex starts: its window says so
  const w = makeCapture();
  if (!AppOrigin.isPage(w.webContents.getURL(), srv.url, CAPTURE_PAGE)) w.loadURL(srv.url + CAPTURE_PAGE);
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  w.setBounds(TrayLogic.capturePosition(area, CAPTURE_SIZE));
  w.setBackgroundColor(Theme.BG[themeNow()]);
  w.show();
  w.focus();
  w.webContents.send('cortex:capture-open', {});
}
function toggleCapture() {
  if (capWin && !capWin.isDestroyed() && capWin.isVisible() && capWin.isFocused()) capWin.hide();
  else openCapture();
}
// only the capture page of the capture window
const fromCapture = (e) => Boolean(srv && capWin && !capWin.isDestroyed() && e.sender === capWin.webContents && e.senderFrame && AppOrigin.isPage(e.senderFrame.url, srv.url, CAPTURE_PAGE));
ipcMain.handle('cortex:capture-close', (e) => {
  if (!fromCapture(e)) return false;
  capWin.hide();
  return true;
});
// the window is for the server's Cortex: the line is written there, never on this PC instead (OneDrive would bring it
// minutes later, or in a conflict copy). Put away meanwhile (a click elsewhere): a failure is said by a notification.
ipcMain.handle('cortex:capture-save', async (e, line) => {
  if (!fromCapture(e)) return { ok: false, error: 'Saisie refusée.' };
  if (!brainUrl()) return { here: true };
  const r = await sendCapture(line || {}, brainAsk);
  if (!r.ok && capWin && !capWin.isDestroyed() && !capWin.isVisible()) notifyKept({ title: 'Saisie rapide : pas encore ajouté', body: r.error }, openCapture);
  return r;
});
// what the box must know (subjects, projects, calendars, Mes Dépenses) of the Cortex the line will be written on
ipcMain.handle('cortex:capture-about', async (e) => {
  if (!fromCapture(e)) return null;
  if (!brainUrl()) return { here: true };
  return captureContext(brainAsk);
});
// saved: the window goes away; the main window, if on screen, says it in a toast
ipcMain.handle('cortex:capture-done', (e, message) => {
  if (!fromCapture(e)) return false;
  capWin.hide();
  if (win && win.isVisible() && typeof message === 'string' && message) {
    const there = brainUrl() && !isBrain(win.webContents.getURL()) ? ' (sur le Cortex du serveur)' : ''; // the window fell back to this PC's Cortex: the line is not on its page
    runInPage(`typeof toast === 'function' && toast(${JSON.stringify(message.slice(0, 300) + there)})`);
  }
  return true;
});

// Réglages → « Près de l'horloge » (public/app/tray.js): the state, and a change checked by lib/tray.js
function trayView() {
  const mode = appMode();
  let loginState = null;
  if (TrayLogic.loginOffered({ mode, platform: process.platform })) {
    try { loginState = app.getLoginItemSettings({ path: process.execPath, args: [TrayLogic.HIDDEN_ARG] }); } catch { /* unknown */ }
  }
  return TrayLogic.view(traySettings(), { registered: shortcutOk, trayReady: Boolean(tray), mode, platform: process.platform, loginState });
}
function applyLogin(login) {
  const item = TrayLogic.loginItem({ login, mode: appMode(), platform: process.platform, exe: process.execPath });
  if (item) { try { app.setLoginItemSettings(item); } catch (err) { log('login item', err.message); } }
}
// a change of Réglages or of a menu: checked, written, applied, and the menu Fichier drawn again
function setTray(patch) {
  let next;
  try { next = TrayLogic.validate(patch, readConfig().tray); } catch (err) { return { ...trayView(), error: err.message }; }
  const before = traySettings();
  writeTray({ keep: next.keep, login: next.login, shortcut: next.shortcut });
  if (next.shortcut !== before.shortcut) applyShortcut();
  if (next.login !== before.login) applyLogin(next.login);
  buildMenu();
  return trayView();
}
// the same settings in the menu of the icon and in Fichier: the window may show the server's page, whose Réglages
// cannot have them (preload.js gives it no bridge)
function traySettingsItem() {
  const wire = ({ patch, submenu, ...it }) => ({
    ...it, ...(submenu ? { submenu: submenu.map(wire) } : {}),
    ...(patch ? { click: () => { if (setTray(patch).shortcutTaken && 'shortcut' in patch) askShortcut(); } } : {}),
  });
  return wire(TrayLogic.settingsItem(trayView()));
}
// the shortcut belongs to another application: a notification, once; its click offers the other ones
let takenNotif = null; // kept: a collected Notification loses its click
function noticeTaken() {
  const n = TrayLogic.takenNotice(trayView(), readConfig().tray);
  if (!n) return;
  try {
    takenNotif = new Notification({ title: n.title, body: n.body, icon: ICON });
    takenNotif.on('click', () => askShortcut());
    takenNotif.show();
    writeTray({ takenSaid: traySettings().shortcut });
  } catch (err) { log('notice', err.message); }
}
let shortcutAsking = false; // one dialog at a time
async function askShortcut() {
  if (shortcutAsking) return;
  shortcutAsking = true;
  try {
    const tried = [];
    for (let v = trayView(); v.shortcutTaken; v = trayView()) { // the one chosen may be taken too: asked again
      tried.push(v.shortcut);
      writeTray({ takenSaid: v.shortcut });
      const d = TrayLogic.shortcutDialog(v, tried);
      showMain();
      const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Saisie rapide', noLink: true, message: d.message, detail: d.detail, buttons: d.buttons, defaultId: 0, cancelId: d.cancelId });
      const value = d.values[r.response];
      if (value === null || value === undefined) return;
      setTray({ shortcut: value });
    }
  } finally { shortcutAsking = false; }
}
ipcMain.handle('cortex:tray-state', (e) => (fromApp(e) ? trayView() : null));
ipcMain.handle('cortex:tray-set', (e, patch) => {
  if (!fromApp(e)) return null;
  const v = setTray(patch);
  if (v.shortcutTaken) writeTray({ takenSaid: v.shortcut }); // Réglages says it
  return v;
});

function mcpCommand() {
  const mcp = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'mcp.js')
    : path.join(ROOT, 'mcp.js');
  return `claude mcp add cortex-brain -s user -- node "${mcp}" --vault "${currentVault()}"`;
}

// ---------- the reminders when the window shows the server's Cortex (lib/reminders-app.js decides) ----------
// The page of the server shows none (no bridge, no permission, maybe closed): the application asks the server with the
// session of the window (its cookie stays in Chromium's store, sent to that server only) and notifies by itself.
async function brainAsk(p, body, ms = 20000) {
  const origin = brainUrl();
  if (!origin) throw new Error('Pas de serveur');
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const r = await session.defaultSession.fetch(origin + p, { ...opt, credentials: 'include', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(ms) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const keptNotifs = []; // a collected Notification loses its click
function notifyKept({ title, body }, onClick) {
  try {
    const n = new Notification({ title, body, icon: ICON });
    if (onClick) n.on('click', onClick);
    n.show();
    keptNotifs.push(n);
    if (keptNotifs.length > 20) keptNotifs.shift();
  } catch (err) { log('notice', err.message); }
}
const remApp = new RemindersApp({
  ask: brainAsk,
  claim: async (id) => (await srvApi('/api/reminders/shown', { id })).first !== false, // the list of this PC, shared with its own pages
  show: (r) => notifyKept(r, () => {
    showMain();
    if (win && isBrain(win.webContents.getURL())) runInPage(`typeof openReminder === 'function' && openReminder(${JSON.stringify(r.target)})`);
    else loadMain();
  }),
  tell: (n) => notifyKept(n, () => { showMain(); loadMain(); }),
  memory: { get: () => readConfig().reminders, set: (patch) => writeConfig({ reminders: { ...(readConfig().reminders || {}), ...patch } }) },
  origin: () => brainUrl(),
  log,
});

// ---------- the copies of this PC (lib/relay-app.js decides, lib/relay-client.js sends, lib/relay.js receives) ----------
// A PC that opens the server's Cortex can send it what only this PC has: the OneDrive of an organisation, the mails of
// its classic Outlook. The user ticks them once in the « Copies de ce PC » window; the application then copies while
// it runs, with a relay token of this PC (kept encrypted in config.json, never given to a page, only good for the
// copies). Windows only.
const RELAY_PAGE = '/relay.html';
const RELAY_SIZE = { width: 560, height: 420 };
const relayHere = () => process.platform === 'win32' && Boolean(brainUrl());
const relaySettings = () => RelayApp.settingsOf(readConfig().relay);
const writeRelay = (patch) => writeConfig({ relay: { ...(readConfig().relay || {}), ...patch } });
const relayView = (s) => ({ ...s, token: undefined, origin: undefined, active: Boolean(s.token && (s.onedrive.length || s.outlook.length)) });
const relayDir = () => path.join(require('os').homedir(), '.cortex', 'outlook-pc'); // the same folder as the old scripts: their state goes on
const relayLast = { start: Date.now(), onedrive: 0, outlook: 0 };
const relayNotes = {}; // 'onedrive:<org>' | 'outlook' -> { at, ok, detail }: the last pass, for the window
const relayBusy = { onedrive: false, outlook: false };
let relayOffered = false;
function relayToken() {
  const enc = relaySettings().token;
  if (!enc || !safeStorage.isEncryptionAvailable()) return null;
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
}
const pcId = async () => (await srvApi('/api/machines')).me.id;
const pcName = () => require('os').hostname(); // the name of the PC in Windows: renamed there, renamed in Cortex

// A request of the user's own session on the server, made by the server's page in the main window: its cookie never
// leaves that page. Only for what the user decides (is this PC known, enroll, stop); the copies use the token.
async function brainApi(p, body) {
  if (!win || !brainOn || !isBrain(win.webContents.getURL())) throw new Error('Ouvre ton Cortex dans la fenêtre principale, puis réessaie.');
  const opt = body === undefined ? { headers: { 'X-Cortex': '1' } } : { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return win.webContents.executeJavaScript(`fetch(${JSON.stringify(p)}, ${JSON.stringify(opt)}).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }))`);
}
const outlookInstalled = () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve(false);
  const { REG } = require('../lib/win-tools');
  require('child_process').execFile(REG, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE', '/ve'], { windowsHide: true, timeout: 15000 }, (err) => resolve(!err));
});
// what this PC has: its OneDrive folders of an organisation, the mailboxes of its Outlook when it is open
async function relayFind({ probe = true } = {}) {
  const installed = await outlookInstalled();
  const found = RelayClient.detect({ outlookInstalled: installed });
  const seen = installed && probe ? await RelayClient.outlookRunner({ dir: relayDir() })('Probe') : null;
  return { onedrive: found.onedrive, outlook: RelayApp.outlookSeen({ installed, probe: seen }) };
}
async function relayState() {
  const found = await relayFind();
  let signedIn = false; let receives = true;
  try {
    const r = await brainApi('/api/relay/pcs');
    signedIn = r.status === 200; receives = r.status !== 404;
    // a mailbox Cortex already reads by another account (Gmail, Microsoft…): not ticked by default
    if (signedIn) found.outlook.known = [].concat((await brainApi('/api/accounts')).json || []).filter((a) => a && a.user && a.type !== 'outlookpc').map((a) => String(a.user).toLowerCase());
  } catch { /* the main window is not on the server's page */ }
  return {
    pc: pcName(), signedIn, receives, found: { onedrive: found.onedrive.map((o) => ({ org: o.org })), outlook: found.outlook },
    settings: relayView(relaySettings()), last: relayNotes, canLogin: appMode() === 'installed', startsWithWindows: traySettings().login,
  };
}
function removeOldTasks(names) {
  if (process.platform !== 'win32') return;
  const { system32 } = require('../lib/win-tools');
  for (const name of names) require('child_process').execFile(system32('schtasks.exe'), ['/Delete', '/TN', name, '/F'], { windowsHide: true, timeout: 20000 }, (err) => log('old task', name, err ? 'not removed (absent?)' : 'removed'));
}
// the server no longer wants this PC (stopped in « Mes PC », token refused): the copies stop until « Activer » again
function relayCut(why) {
  log('relay cut:', why);
  writeRelay({ token: null });
}
async function relayStop() {
  const had = Boolean(relaySettings().token);
  writeRelay({ answered: true, origin: brainUrl(), token: null, onedrive: [], outlook: [] });
  if (had) { try { await brainApi('/api/relay/revoke', { id: await pcId() }); } catch (err) { log('relay revoke', err.message); } }
}
async function relaySave(choice) {
  const origin = brainUrl();
  if (!origin) throw new Error("Ce PC n'ouvre pas de Cortex sur un serveur.");
  const found = await relayFind();
  const pick = RelayApp.choiceOf(choice, { onedrive: found.onedrive, addresses: found.outlook.open ? found.outlook.addresses : relaySettings().outlook });
  if (!pick.onedrive.length && !pick.outlook.length) { await relayStop(); return { ok: true, message: 'Aucune copie sur ce PC.' }; }
  const s = relaySettings();
  if (s.origin !== origin || !relayToken()) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Chiffrement système indisponible : copies non activées.');
    const r = await brainApi('/api/relay/enroll', { id: await pcId(), name: pcName() });
    if (r.status === 404) throw new Error('Ce Cortex ne reçoit pas de copies de PC.');
    if (r.status !== 200 || !r.json || typeof r.json.token !== 'string') throw new Error((r.json && r.json.error) || "Connecte-toi d'abord à ton Cortex dans la fenêtre principale.");
    writeRelay({ origin, token: safeStorage.encryptString(r.json.token).toString('base64') });
  }
  writeRelay({ answered: true, onedrive: pick.onedrive, outlook: pick.outlook });
  if (appMode() === 'installed' && pick.login !== traySettings().login) { writeTray({ login: pick.login }); applyLogin(pick.login); }
  removeOldTasks(RelayApp.tasksToRemove(pick));
  Object.assign(relayLast, { start: 0, onedrive: 0, outlook: 0 }); // a first pass now
  setTimeout(() => relayTick().catch((err) => log('relay', err.message)), 500);
  return { ok: true, message: 'Copies activées sur ce PC : le premier passage commence.' };
}
// every 30 s: what is due (lib/relay-app.js), one pass of each kind at a time. A long first copy of the files never
// holds the mails back.
async function relayTick() {
  if (quitting || process.platform !== 'win32') return;
  const s = relaySettings(); const origin = brainUrl();
  if (!RelayApp.mayUse({ settings: s, brainOn: origin })) return;
  const due = RelayApp.dueNow({ last: relayLast, now: Date.now() });
  const kinds = [due.onedrive && s.onedrive.length && !relayBusy.onedrive ? 'onedrive' : null, due.outlook && s.outlook.length && !relayBusy.outlook ? 'outlook' : null].filter(Boolean);
  if (!kinds.length) return;
  const token = relayToken();
  if (!token) return;
  let refused = false;
  const call = RelayClient.makeCall({ base: origin, token, fetch: (u, o) => net.fetch(u, o), onRefused: () => { refused = true; } });
  const before = async () => {
    const id = await pcId();
    const hello = await call('POST', '/api/relay/pass', { json: { id, name: pcName(), onedrive: s.onedrive, outlook: s.outlook.length ? { addresses: s.outlook } : null } });
    if (refused || (hello.json && hello.json.stop)) { relayCut(refused ? 'token refused' : 'stopped in « Mes PC »'); return null; }
    return hello.status === 200 ? id : null; // the server is busy or away: at the next tick
  };
  const note = (key, r) => { relayNotes[key] = { at: Date.now(), ok: r.ok, detail: r.detail }; };
  try {
    await RelayApp.runKinds({ busy: relayBusy, kinds, before, run: async (k, id) => {
      if (k === 'onedrive') {
        const here = new Map(RelayClient.detect({}).onedrive.map((o) => [o.org, o.path]));
        for (const org of s.onedrive) {
          if (here.has(org)) note('onedrive:' + org, await RelayClient.oneDrivePass({ call, id, org, root: here.get(org) }));
          else { // the folder is gone from this PC (OneDrive signed out): said, nothing removed on the server
            const r = { ok: false, detail: "le dossier OneDrive n'est plus sur ce PC", files: 0, bytes: 0, skipped: 0 };
            note('onedrive:' + org, r);
            await call('POST', '/api/relay/onedrive/done', { json: { id, org, ...r } }).catch(() => {});
          }
        }
        relayLast.onedrive = Date.now();
      } else {
        note('outlook', await RelayClient.outlookPass({ call, id, run: RelayClient.outlookRunner({ dir: relayDir() }), dir: relayDir(), only: s.outlook }));
        relayLast.outlook = Date.now();
      }
    } });
  } finally { if (refused && relayToken() === token) relayCut('token refused'); }
}

// the window: made when asked for (the icon near the clock, or offered once on a PC that has something to copy)
function openRelay() {
  if (!srv) { showMain(); return; }
  if (relayWin && !relayWin.isDestroyed()) { relayWin.show(); relayWin.focus(); relayWin.loadURL(srv.url + RELAY_PAGE); return; }
  relayWin = new BrowserWindow({
    ...RELAY_SIZE, show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    title: 'Copies de ce PC — Cortex', icon: ICON, backgroundColor: Theme.BG[themeNow()], parent: win && win.isVisible() ? win : undefined,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, devTools: devToolsOn(), preload: path.join(__dirname, 'relay-preload.js') },
  });
  relayWin.setMenu(null);
  relayWin.on('closed', () => { relayWin = null; });
  relayWin.once('ready-to-show', () => { if (relayWin) relayWin.show(); });
  relayWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  relayWin.webContents.on('will-navigate', (e) => e.preventDefault());
  relayWin.webContents.on('will-frame-navigate', (e) => { if (!e.isMainFrame) e.preventDefault(); });
  relayWin.loadURL(srv.url + RELAY_PAGE);
}
// offered once per launch, on a PC that has something to copy, when the user is signed in to the server and has not
// answered yet (« Activer » or « Pas sur ce PC »)
async function maybeOfferRelay() {
  if (relayOffered || !relayHere() || !brainOn) return;
  const s = relaySettings();
  if (s.answered && s.origin === brainOn) return;
  let signedIn = false;
  try { signedIn = (await brainApi('/api/relay/pcs')).status === 200; } catch { /* not on the server's page yet */ }
  if (!signedIn) return;
  const found = RelayClient.detect({ outlookInstalled: await outlookInstalled() });
  if (relayOffered || !RelayApp.shouldOffer({ settings: s, found, brainOn, signedIn })) return;
  relayOffered = true;
  openRelay();
}
// only the copies page of the copies window
const fromRelay = (e) => Boolean(srv && relayWin && !relayWin.isDestroyed() && e.sender === relayWin.webContents && e.senderFrame && AppOrigin.isPage(e.senderFrame.url, srv.url, RELAY_PAGE));
ipcMain.handle('cortex:relay-state', (e) => (fromRelay(e) ? relayState() : null));
ipcMain.handle('cortex:relay-save', async (e, choice) => {
  if (!fromRelay(e)) return null;
  try { return await relaySave(choice); } catch (err) { log('relay save', err.message); return { ok: false, message: err.message }; }
});
ipcMain.handle('cortex:relay-refuse', async (e) => {
  if (!fromRelay(e)) return false;
  await relayStop();
  return true;
});
ipcMain.handle('cortex:relay-close', (e) => {
  if (!fromRelay(e)) return false;
  relayWin.close();
  return true;
});
const runInPage = (js) => win && srv && win.webContents.executeJavaScript(js).catch(() => {});
const isApp = (url) => Boolean(srv && AppOrigin.isApp(url, srv.url));

// ---------- the server's page (the only brain), opened in the window instead of this PC's ----------
// its address: config.json brainServer (a string), else the one the server noted in the vault (.cortex.json serverUrl,
// server.js noteServerUrl); brainServer false: this PC's own page. https only, the origin alone.
const serverKnown = (vaultDir = currentVault()) => {
  const cfg = readConfig();
  let u = typeof cfg.brainServer === 'string' ? cfg.brainServer : null;
  if (!u) { try { u = JSON.parse(fs.readFileSync(path.join(vaultDir, '.cortex.json'), 'utf8')).serverUrl; } catch { /* none */ } }
  try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.origin : null; } catch { return null; }
};
const brainUrl = (vaultDir) => (readConfig().brainServer === false ? null : serverKnown(vaultDir));
let brainOn = null; // the origin of the server page shown in the window
const isBrain = (url) => { try { return Boolean(brainOn) && new URL(url).origin === brainOn; } catch { return false; } };
const inWindow = (url) => isApp(url) || isBrain(url);
function loadMain() {
  if (!win || !srv) return;
  brainOn = brainUrl();
  win.loadURL(brainOn ? brainOn + '/' : srv.url);
}
// the developer tools: when Cortex runs from its code, or in the installed copy with "devTools": true in config.json
const devToolsOn = () => !app.isPackaged || readConfig().devTools === true;

// the pages' permissions: only what Cortex uses, only for its own page (lib/app-origin.js); the rest is refused
function guardSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(Boolean(srv) && AppOrigin.permissionAllowed({ permission, requestingUrl: details.requestingUrl, topUrl: wc ? wc.getURL() : '', appUrl: srv.url, mediaTypes: details.mediaTypes }));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => Boolean(srv) && AppOrigin.permissionAllowed({
    permission, requestingUrl: (details && details.requestingUrl) || requestingOrigin, topUrl: wc ? wc.getURL() : (details && details.embeddingOrigin) || '', appUrl: srv.url,
    mediaTypes: details && details.mediaType ? [details.mediaType] : [],
  }));
}

// ---------- window ----------
function createWindow({ hidden = false } = {}) {
  const cfg = readConfig();
  const b = { width: 1440, height: 900, ...(cfg.bounds || {}) };
  // saved position on a monitor that is gone -> let Windows place the window
  const onScreen = b.x === undefined || screen.getAllDisplays().some(({ bounds: d }) =>
    b.x >= d.x - 50 && b.y >= d.y - 50 && b.x < d.x + d.width - 100 && b.y < d.y + d.height - 100);
  if (!onScreen) { delete b.x; delete b.y; }
  win = new BrowserWindow({
    ...b,
    minWidth: 760,
    minHeight: 500,
    title: 'Cortex',
    icon: ICON,
    backgroundColor: Theme.BG[themeNow()],
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, plugins: true, devTools: devToolsOn(), preload: path.join(__dirname, 'preload.js') }, // plugins: built-in PDF viewer
  });
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' CortexRappels/1'); // the server's page knows that this application shows the reminders (public/app/reminders.js)
  if (cfg.maximized && !hidden) win.maximize();
  if (!hidden) win.once('ready-to-show', () => win.show()); // started with Windows: only the icon, the page loads behind
  const saveBounds = () => { if (win) writeConfig({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }); };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  // closed: hidden near the clock (the server, the reminders and the shortcut go on), or really closed (lib/tray.js)
  win.on('close', (e) => {
    if (TrayLogic.closeAction({ keep: traySettings().keep, trayReady: Boolean(tray), quitting, installing, ending }) !== 'hide') return;
    e.preventDefault();
    win.hide();
    if (TrayLogic.needsNotice(traySettings())) {
      writeTray({ noticeShown: true });
      try { new Notification({ title: 'Cortex', body: TrayLogic.NOTICE, icon: ICON }).show(); } catch (err) { log('notice', err.message); }
    }
  });
  win.on('query-session-end', () => { ending = true; }); // Windows logs off: never kept open (it would hold the session)
  win.on('session-end', () => { ending = true; });
  win.on('closed', () => {
    win = null;
    if (capWin && !capWin.isDestroyed()) capWin.destroy(); // then window-all-closed: Cortex quits (or installs the update)
    capWin = null;
  });
  // the page refuses to unload while edits are not written (beforeunload, e.g. a Word document open in Word):
  // ask instead of a window that silently stays open
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', title: 'Cortex', noLink: true, defaultId: 0, cancelId: 0,
      message: 'Des modifications ne sont pas encore enregistrées.',
      detail: 'Un document est peut-être ouvert dans Word, ou l\'enregistrement n\'est pas fini. Quitter quand même ? Les dernières modifications seront perdues.',
      buttons: ['Rester', 'Quitter sans enregistrer'],
    });
    if (choice === 1) e.preventDefault(); // here preventDefault means: ignore beforeunload and close
    else if (installing) { installing = false; setUpd({ type: 'held', why: 'stay' }); } // « Rester »: no update installed now (it still installs when Cortex quits); the band's button comes back
    if (choice !== 1) quitting = false; // « Rester »: Cortex stays, and the next close hides the window again
  });

  // External links -> default browser; never navigate the app window away (the same origin exactly, lib/app-origin.js):
  // a page elsewhere would get the bridge of preload.js. Anything that is not http(s) is refused.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (srv && AppOrigin.navigation(url, srv.url) === 'external') shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (inWindow(url)) return;
    e.preventDefault();
    if (srv && AppOrigin.navigation(url, srv.url) === 'external') shell.openExternal(url);
  });
  // the server's page is there (after the sign-in too): this PC may have something to copy to it
  win.webContents.on('did-finish-load', () => { if (isBrain(win.webContents.getURL())) maybeOfferRelay().catch((err) => log('relay offer', err.message)); });
  // a redirect of the window's own page never leaves Cortex either
  win.webContents.on('will-redirect', (e) => { if (e.isMainFrame && !inWindow(e.url)) e.preventDefault(); });
  // the server out of reach (no internet, Tailscale off): this PC's own Cortex instead, said once
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || !isBrain(url) || !srv) return; // -3: a load replaced by another
    log('server page:', code, desc);
    brainOn = null;
    win.loadURL(srv.url);
    try { new Notification({ title: 'Cortex', body: 'Le serveur ne répond pas : Cortex de ce PC ouvert à la place. Fichier → Utiliser le Cortex du serveur pour réessayer.', icon: ICON }).show(); } catch (err) { log('notice', err.message); }
  });
  // A frame (the Excel / PowerPoint editor, a PDF) only shows pages of this PC: it is never sent to the internet,
  // so nothing can leave in the address of a frame. The pages say the same with frame-src; this is the second lock.
  win.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !localFrameUrl(e.url)) e.preventDefault();
  });
  if (srv) loadMain(); else win.loadURL(splash());
}

function buildMenu() {
  const template = [
    {
      label: 'Fichier',
      submenu: [
        { label: 'Ajouter…', accelerator: 'CmdOrCtrl+Shift+N', registerAccelerator: false, click: () => runInPage("typeof goScreen === 'function' ? goScreen('add') : document.querySelector('#btnNew').click()") },
        { label: 'Noter quelque chose', accelerator: 'CmdOrCtrl+N', registerAccelerator: false, click: () => runInPage("typeof goScreen === 'function' ? goScreen('add', { kind: 'note' }) : document.querySelector('#btnNew').click()") },
        { label: 'Nouvelle note…', click: () => runInPage("document.querySelector('#btnNew').click()") },
        { label: 'Journal du jour', accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: () => runInPage("document.querySelector('#btnDaily').click()") },
        { type: 'separator' },
        { label: 'Ouvrir un autre dossier de notes…', accelerator: 'CmdOrCtrl+Shift+O', click: chooseVault },
        {
          label: 'Ouvrir récent',
          submenu: (() => {
            const rec = (readConfig().recentVaults || []).filter((p) => p !== currentVault() && !isCortexSource(p));
            return rec.length
              ? rec.map((p) => ({ label: p, click: () => openVault(p) }))
              : [{ label: 'Aucun', enabled: false }];
          })(),
        },
        {
          label: 'Utiliser le Cortex du serveur', type: 'checkbox', checked: Boolean(brainUrl()), enabled: Boolean(serverKnown()),
          click: (item) => { writeConfig({ brainServer: item.checked ? null : false }); openVault(currentVault()); },
        },
        { label: 'Brancher un dossier au cerveau…', click: addFolder },
        { label: 'Gérer les dossiers…', accelerator: 'CmdOrCtrl+Shift+M', click: () => runInPage('openVaultManager()') },
        { type: 'separator' },
        { label: 'Afficher le dossier de notes dans l\'Explorateur', click: () => shell.openPath(currentVault()) },
        { label: 'Exporter la note en PDF', accelerator: 'CmdOrCtrl+Shift+P', click: () => runInPage("document.querySelector('#btnPrint').click()") },
        { type: 'separator' },
        traySettingsItem(), // « Près de l'horloge », also when the window shows the server's page
        ...(appMode() === 'source' ? [] : [{ label: 'Chercher les mises à jour…', click: () => openUpd({ check: true }) }]), // also when the window shows the server's page
        { role: 'quit', label: 'Quitter' },
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' }, { role: 'redo', label: 'Rétablir' }, { type: 'separator' },
        { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { label: 'Carte du cerveau', accelerator: 'CmdOrCtrl+G', registerAccelerator: false, click: () => runInPage("document.querySelector('#btnGraph').click()") },
        { label: "Fermer l'onglet", accelerator: 'CmdOrCtrl+W', registerAccelerator: false, click: () => runInPage('closeActiveTab()') },
        { label: "Rouvrir l'onglet fermé", accelerator: 'CmdOrCtrl+Shift+T', registerAccelerator: false, click: () => runInPage('reopenTab()') },
        { type: 'separator' },
        { role: 'reload', label: 'Recharger' },
        ...(devToolsOn() ? [{ role: 'toggleDevTools', label: 'Outils de développement' }] : []), // the installed copy: none
        { type: 'separator' },
        { role: 'resetZoom', label: 'Taille réelle' }, { role: 'zoomIn', label: 'Zoom avant' }, { role: 'zoomOut', label: 'Zoom arrière' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    {
      label: 'Assistant',
      submenu: [
        {
          label: 'Copier la commande d\'installation MCP (Claude Code)',
          click: () => {
            clipboard.writeText(mcpCommand());
            dialog.showMessageBox(win, { type: 'info', title: 'Cortex', message: 'Commande copiée', detail: mcpCommand() + '\n\nColle-la dans un terminal (Node.js requis), puis relance Claude Code.' });
          },
        },
        {
          label: 'Régénérer hubs & thèmes',
          click: async () => {
            if (!srv) return;
            const r = await fetch(srv.url + '/api/hubs', { method: 'POST', headers: { 'X-Cortex': '1' } })
              .then((x) => x.json()).catch((err) => ({ error: err.message }));
            dialog.showMessageBox(win, {
              type: r.error ? 'error' : 'info',
              title: 'Cortex',
              message: r.error ? 'Erreur : ' + r.error : `${r.hubs} hubs, ${r.themes} thèmes (${r.changed} mis à jour)`,
            });
          },
        },
        { label: 'Dossiers branchés (.cortex.json)', click: () => shell.openPath(path.join(currentVault(), '.cortex.json')) },
        { label: 'Ouvrir l\'index de l\'assistant (_brain/INDEX.md)', click: () => shell.openPath(path.join(currentVault(), '_brain', 'INDEX.md')) },
        { label: 'Ouvrir le journal de Cortex', click: () => shell.openPath(LOG) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- lifecycle ----------
// Windows shows the notifications of an application only under its id (the installer's appId, package.json build):
// set here too, for the reminders of a Cortex started without the installer (npm run app, the portable version)
if (process.platform === 'win32') app.setAppUserModelId('app.cortex.notes');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain); // Cortex started again (its shortcut, the Start menu): the window already there, in front
  app.on('before-quit', () => { quitting = true; }); // « Quitter », the menu, quitAndInstall: the window closes for real
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // every page of the application: no <webview>, no new window unless its own handler says so (set after this)
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
  app.whenReady().then(async () => {
    guardSession(session.defaultSession); // the main window, the quick capture and the PDF export share it
    const cfg = readConfig();
    const vault = currentVault();
    log('start', app.getVersion(), 'vault', vault);
    nativeTheme.themeSource = Theme.norm(cfg.theme); // the last choice of Réglages, « Sombre » until one is made
    nativeTheme.on('updated', () => { // « Comme le système »
      if (win) win.setBackgroundColor(Theme.BG[themeNow()]);
      if (capWin && !capWin.isDestroyed()) capWin.setBackgroundColor(Theme.BG[themeNow()]);
    });
    createTray(); // the icon near the clock: closing the window hides it
    applyShortcut(); // Ctrl+Alt+Espace (Réglages): the quick capture from any application
    buildMenu(); // after both: « Près de l'horloge » says a shortcut taken
    noticeTaken();
    createWindow({ hidden: TrayLogic.startHidden(process.argv, { trayReady: Boolean(tray) }) }); // splash shows immediately, unless started with Windows
    startUpdates(); // the first check in 30 s
    setInterval(() => { if (srv) remApp.tick().catch((err) => log('reminders', err.message)); }, 30e3); // the reminders of the server's Cortex
    setInterval(() => relayTick().catch((err) => log('relay', err.message)), 30e3); // the copies of this PC, when the user turned them on
    try {
      prepareVault(vault, { full: cfg.vault !== vault }); // first start here (or the saved folder was refused): the welcome notes
      await boot(vault);
    } catch (e) {
      log('boot failed', e.stack || e.message);
      dialog.showErrorBox('Cortex', `Impossible de démarrer le serveur local :\n${e.message}\n\nJournal : ${LOG}`);
      app.quit();
    }
  });
  app.on('window-all-closed', () => {
    if (srv && srv.proc) srv.proc.kill();
    if (installing && updater) {
      installing = false;
      updater.quitAndInstall(true, true); // the installer, silent, in the same folder, then Cortex starts again
      setTimeout(() => app.quit(), 3000); // the installer could not start: Cortex still quits (it tries again then)
      return;
    }
    app.quit();
  });
}
