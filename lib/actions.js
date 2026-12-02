// Temps 2: actions the assistant PREPARES for the user (an agenda event, a mail draft). The assistant only
// proposes; the user clicks. A mail is never sent: it is saved in the mailbox's drafts, where the user
// reads it and sends it themself. Proposals live in memory, per conversation.
'use strict';
const crypto = require('crypto');

const HOUR = 36e5;
const line = (s, max) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const ADDR = /^[^\s@<>"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const bareAddress = (s) => { const m = String(s || '').match(/<([^<>]+)>/); return (m ? m[1] : String(s || '')).trim().toLowerCase(); };

// the model's input -> a clean action, or an error in French it can fix
function cleanAction(a = {}) {
  if (a.type === 'event') {
    const title = line(a.title, 200);
    if (!title) throw new Error('Il manque le titre de l\'événement.');
    const start = new Date(a.start);
    if (!a.start || isNaN(start)) throw new Error('Date de début illisible : donne-la au format ISO (2026-12-10T14:30:00+01:00).');
    const end = a.end ? new Date(a.end) : new Date(start.getTime() + HOUR);
    if (isNaN(end) || end <= start) throw new Error('La fin doit être après le début.');
    return { type: 'event', title, start: start.toISOString(), end: end.toISOString(), place: line(a.place, 300), notes: String(a.notes || '').slice(0, 2000) };
  }
  if (a.type === 'mail_draft') {
    const to = bareAddress(a.to);
    if (!ADDR.test(to)) throw new Error('Adresse du destinataire invalide.');
    const subject = line(a.subject, 200);
    const body = String(a.body || '').slice(0, 20000);
    if (!subject || !body.trim()) throw new Error('Il faut un objet et un texte.');
    return { type: 'mail_draft', to, subject, body, account: line(a.account, 200) };
  }
  throw new Error('Type d\'action inconnu : « event » ou « mail_draft ».');
}

// ---------- agenda ----------
const icsDate = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function icsFor(ev) {
  const rows = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cortex//Actions//FR', 'BEGIN:VEVENT',
    `UID:${ev.id || crypto.randomBytes(8).toString('hex')}@cortex`, `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(ev.start)}`, `DTEND:${icsDate(ev.end)}`, `SUMMARY:${icsText(ev.title)}`,
    ...(ev.place ? [`LOCATION:${icsText(ev.place)}`] : []), ...(ev.notes ? [`DESCRIPTION:${icsText(ev.notes)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return rows.join('\r\n') + '\r\n';
}

function googleLink(ev) {
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE');
  u.searchParams.set('text', ev.title);
  u.searchParams.set('dates', `${icsDate(ev.start)}/${icsDate(ev.end)}`);
  if (ev.place) u.searchParams.set('location', ev.place);
  if (ev.notes) u.searchParams.set('details', ev.notes);
  return u.toString();
}

// ---------- mail draft ----------
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

function draftMime({ from, to, subject, body }) {
  const head = [
    `From: ${from}`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@cortex>`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
  ];
  return head.join('\r\n') + '\r\n\r\n' + b64(String(body).replace(/\r?\n/g, '\r\n')).replace(/.{76}/g, '$&\r\n') + '\r\n';
}

// save the draft in the account's Drafts folder (IMAP); never sends anything
async function appendDraft({ acct, password, mime, ImapFlow = require('imapflow').ImapFlow }) {
  const client = new ImapFlow({
    host: acct.host || 'imap.gmail.com', port: acct.port || 993, secure: acct.secure !== false,
    auth: { user: acct.user, pass: password }, logger: false, emitLogs: false, connectionTimeout: 30000,
  });
  client.on('error', () => { /* reported by the awaited calls */ });
  await client.connect();
  try {
    const boxes = await client.list();
    const box = boxes.find((b) => b.specialUse === '\\Drafts') || boxes.find((b) => /(^|\/)(drafts|brouillons)$/i.test(b.path));
    if (!box) throw new Error('Dossier Brouillons introuvable dans cette boîte mail.');
    await client.append(box.path, mime, ['\\Draft', '\\Seen']);
    return { box: box.path };
  } finally {
    await client.logout().catch(() => {});
  }
}

// has this address already written to (or been written by) the user? A recipient never seen is flagged.
function knownAddress(vault, address) {
  const a = bareAddress(address);
  for (const it of vault.items.values()) {
    if (it.kind !== 'mail' || !it.mail) continue;
    const m = it.mail;
    if (String(m.fromAddress || '').toLowerCase() === a) return true;
    for (const r of [...(m.to || []), ...(m.cc || [])]) if (String(r?.address || r || '').toLowerCase() === a) return true;
  }
  return false;
}

// ---------- proposals ----------
class Actions {
  constructor() { this.byId = new Map(); }
  propose(chatId, action) {
    const a = { ...action, id: crypto.randomBytes(6).toString('hex'), chatId: String(chatId || ''), at: Date.now() };
    this.byId.set(a.id, a);
    const mine = this.list(a.chatId);
    for (const old of mine.slice(10)) this.byId.delete(old.id); // the 10 newest per conversation
    return a;
  }
  list(chatId) { return [...this.byId.values()].filter((a) => a.chatId === String(chatId || '')).sort((x, y) => y.at - x.at); }
  get(id) { return this.byId.get(String(id || '')) || null; }
  dismiss(id) { this.byId.delete(String(id || '')); }
}

module.exports = { cleanAction, icsFor, googleLink, draftMime, appendDraft, knownAddress, Actions };
