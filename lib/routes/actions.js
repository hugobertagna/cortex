// The actions the assistant prepares (lib/actions.js): it only proposes (/api/actions/propose, from the MCP
// server); a mail is sent, a mailbox tidied, an agenda or a note written by the other routes, called by the page
// on the user's click. Also the events the user writes himself from the home page (/api/calendar/event).
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const actionsLib = require('../actions');
const tasksLib = require('../tasks');
const mailLib = require('../mail-actions');
const remindersLib = require('../reminders');
const { changed: changedEvent } = require('../direct-run');
const { waiting } = require('../assist');
const { peopleOf, clean } = require('../assent');
const { sendSeen, leavesLine } = require('../send-seen');

const fail = (message, status = 400, more = {}) => Object.assign(new Error(message), { status, ...more });
const WEB = ['web_booking', 'web_cancel', 'site_login'];
const UNDO_MS = 10 * 60e3; // « Annuler » of an appointment just added (the page offers it for a few seconds)

// what the cards need, for the routes and for the assistant's single door (propose)
function tools({ vault, accounts, actions, direct, broadcast, actionsLog, cloudOnly }) {
  const actionCtx = () => ({ vault, accounts: accounts.agendas(), favorite: accounts.favoriteCalendar(), cloudOnly });
  // the cards of a conversation, with what was done at once and the question waiting (lib/direct-run.js)
  const show = (chatId) => broadcast({ type: 'actions', chatId, actions: actions.list(chatId), ...direct.view(chatId) });
  const actionDone = (a, what) => { if (a.type !== 'mail') actions.did(a.chatId, a); actions.dismiss(a.id); show(a.chatId); actionsLog(what); };
  // a mail sent (or left as a draft): the card as the user left it, checked again like the model's version
  const deliver = async (a, b, sending) => {
    const c = await actionsLib.resolveMail({
      type: 'mail', to: b.to ?? a.to, cc: b.cc ?? a.cc, subject: b.subject ?? a.subject, body: b.body ?? a.body,
      account: a.from, reply_to: a.replyTo, reply_all: a.replyAll, attachments: a.attachments,
    }, actionCtx());
    // a recipient the user never wrote to: one more click, with the address under the user's eyes
    const r = await actionsLib.deliver(c, { vault, accounts, actions, sending, known: b.confirmUnknown === true, chatId: a.chatId });
    actionDone(a, { what: sending ? (a.autoAt ? 'mail envoyé (demandé par l\'utilisateur)' : 'mail envoyé') : 'brouillon', from: c.from, to: c.to, cc: c.cc, subject: c.subject, files: c.files.map((f) => f.name) });
    return { r, c };
  };
  // l'envoi direct demandé par l'utilisateur : au bout du délai, si la carte est toujours là, vue, et pas annulée
  const autoSend = async (id) => {
    const a = actions.get(id);
    if (!a || !a.autoAt || a.busy || Date.now() < a.autoAt - 100) return; // stopped, then said yes to again: the later one sends it
    if (!leaving.may(a)) return;
    a.busy = true;
    try {
      await deliver(a, { confirmUnknown: a.known === true }, true);
      direct.sent(a.chatId, `Mail envoyé à ${a.autoTo}`);
    } catch (e) {
      a.busy = false;
      a.autoAt = null;
      a.autoError = e.message;
      direct.sent(a.chatId, `Le mail « ${clean(a.subject)} » n'est pas parti : ${e.message}`); // shows the card too
      actionsLog({ what: 'envoi direct en échec', error: e.message });
    }
  };
  const leaving = sendSeen({ actions, show, send: autoSend });
  return { actionCtx, show, actionDone, deliver, leaving };
}

/**
 * What the button of a card does, and what « je valide » does (spoken: lib/assent-run.js): the same checks, the same
 * writes. b: the card as the page left it ({} when spoken: as it was shown). -> what the page is told, with `made` (for
 * the line and « Annuler » of a spoken yes: direct.adopt), `line` or `resume`; throws, and nothing is written.
 */
