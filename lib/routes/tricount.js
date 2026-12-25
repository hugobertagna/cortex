// Tricount (lib/tricount.js) : les liens collés dans Comptes, leurs dépenses en cartes pour Mes Dépenses
// (lib/tricount-cards.js), et une dépense ajoutée à un tricount ou annulée, au clic (lib/tricount-write.js). Toutes refusées à l'assistant (X-Cortex-Chat → 403) ; permises à une session du
// mode serveur, comme /api/spending. Le lien n'est jamais renvoyé.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function tricountRoutes(ctx) {
  const { req, res, p, q, m, NEXT, tricount, tricountCards, tricountWrite, tricountAuto, spendUndo, money, broadcast, send, readBody } = ctx;
  if (p !== '/api/tricount' && !p.startsWith('/api/tricount/')) return NEXT;
  const changed = () => broadcast({ type: 'tricount' });
  try {
    if (p === '/api/tricount' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ses tricounts." });
      // l'accueil ouvert : chaque tricount relu une fois par jour au plus, sans faire attendre la page
      tricount.refreshDue().then((n) => { if (n) changed(); }, () => {});
      const [list, due, auto] = await Promise.all([tricountCards.list({ fresh: q.get('fresh') === '1', all: q.get('all') === '1' }), tricountWrite.due(), tricountAuto.view()]);
      return send(res, 200, { ...list, due, auto });
    }
    if (p === '/api/tricount/write' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur écrit dans ses tricounts." });
      return send(res, 200, await tricountWrite.form(String(q.get('from') || '')));
    }
    if (p === '/api/tricount/write' && m === 'POST') {
      // « Ajouter au Tricount » : un clic, une ligne ; jamais un outil du modèle, jamais en lot
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur écrit dans ses tricounts." });
      const r = await tricountWrite.add(await readBody(req, 64 * 1024)).finally(changed);
      return send(res, 200, { ...r, auto: await tricountAuto.offer(r.uuid) });
    }
    if (p === '/api/tricount/write/undo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur écrit dans ses tricounts." });
      return send(res, 200, await tricountWrite.undo((await readBody(req, 4 * 1024)).uuid).finally(changed));
    }
    if (p === '/api/tricount/auto' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle ses ajouts automatiques." });
      return send(res, 200, await tricountAuto.preview(q.get('key')));
    }
    if (p === '/api/tricount/auto' && m === 'POST') {
      // « L'ajouter tout seul chaque mois » : allumé après avoir vu ce qui sera écrit (`seen`), ou arrêté
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur règle ses ajouts automatiques." });
      const b = await readBody(req, 64 * 1024);
      return send(res, 200, await (b.on === true ? tricountAuto.enable(b.key, b.seen) : tricountAuto.disable(b.key)).finally(changed));
    }
    if (p === '/api/tricount/skip' && m === 'POST') {
      // « À noter dans Tricount » : ignorée pour ce mois, ou remise
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur écrit dans ses tricounts." });
      const b = await readBody(req, 4 * 1024);
      const r = await tricountWrite.skip(b.key, b.back === true);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/add' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const r = await tricount.add((await readBody(req, 16 * 1024)).link, { click: true });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/me' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const b = await readBody(req, 4 * 1024);
      const r = tricount.choose(String(b.id || ''), String(b.member || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/refresh' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait relire un tricount." });
      const r = await tricount.refresh(String((await readBody(req, 4 * 1024)).id || ''), { click: true }).finally(changed);
      return send(res, 200, r);
    }
    if (p === '/api/tricount/remove' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche un tricount." });
      const b = await readBody(req, 4 * 1024);
      const r = b.all === true ? tricount.forget() : tricount.remove(String(b.id || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/send' && m === 'POST') {
      // « Ajouter à Mes Dépenses » : le clic de l'utilisateur sur la carte, jamais un outil du modèle
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = spendUndo.keep('tricount', String(b.key || ''), await tricountCards.send(String(b.key || ''), b));
      changed();
      broadcast({ type: 'spending' }); // une carte de mail lui ressemble peut-être
      return send(res, 200, r);
    }
    if (p === '/api/tricount/part' && m === 'POST') {
      // « Quand un ami paie, ma part compte » : quand je rembourse, ou tout de suite
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit quand compter sa part." });
      const b = await readBody(req, 1024);
      const r = b.ask === undefined ? tricountCards.setPart(b.when) : tricountCards.setAsk(b.ask); // ask : demander aussi pour une part réglée sans virement
      changed();
      broadcast({ type: 'groups' });
      broadcast({ type: 'bank-cards' }); // la carte d'un virement à un ami change de conseil
      return send(res, 200, r);
    }
    if (p === '/api/tricount/lost' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit quand compter sa part." });
      // une part réglée sans virement : `add` l'ajoute à Mes Dépenses, sinon « Ne pas la compter »
      const b = await readBody(req, 16 * 1024);
      const r = await tricountCards.lost(String(b.id || ''), Number(b.amount), b.add && typeof b.add === 'object' ? b.add : null);
      changed();
      if (b.add) broadcast({ type: 'spending' });
      return send(res, 200, r);
    }
    if (p === '/api/tricount/ignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = tricountCards.ignore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/unignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = tricountCards.undoIgnore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 4 * 1024);
      const r = await tricountCards.same(String(b.key || ''), b.remoteId);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/unsame' && m === 'POST') {
      // « Ce n'est pas la même » : le lien se défait, rien n'est écrit dans Mes Dépenses
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const r = await tricountCards.unsame(String((await readBody(req, 4 * 1024)).key || ''));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/tricount/share' && m === 'POST') {
      // « Corriger ma part » d'une dépense comptée au prix entier, ou la laisser ainsi (keep)
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur change ses dépenses." });
      const b = await readBody(req, 4 * 1024);
      const key = String(b.key || '');
      const r = b.keep === true ? tricountCards.keepWhole(key) : await tricountCards.fix(key, String(b.rev || ''), money);
      changed();
      broadcast({ type: 'spending' });
      return send(res, 200, r);
    }
    if (p === '/api/tricount/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 4 * 1024);
      const r = tricountCards.seen(String(b.key || ''));
      changed();
      return send(res, 200, r);
    }
  } catch (e) { return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(typeof e.code === 'string' ? { code: e.code } : {}), ...(e.maybe ? { maybe: e.maybe } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.done ? { done: true } : {}) }); }
  return NEXT;
};
