// L'icône près de l'horloge et la saisie rapide : what lib/tray.js decides (settings, shortcut choices and fallback,
// closing the window: hidden or really closed, the notice of the first time, the menu of the icon, start with
// Windows, where the capture window goes, what Réglages shows), how electron/main.js and the preloads use it (read as
// text: Electron does not run here), the section of Réglages, then the capture page in Chromium in both themes: a
// task through the route of the home bar, a quick note in the journal of the day.
'use strict';
/* global document, getComputedStyle -- dans page.evaluate, côté page */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { pageScripts } = require('./env');
const L = require(repo + '/lib/tray');

const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\r\n/g, '\n');

// ---------- settings ----------
assert.deepStrictEqual(L.settingsOf(undefined), { keep: true, login: false, shortcut: 'CommandOrControl+Alt+Space', noticeShown: false, takenSaid: null }, 'par défaut : gardé près de l\'horloge, pas au démarrage, Ctrl+Alt+Espace');
assert.deepStrictEqual(L.settingsOf({ keep: 'oui', login: 1, shortcut: 'Alt+F4', noticeShown: 'x' }), L.settingsOf({}), 'valeurs invalides : défauts');
assert.strictEqual(L.settingsOf([]).keep, true);
assert.strictEqual(L.settingsOf({ shortcut: '' }).shortcut, '', 'aucun raccourci : choix gardé');
assert.strictEqual(L.settingsOf({ shortcut: 'CommandOrControl+Alt+N' }).shortcut, 'CommandOrControl+Alt+N');
assert.strictEqual(L.normShortcut('Ctrl+Shift+Esc'), L.DEFAULT_SHORTCUT, 'raccourci inconnu : celui par défaut');
assert.strictEqual(L.normShortcut(''), '');
assert.deepStrictEqual(L.validate({ keep: false }, { login: true }), { keep: false, login: true, shortcut: L.DEFAULT_SHORTCUT, noticeShown: false, takenSaid: null });
assert.strictEqual(L.validate({ shortcut: '' }, {}).shortcut, '');
assert.throws(() => L.validate({ shortcut: 'Alt+F4' }, {}), /Raccourci inconnu/);
assert.throws(() => L.validate({ keep: 'true' }, {}), /Oui ou non/);
assert.throws(() => L.validate({ noticeShown: false }, {}), /Réglage inconnu/, 'la page ne remet pas la notification');
assert.throws(() => L.validate({ vault: 'C:\\' }, {}), /Réglage inconnu/);
assert.throws(() => L.validate(null, {}), /Réglage attendu/);
assert.throws(() => L.validate(['keep'], {}), /Réglage attendu/);
assert.strictEqual(L.validate({ keep: false }, { noticeShown: true }).noticeShown, true, 'la notification déjà montrée le reste');

// ---------- shortcut choices ----------
assert.strictEqual(L.SHORTCUTS[0].value, 'CommandOrControl+Alt+Space');
assert.strictEqual(L.shortcutLabel('CommandOrControl+Alt+Space'), 'Ctrl+Alt+Espace');
assert.strictEqual(L.shortcutLabel('CommandOrControl+Shift+Alt+Space'), 'Ctrl+Maj+Alt+Espace');
assert.strictEqual(L.shortcutLabel(''), '');
assert.strictEqual(L.shortcutLabel('CmdOrCtrl+Shift+K'), 'Ctrl+Maj+K', 'un raccourci hors liste se lit aussi en français');
assert.ok(L.SHORTCUTS.some((s) => s.value === ''), 'on peut ne pas avoir de raccourci');
assert.ok(!L.SHORTCUTS.some((s) => /^CommandOrControl\+Shift\+Space$/.test(s.value)), 'jamais Ctrl+Maj+Espace (espace insécable de Word)');
assert.ok(!L.SHORTCUTS.some((s) => /^(Alt\+Space|Alt\+Shift\b)/.test(s.value)), 'jamais Alt+Espace (menu de la fenêtre) ni Alt+Maj (langue du clavier)');
for (const s of L.SHORTCUTS) if (s.value) assert.ok(/^CommandOrControl\+/.test(s.value) && /\+(Space|[A-Z])$/.test(s.value), 'accélérateur Electron : ' + s.value);
assert.strictEqual(new Set(L.SHORTCUTS.map((s) => s.label)).size, L.SHORTCUTS.length, 'libellés distincts');

