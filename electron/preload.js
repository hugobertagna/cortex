// Minimal bridge between the Cortex page and the desktop shell (native folder picker, vault switching).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cortexApp', {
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
});
