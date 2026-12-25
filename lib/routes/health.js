// Le carnet de santé (lib/health.js) : GET /api/health -> { owner, items, needs } ; needs : ce qu'il faut dire à
// l'utilisateur, le plus grave d'abord (lib/needs.js). Lu par l'accueil, Aujourd'hui et la page « Santé » du PC et du
// téléphone (public/health-view.js) ; refusé à l'assistant (rien à y faire). Les lignes du serveur (OneDrive monté,
// relais du PC, mise à jour, disque) seulement pour le propriétaire de la VM (CORTEX_OWNER=1).
// POST /api/health/retry { id: 'backup' | 'sync' } : la sauvegarde ou la synchro des notes, refaite au clic de l'utilisateur.
// POST /api/health/tidy : les anciennes copies de conflit des fichiers de Cortex, rangées dans la corbeille au clic de
// l'utilisateur (lib/internal-copies.js).
'use strict';
const health = require('../health');
const { needsOf, dressed } = require('../needs');
const aiClaude = require('../ai-claude');
const ai = require('../ai');
const machine = require('../machine');
const { findCopies, tidyCopies } = require('../internal-copies');

const hostnames = (dir) => Object.values(machine.readMachines(dir)).map((x) => x.hostname);
let tidying = false; // un rangement à la fois

const isOwner = () => process.env.CORTEX_OWNER === '1';

// ce que savent déjà les modules, réuni pour health.evaluate
async function collect(shared, { owner = isOwner(), now = Date.now() } = {}) {
  const { accounts, onedrive, odMount, backup, masterKey, VAULT_DIR } = shared;
  const inputs = { owner, accounts: accounts.list() };
  if (shared.mesDepenses) inputs.money = shared.mesDepenses.status();
  if (onedrive) inputs.sync = onedrive.status();
  try { inputs.copies = findCopies(VAULT_DIR, hostnames(VAULT_DIR)).length; } catch { /* pas de ligne */ }
  if (backup) inputs.backup = backup.status();
  try { inputs.claude = { ...(await aiClaude.status()), api: ai.isConfigured() }; } catch { /* pas de ligne */ }
  if (owner) {
    if (odMount) inputs.mount = { ...odMount.status(), locked: Boolean(masterKey && !masterKey.unlocked), uptime: process.uptime() * 1000 };
    inputs.relays = health.readRelays();
    if (shared.relay) { inputs.pcs = shared.relay.pcs(); inputs.unsent = shared.relay.unsent(now); }
    if (shared.bankDoor) inputs.bank = await shared.bankDoor.status();
    inputs.update = health.readUpdate();
    inputs.disk = await health.diskOf(VAULT_DIR);
  }
  return health.evaluate(inputs, now);
}

async function healthRoutes(ctx) {
  const { req, res, p, m, NEXT, send, readBody } = ctx;
  if (p === '/api/health' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde la santé de Cortex." });
    const owner = isOwner();
    const items = await collect(ctx, { owner });
    const { alerts } = ctx; // seul un serveur en tient une : ailleurs, tout est dit tout de suite
    return send(res, 200, { owner, items: items.map(dressed), needs: needsOf(items, alerts ? (i) => alerts.lasts(i) : undefined) });
  }
  if (p === '/api/health/retry' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur relance la sauvegarde." });
    const { id } = await readBody(req, 1000);
    if (id === 'backup' && ctx.backup) {
      const r = ctx.backup.run();
      return r.error ? send(res, 500, { error: r.error }) : r.skipped ? send(res, 409, { error: 'Cortex est verrouillé : tape ton mot de passe, puis réessaie.' }) : send(res, 200, { ok: true });
    }
    // plusieurs minutes parfois : l'événement « onedrive » dit la fin
    if (id === 'sync' && ctx.onedrive) { ctx.onedrive.runOnce().catch(() => {}); return send(res, 200, { ok: true, started: true }); }
    return send(res, 404, { error: 'Rien à relancer ici.' });
  }
  if (p === '/api/health/tidy' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur range les anciennes copies." });
    // pas sous les pieds de rclone, qui compare les deux dossiers
    if (tidying || ctx.onedrive?.status().running) return send(res, 409, { error: 'La synchro des notes est en cours : réessaie dans une minute.' });
    tidying = true;
    try { return send(res, 200, await tidyCopies(ctx.vault, hostnames(ctx.VAULT_DIR))); } finally { tidying = false; }
  }
  return NEXT;
}

module.exports = healthRoutes;
module.exports.collect = collect;
