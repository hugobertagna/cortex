// Le carnet de santé (lib/health.js) : GET /api/health -> { items, owner }. Lu par la page « Santé » du PC et du
// téléphone (public/health-view.js) ; refusé à l'assistant (rien à y faire). Les lignes du serveur (OneDrive monté,
// relais du PC, mise à jour, disque) seulement pour le propriétaire de la VM (CORTEX_OWNER=1).
'use strict';
const health = require('../health');
const aiClaude = require('../ai-claude');
const ai = require('../ai');

const isOwner = () => process.env.CORTEX_OWNER === '1';

// ce que savent déjà les modules, réuni pour health.evaluate
async function collect(shared, { owner = isOwner(), now = Date.now() } = {}) {
  const { accounts, onedrive, odMount, backup, masterKey, VAULT_DIR } = shared;
  const inputs = { owner, accounts: accounts.list() };
  if (onedrive) inputs.sync = onedrive.status();
  if (backup) inputs.backup = backup.status();
  try { inputs.claude = { ...(await aiClaude.status()), api: ai.isConfigured() }; } catch { /* pas de ligne */ }
  if (owner) {
    if (odMount) inputs.mount = { ...odMount.status(), locked: Boolean(masterKey && !masterKey.unlocked), uptime: process.uptime() * 1000 };
    inputs.relays = health.readRelays();
    if (shared.relay) { inputs.pcs = shared.relay.pcs(); inputs.unsent = shared.relay.unsent(now); }
    inputs.update = health.readUpdate();
    inputs.disk = await health.diskOf(VAULT_DIR);
  }
  return health.evaluate(inputs, now);
}

async function healthRoutes(ctx) {
  const { req, res, p, m, NEXT, send } = ctx;
  if (p === '/api/health' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde la santé de Cortex." });
    const owner = isOwner();
    return send(res, 200, { owner, items: await collect(ctx, { owner }) });
  }
  return NEXT;
}

module.exports = healthRoutes;
module.exports.collect = collect;
