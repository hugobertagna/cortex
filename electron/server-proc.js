// Runs the Cortex server in an Electron utility process so the (slow) vault scan never
// freezes the window. Talks to the main process through process.parentPort.
'use strict';
const { startServer } = require('../server');

let srv = null;
// close what is open when this process leaves (exiting: the shells go with it, lib/term.js)
process.on('exit', () => { try { if (srv) srv.close({ exiting: true }); } catch { /* already closed */ } });
process.parentPort.on('message', async (e) => {
  const msg = e.data || {};
  if (msg.type !== 'start') return;
  try {
    srv = await startServer({ vaultDir: msg.vaultDir, port: msg.port || 4747, fallbackPort: true, log: () => {} });
    // token: the secret of this launch (lib/local-auth.js), set as the window's cookie by main.js
    process.parentPort.postMessage({ type: 'ready', url: srv.url, token: srv.token, notes: srv.vault.notes.size });
  } catch (err) {
    process.parentPort.postMessage({ type: 'error', message: err.stack || err.message });
  }
});
