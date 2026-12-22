// Bridge of the quick capture window (public/capture.html) only: close it, say what was saved, hear when it opens.
// Nothing else of the application. save: the line written on the Cortex of the server when the main window is for it
// (lib/capture-app.js), else { here: true } and the page writes through its own routes (/api/tasks, /api/capture).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cortexCapture', {
  close: () => ipcRenderer.invoke('cortex:capture-close'),
  done: (message) => ipcRenderer.invoke('cortex:capture-done', String(message || '').slice(0, 300)),
  save: ({ mode, text, id }) => ipcRenderer.invoke('cortex:capture-save', { mode: String(mode), text: String(text), id: String(id) }),
  onOpen: (cb) => { ipcRenderer.on('cortex:capture-open', (_e, info) => cb(info || {})); },
});
