// Several PCs on the same synced folder of notes: this PC and the others (lib/machine.js), and the OneDrive
// conflict copies of a note, merged by the user (lib/conflicts.js).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const machine = require('../machine');
const conflicts = require('../conflicts');

module.exports = async function machinesRoutes(ctx) {
  const { req, res, p, q, m, NEXT, VAULT_DIR, vault, broadcast, semantic, send, readBody } = ctx;
  // this PC and the others sharing the vault
  if (p === '/api/machines' && m === 'GET') {
    const me = machine.thisMachine();
    const all = machine.readMachines(VAULT_DIR);
    return send(res, 200, { me: { id: me.id, name: me.name, hostname: me.hostname }, machines: Object.values(all).map((x) => ({ id: x.id, name: x.name, hostname: x.hostname, lastSeen: x.lastSeen, me: x.id === me.id, files: x.catalogue?.count ?? null })) });
  }
  // OneDrive conflict copies of the vault's notes
  const hostnames = () => Object.values(machine.readMachines(VAULT_DIR)).map((x) => x.hostname);
  if (p === '/api/conflicts' && m === 'GET') return send(res, 200, conflicts.findConflicts(vault, hostnames()));
  if (p === '/api/conflicts/one' && m === 'GET') {
    const c = conflicts.findConflicts(vault, hostnames()).find((x) => x.id === q.get('id'));
    if (!c) return send(res, 404, { error: 'Conflit introuvable' });
    const a = vault.notes.get(c.original).content;
    const b = vault.notes.get(c.id).content;
    return send(res, 200, { ...c, originalContent: a, copyContent: b, draft: conflicts.mergeDraft(a, b) });
  }
  if (p === '/api/conflicts/resolve' && m === 'POST') {
    const body = await readBody(req);
    try {
      const r = conflicts.resolveConflict(vault, conflicts.findConflicts(vault, hostnames()), body);
      broadcast({ type: 'change', ids: [r.original, body.id] });
      semantic.notesChanged([r.original, body.id]);
      return send(res, 200, { ok: true, ...r });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/machines' && m === 'POST') {
    try { machine.renameMachine((await readBody(req)).name); machine.publishMachine(VAULT_DIR); return send(res, 200, { ok: true, me: machine.thisMachine() }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  return NEXT;
};
