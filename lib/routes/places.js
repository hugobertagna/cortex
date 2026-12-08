// « Dossiers branchés »: the folders plugged into the folder of notes (.cortex.json), what this PC can plug
// (lib/places.js: disks, OneDrive, Google Drive, folders picked), and the themes rebuilt on demand (lib/hubs.js).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const path = require('path');
const { generateHubs } = require('../hubs');
const places = require('../places');
const machine = require('../machine');
const { mountRefusal } = require('../mount-guard'); // Cortex's data and the PC's secrets are never branched

module.exports = async function placesRoutes(ctx) {
  const { req, res, p, q, m, NEXT, VAULT_DIR, vault, broadcast, listMounts, addMount, removeMount, machineName, send, readBody } = ctx;
  if (p === '/api/mounts' && m === 'GET') return send(res, 200, listMounts());
  // "Mes volumes": what can be plugged in, and how it relates to the current sources
  const relate = (dir) => {
    const lc = (x) => path.resolve(x).toLowerCase();
    const d = lc(dir);
    const ms = vault.mounts.map((x) => ({ name: x.name, label: x.label, p: lc(x.path) }));
    const within = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
    const self = ms.find((x) => x.p === d);
    const parent = ms.find((x) => x.p !== d && within(d, x.p));
    const inner = ms.filter((x) => x.p !== d && within(x.p, d)).map((x) => x.label || x.name.replace(/^@/, ''));
    return { mounted: self ? self.name : null, includedIn: parent ? (parent.label || parent.name.replace(/^@/, '')) : null, contains: inner, hasVault: within(lc(VAULT_DIR), d) };
  };
  if (p === '/api/places' && m === 'GET') {
    const list = await places.detectPlaces({ fresh: q.get('fresh') === '1' });
    const known = new Set(list.map((x) => path.resolve(x.path).toLowerCase()));
    // sources picked in sub-folders also show, under "Dossiers choisis"
    const picked = vault.mounts.filter((x) => !known.has(x.path.toLowerCase())).map((x) => ({ kind: 'picked', path: x.path, label: x.label || x.name.replace(/^@/, ''), detail: machine.describeAt(x) }));
    // sources saved by another PC, or in a cloud drive this PC does not have
    const away = (vault.away || []).map((x) => ({ kind: 'away', name: x.name, path: null, label: x.label || x.name.replace(/^@/, ''), status: x.status, machine: x.machine ? machineName(x.machine) : null, detail: x.at ? machine.describeAt(x) : x.where }));
    return send(res, 200, [...[...list, ...picked].map((x) => ({ ...x, ...relate(x.path), stats: vault.mountStats?.[relate(x.path).mounted] || null })), ...away]);
  }
  // the sub-folders of a place of this PC: only under what « Dossiers branchés » shows (its places, the folders
  // already plugged), never a network address (\\serveur, //serveur: Windows would send this account's identity there)
  if (p === '/api/places/children' && m === 'GET') {
    const dir = String(q.get('path') || '');
    if (!dir || /^[\\/]{2}/.test(dir)) return send(res, 400, { error: 'Dossier hors des emplacements de ce PC.' });
    const roots = [...(await places.detectPlaces()).map((x) => x.path), ...vault.mounts.map((x) => x.path)];
    if (!roots.some((r) => machine.within(path.resolve(dir), path.resolve(r)))) return send(res, 400, { error: 'Dossier hors des emplacements de ce PC.' });
    try { return send(res, 200, places.children(dir).map((c) => ({ ...c, ...relate(c.path) }))); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/mounts' && m === 'POST') {
    const { path: dir, name, label } = await readBody(req);
    const refused = mountRefusal(dir);
    if (refused) return send(res, 400, { error: refused });
    try { return send(res, 200, { ok: true, ...addMount(dir, name, label) }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/mounts' && m === 'DELETE') {
    try { removeMount(q.get('name')); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/hubs' && m === 'POST') {
    vault.loadConfig();
    vault.scan();
    const r = generateHubs(vault);
    vault.exportBrain();
    broadcast({ type: 'change', ids: [] });
    return send(res, 200, { ok: true, ...r });
  }
  return NEXT;
};
