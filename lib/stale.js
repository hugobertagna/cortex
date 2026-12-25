// A card that nothing waits for any more: its date is over, or the same thing was done another way (another card, the
// Mails screen, the agenda itself, the same request said again). It leaves « À valider »; in doubt it stays. Nothing is
// written nor erased: the question is asked each time the cards are read (Actions.stale, lib/actions.js; MailActions).
'use strict';
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => fold(s).split(' ').filter((w) => w.length > 2 && !/^(?:les?|des|une?|chez|avec|pour|rdv|aux|sur)$/.test(w));
// the same thing under a name a little longer: every word of the shorter one is in the other
function alike(a, b) {
  if (fold(a) === fold(b)) return true;
  const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length);
  return x.length > 0 && x.every((w) => y.includes(w));
}
const dayOf = (iso, allDay) => { if (allDay && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 5 * 60e3;
const sameTime = (a, b) => (a.allDay || b.allDay ? Boolean(a.allDay) === Boolean(b.allDay) && dayOf(a.start, a.allDay) === dayOf(b.start, b.allDay) : near(a.start, b.start));

const people = (s) => String(s || '').toLowerCase().split(/[,;\s]+/).filter(Boolean).sort();
const bare = (s) => fold(String(s || '').replace(/^(?:\s*(?:re|tr|fwd?)\s*:)+/i, ''));
const sameMail = (a, b) => (a.replyTo && a.replyTo === b.replyTo && Boolean(a.forward) === Boolean(b.forward))
  || (people(a.to).join() === people(b.to).join() && bare(a.subject) === bare(b.subject));

const ends = (x) => Date.parse(x.end || x.start);
const web = (a) => a.type === 'web_booking' || a.type === 'web_cancel';
// over now, and not when the card was made (« j'ai eu dentiste hier, note-le » is a request like another)
function over(a, now) {
  const t = a.type === 'event' ? ends(a)
    : web(a) ? Date.parse(a.when)
    : a.type === 'event_delete' ? ends(a.current || {})
      : a.type === 'event_update' ? Math.max(ends(a.current || {}), a.start || a.end ? ends(a) : 0) : NaN;
  return t < now && !(t < a.at);
}

// b, asked for after the card a in the same conversation, takes its place. turn: the user's message each comes from
function replaces(b, a) {
  if (web(a) && web(b)) return b.turn > a.turn && b.chatId === a.chatId && !b.more && alike(a.site, b.site) && (a.type === b.type || (b.type === 'web_cancel' && near(a.when, b.when)));
  if (b.type !== a.type || !(b.turn > a.turn) || b.chatId !== a.chatId || b.more) return false;
  if (a.type === 'event') return alike(a.title, b.title) && dayOf(a.start, a.allDay) === dayOf(b.start, b.allDay);
  if (a.type === 'event_update' || a.type === 'event_delete') return Boolean(a.uid) && a.uid === b.uid && (a.recurrenceId || '') === (b.recurrenceId || '');
  if (a.type === 'note') return fold(a.title) === fold(b.title);
  if (a.type === 'note_add') return a.note === b.note && fold(a.body) === fold(b.body);
  if (a.type === 'mail') return sameMail(a, b);
  return a.type === 'task' && fold(a.text || a.title) === fold(b.text || b.title);
}

function inAgenda(a, events) {
  if (a.type === 'event') return events.some((e) => sameTime(e, a) && alike(e.summary, a.title));
  const its = events.filter((e) => e.account === a.accountId);
  if (!its.length || !a.uid || a.recurrenceId) return false; // an agenda not read: nothing can be said
  const e = its.find((x) => x.uid === a.uid);
  if (!e) return true; // deleted since
  if (a.type === 'event_delete') return false;
  return (a.title === undefined || fold(a.title) === fold(e.summary)) && (a.place === undefined || fold(a.place) === fold(e.location)) && a.notes === undefined
    && (!a.start || sameTime(e, a)) && (!a.end || a.allDay || near(e.end, a.end));
}

/**
 * -> why the card a can go, or null. w: { now, events: [{ summary, start, end, allDay, location, uid, account }], tasks,
 * mails: those the user sent [{ date, subject, addresses }], mailOf(id), done: what was done since (Actions.did), cards }
 */
function stale(a, w) {
  if (over(a, w.now)) return 'la date est passée';
  if ((w.done || []).some((d) => replaces(d, a))) return "c'est déjà fait";
  if ((w.cards || []).some((c) => c.id !== a.id && replaces(c, a))) return 'une autre carte la remplace';
  if (['event', 'event_update', 'event_delete'].includes(a.type)) return inAgenda(a, w.events || []) ? "l'agenda est déjà à jour" : null;
  if (a.type === 'mail') {
    if ((w.done || []).some((d) => d.type === 'mail' && d.at > a.at && sameMail(d, a))) return 'ce mail est parti';
    const to = people(a.to);
    return to.length && (w.mails || []).some((m) => Date.parse(m.date) > a.at && bare(m.subject) === bare(a.subject) && to.every((x) => (m.addresses || []).includes(x))) ? 'ce mail est parti' : null;
  }
  if (a.type === 'task') return (w.tasks || []).some((t) => fold(t.text) === fold(a.text) && (!t.done || (t.doneAt && t.doneAt >= dayOf(a.at)))) ? 'cette tâche est déjà dans la liste' : null;
  if (a.type === 'mail_tidy' && w.mailOf && a.items?.length) return a.items.every((x) => { const m = w.mailOf(x.id); return !m || (a.op === 'archive' && m.archived); }) ? 'ces mails sont déjà rangés' : null;
  return null;
}

/** What stale() looks at, read in the folder of notes when a card needs it only. own: the user's addresses. */
function worldOf({ vault, accounts, listTasks, now = Date.now() }) {
  const lazy = {};
  const once = (k, fn) => (k in lazy ? lazy[k] : (lazy[k] = fn()));
  const items = () => [...vault.items.values()];
  return {
    now,
    get events() { return once('events', () => items().filter((i) => i.kind === 'event').map((i) => ({ ...i.event, account: i.source }))); },
    get tasks() { return once('tasks', () => listTasks(vault)); },
    get mails() {
      return once('mails', () => {
        const own = new Set(accounts.list().map((x) => String(x.user || '').toLowerCase()).filter(Boolean));
        return items().filter((i) => i.kind === 'mail' && own.has(i.mail.fromAddress)).map((i) => i.mail);
      });
    },
    mailOf: (id) => vault.items.get(id)?.mail || null,
  };
}
module.exports = { alike, stale, worldOf };