// ---------- closing the window ----------
const close = (o) => L.closeAction({ keep: true, trayReady: true, ...o });
assert.strictEqual(close({}), 'hide', 'fermer cache la fenêtre près de l\'horloge');
assert.strictEqual(close({ keep: false }), 'close', 'réglage décoché : fermer quitte');
assert.strictEqual(close({ trayReady: false }), 'close', 'pas d\'icône : fermer quitte (sinon Cortex serait introuvable)');
assert.strictEqual(close({ quitting: true }), 'close', '« Quitter Cortex »');
assert.strictEqual(close({ installing: true }), 'close', '« Redémarrer pour installer » : la fenêtre se ferme, la mise à jour s\'installe');
assert.strictEqual(close({ ending: true }), 'close', 'Windows s\'arrête : rien ne retient la session');
assert.strictEqual(L.needsNotice({}), true, 'la première fois : une notification');
assert.strictEqual(L.needsNotice({ noticeShown: true }), false, 'une seule fois');
assert.strictEqual(L.NOTICE, "Cortex reste près de l'horloge pour tes rappels. Clic droit → Quitter pour le fermer.");

// ---------- start with Windows ----------
assert.strictEqual(L.loginOffered({ mode: 'installed', platform: 'win32' }), true);
assert.strictEqual(L.loginOffered({ mode: 'portable', platform: 'win32' }), false, 'pas la version portable (lancée depuis un dossier temporaire)');
assert.strictEqual(L.loginOffered({ mode: 'source', platform: 'win32' }), false);
assert.strictEqual(L.loginOffered({ mode: 'installed', platform: 'linux' }), false);
assert.deepStrictEqual(L.loginItem({ login: true, mode: 'installed', platform: 'win32', exe: 'C:\\Cortex\\Cortex.exe' }), { openAtLogin: true, path: 'C:\\Cortex\\Cortex.exe', args: ['--hidden'] });
assert.deepStrictEqual(L.loginItem({ login: false, mode: 'installed', platform: 'win32', exe: 'x' }).openAtLogin, false);
assert.strictEqual(L.loginItem({ login: true, mode: 'portable', platform: 'win32', exe: 'x' }), null);
assert.strictEqual(L.startHidden(['Cortex.exe', '--hidden'], { trayReady: true }), true, 'lancé par Windows : rien que l\'icône');
assert.strictEqual(L.startHidden(['Cortex.exe', '--hidden'], { trayReady: false }), false, 'sans icône : la fenêtre quand même');
assert.strictEqual(L.startHidden(['Cortex.exe'], { trayReady: true }), false);
assert.strictEqual(L.startHidden(undefined, { trayReady: true }), false);

// ---------- the menu of the icon ----------
const menu = L.menuTemplate({ shortcut: 'CommandOrControl+Alt+Space', remindersOn: true });
assert.deepStrictEqual(menu.map((i) => i.label || '—'), ['Ouvrir Cortex', 'Saisie rapide… (Ctrl+Alt+Espace)', 'Nouvelle note', '—', 'Copies de ce PC…', 'Rappels activés', 'Quitter Cortex']);
assert.deepStrictEqual(menu.map((i) => i.id || i.type), ['open', 'capture', 'new-note', 'separator', 'relay', 'reminders', 'quit']);
assert.deepStrictEqual(menu.find((i) => i.id === 'reminders'), { id: 'reminders', label: 'Rappels activés', type: 'checkbox', checked: true });
assert.strictEqual(L.menuTemplate({ remindersOn: false }).find((i) => i.id === 'reminders').checked, false);
assert.ok(!L.menuTemplate({ remindersOn: null }).some((i) => i.id === 'reminders'), 'état des rappels inconnu : pas de case');
// the window for the server's Cortex: why there are none now, instead of a box that would say nothing true
const paused = L.menuTemplate({ remindersNote: { note: 'Rappels en pause : reconnecte-toi à Cortex…', open: true } });
assert.deepStrictEqual(paused.find((i) => /^reminders/.test(i.id || '')), { id: 'reminders-note', label: 'Rappels en pause : reconnecte-toi à Cortex…', enabled: true });
assert.strictEqual(L.menuTemplate({ remindersNote: { note: 'x', open: false } }).find((i) => i.id === 'reminders-note').enabled, false);
assert.strictEqual(L.menuTemplate({ shortcut: '' }).find((i) => i.id === 'capture').label, 'Saisie rapide…', 'sans raccourci (ou pris) : rien d\'affiché');
const starting = L.menuTemplate({ ready: false });
assert.strictEqual(starting.find((i) => i.id === 'capture').enabled, false, 'serveur pas prêt : saisie rapide grisée');
assert.notStrictEqual(starting.find((i) => i.id === 'open').enabled, false, 'Ouvrir Cortex toujours possible');
assert.notStrictEqual(starting.find((i) => i.id === 'quit').enabled, false, 'Quitter toujours possible');

