// Flashcards (lib/flashcards.js): the decks, the cards of the day, the user's answer to one, written in its
// note (never by the assistant), a deck set aside or taken back; where a document stands for « Réviser ce
// document » (lib/review.js).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const flashLib = require('../flashcards');
const reviewLib = require('../review');

module.exports = async function flashcardsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, broadcast, send, readBody, today } = ctx;
  // ---------- flashcards (lib/flashcards.js): the decks, the cards of the day, the user's answer to one ----------
  if (p === '/api/flashcards' && m === 'GET') return send(res, 200, flashLib.due(vault, today()));
  if (p === '/api/flashcards/session' && m === 'GET') { // no deck: all of them; deck= (empty): the cards of #flashcards alone
    return send(res, 200, flashLib.session(vault, today(), q.has('deck') ? String(q.get('deck')).toLowerCase() : null));
  }
  // « Réviser ce document » (lib/review.js): where a document stands (text there, online only, to recognize first),
  // and the deck of its cards. Only reads what the vault knows: the phone may ask it too, nothing is downloaded
  if (p === '/api/flashcards/document' && m === 'GET') {
    try { return send(res, 200, await reviewLib.documentState(vault, q.get('id'), ctx.ocrQueue)); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  if (p === '/api/flashcards/review' && m === 'POST') {
    // the planning is written by the user's review only; the assistant prepares cards on a « Note » card
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur révise ses fiches : l'assistant en prépare sur une carte « Note »." });
    const b = await readBody(req, 8 * 1024);
    const n = vault.notes.get(String(b.note || ''));
    // a note with a textStatus waits for the user (online only, checked in the background); the others were read by
    // the vault itself (on a Google Drive disk too): only a placeholder attribute set since then keeps them away
    let online = Boolean(n?.textStatus);
    if (n && !online) {
      const cc = vault.cloudCheck();
      try { online = await (cc.isPlaceholder ? cc.isPlaceholder(vault.safePath(n.id)) : cc.isCloudOnly(vault.safePath(n.id))); } catch { online = true; }
    }
    if (online) return send(res, 409, { error: "Cette note est « en ligne uniquement » : ouvre-la d'abord pour qu'elle soit sur ce PC.", cloud: true });
    try { // a second click on the same card finds its planning changed: 409, never written twice
      const out = flashLib.review(vault, { note: b.note, key: b.key, grade: b.grade }, today());
      broadcast({ type: 'tasks' }); // the home pages count again
      return send(res, 200, { ok: true, ...out });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  // « Mettre de côté » / « Reprendre »: a deck no longer proposed (its key in .cortex.json, its notes untouched)
  if (p === '/api/flashcards/aside' && m === 'POST') {
    // the user's own choice of what they revise; allowed from the phone (their gesture, like a review)
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur met un paquet de côté ou le reprend." });
    const b = await readBody(req, 8 * 1024);
    if (typeof b.deck !== 'string' || typeof b.aside !== 'boolean') return send(res, 400, { error: 'Paquet attendu, mis de côté ou repris.' });
    try {
      flashLib.setAside(vault, b.deck, b.aside);
      broadcast({ type: 'tasks' }); // the home pages count again
      return send(res, 200, { ok: true, ...flashLib.due(vault, today()) });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return NEXT;
};
