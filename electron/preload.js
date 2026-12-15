// Minimal bridge between the Cortex page and the desktop shell (native folder picker, vault switching).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// only for the page of this PC's Cortex: the page of the server (opened in the window, electron/main.js brainUrl)
// works like on a phone, without the bridge (main.js refuses its calls anyway)
const local = /^(localhost|127\.0\.0\.1)$/.test((globalThis.location && globalThis.location.hostname) || '');
const expose = local ? (name, api) => contextBridge.exposeInMainWorld(name, api) : () => {};
expose('cortexApp', {
  pickFolder: (title) => ipcRenderer.invoke('cortex:pick-folder', title),
  openVault: (dir) => ipcRenderer.invoke('cortex:open-vault', dir),
  chooseVault: () => ipcRenderer.invoke('cortex:choose-vault'),
  recentVaults: () => ipcRenderer.invoke('cortex:recent-vaults'),
  forgetVault: (dir) => ipcRenderer.invoke('cortex:forget-vault', dir),
  reveal: (dir) => ipcRenderer.invoke('cortex:reveal', dir),
  openFile: (file) => ipcRenderer.invoke('cortex:open-file', file),
  printDocx: (id) => ipcRenderer.invoke('cortex:print-docx', id),
  hasApiKey: () => ipcRenderer.invoke('cortex:has-api-key'),
  setApiKey: (key) => ipcRenderer.invoke('cortex:set-api-key', key),
  clearApiKey: () => ipcRenderer.invoke('cortex:clear-api-key'),
  openExternal: (url) => ipcRenderer.invoke('cortex:open-external', url),
  showWindow: () => ipcRenderer.invoke('cortex:show-window'), // a click on a reminder (public/app/reminders.js)
  setTheme: (choice) => ipcRenderer.invoke('cortex:set-theme', choice), // 'dark' | 'light' | 'system' (public/theme.js)
  // the icon near the clock, the start with Windows and the shortcut of the quick capture (lib/tray.js)
  tray: {
    state: () => ipcRenderer.invoke('cortex:tray-state'),
    set: (patch) => ipcRenderer.invoke('cortex:tray-set', patch),
  },
  // updates of the application (lib/updates.js): what the page shows comes ready from the main process
  updates: {
    state: () => ipcRenderer.invoke('cortex:updates-state'),
    check: () => ipcRenderer.invoke('cortex:updates-check'),
    download: () => ipcRenderer.invoke('cortex:updates-download'),
    install: () => ipcRenderer.invoke('cortex:updates-install'),
    later: () => ipcRenderer.invoke('cortex:updates-later'),
    setEnabled: (on) => ipcRenderer.invoke('cortex:updates-enable', Boolean(on)),
    onChange: (cb) => { ipcRenderer.on('cortex:updates', (_e, view) => cb(view)); },
  },
});
