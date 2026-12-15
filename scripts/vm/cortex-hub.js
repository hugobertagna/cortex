#!/usr/bin/env node
// L'aiguillage entre les Cortex des personnes de ce serveur (lib/hub.js), sur le port que Tailscale sert.
// /etc/cortex/hub.json : { "users": { "<nom>": { "port": 4750, "label": "Mathéo" } } }, relu à chaque visite.
'use strict';
const fs = require('fs');
const { createHub } = require('../../lib/hub');
const FILE = process.env.CORTEX_HUB_CONFIG || '/etc/cortex/hub.json';
const PORT = Number(process.env.CORTEX_HUB_PORT) || 4747;
let cache = { at: 0, cfg: { users: {} } };
const config = () => {
  if (Date.now() - cache.at > 5000) {
    try { cache = { at: Date.now(), cfg: JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { console.error('hub.json :', e.message); cache.at = Date.now(); }
  }
  return cache.cfg;
};
createHub({ config }).listen(PORT, '127.0.0.1', () => console.log(`aiguillage Cortex sur 127.0.0.1:${PORT}`));
