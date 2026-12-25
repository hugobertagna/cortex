// The Mails screen (docs/refonte/API.md): the list, a reply the user writes, its text written by the assistant when the
// user asks, one mail tidied; and what waits for a yes. The assistant may read the list, nothing else here: it goes
// through its cards (lib/routes/actions.js).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const actionsLib = require('../actions');
const ai = require('../ai');
const aiClaude = require('../ai-claude');
const { mailList } = require('../mail-list');
const { draftText, MAX_ASK } = require('../draft-text');
const { pending } = require('../pending');
const { ID } = require('../once');

const DRAFT_MS = 120e3;
const running = new Set(); // 'reply <mail>', 'draft <mail>': one at a time
const fail = (status, msg, more = {}) => Object.assign(new Error(msg), { status, ...more });
const GONE = 'Ce mail n\'est plus là : il a été supprimé ou déplacé.';

async function alone(key, msg, fn) {
  if (running.has(key)) throw fail(409, msg, { busy: true });
  running.add(key);
  try { return await fn(); } finally { running.delete(key); }
}

module.exports = async function mailsRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, accounts, actions, once, tidyLater, mailRules, actionsLog, send, readBody, cloudOnly, broadcast } = ctx;
  const refuse = (e) => send(res, e.tooBig ? 413 : e.status || 400, {
    error: e.tooBig ? 'Texte trop long.' : e.message,
    ...Object.fromEntries(['busy', 'unknown', 'unsure', 'gone', 'retry', 'piece', 'mailFiles', 'mailNote'].filter((k) => e[k] !== undefined && e[k] !== false).map((k) => [k, e[k]])), ...(e.status && typeof e.code === 'string' ? { code: e.code } : {}),
  });
  const mailOf = (id) => {
    const it = vault.items.get(String(id || ''));
    if (!it || it.kind !== 'mail') throw fail(404, GONE, { gone: true });
    return it;
  };

  if (p === '/api/mails' && m === 'GET') {
    try {
      const list = accounts.list();
      const r = mailList(vault, list, {
        box: q.get('box') || '', folder: q.get('folder') || '', before: q.get('before') || '', limit: q.get('limit'), all: q.get('all') === '1',
        onlyInbox: new Set(list.filter((a) => a.type === 'gmail' && accounts.mailState(a.id).box === 'INBOX').map((a) => a.id)),
        hides: (id, all) => tidyLater.hides(id, all),
      });
      return send(res, 200, req.headers['x-cortex-chat'] ? r : { ...r, boxes: r.boxes.map((b) => ({ ...b, folders: mailRules.shown(b.id) })), undone: tidyLater.undone() });
    } catch (e) { return refuse(e); }
  }

  // the user's own reply: checked, sent and written down like the assistant's card (actionsLib.deliver).
  // forward: true, the mail sent on to someone else, with those of its attachments named in mailFiles ([{ n, name }])
  if (p === '/api/mail/reply' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant prépare un mail sur une carte (prepare_action) : c'est l'utilisateur qui l'envoie." });
    try {
      const b = await readBody(req, 256 * 1024);
      const id = String(b.id || '');
      const draft = b.draft === true;
      const text = String(b.body || '');
      const forward = b.forward === true;
      const prepare = () => {
        mailOf(id);
        // a page that does not say which attachments: never a mail gone without them in silence
        if (forward ? b.check !== true && !Array.isArray(b.mailFiles) : b.mailFiles !== undefined) throw fail(400, 'Demande incomplète : recharge la page, puis réessaie.');
        if (forward && b.check !== true && ![].concat(b.to || []).join('').trim()) throw fail(400, 'Il manque le destinataire du transfert.');
        if (text.length > actionsLib.MAX_BODY) throw fail(400, 'Texte trop long : 20 000 caractères au plus.');
        return actionsLib.resolveMail({ type: 'mail', reply_to: id, to: b.to, cc: b.cc, subject: b.subject, body: b.check === true ? text.trim() || '…' : text, reply_all: b.all === true, attachments: b.files },
          { vault, accounts: accounts.agendas(), cloudOnly }, { forward: forward ? [].concat(b.mailFiles || []).slice(0, 100) : null });
      };
      const said = (c) => ({ from: c.from, to: c.to, cc: c.cc, subject: c.subject });
      if (b.check === true) {
        // a forward: every attachment of the mail, even when what is ticked cannot leave
        const it = forward ? mailOf(id) : null;
        const more = it ? { mailFiles: it.mail.att.map(({ name, type, size }, n) => ({ n, name, type, size })), mailNote: accounts.forwardNote(it) } : {};
        const c = await prepare().catch((e) => { throw Object.assign(e, more); });
        return send(res, 200, { ok: true, ...said(c), files: c.files, unknown: c.unknown, ...more });
      }
      if (!ID.test(String(b.once || ''))) throw fail(400, 'Demande incomplète : recharge la page, puis réessaie.');
      const out = await alone('reply ' + id, 'Une réponse à ce mail est déjà en train de partir.', () => once.send(`${p}${draft ? ' brouillon' : ''}`, b.once, async () => {
        const c = await prepare();
        const r = await actionsLib.deliver(c, { vault, accounts, actions, sending: !draft, known: b.known === true });
        actionsLog({ what: draft ? `brouillon (${forward ? 'transfert' : 'réponse'})` : forward ? 'mail transféré' : 'réponse envoyée', ...said(c), files: [...c.files, ...(c.mailFiles || [])].map((f) => f.name) });
        if (!draft) broadcast({ type: 'actions', chatId: '', actions: [] }); // the assistant's card for this same mail is over
        return { ok: true, sent: !draft, draft, queued: Boolean(r.queued), ...said(c), box: r.box || null };
      }));
      return send(res, 200, out);
    } catch (e) { return refuse(e); }
  }

  if (p === '/api/mail/draft-text' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur fait rédiger une réponse." });
    try {
      const b = await readBody(req, 128 * 1024);
      const it = mailOf(b.id);
      const ask = String(b.ask || '').trim();
      if (!ask) throw fail(400, 'Dis à l\'assistant quoi écrire.');
      if (ask.length > MAX_ASK) throw fail(400, 'Demande trop longue : 2 000 caractères au plus.');
      const text = String(b.body || '');
      if (text.length > actionsLib.MAX_BODY) throw fail(400, 'Texte trop long : 20 000 caractères au plus.');
      return await alone('draft ' + it.id, 'L\'assistant écrit déjà une réponse à ce mail.', async () => {
        const stop = new AbortController();
        res.on('close', () => { if (!res.writableEnded) stop.abort(); }); // the page left: the assistant stops too
        const complete = (await aiClaude.status()).loggedIn ? aiClaude.complete : ai.isConfigured() ? ai.complete : null;
        if (!complete) throw fail(400, 'Aucun assistant n\'est branché : connecte-toi dans ses réglages.', { code: 'no-ai' });
        let late = false;
        const timer = setTimeout(() => { late = true; stop.abort(); }, DRAFT_MS);
        try {
          return send(res, 200, { text: await draftText(vault, it, { ask, body: text, signal: stop.signal, complete }) });
        } catch (e) {
          throw late ? fail(502, 'L\'assistant met trop de temps à répondre : réessaie.', { retry: true }) : fail(502, e.message, { retry: e.retry });
        } finally { clearTimeout(timer); }
      });
    } catch (e) { return res.destroyed ? undefined : refuse(e); }
  }

  // one mail read, archived or moved to the trash of its mailbox (never deleted for good). later: true, its mailbox is
  // busy: done when it is free, even if the page has left (lib/tidy-later.js)
  if (p === '/api/mail/tidy' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose un rangement sur une carte (prepare_action) : c'est l'utilisateur qui valide." });
    try {
      const b = await readBody(req, 8 * 1024);
      const { op, mails: [id] } = actionsLib.cleanAction({ type: 'mail_tidy', op: String(b.op), mails: [String(b.id || '')] });
      const it = mailOf(id);
      const { done, later } = await tidyLater.ask(it, op);
      if (!done && !later) throw fail(404, GONE, { gone: true });
      return send(res, 200, { ok: true, op, ...(later ? { later } : {}) });
    } catch (e) { return refuse(e); }
  }
  // « Pas archivé » shown by a page: not said again
  if (p === '/api/mail/tidy/seen' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ce qui n'a pas été rangé." });
    try {
      tidyLater.seen(String((await readBody(req, 8 * 1024)).id || ''));
      return send(res, 200, { ok: true });
    } catch (e) { return refuse(e); }
  }

  // « Range les mails de GitHub à part » (lib/mail-rules.js): the rules and the one card, what an open mail would give, and
  // the user's gestures. A rule lasts: only the user makes one, stops it or gives everything back
  if (p === '/api/mail/rules' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde le rangement de ses mails." });
    return send(res, 200, { rules: mailRules.view(), card: mailRules.card() });
  }
  if (p === '/api/mail/rules/for' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur range les mails d'un expéditeur." });
    try { return send(res, 200, mailRules.forMail(mailOf(q.get('id')))); } catch (e) { return refuse(e); }
  }
  if (p === '/api/mail/rules' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne crée pas de règle pour les mails : c'est l'utilisateur qui la demande." });
    try {
      const b = await readBody(req, 16 * 1024);
      return send(res, 200, { ok: true, rule: mailRules.create({ box: b.box, domains: b.domains, folder: b.folder }) });
    } catch (e) { return refuse(e); }
  }
  if (p === '/api/mail/rules/ignore' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur répond à cette carte." });
    try {
      const b = await readBody(req, 16 * 1024);
      mailRules.ignore({ box: String(b.box || ''), domains: b.domains });
      return send(res, 200, { ok: true });
    } catch (e) { return refuse(e); }
  }
  if (p === '/api/mail/rules/change' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant ne change pas les règles des mails." });
    try {
      const b = await readBody(req, 8 * 1024);
      if (!['stop', 'start', 'undo'].includes(b.op)) throw fail(400, 'Demande incomplète : recharge la page, puis réessaie.');
      return send(res, 200, { ok: true, rule: mailRules.change(String(b.id || ''), b.op) });
    } catch (e) { return refuse(e); }
  }

  if (p === '/api/pending' && m === 'GET') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur regarde ce qui attend sa réponse." });
    return send(res, 200, await pending(ctx, { cards: q.get('cards') === '1' }));
  }
  return NEXT;
};
