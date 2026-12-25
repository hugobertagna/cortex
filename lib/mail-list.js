// The list of the Mails screen (GET /api/mails): what the cache of the mailboxes holds, newest first, page by page.
// Nothing is asked to a service. By default the mails received and not archived; all: every mail of the cache; folder: those
// of a folder of this box (a label of Gmail, the folder of a rule: lib/mail-rules.js), in the inbox or not.
'use strict';
const { hasMail } = require('./items');

const INBOX = 'Boîte de réception';
const MAX = 100;
const SNIPPET = 160;
const fail = (msg, status) => Object.assign(new Error(msg), { status });

// where the next page starts: after this date and this id (two mails of a same second are both shown, once)
const cursorOf = (it) => `${it.mtime}~${it.id}`;
function readCursor(s) {
  const m = /^(-?\d{1,16})~([\s\S]+)$/.exec(s);
  if (!m) throw fail('Suite de la liste illisible : recharge la liste.', 400);
  return { mtime: Number(m[1]), id: m[2] };
}
const order = (a, b) => b.mtime - a.mtime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// received, and still in the inbox as far as Cortex knows. Gmail and the Outlook of a PC say it by a label (a mail sent
// to oneself has it too); a mailbox read by its INBOX alone (`onlyInbox`) and Outlook by Graph have none: there, not
// written by the user, and not archived from Cortex (mail.archived, lib/accounts.js tidy)
function inInbox(it, box, own) {
  const m = it.mail;
  if (m.archived) return false;
  if ((box.type === 'gmail' && !box.onlyInbox) || box.type === 'outlookpc') return m.labels.includes(INBOX);
  return !own.has(m.fromAddress);
}

/** accounts: accounts.list(); onlyInbox: ids of the Gmail boxes synced by their INBOX alone; hides: those the user tidied,
 *  not done yet (lib/tidy-later.js). */
function mailList(vault, accounts, { box = '', folder = '', before = '', limit = 50, all = false, onlyInbox = new Set(), hides = () => false } = {}) {
  const boxes = accounts.filter(hasMail);
  if (box && !boxes.some((b) => b.id === box)) throw fail('Boîte introuvable : elle a peut-être été retirée.', 404);
  if (folder && !box) throw fail('Dossier sans sa boîte : recharge la page.', 400);
  const from = before ? readCursor(before) : null;
  const n = Math.min(Math.max(Math.floor(Number(limit)) || 50, 1), MAX);
  const byId = new Map(boxes.map((b) => [b.id, { type: b.type, onlyInbox: onlyInbox.has(b.id) }]));
  const own = new Set(boxes.map((b) => String(b.user || '').toLowerCase()).filter(Boolean));
  const hits = [];
  for (const it of vault.items.values()) {
    if (it.kind !== 'mail' || !byId.has(it.source) || (box && it.source !== box)) continue;
    if ((from && order(it, from) <= 0) || hides(it.id, all)) continue;
    if (folder ? it.mail.labels.includes(folder) : all || inInbox(it, byId.get(it.source), own)) hits.push(it);
  }
  hits.sort(order);
  const page = hits.slice(0, n);
  return {
    items: page.map((it) => ({
      id: it.id, from: it.mail.from, addr: it.mail.fromAddress, subject: it.mail.subject,
      snippet: it.content.slice(it.content.indexOf('\n\n') + 2).slice(0, 2000).replace(/\s+/g, ' ').trim().slice(0, SNIPPET),
      date: it.mail.date, box: it.source, att: it.mail.att.length,
    })),
    boxes: boxes.map((b) => ({ id: b.id, label: b.label, user: b.user, type: b.type, reply: b.reply, tidy: b.tidy, syncing: Boolean(b.syncing), error: b.error })),
    next: hits.length > n ? cursorOf(page[n - 1]) : null,
  };
}

module.exports = { mailList, inInbox, INBOX };