async function accept(shared, a, b = {}, { spoken = false, voice = false } = {}) {
  const { vault, broadcast, accounts, eventBusy, freshAgenda, direct, bookings } = shared;
  const { actionCtx, show, actionDone, leaving } = tools(shared);
  if (a.busy || eventBusy.has(a.id)) throw fail('Cette carte est déjà en cours.', 409);
  const said = spoken ? ' (accord dit par l\'utilisateur)' : '';
  eventBusy.add(a.id);
  try {
    if (a.blocked && a.type !== 'mail') throw fail(a.blocked);
    if (a.type === 'task') {
      const task = tasksLib.addTask(vault, { text: b.text ?? a.text, due: b.due === undefined ? a.due : b.due || null, kind: a.kind, subject: a.subject, project: a.project, important: a.important });
      actionDone(a, { what: 'tâche ajoutée' + said, title: task.text });
      broadcast({ type: 'tasks' });
      return { text: task.text, note: task.note, made: { type: 'task', task } };
    }
    if (a.type === 'event') {
      const to = spoken ? a.targets[0] : a.targets.find((t) => t.id === b.accountId && (!b.calendarId || t.calendarId === b.calendarId));
      if (!to) throw fail(spoken ? 'Aucun agenda où écrire n\'est branché.' : 'Agenda inconnu.');
      const calendarId = spoken ? to.calendarId : b.calendarId;
      // every agenda read again: nothing written when it is already in one of them
      // (also: other words it may be known by there, the site of a booking; anyway: « Ajouter quand même », his own choice, worth only against the very event he was shown)
      const same = freshAgenda ? mailLib.findSame(a.also ? { ...a, place: `${a.place} ${a.also}` } : a, (await freshAgenda()).filter((x) => !direct?.gone.has(x.uid))).same : null; // gone: just undone, maybe still read there
      const dup = same && { label: clean(mailLib.sameLabel(same), 200), uid: String(same.uid || same.ref || ''), start: String(same.start) };
      if (dup && !(dup.uid && b.anyway?.uid === dup.uid && b.anyway.start === dup.start)) throw fail(`Rien n'a été créé : c'est ${dup.label}.`, 409, { dup });
      const r = await accounts.eventWrite(to.id, 'create', { ev: calendarId ? { ...a, calendar: to.calendar } : a, ...(calendarId ? { calendarId } : {}) });
      actionDone(a, { what: 'événement créé' + said, title: a.title, start: a.start });
      return { made: { type: 'event', what: 'add', where: to.label, fields: { title: a.title, start: a.start, end: a.end, allDay: Boolean(a.allDay), place: a.place || '' }, account: to.id, cal: { calendar: calendarId ? to.calendar : a.calendar || '', id: calendarId || null }, which: { uid: r?.uid || null, ref: r?.ref || null }, before: null, once: a.once } };
    }
    if (a.type === 'event_update' || a.type === 'event_delete') {
      const del = a.type === 'event_delete';
      const which = { uid: a.uid, ref: a.ref, recurrenceId: a.recurrenceId };
      const changes = {};
      if (!del) for (const k of ['title', 'start', 'end', 'allDay', 'place', 'notes']) if (a[k] !== undefined) changes[k] = a[k];
      // said without looking at the agenda: the event must still be the one of the card
      let now = null;
      if (spoken && !a.recurrenceId) {
        now = await accounts.eventPeek(a.accountId, which);
        if (+new Date(now.start) !== +new Date(a.current.start) || String(now.title).trim() !== String(a.current.title || '').trim()) throw fail('Ce rendez-vous vient de changer dans ton agenda : redemande-moi.', 409);
      }
      const alone = now && !now.recurring; // one time of a series has no way back
      await accounts.eventWrite(a.accountId, del ? 'delete' : 'update', { ...which, ...(del ? {} : { changes, ...(alone ? { expect: now.print } : {}) }) });
      actionDone(a, { what: (del ? 'événement supprimé' : 'événement modifié') + said, title: a.current.title, start: a.start || a.current.start });
      const was = now || a.current;
      return { made: { type: 'event', ...(del ? { what: 'delete', where: '', was: '', fields: { ...a.current } } : changedEvent(was, changes)), account: a.accountId, which, before: alone && !del && !now.guests ? now.raw : null } };
    }
    if (a.type === 'note_add') { // a text added at the end of a note that exists
      const c = await actionsLib.resolveAction(actionsLib.cleanAction({ type: 'note_add', note: a.note, body: b.body ?? a.body }), actionCtx());
      const old = fs.readFileSync(vault.safePath(c.note), 'utf8');
      const content = actionsLib.appended(old, c.body);
      const n = vault.write(c.note, content);
      actionDone(a, { what: 'note complétée' + said, id: n.id });
      return { id: n.id, made: { type: 'note_add', id: n.id, title: a.title, asTitle: a.title, body: c.body, content, old, dirs: [] } };
    }
    if (a.type === 'note') {
      const c = await actionsLib.resolveAction(actionsLib.cleanAction({ type: 'note', title: b.title ?? a.title, body: b.body ?? a.body, folder: typeof b.folder === 'string' ? b.folder : a.folder }), actionCtx());
      const content = actionsLib.noteContent(c);
      const n = vault.write(c.target, content);
      actionDone(a, { what: 'note créée' + said, id: n.id });
      return { id: n.id, renamed: c.renamed, made: { type: 'note', id: n.id, title: path.basename(c.target), asTitle: c.title, body: c.body, content, old: null, dirs: c.newDirs || [] } };
    }
    if (a.type === 'mail_tidy') {
      const only = Array.isArray(b.only) ? new Set(b.only.map(String)) : null; // the mails the user left ticked
      const items = a.items.filter((x) => !only || only.has(x.id)).map((x) => vault.items.get(x.id)).filter((it) => it && it.kind === 'mail');
      if (!items.length) throw fail('Aucun mail à traiter.');
      let done = 0;
      for (const id of new Set(items.map((it) => it.source))) done += (await accounts.tidy(id, a.op, items.filter((it) => it.source === id))).done;
      actionDone(a, { what: `mails : ${a.op}${said}`, count: done });
      const s = done > 1 ? 's' : '';
      return { done, line: { read: `Marqué${s} comme lu${s}`, archive: `Archivé${s}`, trash: `Mis à la corbeille` }[a.op] + ` : ${done} mail${s}` };
    }
    if (WEB.includes(a.type)) { // it goes, and the assistant gets the message that resumes (resumeText)
      shared.actions.dismiss(a.id);
      bookings.keep(a);
      show(a.chatId);
      return { chatId: a.chatId, resume: actionsLib.resumeText(a) };
    }
    // a mail said yes to: the countdown of « envoie-le », never at once nor unseen; the click goes through mailCard
    if (a.type === 'mail' && spoken) {
      if (a.blocked || !a.canSend) throw fail(a.blocked || 'Cette boîte ne peut pas envoyer de mail depuis Cortex.');
      if (a.unknown.length && b.confirmUnknown !== true) throw fail(`Tu n'as jamais écrit à ${a.unknown.join(', ')}.`, 409);
      const ms = voice ? actionsLib.LIMITS.autoSendVoice : actionsLib.LIMITS.autoSend;
      const to = peopleOf(a);
      leaving.ask(a, { to, voice, known: b.confirmUnknown === true });
      show(a.chatId);
      return { leaves: a.id, line: leavesLine(clean(a.subject), to, ms) };
    }
    throw fail('Carte introuvable : redemande à l\'assistant.', 404);
  } finally { eventBusy.delete(a.id); }
}

