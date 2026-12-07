// Bridge of the quick capture window (public/capture.html) only: close it, say what was saved, hear when it opens.
// Nothing else of the application: the page writes through the routes of the page itself (/api/tasks, /api/capture).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cortexCapture', {
  close: () => ipcRenderer.invoke('cortex:capture-close'),
  done: (message) => ipcRenderer.invoke('cortex:capture-done', String(message || '').slice(0, 300)),
  onOpen: (cb) => { ipcRenderer.on('cortex:capture-open', (_e, info) => cb(info || {})); },
});