// a new version (lib/updates.js, appItemOf): first line, under « Ouvrir Cortex »; none: the menu as before
const upMenu = L.menuTemplate({ update: { act: 'download', label: 'Mettre à jour vers Cortex 1.9.1…', enabled: true } });
assert.deepStrictEqual(upMenu.slice(0, 2), [{ id: 'open', label: 'Ouvrir Cortex' }, { id: 'update', label: 'Mettre à jour vers Cortex 1.9.1…', enabled: true }]);
assert.ok(!menu.some((i) => i.id === 'update'));

// ---------- the capture window: centered on the screen of the mouse ----------
assert.deepStrictEqual(L.capturePosition({ x: 0, y: 0, width: 1920, height: 1040 }, { width: 560, height: 132 }), { x: 680, y: 303, width: 560, height: 132 });
assert.deepStrictEqual(L.capturePosition({ x: -1280, y: 100, width: 1280, height: 984 }, { width: 560, height: 132 }), { x: -920, y: 384, width: 560, height: 132 }, 'second écran à gauche');
assert.deepStrictEqual(L.capturePosition({ x: 0, y: 0, width: 400, height: 100 }, { width: 560, height: 132 }), { x: 0, y: 0, width: 400, height: 100 }, 'écran minuscule : la fenêtre y tient');

