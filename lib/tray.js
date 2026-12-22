// The icon near the clock (Windows notification area) and the quick capture: what electron/main.js decides, kept
// here so that it is tested without Electron (test/test_tray.js):
//   - the settings of this PC (config.json of the application, key `tray`): keep Cortex near the clock when the
//     window is closed (on by default), start with Windows hidden (off by default), the global shortcut;
//   - the shortcut choices, read back with a fallback (an unknown value: the default one), and their French label;
//   - what closing the window does: hidden near the clock, or really closed (Quitter, an update that installs,
//     Windows shutting down, the setting off, no icon);
//   - the menu of the icon, as a plain template (ids, French labels) that main.js wires to its actions;
//   - where the quick capture window goes (centered on the screen of the mouse, a third from the top);
//   - what Réglages shows (view): the shortcut taken by another application, start with Windows not offered.
'use strict';

const HIDDEN_ARG = '--hidden'; // the start with Windows: straight to the icon, no window

// a few combinations that no common Windows application uses (Ctrl+Maj+Espace is the non-breaking space of Word)
const SHORTCUTS = [
  { value: 'CommandOrControl+Alt+Space', label: 'Ctrl+Alt+Espace' },
  { value: 'CommandOrControl+Alt+N', label: 'Ctrl+Alt+N' },
  { value: 'CommandOrControl+Alt+K', label: 'Ctrl+Alt+K' },
  { value: 'CommandOrControl+Shift+Alt+Space', label: 'Ctrl+Maj+Alt+Espace' },
  { value: '', label: 'Aucun (pas de raccourci)' },
];
const DEFAULT_SHORTCUT = SHORTCUTS[0].value;
const DEFAULTS = Object.freeze({ keep: true, login: false, shortcut: DEFAULT_SHORTCUT, noticeShown: false });

const isBool = (v) => typeof v === 'boolean';
const isShortcut = (v) => typeof v === 'string' && SHORTCUTS.some((s) => s.value === v);
const CHECK = { keep: isBool, login: isBool, shortcut: isShortcut };

// the saved shortcut, or the default one when it is not one of the choices (a hand-edited config.json)
function normShortcut(v) { return isShortcut(v) ? v : DEFAULT_SHORTCUT; }
// 'Ctrl+Alt+Espace' ('' for none): the label of Réglages and of the menu
function shortcutLabel(v) {
  const s = SHORTCUTS.find((x) => x.value === v);
  if (s) return v ? s.label : '';
  return String(v || '').replace(/CommandOrControl|CmdOrCtrl/g, 'Ctrl').replace(/Shift/g, 'Maj').replace(/Space/g, 'Espace');
}

// the settings read from config.json: every key valid, else its default
function settingsOf(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of Object.keys(CHECK)) if (Object.prototype.hasOwnProperty.call(raw, k) && CHECK[k](raw[k])) out[k] = raw[k];
    if (raw.noticeShown === true) out.noticeShown = true;
  }
  return out;
}
// a change asked by Réglages: known keys, valid values, else an error (nothing written)
function validate(patch, current) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Réglage attendu.');
  const out = settingsOf(current);
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.prototype.hasOwnProperty.call(CHECK, k)) throw new Error(`Réglage inconnu : ${String(k).slice(0, 40)}.`);
    if (!CHECK[k](v)) throw new Error(k === 'shortcut' ? 'Raccourci inconnu : choisis-en un dans la liste.' : 'Oui ou non attendu.');
    out[k] = v;
  }
  return out;
}

// start with Windows: only the installed copy (the portable one runs from a copy unpacked in a temporary folder, the
// code from Electron itself: neither has a fixed program to start)
const loginOffered = ({ mode, platform }) => platform === 'win32' && mode === 'installed';
// what app.setLoginItemSettings receives (null: not offered here)
function loginItem({ login, mode, platform, exe }) {
  if (!loginOffered({ mode, platform })) return null;
  return { openAtLogin: Boolean(login), path: exe, args: [HIDDEN_ARG] };
}
// started by Windows at login: no window, only the icon (shown anyway when the icon could not be made)
const startHidden = (argv, { trayReady }) => Boolean(trayReady) && Array.isArray(argv) && argv.includes(HIDDEN_ARG);

