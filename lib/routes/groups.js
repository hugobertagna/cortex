// Les groupes de l'écran Argent (lib/groups.js) : un projet partagé, à travers les tricounts, la banque et les lignes notées à la
// main. Toutes refusées à l'assistant (X-Cortex-Chat → 403) ; permises à une session du mode serveur, comme /api/spending.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function groupsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, groups, tricount, broadcast, send, readBody } = ctx;
  if (p !== '/api/groups' && !p.startsWith('/api/groups/')) return NEXT;
  const changed = (...more) => { for (const type of ['groups', ...more]) broadcast({ type }); };
  const body = async () => { const b = await readBody(req, 64 * 1024); return b && typeof b === 'object' ? b : {}; };
  try {
    if (p === '/api/groups' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      // chaque tricount relu une fois par jour au plus, sans faire attendre l'écran
      tricount.refreshDue().then((n) => { if (n) changed('tricount'); }, () => {});
      return send(res, 200, await groups.list());
    }
    if (p === '/api/groups/one' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      return send(res, 200, await groups.one(q.get('id')));
    }
    if (p === '/api/groups/lines' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      return send(res, 200, await groups.lines(q.get('id'), q.get('list')));
    }
    if (p === '/api/groups/debits' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      return send(res, 200, await groups.debits({ q: q.get('q') || '', id: q.get('id') || null }));
    }
    if (p === '/api/groups/transfers' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      return send(res, 200, await groups.ties());
    }
    if (p === '/api/groups/transfers' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const r = await groups.tied(await body());
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/new' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const r = await groups.create(await body());
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/dismiss' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const r = await groups.dismiss((await body()).idea);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/save' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.save(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/note' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.note(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/lines' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.pick(b.id, String(b.list || ''), { all: b.all === true, keys: Array.isArray(b.keys) ? b.keys.slice(0, 5000) : [] });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/link' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.link(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/settled' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.settle(b.id, { who: String(b.who || ''), cost: b.cost ? String(b.cost) : undefined, on: b.on !== false });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/answer' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.answer(b.id, b.ask, b.choice);
      changed('tricount'); // un remboursement reconnu : sa carte n'attend plus dans « À valider »
      return send(res, 200, r);
    }
    if (p === '/api/groups/drop' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const b = await body();
      const r = await groups.drop(b.id, b.line);
      changed('tricount');
      return send(res, 200, r);
    }
    if (p === '/api/groups/send' && m === 'POST') {
      // « Ajouter ma part à mes dépenses » : le clic de l'utilisateur, un paiement à la fois
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await body();
      const r = await groups.send(b.id, b).finally(() => changed('spending', 'bank-cards', 'tricount'));
      return send(res, 200, r);
    }
    if (p === '/api/groups/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await body();
      const r = await groups.same(b.id, b.key, b.expense);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/remove' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const r = await groups.remove((await body()).id);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/groups/undo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et règle ses groupes." });
      const r = await groups.undo((await body()).id);
      changed('tricount');
      return send(res, 200, r);
    }
  } catch (e) { return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.maybe ? { maybe: e.maybe } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.done ? { done: true } : {}) }); }
  return NEXT;
};
