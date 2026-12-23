// Tasks, homework and projects of the dashboard. Nothing is stored apart: a task IS a checkbox of
// a note ("- [ ] texte 📅 2026-12-10"), so the notes stay the only truth and every PC sees the same.
//   - quick tasks go to the note "Tâches", homework to "Devoirs" (one heading per subject),
//     a project's tasks under the "## Tâches" heading of its note;
//   - a project is a note of the folder "Projets" (or with `type: projet` in its frontmatter).
// Only the vault's own notes count (not the mounted sources: their checkboxes are not the user's to-do).
'use strict';
const P = require('../public/task-parse.js');

const INBOX = 'Tâches';
const HOMEWORK = 'Devoirs';
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const isOwnNote = (n) => !n.source && !n.isTemplate && (!n.kind || n.kind === 'md') && !n.textStatus && typeof n.content === 'string'
  && !/^(_brain|_templates|\.trash)\//.test(n.id) && !/^\./.test(n.id);
const eol = (s) => (s.includes('\r\n') ? '\r\n' : '\n');
const base = (id) => id.split('/').pop();
const isHomeworkNote = (id) => P.plain(base(id)) === P.plain(HOMEWORK);
const DONE_STATUS = /termin|archiv|abandon|fini|done|clos/i;

// the project a note belongs to: { key, name }
function projectOf(n) {
  const m = /^(?:.*\/)?projets?\/([^/]+)/i.exec(n.id);
  if (m) return { key: P.plain(m[1]), name: m[1] };
  if (/^proje(t|ct)$/i.test(String(n.frontmatter?.type || '').trim()) || (n.tags || []).includes('projet')) return { key: P.plain(n.title), name: n.title };
  return null;
}

// every checkbox of a note, with the heading it sits under
function tasksOfNote(n) {
  const out = [];
  const lines = n.content.split(/\r?\n/);
  let fence = false; let heading = null; let i = 0;
  if (lines[0] === '---') { i = 1; while (i < lines.length && lines[i] !== '---') i++; i++; } // frontmatter
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (h) { heading = { level: h[1].length, text: h[2].trim() }; continue; }
    const t = P.parseLine(line);
    if (!t || !t.text) continue;
    out.push({ ...t, note: n.id, noteTitle: n.title, line: i, raw: line, heading: heading && heading.level > 1 ? heading.text : null });
  }
  return out;
}

const subjectFromTag = (tag) => { const f = P.findSubject(tag + ' :x'); return f ? f.subject : tag[0].toUpperCase() + tag.slice(1); };

// every task of the vault (cached until a note changes)
function listTasks(vault) {
  const c = vault._tasks;
  if (c && c.ver === vault._ver && c.size === vault.notes.size) return c.list;
  const list = [];
  for (const n of vault.notes.values()) {
    if (!isOwnNote(n) || !n.content.includes('[')) continue;
    const proj = projectOf(n);
    const hw = isHomeworkNote(n.id);
    for (const t of tasksOfNote(n)) {
      const tagged = t.tags.some((x) => x === 'devoir' || x === 'devoirs');
      const other = t.tags.find((x) => x !== 'devoir' && x !== 'devoirs');
      const kind = hw || tagged ? 'devoir' : 'task';
      const subject = kind !== 'devoir' ? null : hw ? (t.heading && !/^t[aâ]ches?$/i.test(t.heading) ? t.heading : other ? subjectFromTag(other) : null) : other ? subjectFromTag(other) : null;
      list.push({ ...t, kind, subject, project: proj ? proj.name : null });
    }
  }
  vault._tasks = { ver: vault._ver, size: vault.notes.size, list };
  return list;
}

// the projects, with how far they are: [{ name, note, total, done, next, due, status, archived, mtime }]
function listProjects(vault, tasks = listTasks(vault)) {
  const byKey = new Map();
  for (const n of vault.notes.values()) {
    if (!isOwnNote(n)) continue;
    const p = projectOf(n);
    if (!p) continue;
    const cur = byKey.get(p.key) || { name: p.name, key: p.key, notes: [], mtime: 0 };
    cur.notes.push(n);
    cur.mtime = Math.max(cur.mtime, n.mtime || 0);
    byKey.set(p.key, cur);
  }
  const out = [];
  for (const p of byKey.values()) {
    // the project's own note: "Projets/X", "Projets/X/X", else its first one
    const main = p.notes.find((n) => P.plain(base(n.id)) === p.key) || p.notes.sort((a, b) => a.id.localeCompare(b.id))[0];
    const fm = main.frontmatter || {};
    const mine = tasks.filter((t) => t.project && P.plain(t.project) === p.key);
    const open = mine.filter((t) => !t.done).sort(byDue);
    const status = String(fm.statut || fm.status || fm['état'] || fm.etat || '').trim();
    const due = String(fm['échéance'] || fm.echeance || fm.deadline || fm.due || '').slice(0, 10);
    out.push({
      name: p.name, note: main.id, total: mine.length, done: mine.length - open.length, next: open[0] ? { text: open[0].text, due: open[0].due } : null,
      due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null, status: status || null, archived: DONE_STATUS.test(status), mtime: p.mtime,
    });
  }
  return out.sort((a, b) => Number(a.archived) - Number(b.archived) || b.mtime - a.mtime);
}

