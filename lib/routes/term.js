// The integrated terminal (lib/term.js). Never from another device: the gate of server.js refuses /api/term/
// to a remote request before any route is asked.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const fs = require('fs');
const path = require('path');
const aiClaude = require('../ai-claude');
const term = require('../term');

module.exports = async function termRoutes(ctx) {
  const { req, res, p, q, m, NEXT, VAULT_DIR, vault, send, readBody } = ctx;
  // ---------- integrated terminal ----------
  if (p === '/api/term/start' && m === 'POST') {
    // trust: absent = warn first when the folder holds files Claude Code obeys; 'open' = start there all the same
    // (the user clicked « Ouvrir quand même »); 'neutral' = an empty folder of Cortex's own instead
    const { folder, cols, rows, trust } = await readBody(req);
    // map a vault folder id ("@Cours/Reseau", "Journal", "~") to its real folder on disk
    let cwd = VAULT_DIR;
    let top = VAULT_DIR; // where the search for Claude Code's files stops: the notes folder, or the branched folder
    if (folder && folder !== '~') {
      const head = String(folder).split('/')[0];
      const mnt = vault.mounts.find((x) => x.name === head);
      const base = mnt ? mnt.path : VAULT_DIR;
      const rest = mnt ? String(folder).slice(head.length + 1) : String(folder);
      const full = path.resolve(base, rest);
      if ((full === base || full.startsWith(base + path.sep)) && fs.existsSync(full) && fs.statSync(full).isDirectory()) { cwd = full; top = base; }
    }
    if (trust === 'neutral') cwd = term.neutralDir();
    else if (trust !== 'open') {
      const files = term.claudeFiles(cwd, top);
      if (files.length) return send(res, 200, { warn: true, files, cwd });
    }
    try {
      const r = term.start({ cwd, cols, rows, env: aiClaude.termEnv() });
      return send(res, 200, { ...r, cwd });
    } catch (e) { return send(res, 500, { error: e.message }); }
  }
  if (p === '/api/term/stream') return term.attach(q.get('id'), q.get('token'), req, res);
  if (p === '/api/term/input' && m === 'POST') {
    const { id, data } = await readBody(req, 1024 * 1024);
    try { term.input(id, data); return send(res, 200, { ok: true }); } catch (e) { return send(res, 410, { error: e.message }); }
  }
  if (p === '/api/term/resize' && m === 'POST') { const { id, cols, rows } = await readBody(req); term.resize(id, cols, rows); return send(res, 200, { ok: true }); }
  if (p === '/api/term/kill' && m === 'POST') { const { id } = await readBody(req); term.kill(id); return send(res, 200, { ok: true }); }
  return NEXT;
};
