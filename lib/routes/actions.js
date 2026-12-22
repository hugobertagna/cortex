// The actions the assistant prepares (lib/actions.js): it only proposes (/api/actions/propose, from the MCP
// server); a mail is sent, a mailbox tidied, an agenda or a note written by the other routes, called by the page
// on the user's click. Also the events the user writes himself from the home page (/api/calendar/event).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const crypto = require('crypto');
const actionsLib = require('../actions');
const tasksLib = require('../tasks');
const mailLib = require('../mail-actions');
const remindersLib = require('../reminders');

const UNDO_MS = 10 * 60e3; // « Annuler » of an appointment just added (the page offers it for a few seconds)

module.exports = async function actionsRoutes(ctx) {
  const { req, res, url, p, m, NEXT, vault, broadcast, accounts, mailActions, interviews, actions, eventBusy, eventUndo, actionsLog, send, readBody, cloudOnly, freshAgenda } = ctx;
  // before any appointment is created: every agenda read again, and nothing written when it is already in one of them
  const already = async (ev) => {
    if (!freshAgenda) return null;
    const same = mailLib.findSame(ev, await freshAgenda()).same;
    return same ? Object.assign(new Error(`Rien n'a été créé : c'est ${mailLib.sameLabel(same)}.`), { status: 409, already: true }) : null;
  };
  // ---------- actions prepared by the assistant (lib/actions.js) ----------
  // The assistant only proposes (first route, called by the MCP server). Everything that sends,
  // changes or removes something is one of the other routes, called by the page on the user's click.
  const actionCtx = () => ({ vault, accounts: accounts.list(), cloudOnly });
  const actionDone = (a, what) => {
    actions.dismiss(a.id);
    broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) });
    actionsLog(what);
  };
  // a mail sent (or left as a draft): the card as the user left it, checked again like the model's version
  const deliver = async (a, b, sending) => {
    const c = await actionsLib.resolveAction(actionsLib.cleanAction({
      type: 'mail', to: b.to ?? a.to, cc: b.cc ?? a.cc, subject: b.subject ?? a.subject, body: b.body ?? a.body,
      account: a.from, reply_to: a.replyTo, reply_all: a.replyAll, attachments: a.attachments,
    }), actionCtx());
    if (c.blocked) throw new Error(c.blocked);
    // a recipient the user never wrote to: one more click, with the address under the user's eyes
    if (sending && c.unknown.length && b.confirmUnknown !== true) throw Object.assign(new Error(`Tu n'as jamais écrit à ${c.unknown.join(', ')}. Vérifie l'adresse, puis confirme l'envoi.`), { status: 409, unknown: c.unknown });
    if (sending && !actions.allowSend()) throw new Error('Beaucoup de mails envoyés en une heure : par prudence, envoie les suivants depuis ta boîte mail ou réessaie plus tard.');
    const r = await accounts.mail(c.accountId, actionsLib.outgoing(c, vault), { send: sending });
    actionDone(a, { what: sending ? (a.autoAt ? 'mail envoyé (demandé par l\'utilisateur)' : 'mail envoyé') : 'brouillon', from: c.from, to: c.to, cc: c.cc, subject: c.subject, files: c.files.map((f) => f.name) });
    return { r, c };
  };
  // l'envoi direct demandé par l'utilisateur : au bout du délai, si la carte est toujours là et n'a pas été annulée
  const autoSend = async (id) => {
    const a = actions.get(id);
    if (!a || !a.autoAt || a.busy) return;
    a.busy = true;
    try { await deliver(a, {}, true); } catch (e) {
      a.busy = false;
      a.autoAt = null;
      a.autoError = e.message;
      broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) });
      actionsLog({ what: 'envoi direct en échec', error: e.message });
    }
  };
  if (p === '/api/actions/propose' && m === 'POST') { // from the MCP server
    const chat = String(req.headers['x-cortex-chat'] || '');
    if (!chat || interviews.has(chat)) return send(res, 403, { error: "Pas d'action pendant l'entretien." });
    try {
      // room for a note of MAX_NOTE characters, accents and escaped line breaks included
      const a = await actionsLib.resolveAction(actionsLib.cleanAction(await readBody(req, 512 * 1024)), actionCtx());
      const warning = a.blocked ? `La carte est affichée, mais l'utilisateur ne pourra pas valider tel quel : ${a.blocked}`
        : a.unknown?.length ? `Destinataire à qui l'utilisateur n'a jamais écrit (${a.unknown.join(', ')}) : la carte le signale à l'utilisateur.`
          : a.missing ? `${a.missing} mail(s) introuvable(s), laissé(s) de côté.`
            : a.renamed ? `Une note porte déjà ce nom : celle-ci sera enregistrée sous « ${a.target} », sans toucher à l'autre.` : null;
      // « envoie-le » dans sa question : le mail part seul après quelques secondes (annulable sur la carte) ; la carte
      // précédente du même mail s'en va
      const auto = actionsLib.autoSendable(a, actions.askedText(chat));
      if (auto) {
        for (const old of actions.list(chat)) if (old.type === 'mail' && old.to === a.to && old.subject === a.subject && !old.busy) actions.dismiss(old.id);
        a.autoAt = Date.now() + actionsLib.AUTO_SEND_MS;
      }
      const saved = actions.propose(chat, a);
      if (auto) setTimeout(() => autoSend(saved.id), actionsLib.AUTO_SEND_MS).unref?.();
      broadcast({ type: 'actions', chatId: chat, actions: actions.list(chat) });
      return send(res, 200, { ok: true, id: saved.id, warning, auto: auto || undefined });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/actions' && m === 'GET') return send(res, 200, { actions: actions.list(url.searchParams.get('chat')) });
  if (p === '/api/actions/ics' && m === 'GET') {
    const a = actions.get(url.searchParams.get('id'));
    return a && a.type === 'event' ? send(res, 200, { ics: actionsLib.icsFor(a), name: a.title }) : send(res, 404, { error: 'Événement introuvable' });
  }
  // a mail: sent (/send) or left in the mailbox's drafts (/draft)
  if ((p === '/api/actions/send' || p === '/api/actions/draft') && m === 'POST') {
    const b = await readBody(req, 256 * 1024);
    const a = actions.get(b.id);
    if (!a || a.type !== 'mail') return send(res, 404, { error: 'Mail introuvable : redemande-le à l\'assistant.' });
    const sending = p.endsWith('/send');
    if (a.busy) return send(res, 409, { error: 'Ce mail est déjà en train de partir.' });
    a.autoAt = null; // the user's own click (or « Brouillon ») takes over an automatic send still waiting
    a.busy = true;
    try {
      const { r, c } = await deliver(a, b, sending);
      return send(res, 200, { ok: true, sent: sending, box: r.box || null, to: c.to });
    } catch (e) {
      a.busy = false;
      return send(res, e.status || 400, { error: e.message, ...(e.unknown ? { unknown: e.unknown } : {}) });
    }
  }
  // « Annuler » pendant le délai d'un envoi direct : la carte reste, à valider au doigt
  if (p === '/api/actions/cancel-send' && m === 'POST') {
    const a = actions.get((await readBody(req, 4096)).id);
    if (!a || a.type !== 'mail') return send(res, 404, { error: 'Mail introuvable.' });
    if (a.busy) return send(res, 409, { error: 'Trop tard : le mail est en train de partir.' });
    a.autoAt = null;
    broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) });
    return send(res, 200, { ok: true });
  }
  // mails marked as read, archived or moved to the trash (never deleted for good)
  if (p === '/api/actions/tidy' && m === 'POST') {
    const b = await readBody(req, 256 * 1024);
    const a = actions.get(b.id);
    if (!a || a.type !== 'mail_tidy') return send(res, 404, { error: 'Liste introuvable : redemande-la à l\'assistant.' });
    try {
      if (a.blocked) throw new Error(a.blocked);
      const only = Array.isArray(b.only) ? new Set(b.only.map(String)) : null; // the mails the user left ticked
      const items = a.items.filter((x) => !only || only.has(x.id)).map((x) => vault.items.get(x.id)).filter((it) => it && it.kind === 'mail');
      if (!items.length) throw new Error('Aucun mail à traiter.');
      let done = 0;
      for (const id of new Set(items.map((it) => it.source))) done += (await accounts.tidy(id, a.op, items.filter((it) => it.source === id))).done;
      actionDone(a, { what: `mails : ${a.op}`, count: done });
      return send(res, 200, { ok: true, done });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // an agenda event created (in the calendar the user picked), changed or deleted
  if (p === '/api/actions/event' && m === 'POST') {
    const b = await readBody(req);
    const a = actions.get(b.id);
    if (!a || !['event', 'event_update', 'event_delete'].includes(a.type)) return send(res, 404, { error: 'Événement introuvable : redemande-le à l\'assistant.' });
    if (eventBusy.has(a.id)) return send(res, 409, { error: 'Cette carte est déjà en cours.' });
    eventBusy.add(a.id);
    try {
      if (a.blocked) throw new Error(a.blocked);
      if (a.type === 'event') {
        if (!a.targets.some((t) => t.id === b.accountId)) throw new Error('Agenda inconnu.');
        const dup = await already(a);
        if (dup) throw dup;
        await accounts.eventWrite(String(b.accountId), 'create', { ev: a });
        actionDone(a, { what: 'événement créé', title: a.title, start: a.start });
      } else if (a.type === 'event_update') {
        const changes = {};
        for (const k of ['title', 'start', 'end', 'place', 'notes']) if (a[k] !== undefined) changes[k] = a[k];
        await accounts.eventWrite(a.accountId, 'update', { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId, changes });
        actionDone(a, { what: 'événement modifié', title: a.current.title, start: a.start || a.current.start });
      } else {
        await accounts.eventWrite(a.accountId, 'delete', { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId });
        actionDone(a, { what: 'événement supprimé', title: a.current.title, start: a.current.start });
      }
      return send(res, 200, { ok: true });
    } catch (e) { return send(res, 400, { error: e.message, retry: e.code === 'busy' || undefined }); } finally { eventBusy.delete(a.id); } // busy: nothing written
  }
  // an event the user creates, moves or deletes himself, from the home page: no assistant, no card.
  // Checked like the assistant's (lib/actions.js): a read-only agenda or a recurring event stays as it is.
  // ---------- what the mails held besides facts (lib/mail-actions.js): the cards, by the user's click only ----------
  if (p.startsWith('/api/mail-actions') && mailActions) {
    const changed = () => broadcast({ type: 'mail-actions', pending: mailActions.list(), added: [] });
    if (p === '/api/mail-actions' && m === 'GET') { const writable = actionsLib.writableCalendars(accounts.list()); return send(res, 200, { pending: mailActions.list(), history: mailActions.history().slice(0, 50), expenses: mailActions.expenses().slice(0, 50), writable, chosen: actionsLib.pickCalendar(writable, accounts.favoriteCalendar()) }); }
    if (p === '/api/mail-actions/accept' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Ces cartes se valident d'un clic, pas par l'assistant." });
      const b = await readBody(req, 16 * 1024);
      try {
        const writable = actionsLib.writableCalendars(accounts.list());
        const asked = b.accountId ? writable.find((c) => c.account === String(b.accountId) && (!b.calendarId || c.id === String(b.calendarId))) : null;
        const calendar = asked || actionsLib.pickCalendar(writable, accounts.favoriteCalendar());
        const c = b.changes || {};
        const changes = { title: c.title, text: c.text, place: c.place, due: c.due, start: c.start ? new Date(c.start).toISOString() : undefined, end: c.end ? new Date(c.end).toISOString() : undefined };
        const done = await mailLib.acceptCard(String(b.id || ''), { store: mailActions, calendar, changes, freshEvents: freshAgenda || null,
          write: (cal, ev) => accounts.eventWrite(cal.account, 'create', { ev: actionsLib.cleanAction({ type: 'event', ...ev }), calendarId: cal.id || null }),
          addTask: async (t) => { const r = tasksLib.addTask(vault, t); return { ref: { note: r.note, line: r.line, raw: r.raw } }; } });
        actionsLog({ what: 'ajouté depuis un mail', title: done.label });
        changed();
        return send(res, 200, { ok: true, done });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/mail-actions/dismiss' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Ces cartes se valident d'un clic, pas par l'assistant." });
      const b = await readBody(req, 16 * 1024);
      try {
      mailActions.dismiss(String(b.id || '')); changed(); return send(res, 200, { ok: true });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/mail-actions/undo' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Ces cartes se valident d'un clic, pas par l'assistant." });
      const b = await readBody(req, 16 * 1024);
      try {
        const u = await mailLib.undoDone(String(b.id || ''), { store: mailActions, eventDelete: (account, uid, ref) => accounts.eventWrite(account, 'delete', { uid, ref }), removeTask: async (ref) => tasksLib.removeTask(vault, ref) });
        actionsLog({ what: 'annulé (ajout depuis un mail)', title: u.label });
        changed();
        return send(res, 200, { ok: true });
        } catch (e) { return send(res, 400, { error: e.message }); }
    }
  }
  // the calendar where the appointments found in the mails go (lib/mail-actions.js): chosen in the Comptes window
  if (p === '/api/calendar/favorite' && m === 'GET') {
    const writable = actionsLib.writableCalendars(accounts.list());
    const favorite = accounts.favoriteCalendar();
    return send(res, 200, { favorite, chosen: actionsLib.pickCalendar(writable, favorite), writable });
  }
  if (p === '/api/calendar/favorite' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit l'agenda où Cortex ajoute les rendez-vous." });
    const b = await readBody(req, 4096);
    const writable = actionsLib.writableCalendars(accounts.list());
    const fav = { account: String(b.account || ''), id: String(b.id || ''), calendar: String(b.calendar || '') };
    if (!writable.some((c) => c.account === fav.account && (fav.id ? c.id === fav.id : c.calendar === fav.calendar))) return send(res, 400, { error: 'Choisis un agenda que Cortex peut modifier.' });
    accounts.setFavoriteCalendar(fav);
    return send(res, 200, { favorite: fav, chosen: actionsLib.pickCalendar(writable, fav), writable });
  }
  if (p === '/api/calendar/event' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose une carte (prepare_action) : c'est l'utilisateur qui valide." });
    const b = await readBody(req, 16 * 1024);
    try {
      if (b.op === 'create') {
        const ev = actionsLib.cleanAction({ type: 'event', title: b.title, start: b.start, end: b.end, place: b.place, calendar: b.calendar });
        const acct = accounts.list().find((x) => x.id === String(b.accountId || ''));
        if (!acct || !actionsLib.canWriteCalendar(acct)) throw new Error('Choisis un agenda que Cortex peut modifier.');
        const calendarId = acct.type === 'gcal' && b.calendarId ? String(b.calendarId) : null; // two Google calendars may share a name
        if (acct.type === 'gcal' && (calendarId || ev.calendar) && !(acct.calendars || []).some((c) => c.write && (calendarId ? c.id === calendarId : c.name === ev.calendar))) throw new Error('Cet agenda Google est en lecture seule pour toi.');
        if (!b.force) { const dup = await already(ev); if (dup) throw dup; } // force : « Créer quand même », choisi par l'utilisateur
        const made = await accounts.eventWrite(acct.id, 'create', { ev, calendarId });
        actionsLog({ what: 'événement créé (accueil)', title: ev.title, start: ev.start });
        // « Annuler »: only the event the service has just named (its uid, or its id at Outlook), never one found by its title
        let undo = null;
        if (made?.uid || made?.ref) {
          for (const [k, u] of eventUndo) if (Date.now() - u.at > UNDO_MS) eventUndo.delete(k);
          undo = crypto.randomBytes(16).toString('hex');
          eventUndo.set(undo, { account: acct.id, uid: made.uid, ref: made.ref || null, title: ev.title, start: ev.start, at: Date.now() });
        }
        return send(res, 200, { ok: true, title: ev.title, undo, reminder: remindersLib.eventReminder(ev, accounts.settings().reminders) });
      }
      if (b.op === 'undo') {
        const key = String(b.undo || '');
        const u = eventUndo.get(key);
        if (!u || Date.now() - u.at > UNDO_MS) return send(res, 404, { error: 'Trop tard pour annuler ici : supprime ce rendez-vous depuis ta semaine.' });
        eventUndo.delete(key); // a double click deletes once
        try { await accounts.eventWrite(u.account, 'delete', { uid: u.uid, ref: u.ref }); } catch (e) { eventUndo.set(key, u); throw e; }
        actionsLog({ what: 'événement annulé (accueil)', title: u.title, start: u.start });
        return send(res, 200, { ok: true });
      }
      const del = b.op === 'delete';
      const a = await actionsLib.resolveAction(actionsLib.cleanAction(del ? { type: 'event_delete', event: b.event }
        : { type: 'event_update', event: b.event, title: b.title, start: b.start, end: b.end }), actionCtx());
      if (a.blocked) throw new Error(a.blocked);
      const which = { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId };
      if (del) await accounts.eventWrite(a.accountId, 'delete', which);
      else {
        const changes = {};
        for (const k of ['title', 'start', 'end']) if (a[k] !== undefined) changes[k] = a[k];
        await accounts.eventWrite(a.accountId, 'update', { ...which, changes });
      }
      actionsLog({ what: del ? 'événement supprimé (accueil)' : 'événement modifié (accueil)', title: a.current.title, start: a.start || a.current.start });
      return send(res, 200, { ok: true });
    } catch (e) { return send(res, 400, { error: e.message, retry: e.code === 'busy' || undefined }); } // busy: nothing written, try again
  }
  // a note the assistant prepared, as the user left it on the card (name, folder, text): written in the folder of
  // notes, never over another note (« Titre (2) »). Only the page saves it: the assistant proposes.
  if (p === '/api/actions/note' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose la note sur une carte : c'est l'utilisateur qui l'enregistre." });
    const b = await readBody(req, 512 * 1024);
    const a = actions.get(b.id);
    if (!a || a.type !== 'note') return send(res, 404, { error: 'Note introuvable : redemande-la à l\'assistant.' });
    if (eventBusy.has(a.id)) return send(res, 409, { error: 'Cette carte est déjà en cours.' });
    eventBusy.add(a.id);
    try {
      const c = await actionsLib.resolveAction(actionsLib.cleanAction({ type: 'note', title: b.title ?? a.title, body: b.body ?? a.body, folder: typeof b.folder === 'string' ? b.folder : a.folder }), actionCtx());
      const n = vault.write(c.target, actionsLib.noteContent(c));
      actionDone(a, { what: 'note créée', id: n.id });
      return send(res, 200, { ok: true, id: n.id, renamed: c.renamed });
    } catch (e) { return send(res, 400, { error: e.message }); } finally { eventBusy.delete(a.id); }
  }
  // une carte du web validée (réservation, connexion faite) : elle part, et la page envoie à l'assistant le message qui
  // reprend la conversation (resumeText)
  if (p === '/api/actions/web' && m === 'POST') {
    const a = actions.get((await readBody(req)).id);
    if (!a || (a.type !== 'web_booking' && a.type !== 'site_login')) return send(res, 404, { error: 'Carte introuvable : redemande à l\'assistant.' });
    actions.dismiss(a.id);
    broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) });
    return send(res, 200, { ok: true, chatId: a.chatId, resume: actionsLib.resumeText(a) });
  }
  if (p === '/api/actions/dismiss' && m === 'POST') {
    const a = actions.get((await readBody(req)).id);
    if (a) { actions.dismiss(a.id); broadcast({ type: 'actions', chatId: a.chatId, actions: actions.list(a.chatId) }); }
    return send(res, 200, { ok: true });
  }
  return NEXT;
};
