// A note written on the phone (lib/phone-note.js): its text changed, a new note, « Annuler ». The user's touch only:
// the assistant proposes a card, or writes by lib/direct-run.js (X-Cortex-Chat -> 403).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';

module.exports = async function phoneNoteRoutes(ctx) {
  const { req, res, p, m, NEXT, phoneNotes, once, send, readBody } = ctx;
  const answer = async (write) => {
    try { return send(res, 200, { ok: true, ...(await write(await readBody(req, 4 * 1024 * 1024))) }); } catch (e) {
      if (e.tooBig) return send(res, 413, { error: 'Ce texte est trop long pour le téléphone : continue sur le PC.' });
      if (e.conflict) return send(res, 409, { error: e.message, conflict: true, content: e.content, mtime: e.mtime });
      if (e.status) return send(res, e.status, { error: e.message });
      throw e;
    }
  };
  if (p === '/api/phone-note/edit' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne modifie pas une note par ici." });
    return answer((b) => phoneNotes.edit(b));
  }
  if (p === '/api/phone-note/new' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose une note sur une carte." });
    // once: the same note sent again after a lost answer is not made twice (lib/once.js)
    return answer((b) => once.run(p, b.once, async () => phoneNotes.create(b)));
  }
  if (p === '/api/phone-note/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule ce qu'il a écrit." });
    return answer(async (b) => phoneNotes.undo(b.undo));
  }
  return NEXT;
};