/**
 * The assistant's single door (mcp.js by /api/actions/propose, lib/ai.js in this process): an action named by the
 * model. Written at once only when the user's own message asks for it (lib/direct-run.js decides, never the model);
 * else a card the user validates. -> { ok, id, warning, auto } (a card), { ok, did, tell } (done), { ok, asked, tell }.
 */
async function propose(shared, chat, input) {
  const { actions, direct, moneyAnswer, bookings } = shared;
  const { actionCtx, show, leaving } = tools(shared);
  moneyAnswer.guard(chat, input); // an amount read in the user's money goes nowhere by itself (lib/money-answer.js)
  if (input?.type === 'other_days') return { ok: true, ...direct.offer(chat, input.days) };
  input = await direct.fixed(chat, input);
  await direct.settle(input);
  let a = await actionsLib.resolveAction(actionsLib.cleanAction(input), actionCtx());
  let why = null;
  // cancelling, on a site and in the agenda: at once only what he asks for himself (lib/bookings.js)
  const remove = (card) => accept(shared, card, {}, { spoken: true });
  const write = async (ev, also) => accept(shared, { ...await actionsLib.resolveAction(actionsLib.cleanAction(ev), actionCtx()), also, id: `web-${chat}`, chatId: chat }, {}, { spoken: true });
  if (a.type === 'event') { const r = await bookings.add(chat, a); if (r) return { ok: true, tell: r.tell }; }
  if (a.type === 'web_done') { const r = await bookings.done(chat, a, remove, write); return { ok: true, did: r.line, tell: r.tell }; }
  if (a.type === 'web_cancel') {
    const r = await bookings.cancel(chat, a);
    if (r.tell) return { ok: true, tell: r.tell };
    a = r.card; why = r.why;
  }
  if (a.type === 'event_delete' && !direct._brake()) {
    const r = bookings.event(chat, a);
    if (r?.tell) return { ok: true, tell: r.tell };
    if (r?.go) { const line = direct.tookOff(chat, await direct.takeOff(r.go), r.line ? { line: r.line } : {}); return { ok: true, did: line, tell: `Déjà fait, et déjà dit à l'utilisateur : « ${line} ». N'ajoute rien à ce sujet.` }; }
  }
  if (['event', 'event_update', 'note', 'note_add'].includes(a.type)) {
    const doubt = moneyAnswer.doubt(chat, input);
    const r = doubt && input.suggest !== true ? { why: doubt } : doubt ? { none: true, tell: "Rien n'est proposé : n'en parle pas." } : await direct.write(chat, a, input);
    if (r.none) return { ok: true, tell: r.tell };
    if (r.line) direct.replaced(chat, a);
    if (r.line) return { ok: true, did: r.line, tell: r.tell };
    if (r.ask) return { ok: true, asked: r.ask, tell: r.tell };
    if (a.noHour) throw new Error("Il manque l'heure : cherche-la là où tu as trouvé la date, donne all_day: true si c'est toute la journée, sinon demande-la à l'utilisateur en une question.");
    why = r.why;
  }
  const warning = a.blocked ? `La carte est affichée, mais l'utilisateur ne pourra pas valider tel quel : ${a.blocked}`
    : a.unknown?.length ? `Destinataire à qui l'utilisateur n'a jamais écrit (${a.unknown.join(', ')}) : la carte le signale à l'utilisateur.`
      : a.missing ? `${a.missing} mail(s) introuvable(s), laissé(s) de côté.`
        : a.renamed ? `Une note porte déjà ce nom : celle-ci sera enregistrée sous « ${a.target} », sans toucher à l'autre.` : null;
  // « envoie-le » dans sa question : le mail part seul quelques secondes après avoir été vu ou dit ; la carte
  // précédente du même mail s'en va
  const leaves = actions.leaves(chat, a, actionCtx());
  const auto = Boolean(leaves);
  if (auto) {
    for (const old of actions.list(chat)) if (old.type === 'mail' && old.to === a.to && old.subject === a.subject && !old.busy) actions.dismiss(old.id);
  }
  direct.replaced(chat, a);
  direct.noOffer(chat);
  const once = a.type === 'event' ? direct.once(chat, a) : '';
  if (once) a.once = once; // the card says it too
  const saved = actions.propose(chat, a);
  if (auto) leaving.ask(saved, { to: leaves.name, voice: leaves.voice });
  show(chat);
  return { ok: true, id: saved.id, warning: [warning, once && `${once} La carte le dit : dis-le aussi.`].filter(Boolean).join(' ') || null, auto: auto || undefined, ...(why ? { why } : {}) };
}

