// Mails and calendar events ("items"): searchable and readable by the assistant like notes, but kept
// out of the note graph, the explorer and the vault folder. They live in
// ~/.cortex/data/<vault key>/ (accounts.json, mail/*.jsonl, calendar/*.json): NOT inside the vault,
// which may itself be synced to OneDrive or Google Drive.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFile } = require('./replace-file');
const ownCalendar = require('./own-calendar');
const crypto = require('crypto');

function dataDir(vaultRoot) {
  const base = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex', 'data');
  return path.join(base, crypto.createHash('sha1').update(path.resolve(vaultRoot).toLowerCase()).digest('hex').slice(0, 12));
}

const safeSeg = (s, max = 60) => String(s || '').replace(/[\\/\r\n\t[\]|#^]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'sans titre';
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}h${pad(d.getMinutes())}`;
const fmtAddr = (a) => (a ? (a.name && a.address ? `${a.name} <${a.address}>` : a.address || a.name || '') : '');
const fmtList = (l) => (l || []).map(fmtAddr).filter(Boolean).join(', ');

// ---------- mail ----------
// « convocation.pdf (PDF, 120 Ko) »: what the mail's content says of an attachment (the search finds it by its name)
const fmtBytes = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(b / 1024)) + ' Ko');
const attLabel = (a) => `${a.name} (${(/\.([A-Za-z0-9]{1,6})$/.exec(a.name)?.[1] || String(a.type || 'fichier').split('/').pop()).toUpperCase()}, ${fmtBytes(Number(a.size) || 0)})`;
// rec: { uid, box, date, from, to, cc, subject, labels, text, messageId, att: [{ part, name, type, size }] }
function mailItem(rec, acct) {
  const d = new Date(rec.date || 0);
  const subject = rec.subject || '(sans objet)';
  const att = Array.isArray(rec.att) ? rec.att.filter((a) => a && a.part && a.name) : [];
  const content = [
    `De : ${fmtAddr(rec.from)}`,
    rec.to?.length ? `À : ${fmtList(rec.to)}` : null,
    rec.cc?.length ? `Cc : ${fmtList(rec.cc)}` : null,
    `Date : ${d.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}`,
    `Objet : ${subject}`,
    rec.labels?.length ? `Libellés : ${rec.labels.join(', ')}` : null,
    att.length ? `Pièces jointes : ${att.map(attLabel).join(' ; ')}` : null,
    '',
    rec.text || '',
  ].filter((l) => l !== null).join('\n');
  return {
    id: `Mail/${safeSeg(acct.label, 30)}/${ymd(d)} ${safeSeg(subject)} · ${rec.uid}`,
    kind: 'mail', source: acct.id, title: subject, name: subject, heading: null,
    folder: `Mail/${safeSeg(acct.label, 30)}`, tags: ['mail'], links: [], embeds: [], frontmatter: {},
    content, mtime: d.getTime(), words: (rec.text || '').split(/\s+/).filter(Boolean).length,
    mail: {
      from: fmtAddr(rec.from), fromAddress: String(rec.from?.address || '').toLowerCase(), to: fmtList(rec.to), date: d.toISOString(), subject, account: acct.label, uid: rec.uid, labels: rec.labels || [],
      ...(rec.archived ? { archived: true } : {}), // archived from Cortex: Outlook has no label that says it
      // for the actions (lib/actions.js): who else was on the mail, and the id a reply refers to
      addresses: [...(rec.to || []), ...(rec.cc || [])].map((r) => String(r?.address || '').toLowerCase()).filter(Boolean), messageId: rec.messageId || null,
      // the receiving server's Authentication-Results, when the sync kept it: what proves the sender (lib/deduce.js)
      ...(rec.authResults ? { authResults: String(rec.authResults).slice(0, 2000) } : {}),
      // its attachments, listed only: one is fetched from the mailbox when asked (lib/accounts.js attachmentRead / attachmentSave)
      att: att.map((a) => ({ part: String(a.part), name: String(a.name), type: String(a.type || ''), size: Number(a.size) || 0 })),
      ...(Array.isArray(rec.att) ? {} : { attUnlisted: true }), // nobody looked yet (or it had none: listOlderAttachments keeps only those that have some)
    },
  };
}

// ---------- calendar ----------
// ev: { uid, start, end, allDay, summary, location, description, calendar }
function eventItem(ev, acct) {
  const s = new Date(ev.start);
  const e = ev.end ? new Date(ev.end) : null;
  const when = ev.allDay
    ? s.toLocaleDateString('fr-FR', { dateStyle: 'full' }) + (e && e - s > 864e5 ? ' → ' + new Date(e - 1).toLocaleDateString('fr-FR', { dateStyle: 'full' }) : '') + ' (journée entière)'
    : `${s.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}${e ? ' → ' + e.toLocaleTimeString('fr-FR', { timeStyle: 'short' }) : ''}`;
  const summary = ev.summary || '(sans titre)';
  const key = crypto.createHash('sha1').update(`${ev.uid}|${ev.start}`).digest('hex').slice(0, 6);
  return {
    id: `Agenda/${safeSeg(ev.calendar || acct.label, 30)}/${ymd(s)}${ev.allDay ? '' : ' ' + hm(s)} ${safeSeg(summary)} · ${key}`,
    kind: 'event', source: acct.id, title: summary, name: summary, heading: null,
    folder: `Agenda/${safeSeg(ev.calendar || acct.label, 30)}`, tags: ['agenda'], links: [], embeds: [], frontmatter: {},
    content: [`Événement : ${summary}`, `Quand : ${when}`, ev.location ? `Où : ${ev.location}` : null, `Agenda : ${ev.calendar || acct.label}`, ev.description ? '\n' + ev.description : null].filter(Boolean).join('\n'),
    mtime: s.getTime(), words: 0,
    event: { start: s.toISOString(), end: e ? e.toISOString() : null, allDay: Boolean(ev.allDay), summary, location: ev.location || '', calendar: ev.calendar || acct.label, uid: ev.uid || null, recurring: Boolean(ev.recurring), ref: ev.ref || null, recurrenceId: ev.recurrenceId || null },
  };
}

// ---------- Google Drive files ----------
// f: { id, name, mime, type, modified, size, link, owner, sharedBy, folder, shared } (lib/google.js): never the content
function driveItem(f, acct) {
  const d = new Date(f.modified || 0);
  const key = crypto.createHash('sha1').update(String(f.id)).digest('hex').slice(0, 6);
  const where = `Drive/${safeSeg(acct.label, 30)}`;
  return {
    id: `${where}/${safeSeg(f.name)} · ${key}`,
    kind: 'drive', source: acct.id, title: f.name, name: f.name, heading: null,
    folder: where, tags: ['drive'], links: [], embeds: [], frontmatter: {},
    content: [
      `Fichier Google Drive : ${f.name}`,
      `Type : ${f.type}`,
      f.shared ? `Partagé par : ${f.sharedBy || f.owner || 'une autre personne'}` : 'Dans mon Drive',
      f.owner ? `Propriétaire : ${f.owner}` : null,
      f.folder ? `Dossier : ${f.folder}` : null,
      f.modified ? `Modifié le : ${d.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}` : null,
      'Contenu non lu : il se lit à la demande (bouton « Lire le contenu » ; outil read_drive_file pour un assistant).',
    ].filter(Boolean).join('\n'),
    mtime: d.getTime() || 0, words: 0,
    drive: { fileId: f.id, mime: f.mime, type: f.type, owner: f.owner || '', sharedBy: f.sharedBy || '', modified: f.modified || null, size: f.size ?? null, link: f.link || '', folder: f.folder || '', shared: Boolean(f.shared), account: acct.label },
  };
}

// ---------- loading the caches into a vault ----------
const hasMail = (a) => ['gmail', 'imap', 'outlook', 'outlookpc'].includes(a.type);
const hasCalendar = (a) => ['ics', 'caldav', 'outlook', 'gcal'].includes(a.type);
const hasDrive = (a) => a.type === 'google';
function readAccounts(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')); } catch { return []; }
}

function readMailCache(file) {
  const out = [];
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* torn line */ } }
  return out;
}

// rewrite a mail cache after the user tidied the mailbox: fn(record) -> the record to keep, or null
function rewriteMailCache(file, fn) {
  const kept = readMailCache(file).map(fn).filter(Boolean);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, kept.map((r) => JSON.stringify(r)).join('\n') + (kept.length ? '\n' : ''));
  replaceFile(tmp, file);
  return kept;
}

// A few records changed (a mail tidied): only their lines are read and written again, the cache of a mailbox may weigh 80 MB
function patchMailCache(file, uids, fn) {
  const out = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((line) => {
    const m = /^\{"uid":(?:(\d+)|"([^"]+)")/.exec(line);
    if (!m || !uids.has(m[1] ? Number(m[1]) : m[2])) return line;
    let r;
    try { r = fn(JSON.parse(line)); } catch { return line; } // torn line
    out.push(r);
    return JSON.stringify(r);
  });
  if (!out.length) return out;
  fs.writeFileSync(file + '.tmp', lines.join('\n'));
  replaceFile(file + '.tmp', file);
  return out;
}

// ---------- one agenda, two ways in ----------
// The Google calendar an iCal link of Google Agenda reads (its secret or public address), in lower case;
// null for any other link. The id is the one Google's API gives (lib/google.js calendars()).
function googleIcsCalendar(url) {
  let u;
  try { u = new URL(String(url || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { return null; }
  if (!/^(calendar|www)\.google\.com$/i.test(u.hostname)) return null;
  const m = /^\/calendar\/(?:u\/\d+\/)?ical\/([^/]+)\/(?:private-[^/]+|public)\/[^/]+\.ics$/i.exec(u.pathname);
  if (!m) return null;
  try { return decodeURIComponent(m[1]).trim().toLowerCase() || null; } catch { return null; }
}
// iCal links whose calendar a Google Agenda connection (gcal) also reads: Map(id of the link -> the gcal
// account). Their events are shown once, through the connection. accounts: as stored (with calendar ids).
// Only a connection that reads it now: not one whose access ended (« Reconnecter ») or failing for 2 hours,
// nor a calendar its last sync could not read or sees as busy blocks only; then the link shows again.
const GCAL_STALE = 2 * 3600e3;
function icsShownByGoogle(accounts, now = Date.now()) {
  const byCal = new Map();
  for (const g of accounts) {
    if (g.type !== 'gcal' || !g.lastSync || g.relogin || (g.error && now - g.lastSync > GCAL_STALE)) continue;
    for (const c of g.calendars || []) if (c.id && !c.unread && !c.busyOnly) byCal.set(String(c.id).toLowerCase(), g);
  }
  const out = new Map();
  for (const a of accounts) if (a.type === 'ics' && a.googleCalendar && byCal.has(a.googleCalendar)) out.set(a.id, byCal.get(a.googleCalendar));
  return out;
}
// The other way round: while the link of a calendar shows (the connection needs « Reconnecter », or could not
// read it), the connection's own copy of that calendar is hidden. -> Map(id of the gcal account -> Set of calendar ids)
function gcalShownByIcs(accounts, now = Date.now()) {
  const twice = icsShownByGoogle(accounts, now);
  // only a link that reads it now (synced, no error): else the connection's copy stays, even twice
  const links = new Set(accounts.filter((a) => a.type === 'ics' && a.googleCalendar && a.lastSync && !a.error && !twice.has(a.id)).map((a) => a.googleCalendar));
  const out = new Map();
  for (const g of accounts) {
    if (g.type !== 'gcal') continue;
    const cals = new Set((g.calendars || []).map((c) => String(c.id || '').toLowerCase()).filter((c) => links.has(c)));
    if (cals.size) out.set(g.id, cals);
  }
  return out;
}
const gcalOf = (ev) => { const s = String(ev?.uid || ''); return s.slice(s.indexOf('@') + 1).toLowerCase(); }; // uid « idÉvénement@idAgenda »
// One Google calendar connected two ways shows once: -> shown(account, event), and sig(account) for the caches
function eventShown(accounts, now = Date.now()) {
  const twice = icsShownByGoogle(accounts, now);
  const back = gcalShownByIcs(accounts, now);
  const shown = (a, ev) => (a.type === 'ics' ? !twice.has(a.id) : a.type === 'gcal' ? !back.get(a.id)?.has(gcalOf(ev)) : true);
  shown.sig = (a) => (twice.has(a.id) ? 'h:' : '') + [...(back.get(a.id) || [])].join(',');
  return shown;
}

// the attachments of the mails cached before Cortex listed them (lib/mail.js listOlderAttachments, lib/microsoft.js
// listOlderOutlookAttachments): uid -> list
function olderAttachments(dir, acctId) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'mail', acctId + '.att.json'), 'utf8')) || {}; } catch { return {}; }
}
// a cached mail with its attachments, wherever they were written (never `att: []` for a mail not looked at yet)
const withOlderAtt = (rec, older) => (!Array.isArray(rec.att) && Array.isArray(older[rec.uid]) ? { ...rec, att: older[rec.uid] } : rec);

// (re)load every account's cache when a cache file changed; cheap when nothing changed
function loadItems(vault) {
  const dir = dataDir(vault.root);
  const accounts = readAccounts(dir);
  const shown = eventShown(accounts);
  const files = (a) => [hasMail(a) && path.join(dir, 'mail', a.id + '.jsonl'), hasMail(a) && path.join(dir, 'mail', a.id + '.att.json'), hasCalendar(a) && path.join(dir, 'calendar', a.id + '.json'), hasDrive(a) && path.join(dir, 'drive', a.id + '.json')].filter(Boolean);
  const sig = accounts.map((a) => `${a.id}:${a.label}:${shown.sig(a)}:` + files(a).map((f) => {
    try { const st = fs.statSync(f); return `${st.size}:${st.mtimeMs}`; } catch { return 'none'; }
  }).join(',')).join('|');
  let own = ''; // l'agenda « Cortex » (lib/own-calendar.js)
  try { const st = fs.statSync(ownCalendar.fileOf(dir)); own = `|${st.size}:${st.mtimeMs}`; } catch { /* aucun */ }
  if (vault._itemsSig === sig + own) return false;
  vault._itemsSig = sig + own;
  vault.items.clear();
  for (const a of accounts) {
    if (hasMail(a)) {
      const older = olderAttachments(dir, a.id);
      for (const rec of readMailCache(path.join(dir, 'mail', a.id + '.jsonl'))) {
        const it = mailItem(withOlderAtt(rec, older), a);
        vault.items.set(it.id, it);
      }
    }
    if (hasCalendar(a)) {
      let evs = [];
      try { evs = JSON.parse(fs.readFileSync(path.join(dir, 'calendar', a.id + '.json'), 'utf8')).events || []; } catch { /* not synced yet */ }
      for (const ev of evs) if (shown(a, ev)) { const it = eventItem(ev, a); vault.items.set(it.id, it); }
    }
    if (hasDrive(a)) {
      let files = [];
      try { files = JSON.parse(fs.readFileSync(path.join(dir, 'drive', a.id + '.json'), 'utf8')).files || []; } catch { /* not synced yet */ }
      for (const f of files) { const it = driveItem(f, a); vault.items.set(it.id, it); }
    }
  }
  if (own) for (const ev of ownCalendar.events(dir)) { const it = eventItem(ev, ownCalendar.ACCOUNT); vault.items.set(it.id, it); }
  vault._ver = (vault._ver || 0) + 1;
  return true;
}

// calendar events between two dates (YYYY-MM-DD, inclusive), optionally matching words
function eventsBetween(vault, from, to, query = '') {
  const a = new Date(String(from) + 'T00:00:00');
  const b = new Date(String(to || from) + 'T23:59:59');
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) throw new Error('Dates attendues au format AAAA-MM-JJ');
  const words = String(query || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).filter(Boolean);
  const out = [];
  for (const it of vault.items.values()) {
    if (it.kind !== 'event') continue;
    const s = new Date(it.event.start);
    const e = it.event.end ? new Date(it.event.end) : s;
    if (e < a || s > b) continue;
    if (words.length) {
      const hay = it.content.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
      if (!words.every((w) => hay.includes(w))) continue;
    }
    out.push({ id: it.id, title: it.title, start: it.event.start, end: it.event.end, allDay: it.event.allDay, location: it.event.location, calendar: it.event.calendar });
  }
  return out.sort((x, y) => x.start.localeCompare(y.start));
}

// "lundi 30 novembre 2026, 14:05": the assistant needs today's date for "demain", "la semaine prochaine"...
const nowLabel = () => new Date().toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

module.exports = { dataDir, mailItem, eventItem, driveItem, hasDrive, loadItems, olderAttachments, withOlderAtt, readAccounts, readMailCache, rewriteMailCache, patchMailCache, ymd, eventsBetween, nowLabel, hasMail, hasCalendar, googleIcsCalendar, icsShownByGoogle, gcalShownByIcs, eventShown };
