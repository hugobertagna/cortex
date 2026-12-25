// Les cartes des opérations de la banque (lib/bank-box.js) : la liste, « Ajouter », « C'est la même », « Ignorer », le mail
// relié. Toutes refusées à l'assistant (X-Cortex-Chat → 403) : ce qu'il peut en lire passe par
// /api/assistant-money seulement. Permises à une session du mode serveur, comme /api/spending. La connexion à la banque est ailleurs (/api/bank).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { MAX_REFS } = require('../bank-box');

module.exports = async function bankCardsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, bankBox, spendUndo, tricountWrite, broadcast, send, readBody } = ctx;
  if (p !== '/api/bank-cards' && !p.startsWith('/api/bank-cards/')) return NEXT;
  const changed = () => { broadcast({ type: 'bank-cards' }); broadcast({ type: 'spending' }); }; // un mail d'achat a pu trouver son débit
  const ref = (b) => String(b.key || '').slice(0, 300);
  const refs = (b) => (Array.isArray(b.keys) ? b.keys.slice(0, MAX_REFS).map(String) : ref(b));
  try {
    if (p === '/api/bank-cards' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      return send(res, 200, { ...await bankBox.list({ fresh: q.get('fresh') === '1', all: q.get('all') === '1' }), tricount: await tricountWrite.places() });
    }
    if (p === '/api/bank-cards/mails' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      return send(res, 200, { mails: await bankBox.mailChoices(String(q.get('key') || '')) });
    }
    if (p === '/api/bank-cards/incomes' && m === 'GET') {
      // « On t'a déjà remboursé ? » : les rentrées autour de cette dépense, et ce que chacune est déjà
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      return send(res, 200, { incomes: await bankBox.incomes(String(q.get('key') || '')) });
    }
    if (p === '/api/bank-cards/share' && m === 'POST') {
      // sa part = payé − reçu : le calcul seulement, rien n'est écrit
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 16 * 1024);
      return send(res, 200, await bankBox.share(ref(b), b.received || {}));
    }
    if (p === '/api/bank-cards/send' && m === 'POST') {
      // « Ajouter à Mes Dépenses » : le clic de l'utilisateur sur la carte, jamais un outil du modèle
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 16 * 1024);
      const r = spendUndo.keep('bank', ref(b), await bankBox.send(ref(b), b));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 4 * 1024);
      const r = await bankBox.same(ref(b), b.remoteId);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/ignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 128 * 1024);
      const r = await bankBox.ignore(refs(b), b.why);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/category' && m === 'POST') {
      // la catégorie changée sur sa ligne : retenue pour l'ajout, rien ne part
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 4 * 1024);
      const r = await bankBox.setCategory(ref(b), String(b.category || '').slice(0, 80));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/explain' && m === 'POST') {
      // « C'était quoi ? » : la phrase de l'utilisateur lue ici, jamais par Claude ; rien n'est écrit
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 4 * 1024);
      return send(res, 200, await bankBox.explain(ref(b), String(b.text || '').slice(0, 1000)));
    }
    if (p === '/api/bank-cards/who' && m === 'POST') {
      // « Oui, c'est bien Ana », ou « Non » : retenu pour ses prochains virements, rien ne part
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 4 * 1024);
      const r = await bankBox.confirmWho(ref(b), b.no === true);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/unignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const r = await bankBox.undoIgnore(refs(await readBody(req, 128 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/again' && m === 'POST') {
      // sa dépense a été supprimée dans Mes Dépenses : « La proposer de nouveau »
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const r = await bankBox.again(ref(await readBody(req, 4 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/mail' && m === 'POST') {
      // le mail de cette opération : choisi, changé ou retiré
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const b = await readBody(req, 16 * 1024);
      const r = await bankBox.setMail(ref(b), { key: b.mail == null ? null : String(b.mail), not: b.not });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/bank-cards/propose' && m === 'POST') {
      // un achat lu dans un mail, qui attend son débit : montré maintenant
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde les opérations de sa banque." });
      const r = await bankBox.propose(ref(await readBody(req, 4 * 1024)));
      changed();
      return send(res, 200, r);
    }
  } catch (e) { return send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.maybe ? { maybe: e.maybe } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.received ? { received: true } : {}), ...(e.done ? { done: true } : {}) }); }
  return NEXT;
};
