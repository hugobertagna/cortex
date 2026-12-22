// Bridge of the « Copies de ce PC » window (public/relay.html) only: what this PC can copy, the user's choice, close.
// Nothing else of the application, and never the relay token: the main process keeps it.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cortexRelay', {
  state: () => ipcRenderer.invoke('cortex:relay-state'),
  save: (choice) => ipcRenderer.invoke('cortex:relay-save', choice),
  refuse: () => ipcRenderer.invoke('cortex:relay-refuse'),
  close: () => ipcRenderer.invoke('cortex:relay-close'),
});
