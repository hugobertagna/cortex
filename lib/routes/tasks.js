// The home page: the week (lib/tasks.js dashboard, the agenda, school: lib/school.js), the setting of the public
// holidays and the revisions of a test (the user's click), and the tasks and projects, the checkboxes of the notes.
// Asked in turn by server.js (lib/routes/index.js): returns ctx.NEXT when the request is not one of these routes.
'use strict';
const { eventsBetween, hasCalendar } = require('../items');
const actionsLib = require('../actions');
const tasksLib = require('../tasks');
const schoolLib = require('../school');
const flashLib = require('../flashcards');
const readLaterLib = require('../read-later');
const School = require('../../public/school');

// is there anything to show on « Argent »: Mes Dépenses connected, a tricount, a group, or a bank this Cortex can read.
// A doubt (a file that does not read) counts as yes: the reason is written there
async function hasMoney({ mesDepenses, tricount, groups, bank }) {
  try {
    if (mesDepenses.status().connected || tricount.status().lists.length || (await groups._load()).groups.length) return true;
    return Boolean(bank && (await bank.status()).installed);
  } catch { return true; }
}

module.exports = async function tasksRoutes(ctx) {
  const { req, res, p, q, m, NEXT, vault, broadcast, accounts, eventBusy, once, send, readBody, localDate, today } = ctx;
  // ---------- dashboard: tasks, homework and projects are the checkboxes of the notes (lib/tasks.js) ----------
  if (p === '/api/dashboard' && m === 'GET') {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '') ? q.get('from') : today();
    const days = Math.min(Math.max(Number(q.get('days')) || 7, 1), 42);
    const start = new Date(from + 'T12:00:00');
    const to = localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + days - 1));
    let events = [];
    try { events = eventsBetween(vault, from, to); } catch { /* no agenda */ }
    const list = accounts.list();
    const agendas = accounts.agendas();
    const lessons = schoolLib.timetableIds(list);
    const zones = new Set(list.filter((a) => a.zone).map((a) => a.id)); // the school holidays: written next to the date, not as an event
    // each event says whether the page may move or delete it (else why not), and where a new one may go
    for (const e of events) {
      const it = vault.items.get(e.id);
      e.blocked = it ? actionsLib.eventBlocked(it, agendas.find((x) => x.id === it.source)) : 'Événement introuvable.';
      e.recurring = Boolean(it?.event.recurring);
      if (it && zones.has(it.source)) e.vacances = true;
      if (it && lessons.has(it.source)) e.lesson = true; // a lesson of a timetable (Pronote): grouped in the day
    }
    // school: the public holidays of these days (computed here), the tests of the next three weeks
    const holidays = schoolLib.holidays(vault, from, to);
    if (q.get('only') === 'days') return send(res, 200, { from, days, events, holidays }); // other days of the same page (public/agenda-days.js)
    const school = { holidays, exams: schoolLib.examsAhead(vault, { today: today(), accounts: list }) };
    // nothing here yet but what a new folder of notes comes with: the first opening (public/welcome.js)
    const starter = /^(?:Bienvenue|CLAUDE)$|^(?:_templates|_brain|Hubs|Thèmes)\//;
    const money = await hasMoney(ctx);
    const fresh = !money && !list.length && !events.length && ![...vault.notes.keys()].some((id) => !starter.test(id));
    return send(res, 200, { ...tasksLib.dashboard(vault), fresh, money, from, days, events, ...school, flashcards: flashLib.due(vault, today()), readLater: readLaterLib.recent(vault, 5), calendars: list.filter(hasCalendar).length, writable: actionsLib.writableCalendars(agendas) });
  }
  // ---------- school: which public holidays, and the revisions of a test (the user's click) ----------
  if (p === '/api/school' && m === 'GET') {
    return send(res, 200, { holidays: schoolLib.regionOf(vault), regions: School.REGIONS, zones: School.ZONES });
  }
  if (p === '/api/school' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur choisit ses jours fériés." });
    const b = await readBody(req, 4 * 1024);
    if (!Object.prototype.hasOwnProperty.call(School.REGIONS, String(b.holidays))) return send(res, 400, { error: 'Choix des jours fériés inconnu.' });
    accounts._setSetting('holidays', String(b.holidays));
    broadcast({ type: 'tasks' }); // the home pages read the week again
    return send(res, 200, { ok: true, holidays: String(b.holidays) });
  }
  if (p === '/api/school/revisions' && m === 'POST') {
    // the assistant adds its own tasks (add_task); this button belongs to the home page
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: 'Les révisions se prévoient depuis l\'accueil.' });
    const b = await readBody(req, 8 * 1024);
    if (eventBusy.has('rev:' + b.key)) return send(res, 409, { error: 'Révisions déjà en cours d\'ajout.' });
    eventBusy.add('rev:' + b.key);
    try {
      const out = schoolLib.planRevisions(vault, b.key, { today: today(), accounts: accounts.list() });
      broadcast({ type: 'tasks' });
      return send(res, 200, { ok: true, ...out });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); } finally { eventBusy.delete('rev:' + b.key); }
  }
  // the text of a task, changed on the page; the assistant only adds and ticks
  if (p === '/api/tasks/edit' && m === 'POST') {
    if (req.headers['x-cortex-chat']) return send(res, 403, { error: "Seul l'utilisateur change le texte d'une tâche." });
    try {
      const b = await readBody(req, 16 * 1024);
      const out = tasksLib.editTask(vault, { note: b.note, line: b.line, raw: b.raw, text: b.text });
      broadcast({ type: 'tasks' });
      return send(res, 200, { ok: true, ...out });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  // the projects, with how far they are: the phone's list (public/m/note-folders.js)
  if (p === '/api/projects' && m === 'GET') return send(res, 200, { projects: tasksLib.listProjects(vault) });
  if (p.startsWith('/api/tasks') || p === '/api/projects') {
    if (p === '/api/tasks' && m === 'GET') { // what the assistant lists (mcp.js list_tasks)
      return send(res, 200, tasksLib.forAssistant(vault, { scope: q.get('scope') || 'open', kind: q.get('kind') || '', subject: q.get('subject') || '', project: q.get('project') || '', query: q.get('q') || '' }));
    }
    if (m !== 'POST') return send(res, 405, { error: 'POST attendu' });
    const b = await readBody(req, 16 * 1024);
    const chat = String(req.headers['x-cortex-chat'] || ''); // set when the assistant asks (mcp.js), never by the page
    try {
      let out;
      if (p === '/api/tasks') {
        const t = { quick: b.quick, text: b.text, due: b.due, kind: b.kind, subject: b.subject, project: b.project, important: b.important };
        if (chat) { const r = vault.assistantTasks.add(t, chat); return send(res, 200, r.card ? { ok: true, card: r.card } : { ok: true, task: r, tell: r.tell }); }
        // `once`: the id of a line of the quick capture, sent again when its answer was lost (lib/once.js)
        out = await once.run(p, b.once, () => ({ task: tasksLib.addTask(vault, t) }));
      } else if (p === '/api/tasks/toggle') {
        if (b.id) return send(res, 200, { ok: true, ...vault.assistantTasks.toggle(b.id, b.done !== false, chat) }); // from the assistant (complete_task)
        out = tasksLib.toggleTask(vault, { note: b.note, line: b.line, raw: b.raw, done: b.done !== false });
      }
      else if (p === '/api/tasks/due') out = tasksLib.setTaskDue(vault, { note: b.note, line: b.line, raw: b.raw, due: b.due || null });
      else if (p === '/api/tasks/remove') out = tasksLib.removeTask(vault, { note: b.note, line: b.line, raw: b.raw });
      else if (p === '/api/projects') out = { project: tasksLib.addProject(vault, b.name) };
      else return send(res, 404, { error: 'Unknown endpoint' });
      broadcast({ type: 'tasks' });
      return send(res, 200, { ok: true, ...out });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return NEXT;
};