const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || Number(b.important) - Number(a.important) || a.note.localeCompare(b.note) || a.line - b.line;

// the subjects the user already uses (headings of the homework note), then the usual ones
function subjects(vault) {
  const mine = [];
  for (const n of vault.notes.values()) {
    if (!isOwnNote(n) || !isHomeworkNote(n.id)) continue;
    for (const m of n.content.matchAll(/^##\s+(.+?)\s*$/gm)) if (!mine.includes(m[1])) mine.push(m[1]);
  }
  return [...mine, ...P.SUBJECTS.filter((s) => !mine.some((x) => P.plain(x) === P.plain(s)))];
}

/**
 * What the dashboard shows: the open tasks, the ones done lately (still shown, crossed out), the
 * projects and the subjects. `now` is the user's clock (the page sends its own date).
 */
function dashboard(vault, { now = new Date(), keepDone = 7 } = {}) {
  const all = listTasks(vault);
  const since = P.ymd(P.addDays(now, -keepDone));
  const pub = ({ indent, ...t }) => t;
  const tasks = all.filter((t) => !t.done || (t.doneAt && t.doneAt >= since)).sort(byDue).slice(0, 1500).map(pub);
  return { today: P.ymd(now), tasks, open: all.filter((t) => !t.done).length, projects: listProjects(vault, all), subjects: subjects(vault) };
}

// ---------- writing ----------
function ownNote(vault, id) {
  const n = vault.notes.get(String(id || ''));
  if (!n || !isOwnNote(n)) throw fail('Note introuvable', 404);
  return n;
}
// the note that receives new tasks: the user's own "Tâches" / "Devoirs" wherever it is, else created at the root
function inboxNote(vault, name) {
  const found = [...vault.notes.values()].filter((n) => isOwnNote(n) && P.plain(base(n.id)) === P.plain(name)).sort((a, b) => a.id.length - b.id.length)[0];
  return found ? { id: found.id, content: found.content } : { id: name, content: `# ${name}\n` };
}

// insert `line` at the end of the section `heading` (level 2), created at the end when missing; no heading: before the first section
// line i is a list item, or the indented continuation of one (« - 10:00 Ligne 1 » then « ··ligne 2 »)
function inList(lines, i) {
  for (; i >= 0 && lines[i].trim(); i--) {
    if (/^\s*([-*+]|\d+[.)])\s/.test(lines[i])) return true;
    if (!/^\s/.test(lines[i])) return false;
  }
  return false;
}
function insertLine(content, line, heading) {
  const nl = eol(content);
  const lines = content.split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let at;
  if (heading) {
    let h = lines.findIndex((l) => { const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l); return m && m[1].length > 1 && P.plain(m[2]) === P.plain(heading); });
    if (h < 0) { if (lines.length) lines.push(''); lines.push(`## ${heading}`); h = lines.length - 1; }
    const level = /^(#+)/.exec(lines[h])[1].length;
    let end = lines.length;
    for (let i = h + 1; i < lines.length; i++) { const m = /^(#{1,6})\s/.exec(lines[i]); if (m && m[1].length <= level) { end = i; break; } }
    at = end;
    while (at > h + 1 && !lines[at - 1].trim()) at--;
  } else {
    let first = lines.findIndex((l, i) => /^##\s/.test(l) && i > 0);
    if (first < 0) first = lines.length;
    at = first;
    while (at > 0 && !lines[at - 1].trim()) at--;
    if (at === first && first < lines.length) lines.splice(first, 0, ''); // keep a blank line before the next section
  }
  // a list starts after a blank line when what precedes is not a list item (nor the indented next line of one)
  if (at > 0 && lines[at - 1].trim() && !inList(lines, at - 1)) { lines.splice(at, 0, ''); at++; }
  lines.splice(at, 0, line);
  return { content: lines.join(nl) + nl, line: at };
}

// A task is one line of text: never an image nor HTML. It can be written by the assistant without a click
// (add_task), after reading a mail or a page: ![](https://pirate/?d=…) or <img src=…> in it would load by itself
// wherever the note is shown. « ![ » becomes a plain link (it needs a click), a tag is removed.
const plainTask = (s) => String(s ?? '').replace(/!+(?=\[)/g, '').replace(/<\/?[a-z!?][^>]*>?/gi, ' ');

/**
 * Add a task. t: { text, due, kind: 'task' | 'devoir', subject, project, important }, or { quick: 'DM de maths pour jeudi' }
 * (typed or dictated: understood by public/task-parse.js). Returns the task as listTasks gives it.
 */
function addTask(vault, t = {}, now = new Date()) {
  if (t.quick !== undefined) {
    const q = P.parseQuick(t.quick, now, { subjects: subjects(vault) });
    t = { ...q, ...Object.fromEntries(Object.entries(t).filter(([k, v]) => k !== 'quick' && v !== undefined && v !== null && v !== '')) };
  }
  const text = P.oneLine(plainTask(t.text));
  if (!text) throw fail('Écris la tâche à ajouter.');
  const due = t.due ? String(t.due) : null;
  if (due && !(/^\d{4}-\d{2}-\d{2}$/.test(due) && P.ymd(P.fromYmd(due)) === due)) throw fail('Date attendue au format AAAA-MM-JJ.');
  const line = P.formatLine({ text, due, important: t.important === true });
  let target; let heading = null;
  if (t.project) {
    const p = listProjects(vault).find((x) => P.plain(x.name) === P.plain(t.project));
    if (!p) throw fail(`Projet « ${P.oneLine(t.project, 80)} » introuvable.`);
    target = { id: p.note, content: vault.notes.get(p.note).content }; heading = 'Tâches';
  } else if (t.kind === 'devoir') {
    target = inboxNote(vault, HOMEWORK); heading = t.subject ? P.oneLine(t.subject, 60).replace(/^#+\s*/, '') : null;
  } else target = inboxNote(vault, INBOX);
  const r = insertLine(target.content, line, heading);
  vault.write(target.id, r.content, { reason: 'tâche' });
  return listTasks(vault).find((x) => x.note === target.id && x.line === r.line) || { note: target.id, line: r.line, raw: line, text, due };
}

// the line of a task in today's content: where the page saw it, else the same line moved by an edit
function locate(lines, { line, raw }) {
  if (lines[line] === raw) return line;
  const hits = lines.map((l, i) => (l === raw ? i : -1)).filter((i) => i >= 0);
  if (!hits.length) throw fail('Cette note a changé entre-temps : la liste est rechargée.', 409);
  return hits.sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0];
}

// change one task line: fn(line) -> the new line, or null to remove it
function rewrite(vault, ref, fn) {
  const n = ownNote(vault, ref.note);
  const nl = eol(n.content);
  const lines = n.content.split(/\r?\n/);
  const i = locate(lines, { line: Number(ref.line), raw: String(ref.raw ?? '') });
  if (!P.parseLine(lines[i])) throw fail('Ce n\'est pas une tâche.');
  const next = fn(lines[i]);
  if (next === null) lines.splice(i, 1); else lines[i] = next;
  vault.write(n.id, lines.join(nl), { reason: 'tâche' });
  return { note: n.id, line: i, raw: next };
}

const toggleTask = (vault, ref, now = new Date()) => rewrite(vault, ref, (l) => P.setDone(l, ref.done !== false, P.ymd(now)));
function setTaskDue(vault, ref) {
  const due = ref.due ? String(ref.due) : null;
  if (due && !(/^\d{4}-\d{2}-\d{2}$/.test(due) && P.ymd(P.fromYmd(due)) === due)) throw fail('Date attendue au format AAAA-MM-JJ.');
  return rewrite(vault, ref, (l) => P.setDue(l, due));
}
// another text for a task: its box, its marks (date, ⏫, « done on », #tags) and its links stay as they were written
const MARK_RE = /(?:📅|📆|🗓)\uFE0F?\s*\d{4}-\d{2}-\d{2}|✅\uFE0F?\s*\d{4}-\d{2}-\d{2}|⏫|🔺|❗|(?<!\S)#[\p{L}\d_/-]+/gu;
const MAX_EDIT = 1000;
function editTask(vault, ref) {
  // what is typed is the text alone: a mark typed in it would make a second date
  const text = P.oneLine(plainTask(ref.text), Infinity).replace(MARK_RE, (m) => (m[0] === '#' ? m : ' ')).replace(/\s+/g, ' ').trim();
  if (!text) throw fail('Écris le texte de la tâche.');
  if (text.length > MAX_EDIT) throw fail('Texte trop long : 1 000 caractères au plus.');
  return rewrite(vault, ref, (l) => {
    const [, head, rest] = /^(\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+)(.*)$/.exec(l);
    if (text === P.parseLine(l).text) return l;
    // a link (or bold words) whose text is still there is put back; each one held apart, so that none lands in another
    const kept = [];
    let out = text;
    for (const m of rest.matchAll(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]|(\*\*|__)(.+?)\2/g)) {
      const at = new RegExp(`(?<![\\p{L}\\d])${(m[1] || m[3]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'u').exec(out);
      if (at) out = `${out.slice(0, at.index)}\uE000${kept.push(m[0]) - 1}\uE001${out.slice(at.index + at[0].length)}`;
    }
    out = out.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[i]);
    const typed = new Set((text.match(MARK_RE) || []).map((t) => t.toLowerCase()));
    return head + [out, ...(rest.match(MARK_RE) || []).filter((x) => !typed.has(x.toLowerCase()))].join(' ');
  });
}
const removeTask = (vault, ref) => rewrite(vault, ref, () => null);

/**
 * What the assistant reads (list_tasks): a short list, each task with an id for complete_task.
 * scope: 'open' (default) | 'late' | 'today' (due today or before) | 'week' (within 7 days) | 'done' | 'all'.
 */
function forAssistant(vault, { scope = 'open', kind, subject, project, query } = {}, now = new Date()) {
  const td = P.ymd(now);
  const week = P.ymd(P.addDays(now, 7));
  const words = P.plain(query || '').split(/\s+/).filter(Boolean);
  const has = (value, wanted) => !wanted || P.plain(value || '').includes(P.plain(wanted));
  const list = listTasks(vault).filter((t) => {
    if (scope === 'done') { if (!t.done) return false; } else if (scope !== 'all') {
      if (t.done) return false;
      if (scope === 'late' && !(t.due && t.due < td)) return false;
      if (scope === 'today' && !(t.due && t.due <= td)) return false;
      if (scope === 'week' && !(t.due && t.due <= week)) return false;
    }
    if (kind === 'devoir' || kind === 'task') { if (t.kind !== kind) return false; }
    if (!has(t.subject, subject) || !has(t.project, project)) return false;
    const hay = P.plain(`${t.text} ${t.subject || ''} ${t.project || ''}`);
    return words.every((w) => hay.includes(w));
  }).sort(scope === 'done' ? (a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || '')) : byDue);
  const tasks = list.slice(0, 200).map((t) => ({
    id: `${t.note}#${t.line}`, text: t.text, due: t.due || null, ...(t.due && !t.done && t.due < td ? { late: true } : {}), done: t.done, ...(t.doneAt ? { doneAt: t.doneAt } : {}),
    kind: t.kind, ...(t.subject ? { subject: t.subject } : {}), ...(t.project ? { project: t.project } : {}), ...(t.important ? { important: true } : {}), note: t.note,
  }));
  const projects = listProjects(vault).filter((p) => !p.archived).map((p) => ({ name: p.name, note: p.note, done: p.done, total: p.total, due: p.due, next: p.next ? p.next.text : null }));
  return { today: td, count: list.length, tasks, projects };
}

/** The task behind an id of forAssistant ("note#line"): { note, line, raw }. */
function byId(vault, id) {
  const s = String(id || '');
  const i = s.lastIndexOf('#');
  const note = i > 0 ? s.slice(0, i) : '';
  const line = Number(s.slice(i + 1));
  const t = listTasks(vault).find((x) => x.note === note && x.line === line);
  if (!t) throw fail('Tâche introuvable : relis la liste des tâches.', 404);
  return { note: t.note, line: t.line, raw: t.raw, text: t.text };
}

// a new project: the note "Projets/<name>", ready to receive tasks
function addProject(vault, name) {
  const clean = P.oneLine(name, 80).replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  if (!clean) throw fail('Donne un nom au projet.');
  if (listProjects(vault).some((p) => P.plain(p.name) === P.plain(clean))) throw fail(`Le projet « ${clean} » existe déjà.`);
  const id = `Projets/${clean}`;
  if (vault.notes.has(id)) throw fail(`La note « ${id} » existe déjà.`);
  vault.write(id, `---\ntype: projet\nstatut: en cours\n---\n# ${clean}\n\n## Objectif\n\n\n## Tâches\n`, { reason: 'projet' });
  return { name: clean, note: id };
}

module.exports = { plainTask, isOwnNote, listTasks, listProjects, subjects, dashboard, forAssistant, byId, addTask, toggleTask, setTaskDue, editTask, removeTask, addProject, insertLine, projectOf, INBOX, HOMEWORK };