module.exports = async function actionsRoutes(ctx) {
  const { req, res, url, p, m, NEXT, vault, broadcast, accounts, mailActions, interviews, actions, direct, spendSay, ruleSay, eventUndo, chatRuns, actionsLog, send, readBody, freshAgenda } = ctx;
  // before any appointment is created: every agenda read again, and nothing written when it is already in one of them
  const already = async (ev) => {
    if (!freshAgenda) return null;
    const same = mailLib.findSame(ev, await freshAgenda()).same;
    return same ? Object.assign(new Error(`Rien n'a été créé : c'est ${mailLib.sameLabel(same)}.`), { status: 409, already: true }) : null;
  };
  // ---------- actions prepared by the assistant (lib/actions.js) ----------
  // The assistant has one door (first route, called by the MCP server). Everything else here is called by the page on
  // the user's click.
  const { actionCtx, show, deliver, leaving } = tools(ctx);
  // the click on a card: one of these types, still there; what the page is told
  const click = async (types, missing, max = 16 * 1024) => {
    const b = await readBody(req, max);
    const a = actions.get(b.id);
    if (!a || !types.includes(a.type)) return send(res, 404, { error: missing });
    try { const { made, line, ...told } = await accept(ctx, a, b); return send(res, 200, { ok: true, ...told }); } catch (e) { return send(res, e.status === 409 && /en cours/.test(e.message) ? 409 : 400, { error: e.message, ...(e.dup ? { dup: e.dup } : {}), retry: e.code === 'busy' || undefined }); } // busy: nothing written
  };
  if (p === '/api/actions/propose' && m === 'POST') { // from the MCP server
    const chat = String(req.headers['x-cortex-chat'] || '');
    if (!chat || interviews.has(chat)) return send(res, 403, { error: "Pas d'action pendant l'entretien." });
    // room for a note of MAX_NOTE characters, accents and escaped line breaks included
    try { return send(res, 200, await propose(ctx, chat, await readBody(req, 512 * 1024))); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  // what was done at once: « Annuler », « Modifier » (lib/direct-run.js)
  if (p === '/api/actions/undo' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur annule ce que Cortex vient de faire." });
    try { const { id } = await readBody(req, 4096); return send(res, 200, await ([spendSay, ruleSay].find((x) => x.has(id)) || direct).undo(id)); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  if (p === '/api/actions/edit' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur retouche ce que Cortex vient de faire." });
    const b = await readBody(req, 16 * 1024);
    try { return send(res, 200, await direct.edit(b.id, b)); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  // a task the assistant could not write by itself (a doubt): added by this click
  if (p === '/api/actions/task' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose la tâche sur une carte : c'est l'utilisateur qui l'ajoute." });
    return click(['task'], 'Tâche introuvable : redemande-la à l\'assistant.');
  }
  // the cards still waiting for these days, for the assistant's my_day and list_events (lib/assist.js)
  if (p === '/api/actions/waiting' && m === 'GET') return send(res, 200, { cards: waiting({ actions, mails: mailActions, from: url.searchParams.get('from') || '', to: url.searchParams.get('to') || '' }) });
  if (p === '/api/actions' && m === 'GET') return send(res, 200, { actions: actions.list(url.searchParams.get('chat')), running: Boolean(chatRuns.get(url.searchParams.get('chat'))?.size), ...direct.view(url.searchParams.get('chat')) });
  if (p === '/api/actions/ics' && m === 'GET') {
    const a = actions.get(url.searchParams.get('id'));
    return a && a.type === 'event' ? send(res, 200, { ics: actionsLib.icsFor(a), name: a.title }) : send(res, 404, { error: 'Événement introuvable' });
  }
  // a mail: sent (/send) or left in the mailbox's drafts (/draft)
  const mailCard = async (sending) => {
    const b = await readBody(req, 256 * 1024);
    const a = actions.get(b.id);
    if (!a || a.type !== 'mail') return send(res, 404, { error: 'Mail introuvable : redemande-le à l\'assistant.' });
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
  };
  if (p === '/api/actions/send' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant prépare un mail sur une carte : c'est l'utilisateur qui l'envoie." });
    return mailCard(true);
  }
  if (p === '/api/actions/draft' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant prépare un mail sur une carte : c'est l'utilisateur qui le garde en brouillon." });
    return mailCard(false);
  }
  // « Annuler » pendant le délai d'un envoi direct : la carte reste, à valider au doigt
  if (p === '/api/actions/cancel-send' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur arrête un envoi." });
    const a = actions.get((await readBody(req, 4096)).id);
    if (!a || a.type !== 'mail') return send(res, 404, { error: 'Mail introuvable.' });
    if (a.busy) return send(res, 409, { error: 'Trop tard : le mail est en train de partir.' });
    a.autoAt = null;
    show(a.chatId);
    return send(res, 200, { ok: true });
  }
  // the card of a mail about to leave is on a screen, or was said aloud: only then does its countdown start
  if (p === '/api/actions/shown' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seule la page dit qu'un mail a été vu ou entendu." });
    const b = await readBody(req, 4096);
    const a = actions.get(b.id);
    if (a?.type === 'mail') { if (b.said === true) leaving.said(a); else leaving.shown(a, { kept: b.kept === true, answering: Boolean(chatRuns.get(a.chatId)?.size) }); }
    return send(res, 200, { ok: true, autoAt: a?.autoAt || null, autoWait: Boolean(a?.autoAt && a.autoWait) });
  }
  // mails marked as read, archived or moved to the trash (never deleted for good)
  if (p === '/api/actions/tidy' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose un rangement sur une carte : c'est l'utilisateur qui valide." });
    return click(['mail_tidy'], 'Liste introuvable : redemande-la à l\'assistant.', 256 * 1024);
  }
  // an agenda event created (in the calendar the user picked), changed or deleted
  if (p === '/api/actions/event' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose l'événement sur une carte : c'est l'utilisateur qui valide." });
    return click(['event', 'event_update', 'event_delete'], 'Événement introuvable : redemande-le à l\'assistant.');
  }
  // an event the user creates, moves or deletes himself, from the home page: no assistant, no card.
  // Checked like the assistant's (lib/actions.js): a read-only agenda or a recurring event stays as it is.
  // ---------- what the mails held besides facts (lib/mail-actions.js): the cards, by the user's click only ----------
  if (p.startsWith('/api/mail-actions') && mailActions) {
    const changed = () => broadcast({ type: 'mail-actions', pending: mailActions.list(), added: [] });
    if (p === '/api/mail-actions' && m === 'GET') { const writable = actionsLib.writableCalendars(accounts.agendas()); return send(res, 200, { pending: mailActions.list(), history: mailActions.history().slice(0, 50), expenses: mailActions.expenses().slice(0, 50), writable, chosen: actionsLib.pickCalendar(writable, accounts.favoriteCalendar()) }); }
    if (p === '/api/mail-actions/accept' && m === 'POST') {
      if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Ces cartes se valident d'un clic, pas par l'assistant." });
      const b = await readBody(req, 16 * 1024);
      try {
        const writable = actionsLib.writableCalendars(accounts.agendas());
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
    const writable = actionsLib.writableCalendars(accounts.agendas());
    const favorite = accounts.favoriteCalendar();
    return send(res, 200, { favorite, chosen: actionsLib.pickCalendar(writable, favorite), writable });
  }
  if (p === '/api/calendar/favorite' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit l'agenda où Cortex ajoute les rendez-vous." });
    const b = await readBody(req, 4096);
    const writable = actionsLib.writableCalendars(accounts.agendas());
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
        const acct = accounts.agendas().find((x) => x.id === String(b.accountId || ''));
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
    } catch (e) { return send(res, 400, { error: e.message, ...(e.dup ? { dup: e.dup } : {}), retry: e.code === 'busy' || undefined }); } // busy: nothing written, try again
  }
  // a note the assistant prepared, as the user left it on the card (name, folder, text): written in the folder of
  // notes, never over another note (« Titre (2) »). Only the page saves it: the assistant proposes.
  if (p === '/api/actions/note' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose la note sur une carte : c'est l'utilisateur qui l'enregistre." });
    return click(['note', 'note_add'], 'Note introuvable : redemande-la à l\'assistant.', 512 * 1024);
  }
  // une carte du web validée (réservation, connexion faite) : elle part, et la page envoie à l'assistant le message qui
  // reprend la conversation (resumeText)
  if (p === '/api/actions/web' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "L'assistant propose une action sur le web : c'est l'utilisateur qui l'accepte." });
    return click(WEB, 'Carte introuvable : redemande à l\'assistant.');
  }
  if (p === '/api/actions/dismiss' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur ignore une carte." });
    const a = actions.get((await readBody(req)).id);
    if (a) { actions.dismiss(a.id); show(a.chatId); }
    return send(res, 200, { ok: true });
  }
  return NEXT;
};
module.exports.propose = propose;
module.exports.accept = accept;
module.exports.leavingOf = (shared) => tools(shared).leaving;