// ---------- what Réglages shows ----------
const v1 = L.view({}, { registered: true, mode: 'installed', platform: 'win32' });
assert.strictEqual(v1.keep, true);
assert.strictEqual(v1.shortcutTaken, false);
assert.match(v1.shortcutStatus, /^Ctrl\+Alt\+Espace ouvre la saisie rapide/);
assert.strictEqual(v1.loginOffered, true);
assert.strictEqual(v1.loginHow, '');
const taken = L.view({}, { registered: false, mode: 'installed', platform: 'win32' });
assert.strictEqual(taken.shortcutTaken, true);
assert.match(taken.shortcutStatus, /déjà pris par une autre application/);
const none = L.view({ shortcut: '' }, { registered: false });
assert.strictEqual(none.shortcutTaken, false, 'aucun raccourci : rien de pris');
assert.match(none.shortcutStatus, /icône près de l'horloge/);
const portable = L.view({ login: true }, { mode: 'portable', platform: 'win32' });
assert.strictEqual(portable.loginOffered, false);
assert.strictEqual(portable.login, false, 'case décochée là où ce n\'est pas proposé');
assert.match(portable.loginHow, /Version portable/);
assert.match(L.view({}, { mode: 'source' }).loginHow, /version installée/);
assert.match(L.view({ login: true }, { mode: 'installed', platform: 'win32', loginState: { openAtLogin: true, executableWillLaunchAtLogin: false } }).loginHow, /Gestionnaire des tâches/);
assert.deepStrictEqual(v1.choices.map((c) => c.value), L.SHORTCUTS.map((c) => c.value));
v1.choices[0].value = 'x';
assert.strictEqual(L.SHORTCUTS[0].value, 'CommandOrControl+Alt+Space', 'la vue est une copie');

// ---------- the same settings in the menus (the window may show the server's page, which has no bridge) ----------
const shown = L.view({}, { registered: true, mode: 'installed', platform: 'win32' });
const sub = L.settingsMenu(shown);
assert.deepStrictEqual(sub.map((i) => i.id || i.type), ['tray-keep', 'tray-login', 'tray-shortcut']);
assert.deepStrictEqual(sub[0], { id: 'tray-keep', label: "Garder Cortex près de l'horloge quand je ferme la fenêtre", type: 'checkbox', checked: true, enabled: true, patch: { keep: false } });
assert.deepStrictEqual([sub[1].checked, sub[1].enabled, sub[1].patch], [false, true, { login: true }]);
const keys = sub[2].submenu;
assert.deepStrictEqual(keys.map((i) => i.patch.shortcut), L.SHORTCUTS.map((s) => s.value), 'les choix de Réglages');
assert.deepStrictEqual(keys.filter((i) => i.checked).map((i) => i.label), ['Ctrl+Alt+Espace']);
assert.ok(keys.every((i) => i.type === 'radio'));
for (const i of [...sub.slice(0, 2), ...keys]) assert.doesNotThrow(() => L.validate(i.patch, {}), 'chaque ligne passe le contrôle de Réglages');
assert.strictEqual(L.settingsMenu(portable)[1].enabled, false, 'version portable : pas de démarrage avec Windows');
assert.match(L.settingsMenu(portable)[1].label, /version installée/);
assert.strictEqual(L.settingsMenu(L.view({}, { trayReady: false }))[0].enabled, false, 'pas d\'icône : rien à garder');
const subTaken = L.settingsMenu(taken);
assert.strictEqual(subTaken[2].label, 'Raccourci de la saisie rapide (déjà pris)');
assert.strictEqual(subTaken[2].submenu[0].label, 'Ctrl+Alt+Espace : déjà pris par une autre application');
assert.deepStrictEqual(L.settingsItem(shown), { id: 'settings', label: "Près de l'horloge", submenu: sub });
assert.strictEqual(L.settingsItem(taken).label, "Près de l'horloge (raccourci déjà pris)");
const withSettings = L.menuTemplate({ settings: L.settingsItem(shown) });
assert.strictEqual(withSettings[withSettings.length - 2].id, 'settings', 'juste au-dessus de Quitter');
assert.ok(!menu.some((i) => i.id === 'settings'));

// a shortcut taken: said once for each shortcut, with the way to choose another one
const notice = L.takenNotice(taken, {});
assert.match(notice.body, /Ctrl\+Alt\+Espace/);
assert.match(notice.body, /Près de l'horloge/);
assert.strictEqual(L.takenNotice(taken, { takenSaid: L.DEFAULT_SHORTCUT }), null, 'dit une seule fois');
assert.ok(L.takenNotice(L.view({ shortcut: 'CommandOrControl+Alt+N' }, { registered: false }), { takenSaid: L.DEFAULT_SHORTCUT }), 'un autre raccourci pris : dit aussi');
assert.strictEqual(L.takenNotice(shown, {}), null);
assert.strictEqual(L.takenNotice(none, {}), null, 'aucun raccourci voulu : rien à dire');
assert.strictEqual(L.settingsOf({ takenSaid: 'x' }).takenSaid, null);
assert.throws(() => L.validate({ takenSaid: null }, {}), /Réglage inconnu/, 'jamais réglé par la page');
const ask = L.shortcutDialog(taken, [L.DEFAULT_SHORTCUT, 'CommandOrControl+Alt+N']);
assert.deepStrictEqual(ask.buttons, ['Ctrl+Alt+K', 'Ctrl+Maj+Alt+Espace', 'Aucun raccourci', 'Plus tard'], 'ni le raccourci pris ni ceux déjà essayés');
assert.deepStrictEqual(ask.values, ['CommandOrControl+Alt+K', 'CommandOrControl+Shift+Alt+Space', '', null]);
assert.strictEqual(ask.cancelId, 3);
assert.match(ask.message, /Ctrl\+Alt\+Espace est déjà pris/);

// ---------- electron/main.js and the preloads (read as text: Electron does not run here) ----------
const main = read('electron/main.js');
const preload = read('electron/preload.js');
const capPreload = read('electron/capture-preload.js');
assert.ok(/require\('\.\.\/lib\/tray'\)/.test(main), 'main.js décide par lib/tray.js');
assert.ok(/brainUrl\(\) \? remApp\.setOn\(item\.checked\) : srvApi\('\/api\/reminders\/settings'/.test(main), '« Rappels activés » : ceux du serveur quand la fenêtre est pour lui');
assert.ok(/new Tray\(/.test(main) && /setToolTip\('Cortex'\)/.test(main), 'icône, info-bulle « Cortex »');
assert.ok(/tray\.on\('click', showMain\)/.test(main), 'un clic sur l\'icône montre la fenêtre');
assert.ok(/TrayLogic\.closeAction\(\{[^}]*quitting[^}]*installing[^}]*ending/.test(main), 'la fermeture passe par closeAction, avec Quitter, la mise à jour, l\'arrêt de Windows');
assert.ok(/app\.on\('before-quit', \(\) => \{ quitting = true; \}\)/.test(main), 'before-quit : la fenêtre se ferme vraiment (quitAndInstall compris)');
assert.ok(/app\.on\('will-quit', \(\) => globalShortcut\.unregisterAll\(\)\)/.test(main), 'raccourci libéré en quittant');
assert.ok(/updater\.quitAndInstall\(true, true\)/.test(main) && /installing = true;\s*\n\s*if \(win\) win\.close\(\)/.test(main), 'l\'installation ferme toujours la fenêtre');
assert.ok(/quitting = false; \/\/ « Rester »/.test(main), '« Rester » : la prochaine fermeture cache de nouveau');
assert.ok(/capWin\.destroy\(\)/.test(main), 'la fenêtre fermée pour de bon : la saisie rapide aussi, Cortex quitte');
assert.ok(/globalShortcut\.register\(accel, toggleCapture\)/.test(main), 'raccourci global');
assert.ok(/app\.setLoginItemSettings\(item\)/.test(main) && /TrayLogic\.loginItem\(/.test(main), 'démarrage avec Windows par loginItem');
assert.ok(/TrayLogic\.startHidden\(process\.argv/.test(main), 'démarré caché par --hidden');
assert.ok(/writeTray\(\{ noticeShown: true \}\)/.test(main), 'la notification de la première fois retenue');
assert.ok(/app\.on\('second-instance', showMain\)/.test(main), 'la seconde instance ramène la première');
// the capture window: as locked as the main window, its own preload
const capWinSrc = main.slice(main.indexOf('function makeCapture'), main.indexOf('function openCapture'));
assert.ok(/contextIsolation: true, nodeIntegration: false, sandbox: true/.test(capWinSrc), 'fenêtre de saisie : contextIsolation, sandbox');
assert.ok(/preload: path\.join\(__dirname, 'capture-preload\.js'\)/.test(capWinSrc), 'fenêtre de saisie : son propre preload');
assert.ok(/alwaysOnTop: true/.test(capWinSrc) && /show: false/.test(capWinSrc), 'toujours devant, créée cachée');
assert.ok(/will-navigate', \(e\) => e\.preventDefault\(\)/.test(capWinSrc) && /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/.test(capWinSrc), 'elle ne va nulle part ailleurs');
assert.ok(/const fromCapture = \(e\) => Boolean\(srv && capWin && [^\n]*e\.sender === capWin\.webContents[^\n]*CAPTURE_PAGE/.test(main), 'ses messages : de la page de saisie seulement');
for (const ch of ['cortex:capture-close', 'cortex:capture-done']) assert.ok(new RegExp(`ipcMain\\.handle\\('${ch}', \\(e[^)]*\\) => \\{\\s*\\n\\s*if \\(!fromCapture\\(e\\)\\) return false;`).test(main), ch + ' vérifie l\'expéditeur');
for (const ch of ['cortex:tray-state', 'cortex:tray-set']) assert.ok(new RegExp(`ipcMain\\.handle\\('${ch}', \\(e[^)]*\\) => [({]?\\s*\\n?\\s*(if \\(!)?fromApp\\(e\\)`).test(main), ch + ' : de la page seulement');
assert.ok(/TrayLogic\.validate\(patch/.test(main), 'réglage vérifié avant d\'être écrit');
assert.strictEqual(main.match(/TrayLogic\.validate\(/g).length, 1, 'un seul chemin d\'écriture : Réglages et les menus');
assert.strictEqual(main.match(/TrayLogic\.settingsItem\(/g).length, 1);
assert.strictEqual(main.match(/traySettingsItem\(\)/g).length, 3, 'sa définition, le menu de l\'icône, le menu Fichier');
assert.ok(/applyShortcut\(\);[^\n]*\n\s*buildMenu\(\);/.test(main.slice(main.indexOf('app.whenReady()'))), 'menu Fichier dessiné une fois le raccourci essayé');
assert.ok(/const local = /.test(preload) && /expose\('cortexApp'/.test(preload), 'le pont reste fermé à la page du serveur');
assert.deepStrictEqual([...capPreload.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]), ['close', 'done', 'save', 'onOpen'], 'le preload de la saisie n\'expose que quatre choses');
assert.ok(!/cortexApp/.test(capPreload), 'pas le pont de la fenêtre principale');
assert.ok(/tray: \{\s*\n\s*state: \(\) => ipcRenderer\.invoke\('cortex:tray-state'\),\s*\n\s*set: \(patch\) => ipcRenderer\.invoke\('cortex:tray-set', patch\)/.test(preload), 'preload : tray.state, tray.set');
// the icon: an .ico with the sizes of 100 % to 400 % (16 to 64 px), packaged with electron/**
const ico = fs.readFileSync(path.join(repo, 'electron', 'tray.ico'));
assert.strictEqual(ico.readUInt16LE(2), 1, 'fichier .ico');
const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256).sort((a, b) => a - b);
for (const s of [16, 20, 24, 32, 40, 48]) assert.ok(sizes.includes(s), `tray.ico en ${s} px (${sizes})`);
assert.ok(/tray\.ico/.test(main));
assert.ok(JSON.parse(read('package.json')).build.files.includes('electron/**'), 'tray.ico et capture-preload.js empaquetés');

// ---------- Réglages → Près de l'horloge ----------
const html = read('public/index.html');
assert.ok(/<section class="prefs-sec" id="prefsTray" hidden><\/section>/.test(html), 'la section dans la page');
const scripts = pageScripts('/app/');
const at = (f) => scripts.findIndex((s) => s.file === f);
assert.ok(at('public/app/tray.js') > at('public/app/prefs.js') && at('public/app/tray.js') < at('public/app/boot.js'), 'tray.js entre prefs.js et boot.js');
const trayJs = scripts[at('public/app/tray.js')].text;
assert.ok(/if \(trayApi\) \{\s*\n\s*onPrefsOpen\('#prefsTray'/.test(trayJs), 'dessinée dans l\'application seulement (cachée dans un navigateur)');
for (const t of ["Garder Cortex près de l'horloge quand je ferme la fenêtre", 'Lancer Cortex au démarrage de Windows (fenêtre cachée)']) assert.ok(trayJs.includes(t), t);
assert.ok(/shortcutTaken/.test(trayJs) && /classList\.toggle\('warn'/.test(trayJs), 'raccourci pris : dit en avertissement');
assert.ok(/for="trayShortcut"/.test(trayJs), 'la liste a son libellé');

// ---------- the capture page ----------
const cap = read('public/capture.html');
const capHead = cap.slice(0, cap.indexOf('</head>'));
assert.ok(/<script src="\/theme\.js"><\/script>/.test(capHead), 'theme.js dans le <head>');
assert.ok(/<link rel="stylesheet" href="\/css\/tokens\.css">/.test(capHead), 'les palettes de tokens.css');
assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(cap.replace(/<script[\s\S]*?<\/script>/g, '')), 'aucune couleur écrite en dur : la palette');
assert.ok(/<label[^>]*for="capInput"/.test(cap), 'le champ a son libellé');
assert.ok(/<html lang="fr"/.test(cap));
const capJs = read('public/capture.js');
assert.ok(/parseQuick/.test(capJs) && /'\/api\/tasks', \{ quick: raw \}/.test(capJs), 'Tâche : même lecture et même route que la barre de l\'accueil');
assert.ok(/'\/api\/capture', \{ text: raw \}/.test(capJs), 'Note rapide : /api/capture');
assert.ok(!/X-Cortex-Chat/i.test(capJs), 'jamais l\'en-tête de l\'assistant');

// ---------- in Chromium: both themes, a task, a quick note ----------
(async () => {
  let pw;
  try { pw = require('playwright'); } catch { console.log('tray: OK (navigateur sauté : Playwright absent)'); return; }
  let chrome;
  try { chrome = await pw.chromium.launch(); } catch (e) { console.log('tray: OK (navigateur sauté : ' + e.message.split('\n')[0] + ')'); return; }
  const vaultDir = path.join(scratch, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Accueil.md'), '# Accueil\n');
  const { startServer } = require(repo + '/server');
  const srv = await startServer({ vaultDir, port: 0, log: () => {} });
  const base = `http://127.0.0.1:${srv.port}`;
  const shots = process.env.CORTEX_SHOTS || '';
  const errors = [];
  try {
    const colors = {};
    for (const scheme of ['dark', 'light']) {
      const ctx = await chrome.newContext({ viewport: { width: 560, height: 132 }, colorScheme: scheme });
      await require('./env').browserTrust(ctx, srv); // the secret of the test server (lib/local-auth.js)
      await ctx.addInitScript(() => { try { localStorage.setItem('cortexTheme', 'system'); } catch { /* */ } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(scheme + ' : ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/status of 400/.test(m.text())) errors.push(scheme + ' : ' + m.text()); }); // 400: the error made on purpose below
      await page.goto(base + '/capture.html');
      const st = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        bg: getComputedStyle(document.body).backgroundColor,
        fg: getComputedStyle(document.querySelector('#capInput')).color,
        focused: document.activeElement && document.activeElement.id,
        label: document.querySelector('label[for="capInput"]').textContent,
        pressed: document.querySelector('#capTask').getAttribute('aria-pressed'),
      }));
      assert.strictEqual(st.theme, scheme, 'thème ' + scheme);
      assert.strictEqual(st.focused, 'capInput', 'le champ a le focus à l\'ouverture');
      assert.strictEqual(st.label, 'Nouvelle tâche');
      assert.strictEqual(st.pressed, 'true', 'Tâche par défaut');
      colors[scheme] = st;
      await page.fill('#capInput', 'Appeler Paul demain');
      assert.match(await page.textContent('#capPreview'), /^Tâche · demain$/, 'ce qui sera ajouté, lu comme l\'accueil');
      if (shots) await page.screenshot({ path: path.join(shots, `capture-${scheme}.png`) });
      if (scheme === 'dark') {
        // Tâche: Entrée → la route de l'accueil
        await page.press('#capInput', 'Enter');
        await page.waitForFunction(() => document.querySelector('#capPreview').classList.contains('ok'));
        assert.match(await page.textContent('#capPreview'), /^Ajouté dans Tâches · demain$/);
        assert.strictEqual(await page.inputValue('#capInput'), '', 'le champ vidé');
        const tasksNote = fs.readFileSync(path.join(vaultDir, 'Tâches.md'), 'utf8');
        const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
        const ymd = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
        assert.ok(tasksNote.includes(`- [ ] Appeler Paul 📅 ${ymd}`), 'la tâche, datée de demain : ' + tasksNote);
        // Tab: Note rapide
        await page.press('#capInput', 'Tab');
        assert.strictEqual(await page.getAttribute('#capNote', 'aria-pressed'), 'true', 'Tab : Note rapide');
        assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'capInput', 'le focus reste dans le champ');
        assert.strictEqual(await page.textContent('label[for="capInput"]'), 'Note rapide dans le journal du jour');
        await page.fill('#capInput', 'Idée : un cadeau pour Léa');
        if (shots) await page.screenshot({ path: path.join(shots, 'capture-dark-note.png') });
        await page.press('#capInput', 'Enter');
        await page.waitForFunction(() => document.querySelector('#capPreview').classList.contains('ok'));
        const today = new Date();
        const id = `Journal/${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const journal = fs.readFileSync(path.join(vaultDir, ...id.split('/')) + '.md', 'utf8');
        assert.ok(/## Notes rapides\n+- \d\d:\d\d Idée : un cadeau pour Léa/.test(journal), 'la note rapide dans le journal du jour : ' + journal);
        // the mode is remembered, Tab goes back to Tâche; an error is said in the window
        await page.reload();
        assert.strictEqual(await page.getAttribute('#capNote', 'aria-pressed'), 'true', 'le dernier mode revient');
        await page.press('#capInput', 'Tab');
        assert.strictEqual(await page.getAttribute('#capTask', 'aria-pressed'), 'true');
        await page.fill('#capInput', 'x'.repeat(10));
        await page.route('**/api/tasks', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Tâche refusée.' }) }));
        await page.press('#capInput', 'Enter');
        await page.waitForFunction(() => document.querySelector('#capPreview').classList.contains('err'));
        assert.strictEqual(await page.textContent('#capPreview'), 'Tâche refusée.');
        assert.strictEqual(await page.inputValue('#capInput'), 'x'.repeat(10), 'en cas d\'erreur, le texte reste');
        // a click on « Note rapide »: the mode, the focus back in the field
        await page.click('#capNote');
        assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'capInput');
      }
      await ctx.close();
    }
    assert.notStrictEqual(colors.dark.bg, colors.light.bg, 'fond différent dans les deux thèmes');
    assert.notStrictEqual(colors.dark.fg, colors.light.fg, 'texte différent dans les deux thèmes');
    assert.deepStrictEqual(errors, [], 'aucune erreur dans la page');
  } finally {
    await chrome.close();
    srv.close(); srv.server.closeAllConnections?.();
  }
  console.log('tray: OK');
})().catch((e) => { console.error(e); process.exit(1); });
