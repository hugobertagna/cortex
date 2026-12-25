// Mes Dépenses (l'appli de budget de l'utilisateur) : sa clé (Réglages → Mes Dépenses, Tricount) et les dépenses trouvées dans les
// mails (lib/spending.js), envoyées au clic de l'utilisateur sur une carte, ou tapées à la main (« Ajouter une dépense »). Toutes refusées à l'assistant
// (X-Cortex-Chat → 403) : il ne lit ni n'envoie rien vers Mes Dépenses. Permises à une session du mode serveur
// (le téléphone, la page du serveur qui lit les mails).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { MAX_PHOTO } = require('../capture-photo');
const PHOTO_BODY = Math.ceil(MAX_PHOTO / 3) * 4 + 16 * 1024; // en base64 dans du JSON, comme /api/capture/photo

module.exports = async function spendingRoutes(ctx) {
  const { req, res, p, q, m, NEXT, spending, tricountWrite, spendUndo, spendBatch, spendLots, mesDepenses, bankBox, tricount, groups, broadcast, send, readBody } = ctx;
  if (p !== '/api/spending' && !p.startsWith('/api/spending/')) return NEXT;
  const fail = (e) => send(res, e.tooBig ? 413 : e.status || 500, { error: e.message, ...(e.maybe ? { maybe: e.maybe } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.done ? { done: true } : {}) });
  const changed = () => broadcast({ type: 'spending' });
  const key = (b) => String(b.key || '').slice(0, 300);
  try {
    if (p === '/api/spending/account' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      return send(res, 200, mesDepenses.status());
    }
    if (p === '/api/spending/account' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      const b = await readBody(req, 8 * 1024);
      const st = await mesDepenses.connect({ url: b.url, key: b.key });
      spending.rescan();
      changed();
      return send(res, 200, st);
    }
    if (p === '/api/spending/account' && m === 'DELETE') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur branche Mes Dépenses." });
      const st = mesDepenses.disconnect();
      changed();
      return send(res, 200, st);
    }
    // quelque chose est-il relié à Argent ? (public/money-linked.js) ; ce qui ne se lit pas compte comme relié : rien ne se cache sur un doute
    if (p === '/api/spending/linked' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur voit ce qui est relié à Argent." });
      if (mesDepenses.status().connected || tricount.status().lists.length) return send(res, 200, { linked: true });
      const [bank, group] = await Promise.all([bankBox.link().then((l) => l.connected || Boolean(l.shut), () => true), groups.any().catch(() => true)]);
      return send(res, 200, { linked: bank || group });
    }
    if (p === '/api/spending' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spending.list({ fresh: q.get('fresh') === '1', all: q.get('all') === '1' }));
    }
    if (p === '/api/spending/send' && m === 'POST') {
      // « Ajouter à Mes Dépenses » : le clic de l'utilisateur sur la carte, jamais un outil du modèle
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await spending.send(key(b), b).then((x) => spendUndo.keep('mail', key(b), x), (e) => {
        const undo = e.done && spendUndo.tokenOf('mail', key(b)); // partie au premier appui, dont la réponse s'est perdue
        if (!undo) throw e;
        return { ok: true, already: true, undo };
      });
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/undo' && m === 'POST') {
      // « Annuler » juste après « Ajouter », pour les trois sortes de cartes (lib/spend-undo.js) : cette dépense-là seulement
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      // sans jeton, la carte : la réponse de son ajout s'est perdue avant l'écran
      const b = await readBody(req, 4 * 1024);
      const r = await spendUndo.undo(b.undo || spendUndo.tokenOf(String(b.from || ''), String(b.key || '')));
      for (const type of ['spending', 'bank-cards', 'tricount']) broadcast({ type });
      return send(res, 200, r);
    }
    // « Envoyer plusieurs » (lib/spend-batch.js) : où en est l'envoi, le clic qui le lance, « Arrêter », « Vu »
    if (p === '/api/spending/batch' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, spendBatch.status());
    }
    if (p === '/api/spending/batch' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, spendBatch.start(await readBody(req, 1024 * 1024)));
    }
    if (p === '/api/spending/batch/stop' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, spendBatch.stop());
    }
    if (p === '/api/spending/batch/seen' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, spendBatch.seen());
    }
    // les lots (lib/spend-lots.js) : la liste, le clic sur un lot, « Annuler », « Arrêter », une paire à la fois
    if (p === '/api/spending/lots' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spendLots.view({ fresh: q.get('fresh') === '1' }));
    }
    if (p === '/api/spending/lots/apply' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spendLots.apply(await readBody(req, 1024 * 1024)));
    }
    if (p === '/api/spending/lots/undo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spendLots.undo(await readBody(req, 4 * 1024)));
    }
    if (p === '/api/spending/lots/stop' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, spendLots.stop());
    }
    if (p === '/api/spending/lots/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spendLots.same(await readBody(req, 4 * 1024)));
    }
    if (p === '/api/spending/lots/apart' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, await spendLots.apart((await readBody(req, 4 * 1024)).key));
    }
    // « Ajouter une dépense » : ce que la fenêtre propose, la dépense tapée, puis la photo de son ticket
    if (p === '/api/spending/form' && m === 'GET') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      return send(res, 200, { ...(await spending.form({ fresh: q.get('fresh') === '1' })), tricount: tricountWrite.on() }); // « Ajouter au Tricount » ensuite
    }
    if (p === '/api/spending/add' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await spending.add(b.id, b);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/photo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      let b;
      try { b = await readBody(req, PHOTO_BODY); } catch (e) {
        return send(res, e.tooBig ? 413 : 400, { error: e.tooBig ? `Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.` : 'La photo n\'est pas arrivée entière : réessaie.' });
      }
      if (typeof b.data !== 'string' || !b.data) return send(res, 400, { error: 'Aucune photo reçue.' });
      return send(res, 200, await spending.attach(b.id, Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64')));
    }
    if (p === '/api/spending/ignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = spending.ignore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : [key(b)]);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/unignore' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 64 * 1024);
      const r = spending.undoIgnore(Array.isArray(b.keys) ? b.keys.slice(0, 500).map(String) : key(b));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/same' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const b = await readBody(req, 16 * 1024);
      const r = await spending.same(key(b), b.remoteId);
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/unsame' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const r = spending.unsame(key(await readBody(req, 16 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/read' && m === 'POST') {
      // le montant de la facture PDF, lu dans la boîte mail : le clic de l'utilisateur
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      const r = await spending.readAmount(key(await readBody(req, 16 * 1024)));
      changed();
      return send(res, 200, r);
    }
    if (p === '/api/spending/rescan' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde et ajoute ses dépenses dans Mes Dépenses." });
      spending.rescan();
      return send(res, 200, await spending.list({ fresh: true }));
    }
  } catch (e) { return fail(e); }
  return NEXT;
};
