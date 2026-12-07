// The thread where the text of a PDF is read (lib/pdf.js starts it, one file at a time): pdf.js decompresses whatever a
// PDF holds, and a PDF of a few MB can hold gigabytes (a « PDF bomb »). Here, the server's own thread stays free, and
// lib/pdf.js ends this thread when it takes too much memory or too long.
// Messages: { id, file } -> { id, result: { pages, numPages } } or { id, error }
'use strict';
const { parentPort } = require('worker_threads');
const { extractPagesHere } = require('./pdf');

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg.file !== 'string') return;
  try {
    parentPort.postMessage({ id: msg.id, result: await extractPagesHere(msg.file) });
  } catch (e) {
    parentPort.postMessage({ id: msg.id, error: String(e?.message || e) });
  }
});