/**
 * The window is being closed (its 'close' event): 'hide' (near the clock, the server and the reminders go on) or
 * 'close' (really closed: Cortex quits). quitting: « Quitter » or app.quit(); installing: « Redémarrer pour
 * installer » (the window must close so that the update installs); ending: Windows logs off or shuts down.
 */
function closeAction({ keep, trayReady, quitting = false, installing = false, ending = false }) {
  if (quitting || installing || ending) return 'close';
  return keep && trayReady ? 'hide' : 'close';
}
// the first time the window hides: one notification, never again (noticeShown kept in config.json)
const NOTICE = "Cortex reste près de l'horloge pour tes rappels. Clic droit → Quitter pour le fermer.";
const needsNotice = (settings) => !settingsOf(settings).noticeShown;

/**
 * The menu of the icon: [{ id, label, type?, checked?, enabled? }], wired by main.js to its actions by id.
 * remindersOn: true / false, or null when unknown (the server not ready): then the line is left out.
 */
function menuTemplate({ shortcut = '', remindersOn = null, ready = true, relay = true, update = null } = {}) {
  const key = shortcutLabel(shortcut);
  const items = [
    { id: 'open', label: 'Ouvrir Cortex' },
    ...(update ? [{ id: 'update', label: update.label, enabled: update.enabled }] : []), // a new version (lib/updates.js, appItemOf)
    { id: 'capture', label: 'Saisie rapide…' + (key ? ` (${key})` : ''), enabled: ready },
    { id: 'new-note', label: 'Nouvelle note', enabled: ready },
    { type: 'separator' },
  ];
  if (relay) items.push({ id: 'relay', label: 'Copies de ce PC…' }); // what this PC sends to the server (lib/relay-app.js)
  if (typeof remindersOn === 'boolean') items.push({ id: 'reminders', label: 'Rappels activés', type: 'checkbox', checked: remindersOn });
  items.push({ id: 'quit', label: 'Quitter Cortex' });
  return items;
}

// the quick capture window: centered on the screen of the mouse, a third from the top of its work area
function capturePosition(workArea, { width, height }) {
  const w = Math.min(width, workArea.width);
  const h = Math.min(height, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - w) / 2),
    y: Math.round(workArea.y + Math.max(0, (workArea.height - h) / 3)),
    width: w, height: h,
  };
}

/**
 * What Réglages shows. registered: the shortcut was accepted by Windows (false: another application has it);
 * loginState: app.getLoginItemSettings() of the installed copy ({ openAtLogin, executableWillLaunchAtLogin }).
 */
function view(settings, { registered = false, trayReady = true, mode = 'source', platform = process.platform, loginState = null } = {}) {
  const s = settingsOf(settings);
  const offered = loginOffered({ mode, platform });
  let shortcutStatus = '';
  if (!s.shortcut) shortcutStatus = 'Pas de raccourci : la saisie rapide s\'ouvre depuis l\'icône près de l\'horloge.';
  else if (registered) shortcutStatus = `${shortcutLabel(s.shortcut)} ouvre la saisie rapide depuis n'importe quelle application.`;
  else shortcutStatus = `${shortcutLabel(s.shortcut)} est déjà pris par une autre application : choisis-en un autre.`;
  let loginHow = '';
  if (!offered) loginHow = mode === 'portable' ? 'Version portable : elle ne se lance pas au démarrage de Windows. Installe Cortex pour cela.' : 'Seule la version installée de Cortex se lance au démarrage de Windows.';
  else if (s.login && loginState && loginState.openAtLogin && loginState.executableWillLaunchAtLogin === false) loginHow = 'Désactivé dans le Gestionnaire des tâches (onglet Démarrage) : réactive Cortex là-bas.';
  return {
    keep: s.keep, login: s.login && offered, loginOffered: offered, loginHow,
    shortcut: s.shortcut, shortcutLabel: shortcutLabel(s.shortcut), registered: Boolean(s.shortcut) && Boolean(registered), shortcutStatus,
    shortcutTaken: Boolean(s.shortcut) && !registered,
    trayReady: Boolean(trayReady),
    choices: SHORTCUTS.map((x) => ({ ...x })),
  };
}

module.exports = {
  HIDDEN_ARG, SHORTCUTS, DEFAULT_SHORTCUT, DEFAULTS, NOTICE,
  normShortcut, shortcutLabel, settingsOf, validate, loginOffered, loginItem, startHidden,
  closeAction, needsNotice, menuTemplate, capturePosition, view,
};
